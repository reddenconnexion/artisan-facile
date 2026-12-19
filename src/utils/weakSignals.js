import { trackEvent } from './analytics';

/**
 * Signaux faibles de friction et porte d'entrée unique vers le formulaire
 * de retour.
 *
 * Version du 28 novembre : au deuxième signal du même type (dictée en
 * erreur, doublon de brouillon…), un toast proposait d'écrire un retour.
 * Rapport du 19 décembre : 5 propositions, 0 acceptée, et deux autres
 * sollicitations (sondage après PDF, QCM) également toutes fermées. On ne
 * propose plus rien à chaud : les signaux sont seulement comptés et tracés,
 * pour l'analyse ; l'artisan a une porte discrète (« Un souci ? Dites-le
 * nous ») quand il le décide, et la collecte active se fait par e-mail.
 */

/** Événement fenêtre écouté par la mise en page : ouvre le formulaire de retour. */
export const OPEN_FEEDBACK_EVENT = 'af:open-feedback';

/** Ouvre le formulaire de retour, en notant d'où vient la demande. */
export const openFeedback = (source = 'inconnue') => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(OPEN_FEEDBACK_EVENT, { detail: { source } }));
};

const THRESHOLD = 2;
const key = (kind) => `af_weak_signal_${kind}`;

/**
 * Compte une occurrence d'un signal faible. Au seuil, trace un événement
 * d'analyse (une fois par type et par session), sans rien afficher.
 * @returns {boolean} true au franchissement du seuil
 */
export const registerWeakSignal = (kind, details = {}) => {
    let count = 1;
    let signaled = false;
    try {
        const raw = sessionStorage.getItem(key(kind));
        const prev = raw ? JSON.parse(raw) : { count: 0, signaled: false };
        count = (prev.count || 0) + 1;
        signaled = !!prev.signaled;
        sessionStorage.setItem(key(kind), JSON.stringify({ count, signaled }));
    } catch { /* stockage indisponible : on ne compte qu'en mémoire */ }

    if (count >= THRESHOLD && !signaled) {
        try { sessionStorage.setItem(key(kind), JSON.stringify({ count, signaled: true })); } catch { /* ignore */ }
        trackEvent('signal_faible_seuil', { kind, count, ...details });
        return true;
    }
    return false;
};

/** Pour les tests. */
export const __resetWeakSignalsForTests = () => {
    try {
        Object.keys(sessionStorage).filter((k) => k.startsWith('af_weak_signal_')).forEach((k) => sessionStorage.removeItem(k));
    } catch { /* ignore */ }
};
