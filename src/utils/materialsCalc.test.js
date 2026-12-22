import { describe, it, expect } from 'vitest';
import {
    computeCable, computePaint, computeTiling, computeVoltageDrop, voltageDropFor, computeConduit, toolsForTrade, minSectionForCurrent,
} from './materialsCalc';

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

describe('toolsForTrade', () => {
    it("ouvre l'électricien sur ses outils, câble en tête", () => {
        expect(toolsForTrade('electricien')).toEqual(['cable', 'voltage', 'conduit']);
        expect(toolsForTrade('electrician')).toEqual(['cable', 'voltage', 'conduit']);
    });

    it('ne montre que la peinture au peintre', () => {
        expect(toolsForTrade('peintre')).toEqual(['paint']);
    });

    it('donne les quantités courantes aux métiers sans outil dédié', () => {
        expect(toolsForTrade('plombier')).toEqual(['cable', 'paint', 'tiling']);
        expect(toolsForTrade(undefined)).toEqual(['cable', 'paint', 'tiling']);
    });
});

describe('unité de la ligne', () => {
    it('suit le calcul', () => {
        expect(computeCable({ length: 10, runs: 1 }).lineUnit).toBe('ml');
        expect(computePaint({ area: 20 }).lineUnit).toBe('pot');
        expect(computeTiling({ area: 20 }).lineUnit).toBe('m2');
    });
});

describe('chute de tension', () => {
    it('applique ΔU = 2 × ρ × L × I / S en monophasé résistif', () => {
        // 32 A, 30 m, 6 mm² cuivre : 2 × 0,0225 × 30 × 32 / 6 = 7,2 V
        const r = voltageDropFor({ section: 6, length: 30, current: 32, phases: 'mono', cosPhi: 1 });
        expect(r.volts).toBeCloseTo(7.2, 5);
        expect(r.percent).toBeCloseTo(3.13, 2);
    });

    it('divise par deux en triphasé', () => {
        const mono = voltageDropFor({ section: 6, length: 30, current: 32, phases: 'mono', cosPhi: 1 });
        const tri = voltageDropFor({ section: 6, length: 30, current: 32, phases: 'tri', cosPhi: 1 });
        expect(tri.volts).toBeCloseTo(mono.volts / 2, 5);
    });

    it('retient la plus petite section sous la limite', () => {
        // 6 mm² : 3,13 % — trop pour 3 %, bon pour 5 %.
        expect(computeVoltageDrop({ length: 30, current: 32, cosPhi: 1, limit: 3 }).best.section).toBe(10);
        expect(computeVoltageDrop({ length: 30, current: 20, cosPhi: 1, limit: 5 }).best.section).toBe(2.5);
    });

    it('ne descend pas sous la section du calibre (cuivre, jusqu\'à 32 A)', () => {
        expect(minSectionForCurrent(16)).toBe(1.5);
        expect(minSectionForCurrent(20)).toBe(2.5);
        expect(minSectionForCurrent(25)).toBe(4);
        expect(minSectionForCurrent(32)).toBe(6);
        // 5 m en 32 A : la chute tiendrait en 1,5 mm², le calibre impose 6 mm².
        const r = computeVoltageDrop({ length: 5, current: 32, cosPhi: 1, limit: 5 });
        expect(r.dropSection).toBe(1.5);
        expect(r.ratingSection).toBe(6);
        expect(r.best.section).toBe(6);
        // La chute commande quand elle demande plus gros.
        expect(computeVoltageDrop({ length: 30, current: 32, cosPhi: 1, limit: 5 }).best.section).toBe(6);
        expect(computeVoltageDrop({ length: 60, current: 32, cosPhi: 1, limit: 3 }).best.section).toBe(16);
    });

    it('ne pose pas de plancher au-delà de 32 A ni en aluminium', () => {
        expect(minSectionForCurrent(40)).toBeNull();
        expect(minSectionForCurrent(20, 'alu')).toBeNull();
        expect(computeVoltageDrop({ length: 2, current: 63, cosPhi: 1 }).ratingSection).toBeNull();
    });

    it('montre les sections voisines', () => {
        const r = computeVoltageDrop({ length: 30, current: 32, cosPhi: 1, limit: 3 });
        expect(r.rows.map((row) => row.section)).toEqual([6, 10, 16]);
    });

    it("ne descend pas sous 16 mm² en aluminium", () => {
        expect(computeVoltageDrop({ length: 5, current: 10, metal: 'alu' }).best.section).toBe(16);
    });

    it('signale une liaison hors gamme', () => {
        const r = computeVoltageDrop({ length: 2000, current: 200, limit: 3 });
        expect(r.ready).toBe(true);
        expect(r.best).toBeNull();
    });

    it("attend une longueur et une intensité", () => {
        expect(computeVoltageDrop({ length: 0, current: 32 }).ready).toBe(false);
    });
});

describe('remplissage de conduit', () => {
    it('retrouve les diamètres usuels', () => {
        expect(computeConduit([{ count: 3, section: 1.5 }]).conduit.diameter).toBe(16);
        expect(computeConduit([{ count: 3, section: 2.5 }]).conduit.diameter).toBe(20);
        expect(computeConduit([{ count: 3, section: 6 }]).conduit.diameter).toBe(25);
        expect(computeConduit([{ count: 5, section: 10 }]).conduit.diameter).toBe(40);
    });

    it('additionne des sections différentes', () => {
        // 3 × 2,5 + 2 × 1,5 = 35,7 + 17,1 = 52,8 mm² : juste au-dessus du Ø 20
        const r = computeConduit([{ count: 3, section: 2.5 }, { count: 2, section: 1.5 }]);
        expect(r.total).toBeCloseTo(52.8, 5);
        expect(r.conduit.diameter).toBe(25);
        expect(r.fill).toBeCloseTo(60, 0);
    });

    it('signale un lot trop gros pour une gaine', () => {
        const r = computeConduit([{ count: 20, section: 16 }]);
        expect(r.ready).toBe(true);
        expect(r.conduit).toBeNull();
    });

    it('attend au moins un conducteur', () => {
        expect(computeConduit([{ count: 0, section: 2.5 }]).ready).toBe(false);
    });
});
