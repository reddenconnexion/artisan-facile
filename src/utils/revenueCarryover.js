/**
 * Chiffre d'affaires déjà encaissé dans l'année AVANT d'utiliser Artisan Facile.
 *
 * L'artisan qui s'inscrit en cours d'année a déjà facturé ailleurs : sans ce
 * montant, le suivi du plafond micro-entreprise et du seuil de franchise de
 * TVA repart de zéro et le rassure à tort. Il saisit donc un seul montant HT
 * pour l'année, ajouté aux encaissements suivis ici pour ces seuls cumuls
 * annuels — jamais aux périodes de déclaration URSSAF, déjà déclarées ailleurs.
 *
 * Stocké dans profiles.ai_preferences.revenue_carryover = { "2026": 12500 }
 * (une entrée par année, pour que les années passées restent justes).
 */

export const MAX_CARRYOVER = 10_000_000;

/**
 * Lit un montant saisi à la française (« 12 500,50 », « 12500.5 », « 12 500 € »).
 * Vide → 0 (aucune reprise). Renvoie null si la saisie n'est pas un montant valide.
 */
export const parseCarryoverAmount = (input) => {
    if (typeof input === 'number') {
        return Number.isFinite(input) && input >= 0 && input <= MAX_CARRYOVER ? Math.round(input * 100) / 100 : null;
    }
    const text = String(input ?? '').replace(/[\s  €]/g, '');
    if (text === '') return 0;
    if (!/^\d+([.,]\d{1,2})?$/.test(text)) return null;
    const value = parseFloat(text.replace(',', '.'));
    if (!Number.isFinite(value) || value > MAX_CARRYOVER) return null;
    return value;
};

/** Montant repris pour une année donnée (0 si rien n'a été saisi). */
export const carryoverForYear = (prefs, year) => {
    const raw = prefs?.revenue_carryover?.[String(year)];
    const value = typeof raw === 'number' ? raw : parseFloat(raw);
    return Number.isFinite(value) && value > 0 ? value : 0;
};

/** Toutes les reprises saisies : [{ year, amount }], années croissantes. */
export const listCarryovers = (prefs) =>
    Object.keys(prefs?.revenue_carryover || {})
        .map((key) => ({ year: Number(key), amount: carryoverForYear(prefs, key) }))
        .filter((entry) => Number.isInteger(entry.year) && entry.amount > 0)
        .sort((a, b) => a.year - b.year);

/**
 * Préférences mises à jour avec la reprise d'une année (0 → entrée supprimée).
 * Ne modifie pas l'objet reçu.
 */
export const withCarryover = (prefs, year, amount) => {
    const next = { ...(prefs?.revenue_carryover || {}) };
    if (amount > 0) next[String(year)] = amount;
    else delete next[String(year)];
    return { ...(prefs || {}), revenue_carryover: next };
};

/**
 * Un seul montant est saisi, sans détail : on le range du côté de l'activité
 * principale. En activité mixte il compte en prestations, le plafond le plus
 * bas — mieux vaut une alerte trop tôt qu'un dépassement non vu.
 */
export const splitCarryover = (amount, activityType) =>
    activityType === 'vente' ? { services: 0, vente: amount } : { services: amount, vente: 0 };
