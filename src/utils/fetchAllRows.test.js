import { describe, it, expect } from 'vitest';
import { fetchAllRows } from './fetchAllRows';

describe('fetchAllRows', () => {
    it('lit toutes les pages au-delà de la limite de 1 000 lignes', async () => {
        const all = Array.from({ length: 2500 }, (_, i) => i);
        const calls = [];
        const { data, error } = await fetchAllRows(async (from, to) => {
            calls.push([from, to]);
            return { data: all.slice(from, to + 1), error: null };
        });
        expect(error).toBeNull();
        expect(data).toHaveLength(2500);
        expect(calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
    });

    it('fait une page de plus quand le total est un multiple exact', async () => {
        const all = Array.from({ length: 1000 }, (_, i) => i);
        let n = 0;
        const { data } = await fetchAllRows(async (from, to) => { n++; return { data: all.slice(from, to + 1), error: null }; });
        expect(data).toHaveLength(1000);
        expect(n).toBe(2);
    });

    it("s'arrête et renvoie l'erreur", async () => {
        const err = new Error('boom');
        const { data, error } = await fetchAllRows(async () => ({ data: null, error: err }));
        expect(error).toBe(err);
        expect(data).toEqual([]);
    });
});
