// File d'attente des devis enregistrés sans réseau : logique pure, sans
// IndexedDB ni Supabase (injectés), pour être testable. Le câblage réel est
// dans quoteOutbox.js.
//
// Règle d'or, comme pour les photos : un devis mis en file n'est JAMAIS
// abandonné tant qu'il n'est pas en base. Une coupure réseau arrête l'envoi
// (reprise au retour du réseau) ; une erreur serveur laisse l'élément en file
// et passe au suivant, l'erreur est remontée pour être affichée.

import { isNetworkError } from './offlineSave';

const newId = () => (typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `q_${Date.now()}_${Math.random().toString(36).slice(2)}`);

/**
 * @param {object} deps
 * @param {{ put(item), all(): Promise<Array>, remove(id) }} deps.store
 * @param {(item) => Promise<{ quoteId: number|string }>} deps.send
 *        enregistre le devis (insertion ou mise à jour) et renvoie son id
 * @param {() => void} [deps.onChange]   après chaque modification de la file
 * @param {(sent: Array) => void} [deps.onSent]  après un envoi réussi d'au moins un devis
 */
export const createQuoteOutbox = ({ store, send, onChange = () => {}, onSent = () => {} }) => {
    let flushing = null;

    const pending = async () =>
        (await store.all()).sort((a, b) => a.createdAt - b.createdAt);

    /**
     * Met un devis en file. Un devis déjà en attente est remplacé par sa
     * version la plus récente (une seule écriture par devis) : un devis
     * existant est reconnu par son id, un nouveau par son brouillon local
     * (deux clics sur « Enregistrer » hors ligne ne font pas deux devis).
     */
    const enqueue = async ({ userId, quoteId = null, draftKey = null, title = '', payload, fingerprint = null }) => {
        const items = await store.all();
        const previous = items.find(i => i.userId === userId && (
            quoteId != null
                ? String(i.quoteId) === String(quoteId)
                : (i.quoteId == null && draftKey && i.draftKey === draftKey)
        ));
        const item = {
            id: previous?.id || newId(),
            userId,
            quoteId,
            draftKey,
            title,
            payload,
            fingerprint,
            createdAt: previous?.createdAt || Date.now(),
            updatedAt: Date.now(),
        };
        await store.put(item);
        onChange();
        return item;
    };

    const remove = async (id) => {
        await store.remove(id);
        onChange();
    };

    /**
     * Envoie les devis en attente, les plus anciens d'abord.
     * @returns {Promise<{ sent: Array<{item, quoteId}>, remaining: number, error: Error|null }>}
     */
    const flush = () => {
        if (flushing) return flushing;
        flushing = (async () => {
            const items = await pending();
            const sent = [];
            let error = null;
            for (const item of items) {
                try {
                    const result = await send(item);
                    await store.remove(item.id);
                    sent.push({ item, quoteId: result?.quoteId ?? item.quoteId });
                } catch (err) {
                    error = err;
                    if (isNetworkError(err)) break;
                }
            }
            if (sent.length > 0) {
                onChange();
                onSent(sent);
            }
            return { sent, remaining: items.length - sent.length, error };
        })().finally(() => {
            flushing = null;
        });
        return flushing;
    };

    return { enqueue, pending, flush, remove };
};
