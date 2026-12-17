// Marge « réalisée » : le devis confronté aux prix d'achat réels.
//
// Les lignes de « Matériel à commander » (procurement_items) gardent le lien
// vers leur devis d'origine (quote_id) et sont pré-remplies avec le prix
// d'achat prévu au devis ; quand l'artisan saisit le prix fournisseur réel au
// bureau, il écrase cette valeur. La somme quantité × prix d'achat des lignes
// d'un devis représente donc le coût matière « meilleure connaissance »
// (mélange prévu/réel) — SANS jamais modifier le devis lui-même.
//
// Ces helpers agrègent ce coût réel par devis pour :
//   - l'indicateur « Marge réalisée » sur chaque devis (formulaire + liste) ;
//   - le remplacement du forfait « marge matériel » (25 % par défaut) par la
//     marge réelle dans la Comptabilité et le Tableau de bord, chantier par
//     chantier, dès qu'un devis a des achats suivis.
//
// Fonctions PURES : aucune dépendance React/réseau (cf. netIncome.js).

import { quoteMargin } from './quoteInternalDetail';

const num = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
};

/**
 * Agrège les lignes d'achat par devis d'origine.
 *
 * @param {Array} rows Lignes procurement_items (toutes, tous statuts).
 * @returns {Map<number, {cost:number, saleKnown:number, costKnown:number,
 *          totalCount:number, pricedCount:number}>}
 *   - cost        : Σ quantité × prix d'achat (lignes au prix renseigné).
 *   - saleKnown / costKnown : mêmes sommes restreintes aux lignes ayant PV et
 *     PA connus — base d'une marge matière comparable (page Approvisionnement).
 *   - totalCount / pricedCount : couverture (lignes liées / au prix renseigné).
 *
 * Une ligne ANNULÉE (status 'cancelled') n'est pas un achat : elle est ignorée,
 * comme dans le rapprochement des commandes fournisseur. Sans cela, un article
 * annulé puis recommandé ailleurs compterait deux fois dans le coût du chantier.
 */
export const procurementCostByQuote = (rows) => {
    const map = new Map();
    (Array.isArray(rows) ? rows : []).forEach((r) => {
        if (r == null || r.quote_id == null) return;
        if (r.status === 'cancelled') return;
        const key = Number(r.quote_id);
        if (!Number.isFinite(key)) return;
        let agg = map.get(key);
        if (!agg) {
            agg = { cost: 0, saleKnown: 0, costKnown: 0, totalCount: 0, pricedCount: 0 };
            map.set(key, agg);
        }
        const qty = num(r.quantity) || 1;
        agg.totalCount += 1;
        if (r.buying_price != null && r.buying_price !== '') {
            const buy = num(r.buying_price);
            agg.pricedCount += 1;
            agg.cost += qty * buy;
            if (r.sale_price != null && r.sale_price !== '') {
                agg.saleKnown += qty * num(r.sale_price);
                agg.costKnown += qty * buy;
            }
        }
    });
    return map;
};

/**
 * Un document ne couvre-t-il qu'une PARTIE du chantier ?
 *
 * Les coûts réels (achats, pointages) s'accumulent sur le devis du chantier —
 * le parent. Quand un document ne facture qu'une part de ce chantier, lui
 * attribuer les coûts du parent revient à confronter un coût TOTAL à un CA
 * PARTIEL : la marge réalisée obtenue est absurde (souvent très négative).
 * Le repli sur le parent est donc réservé aux documents qui reprennent le
 * périmètre complet (typiquement la facture unique d'un devis).
 *
 * Sont à périmètre partiel :
 *   - les avenants (`type = 'amendment'`) : uniquement les travaux en plus ;
 *   - les factures de situation (avancement), repérées comme ailleurs dans
 *     l'app via `amendment_details.situation` ou un titre « situation ».
 *
 * @param {{type?:string, title?:string, amendment_details?:object}|null} doc
 * @returns {boolean}
 */
export const isPartialScopeDoc = (doc) => {
    if (!doc) return false;
    if ((doc.type || '').toLowerCase() === 'amendment') return true;
    if (doc.amendment_details?.situation) return true;
    return /situation/i.test(doc.title || '');
};

/**
 * Heures réellement pointées par devis (table task_tracking : pointages
 * « J'arrive au chantier / Je repars » et saisies manuelles d'heures).
 *
 * @param {Array<{quote_id:number|null, hours_spent:number}>} rows
 * @returns {Map<number, number>} quote_id → heures pointées cumulées.
 */
export const spentHoursByQuote = (rows) => {
    const map = new Map();
    (Array.isArray(rows) ? rows : []).forEach((r) => {
        if (r == null || r.quote_id == null) return;
        const key = Number(r.quote_id);
        if (!Number.isFinite(key)) return;
        map.set(key, (map.get(key) || 0) + num(r.hours_spent));
    });
    return map;
};

/**
 * Marge réalisée d'un devis, à partir de ce qui s'est VRAIMENT passé :
 *   - coût matière : prix d'achat réels des lignes « Matériel à commander »
 *     liées au devis (à défaut, le coût prévu au devis) ;
 *   - main d'œuvre : heures réellement pointées × coût horaire (à défaut,
 *     les heures facturées au devis × coût horaire, comme quoteMargin).
 * Le devis lui-même n'est jamais modifié.
 *
 * @param {Array} items          Lignes du devis (quotes.items) — non modifiées.
 * @param {number} subtotal      Total HT vendu.
 * @param {number} laborCostRate Coût horaire de revient (€/h), 0 si inconnu.
 * @param {object|null} agg      Entrée de procurementCostByQuote pour ce devis.
 * @param {number} [spentHours]  Heures pointées sur ce chantier (0 si aucune).
 * @returns {null|{margin:number, materialCost:number, materialIsReal:boolean,
 *          laborCost:number, laborIsReal:boolean, spentHours:number,
 *          estimatedHours:number, cost:number, plannedMargin:number,
 *          delta:number, hasLabor:boolean, pricedCount:number, totalCount:number}}
 *   null si rien de « réalisé » (ni achat au prix renseigné, ni pointage).
 */
export const realizedQuoteMargin = (items, subtotal, laborCostRate, agg, spentHours = 0) => {
    const materialIsReal = !!agg && agg.pricedCount > 0;
    const spent = num(spentHours);
    const rate = num(laborCostRate);
    // Le pointage seul ne « réalise » la main d'œuvre que si on sait la chiffrer.
    const laborIsReal = spent > 0 && rate > 0;
    if (!materialIsReal && !laborIsReal) return null;

    const planned = quoteMargin(items, subtotal, laborCostRate);
    const revenue = planned.revenue;
    const materialCost = materialIsReal ? agg.cost : planned.materialCost;
    const laborCost = laborIsReal ? spent * rate : planned.laborCost;
    const cost = materialCost + laborCost;
    const margin = revenue > 0 ? (revenue - cost) / revenue : 0;
    return {
        margin,
        materialCost,
        materialIsReal,
        laborCost,
        laborIsReal,
        spentHours: spent,
        estimatedHours: planned.laborHours,
        cost,
        plannedMargin: planned.margin,
        delta: margin - planned.margin,
        hasLabor: planned.hasLabor || laborIsReal,
        pricedCount: agg?.pricedCount || 0,
        totalCount: agg?.totalCount || 0,
    };
};

/**
 * Marge RÉALISÉE consolidée à l'échelle du CHANTIER (devis initial + ses
 * avenants signés), au lieu d'un indicateur par document.
 *
 * Les coûts réels (achats, heures pointées) s'accumulent le plus souvent sur
 * le SEUL devis initial, alors que le CA du chantier est réparti entre lui et
 * ses avenants (voir docs/analyse-marge-avenants.md, Piste 2). Confronter le
 * CA partiel d'un avenant aux coûts complets du chantier donne une marge
 * aberrante ; ce helper additionne CA et coûts sur le même périmètre — le
 * chantier entier — pour donner un chiffre fiable.
 *
 * @param {Array<{id:number, items:Array, total_ht:number}>} docs Devis initial
 *        + ses avenants signés, chacun avec ses propres lignes et son propre
 *        total HT. Ne jamais y inclure de factures (elles ne font que
 *        refacturer ce total, elles ne l'augmentent pas).
 * @param {Map} procurementCosts Résultat de procurementCostByQuote.
 * @param {Map} spentHoursMap    Résultat de spentHoursByQuote.
 * @param {number} laborCostRate Coût horaire de revient (€/h), 0 si inconnu.
 * @returns {null|{revenue:number, cost:number, margin:number,
 *          materialCost:number, laborCost:number, materialIsReal:boolean,
 *          laborIsReal:boolean, spentHours:number, estimatedHours:number,
 *          plannedMargin:number, plannedMaterialCost:number,
 *          plannedLaborCost:number, delta:number, pricedCount:number,
 *          totalCount:number, docCount:number}}
 *   null si rien n'est réalisé sur le chantier (aucun achat au prix
 *   renseigné, aucune heure pointée).
 */
export const chantierRealizedMargin = (docs, procurementCosts, spentHoursMap, laborCostRate) => {
    const list = (Array.isArray(docs) ? docs : []).filter(Boolean);
    if (list.length === 0) return null;

    const rate = num(laborCostRate);
    let revenue = 0;
    let materialCost = 0;
    let laborCost = 0;
    let plannedCost = 0;
    let plannedMaterialCost = 0;
    let plannedLaborCost = 0;
    let spentHours = 0;
    let estimatedHours = 0;
    let pricedCount = 0;
    let totalCount = 0;
    let materialIsReal = false;
    let laborIsReal = false;

    list.forEach((doc) => {
        const docRevenue = num(doc.total_ht);
        revenue += docRevenue;

        const planned = quoteMargin(doc.items, docRevenue, rate);
        plannedCost += planned.cost;
        plannedMaterialCost += planned.materialCost;
        plannedLaborCost += planned.laborCost;
        estimatedHours += planned.laborHours;

        const agg = procurementCosts instanceof Map ? procurementCosts.get(Number(doc.id)) : undefined;
        const spent = num(spentHoursMap instanceof Map ? spentHoursMap.get(Number(doc.id)) : 0);
        const docMaterialIsReal = !!agg && agg.pricedCount > 0;
        const docLaborIsReal = spent > 0 && rate > 0;

        materialCost += docMaterialIsReal ? agg.cost : planned.materialCost;
        laborCost += docLaborIsReal ? spent * rate : planned.laborCost;
        spentHours += spent;
        pricedCount += agg?.pricedCount || 0;
        totalCount += agg?.totalCount || 0;
        materialIsReal = materialIsReal || docMaterialIsReal;
        laborIsReal = laborIsReal || docLaborIsReal;
    });

    if (!materialIsReal && !laborIsReal) return null;

    const cost = materialCost + laborCost;
    const margin = revenue > 0 ? (revenue - cost) / revenue : 0;
    const plannedMargin = revenue > 0 ? (revenue - plannedCost) / revenue : 0;

    return {
        revenue,
        cost,
        margin,
        materialCost,
        laborCost,
        materialIsReal,
        laborIsReal,
        spentHours,
        estimatedHours,
        plannedMargin,
        plannedMaterialCost,
        plannedLaborCost,
        delta: margin - plannedMargin,
        pricedCount,
        totalCount,
        docCount: list.length,
    };
};

/**
 * Marge matière d'un groupe d'achats (page Approvisionnement), calculée sur
 * les seules lignes dont PV et PA sont connus — comparaison à périmètre égal.
 * Se met à jour au fil de la saisie des prix fournisseurs.
 *
 * @returns {null|{margin:number, saleKnown:number, costKnown:number,
 *          pricedCount:number, totalCount:number}} null si base insuffisante.
 */
export const groupMaterialsMargin = (rows) => {
    let saleKnown = 0;
    let costKnown = 0;
    let pricedCount = 0;
    let totalCount = 0;
    (Array.isArray(rows) ? rows : []).forEach((r) => {
        if (!r) return;
        totalCount += 1;
        if (r.buying_price == null || r.buying_price === '') return;
        pricedCount += 1;
        if (r.sale_price == null || r.sale_price === '') return;
        const qty = num(r.quantity) || 1;
        saleKnown += qty * num(r.sale_price);
        costKnown += qty * num(r.buying_price);
    });
    if (saleKnown <= 0) return null;
    return {
        margin: (saleKnown - costKnown) / saleKnown,
        saleKnown,
        costKnown,
        pricedCount,
        totalCount,
    };
};

/**
 * Ajustement « coûts réels » pour le revenu net (Comptabilité / Tableau de bord).
 *
 * Pour chaque facture payée comptée dans la période, si son devis (ou le devis
 * parent de la facture) a des achats au prix renseigné, sa part matériel bascule
 * du forfait (taux de marge) vers la marge réelle : CA matériel − coût réel.
 *
 * Les achats d'un chantier sont suivis sur UN seul devis (le parent), alors que
 * son CA peut être réparti sur PLUSIEURS documents (avenants, factures de
 * situation). Chacun d'eux retombe donc sur le même agrégat de coûts : celui-ci
 * ne doit être compté QU'UNE FOIS, sans quoi le coût matière est multiplié par
 * le nombre de documents et le revenu net sous-évalué. Le CA, lui, s'additionne
 * normalement — il est bien propre à chaque document.
 *
 * Un document SANS part matériel (facture de clôture dont le matériel a déjà
 * été réglé par l'acompte matériel, facture de main d'œuvre seule) n'apporte
 * aucun CA matériel à la période : il ne doit pas non plus y faire entrer le
 * coût d'achat du chantier. Ce coût a sa contrepartie dans la période où le
 * matériel a été encaissé ; l'imputer ici le compterait une seconde fois, face
 * à un CA nul.
 *
 * @param {Array<{id:number|string, parentId?:number|string|null, materialAmount:number}>} entries
 *        Factures comptées dans la période (id + part matériel HT).
 * @param {Map} costByQuote Résultat de procurementCostByQuote.
 * @returns {{caMaterielReal:number, realMaterialCost:number, coveredCount:number}}
 */
export const realizedNetAdjustment = (entries, costByQuote) => {
    let caMaterielReal = 0;
    let realMaterialCost = 0;
    let coveredCount = 0;
    if (!(costByQuote instanceof Map) || costByQuote.size === 0) {
        return { caMaterielReal, realMaterialCost, coveredCount };
    }
    // Devis dont le coût réel a déjà été imputé sur la période (anti-doublon).
    const countedSources = new Set();
    (Array.isArray(entries) ? entries : []).forEach((e) => {
        if (!e) return;
        // Pas de matériel facturé sur ce document : ni CA ni coût matière ici.
        if (Math.abs(num(e.materialAmount)) < 0.005) return;
        // Source du coût : le devis lui-même, à défaut son parent.
        const ownKey = Number(e.id);
        const parentKey = e.parentId != null ? Number(e.parentId) : null;
        const sourceKey = costByQuote.has(ownKey)
            ? ownKey
            : (parentKey != null && costByQuote.has(parentKey) ? parentKey : null);
        if (sourceKey == null) return;
        const agg = costByQuote.get(sourceKey);
        if (!agg || agg.pricedCount === 0) return;
        coveredCount += 1;
        caMaterielReal += num(e.materialAmount);
        if (countedSources.has(sourceKey)) return;
        countedSources.add(sourceKey);
        realMaterialCost += agg.cost;
    });
    return { caMaterielReal, realMaterialCost, coveredCount };
};
