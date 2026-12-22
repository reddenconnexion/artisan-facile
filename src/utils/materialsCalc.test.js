import { describe, it, expect } from 'vitest';
import {
    computeCable, computePaint, computeTiling, computeVoltageDrop, voltageDropFor, computeConduit, toolsForTrade, minSectionForCurrent,
    computeDrywall, computeConcrete, CONCRETE_MIXES, CALCULATOR_TOOLS,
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

const byKey = (result) => Object.fromEntries(result.rows.map((row) => [row.key, row.quantity]));

describe('placo', () => {
    it('chiffre une cloison simple peau de 4 × 2,50 m', () => {
        // 10 m², 2 faces : 20 m² de plaques ; 7 intervalles de 60 cm.
        const r = computeDrywall({ length: 4, height: 2.5, margin: 0 });
        expect(byKey(r)).toEqual({ plates: 7, rails: 3, studs: 8, screws25: 220, tape: 28, compound: 7 });
    });

    it('suit les quantitatifs Placo à 40 cm et en double peau', () => {
        const q = byKey(computeDrywall({ length: 4, height: 2.5, margin: 0, layers: 2, spacing: 40 }));
        expect(q.plates).toBe(14); // 40 m² / 3 m²
        expect(q.studs).toBe(11);
        expect(q.screws25).toBe(80);
        expect(q.screws35).toBe(300);
        expect(q.tape).toBe(28); // seule la peau visible est jointoyée
    });

    it("ne compte qu'une face en doublage et signale l'entraxe de 60", () => {
        const r = computeDrywall({ length: 4, height: 2.5, margin: 0, kind: 'doublage', spacing: 40 });
        expect(byKey(r).plates).toBe(4);
        expect(r.spacingWarning).toBe(false);
        expect(computeDrywall({ length: 4, height: 2.5, kind: 'doublage', spacing: 60 }).spacingWarning).toBe(true);
        expect(computeDrywall({ length: 4, height: 2.5, kind: 'doublage', spacing: 60, layers: 2 }).spacingWarning).toBe(false);
    });

    it('ne réutilise pas la recoupe d\'une plaque trop longue', () => {
        const q = (plateLength) => byKey(computeDrywall({ length: 12, height: 2.5, margin: 0, plateLength })).plates;
        expect(q(2.5)).toBe(20);
        expect(q(3)).toBe(20);
    });

    it('déduit les ouvertures des plaques, pas de l\'ossature', () => {
        const full = byKey(computeDrywall({ length: 6, height: 2.5, margin: 0 }));
        const open = byKey(computeDrywall({ length: 6, height: 2.5, margin: 0, openings: 3 }));
        expect(open.plates).toBe(full.plates - 2);
        expect(open.studs).toBe(full.studs);
        expect(open.rails).toBe(full.rails);
    });

    it('double les montants à la demande', () => {
        expect(byKey(computeDrywall({ length: 6, height: 2.5, doubleStuds: true })).studs).toBe(22);
    });

    it('réunit plusieurs murs, montants comptés mur par mur', () => {
        const r = computeDrywall({ walls: [{ length: 4, height: 2.5 }, { length: 3, height: 2.5 }, { length: 2, height: 3 }], margin: 0 });
        const q = byKey(r);
        expect(q.plates).toBe(16); // 6,67 + 5 + 4 = 15,67
        expect(q.rails).toBe(6); // 18 m
        expect(q.studs).toBe(8 + 6 + 5);
        expect(r.rows.find((row) => row.key === 'studs').hint).toBe('14 à 2,50 m, 5 à 3,00 m');
        expect(r.details).toContain('23,50 m² de paroi sur 3 murs');
    });

    it('ignore un mur vide, bloque sur des ouvertures trop grandes', () => {
        const one = computeDrywall({ length: 4, height: 2.5 });
        expect(computeDrywall({ walls: [{ length: 4, height: 2.5 }, { length: 0, height: 2.5 }] })).toEqual(one);
        const bad = computeDrywall({ walls: [{ length: 4, height: 2.5 }, { length: 1, height: 2.5, openings: 3 }] });
        expect(bad.ready).toBe(false);
        expect(bad.openingsTooLarge).toBe(true);
    });

    it('attend une paroi', () => {
        expect(computeDrywall({ length: 0, height: 2.5 }).ready).toBe(false);
        expect(computeDrywall({ length: 1, height: 2.5, openings: 3 }).ready).toBe(false);
    });
});

describe('béton', () => {
    it('chiffre une dalle de 5 × 4 m en 12 cm à 350 kg', () => {
        const r = computeConcrete({ length: 5, width: 4, thickness: 12, margin: 0 });
        // 2,4 m³ × 350 = 840 kg
        expect(byKey(r)).toEqual({ volume: 2.4, cement: 34, sand: 1.8, gravel: 2.76 });
        expect(r.details).toContain('420 L');
    });

    it('donne des dosages qui remplissent 1 m³, avec 140 à 200 L d\'eau', () => {
        CONCRETE_MIXES.forEach(({ cement, sand, gravel, water }) => {
            // Volumes absolus : ciment 3,05 t/m³, granulats 2,65 t/m³, 1,5 % d'air.
            const liters = cement / 3.05 + (sand + gravel) / 2.65 + water + 15;
            expect(Math.abs(liters - 1000)).toBeLessThan(25);
            expect(water).toBeGreaterThanOrEqual(140);
            expect(water).toBeLessThanOrEqual(200);
        });
    });

    it('ajoute les pertes et suit la taille du sac', () => {
        const q = byKey(computeConcrete({ length: 5, width: 4, thickness: 12, margin: 10, bagSize: 35 }));
        expect(q.volume).toBe(2.64);
        expect(q.cement).toBe(27); // 924 kg
    });

    it('multiplie par le nombre de plots', () => {
        expect(byKey(computeConcrete({ length: 0.5, width: 0.5, thickness: 50, count: 8, margin: 0 })).volume).toBe(1);
    });

    it('cube des poteaux ronds', () => {
        // 4 × π × 0,15² × 2,5 = 0,707 m³
        const q = byKey(computeConcrete({ shape: 'poteau', diameter: 30, height: 2.5, count: 4, margin: 0 }));
        expect(q.volume).toBe(0.71);
        expect(q.cement).toBe(10); // 247 kg
        expect(computeConcrete({ shape: 'poteau', diameter: 30, height: 0 }).ready).toBe(false);
    });

    it('attend les trois dimensions', () => {
        expect(computeConcrete({ length: 5, width: 4, thickness: 0 }).ready).toBe(false);
    });
});

describe('placo et béton par métier', () => {
    it('ouvre le plaquiste sur le placo et le maçon sur le béton', () => {
        expect(toolsForTrade('plaquiste')[0]).toBe('drywall');
        expect(toolsForTrade('macon')).toEqual(['concrete']);
        expect(toolsForTrade('mason')).toEqual(['concrete']);
    });

    it('les propose à tous par « Tous les outils »', () => {
        expect(CALCULATOR_TOOLS).toEqual(expect.arrayContaining(['drywall', 'concrete']));
    });
});
