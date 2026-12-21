import { describe, it, expect } from 'vitest';
import { computeCable, computePaint, computeTiling } from './materialsCalc';

describe('computeCable', () => {
    it('multiplie la longueur par les tirages et ajoute les chutes', () => {
        const r = computeCable({ length: 12.5, runs: 4, margin: 10, coilSize: 100 });
        expect(r.quantity).toBe(55);
        expect(r.unit).toBe('m');
        expect(r.coils).toBe(1);
    });

    it('arrondit au mètre et à la couronne supérieurs', () => {
        const r = computeCable({ length: 23, runs: 5, margin: 10, coilSize: 50 });
        expect(r.quantity).toBe(127); // 126,5 m
        expect(r.coils).toBe(3);
    });

    it('ne compte pas une couronne de trop sur un compte rond', () => {
        expect(computeCable({ length: 50, runs: 2, margin: 0, coilSize: 100 }).coils).toBe(1);
        expect(computeCable({ length: 50, runs: 1, margin: 10, coilSize: 100 }).quantity).toBe(55);
    });

    it('vaut 0 sans saisie', () => {
        expect(computeCable({ length: 0, runs: 3 }).quantity).toBe(0);
        expect(computeCable({ length: 10, runs: 0 }).quantity).toBe(0);
    });
});

describe('computePaint', () => {
    it('donne des pots, pas des litres', () => {
        // 20 m² × 2 couches / 10 m²/L = 4 L → 1 pot de 10 L
        const r = computePaint({ area: 20, coats: 2, coverage: 10, containerSize: 10 });
        expect(r.quantity).toBe(1);
        expect(r.unit).toBe('pot de 10 L');
        expect(r.liters).toBe(4);
        expect(r.details).toContain('4,0 L');
    });

    it('accorde le pluriel et la taille du pot', () => {
        const r = computePaint({ area: 30, coats: 2, coverage: 10, containerSize: 2.5 });
        expect(r.quantity).toBe(3);
        expect(r.unit).toBe('pots de 2,5 L');
    });

    it('vaut 0 sans surface', () => {
        expect(computePaint({ area: 0 }).quantity).toBe(0);
    });
});

describe('computeTiling', () => {
    it('ajoute les chutes', () => {
        const r = computeTiling({ area: 20, margin: 10 });
        expect(r.quantity).toBe(22);
        expect(r.unit).toBe('m²');
    });

    it('vaut 0 sans surface', () => {
        expect(computeTiling({ area: 0, margin: 10 }).quantity).toBe(0);
    });
});
