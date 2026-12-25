// TVA d'un document : taux par ligne, ventilation et autoliquidation.
//
// Trois régimes, portés par deux colonnes de `quotes` :
//   • standard      : include_tva = true. Chaque ligne porte son taux
//                     (`tva_rate`) ; une ligne sans taux est à 20 %, comme tous
//                     les documents créés avant les taux réduits ;
//   • franchise     : include_tva = false (art. 293 B du CGI) ;
//   • autoliquidation : include_tva = true ET reverse_charge = true
//                     (sous-traitance BTP, art. 283-2 nonies du CGI). L'artisan
//                     est bien assujetti, mais c'est son client qui paie la TVA.
//
// Même convention que l'e-facture (computeLines, superpdp.ts) et que la RPC
// select_quote_options : toute évolution ici se répercute là-bas.

export const DEFAULT_TVA_RATE = 20;
export const TVA_RATES = [20, 10, 5.5];

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v) => parseFloat(v) || 0;
const hasRate = (v) => v != null && v !== '' && Number.isFinite(Number(v));

/** « 5.5 » → « 5,5 % » (« 5.5% » en anglais). */
export const formatTvaRate = (rate, lang = 'fr') =>
    (lang === 'en' ? `${Number(rate)}%` : `${String(Number(rate)).replace('.', ',')} %`);

/** 'franchise' | 'reverse' | 'standard' */
export const vatMode = (doc) => {
    if (doc?.include_tva === false) return 'franchise';
    return doc?.reverse_charge === true ? 'reverse' : 'standard';
};

export const isReverseCharge = (doc) => vatMode(doc) === 'reverse';

/** Aucune TVA n'est ajoutée au document (franchise ou autoliquidation). */
export const hasNoVat = (doc) => vatMode(doc) !== 'standard';

/** Taux d'une ligne (20 % si elle n'en porte pas). */
export const lineTvaRate = (item) => (hasRate(item?.tva_rate) ? Number(item.tva_rate) : DEFAULT_TVA_RATE);

// Poste fusionné du mode « poste global » : line_total sans quantité ni prix.
const lineHT = (item) => (item.line_total != null && item.line_total !== ''
    ? num(item.line_total)
    : num(item.quantity) * num(item.price));

/**
 * Montants HT d'une ligne par taux : [[taux, HT], …]. Un poste fusionné par le
 * serveur porte sa ventilation (`vat_bases`) quand ses lignes n'étaient pas
 * toutes à 20 %.
 */
export const lineVatParts = (item) => {
    if (item?.vat_bases && typeof item.vat_bases === 'object') {
        return Object.entries(item.vat_bases).map(([rate, ht]) => [Number(rate), num(ht)]);
    }
    return [[lineTvaRate(item), lineHT(item)]];
};

/** Taux présents sur une ligne, du plus élevé au plus bas. */
export const lineTvaRates = (item) =>
    [...new Set(lineVatParts(item).map(([rate]) => rate))].sort((a, b) => b - a);

export const isFirmLine = (item) => !!item && item.type !== 'section' && !item.is_optional;

/**
 * Totaux et ventilation de TVA des lignes fermes (ni sections, ni options).
 *
 * Avec plusieurs taux, la TVA est arrondie taux par taux : les montants
 * imprimés s'additionnent exactement. Avec un seul taux, elle n'est pas
 * arrondie, comme avant.
 *
 * @returns {{ht:number, tva:number, ttc:number, groups:{rate:number, base:number, tax:number}[]}}
 */
export function computeVat(doc, items = doc?.items) {
    const mode = vatMode(doc);
    const bases = new Map();
    let ht = 0;
    for (const item of (items || []).filter(isFirmLine)) {
        const amount = lineHT(item);
        ht += amount;
        if (mode !== 'standard') continue;
        for (const [rate, base] of lineVatParts(item)) {
            if (base !== 0) bases.set(rate, (bases.get(rate) || 0) + base);
        }
    }
    const rates = [...bases.keys()].sort((a, b) => b - a);
    const several = rates.length > 1;
    const groups = rates.map((rate) => {
        const base = bases.get(rate);
        const tax = (base * rate) / 100;
        return { rate, base, tax: several ? round2(tax) : tax };
    });
    const tva = groups.reduce((sum, g) => sum + g.tax, 0);
    return { ht, tva, ttc: ht + tva, groups };
}

/** Taux distincts des lignes chiffrées, options comprises. */
export const distinctTvaRates = (items) => [...new Set((items || [])
    .filter((i) => i && i.type !== 'section' && lineHT(i) !== 0)
    .flatMap(lineTvaRates))].sort((a, b) => b - a);

/** Le choix du taux se fait ligne par ligne (demandé, ou taux déjà mélangés). */
export const showsTvaPerLine = (doc) => vatMode(doc) === 'standard'
    && (doc?.tva_per_line === true || distinctTvaRates(doc?.items).length > 1);

/** Taux proposé aux nouvelles lignes : le plus fréquent des lignes chiffrées. */
export function mainTvaRate(items, fallback = DEFAULT_TVA_RATE) {
    const counts = new Map();
    for (const item of items || []) {
        if (!item || item.type === 'section' || lineHT(item) === 0) continue;
        const rate = lineTvaRate(item);
        counts.set(rate, (counts.get(rate) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
}

/** Donne le taux du document aux lignes qui n'en portent pas encore. */
export function withDefaultTvaRate(items, rate) {
    if (!items?.some((i) => i.type !== 'section' && !hasRate(i.tva_rate))) return items;
    return items.map((i) => (i.type === 'section' || hasRate(i.tva_rate) ? i : { ...i, tva_rate: rate }));
}

/**
 * Bases HT par taux d'un document entier. Un document importé (is_external) n'a
 * pas de lignes fiables : son taux se lit dans ses totaux saisis à la main.
 *
 * @returns {{rate:number|null, base:number}[]} rate null : pas de TVA.
 */
export function docVatBases(doc, items = doc?.items) {
    if (doc?.is_external) {
        const ht = num(doc.total_ht ?? doc.manual_total_ht);
        const tva = num(doc.total_tva ?? doc.manual_total_tva);
        if (ht === 0) return [];
        const exact = (tva / ht) * 100;
        const rate = TVA_RATES.find((r) => Math.abs(r - exact) < 0.1) ?? round2(exact);
        return [{ rate: hasNoVat(doc) ? null : rate, base: ht }];
    }
    const { ht, groups } = computeVat(doc, items);
    if (hasNoVat(doc)) return ht !== 0 ? [{ rate: null, base: ht }] : [];
    return groups.map(({ rate, base }) => ({ rate, base }));
}

/** Additionne des bases par taux, éventuellement pondérées. */
export function mergeVatBases(...lists) {
    const map = new Map();
    for (const { rate, base } of lists.flat()) map.set(rate, (map.get(rate) || 0) + base);
    return [...map.entries()].map(([rate, base]) => ({ rate, base })).filter((g) => Math.abs(g.base) > 0.005);
}

export const scaleVatBases = (bases, factor) => bases.map((g) => ({ ...g, base: g.base * factor }));

export const basesHT = (bases) => bases.reduce((sum, g) => sum + g.base, 0);
export const basesTTC = (bases) => bases.reduce((sum, g) => sum + g.base * (1 + (g.rate || 0) / 100), 0);

/**
 * Une ligne de facture par taux (acompte, déduction, avoir partiel). La mention
 * du taux n'apparaît dans la désignation que s'il y en a plusieurs.
 *
 * @param {{rate:number|null, base:number}[]} bases
 * @param {object} line Champs communs ; `description` sert de libellé.
 */
export function linesFromVatBases(bases, line) {
    const startId = Date.now();
    return bases.map(({ rate, base }, index) => ({
        ...line,
        id: startId + index + Math.random(),
        description: bases.length > 1 && rate != null
            ? `${line.description.trim()} — part à ${formatTvaRate(rate)}`
            : line.description,
        quantity: 1,
        unit: 'forfait',
        price: base,
        ...(rate != null ? { tva_rate: rate } : {}),
    }));
}

/** Clé TVA intracommunautaire française : (12 + 3 × (SIREN mod 97)) mod 97. */
export const vatNumberFromSiret = (siret) => {
    const siren = String(siret ?? '').replace(/\D/g, '').slice(0, 9);
    if (siren.length !== 9) return '';
    return `FR${String((12 + 3 * (Number(siren) % 97)) % 97).padStart(2, '0')}${siren}`;
};

export const normalizeVatNumber = (value) => String(value ?? '').replace(/[\s.-]/g, '').toUpperCase();

/** Vide accepté ; sinon FR + clé (2 caractères) + SIREN (9 chiffres). */
export const isValidVatNumber = (value) => {
    const vat = normalizeVatNumber(value);
    return vat === '' || /^FR[0-9A-Z]{2}\d{9}$/.test(vat);
};
