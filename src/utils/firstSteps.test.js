import { describe, it, expect, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: { from: vi.fn() } }));
import {
    FIRST_STEPS_SINCE,
    EXAMPLE_CLIENT_NAME,
    EXAMPLE_TITLE_PREFIX,
    buildExampleQuote,
    countRealDocuments,
    isExampleClient,
    isDemoQuote,
    isExampleQuote,
    isFirstStepsCandidate,
} from './firstSteps';
import { JOB_LIBRARIES } from '../constants/jobLibraries';
import { DEMO_QUOTE_TITLES } from './demoCleanup';

describe('isFirstStepsCandidate', () => {
    it('retient un compte créé depuis la mise en service', () => {
        expect(isFirstStepsCandidate({ id: 'u', created_at: '2026-12-08T10:00:00Z' })).toBe(true);
        expect(isFirstStepsCandidate({ id: 'u', created_at: FIRST_STEPS_SINCE })).toBe(true);
    });

    it("laisse tranquille un compte plus ancien, qui a peut-être ses habitudes", () => {
        expect(isFirstStepsCandidate({ id: 'u', created_at: '2026-11-24T10:00:00Z' })).toBe(false);
    });

    it('écarte la démo anonyme et les données manquantes', () => {
        expect(isFirstStepsCandidate({ id: 'u', created_at: '2026-12-08T10:00:00Z', is_anonymous: true })).toBe(false);
        expect(isFirstStepsCandidate(null)).toBe(false);
        expect(isFirstStepsCandidate({ id: 'u' })).toBe(false);
        expect(isFirstStepsCandidate({ id: 'u', created_at: 'pas une date' })).toBe(false);
    });
});

describe('devis et client d\'exemple', () => {
    it('reconnaît le devis d\'exemple à son titre', () => {
        expect(isExampleQuote({ title: `${EXAMPLE_TITLE_PREFIX}Peinture` })).toBe(true);
        expect(isExampleQuote({ title: '  exemple — peinture ' })).toBe(true);
        expect(isExampleQuote({ title: 'Peinture chambre' })).toBe(false);
        expect(isExampleQuote({ title: null })).toBe(false);
        expect(isExampleQuote(null)).toBe(false);
    });

    it('ne compte que les vrais documents', () => {
        expect(countRealDocuments([])).toBe(0);
        expect(countRealDocuments(undefined)).toBe(0);
        expect(countRealDocuments([{ title: `${EXAMPLE_TITLE_PREFIX}Test` }])).toBe(0);
        expect(countRealDocuments([{ title: `${EXAMPLE_TITLE_PREFIX}Test` }, { title: 'Tableau' }, { title: null }])).toBe(2);
    });

    it('ne compte pas les devis fictifs de la démo (inscription depuis la démo)', () => {
        const demo = DEMO_QUOTE_TITLES.map((title) => ({ title }));
        expect(isDemoQuote({ title: ' Mise en conformité tableau électrique ' })).toBe(true);
        expect(isDemoQuote({ title: 'Mise en conformité tableau de Mme Martin' })).toBe(false);
        expect(countRealDocuments(demo)).toBe(0);
        expect(countRealDocuments([...demo, { title: 'Salle de bain Martin' }])).toBe(1);
    });

    it('reconnaît le client fictif', () => {
        expect(isExampleClient({ name: EXAMPLE_CLIENT_NAME })).toBe(true);
        expect(isExampleClient({ name: 'Mme Martin' })).toBe(false);
        expect(isExampleClient(null)).toBe(false);
    });
});

describe('buildExampleQuote', () => {
    const trades = [...Object.keys(JOB_LIBRARIES), 'autre', 'multiservice', 'general', undefined, 'inconnu'];

    it.each(trades)('donne un devis complet pour le métier %s', (trade) => {
        const quote = buildExampleQuote(trade);
        expect(quote.title.startsWith(EXAMPLE_TITLE_PREFIX)).toBe(true);
        expect(isExampleQuote(quote)).toBe(true);
        expect(quote.work_object).toBeTruthy();
        expect(quote.items.length).toBeGreaterThanOrEqual(3);
        for (const item of quote.items) {
            expect(item.description).toBeTruthy();
            expect(item.quantity).toBeGreaterThan(0);
            expect(item.price).toBeGreaterThan(0);
            expect(['material', 'service']).toContain(item.type);
        }
    });

    it("propose un vrai chantier d'électricien à un électricien", () => {
        expect(buildExampleQuote('electricien').title).toMatch(/prises/i);
    });

    it('renvoie une copie : modifier le devis ne touche pas le modèle', () => {
        const first = buildExampleQuote('peintre');
        first.items[0].price = 0;
        expect(buildExampleQuote('peintre').items[0].price).toBeGreaterThan(0);
    });
});
