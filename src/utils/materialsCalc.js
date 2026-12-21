/**
 * Calculs de la calculatrice matériaux (devis).
 *
 * Chaque fonction renvoie `quantity` — la valeur à reporter dans la ligne du
 * devis — avec son `unit` affichable, et `details`, la phrase qui explique le
 * calcul. `quantity` vaut 0 tant que la saisie ne permet pas de calculer :
 * l'appelant ne doit alors rien appliquer.
 */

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
    if (!base) return { quantity: 0, unit: 'm', coils: 0, coilSize: coil, details: '' };
    const pct = Math.max(0, Number(margin) || 0);
    // Arrondi à 6 décimales avant le plafond : 50 × 1,1 vaut 55,00000000000001.
    const quantity = Math.ceil(Number((base * (1 + pct / 100)).toFixed(6)));
    const coils = Math.ceil(quantity / coil);
    const runCount = num(runs);
    return {
        quantity,
        unit: 'm',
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
        details: `${fr(surface, 2)} m² + ${pct} % de chutes = ${fr(quantity, 2)} m² à commander.`,
    };
};
