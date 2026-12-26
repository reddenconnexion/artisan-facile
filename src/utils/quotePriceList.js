// Liste de prix proposée par « + Main d'œuvre » et « + Matériel » : la
// Bibliothèque de prix, rangée d'après ce que l'artisan met vraiment dans ses
// devis. Constat de décembre 2026 : trois lignes sur quatre étaient retapées
// alors que presque tous avaient des prix enregistrés.
//
// Fonctions PURES : aucune dépendance React/réseau.

import { filterLibrary } from './priceLibraryFilter';
import { normalizeUnit } from './lineUnits';

const num = (v) => {
    const n = parseFloat(String(v ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
};
const plain = (text) => String(text ?? '')
    .toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const keyOf = (description) => plain(description).replace(/\s+/g, ' ');

// Acomptes, remises… : l'enregistrement d'une facture les range aussi dans la
// bibliothèque, ce ne sont pas des prix à reproposer.
const BILLING = /^(acompte|deduction|solde|remise|avoir|situation)\b/;

// ── Main d'œuvre ou matériel ? ───────────────────────────────────────────────
//
// Les bases de départ par métier ont été insérées sans type : la base de
// données les a toutes marquées « service », câbles et disjoncteurs compris.
// S'y fier rangerait une couronne de câble sous « Main d'œuvre », et la
// sortirait de l'acompte matériel du devis.

const LABOR_UNITS = new Set(['h', 'jour', 'forfait']);
const PACK_UNITS = new Set([
    'couronne', 'barre', 'sac', 'seau', 'rouleau', 'boite', 'boîte', 'bidon', 'fut', 'fût', 'pot', 'bigbag',
    'panneau', 'feuille', 'palette', 'tonne', 'cartouche', 'paquet', 'kit', 'kg',
]);
const LABOR_CATEGORY = /main d'?\s?oeuvre|\bpose\b|depose|ouvrage|travaux|entretien|maintenance|demolition|deplacement|creation|elagage|terrassement|montage|bricolage|gros oeuvre|peinture & sols/;
const LABOR_START = /^(pose|depose|installation|remplacement|raccordement|creation|mise en|tirage|passage|percement|saignee|deplacement|heure|journee|main d|diagnostic|recherche de panne|depannage|forfait|nettoyage|application|preparation|reparation|entretien|montage|demontage|evacuation|taille|tonte|controle|essai|realisation|reprise|rebouchage|refection|mise a)/;
const GOODS_CATEGORY = new Set([
    'cablage', 'gaines', 'tableau', 'appareillage', 'eclairage', 'domotique', 'securite', 'tuyauterie', 'raccords',
    'sanitaire', 'materiaux', 'consommable', 'chauffage', 'emetteur', 'colle', 'enduits', 'peinture', 'plaques',
    'ossature', 'ferraillage', 'quincaillerie', 'outillage', 'bois', 'isolation', 'protection',
    'regulation', 'hydraulique', 'fumisterie', 'arrosage', 'plantation', 'gazon', 'couverture', 'zinguerie',
    'menuiserie ext', 'menuiserie int', 'parquet', 'revetement', 'climatisation', 'terrasse',
    'cloture', 'amenagement',
]);

/** 'service' (main d'œuvre) ou 'material' (fourniture) pour un article de la bibliothèque. */
export const libraryKind = (entry) => {
    if (entry.type === 'material') return 'material';
    if (num(entry.labor_hours) > 0) return 'service';
    const unit = normalizeUnit(entry.unit).toLowerCase();
    const category = plain(entry.category);
    if (PACK_UNITS.has(unit) || category === 'fournitures') return 'material';
    if (LABOR_UNITS.has(unit) || LABOR_CATEGORY.test(category) || LABOR_START.test(plain(entry.description))) return 'service';
    return GOODS_CATEGORY.has(category) ? 'material' : 'service';
};

// ── Ce que l'artisan utilise ─────────────────────────────────────────────────

/**
 * Nombre de devis où chaque description apparaît, date du dernier, et type
 * choisi par l'artisan la dernière fois.
 * @returns {Map<string, {count:number, last:string, type:string}>}
 */
export const priceUsage = (quotes, { excludeId = null } = {}) => {
    const usage = new Map();
    for (const quote of Array.isArray(quotes) ? quotes : []) {
        // Une facture recopie son devis : la compter doublerait l'usage.
        if (!quote || quote.type === 'invoice' || String(quote.id) === String(excludeId)) continue;
        const seen = new Set();
        const date = String(quote.date || '');
        for (const item of Array.isArray(quote.items) ? quote.items : []) {
            if (!item || item.type === 'section') continue;
            const key = keyOf(item.description);
            if (!key || seen.has(key)) continue;
            seen.add(key);
            const known = usage.get(key) || { count: 0, last: '', type: '' };
            usage.set(key, {
                count: known.count + 1,
                last: date > known.last ? date : known.last,
                type: date >= known.last ? (item.type === 'material' ? 'material' : 'service') : known.type,
            });
        }
    }
    return usage;
};

const byName = (a, b) => a.description.localeCompare(b.description, 'fr', { numeric: true });

/**
 * Bibliothèque prête à choisir : les plus utilisés d'abord, puis le reste par
 * catégorie. Une description n'apparaît qu'une fois (prix le plus récent).
 */
export const rankPriceList = (library, usage = new Map()) => {
    const entries = new Map();
    for (const row of Array.isArray(library) ? library : []) {
        const description = String(row?.description ?? '').trim();
        const key = keyOf(description);
        if (!key || row.type === 'section' || BILLING.test(key) || num(row.price) < 0) continue;
        const updated = String(row.updated_at || row.created_at || '');
        if (entries.has(key) && entries.get(key).updated >= updated) continue;
        const used = usage.get(key);
        entries.set(key, {
            id: row.id,
            key,
            updated,
            description,
            price: num(row.price),
            buying_price: num(row.buying_price),
            unit: normalizeUnit(row.unit),
            category: String(row.category ?? '').trim(),
            supplier: row.supplier,
            reference: row.reference,
            barcode: row.barcode,
            // Un « service » déjà utilisé peut n'être que la valeur reprise de la
            // bibliothèque : seul un choix « matériel » de l'artisan fait foi.
            kind: used?.type === 'material' ? 'material' : libraryKind(row),
            uses: used?.count || 0,
            last: used?.last || '',
        });
    }
    return [...entries.values()].sort((a, b) =>
        b.uses - a.uses
        || b.last.localeCompare(a.last)
        || (a.category || '\uffff').localeCompare(b.category || '\uffff', 'fr')
        || byName(a, b));
};

/**
 * Articles à montrer. Sans recherche : ceux du type demandé. Avec : tous ceux
 * qui correspondent, le type demandé d'abord — un article mal rangé doit rester
 * trouvable.
 */
export const visiblePrices = (ranked, { kind, search = '' }) => {
    if (!String(search).trim()) return ranked.filter(e => e.kind === kind);
    const found = filterLibrary(ranked, { search });
    return [...found.filter(e => e.kind === kind), ...found.filter(e => e.kind !== kind)];
};

/** « 2,5 » → 2.5 ; saisie vide ou illisible → 0. */
export const parseQuantity = (raw) => Math.max(0, Math.round(num(raw) * 1000) / 1000);

/**
 * Lignes de devis pour les articles choisis, dans l'ordre où ils l'ont été.
 * @param {Array<{entry:object, quantity:(string|number)}>} picks
 */
export const pricesToLines = (picks, { firstId = Date.now() } = {}) => picks
    .map(({ entry, quantity }) => ({ entry, quantity: parseQuantity(quantity) }))
    .filter(({ quantity }) => quantity > 0)
    .map(({ entry, quantity }, i) => ({
        id: firstId + i,
        description: entry.description,
        quantity,
        unit: entry.unit || 'u',
        price: entry.price,
        buying_price: entry.buying_price,
        type: entry.kind,
    }));
