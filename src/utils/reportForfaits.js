// Forfaits d'un rapport d'intervention (dépannage, déplacement, mise en
// service…). Ils sont rangés dans `materials_used` avec `kind: 'forfait'` :
// pas de nouvelle colonne en base, le brouillon hors ligne et le portail
// client les transportent déjà. Le formulaire, le PDF et la facture les
// séparent du matériel avec les fonctions ci-dessous.

export const FORFAIT_KIND = 'forfait';

export const isForfait = (line) => line?.kind === FORFAIT_KIND;

/** Sépare les lignes d'un rapport en matériel et forfaits. */
export const splitReportLines = (lines = []) => {
    const materials = [];
    const forfaits = [];
    for (const line of lines || []) (isForfait(line) ? forfaits : materials).push(line);
    return { materials, forfaits };
};

export const lineTotal = (line) =>
    (parseFloat(line?.quantity) || 0) * (parseFloat(line?.price) || 0);

export const linesTotal = (lines = []) =>
    lines.filter(l => (l.description || '').trim()).reduce((sum, l) => sum + lineTotal(l), 0);

let seq = 0;
/** Nouvelle ligne de forfait, vierge ou reprise d'un article de la bibliothèque. */
export const newForfait = (preset = {}) => ({
    id: Date.now() + (seq++ % 1000),
    kind: FORFAIT_KIND,
    description: preset.description || '',
    quantity: 1,
    unit: preset.unit || 'forfait',
    price: Number(preset.price) || 0,
});

const normalize = (s) => String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const looksLikeForfait = (item) =>
    normalize(item.unit) === 'forfait' || /forfait|deplacement|depannage/.test(normalize(item.description));

/**
 * Articles de main-d'œuvre de la bibliothèque de prix proposés comme
 * forfaits. Sans recherche : ceux qui ressemblent à un forfait (unité
 * « forfait », ou « forfait / déplacement / dépannage » dans le libellé).
 * Avec recherche : tous les mots doivent figurer dans le libellé.
 * Les doublons (même libellé, même prix) sont fusionnés et les libellés
 * courts passent devant.
 */
export const searchForfaitPresets = (library = [], query = '', limit = 8) => {
    const words = normalize(query).split(' ').filter(Boolean);
    const seen = new Set();
    const out = [];
    for (const item of library || []) {
        if (!item?.description?.trim()) continue;
        if ((item.type || 'service') !== 'service') continue;
        const text = normalize(item.description);
        if (words.length ? !words.every(w => text.includes(w)) : !looksLikeForfait(item)) continue;
        const key = `${text}|${Number(item.price) || 0}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
    }
    out.sort((a, b) =>
        (normalize(b.unit) === 'forfait') - (normalize(a.unit) === 'forfait')
        || a.description.length - b.description.length);
    return out.slice(0, limit);
};

/** Lignes de facture (main-d'œuvre) tirées des forfaits du rapport. */
export const forfaitInvoiceItems = (lines = []) =>
    splitReportLines(lines).forfaits
        .filter(f => (f.description || '').trim())
        .map(f => ({
            description: f.description.trim(),
            quantity: parseFloat(f.quantity) || 1,
            unit: f.unit || 'forfait',
            price: parseFloat(f.price) || 0,
            buying_price: 0,
            type: 'service',
        }));
