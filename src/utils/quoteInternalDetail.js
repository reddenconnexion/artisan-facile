// Helpers du « chiffrage interne » des lignes de devis.
//
// Beaucoup d'artisans rédigent leurs devis en « mode groupé » : une ligne
// forfait (ex. « Rénovation salle de bain complète ») regroupe main d'œuvre
// et fournitures sans les détailler au client. Le détail (quelles fournitures,
// quelles quantités, quel coût) restait alors dans des notes papier.
//
// Le chiffrage interne stocke ce détail directement sur la ligne, dans le JSON
// `quotes.items` :
//   - item.components     : [{ id, description, quantity, unit, buying_price }]
//   - item.internal_note  : note libre (repères chantier, référence fournisseur…)
//
//   - item.labor_hours    : heures prévues pour une unité (ligne au forfait, m²…)
//
// Ces clés sont STRICTEMENT privées : ignorées par le PDF et retirées par
// les RPC publiques (lien /q/:token et portail client) — voir les migrations
// 20260704120000_hide_internal_quote_item_fields.sql et
// 20261224100000_hide_item_labor_hours.sql.

import { estimatedHoursFromItems, isLaborLine } from './timeTracking';

/** Fournitures internes exploitables d'une ligne (description renseignée). */
export const lineComponents = (item) =>
    (Array.isArray(item?.components) ? item.components : [])
        .filter((c) => c && (c.description || '').trim());

/** Coût d'achat total des fournitures internes d'une ligne. */
export const componentsCost = (item) =>
    lineComponents(item).reduce(
        (sum, c) => sum + (parseFloat(c.quantity) || 0) * (parseFloat(c.buying_price) || 0),
        0
    );

/**
 * Coût d'achat effectif d'une ligne pour le calcul de marge.
 * Le prix d'achat saisi sur la ligne reste prioritaire ; à défaut, on prend la
 * somme des fournitures du chiffrage interne (jamais les deux, pour éviter de
 * compter le matériel en double).
 */
export const effectiveLineCost = (item) => {
    const direct = (parseFloat(item?.quantity) || 0) * (parseFloat(item?.buying_price) || 0);
    return direct > 0 ? direct : componentsCost(item);
};

/**
 * Ligne de déduction d'un acompte (ou d'un avenant) déjà facturé, ajoutée sur
 * une facture de clôture : prix négatif, sans coût. Elle ne retire aucun
 * travail du chantier — elle dit seulement qu'une partie a déjà été encaissée.
 * Les retraits de prestations d'un avenant (`deducted_from_item_id`) ne sont
 * PAS concernés : eux réduisent réellement ce qui est vendu.
 */
export const isSettlementDeduction = (item) => {
    if (!item || item.type === 'section' || item.deducted_from_item_id != null) return false;
    if ((parseFloat(item.price) || 0) >= 0 || effectiveLineCost(item) > 0) return false;
    return item.is_settlement_deduction === true
        || (typeof item.description === 'string' && item.description.startsWith('Déduction '));
};

/**
 * CA à confronter aux coûts pour la marge : le total HT du document, acomptes
 * déjà facturés réintégrés. Une facture de clôture reprend tous les coûts du
 * chantier ; sans cette réintégration, ils seraient rapportés au seul reste à
 * payer et la marge deviendrait faussement négative (cas réel : facture 335,
 * 1 065 € restants pour 2 057 € de coûts → -93 % au lieu de +32 %).
 */
export const marginRevenue = (items, sellingSubtotal) => {
    const settled = (Array.isArray(items) ? items : [])
        .filter(isSettlementDeduction)
        .reduce((sum, i) => sum + Math.abs((parseFloat(i.quantity) || 0) * (parseFloat(i.price) || 0)), 0);
    return (parseFloat(sellingSubtotal) || 0) + settled;
};

/**
 * Marge d'un devis, matière et (si connu) main d'œuvre incluses.
 *
 * Règle anti-double-comptage : une ligne compte SOIT en matière (son prix
 * d'achat), SOIT en main d'œuvre (heures × coût horaire), jamais les deux. Les
 * lignes facturées au temps (unité h/j) sont donc exclues du coût matière —
 * sinon un prix d'achat saisi sur une ligne de pose serait déduit une première
 * fois comme « matière », puis une seconde via le coût horaire.
 *
 * - Coût matière = Σ effectiveLineCost des lignes NON main d'œuvre.
 * - Coût main d'œuvre = heures estimées (lignes en h/j, et heures prévues
 *   saisies sur les forfaits) × coût horaire de revient.
 *   Le coût horaire vient du profil (ai_preferences.labor_cost_rate) ; s'il n'est
 *   pas renseigné (0), la main d'œuvre n'est pas déduite → `hasLabor` = false et
 *   la marge reste une simple marge matière.
 *
 * @param {Array} items            Lignes du devis (quotes.items).
 * @param {number} sellingSubtotal Total HT vendu (Σ quantité × prix de vente),
 *        acomptes déduits compris : ils sont réintégrés (voir marginRevenue).
 * @param {number} laborCostRate   Coût horaire de revient (€/h), 0 si inconnu.
 * @returns {{ materialCost:number, laborHours:number, laborCost:number,
 *            cost:number, revenue:number, margin:number, hasLabor:boolean }}
 */
export const quoteMargin = (items, sellingSubtotal, laborCostRate = 0) => {
    // Les options (retenues ou écartées) ne font pas partie du chiffrage ferme :
    // le sous-total vendu les exclut déjà, leur coût ne doit pas s'y ajouter.
    const list = (Array.isArray(items) ? items : [])
        .filter((i) => i && i.type !== 'section' && !i.is_optional);
    const materialCost = list.reduce((sum, i) => sum + (isLaborLine(i) ? 0 : effectiveLineCost(i)), 0);
    const laborHours = estimatedHoursFromItems(list);
    const rate = parseFloat(laborCostRate) || 0;
    const laborCost = laborHours * rate;
    const cost = materialCost + laborCost;
    const revenue = marginRevenue(items, sellingSubtotal);
    const margin = revenue > 0 ? (revenue - cost) / revenue : 0;
    return { materialCost, laborHours, laborCost, cost, revenue, margin, hasLabor: rate > 0 };
};

/**
 * Liste à plat des fournitures à acheter pour un devis : les lignes de type
 * « Matériel » + les fournitures internes de toutes les lignes (y compris
 * groupées). Chaque entrée porte une clé stable pour mémoriser les envois
 * vers la liste d'achats.
 *
 * `salePrice` / `buyingPrice` sont les prix unitaires connus au devis : ils sont
 * repris tels quels dans la liste d'achats pour être répertoriés et retrouvés au
 * prochain devis. Les fournitures du chiffrage interne n'ont pas de prix de vente
 * propre (elles sont vendues dans le forfait de leur ligne) → salePrice = null.
 *
 * @returns {Array<{key: string, description: string, quantity: number, unit: string, context: string|null, salePrice: number|null, buyingPrice: number|null}>}
 */
/** Formate une quantité pour l'affichage : entier net, décimales sans zéros superflus. */
export const formatQuantity = (value) => {
    const n = parseFloat(value);
    if (!Number.isFinite(n)) return '';
    // Jusqu'à 2 décimales, virgule française, sans zéros de fin (1,00 → 1 ; 2,50 → 2,5).
    return n.toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
};

/**
 * Liste de matériel destinée au FOURNISSEUR, à partir d'un devis.
 *
 * Reprend les fournitures de {@link supplyEntries} (lignes « Matériel » +
 * fournitures du chiffrage interne) mais SANS AUCUN PRIX — ni de vente ni
 * d'achat : on ne transmet au fournisseur que la désignation, la quantité et
 * l'unité. Les lignes identiques (même désignation + même unité) sont
 * regroupées et leurs quantités additionnées, pour une commande propre.
 *
 * @returns {Array<{description: string, quantity: number, unit: string}>}
 */
export const supplierList = (items) => {
    const byKey = new Map();
    supplyEntries(items).forEach((e) => {
        const description = (e.description || '').trim();
        if (!description) return;
        const unit = e.unit || 'u';
        const key = `${description.toLowerCase()}|${unit.toLowerCase()}`;
        const qty = parseFloat(e.quantity) || 0;
        const existing = byKey.get(key);
        if (existing) {
            existing.quantity += qty;
        } else {
            byKey.set(key, { description, quantity: qty, unit });
        }
    });
    return Array.from(byKey.values());
};

/**
 * Rend la liste fournisseur sous forme de texte brut, prêt à copier/coller
 * (e-mail, SMS, WhatsApp). Une désignation par ligne, quantité et unité, sans prix.
 *
 * @param {Array<{description: string, quantity: number, unit: string}>} entries
 * @param {{ title?: string }} [opts]
 */
export const buildSupplierListText = (entries, opts = {}) => {
    const lines = (Array.isArray(entries) ? entries : []).map(
        (e) => `- ${e.description} : ${formatQuantity(e.quantity)} ${e.unit || 'u'}`.trimEnd()
    );
    const header = (opts.title || '').trim()
        ? [`Liste de matériel — ${opts.title.trim()}`, '']
        : ['Liste de matériel', ''];
    return [...header, ...lines].join('\n');
};

export const supplyEntries = (items) => {
    const entries = [];
    (Array.isArray(items) ? items : []).forEach((item, idx) => {
        // Une option non retenue par le client ne s'achète pas : elle ne doit
        // jamais atterrir dans une liste de matériel ni chez le fournisseur.
        if (!item || item.type === 'section' || item.is_optional) return;
        const lineId = item.id ?? idx;
        const components = lineComponents(item);
        // Une ligne Matériel détaillée par un chiffrage interne n'est pas
        // proposée elle-même : ses fournitures sont la vraie liste d'achats.
        if (item.type === 'material' && components.length === 0 && (item.description || '').trim()) {
            entries.push({
                key: `line:${lineId}`,
                description: item.description.trim(),
                quantity: parseFloat(item.quantity) || 1,
                unit: item.unit || 'u',
                context: null,
                salePrice: parseFloat(item.price) || null,
                buyingPrice: parseFloat(item.buying_price) || null,
            });
        }
        // Les fournitures du chiffrage interne n'ont pas de prix de vente propre
        // (elles sont vendues dans le forfait de leur ligne). On dérive donc un
        // prix de vente unitaire au prorata du coût d'achat de chaque fourniture
        // dans le total vendu de la ligne — repère utile au moment de commander.
        const lineTotalSale = (parseFloat(item.price) || 0) * (parseFloat(item.quantity) || 1);
        const compCost = componentsCost(item);
        components.forEach((c, ci) => {
            const cQty = parseFloat(c.quantity) || 1;
            const cBuy = parseFloat(c.buying_price) || 0;
            const derivedSale = lineTotalSale > 0 && compCost > 0
                ? Math.round((lineTotalSale * cBuy / compCost) * 100) / 100
                : null;
            entries.push({
                key: `comp:${lineId}:${c.id ?? ci}`,
                description: c.description.trim(),
                quantity: cQty,
                unit: c.unit || 'u',
                context: (item.description || '').trim() || null,
                salePrice: derivedSale,
                buyingPrice: cBuy || null,
            });
        });
    });
    return entries;
};
