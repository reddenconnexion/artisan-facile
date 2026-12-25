import { describe, expect, it } from 'vitest';
import {
    computeVat, distinctTvaRates, docVatBases, formatTvaRate, isValidVatNumber, linesFromVatBases,
    mainTvaRate, normalizeVatNumber, showsTvaPerLine, vatMode, vatNumberFromSiret, withDefaultTvaRate,
} from './vat';

const line = (price, tva_rate, extra = {}) => ({ type: 'service', quantity: 1, price, ...(tva_rate != null ? { tva_rate } : {}), ...extra });

describe('computeVat', () => {
    it('une ligne sans taux est à 20 %, comme avant', () => {
        expect(computeVat({ include_tva: true }, [line(100)])).toMatchObject({ ht: 100, tva: 20, ttc: 120 });
        expect(computeVat({}, [line(100)]).tva).toBe(20);
    });

    it('ventile par taux, arrondi au centime par taux', () => {
        const r = computeVat({ include_tva: true }, [line(33.33, 10), line(33.33, 10), line(99.99, 5.5), line(10, 20)]);
        expect(r.groups.map((g) => [g.rate, g.tax])).toEqual([[20, 2], [10, 6.67], [5.5, 5.5]]);
        expect(r.tva).toBeCloseTo(14.17, 5);
    });

    it('ignore sections et options', () => {
        const items = [{ type: 'section', price: 5, quantity: 1 }, line(100, 10), line(50, 20, { is_optional: true })];
        expect(computeVat({ include_tva: true }, items).groups).toEqual([{ rate: 10, base: 100, tax: 10 }]);
    });

    it('franchise et autoliquidation : pas de TVA', () => {
        for (const doc of [{ include_tva: false }, { include_tva: true, reverse_charge: true }]) {
            expect(computeVat(doc, [line(100, 10)])).toEqual({ ht: 100, tva: 0, ttc: 100, groups: [] });
        }
    });

    it('un poste fusionné suit sa ventilation', () => {
        const poste = { type: 'service', is_poste: true, line_total: 300, vat_bases: { 10: 100, 5.5: 200 } };
        expect(computeVat({ include_tva: true }, [poste]).tva).toBe(21);
    });
});

describe('régime et taux', () => {
    it('la franchise prime sur l’autoliquidation', () => {
        expect(vatMode({ include_tva: false, reverse_charge: true })).toBe('franchise');
        expect(vatMode({ include_tva: true, reverse_charge: true })).toBe('reverse');
        expect(vatMode({})).toBe('standard');
    });

    it('le choix par ligne apparaît dès que deux taux se côtoient', () => {
        expect(showsTvaPerLine({ items: [line(1, 10), line(1, 10)] })).toBe(false);
        expect(showsTvaPerLine({ items: [line(1, 10), line(1, 20)] })).toBe(true);
        expect(showsTvaPerLine({ reverse_charge: true, items: [line(1, 10), line(1, 20)] })).toBe(false);
    });

    it('taux distincts, taux principal et taux par défaut', () => {
        const items = [line(1, 10), line(1, 10), line(1)];
        expect(distinctTvaRates(items)).toEqual([20, 10]);
        expect(mainTvaRate(items)).toBe(10);
        expect(mainTvaRate([], 5.5)).toBe(5.5);
        expect(withDefaultTvaRate(items, 5.5).map((i) => i.tva_rate)).toEqual([10, 10, 5.5]);
    });

    it('écrit le taux à la française', () => {
        expect(formatTvaRate(5.5)).toBe('5,5 %');
        expect(formatTvaRate(10, 'en')).toBe('10%');
    });
});

describe('acomptes et déductions', () => {
    it('une ligne par taux', () => {
        const lines = linesFromVatBases(docVatBases({ include_tva: true, items: [line(100, 20), line(200, 10)] }), { description: 'Acompte' });
        expect(lines.map((l) => [l.description, l.price, l.tva_rate])).toEqual([
            ['Acompte — part à 20 %', 100, 20], ['Acompte — part à 10 %', 200, 10],
        ]);
    });

    it('document importé : taux lu dans ses totaux', () => {
        expect(docVatBases({ is_external: true, include_tva: true, total_ht: 1000, total_tva: 100 })).toEqual([{ rate: 10, base: 1000 }]);
    });
});

describe('n° de TVA intracommunautaire', () => {
    it('se déduit du SIREN', () => {
        // Exemple public : SIREN 732 829 320 → FR 44 732829320.
        expect(vatNumberFromSiret('732 829 320 00074')).toBe('FR44732829320');
        expect(vatNumberFromSiret('123')).toBe('');
    });

    it('tolère espaces et minuscules, refuse un format inconnu', () => {
        expect(normalizeVatNumber('fr 44 732 829 320')).toBe('FR44732829320');
        expect(isValidVatNumber('fr 44 732 829 320')).toBe(true);
        expect(isValidVatNumber('')).toBe(true);
        expect(isValidVatNumber('FR4473282932')).toBe(false);
    });
});
