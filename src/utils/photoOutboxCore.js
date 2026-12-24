// File d'attente des photos de chantier : logique pure, sans IndexedDB ni
// Supabase (injectés), pour être testable. Le câblage réel est dans
// photoOutbox.js.
//
// Règle d'or : une photo mise en file n'est JAMAIS supprimée tant qu'elle
// n'est pas arrivée à bon port (upload + ligne en base). Aucun abandon
// automatique, aucune limite de tentatives.

import { isNetworkError } from './offlineSave';

/**
 * @param {object} deps
 * @param {{ put(item), all(): Promise<Array>, remove(id) }} deps.store
 * @param {(item) => Promise<any>} deps.send   envoie une photo (lève en cas d'échec)
 * @param {() => void} [deps.onChange]          appelé après chaque modification de la file
 */
export const createPhotoOutbox = ({ store, send, onChange = () => {} }) => {
    let flushing = null;
    let lastCreatedAt = 0;
    const sentListeners = new Set();

    const pending = async () =>
        (await store.all()).sort((a, b) => a.createdAt - b.createdAt);

    // Horodatage strictement croissant : une série prise d'un coup garde son ordre.
    const toItem = ({ path, blob, row = null, quoteId = null }) => {
        lastCreatedAt = Math.max(Date.now(), lastCreatedAt + 1);
        return { id: path, path, blob, row, quoteId, createdAt: lastCreatedAt };
    };

    const enqueue = async (photo) => {
        await store.put(toItem(photo));
        onChange();
    };

    /** Retire une photo de la file (supprimée par l'artisan avant l'envoi). */
    const remove = async (id) => {
        await store.remove(id);
        onChange();
    };

    /**
     * Envoie les photos en attente, les plus anciennes d'abord, y compris
     * celles ajoutées pendant l'envoi. Une coupure réseau arrête l'envoi (on
     * réessaiera plus tard) ; une autre erreur laisse la photo en file et
     * passe à la suivante. Deux appels simultanés partagent le même envoi.
     * @returns {Promise<{ sent: number, remaining: number, error: Error|null }>}
     */
    const flush = () => {
        if (flushing) return flushing;
        flushing = (async () => {
            const tried = new Set();
            let sent = 0;
            let error = null;
            for (;;) {
                const item = (await pending()).find((i) => !tried.has(i.id));
                if (!item) break;
                tried.add(item.id);
                try {
                    const data = await send(item);
                    await store.remove(item.id);
                    sent += 1;
                    sentListeners.forEach((listener) => listener(item.id, data));
                    onChange();
                } catch (err) {
                    error = err;
                    if (isNetworkError(err)) break;
                }
            }
            return { sent, remaining: (await pending()).length, error };
        })().finally(() => {
            flushing = null;
        });
        return flushing;
    };

    /**
     * Met les photos à l'abri sur le téléphone PUIS les envoie, en attendant
     * au plus `waitMs` : avec un réseau qui rame, l'artisan reprend la main et
     * l'envoi continue en arrière-plan.
     * `beforeDirect` : contrôle à faire si le téléphone refuse de garder les
     * photos et qu'il faut les envoyer sans filet (lève pour refuser).
     * @returns {Promise<Array<{ status: 'sent'|'pending'|'failed', data?, error? }>>}
     *   un résultat par photo, dans l'ordre. `failed` = ni gardée ni envoyée ;
     *   `pending` porte l'erreur qui a retenu l'envoi, s'il y en a une.
     */
    const deliver = async (photos, { waitMs = 12000, runFlush = flush, beforeDirect = async () => {} } = {}) => {
        const results = new Map();
        const queued = new Set();
        let enqueuing = true;
        let flushError = null;
        let allSent;
        const everythingSent = new Promise((resolve) => { allSent = resolve; });
        const listener = (id, data) => {
            if (!queued.has(id)) return;
            results.set(id, { status: 'sent', data });
            if (!enqueuing && results.size === queued.size) allSent();
        };
        sentListeners.add(listener);

        const direct = [];
        for (const photo of photos) {
            queued.add(photo.path);
            try {
                await enqueue(photo);
            } catch {
                // Mémoire du téléphone refusée (navigation privée, disque
                // plein) : il ne reste que l'envoi immédiat.
                queued.delete(photo.path);
                direct.push(photo);
            }
        }

        enqueuing = false;

        if (queued.size > results.size) {
            let timer;
            const timeout = new Promise((resolve) => { timer = setTimeout(resolve, waitMs); });
            const run = (async () => {
                let outcome = await runFlush();
                // Un envoi déjà en cours a pu se terminer juste avant l'ajout.
                if (!outcome.error && results.size < queued.size) outcome = await runFlush();
                flushError = outcome.error;
            })().catch(() => {});
            await Promise.race([run, timeout, everythingSent]);
            clearTimeout(timer);
        }
        sentListeners.delete(listener);

        for (const photo of direct) {
            try {
                await beforeDirect([photo]);
                results.set(photo.path, { status: 'sent', data: await send(toItem(photo)) });
            } catch (error) {
                results.set(photo.path, { status: 'failed', error });
            }
        }
        return photos.map((p) => results.get(p.path) || { status: 'pending', error: flushError });
    };

    return { enqueue, remove, pending, flush, deliver };
};
