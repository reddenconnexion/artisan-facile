// Lecture directe de la session gardée par supabase-js sur l'appareil.
//
// supabase.auth.getSession() attend le renouvellement du jeton (il expire
// toutes les heures) : sur un réseau faible, l'ouverture de l'appli restait
// bloquée dessus. Ce qui est lu ici ne sert qu'à l'affichage immédiat ; les
// données restent protégées par le serveur, qui exige un jeton valide.

import { needsMfaChallenge } from './mfa';

const TOKEN_KEY = /^sb-.+-auth-token$/;

const decodePayload = (jwt) => {
    const part = String(jwt).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part));
};

/**
 * @returns {{ userId: string, mfaRequired: boolean }|null} null si aucune
 *   session exploitable : l'appli suit alors le chemin normal.
 */
export const readStoredSession = (storage = globalThis.localStorage) => {
    try {
        for (let i = 0; i < storage.length; i += 1) {
            const key = storage.key(i);
            if (!TOKEN_KEY.test(key)) continue;
            const session = JSON.parse(storage.getItem(key));
            const { aal } = decodePayload(session.access_token);
            if (!session.refresh_token || !session.user?.id || !aal) return null;
            const hasFactor = (session.user.factors || []).some((f) => f.status === 'verified');
            return {
                userId: session.user.id,
                mfaRequired: needsMfaChallenge({ currentLevel: aal, nextLevel: hasFactor ? 'aal2' : aal }),
            };
        }
    } catch {
        // Stockage indisponible ou contenu illisible.
    }
    return null;
};

/** Retour d'un lien de connexion (email, OAuth) : la session est dans l'adresse, pas sur l'appareil. */
export const hasAuthParams = ({ hash = '', search = '' }) =>
    /access_token=|refresh_token=|error_code=/.test(hash) || /[?&](code|token_hash)=/.test(search);
