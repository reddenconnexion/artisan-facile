// Faut-il encore proposer un avenant signé « à facturer » ?
//
// La facture de clôture d'un devis ne reprend QUE les avenants déjà signés au
// moment où elle est générée (cf. handleCreateClosingInvoice dans DevisForm) :
// elle photographie les enfants existants, puis n'en garde que les avenants au
// statut accepted/billed/paid. Un avenant signé APRÈS la clôture n'a donc pas
// pu y entrer — il reste dû et doit rester « à facturer » (facture
// complémentaire), sans quoi il disparaît à tort du tableau de bord.
//
// À l'inverse, un avenant signé AVANT la clôture y est déjà facturé : le
// reproposer ferait double emploi. La décision se joue donc sur une simple
// comparaison de dates : signature de l'avenant vs génération de la clôture.

import { isAmendmentRow } from './amendmentIndex';

const CLOSING_TITLE_RE = /cl[oô]ture/i;

// Statuts d'une facture déjà émise (numérotée, hors brouillon et hors
// annulation). Une facture envoyée par mail passe en 'sent', une facture issue
// d'un devis converti reste 'accepted' : toutes deux sont bien émises. S'en
// tenir à billed/paid faisait réapparaître « à facturer » un avenant pourtant
// repris dans une clôture envoyée et pas encore payée.
export const ISSUED_INVOICE_STATUSES = ['sent', 'accepted', 'billed', 'paid'];

// Millisecondes d'une date ISO/Date, ou null si inexploitable.
const toMs = (v) => {
    if (!v) return null;
    const t = new Date(v).getTime();
    return Number.isFinite(t) ? t : null;
};

// Une ligne `quotes` est-elle une facture de clôture déjà émise ?
export const isClosingInvoiceRow = (inv) =>
    inv?.type === 'invoice' &&
    ISSUED_INVOICE_STATUSES.includes(inv?.status) &&
    CLOSING_TITLE_RE.test(inv?.title || '');

// Instant où l'avenant est devenu facturable (sa signature). C'est ce que la
// clôture « voit ». À défaut de `signed_at` (avenant passé accepté à la main,
// données anciennes), on retombe sur `created_at` : s'il a été créé après la
// clôture, il ne pouvait pas y figurer.
export const amendmentBillableTime = (amendment) => {
    const signed = toMs(amendment?.signed_at);
    return signed !== null ? signed : toMs(amendment?.created_at);
};

/**
 * Regroupe les factures de clôture par devis parent en retenant, pour chacun,
 * la date de génération (`created_at`) de la clôture la PLUS récente — celle qui
 * a pu balayer le plus d'avenants.
 *
 * Une clôture sans `created_at` exploitable est retenue avec `Infinity` :
 * faute de repère, on reste sur le comportement prudent (masquer l'avenant).
 *
 * @param {Array} closingInvoices lignes `quotes` candidates (factures liées)
 * @returns {Map<number, number>} parent_id -> date de clôture la plus tardive (ms)
 */
export function latestClosingByParent(closingInvoices = []) {
    const map = new Map();
    (closingInvoices || []).forEach((inv) => {
        if (!isClosingInvoiceRow(inv)) return;
        const t = toMs(inv.created_at);
        const value = t === null ? Infinity : t;
        const prev = map.get(inv.parent_id);
        if (prev === undefined || value > prev) map.set(inv.parent_id, value);
    });
    return map;
}

/**
 * Un avenant signé est-il déjà couvert par une facture de clôture existante ?
 *
 * Vrai uniquement si une clôture du devis parent a été générée à la signature
 * de l'avenant ou après : sinon l'avenant, signé plus tard, n'y figure pas et
 * reste à facturer.
 *
 * @param {object} amendment           ligne `quotes` (type 'amendment')
 * @param {Map}    closingByParent      sortie de latestClosingByParent
 * @returns {boolean}
 */
export function amendmentAlreadyBilled(amendment, closingByParent) {
    if (!amendment || amendment.type !== 'amendment' || amendment.parent_id == null) return false;
    if (!closingByParent) return false;
    const closingTime = closingByParent.get(amendment.parent_id);
    if (closingTime === undefined) return false; // aucune clôture -> reste à facturer
    const signedTime = amendmentBillableTime(amendment);
    if (signedTime === null) return true; // avenant sans date -> prudence : déjà facturé
    return signedTime <= closingTime;
}

const DEPOSIT_TITLE_RE = /acompte/i;
const AMENDMENTS_INCLUDED_RE = /avenants\s+(?:signés\s+)?inclus/i;

/**
 * La facturation d'un avenant signé est-elle déjà engagée par un acompte du
 * devis parent, son solde devant suivre dans la facture de clôture ?
 *
 * Un devis disparaît de « à facturer » dès son premier acompte. L'avenant, lui,
 * y restait pour son montant TOTAL alors que ses fournitures étaient déjà
 * réglées : « Facturer » les aurait facturées une seconde fois.
 *
 * Les factures d'acompte annoncent les avenants qu'elles couvrent (cf.
 * useDepositActions) : « (avenants inclus : Avenant n°280) » pour le matériel,
 * « (avenants signés inclus) », sans liste, pour un acompte en pourcentage.
 * Dans ce second cas, seul un acompte postérieur à la signature compte.
 *
 * Si une clôture existe déjà, aucune autre ne viendra solder l'avenant : il
 * reste à facturer.
 *
 * @param {object} amendment       ligne `quotes` (type 'amendment')
 * @param {Array}  parentInvoices  factures rattachées aux devis parents
 * @param {Map}    closingByParent sortie de latestClosingByParent
 * @returns {boolean}
 */
export function amendmentCoveredByDeposit(amendment, parentInvoices, closingByParent) {
    if (!amendment || amendment.type !== 'amendment' || amendment.parent_id == null) return false;
    if (closingByParent?.has(amendment.parent_id)) return false;
    const signedTime = amendmentBillableTime(amendment);

    return (parentInvoices || []).some((inv) => {
        if (inv?.type !== 'invoice' || inv.parent_id !== amendment.parent_id) return false;
        if (!ISSUED_INVOICE_STATUSES.includes(inv.status) || !DEPOSIT_TITLE_RE.test(inv.title || '')) return false;

        return (Array.isArray(inv.items) ? inv.items : []).some((item) => {
            const description = item?.description || '';
            if (!AMENDMENTS_INCLUDED_RE.test(description)) return false;
            const numbers = [...description.matchAll(/Avenant n°(\d+)/g)].map(m => m[1]);
            if (numbers.length > 0) return numbers.includes(String(amendment.quote_number));
            const invoiceTime = toMs(inv.created_at);
            return signedTime !== null && invoiceTime !== null && invoiceTime >= signedTime;
        });
    });
}

/**
 * L'avenant est-il un complément à facturer APRÈS une clôture déjà émise ?
 *
 * Un avenant qui reste « à facturer » alors qu'une clôture existe sur son devis
 * parent a forcément été signé après cette clôture (sinon amendmentAlreadyBilled
 * l'aurait masqué). Sa facture est donc une facture complémentaire, la clôture
 * n'étant pas retouchée. Sert à guider l'artisan sur le tableau de bord.
 *
 * @param {object} amendment       ligne `quotes` (type 'amendment')
 * @param {Map}    closingByParent  sortie de latestClosingByParent
 * @returns {boolean}
 */
export function isPostClosingComplement(amendment, closingByParent) {
    return !!amendment
        && amendment.type === 'amendment'
        && amendment.parent_id != null
        && !!closingByParent
        && closingByParent.has(amendment.parent_id);
}

export const COMPLEMENT_TITLE_PREFIX = 'Facture complémentaire';

/**
 * Titre clair pour la facture complémentaire issue d'un avenant, sans doublonner
 * le préfixe s'il est déjà présent. Évite à l'artisan de renommer à la main.
 *
 * @param {object} amendment ligne `quotes` (type 'amendment')
 * @returns {string}
 */
export function complementInvoiceTitle(amendment) {
    const base = (amendment?.title || '').trim();
    if (!base) return COMPLEMENT_TITLE_PREFIX;
    if (/complémentaire/i.test(base)) return base;
    return `${COMPLEMENT_TITLE_PREFIX} – ${base}`;
}

// ── Récapitulatif « Nouveau total projet » d'un avenant ─────────────────────

const SIGNED_AMENDMENT_STATUSES = ['accepted', 'billed', 'paid'];
const SITUATION_TITLE_RE = /situation/i;

/**
 * Contexte financier d'un avenant, tiré des documents rattachés au devis
 * initial (parent_id) :
 *  - progressTotal : situations d'avancement facturées (remplacent le devis
 *    comme base de calcul) ;
 *  - depositTotal : acomptes versés, à déduire du solde ;
 *  - previousAmendments* : avenants ANTÉRIEURS à l'avenant courant et signés
 *    par le client. Ils font partie du projet : sans eux, l'avenant n°2
 *    annonçait un « Nouveau total projet » qui ignorait l'avenant n°1.
 *    Ceux déjà convertis en facture sont en plus comptés comme facturés
 *    (previousAmendmentsBilledTTC), à déduire du reste à régler.
 *
 * @param {Array} children  lignes `quotes` dont parent_id = devis initial
 * @param {number|string|null} currentId  id de l'avenant affiché (exclu, et
 *        seuls les avenants créés avant lui sont retenus)
 */
export function amendmentParentContext(children = [], currentId = null) {
    const current = currentId != null ? Number(currentId) : null;
    const ctx = {
        progressTotal: 0,
        depositTotal: 0,
        previousAmendmentsTTC: 0,
        previousAmendmentsBilledTTC: 0,
        previousAmendmentsCount: 0,
    };

    (children || []).forEach((doc) => {
        if (!doc || doc.status === 'cancelled') return;
        if (current != null && Number(doc.id) === current) return;
        const ttc = parseFloat(doc.total_ttc) || 0;

        if (isAmendmentRow(doc)) {
            // Les ids sont séquentiels : un id plus petit = avenant antérieur.
            if (current != null && Number(doc.id) > current) return;
            const billed = doc.type === 'invoice';
            if (!billed && !SIGNED_AMENDMENT_STATUSES.includes(doc.status)) return;
            ctx.previousAmendmentsTTC += ttc;
            ctx.previousAmendmentsCount += 1;
            if (billed) ctx.previousAmendmentsBilledTTC += ttc;
            return;
        }

        if (doc.type !== 'invoice') return;
        if (CLOSING_TITLE_RE.test(doc.title || '')) return; // ni situation ni acompte
        const details = typeof doc.amendment_details === 'object' ? doc.amendment_details : null;
        if (details?.situation || SITUATION_TITLE_RE.test(doc.title || '')) ctx.progressTotal += ttc;
        else ctx.depositTotal += ttc;
    });

    return ctx;
}

/**
 * Un avenant COMPLÈTE le devis initial (modèle additif) : le nouveau total du
 * projet part du devis initial — ou des situations déjà facturées, qui le
 * remplacent comme base — auquel s'ajoutent les avenants précédents signés,
 * puis le montant de cet avenant (delta, négatif pour une moins-value). Sans
 * situation, l'acompte versé et les avenants précédents déjà facturés sont
 * déduits du nouveau total pour obtenir le reste à régler.
 *
 * @param {{total_ttc?:number, progress_total?:number, deposit_total?:number,
 *          previous_amendments_total?:number, previous_amendments_billed?:number}|null} parentQuoteData
 *        Contexte du devis parent (formData.parent_quote_data).
 * @param {number} amendmentTTC Montant TTC de l'avenant.
 */
export function amendmentProjectTotals(parentQuoteData, amendmentTTC) {
    const initialTTC = parseFloat(parentQuoteData?.total_ttc) || 0;
    const progressTotal = parseFloat(parentQuoteData?.progress_total) || 0;
    const depositTotal = parseFloat(parentQuoteData?.deposit_total) || 0;
    const previousAmendmentsTTC = parseFloat(parentQuoteData?.previous_amendments_total) || 0;
    const previousAmendmentsBilledTTC = parseFloat(parentQuoteData?.previous_amendments_billed) || 0;
    const previousAmendmentsCount = parseInt(parentQuoteData?.previous_amendments_count, 10) || 0;
    const baseline = progressTotal > 0 ? progressTotal : initialTTC;
    const newTotal = baseline + previousAmendmentsTTC + amendmentTTC;
    const hasProgress = progressTotal > 0;
    return {
        initialTTC,
        progressTotal,
        depositTotal,
        previousAmendmentsTTC,
        previousAmendmentsBilledTTC,
        previousAmendmentsCount,
        baseline,
        amendmentTTC,
        newTotal,
        showDeposit: !hasProgress && depositTotal > 0,
        showPreviousBilled: !hasProgress && previousAmendmentsBilledTTC > 0,
        showRemaining: !hasProgress && (depositTotal > 0 || previousAmendmentsBilledTTC > 0),
        remaining: newTotal - depositTotal - previousAmendmentsBilledTTC,
    };
}

/**
 * Solde réellement dû à la fin des travaux, vu depuis un avenant.
 *
 * Le bloc « Conditions de règlement » d'un avenant n'annonçait que SON solde
 * (ex. 30 € de main d'œuvre) sous le libellé « Solde à la fin des travaux » :
 * le client — et l'artisan — y lisaient le solde du chantier, alors qu'il
 * reste aussi à régler le devis initial (ex. 490 €). On détaille donc :
 *   solde de l'avenant + reste à régler sur le devis initial = solde total.
 *
 * Renvoie null quand ce détail n'a pas lieu d'être : contexte parent absent,
 * facturation par situations (le solde suit alors les situations), ou plus
 * rien à régler sur le devis initial.
 *
 * @param {object|null} parentQuoteData  formData.parent_quote_data
 * @param {number} amendmentTTC          montant TTC de l'avenant
 * @param {number} amendmentDepositTTC   acompte demandé sur cet avenant
 */
export function amendmentCompletionBalance(parentQuoteData, amendmentTTC, amendmentDepositTTC = 0) {
    const t = amendmentProjectTotals(parentQuoteData, parseFloat(amendmentTTC) || 0);
    if (t.initialTTC <= 0 || t.progressTotal > 0) return null;
    const round2 = (n) => Math.round(n * 100) / 100;
    // Ce qui reste dû hors de cet avenant : devis initial + avenants
    // précédents signés − acomptes facturés − avenants déjà facturés.
    const parentRemaining = round2(t.remaining - t.amendmentTTC);
    if (parentRemaining <= 0) return null;
    const amendmentBalance = round2(t.amendmentTTC - (parseFloat(amendmentDepositTTC) || 0));
    return {
        amendmentBalance,
        parentRemaining,
        total: Math.max(round2(parentRemaining + amendmentBalance), 0),
        previousAmendmentsCount: t.previousAmendmentsCount,
        // Sans acompte facturé sur le devis initial, le « reste » comprend
        // encore son acompte : le total n'est pas dû qu'en fin de travaux.
        initialDepositInvoiced: t.depositTotal > 0,
    };
}
