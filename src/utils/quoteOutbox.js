// Devis enregistrés sans réseau (zone blanche) : la version à enregistrer est
// gardée sur le téléphone, dans IndexedDB (conservée même si l'app est
// fermée), puis écrite en base au retour du réseau par OfflineSync, sans que
// l'artisan ait rien à refaire.

import { supabase } from './supabase';
import { createQuoteOutbox } from './quoteOutboxCore';
import { createIndexedDbStore, QUOTE_STORE } from './outboxDb';

export const QUOTE_OUTBOX_EVENT = 'quote-outbox-change';
// Émis quand des devis en attente viennent d'être enregistrés en base.
// detail : [{ item, quoteId }]
export const QUOTES_SYNCED_EVENT = 'quote-outbox-synced';

// Le brouillon local est effacé après l'envoi seulement s'il n'a pas bougé
// depuis la mise en file. La sauvegarde automatique réécrit le brouillon à
// chaque rendu, donc on ne peut pas s'appuyer sur un marqueur : on compare
// une empreinte du contenu (hors horodatages).
const VOLATILE_KEYS = new Set(['_draft_saved_at', '_queued_id']);

const stable = (value) => {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === 'object') {
        return Object.keys(value).sort().reduce((acc, k) => {
            if (!VOLATILE_KEYS.has(k)) acc[k] = stable(value[k]);
            return acc;
        }, {});
    }
    return value;
};

/** Empreinte d'un brouillon, insensible à l'ordre des clés et aux horodatages. */
export const draftFingerprint = (draft) => JSON.stringify(stable(draft ?? null));

/**
 * Enregistre un devis mis en file : mise à jour si le devis existe déjà,
 * insertion sinon. Rejouable sans doublon : si la coupure est survenue
 * juste après une insertion réussie, le devis déjà en base (même client,
 * même titre, même montant, créé après la mise en file) est reconnu.
 */
export const createQuoteSender = (client) => async (item) => {
    const { user_id: _userId, ...updateData } = item.payload;

    if (item.quoteId != null) {
        const { data, error } = await client
            .from('quotes')
            .update({ ...updateData, updated_at: new Date().toISOString() })
            .eq('id', item.quoteId)
            .select('id');
        if (error) throw error;
        if (!data || data.length === 0) {
            throw new Error("Le devis n'existe plus en base (supprimé ailleurs ?).");
        }
        return { quoteId: item.quoteId };
    }

    const { data: existing, error: lookupError } = await client
        .from('quotes')
        .select('id')
        .eq('user_id', item.userId)
        .eq('client_id', item.payload.client_id)
        .eq('title', item.payload.title)
        .eq('total_ttc', item.payload.total_ttc)
        .gte('created_at', new Date(item.createdAt).toISOString())
        .limit(1);
    if (lookupError) throw lookupError;
    if (existing && existing.length > 0) return { quoteId: existing[0].id };

    const { data, error } = await client
        .from('quotes')
        .insert([item.payload])
        .select('id');
    if (error) throw error;
    return { quoteId: data?.[0]?.id ?? null };
};

/** Efface le brouillon local d'un devis envoyé, s'il n'a pas bougé depuis. */
export const clearQueuedDraft = (item, storage = globalThis.localStorage) => {
    if (!item?.draftKey || !item?.fingerprint || !storage) return false;
    try {
        const raw = storage.getItem(item.draftKey);
        if (!raw) return false;
        if (draftFingerprint(JSON.parse(raw)) !== item.fingerprint) return false;
        storage.removeItem(item.draftKey);
        return true;
    } catch {
        return false;
    }
};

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
