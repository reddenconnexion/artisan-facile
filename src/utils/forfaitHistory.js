// Forfaits confrontés au temps réel : pour chaque type de forfait déjà posé,
// combien d'heures il a vraiment pris, et à partir de quel prix il ne se fait
// plus à perte. Sert à ajuster le prix des prochains.
//
// Fonctions PURES : aucune dépendance React/réseau.

import { chantierRootId } from './timeTracking';
import { effectiveLineCost } from './quoteInternalDetail';

// Au-delà de cette part d'heures vendues au temps sur le même chantier, on ne
// sait plus dire ce que le forfait a pris : le chantier est écarté.
const MAX_TIMED_SHARE = 0.2;

// Forfaits sans temps de pose : frais, démarches, locations.
const NOT_LABOR = /^(forfait\s+(de\s+)?|frais\s+(de\s+)?)?(d[ée]placement|consuel|attestation|location)/i;

/** Intitulé court d'un forfait : ce qui précède le détail (« : », « — », point). */
export const forfaitLabel = (description) =>
    String(description || '').trim().split(/\s*:\s|\s+[—–-]\s+|\.\s|\.$|\n/)[0].trim();

const isLaborForfait = (item) =>
    !!item && (item.type || 'service') === 'service' && !item.is_optional
    && item.deducted_from_item_id == null
    && String(item.unit || '').trim().toLowerCase() === 'forfait'
    && parseFloat(item.quantity) > 0 && parseFloat(item.price) > 0
    && !NOT_LABOR.test(forfaitLabel(item.description));

/**
 * @param {Array} roots Devis initiaux des chantiers TERMINÉS (id, client_name, planned_hours).
 * @param {Array} docs  Devis initiaux et avenants signés, avec leurs lignes.
 * @param {Map}   hoursByRoot Résultat de chantierHours.
 * @param {{hourlyRate?:number, costRate?:number}} rates Taux facturé et coût de revient (€/h), 0 si inconnus.
 * @returns {Array<{label, count, avgHours, lastPrice, floorPrice:number|null,
 *   ratePrice:number|null, verdict:'loss'|'low'|'ok'|null,
 *   jobs:Array<{quoteId, clientName, hours, price}>}>}
 *   Prix pour UN forfait, fournitures comprises dans le forfait déduites.
 */
export const forfaitHistory = (roots, docs, hoursByRoot, { hourlyRate = 0, costRate = 0 } = {}) => {
    const itemsByRoot = new Map();
    const seen = new Set();
    for (const d of docs || []) {
        if (seen.has(d.id)) continue;
        seen.add(d.id);
        const rootId = Number(chantierRootId(d));
        itemsByRoot.set(rootId, [...(itemsByRoot.get(rootId) || []), ...(Array.isArray(d.items) ? d.items : [])]);
    }

    const groups = new Map();
    for (const root of [...(roots || [])].sort((a, b) => Number(b.id) - Number(a.id))) {
        const hours = hoursByRoot.get(Number(root.id));
        if (!hours || hours.spent <= 0) continue;
        const forfaits = (itemsByRoot.get(Number(root.id)) || []).filter(isLaborForfait);
        const keys = new Set(forfaits.map(i => forfaitLabel(i.description).toLowerCase()));
        // Deux forfaits différents : impossible de partager le temps pointé.
        if (keys.size !== 1) continue;
        const timed = Math.max(0, hours.estimated - (Number(root.planned_hours) || 0));
        if (timed > hours.spent * MAX_TIMED_SHARE) continue;

        const quantity = forfaits.reduce((sum, i) => sum + parseFloat(i.quantity), 0);
        const revenue = forfaits.reduce((sum, i) => sum + parseFloat(i.quantity) * parseFloat(i.price) - effectiveLineCost(i), 0);
        const key = [...keys][0];
        if (!groups.has(key)) groups.set(key, { label: forfaitLabel(forfaits[0].description), jobs: [] });
        groups.get(key).jobs.push({
            quoteId: root.id,
            clientName: root.client_name || root.title || `Devis #${root.id}`,
            hours: (hours.spent - timed) / quantity,
            price: revenue / quantity,
        });
    }

    return [...groups.values()].map(({ label, jobs }) => {
        const avgHours = jobs.reduce((sum, j) => sum + j.hours, 0) / jobs.length;
        const lastPrice = jobs[0].price;
        const floorPrice = costRate > 0 ? avgHours * costRate : null;
        const ratePrice = hourlyRate > 0 ? avgHours * hourlyRate : null;
        const verdict = floorPrice !== null && lastPrice < floorPrice ? 'loss'
            : ratePrice !== null && lastPrice < ratePrice ? 'low'
            : floorPrice !== null || ratePrice !== null ? 'ok' : null;
        return { label, count: jobs.length, avgHours, lastPrice, floorPrice, ratePrice, verdict, jobs };
    });
};
