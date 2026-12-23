import { describe, it, expect } from 'vitest';
import { buildClientReminder } from './clientReminder';

const now = new Date('2026-12-23T10:00:00');
const profile = { company_name: 'Élec Test', iban: 'FR76 0000' };
const invoice = (over = {}) => ({
    id: 4, type: 'invoice', status: 'sent', invoice_number: 'FAC-2026-0004', total_ttc: 500,
    date: '2026-11-01', valid_until: '2026-12-01', clients: { name: 'Mme Durand' }, ...over,
});

describe('buildClientReminder', () => {
    it('facture en retard : rappel amiable, compté dans la séquence', () => {
        const r = buildClientReminder(invoice(), { profile, now });
        expect(r.label).toBe('Rappel amiable');
        expect(r.count).toBe(1);
        expect(r.notice).toContain('22 jours');
        expect(r.body).toContain('FAC-2026-0004');
    });

    it('facture non échue : ne parle pas de retard et ne compte pas comme rappel', () => {
        const r = buildClientReminder(invoice({ valid_until: '2027-01-15' }), { profile, now });
        expect(r.count).toBe(0);
        expect(r.body).toContain('au plus tard le 15/01/2027');
        expect(r.body).not.toMatch(/retard|impayée/);
    });

    it('troisième relance : mise en demeure et conseil du recommandé', () => {
        const r = buildClientReminder(invoice({ follow_up_count: 2, last_followup_at: '2026-12-12' }), { profile, now });
        expect(r.label).toBe('Mise en demeure');
        expect(r.notice).toContain('recommandé');
    });

    it('devis sans réponse : relance du devis avec son lien', () => {
        const r = buildClientReminder(
            { id: 7, type: 'quote', status: 'sent', title: 'Tableau', total_ttc: 900, date: '2026-12-10', public_token: 'abc', clients: { name: 'M. Petit' } },
            { profile, steps: [{ label: 'Relance J+7' }, { label: 'Relance J+14' }], appUrl: 'https://x.fr', now },
        );
        expect(r.label).toBe('Relance J+7');
        expect(r.body).toContain('https://x.fr/q/abc');
        expect(r.count).toBe(1);
    });
});
