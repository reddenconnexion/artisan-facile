// Bases de prix de départ par métier : fonctions pures (sans accès réseau).
import { JOB_LIBRARIES } from '../constants/jobLibraries';
import { ouvragePrice } from './ouvrages';

export const TRADE_LIBRARY_LABELS = {
    electricien: 'Électricien', plombier: 'Plombier', peintre: 'Peintre',
    macon: 'Maçon', menuisier: 'Menuisier', paysagiste: 'Paysagiste',
    chauffagiste: 'Chauffagiste', carreleur: 'Carreleur', plaquiste: 'Plaquiste',
    charpentier: 'Charpentier', multiservice: 'Multi-service',
};

const normalize = (s) => String(s ?? '').trim().toLowerCase();

/** Métiers qui ont une base de prix de départ : [{ trade, label, count }]. */
export const tradeLibraryOptions = () => Object.keys(JOB_LIBRARIES).map((trade) => ({
    trade,
    label: TRADE_LIBRARY_LABELS[trade] || trade,
    count: JOB_LIBRARIES[trade].length,
}));

/**
 * Lignes price_library à insérer pour ajouter la base d'un métier à une
 * bibliothèque déjà commencée : les descriptions déjà présentes sont ignorées,
 * on n'écrase jamais un prix que l'artisan a corrigé.
 *
 * Avec un taux horaire, les prestations qui ont un temps de pose sont chiffrées
 * au taux et au coefficient de l'artisan ; sinon elles gardent le prix de la base.
 */
export const tradeLibraryRows = (trade, { userId, existingDescriptions = [], hourlyRate, marginCoef } = {}) => {
    const seen = new Set(existingDescriptions.map(normalize));
    const rows = [];
    for (const item of JOB_LIBRARIES[trade] || []) {
        const key = normalize(item.description);
        if (seen.has(key)) continue;
        seen.add(key);
        const price = ouvragePrice(item.labor_hours, item.buying_price, { hourlyRate, marginCoef });
        rows.push({ ...item, price: price ?? item.price, user_id: userId });
    }
    return rows;
};
