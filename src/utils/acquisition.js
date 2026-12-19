/**
 * Source d'acquisition : d'où vient un visiteur qui finit par s'inscrire.
 *
 * Le rapport du 19 décembre a vu 29 inscriptions en deux semaines sans
 * pouvoir dire d'où elles venaient (pages métier, référencement, bouche à
 * oreille…). On garde, pour la durée de l'onglet, la première page vue,
 * le site d'origine et les éventuels paramètres utm, et l'inscription les
 * range dans les métadonnées du compte. Aucune donnée personnelle.
 */

const KEY = 'af_acquisition';

const pick = (params, name) => {
    const v = params.get(name);
    return v ? String(v).slice(0, 80) : undefined;
};

/** À appeler une fois au chargement, avant le routeur. */
export const captureAcquisition = () => {
    if (typeof window === 'undefined') return;
    try {
        if (sessionStorage.getItem(KEY)) return; // première page seulement
        const url = new URL(window.location.href);
        const params = url.searchParams;
        let referrerHost;
        try {
            const ref = document.referrer ? new URL(document.referrer) : null;
            referrerHost = ref && ref.host !== url.host ? ref.host.slice(0, 80) : undefined;
        } catch { referrerHost = undefined; }
        const data = {
            landing: (url.pathname || '/').slice(0, 120),
            referrer: referrerHost,
            utm_source: pick(params, 'utm_source'),
            utm_medium: pick(params, 'utm_medium'),
            utm_campaign: pick(params, 'utm_campaign'),
            at: new Date().toISOString(),
        };
        Object.keys(data).forEach((k) => data[k] === undefined && delete data[k]);
        sessionStorage.setItem(KEY, JSON.stringify(data));
    } catch { /* stockage indisponible */ }
};

/** Ce que l'inscription joint aux métadonnées du compte (ou null). */
export const getAcquisition = () => {
    try {
        const raw = sessionStorage.getItem(KEY);
        return raw ? JSON.parse(raw) : null;
    } catch { return null; }
};
