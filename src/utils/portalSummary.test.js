import { describe, it, expect } from 'vitest';
import {
    groupPortalDocuments, portalAffaireAmounts, portalAffaires, portalTotals,
} from './portalSummary';

const quote = (over = {}) => ({ id: 1, type: 'quote', status: 'accepted', title: 'Rénovation tableau', total_ttc: 10000, date: '2026-10-01', ...over });
const invoice = (over = {}) => ({ type: 'invoice', status: 'billed', parent_id: 1, date: '2026-10-10', ...over });

describe('groupPortalDocuments', () => {
    it('rattache acomptes, clôtures (parent_id) et avenants (parent_quote_id) à leur devis', () => {
        const docs = [
            quote(),
            invoice({ id: 2, title: "Facture d'Acompte - Rénovation tableau", total_ttc: 3000, status: 'paid' }),
            { id: 3, type: 'amendment', status: 'accepted', parent_quote_id: 1, total_ttc: 500 },
            invoice({ id: 4, title: 'Facture de clôture - Rénovation tableau', total_ttc: 7500 }),
        ];
        const groups = groupPortalDocuments(docs);
        expect(groups).toHaveLength(1);
        expect(groups[0].root.id).toBe(1);
        expect(groups[0].children.map(d => d.id)).toEqual([2, 3, 4]);
        expect(groups[0].docs).toHaveLength(4);
    });

    it('fait un groupe à part pour un document dont le parent est invisible, et pour une facture seule', () => {
        const docs = [
            invoice({ id: 9, parent_id: 42, title: 'Acompte', total_ttc: 100 }),
            { id: 10, type: 'invoice', status: 'billed', title: 'Dépannage', total_ttc: 180 },
        ];
        const groups = groupPortalDocuments(docs);
        expect(groups.map(g => g.root.id).sort((a, b) => a - b)).toEqual([9, 10]);
        groups.forEach(g => expect(g.children).toEqual([]));
    });

    it("remonte la chaîne jusqu'à la racine (avenant converti en facture liée à un avenant)", () => {
        const docs = [
            quote(),
            { id: 3, type: 'amendment', status: 'accepted', parent_quote_id: 1, total_ttc: 500 },
            { id: 5, type: 'invoice', status: 'billed', parent_id: 3, total_ttc: 500 },
        ];
        const groups = groupPortalDocuments(docs);
        expect(groups).toHaveLength(1);
        expect(groups[0].children.map(d => d.id).sort()).toEqual([3, 5]);
    });
});

describe('portalAffaireAmounts', () => {
    it('devis signé, acompte réglé, clôture à régler : total / réglé / dû / à venir', () => {
        const root = quote();
        const children = [
            invoice({ id: 2, total_ttc: 3000, status: 'paid', paid_at: '2026-10-12' }),
            invoice({ id: 4, total_ttc: 7000 }),
        ];
        const a = portalAffaireAmounts(root, children);
        expect(a.engaged).toBe(true);
        expect(a.totalTTC).toBe(10000);
        expect(a.paidTTC).toBe(3000);
        expect(a.remainingTTC).toBe(7000);
        expect(a.dueNowTTC).toBe(7000);
        expect(a.laterTTC).toBe(0);
        expect(a.paidCount).toBe(1);
        expect(a.dueCount).toBe(1);
    });

    it("devis signé, acompte réglé, solde pas encore facturé : le reste est « à venir »", () => {
        const a = portalAffaireAmounts(quote(), [invoice({ id: 2, total_ttc: 3000, status: 'paid' })]);
        expect(a.remainingTTC).toBe(7000);
        expect(a.dueNowTTC).toBe(0);
        expect(a.laterTTC).toBe(7000);
    });

    it('les avenants signés entrent dans le total, pas les avenants en attente ni refusés', () => {
        const a = portalAffaireAmounts(quote(), [
            { id: 3, type: 'amendment', status: 'accepted', parent_quote_id: 1, total_ttc: 500 },
            { id: 6, type: 'amendment', status: 'sent', parent_quote_id: 1, total_ttc: 900 },
            { id: 7, type: 'amendment', status: 'refused', parent_quote_id: 1, total_ttc: 400 },
        ]);
        expect(a.amendmentsTTC).toBe(500);
        expect(a.totalTTC).toBe(10500);
        expect(a.remainingTTC).toBe(10500);
    });

    it("devis non signé : rien n'est dû, le montant est juste « proposé »", () => {
        const a = portalAffaireAmounts(quote({ status: 'sent' }), []);
        expect(a.engaged).toBe(false);
        expect(a.totalTTC).toBe(0);
        expect(a.remainingTTC).toBe(0);
        expect(a.pendingQuoteTTC).toBe(10000);
    });

    it("devis non signé mais acompte déjà facturé : les factures font le total (réglé ≤ total)", () => {
        const a = portalAffaireAmounts(quote({ status: 'sent' }), [invoice({ id: 2, total_ttc: 3000, status: 'paid' })]);
        expect(a.engaged).toBe(true);
        expect(a.totalTTC).toBe(3000);
        expect(a.paidTTC).toBe(3000);
        expect(a.remainingTTC).toBe(0);
    });

    it('facture seule (dépannage) : payée → tout réglé ; émise → tout dû', () => {
        const paid = portalAffaireAmounts({ id: 10, type: 'invoice', status: 'paid', total_ttc: 180 }, []);
        expect(paid).toMatchObject({ engaged: true, totalTTC: 180, paidTTC: 180, remainingTTC: 0, dueNowTTC: 0 });
        const due = portalAffaireAmounts({ id: 10, type: 'invoice', status: 'sent', total_ttc: 180 }, []);
        expect(due).toMatchObject({ engaged: true, totalTTC: 180, paidTTC: 0, remainingTTC: 180, dueNowTTC: 180, laterTTC: 0 });
    });

    it('ignore les documents annulés et les avoirs dans les sommes', () => {
        const a = portalAffaireAmounts(quote(), [
            invoice({ id: 2, total_ttc: 3000, status: 'cancelled' }),
            { id: 8, type: 'credit_note', status: 'paid', parent_id: 1, total_ttc: -3000 },
            invoice({ id: 4, total_ttc: 7000 }),
        ]);
        expect(a.paidTTC).toBe(0);
        expect(a.dueNowTTC).toBe(7000);
        expect(a.totalTTC).toBe(10000);
    });

    it('factures émises au-delà du total connu : le total suit (jamais de reste négatif)', () => {
        const a = portalAffaireAmounts(quote({ total_ttc: 1000 }), [
            invoice({ id: 2, total_ttc: 800, status: 'paid' }),
            invoice({ id: 4, total_ttc: 600 }),
        ]);
        expect(a.totalTTC).toBe(1400);
        expect(a.remainingTTC).toBe(600);
        expect(a.dueNowTTC).toBe(600);
        expect(a.laterTTC).toBe(0);
    });

    it('arrondit au centime', () => {
        const a = portalAffaireAmounts(quote({ total_ttc: 100.1 }), [invoice({ id: 2, total_ttc: 33.33, status: 'paid' })]);
        expect(a.remainingTTC).toBe(66.77);
    });
});

describe('portalAffaires / portalTotals', () => {
    it('trie les chantiers qui attendent le client en premier, puis du plus récent au plus ancien', () => {
        const docs = [
            quote({ id: 1, title: 'Ancien, soldé', date: '2026-01-01', status: 'paid', type: 'invoice' }),
            quote({ id: 2, title: 'Récent, soldé', date: '2026-11-01', status: 'paid', type: 'invoice' }),
            quote({ id: 3, title: 'À régler', date: '2026-03-01' }),
            invoice({ id: 4, parent_id: 3, total_ttc: 500, date: '2026-03-05' }),
            quote({ id: 5, title: 'À signer', date: '2026-02-01', status: 'sent' }),
        ];
        const affaires = portalAffaires(docs, d => d.id === 5);
        expect(affaires.map(a => a.title)).toEqual(['À régler', 'À signer', 'Récent, soldé', 'Ancien, soldé']);
    });

    it('totalise les chantiers engagés seulement', () => {
        const docs = [
            quote({ id: 1, total_ttc: 10000 }),
            invoice({ id: 2, parent_id: 1, total_ttc: 3000, status: 'paid' }),
            invoice({ id: 4, parent_id: 1, total_ttc: 2000 }),
            quote({ id: 5, status: 'sent', total_ttc: 99999 }),
            { id: 10, type: 'invoice', status: 'paid', total_ttc: 180 },
        ];
        const t = portalTotals(portalAffaires(docs));
        expect(t.affaireCount).toBe(2);
        expect(t.totalTTC).toBe(10180);
        expect(t.paidTTC).toBe(3180);
        expect(t.remainingTTC).toBe(7000);
        expect(t.dueNowTTC).toBe(2000);
        expect(t.laterTTC).toBe(5000);
        expect(t.dueCount).toBe(1);
    });
});
