// Filtres et tri de la page Bibliothèque de prix.

const normalize = (s) => String(s ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim();

/** Catégories présentes, de la plus fournie à la moins fournie : [{ name, count }]. */
export const libraryCategories = (items = []) => {
    const counts = new Map();
    for (const item of items) {
        const name = String(item.category ?? '').trim();
        if (!name) continue;
        counts.set(name, (counts.get(name) || 0) + 1);
    }
    return [...counts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fr'));
};

/**
 * Recherche sans accents ni casse, chaque mot devant se trouver quelque part
 * (description, catégorie, fournisseur, référence, code-barres) : « prise 16 »
 * trouve « Prise 2P+T 16 A ».
 */
export const filterLibrary = (items = [], { search = '', category = '' } = {}) => {
    const words = normalize(search).split(/\s+/).filter(Boolean);
    return items.filter((item) => {
        if (category && String(item.category ?? '').trim() !== category) return false;
        if (words.length === 0) return true;
        const haystack = normalize([item.description, item.category, item.supplier, item.reference, item.barcode].join(' '));
        return words.every((w) => haystack.includes(w));
    });
};

export const LIBRARY_SORTS = [
    { value: 'recent', label: 'Derniers ajouts' },
    { value: 'alpha', label: 'A → Z' },
    { value: 'category', label: 'Par catégorie' },
    { value: 'price_desc', label: 'Prix décroissant' },
    { value: 'price_asc', label: 'Prix croissant' },
];

/** Copie triée ; « recent » garde l'ordre reçu (déjà trié par la requête). */
export const sortLibrary = (items = [], sort = 'recent') => {
    const byName = (a, b) => String(a.description).localeCompare(String(b.description), 'fr', { numeric: true });
    const list = [...items];
    if (sort === 'alpha') return list.sort(byName);
    if (sort === 'category') {
        return list.sort((a, b) => String(a.category || '\uffff').localeCompare(String(b.category || '\uffff'), 'fr') || byName(a, b));
    }
    if (sort === 'price_desc') return list.sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));
    if (sort === 'price_asc') return list.sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
    return list;
};
