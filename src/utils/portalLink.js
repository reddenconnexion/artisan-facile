// Lien de l'espace client (/p/:token) d'un client.
//
// L'espace client regroupe devis, factures, règlements, photos et messages,
// mais il n'était proposé au client que dans le mail d'envoi d'un document.
// Ce module centralise la construction du lien pour le glisser aussi dans les
// autres communications (confirmation de règlement, réponse dans la
// messagerie…), afin que le client prenne l'habitude d'y revenir.

import { supabase } from './supabase';

/** URL publique de l'espace client pour un jeton donné (null sans jeton). */
export const portalUrlFor = (token, origin = (typeof window !== 'undefined' ? window.location.origin : '')) =>
    (token ? `${origin}/p/${token}` : null);

/** Un jeton révoqué ou expiré ne mène nulle part : on ne l'envoie pas. */
export const isPortalTokenUsable = (client) => {
    if (!client?.portal_token || client.portal_token_revoked) return false;
    if (client.portal_token_expires_at && new Date(client.portal_token_expires_at) < new Date()) return false;
    return true;
};

/**
 * Jeton d'espace client utilisable, créé à la volée si le client n'en a pas
 * encore (même logique que l'envoi d'un devis par mail). Retourne null si le
 * jeton existant est révoqué/expiré (l'artisan doit le régénérer lui-même) ou
 * si la création échoue.
 *
 * @param {object} client ligne `clients` (id, portal_token, portal_token_revoked, portal_token_expires_at)
 * @returns {Promise<string|null>}
 */
export async function ensurePortalToken(client) {
    if (!client?.id) return null;
    if (client.portal_token) return isPortalTokenUsable(client) ? client.portal_token : null;
    const token = crypto.randomUUID();
    const { error } = await supabase
        .from('clients')
        .update({ portal_token: token })
        .eq('id', client.id);
    if (error) {
        console.error('Création du jeton espace client impossible', error);
        return null;
    }
    client.portal_token = token;
    return token;
}

/** URL de l'espace client, jeton créé au besoin (null si indisponible). */
export async function ensurePortalUrl(client) {
    const token = await ensurePortalToken(client);
    return portalUrlFor(token);
}
