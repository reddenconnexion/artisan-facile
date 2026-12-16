// Supabase (PostgREST) renvoie au plus 1 000 lignes par requête : au-delà,
// les lignes manquantes passent pour « absentes ». Pour la bibliothèque de
// prix, la synchro à l'enregistrement d'un devis les réinsérait alors à chaque
// fois et la bibliothèque se remplissait de doublons.
export const PAGE_SIZE = 1000;

/**
 * Lit toutes les lignes d'une requête, page par page.
 * @param {(from: number, to: number) => PromiseLike<{data: any[]|null, error: any}>} fetchPage
 *   construit la requête (avec un ordre stable) et lui applique .range(from, to)
 * @returns {Promise<{data: any[], error: any}>}
 */
export async function fetchAllRows(fetchPage, pageSize = PAGE_SIZE) {
    const rows = [];
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await fetchPage(from, from + pageSize - 1);
        if (error) return { data: rows, error };
        rows.push(...(data || []));
        if (!data || data.length < pageSize) return { data: rows, error: null };
    }
}
