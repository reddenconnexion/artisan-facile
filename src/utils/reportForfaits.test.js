import { describe, it, expect } from 'vitest';
import {
    isForfait, splitReportLines, linesTotal, newForfait, searchForfaitPresets, forfaitInvoiceItems,
} from './reportForfaits';

const lib = [
    { id: 1, description: 'Frais de déplacement.', unit: 'forfait', price: 30, type: 'service' },
    { id: 2, description: 'Frais de déplacement.', unit: 'forfait', price: 30, type: 'service' },
    { id: 3, description: 'Forfait déplacement Pujols, palier 20 à 40 km', unit: 'u', price: 45, type: 'service' },
    { id: 4, description: 'Forfait dépannage première heure', unit: 'forfait', price: 80, type: 'service' },
    { id: 5, description: 'Disjoncteur 16A', unit: 'u', price: 12, type: 'material' },
    { id: 6, description: 'Pose prise de courant', unit: 'u', price: 35, type: 'service' },
    { id: 7, description: 'Forfait câble', unit: 'forfait', price: 10, type: 'material' },
];

describe('splitReportLines / linesTotal', () => {
    it('sépare forfaits et matériel, et totalise les lignes renseignées', () => {
        const lines = [
            { id: 1, description: 'Disjoncteur', quantity: 2, price: 12 },
            newForfait({ description: 'Forfait dépannage', price: 80 }),
            { id: 3, description: '', quantity: 1, price: 99 },
        ];
        const { materials, forfaits } = splitReportLines(lines);
        expect(materials).toHaveLength(2);
        expect(forfaits).toHaveLength(1);
        expect(isForfait(forfaits[0])).toBe(true);
        expect(linesTotal(materials)).toBe(24);
        expect(linesTotal(forfaits)).toBe(80);
        expect(splitReportLines(undefined)).toEqual({ materials: [], forfaits: [] });
    });

    it('donne des identifiants distincts à deux forfaits ajoutés à la suite', () => {
        expect(newForfait().id).not.toBe(newForfait().id);
        expect(newForfait()).toMatchObject({ kind: 'forfait', quantity: 1, unit: 'forfait', price: 0 });
    });
});

describe('searchForfaitPresets', () => {
    it('sans recherche : les forfaits de main-d\'œuvre, sans doublons, unité « forfait » d\'abord', () => {
        const out = searchForfaitPresets(lib).map(i => i.id);
        expect(out).toEqual([1, 4, 3]);
    });

    it('avec recherche : tous les mots, sans accents, main-d\'œuvre seulement', () => {
        expect(searchForfaitPresets(lib, 'depannage').map(i => i.id)).toEqual([4]);
        expect(searchForfaitPresets(lib, 'pose prise').map(i => i.id)).toEqual([6]);
        expect(searchForfaitPresets(lib, 'câble')).toEqual([]);
        expect(searchForfaitPresets(lib, 'disjoncteur')).toEqual([]);
    });
});

describe('forfaitInvoiceItems', () => {
    it('passe les forfaits renseignés en main-d\'œuvre sur la facture', () => {
        const items = forfaitInvoiceItems([
            { id: 1, description: 'Disjoncteur', quantity: 1, price: 12 },
            { ...newForfait({ description: ' Forfait dépannage ', price: '80' }), quantity: '1' },
            newForfait(),
        ]);
        expect(items).toEqual([{
            description: 'Forfait dépannage', quantity: 1, unit: 'forfait', price: 80, buying_price: 0, type: 'service',
        }]);
    });
});
