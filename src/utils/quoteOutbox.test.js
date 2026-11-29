import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createQuoteOutbox } from './quoteOutboxCore';
import { createQuoteSender, clearQueuedDraft, draftFingerprint } from './quoteOutbox';

const memoryStore = () => {
    const map = new Map();
    return {
        put: async (item) => { map.set(item.id, item); },
        all: async () => [...map.values()],
        remove: async (id) => { map.delete(id); },
        size: () => map.size,
    };
};

describe('createQuoteOutbox', () => {
    let store;
    beforeEach(() => { store = memoryStore(); });

    it('met en file puis envoie dans l’ordre d’arrivée et vide la file', async () => {
        const sent = [];
        const outbox = createQuoteOutbox({ store, send: async (i) => { sent.push(i.title); return { quoteId: 1 }; } });
        await outbox.enqueue({ userId: 'u', title: 'A', payload: {} });
        await new Promise(r => setTimeout(r, 2));
        await outbox.enqueue({ userId: 'u', title: 'B', payload: {} });
        const res = await outbox.flush();
        expect(sent).toEqual(['A', 'B']);
        expect(res.sent).toHaveLength(2);
        expect(res.remaining).toBe(0);
        expect(store.size()).toBe(0);
    });

    it('remplace la version en attente d’un même devis existant (une écriture par devis)', async () => {
        const outbox = createQuoteOutbox({ store, send: async () => ({}) });
        const first = await outbox.enqueue({ userId: 'u', quoteId: 42, title: 'v1', payload: { total_ttc: 10 } });
        const second = await outbox.enqueue({ userId: 'u', quoteId: 42, title: 'v2', payload: { total_ttc: 20 } });
        expect(second.id).toBe(first.id);
        const items = await outbox.pending();
        expect(items).toHaveLength(1);
        expect(items[0].payload.total_ttc).toBe(20);
    });

    it('garde deux nouveaux devis distincts (brouillons différents)', async () => {
        const outbox = createQuoteOutbox({ store, send: async () => ({}) });
        await outbox.enqueue({ userId: 'u', quoteId: null, draftKey: 'd1', title: 'A', payload: {} });
        await outbox.enqueue({ userId: 'u', quoteId: null, draftKey: 'd2', title: 'B', payload: {} });
        expect(await outbox.pending()).toHaveLength(2);
    });

    it('deux « Enregistrer » hors ligne sur le même nouveau devis ne font qu’un envoi', async () => {
        const outbox = createQuoteOutbox({ store, send: async () => ({}) });
        await outbox.enqueue({ userId: 'u', quoteId: null, draftKey: 'd_new', title: 'A', payload: { total_ttc: 1 } });
        await outbox.enqueue({ userId: 'u', quoteId: null, draftKey: 'd_new', title: 'A bis', payload: { total_ttc: 2 } });
        const items = await outbox.pending();
        expect(items).toHaveLength(1);
        expect(items[0].payload.total_ttc).toBe(2);
    });

    it('s’arrête à la première coupure réseau et garde tout en file', async () => {
        const send = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
        const outbox = createQuoteOutbox({ store, send });
        await outbox.enqueue({ userId: 'u', title: 'A', payload: {} });
        await outbox.enqueue({ userId: 'u', title: 'B', payload: {} });
        const res = await outbox.flush();
        expect(send).toHaveBeenCalledTimes(1);
        expect(res.remaining).toBe(2);
        expect(store.size()).toBe(2);
    });

    it('une erreur serveur laisse le devis en file et passe au suivant', async () => {
        const send = vi.fn()
            .mockRejectedValueOnce(new Error('permission denied'))
            .mockResolvedValueOnce({ quoteId: 7 });
        const onSent = vi.fn();
        const outbox = createQuoteOutbox({ store, send, onSent });
        await outbox.enqueue({ userId: 'u', title: 'A', payload: {} });
        await new Promise(r => setTimeout(r, 2));
        await outbox.enqueue({ userId: 'u', title: 'B', payload: {} });
        const res = await outbox.flush();
        expect(res.sent).toHaveLength(1);
        expect(res.remaining).toBe(1);
        expect(res.error.message).toBe('permission denied');
        expect(onSent).toHaveBeenCalledWith([expect.objectContaining({ quoteId: 7 })]);
        expect(store.size()).toBe(1);
    });
});

// Faux client Supabase : enregistre les requêtes et renvoie ce qu'on lui dit.
const fakeClient = ({ updateRows = [{ id: 42 }], lookupRows = [], insertRows = [{ id: 99 }] } = {}) => {
    const calls = [];
    const chain = (op) => {
        const q = { op, filters: [] };
        const api = new Proxy({}, {
            get: (_, prop) => {
                if (prop === 'then') {
                    const rows = op === 'update' ? updateRows : op === 'select' ? lookupRows : insertRows;
                    calls.push(q);
                    return (resolve) => resolve({ data: rows, error: null });
                }
                return (...args) => { q.filters.push([prop, ...args]); return api; };
            },
        });
        return api;
    };
    return {
        calls,
        from: () => ({
            update: (data) => { const c = chain('update'); c.__data = data; calls.push({ op: 'update-data', data }); return c; },
            select: () => chain('select'),
            insert: (rows) => { calls.push({ op: 'insert-data', rows }); return chain('insert'); },
        }),
    };
};

describe('createQuoteSender', () => {
    const payload = { user_id: 'u', client_id: 5, title: 'Prises cuisine', total_ttc: 300, items: [] };

    it('met à jour un devis existant sans renvoyer user_id', async () => {
        const client = fakeClient();
        const res = await createQuoteSender(client)({ quoteId: 42, userId: 'u', payload, createdAt: Date.now() });
        expect(res.quoteId).toBe(42);
        const upd = client.calls.find(c => c.op === 'update-data');
        expect(upd.data.user_id).toBeUndefined();
        expect(upd.data.title).toBe('Prises cuisine');
        expect(upd.data.updated_at).toBeTruthy();
    });

    it('refuse une mise à jour qui ne touche aucune ligne', async () => {
        const client = fakeClient({ updateRows: [] });
        await expect(createQuoteSender(client)({ quoteId: 42, userId: 'u', payload, createdAt: Date.now() }))
            .rejects.toThrow(/n'existe plus/);
    });

    it('insère un nouveau devis quand rien d’équivalent n’existe', async () => {
        const client = fakeClient();
        const res = await createQuoteSender(client)({ quoteId: null, userId: 'u', payload, createdAt: Date.now() });
        expect(res.quoteId).toBe(99);
        expect(client.calls.some(c => c.op === 'insert-data')).toBe(true);
    });

    it('ne réinsère pas un devis déjà créé par un envoi coupé en route', async () => {
        const client = fakeClient({ lookupRows: [{ id: 77 }] });
        const res = await createQuoteSender(client)({ quoteId: null, userId: 'u', payload, createdAt: Date.now() });
        expect(res.quoteId).toBe(77);
        expect(client.calls.some(c => c.op === 'insert-data')).toBe(false);
    });
});

describe('clearQueuedDraft', () => {
    const storage = () => {
        const m = new Map();
        return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k), has: k => m.has(k) };
    };
    const draft = { title: 'x', items: [{ description: 'Prise', quantity: 2 }], _draft_saved_at: '2026-01-01' };

    it('efface le brouillon si son contenu est celui mis en file (horodatage et ordre des clés ignorés)', () => {
        const s = storage();
        s.setItem('d', JSON.stringify({ items: [{ quantity: 2, description: 'Prise' }], title: 'x', _draft_saved_at: '2026-02-02' }));
        expect(clearQueuedDraft({ draftKey: 'd', fingerprint: draftFingerprint(draft) }, s)).toBe(true);
        expect(s.has('d')).toBe(false);
    });

    it('garde un brouillon retouché après la mise en file', () => {
        const s = storage();
        s.setItem('d', JSON.stringify({ ...draft, title: 'x modifié' }));
        expect(clearQueuedDraft({ draftKey: 'd', fingerprint: draftFingerprint(draft) }, s)).toBe(false);
        expect(s.has('d')).toBe(true);
    });
});
