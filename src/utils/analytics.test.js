import { describe, it, expect, vi, beforeEach } from 'vitest';

const insertMock = vi.fn(() => Promise.resolve({ error: null }));
vi.mock('./supabase', () => ({
    supabase: { from: () => ({ insert: insertMock }) },
}));

import { normalizePath, trackEvent, setAnalyticsUser, trackPageView, __resetAnalyticsForTests } from './analytics';

describe('analytics', () => {
    beforeEach(() => {
        __resetAnalyticsForTests();
        insertMock.mockClear();
        vi.useFakeTimers();
    });

    it('normalise les identifiants dans les chemins', () => {
        expect(normalizePath('/app/devis/1234')).toBe('/app/devis/:id');
        expect(normalizePath('/app/clients/42/edit')).toBe('/app/clients/:id/edit');
        expect(normalizePath('/devis/public/3fa85f64-5717-4562-b3fc-2c963f66afa6?x=1')).toBe('/devis/public/:id');
        expect(normalizePath('/app/devis/new')).toBe('/app/devis/new');
        expect(normalizePath('')).toBe('/');
    });

    it("n'enregistre rien sans utilisateur connecté ou pour un compte anonyme", async () => {
        trackEvent('page_vue');
        setAnalyticsUser({ id: 'u1', is_anonymous: true });
        trackEvent('page_vue');
        await vi.runAllTimersAsync();
        expect(insertMock).not.toHaveBeenCalled();
    });

    it('envoie les événements par lot, avec des propriétés nettoyées', async () => {
        setAnalyticsUser({ id: 'u1' });
        trackEvent('document_enregistre', {
            type: 'quote',
            items: 3,
            is_new: true,
            nested: { secret: 1 },
            empty: null,
            long: 'x'.repeat(200),
        });
        trackEvent('pdf_telecharge');
        expect(insertMock).not.toHaveBeenCalled();
        await vi.runAllTimersAsync();
        expect(insertMock).toHaveBeenCalledTimes(1);
        const batch = insertMock.mock.calls[0][0];
        expect(batch).toHaveLength(2);
        expect(batch[0]).toMatchObject({ user_id: 'u1', event: 'document_enregistre' });
        expect(batch[0].props).toEqual({ type: 'quote', items: 3, is_new: true, long: 'x'.repeat(80) });
        expect(batch[0].session_id).toBeTruthy();
        expect(['mobile', 'desktop', 'mobile-pwa', 'desktop-pwa', 'unknown']).toContain(batch[0].device);
    });

    it('ignore une page vue répétée et mesure le temps passé sur la précédente', async () => {
        setAnalyticsUser({ id: 'u1' });
        trackPageView('/app/devis');
        trackPageView('/app/devis');
        vi.advanceTimersByTime(12_000);
        trackPageView('/app/devis/18');
        await vi.runAllTimersAsync();
        const batch = insertMock.mock.calls.flatMap(c => c[0]);
        expect(batch.map(e => e.path)).toEqual(['/app/devis', '/app/devis/:id']);
        expect(batch[1].props).toEqual({ from: '/app/devis', prev_seconds: 12 });
    });
});
