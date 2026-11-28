import { trackEvent } from './analytics';

/**
 * Signaux faibles de friction : un artisan qui subit deux fois de suite la
 * même difficulté (dictée en erreur, brouillon recréé en doublon…) n'écrit
 * presque jamais de retour spontanément (2 retours en onze mois). On lui
 * tend la main à ce moment précis, via un événement que la mise en page
 * écoute pour proposer le formulaire de retour.
 *
 * Compteurs en sessionStorage : une proposition par type et par session.
 */

export const HELP_EVENT = 'af:offer-help';

const THRESHOLD = 2;

const key = (kind) => `af_weak_signal_${kind}`;

/** Enregistre une occurrence ; déclenche la proposition d'aide au seuil. */
export const registerWeakSignal = (kind, details = {}) => {
    let count = 1;
    let offered = false;
    try {
        const raw = sessionStorage.getItem(key(kind));
        const prev = raw ? JSON.parse(raw) : { count: 0, offered: false };
        count = (prev.count || 0) + 1;
        offered = !!prev.offered;
        sessionStorage.setItem(key(kind), JSON.stringify({ count, offered }));
    } catch { /* stockage indisponible : on ne compte qu'en mémoire */ }

    if (count >= THRESHOLD && !offered) {
        try { sessionStorage.setItem(key(kind), JSON.stringify({ count, offered: true })); } catch { /* ignore */ }
        trackEvent('aide_proposee', { kind, count });
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(HELP_EVENT, { detail: { kind, count, ...details } }));
        }
        return true;
    }
    return false;
};

/** Message adapté au type de difficulté, pour la proposition d'aide. */
export const helpMessageFor = (kind) => {
    switch (kind) {
        case 'memo_erreur':
            return 'La dictée vocale vous résiste. Dites-nous en deux mots ce qui se passe, on regarde.';
        case 'doublon_brouillon':
            return 'Vous recréez un document qui existe déjà en brouillon. Quelque chose vous gêne pour le retrouver ?';
        case 'pdf_profil_incomplet':
            return 'Le PDF part sans vos mentions légales. Un souci pour compléter votre profil ?';
        default:
            return 'On dirait que quelque chose coince. Dites-le nous en deux mots.';
    }
};

/** Pour les tests. */
export const __resetWeakSignalsForTests = () => {
    try {
        Object.keys(sessionStorage).filter((k) => k.startsWith('af_weak_signal_')).forEach((k) => sessionStorage.removeItem(k));
    } catch { /* ignore */ }
};
