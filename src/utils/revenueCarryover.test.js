import { describe, it, expect } from 'vitest';
import {
    parseCarryoverAmount,
    carryoverForYear,
    listCarryovers,
    withCarryover,
    splitCarryover,
    MAX_CARRYOVER,
} from './revenueCarryover';
import { analyzeFinancials } from './accountingAdvisor';

describe('parseCarryoverAmount', () => {
    it('lit les montants saisis à la française', () => {
        expect(parseCarryoverAmount('12 500,50')).toBe(12500.5);
        expect(parseCarryoverAmount('12500.5')).toBe(12500.5);
        expect(parseCarryoverAmount('12 500 €')).toBe(12500);
        expect(parseCarryoverAmount('0')).toBe(0);
    });

    it('vide = aucune reprise', () => {
        expect(parseCarryoverAmount('')).toBe(0);
        expect(parseCarryoverAmount('   ')).toBe(0);
        expect(parseCarryoverAmount(null)).toBe(0);
    });

    it('refuse ce qui n\'est pas un montant', () => {
        expect(parseCarryoverAmount('abc')).toBeNull();
        expect(parseCarryoverAmount('-500')).toBeNull();
        expect(parseCarryoverAmount('12,345')).toBeNull();
        expect(parseCarryoverAmount('1.2.3')).toBeNull();
        expect(parseCarryoverAmount(String(MAX_CARRYOVER + 1))).toBeNull();
        expect(parseCarryoverAmount(NaN)).toBeNull();
    });
});

describe('carryoverForYear / listCarryovers / withCarryover', () => {
    const prefs = { has_acre: true, revenue_carryover: { 2026: 12500, 2025: '800', 2024: -3, x: 5 } };

    it('renvoie le montant de l\'année, 0 sinon', () => {
        expect(carryoverForYear(prefs, 2026)).toBe(12500);
        expect(carryoverForYear(prefs, 2025)).toBe(800);
        expect(carryoverForYear(prefs, 2024)).toBe(0);
        expect(carryoverForYear(prefs, 2027)).toBe(0);
        expect(carryoverForYear(null, 2026)).toBe(0);
        expect(carryoverForYear({}, 2026)).toBe(0);
    });

    it('liste les reprises valides par année croissante', () => {
        expect(listCarryovers(prefs)).toEqual([
            { year: 2025, amount: 800 },
            { year: 2026, amount: 12500 },
        ]);
        expect(listCarryovers(undefined)).toEqual([]);
    });

    it('ajoute, remplace et supprime sans toucher au reste', () => {
        const added = withCarryover({ has_acre: true }, 2026, 5000);
        expect(added).toEqual({ has_acre: true, revenue_carryover: { 2026: 5000 } });
        const replaced = withCarryover(added, 2026, 7000);
        expect(replaced.revenue_carryover).toEqual({ 2026: 7000 });
        expect(added.revenue_carryover).toEqual({ 2026: 5000 });
        const removed = withCarryover(replaced, 2026, 0);
        expect(removed).toEqual({ has_acre: true, revenue_carryover: {} });
        expect(withCarryover(null, 2026, 10)).toEqual({ revenue_carryover: { 2026: 10 } });
    });
});

describe('splitCarryover', () => {
    it('range le montant du côté de l\'activité principale', () => {
        expect(splitCarryover(1000, 'vente')).toEqual({ services: 0, vente: 1000 });
        expect(splitCarryover(1000, 'services')).toEqual({ services: 1000, vente: 0 });
        expect(splitCarryover(1000, 'mixte')).toEqual({ services: 1000, vente: 0 });
        expect(splitCarryover(1000, 'liberal')).toEqual({ services: 1000, vente: 0 });
    });
});

describe('analyzeFinancials avec reprise de chiffre d\'affaires', () => {
    const now = new Date('2026-12-07T10:00:00');
    const invoice = { id: 1, type: 'invoice', status: 'paid', paid_at: '2026-11-15', total_ht: 4000 };

    it('ajoute la reprise au CA de l\'année sans compter une facture de plus', () => {
        const analysis = analyzeFinancials([invoice], {
            activity_type: 'services',
            revenue_carryover: { 2026: 30000 },
        }, now);
        const row = analysis.years.find((y) => y.year === 2026);
        expect(row.caTotal).toBe(34000);
        expect(row.caServices).toBe(34000);
        expect(row.count).toBe(1);
        expect(analysis.thresholds.nearVatLimit).toBe(true);
    });

    it('fait exister l\'année même sans facture encaissée ici', () => {
        const analysis = analyzeFinancials([], { revenue_carryover: { 2026: 10000 } }, now);
        expect(analysis.hasData).toBe(true);
        expect(analysis.years).toHaveLength(1);
        expect(analysis.years[0].caTotal).toBe(10000);
    });

    it('ne change rien sans reprise', () => {
        const analysis = analyzeFinancials([invoice], { activity_type: 'services' }, now);
        expect(analysis.years[0].caTotal).toBe(4000);
    });

    it('range la reprise en vente pour une activité de négoce', () => {
        const analysis = analyzeFinancials([], { activity_type: 'vente', revenue_carryover: { 2026: 500 } }, now);
        expect(analysis.years[0].caVente).toBe(500);
        expect(analysis.years[0].caServices).toBe(0);
    });
});
