// Unités des lignes de devis et de facture : choix proposés dans l'éditeur et
// libellé imprimé à côté de la quantité.
//
// Fonctions PURES : aucune dépendance React/réseau.

/** Unités proposées sur chaque ligne ; une autre unité (couronne, sac…) vient de la bibliothèque. */
export const LINE_UNITS = [
    { value: 'u', label: 'unité' },
    { value: 'h', label: 'heure' },
    { value: 'jour', label: 'jour' },
    { value: 'forfait', label: 'forfait' },
    { value: 'm²', label: 'm²' },
    { value: 'ml', label: 'ml' },
    { value: 'm³', label: 'm³' },
    { value: 'kg', label: 'kg' },
    { value: 'ens', label: 'ensemble' },
    { value: 'lot', label: 'lot' },
];

const ALIASES = {
    'unité': 'u', unite: 'u', 'unités': 'u', unites: 'u',
    'h.': 'h', heure: 'h', heures: 'h',
    j: 'jour', 'j.': 'jour', jours: 'jour',
    'forf.': 'forfait', forfaits: 'forfait',
    m2: 'm²', m3: 'm³',
    'ens.': 'ens', ensemble: 'ens',
};

/** Ramène les variantes de saisie (« m2 », « Heure », « unité ») à une seule écriture. */
export const normalizeUnit = (unit) => {
    const raw = String(unit ?? '').trim();
    const key = raw.toLowerCase();
    if (ALIASES[key]) return ALIASES[key];
    return LINE_UNITS.some(u => u.value === key) ? key : raw;
};

/** Unité d'une nouvelle ligne : celle du métier, sauf une fourniture, qui ne se vend ni à l'heure ni au forfait. */
export const defaultLineUnit = (type, tradeUnit) =>
    (type === 'material' && ['h', 'forfait'].includes(tradeUnit) ? 'u' : tradeUnit);

const EN_UNITS = { jour: 'day', forfait: 'flat rate', ens: 'set', lot: 'lot', ml: 'lin. m' };

/** Quantité imprimée : « 25 m² », « 6 h ». À l'unité, le nombre seul suffit. */
export const quantityWithUnit = (item, lang = 'fr') => {
    const unit = normalizeUnit(item.unit);
    if (!unit || unit === 'u') return `${item.quantity ?? ''}`;
    return `${item.quantity ?? ''} ${(lang === 'en' && EN_UNITS[unit]) || unit}`;
};

// Avant cette date, l'unité était enregistrée sans être visible dans
// l'éditeur, et le PDF annonçait toujours la main d'œuvre en « Qté (h) ».
const UNITS_VISIBLE_SINCE = '2026-12-26';
const AMBIGUOUS_UNITS = ['', 'u', 'h', 'forfait'];

/**
 * Vrai pour un document déjà conclu (signé, facturé…) avant que l'unité soit
 * visible : il garde sa colonne « Qté (h) », car des heures y sont souvent
 * enregistrées en « u ». Une ligne en m², ml… lève le doute.
 */
export const keepsHoursColumn = (devis, laborItems) => {
    const settled = devis.type === 'invoice' || devis.type === 'credit_note'
        ? devis.status !== 'draft'
        : !!devis.signed_at || !['draft', 'sent'].includes(devis.status || 'draft');
    const settledOn = String(devis.signed_at || devis.date || '').slice(0, 10);
    return settled && !!settledOn && settledOn < UNITS_VISIBLE_SINCE
        && laborItems.every(i => AMBIGUOUS_UNITS.includes(normalizeUnit(i.unit)));
};
