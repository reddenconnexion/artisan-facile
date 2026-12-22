/**
 * Calculs de la calculatrice matériaux (devis).
 *
 * Les calculs de quantité (câble, peinture, carrelage) renvoient `quantity` —
 * la valeur à reporter dans la ligne du devis —, `unit` pour l'affichage,
 * `lineUnit` pour l'unité de la ligne, et `details`, la phrase qui explique
 * le calcul. `quantity` vaut 0 tant que la saisie ne permet pas de calculer :
 * l'appelant ne doit alors rien appliquer.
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

// ── Outils proposés selon le métier ────────────────────────────────────────

/** Tous les outils, dans l'ordre d'affichage. */
export const CALCULATOR_TOOLS = ['cable', 'voltage', 'conduit', 'paint', 'tiling'];

const TRADE_TOOLS = {
    electricien: ['cable', 'voltage', 'conduit'],
    peintre: ['paint'],
    carreleur: ['tiling'],
    plaquiste: ['paint'],
    multiservice: ['cable', 'paint', 'tiling'],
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
