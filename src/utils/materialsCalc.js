/**
 * Calculs de la calculatrice matériaux (devis).
 *
 * Les calculs de quantité (câble, peinture, carrelage) renvoient `quantity` —
 * la valeur à reporter dans la ligne du devis —, `unit` pour l'affichage,
 * `lineUnit` pour l'unité de la ligne, et `details`, la phrase qui explique
 * le calcul. `quantity` vaut 0 tant que la saisie ne permet pas de calculer :
 * l'appelant ne doit alors rien appliquer.
 *
 * Placo et béton donnent plusieurs fournitures à la fois : ils renvoient `rows`,
 * chaque ligne ayant sa propre quantité à reporter.
 *
 * Chute de tension et remplissage de conduit sont des aides au
 * dimensionnement : rien à reporter dans le devis.
 */

import { LEGACY_TRADE_KEY_MAP } from '../constants/trades';

const num = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
};

const fr = (value, digits = 1) => value.toFixed(digits).replace('.', ',');

// Plafond à 6 décimales près : 50 × 1,1 vaut 55,00000000000001.
const ceil = (value) => Math.ceil(Number(value.toFixed(6)));

export const COIL_SIZES = [25, 50, 100];
export const POT_SIZES = [1, 2.5, 5, 10, 15];

/**
 * Câble / gaine : longueur d'un tirage × nombre de tirages, plus les chutes.
 * La quantité est en mètres, arrondie au mètre supérieur ; `coils` donne
 * l'équivalent en couronnes entières.
 */
export const computeCable = ({ length, runs = 1, margin = 10, coilSize = 100 }) => {
    const base = num(length) * num(runs);
    const coil = num(coilSize) || 100;
    if (!base) return { quantity: 0, unit: 'm', lineUnit: 'ml', coils: 0, coilSize: coil, details: '' };
    const pct = Math.max(0, Number(margin) || 0);
    // Arrondi à 6 décimales avant le plafond : 50 × 1,1 vaut 55,00000000000001.
    const quantity = Math.ceil(Number((base * (1 + pct / 100)).toFixed(6)));
    const coils = Math.ceil(quantity / coil);
    const runCount = num(runs);
    return {
        quantity,
        unit: 'm',
        lineUnit: 'ml',
        coils,
        coilSize: coil,
        details: `${fr(num(length))} m × ${runCount} tirage${runCount > 1 ? 's' : ''} = ${fr(base)} m, + ${pct} % de chutes.`,
    };
};

/** Peinture : la quantité est un nombre de pots, pas des litres. */
export const computePaint = ({ area, coats = 2, coverage = 10, containerSize = 10 }) => {
    const surface = num(area) * num(coats);
    const pot = num(containerSize) || 10;
    const liters = surface / (num(coverage) || 10);
    if (!liters) return { quantity: 0, unit: `pot de ${fr(pot, pot % 1 ? 1 : 0)} L`, liters: 0, details: '' };
    const quantity = Math.ceil(Number((liters / pot).toFixed(6)));
    const potLabel = `${fr(pot, pot % 1 ? 1 : 0)} L`;
    return {
        quantity,
        unit: `pot${quantity > 1 ? 's' : ''} de ${potLabel}`,
        lineUnit: 'pot',
        liters,
        details: `${fr(surface)} m² à couvrir (${num(coats)} couche${num(coats) > 1 ? 's' : ''}) : ${fr(liters)} L nécessaires.`,
    };
};

/** Carrelage / sol : surface plus les chutes, en m². */
export const computeTiling = ({ area, margin = 10 }) => {
    const surface = num(area);
    if (!surface) return { quantity: 0, unit: 'm²', details: '' };
    const pct = Math.max(0, Number(margin) || 0);
    const quantity = Math.ceil(Number((surface * (1 + pct / 100) * 100).toFixed(4))) / 100;
    return {
        quantity,
        unit: 'm²',
        lineUnit: 'm2',
        details: `${fr(surface, 2)} m² + ${pct} % de chutes = ${fr(quantity, 2)} m² à commander.`,
    };
};

// ── Placo : cloison et doublage sur ossature ───────────────────────────────

export const PLATE_WIDTH = 1.2;
export const PLATE_LENGTHS = [2.5, 2.6, 2.7, 2.8, 3];
export const RAIL_LENGTH = 3;

// Consommations par m² et par face, tirées des quantitatifs Placo
// (L'Intégrale 2021-2022, cloisons distributives et doublages sur montants).
// Vis selon l'entraxe des montants, en cm ; en double peau la première plaque
// n'est que pointée.
const SCREWS_PER_M2 = { 40: { outer: 15, inner: 4 }, 60: { outer: 11, inner: 3 } };
const TAPE_PER_M2 = 1.4; // m
const COMPOUND_PER_M2 = 0.33; // kg d'enduit en poudre

/**
 * Fournitures d'une cloison (2 faces) ou d'un doublage (1 face) en BA13.
 *
 * Une plaque plus longue que la hauteur est recoupée : elle ne couvre que
 * 1,20 m × hauteur. Les ouvertures se déduisent des plaques, vis, bande et
 * enduit, pas de l'ossature (les montants retirés servent aux chevêtres).
 *
 * `walls` réunit plusieurs parois du même type ; un mur sans longueur ou sans
 * hauteur est ignoré, un mur dont les ouvertures dépassent la surface bloque
 * le calcul. Les montants se comptent mur par mur, le reste sur le total.
 *
 * @returns {{ready: boolean, rows: {key: string, label: string, quantity: number, unit: string, lineUnit: string, hint?: string}[], details: string, spacingWarning: boolean, openingsTooLarge: boolean}}
 */
export const computeDrywall = ({
    length, height, openings = 0, walls = [{ length, height, openings }], kind = 'cloison', layers = 1, spacing = 60,
    doubleStuds = false, plateLength = 2.5, margin = 10,
}) => {
    const measured = walls
        .map((w) => ({ l: num(w.length), h: num(w.height), area: num(w.length) * num(w.height) - num(w.openings) }))
        .filter((w) => w.l && w.h);
    // Placo limite le doublage à simple peau de BA13 à 40 cm d'entraxe.
    const spacingWarning = kind === 'doublage' && layers === 1 && spacing > 40;
    const openingsTooLarge = measured.some((w) => w.area <= 0);
    if (!measured.length || openingsTooLarge) return { ready: false, rows: [], details: '', spacingWarning, openingsTooLarge };

    const faces = kind === 'doublage' ? 1 : 2;
    const loss = 1 + Math.max(0, Number(margin) || 0) / 100;
    const plate = num(plateLength) || 2.5;
    const l = measured.reduce((sum, w) => sum + w.l, 0);
    const area = measured.reduce((sum, w) => sum + w.area, 0);
    const faceArea = area * faces;
    const plates = ceil(measured.reduce(
        (sum, w) => sum + (w.area * faces * layers * loss) / (PLATE_WIDTH * Math.min(plate, w.h)), 0,
    ));
    const rails = ceil((2 * l * loss) / RAIL_LENGTH);
    const studsByHeight = new Map();
    measured.forEach((w) => {
        const count = (ceil(w.l / (spacing / 100)) + 1) * (doubleStuds ? 2 : 1);
        studsByHeight.set(w.h, (studsByHeight.get(w.h) || 0) + count);
    });
    const studs = [...studsByHeight.values()].reduce((sum, count) => sum + count, 0);
    const studHint = studsByHeight.size === 1
        ? `à recouper à ${fr(measured[0].h, 2)} m`
        : [...studsByHeight].map(([h, count]) => `${count} à ${fr(h, 2)} m`).join(', ');
    const screws = SCREWS_PER_M2[spacing] || SCREWS_PER_M2[60];

    const rows = [
        { key: 'plates', label: `Plaques BA13 1,20 × ${fr(plate, 2)} m`, quantity: plates, unit: 'plaques', lineUnit: 'unité' },
        { key: 'rails', label: `Rails de ${RAIL_LENGTH} m`, quantity: rails, unit: 'barres', lineUnit: 'barre', hint: `${fr(2 * l)} m haut et bas` },
        { key: 'studs', label: 'Montants', quantity: studs, unit: 'montants', lineUnit: 'unité', hint: studHint },
        ...(layers === 2
            ? [
                { key: 'screws25', label: 'Vis TTPC 25 (1re peau)', quantity: ceil(faceArea * screws.inner), unit: 'vis', lineUnit: 'unité' },
                { key: 'screws35', label: 'Vis TTPC 35 (2e peau)', quantity: ceil(faceArea * screws.outer), unit: 'vis', lineUnit: 'unité' },
            ]
            : [{ key: 'screws25', label: 'Vis TTPC 25', quantity: ceil(faceArea * screws.outer), unit: 'vis', lineUnit: 'unité' }]),
        { key: 'tape', label: 'Bande à joint', quantity: ceil(faceArea * TAPE_PER_M2), unit: 'm', lineUnit: 'ml' },
        { key: 'compound', label: 'Enduit à joint en poudre', quantity: ceil(faceArea * COMPOUND_PER_M2), unit: 'kg', lineUnit: 'kg' },
    ];
    return {
        ready: true,
        rows,
        spacingWarning,
        openingsTooLarge,
        details: `${fr(area, 2)} m² de paroi${measured.length > 1 ? ` sur ${measured.length} murs` : ''}, ${faces} face${faces > 1 ? 's' : ''}, ${layers} plaque${layers > 1 ? 's' : ''} par face. Plaques et rails : + ${Math.round((loss - 1) * 100)} % de chutes.`,
    };
};

// ── Béton ──────────────────────────────────────────────────────────────────

/**
 * Dosages courants, pour 1 m³ en place : kg de ciment, sable, gravier secs ;
 * litres d'eau, humidité du sable comprise.
 *
 * Ciment : mémo chantier AQC « Fondations maisons individuelles » (propreté
 * 150 ; semelle à sec 250, armée 300 ; armée dans l'eau 400) et calepin CAPEB
 * (semelle armée 350). Le 350 kg recoupe les fiches Lafarge L'Original
 * (500 L de sable, 700 L de gravillons, 170 L d'eau) et Cemex Mélange à béton
 * (2 t de granulats, 170 L). Eau des autres dosages : 140 à 200 L/m³ selon Cimbéton (G11). Leurs
 * sable et gravier sont des ordres de grandeur, calés pour que les volumes absolus des
 * constituants fassent bien 1 m³.
 */
export const CONCRETE_MIXES = [
    { cement: 150, label: '150 kg/m³ (béton de propreté)', sand: 850, gravel: 1250, water: 140 },
    { cement: 250, label: '250 kg/m³ (semelle non armée, mini)', sand: 800, gravel: 1200, water: 150 },
    { cement: 300, label: '300 kg/m³ (semelle armée, mini)', sand: 780, gravel: 1180, water: 160 },
    { cement: 350, label: '350 kg/m³ (béton armé courant)', sand: 750, gravel: 1150, water: 175 },
    { cement: 400, label: "400 kg/m³ (semelle armée dans l'eau)", sand: 700, gravel: 1080, water: 190 },
];
export const CEMENT_BAGS = [25, 35];

/**
 * Béton d'une dalle, d'une semelle ou de plots : volume à commander, et de
 * quoi le gâcher sur place. `thickness` est en cm. Pour un poteau rond
 * (`shape: 'poteau'`), `diameter` est en cm et `height` en m.
 */
export const computeConcrete = ({ shape = 'dalle', length, width, thickness, diameter, height, count = 1, margin = 10, cement = 350, bagSize = 25 }) => {
    const unitVolume = shape === 'poteau'
        ? Math.PI * (num(diameter) / 200) ** 2 * num(height)
        : num(length) * num(width) * (num(thickness) / 100);
    const net = unitVolume * num(count);
    if (!net) return { ready: false, rows: [], details: '' };
    const pct = Math.max(0, Number(margin) || 0);
    const volume = net * (1 + pct / 100);
    const mix = CONCRETE_MIXES.find((m) => m.cement === cement) || CONCRETE_MIXES[3];
    const bag = num(bagSize) || 25;
    const tonnes = (kg) => ceil((volume * kg) / 10) / 100;
    return {
        ready: true,
        rows: [
            { key: 'volume', label: 'Volume de béton', quantity: ceil(volume * 100) / 100, unit: 'm³', lineUnit: 'm3' },
            { key: 'cement', label: `Ciment, sacs de ${bag} kg`, quantity: ceil((volume * mix.cement) / bag), unit: 'sacs', lineUnit: 'sac', hint: `${ceil(volume * mix.cement)} kg` },
            { key: 'sand', label: 'Sable', quantity: tonnes(mix.sand), unit: 't', lineUnit: 'tonne' },
            { key: 'gravel', label: 'Gravier', quantity: tonnes(mix.gravel), unit: 't', lineUnit: 'tonne' },
        ],
        details: `${fr(net, 2)} m³ + ${pct} % de pertes. Eau : environ ${ceil(volume * mix.water)} L au total, moins celle du sable humide.`,
    };
};

// ── Outils proposés selon le métier ────────────────────────────────────────

/** Tous les outils, dans l'ordre d'affichage. */
export const CALCULATOR_TOOLS = ['cable', 'voltage', 'conduit', 'paint', 'tiling', 'drywall', 'concrete'];

const TRADE_TOOLS = {
    electricien: ['cable', 'voltage', 'conduit'],
    peintre: ['paint'],
    carreleur: ['tiling'],
    plaquiste: ['drywall', 'paint'],
    macon: ['concrete'],
    multiservice: ['cable', 'paint', 'tiling', 'drywall', 'concrete'],
};

/**
 * Outils affichés d'emblée pour un métier. Un métier sans outil dédié reçoit
 * les calculs de quantités courants ; le reste s'ouvre par « Tous les outils ».
 */
export const toolsForTrade = (trade) => {
    const key = LEGACY_TRADE_KEY_MAP[trade] || trade;
    return TRADE_TOOLS[key] || ['cable', 'paint', 'tiling'];
};

// ── Chute de tension ───────────────────────────────────────────────────────

export const CABLE_SECTIONS = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240];
// Résistivité en service normal (1,25 × ρ à 20 °C), en Ω·mm²/m.
const RESISTIVITY = { cuivre: 0.0225, alu: 0.036 };
// L'aluminium ne se pose pas en petites sections.
const MIN_SECTION = { cuivre: 1.5, alu: 16 };
const REACTANCE = 0.00008; // Ω/m
const PHASE_VOLTAGE = 230;

/** Chute de tension d'une section donnée : volts (phase-neutre) et % de 230 V. */
export const voltageDropFor = ({ section, length, current, phases = 'mono', metal = 'cuivre', cosPhi = 0.8 }) => {
    const cos = Math.min(1, Math.max(0, Number(cosPhi) || 0));
    const sin = Math.sqrt(1 - cos * cos);
    const b = phases === 'tri' ? 1 : 2;
    const rho = RESISTIVITY[metal] || RESISTIVITY.cuivre;
    const volts = b * num(current) * num(length) * ((rho / num(section)) * cos + REACTANCE * sin);
    return { section, volts, percent: (volts / PHASE_VOLTAGE) * 100 };
};

// Section cuivre mini selon le calibre du disjoncteur, en logement
// (NF C 15-100, tableau 10-1F, repris par Nexans). Au-delà de 32 A la section
// dépend du mode de pose : pas de plancher.
const SECTION_BY_RATING = [[16, 1.5], [20, 2.5], [25, 4], [32, 6]];

/** Section mini imposée par le calibre, ou null si le tableau ne couvre pas le cas. */
export const minSectionForCurrent = (current, metal = 'cuivre') => {
    if (metal !== 'cuivre' || !num(current)) return null;
    const row = SECTION_BY_RATING.find(([rating]) => num(current) <= rating);
    return row ? row[1] : null;
};

/**
 * Plus petite section normalisée qui tient la chute de tension sous `limit` %,
 * sans descendre sous la section qu'impose le calibre (cuivre, jusqu'à 32 A).
 * Au-delà, ou en aluminium, seule la chute de tension est regardée :
 * l'intensité admissible et la protection restent à vérifier.
 *
 * @returns {{ready: boolean, best: object|null, rows: object[], dropSection: number|null, ratingSection: number|null}}
 *   `rows` : la section retenue et ses voisines, pour comparer ; `best` est
 *   null si même 240 mm² ne suffit pas ; `dropSection` : ce que la chute de
 *   tension demanderait seule ; `ratingSection` : le plancher du calibre.
 */
export const computeVoltageDrop = ({ length, current, phases = 'mono', metal = 'cuivre', cosPhi = 0.8, limit = 3 }) => {
    if (!num(length) || !num(current)) return { ready: false, best: null, rows: [], dropSection: null, ratingSection: null };
    const sections = CABLE_SECTIONS.filter((s) => s >= (MIN_SECTION[metal] || 1.5));
    const all = sections.map((section) => voltageDropFor({ section, length, current, phases, metal, cosPhi }));
    const max = num(limit) || 3;
    const ratingSection = minSectionForCurrent(current, metal);
    const dropIndex = all.findIndex((row) => row.percent <= max + 1e-9);
    if (dropIndex === -1) return { ready: true, best: null, rows: all.slice(-2), dropSection: null, ratingSection };
    const index = Math.max(dropIndex, all.findIndex((row) => row.section >= (ratingSection || 0)));
    return {
        ready: true,
        best: all[index],
        rows: all.slice(Math.max(0, index - 1), index + 2),
        dropSection: all[dropIndex].section,
        ratingSection,
    };
};

// ── Remplissage de conduit (règle du tiers) ────────────────────────────────

// Section d'occupation d'un conducteur H07V-U/R isolant compris, en mm².
// Valeurs recoupées sur plusieurs cours d'électrotechnique ; le 25 mm² et le
// Ø 63 n'ont pas pu l'être et sont laissés de côté.
export const CONDUCTOR_AREAS = { 1.5: 8.55, 2.5: 11.9, 4: 15.2, 6: 22.9, 10: 36.3, 16: 50.3 };
// Section utile d'un conduit ICTA : le tiers de sa section intérieure, en mm².
export const CONDUIT_SIZES = [
    { diameter: 16, usable: 30 },
    { diameter: 20, usable: 52 },
    { diameter: 25, usable: 88 },
    { diameter: 32, usable: 155 },
    { diameter: 40, usable: 255 },
    { diameter: 50, usable: 410 },
];

/**
 * Diamètre mini de gaine ICTA pour un lot de conducteurs.
 * @param {{count: number, section: number}[]} groups
 * @returns {{ready: boolean, total: number, conduit: object|null, fill: number}}
 *   `fill` : part de la section utile occupée, en % ; `conduit` est null
 *   au-delà du Ø 50.
 */
export const computeConduit = (groups) => {
    const total = (groups || []).reduce(
        (sum, g) => sum + Math.floor(num(g.count)) * (CONDUCTOR_AREAS[g.section] || 0), 0,
    );
    if (!total) return { ready: false, total: 0, conduit: null, fill: 0 };
    const conduit = CONDUIT_SIZES.find((c) => total <= c.usable + 1e-9) || null;
    return { ready: true, total, conduit, fill: conduit ? (total / conduit.usable) * 100 : 0 };
};
