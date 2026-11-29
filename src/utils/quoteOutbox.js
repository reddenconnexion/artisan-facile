// Devis enregistrés sans réseau (zone blanche) : la version à enregistrer est
// gardée sur le téléphone, dans IndexedDB (conservée même si l'app est
// fermée), puis écrite en base au retour du réseau par OfflineSync, sans que
// l'artisan ait rien à refaire.

import { supabase } from './supabase';
import { createQuoteOutbox, createQuoteSender, clearQueuedDraft, draftFingerprint } from './quoteOutboxCore';
import { createIndexedDbStore, QUOTE_STORE } from './outboxDb';

export { createQuoteSender, clearQueuedDraft, draftFingerprint };

export const QUOTE_OUTBOX_EVENT = 'quote-outbox-change';
// Émis quand des devis en attente viennent d'être enregistrés en base.
// detail : [{ item, quoteId }]
export const QUOTES_SYNCED_EVENT = 'quote-outbox-synced';

const outbox = createQuoteOutbox({
    store: createIndexedDbStore(QUOTE_STORE),
    send: createQuoteSender(supabase),
    onChange: () => window.dispatchEvent(new Event(QUOTE_OUTBOX_EVENT)),
    onSent: (sent) => {
        sent.forEach(({ item }) => clearQueuedDraft(item));
        window.dispatchEvent(new CustomEvent(QUOTES_SYNCED_EVENT, { detail: sent }));
    },
});

/**
 * Garde un devis sur le téléphone en attendant le réseau, avec l'empreinte du
 * brouillon tel qu'il était à ce moment-là.
 * @returns {Promise<object>} l'élément mis en file
 */
export const queueQuoteSave = async ({ userId, quoteId, draftKey, title, payload, draft }) => {
    const fingerprint = draft ? draftFingerprint(draft) : null;
    const item = await outbox.enqueue({ userId, quoteId, draftKey, title, payload, fingerprint });
    if (draftKey && draft) {
        try {
            localStorage.setItem(draftKey, JSON.stringify({ ...draft, _draft_saved_at: new Date().toISOString() }));
        } catch (e) {
            console.error('Draft save error:', e);
        }
    }
    return item;
};

export const pendingQuotes = () => outbox.pending();

/** Écrit en base les devis en attente (les plus anciens d'abord). */
export const flushQuoteOutbox = () => outbox.flush();
