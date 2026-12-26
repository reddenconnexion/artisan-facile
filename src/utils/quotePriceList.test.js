import { describe, it, expect } from 'vitest';
import { JOB_LIBRARIES } from '../constants/jobLibraries';
import { libraryKind, parseQuantity, pricesToLines, priceUsage, rankPriceList, visiblePrices } from './quotePriceList';

const quote = (id, items, over = {}) => ({ id, type: 'quote', date: '2026-12-01', items, ...over });
const line = (description, type = 'service') => ({ type, description, quantity: 1, price: 10 });
const names = (list) => list.map(e => e.description);

describe('libraryKind', () => {
    it('range les bases métier insérées sans type (toutes « service » en base)', () => {
        const kind = (trade, start) => {
            const { labor_hours: _, ...row } = JOB_LIBRARIES[trade].find(i => i.description.startsWith(start));
            return libraryKind({ ...row, type: 'service' });
        };
        expect(kind('electricien', 'Câble RO2V 3G2.5')).toBe('material');
        expect(kind('electricien', 'Disjoncteur 16A')).toBe('material');
        expect(kind('electricien', 'Heure de main')).toBe('service');
        expect(kind('electricien', 'Forfait Installation Prise')).toBe('service');
        expect(kind('plombier', 'Tube Cuivre')).toBe('material');
    });

    it('ne classe jamais en matériel une prestation qui a un temps de pose', () => {
        for (const { labor_hours, ...row } of Object.values(JOB_LIBRARIES).flat()) {
            if (labor_hours == null) continue;
            expect(libraryKind({ ...row, type: 'service' }), row.description).toBe('service');
        }
    });

    it('croit l’artisan quand il a choisi matériel, et reste sur main d’œuvre dans le doute', () => {
        expect(libraryKind({ type: 'material', unit: 'forfait', description: 'Pose' })).toBe('material');
        expect(libraryKind({ type: 'service', unit: 'u', description: 'Prestation maison' })).toBe('service');
    });
});

describe('priceUsage', () => {
    it('compte un devis une seule fois, sans les factures ni le devis en cours', () => {
        const usage = priceUsage([
            quote(1, [line('Pose prise'), line('pose  PRISE')]),
            quote(2, [line('Pose prise', 'material')], { date: '2026-12-10' }),
            quote(3, [line('Pose prise')], { type: 'invoice' }),
            quote(4, [line('Pose prise')]),
        ], { excludeId: '4' });
        expect(usage.get('pose prise')).toEqual({ count: 2, last: '2026-12-10', type: 'material' });
    });
});

describe('rankPriceList', () => {
    const library = [
        { id: 'a', description: 'Zone A', price: 5, type: 'service', unit: 'h' },
        { id: 'b', description: 'Pose prise', price: 40, type: 'service', unit: 'unité', updated_at: '2026-01-01' },
        { id: 'c', description: 'Pose prise', price: 45, type: 'service', unit: 'unité', updated_at: '2026-06-01' },
        { id: 'd', description: 'Acompte 30 %', price: 300, type: 'service' },
        { id: 'e', description: 'Cuisine', type: 'section', price: 0 },
        { id: 'f', description: '  ', price: 1 },
    ];

    it('met les plus utilisés en tête, sans doublon ni acompte ni section', () => {
        const ranked = rankPriceList(library, priceUsage([quote(1, [line('Pose prise')])]));
        expect(names(ranked)).toEqual(['Pose prise', 'Zone A']);
        expect(ranked[0]).toMatchObject({ price: 45, unit: 'u', uses: 1 });
    });

    it('fonctionne sans historique ni bibliothèque', () => {
        expect(names(rankPriceList(library))).toEqual(['Pose prise', 'Zone A']);
        expect(rankPriceList(null)).toEqual([]);
    });

    it('reprend le type matériel choisi dans un devis passé', () => {
        const ranked = rankPriceList(library, priceUsage([quote(1, [line('Zone A', 'material')])]));
        expect(ranked[0].kind).toBe('material');
    });
});

describe('visiblePrices', () => {
    const ranked = rankPriceList([
        { id: 1, description: 'Pose prise ou interrupteur', price: 45, type: 'service', unit: 'u' },
        { id: 2, description: 'Prise 16A à poser', price: 15, type: 'material', unit: 'u' },
        { id: 3, description: 'Déplacement', price: 35, type: 'service', unit: 'forfait' },
    ]);

    it('ne montre que le type demandé', () => {
        expect(names(visiblePrices(ranked, { kind: 'material' }))).toEqual(['Prise 16A à poser']);
    });

    it('cherche dans le désordre et dans les deux types, le type demandé d’abord', () => {
        expect(names(visiblePrices(ranked, { kind: 'service', search: 'prise pose' })))
            .toEqual(['Pose prise ou interrupteur', 'Prise 16A à poser']);
        expect(names(visiblePrices(ranked, { kind: 'service', search: 'deplacement' }))).toEqual(['Déplacement']);
    });
});

describe('pricesToLines', () => {
    const [cable] = rankPriceList([{ id: 1, description: 'Câble 3G2,5', price: '2.4', buying_price: '1.1', type: 'material', unit: 'm2' }]);

    it('reprend description, unité, prix, coût et type', () => {
        expect(pricesToLines([{ entry: cable, quantity: '12,5' }], { firstId: 100 })).toEqual([
            { id: 100, description: 'Câble 3G2,5', quantity: 12.5, unit: 'm²', price: 2.4, buying_price: 1.1, type: 'material' },
        ]);
    });

    it('ignore les quantités vides et donne un identifiant distinct à chaque ligne', () => {
        const lines = pricesToLines([{ entry: cable, quantity: 1 }, { entry: cable, quantity: '' }, { entry: cable, quantity: 2 }], { firstId: 1 });
        expect(lines.map(l => l.id)).toEqual([1, 2]);
    });

    it('lit les quantités comme on les tape', () => {
        expect([parseQuantity('2,5'), parseQuantity('abc'), parseQuantity(-3)]).toEqual([2.5, 0, 0]);
    });
});
