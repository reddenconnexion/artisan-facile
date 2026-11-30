// Récapitulatif financier de l'espace client (/p/:token).
//
// Le portail recevait une liste à plat de documents : devis 10 000 €, facture
// d'acompte 3 000 € acquittée, facture de clôture 7 000 € à régler… Le client
// devait faire le calcul lui-même et confondait souvent le montant du devis
// signé avec ce qu'il lui restait à payer. Ce module regroupe les documents par
// chantier (un devis racine et tout ce qui s'y rattache) et calcule, pour
// chacun, ce qui est engagé, déjà réglé, à régler maintenant et à venir.
//
// Même modèle que le suivi d'affaire de l'artisan (affaireAmounts) :
//   total   = devis signé + avenants signés (ou la facture seule si le document
//             racine est une facture, p. ex. un dépannage facturé directement) ;
//   réglé   = factures payées (statut 'paid') ;
//   reste   = total − réglé ;
//   dû      = factures émises non payées (à régler maintenant) ;
//   à venir = reste − dû (sera facturé plus tard : solde en fin de chantier…).
//
// Les avoirs ne sont pas sommés (l'artisan ne les compte pas non plus) : ils
// restent visibles dans la liste des documents de leur chantier.
//
// Fonctions pures, sans accès réseau : le portail passe les lignes `quotes`
// renvoyées par get_portal_data (brouillons déjà exclus côté serveur).

import { signedAmendments } from './materialDeposit';

const SIGNED_STATUSES = ['accepted', 'billed', 'paid'];
const CLOSED_STATUSES = ['cancelled', 'refused', 'rejected'];

const num = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
};
const round2 = (n) => Math.round(n * 100) / 100;

const isLive = (doc) => !!doc && !CLOSED_STATUSES.includes(doc.status) && doc.status !== 'draft';
const isLiveInvoice = (doc) => isLive(doc) && doc.type === 'invoice';

/** Facture émise au client et non encore réglée. */
export const isUnpaidInvoice = (doc) => isLiveInvoice(doc) && doc.status !== 'paid';

/** Facture réglée. */
export const isPaidInvoice = (doc) => isLiveInvoice(doc) && doc.status === 'paid';

/**
 * Identifiant du chantier auquel un document se rattache.
 * Acomptes, situations et clôtures portent `parent_id` ; les avenants portent
 * `parent_quote_id` (et parfois aussi `parent_id`).
 */
const parentOf = (doc) => doc?.parent_id ?? doc?.parent_quote_id ?? null;

/**
 * Regroupe les documents du portail par chantier.
 *
 * Un groupe = un document racine (devis, ou facture/avoir sans parent) et ses
 * documents liés. Un document dont le parent n'est pas visible (parent encore
 * en brouillon, supprimé…) forme son propre groupe pour ne jamais disparaître.
 *
 * @param {Array} quotes lignes `quotes` renvoyées par get_portal_data
 * @returns {Array<{ root: object, children: object[], docs: object[] }>}
 */
export function groupPortalDocuments(quotes = []) {
    const list = (quotes || []).filter(Boolean);
    const byId = new Map(list.map(q => [q.id, q]));
    const groups = new Map();

    const ensureGroup = (root) => {
        if (!groups.has(root.id)) groups.set(root.id, { root, children: [] });
        return groups.get(root.id);
    };

    // Racines d'abord : documents sans parent visible.
    for (const q of list) {
        const pid = parentOf(q);
        if (pid == null || !byId.has(pid)) ensureGroup(q);
    }
    // Puis les enfants, rattachés à leur racine (un seul niveau en pratique,
    // mais on remonte la chaîne par sécurité).
    for (const q of list) {
        const pid = parentOf(q);
        if (pid == null || !byId.has(pid)) continue;
        let root = byId.get(pid);
        const seen = new Set([q.id]);
        while (root && byId.has(parentOf(root)) && !seen.has(root.id)) {
            seen.add(root.id);
            root = byId.get(parentOf(root));
        }
        ensureGroup(root).children.push(q);
    }

    return [...groups.values()].map(g => ({
        ...g,
        docs: [g.root, ...g.children],
    }));
}

/**
 * Montants d'un chantier, vus du client.
 *
 * @param {object} root     document racine du groupe
 * @param {Array}  children documents liés
 * @returns {{
 *   engaged: boolean,       // le client s'est engagé (devis signé ou facture émise)
 *   totalTTC: number,       // montant total du chantier (devis + avenants signés, ou facture)
 *   amendmentsTTC: number,  // dont avenants signés
 *   paidTTC: number,        // déjà réglé
 *   remainingTTC: number,   // reste à payer (total − réglé)
 *   dueNowTTC: number,      // factures émises à régler maintenant
 *   laterTTC: number,       // sera facturé plus tard
 *   paidCount: number, dueCount: number,
 *   pendingQuoteTTC: number // devis en attente de signature (non engagé)
 * }}
 */
export function portalAffaireAmounts(root, children = []) {
    const kids = (children || []).filter(isLive);
    const rootLive = isLive(root);
    const rootIsInvoice = rootLive && root.type === 'invoice';
    const rootIsQuote = rootLive && (root.type === 'quote' || root.type === undefined || root.type === null);
    const rootSigned = rootIsQuote && (SIGNED_STATUSES.includes(root.status) || !!root.signed_at);

    const amendmentsTTC = rootSigned ? round2(signedAmendments(kids).reduce((s, a) => s + num(a.total_ttc), 0)) : 0;

    let totalTTC = 0;
    let engaged = false;
    if (rootIsInvoice) {
        totalTTC = num(root.total_ttc);
        engaged = true;
    } else if (rootSigned) {
        totalTTC = round2(num(root.total_ttc) + amendmentsTTC);
        engaged = true;
    } else {
        // Devis non signé : rien n'est dû, mais des factures peuvent déjà
        // exister (acompte encaissé avant que le devis suive). Dans ce cas on
        // retient leur somme comme total engagé pour que le réglé ne dépasse
        // jamais le total.
        const invoices = kids.filter(isLiveInvoice);
        if (invoices.length > 0) {
            totalTTC = round2(invoices.reduce((s, d) => s + num(d.total_ttc), 0));
            engaged = true;
        }
    }

    const paidDocs = [
        ...(rootIsInvoice && root.status === 'paid' ? [root] : []),
        ...kids.filter(isPaidInvoice),
    ];
    const dueDocs = [
        ...(rootIsInvoice && root.status !== 'paid' ? [root] : []),
        ...kids.filter(isUnpaidInvoice),
    ];
    const paidTTC = round2(paidDocs.reduce((s, d) => s + num(d.total_ttc), 0));
    const dueNowTTC = round2(dueDocs.reduce((s, d) => s + num(d.total_ttc), 0));
    // Factures émises pour plus que le total connu (avenant facturé avant
    // signature…) : le total suit, le client doit bien ces factures.
    if (engaged && paidTTC + dueNowTTC > totalTTC) totalTTC = round2(paidTTC + dueNowTTC);

    const remainingTTC = engaged ? round2(Math.max(totalTTC - paidTTC, 0)) : 0;
    const laterTTC = round2(Math.max(remainingTTC - dueNowTTC, 0));

    const pendingQuoteTTC = rootIsQuote && !rootSigned ? num(root.total_ttc) : 0;

    return {
        engaged,
        totalTTC,
        amendmentsTTC,
        paidTTC,
        remainingTTC,
        dueNowTTC,
        laterTTC,
        paidCount: paidDocs.length,
        dueCount: dueDocs.length,
        pendingQuoteTTC,
    };
}

/** Intitulé du chantier : titre du devis racine, sinon de la première facture. */
export const affaireTitle = (group) => {
    const root = group?.root;
    if (!root) return 'Chantier';
    return root.title || (root.type === 'invoice' ? 'Facture' : root.type === 'credit_note' ? 'Avoir' : 'Devis');
};

const latestDate = (docs) => docs.reduce((max, d) => {
    const t = new Date(d?.date || d?.created_at || 0).getTime();
    return Number.isFinite(t) && t > max ? t : max;
}, 0);

/**
 * Chantiers du portail, avec leurs montants, triés : ce qui attend le client
 * (facture à régler, devis à signer) d'abord, puis du plus récent au plus ancien.
 *
 * @param {Array} quotes lignes `quotes` du portail
 * @param {(doc: object) => boolean} [needsSignature] devis en attente de signature
 */
export function portalAffaires(quotes = [], needsSignature = () => false) {
    return groupPortalDocuments(quotes)
        .map(g => ({
            ...g,
            title: affaireTitle(g),
            amounts: portalAffaireAmounts(g.root, g.children),
            awaitingSignature: g.docs.some(d => needsSignature(d)),
            latest: latestDate(g.docs),
        }))
        .sort((a, b) => {
            const aUrgent = a.amounts.dueNowTTC > 0 || a.awaitingSignature;
            const bUrgent = b.amounts.dueNowTTC > 0 || b.awaitingSignature;
            if (aUrgent !== bUrgent) return aUrgent ? -1 : 1;
            return b.latest - a.latest;
        });
}

/** Totaux tous chantiers confondus (chantiers engagés uniquement). */
export function portalTotals(affaires = []) {
    const engaged = (affaires || []).filter(a => a.amounts?.engaged);
    const sum = (key) => round2(engaged.reduce((s, a) => s + num(a.amounts[key]), 0));
    return {
        affaireCount: engaged.length,
        totalTTC: sum('totalTTC'),
        paidTTC: sum('paidTTC'),
        remainingTTC: sum('remainingTTC'),
        dueNowTTC: sum('dueNowTTC'),
        laterTTC: sum('laterTTC'),
        dueCount: engaged.reduce((s, a) => s + (a.amounts.dueCount || 0), 0),
    };
}
