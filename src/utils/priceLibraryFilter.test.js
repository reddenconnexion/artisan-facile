import { describe, it, expect } from 'vitest';
import { filterLibrary, libraryCategories, sortLibrary } from './priceLibraryFilter';
import { tradeLibraryOptions, tradeLibraryRows } from './tradeLibraryRows';
import { JOB_LIBRARIES } from '../constants/jobLibraries';

const items = [
    { id: 1, description: 'Prise 2P+T 16 A encastrée', category: 'Prises', price: 45, reference: 'LEG-077' },
    { id: 2, description: 'Câble 3G2,5 (100 m)', category: 'Câblage', price: 95, supplier: 'Rexel' },
    { id: 3, description: 'Double prise', category: 'Prises', price: 60 },
    { id: 4, description: 'Déplacement', category: '', price: 30 },
];

describe('libraryCategories', () => {
    it('compte les articles par catégorie, la plus fournie en tête', () => {
        expect(libraryCategories(items)).toEqual([
            { name: 'Prises', count: 2 },
            { name: 'Câblage', count: 1 },
        ]);
    });
});

describe('filterLibrary', () => {
    it('ignore accents, casse et ordre des mots', () => {
        expect(filterLibrary(items, { search: '16 PRISE' }).map(i => i.id)).toEqual([1]);
        expect(filterLibrary(items, { search: 'cable' }).map(i => i.id)).toEqual([2]);
    });
    it('cherche aussi dans la référence et le fournisseur', () => {
        expect(filterLibrary(items, { search: 'leg-077' }).map(i => i.id)).toEqual([1]);
        expect(filterLibrary(items, { search: 'rexel' }).map(i => i.id)).toEqual([2]);
    });
    it('combine catégorie et recherche', () => {
        expect(filterLibrary(items, { category: 'Prises' }).map(i => i.id)).toEqual([1, 3]);
        expect(filterLibrary(items, { category: 'Prises', search: 'double' }).map(i => i.id)).toEqual([3]);
    });
});

describe('sortLibrary', () => {
    it('garde l\'ordre reçu par défaut et ne modifie pas la liste', () => {
        expect(sortLibrary(items).map(i => i.id)).toEqual([1, 2, 3, 4]);
        sortLibrary(items, 'price_desc');
        expect(items[0].id).toBe(1);
    });
    it('trie par prix et par catégorie (sans catégorie en dernier)', () => {
        expect(sortLibrary(items, 'price_desc').map(i => i.id)).toEqual([2, 3, 1, 4]);
        expect(sortLibrary(items, 'category').map(i => i.id)).toEqual([2, 3, 1, 4]);
        expect(sortLibrary(items, 'alpha').map(i => i.id)).toEqual([2, 4, 3, 1]);
    });
});

describe('tradeLibraryRows', () => {
    it('propose chaque métier de JOB_LIBRARIES avec son libellé', () => {
        const options = tradeLibraryOptions();
        expect(options.map(o => o.trade)).toEqual(Object.keys(JOB_LIBRARIES));
        expect(options.every(o => o.label && o.count > 0)).toBe(true);
    });
    it('ignore les descriptions déjà présentes, sans tenir compte de la casse', () => {
        const all = JOB_LIBRARIES.plombier;
        const rows = tradeLibraryRows('plombier', {
            userId: 'u1',
            existingDescriptions: [all[0].description.toUpperCase()],
        });
        expect(rows).toHaveLength(all.length - 1);
        expect(rows.every(r => r.user_id === 'u1')).toBe(true);
        expect(rows.some(r => r.description === all[0].description)).toBe(false);
    });
    it('renvoie une liste vide pour un métier inconnu', () => {
        expect(tradeLibraryRows('astronaute', { userId: 'u1' })).toEqual([]);
    });
});

describe('bases de prix de départ', () => {
    it('chaque métier a des articles complets, sans doublon de description', () => {
        for (const [trade, list] of Object.entries(JOB_LIBRARIES)) {
            const keys = list.map(i => i.description.trim().toLowerCase());
            expect(new Set(keys).size, trade).toBe(keys.length);
            for (const item of list) {
                expect(item.price, `${trade} · ${item.description}`).toBeGreaterThan(0);
                expect(item.unit, `${trade} · ${item.description}`).toBeTruthy();
                expect(item.category, `${trade} · ${item.description}`).toBeTruthy();
            }
        }
    });
    it('chaque métier propose au moins 30 prix, prestations comprises', () => {
        for (const [trade, list] of Object.entries(JOB_LIBRARIES)) {
            expect(list.length, trade).toBeGreaterThanOrEqual(30);
        }
    });
});

describe('temps de pose des bases métier', () => {
    it('donne un temps de pose aux prestations de chaque métier hors électricité', () => {
        for (const [trade, list] of Object.entries(JOB_LIBRARIES)) {
            if (trade === 'electricien') continue; // ouvrages électricité : catalogue à part
            const timed = list.filter(i => i.labor_hours > 0);
            expect(timed.length, trade).toBeGreaterThanOrEqual(10);
            for (const item of list.filter(i => i.unit === 'heure')) {
                expect(item.labor_hours, `${trade} · ${item.description}`).toBe(1);
            }
        }
    });
    it('reste cohérent avec le prix de la base au taux du métier et à un coefficient de 1,3', () => {
        for (const [trade, list] of Object.entries(JOB_LIBRARIES)) {
            const hour = list.find(i => i.unit === 'heure' && i.labor_hours === 1);
            if (!hour) continue;
            for (const item of list.filter(i => i.labor_hours > 0)) {
                const computed = item.labor_hours * hour.price + (item.buying_price || 0) * 1.3;
                // Écart dû aux arrondis du temps (0,01 h) et du prix d'achat.
                expect(Math.abs(computed - item.price), `${trade} · ${item.description}`)
                    .toBeLessThanOrEqual(Math.max(1, item.price * 0.03));
            }
        }
    });
    it('chiffre les prestations au taux horaire de l\'artisan à l\'ajout d\'une base', () => {
        const base = JOB_LIBRARIES.plombier.find(i => i.description === 'Remplacement mitigeur (pose seule)');
        const find = (rows) => rows.find(r => r.description === base.description);
        expect(find(tradeLibraryRows('plombier', { userId: 'u1' })).price).toBe(base.price);
        const priced = find(tradeLibraryRows('plombier', { userId: 'u1', hourlyRate: 70, marginCoef: 1.5 }));
        expect(priced.price).toBeCloseTo(base.labor_hours * 70, 2);
        expect(priced.labor_hours).toBe(base.labor_hours);
        // Une fourniture sans temps de pose garde son prix.
        const tube = JOB_LIBRARIES.plombier[0];
        expect(tradeLibraryRows('plombier', { userId: 'u1', hourlyRate: 70 })[0].price).toBe(tube.price);
    });
});
