// Ouvrages de la Bibliothèque de prix : un temps de pose + du matériel.
// Prix de vente HT = temps de pose × taux horaire + prix d'achat × coefficient
// de marge. Changer le taux horaire ou le coefficient se répercute sur tous
// les ouvrages via « Recalculer les prix des ouvrages ».

const round2 = (n) => Math.round(n * 100) / 100;

const normalize = (s) => String(s ?? '').trim().toLowerCase();

/** Taux horaire saisi (« 55 », « 55,5 ») ou null s'il n'est pas utilisable. */
export const parseHourlyRate = (raw) => {
    const n = Number(String(raw ?? '').trim().replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Prix de vente HT d'un ouvrage, ou null sans temps de pose.
 * Sans coefficient de marge réglé, le matériel est revendu au prix d'achat.
 */
export const ouvragePrice = (laborHours, buyingPrice, { hourlyRate, marginCoef } = {}) => {
    if (laborHours === null || laborHours === undefined || laborHours === '') return null;
    const hours = Number(laborHours);
    const rate = Number(hourlyRate);
    if (!Number.isFinite(hours) || hours < 0 || !Number.isFinite(rate) || rate <= 0) return null;
    const bp = Number(buyingPrice) || 0;
    const coef = Number(marginCoef) > 0 ? Number(marginCoef) : 1;
    return round2(hours * rate + bp * coef);
};

const lowerFirst = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** Libellé de la ligne de devis : l'ouvrage, puis ce qu'il comprend. */
export const ouvrageDescription = (ouvrage, { renovation = false } = {}) => {
    const base = ouvrage.details ? `${ouvrage.label} — ${lowerFirst(ouvrage.details)}` : ouvrage.label;
    return renovation ? `${base} (rénovation)` : base;
};

/**
 * Lignes price_library à insérer pour un catalogue d'ouvrages : la version
 * neuf de chaque ouvrage et, quand le temps diffère en rénovation, une version
 * « (rénovation) ». Les descriptions déjà présentes dans la bibliothèque sont
 * ignorées : on n'écrase jamais un ouvrage que l'artisan a déjà corrigé.
 */
export const buildOuvrageRows = (ouvrages, { userId, hourlyRate, marginCoef, existingDescriptions = [] }) => {
    const seen = new Set(existingDescriptions.map(normalize));
    const rows = [];
    const push = (ouvrage, renovation) => {
        const description = ouvrageDescription(ouvrage, { renovation });
        const key = normalize(description);
        if (seen.has(key)) return;
        seen.add(key);
        const laborHours = renovation
            ? round2(ouvrage.laborHours * ouvrage.renovationCoef)
            : ouvrage.laborHours;
        rows.push({
            user_id: userId,
            description,
            unit: ouvrage.unit,
            category: ouvrage.category,
            type: 'service',
            labor_hours: laborHours,
            buying_price: ouvrage.buyingPrice || 0,
            price: ouvragePrice(laborHours, ouvrage.buyingPrice, { hourlyRate, marginCoef }) ?? 0,
        });
    };
    for (const ouvrage of ouvrages) {
        push(ouvrage, false);
        if (Number(ouvrage.renovationCoef) > 0 && ouvrage.renovationCoef !== 1) push(ouvrage, true);
    }
    return rows;
};

/**
 * Articles dont le prix doit changer pour suivre le taux horaire et le
 * coefficient actuels. Seuls les articles avec un temps de pose sont concernés.
 */
export const ouvragePriceUpdates = (items, rates) => {
    const updates = [];
    for (const item of items || []) {
        if (item.labor_hours === null || item.labor_hours === undefined) continue;
        const price = ouvragePrice(item.labor_hours, item.buying_price, rates);
        if (price === null) continue;
        if (Math.abs((Number(item.price) || 0) - price) > 0.005) updates.push({ ...item, price });
    }
    return updates;
};
