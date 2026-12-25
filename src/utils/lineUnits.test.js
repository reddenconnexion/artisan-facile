import { describe, expect, it } from 'vitest';
import { defaultLineUnit, keepsHoursColumn, normalizeUnit, quantityWithUnit } from './lineUnits';
import { generateDevisPDF } from './pdfGenerator';
import { estimatedHoursFromItems } from './timeTracking';

describe('normalizeUnit', () => {
    it('unifie les variantes et garde les unités libres', () => {
        expect(['m2', 'M²', 'Heure', 'unité', 'U', 'j', 'forf.', ' couronne '].map(normalizeUnit))
            .toEqual(['m²', 'm²', 'h', 'u', 'u', 'jour', 'forfait', 'couronne']);
        expect(normalizeUnit(undefined)).toBe('');
    });
});

describe('quantityWithUnit', () => {
    it('imprime l’unité, sauf à l’unité', () => {
        expect(quantityWithUnit({ quantity: 25, unit: 'm2' })).toBe('25 m²');
        expect(quantityWithUnit({ quantity: 6, unit: 'heure' })).toBe('6 h');
        expect(quantityWithUnit({ quantity: 12, unit: 'unité' })).toBe('12');
        expect(quantityWithUnit({ quantity: 3 })).toBe('3');
        expect(quantityWithUnit({ quantity: 1, unit: 'forfait' }, 'en')).toBe('1 flat rate');
    });
});

it('une fourniture ne démarre ni à l’heure ni au forfait', () => {
    expect(defaultLineUnit('material', 'h')).toBe('u');
    expect(defaultLineUnit('material', 'm²')).toBe('m²');
    expect(defaultLineUnit('service', 'forfait')).toBe('forfait');
});

it('des m² de main d’œuvre ne comptent pas comme des heures', () => {
    expect(estimatedHoursFromItems([{ type: 'service', quantity: 25, unit: 'm²' }, { type: 'service', quantity: 6, unit: 'h' }])).toBe(6);
});

describe('keepsHoursColumn', () => {
    const u = [{ quantity: 6, unit: 'u' }];
    it('garde l’ancien rendu d’un document déjà conclu', () => {
        expect(keepsHoursColumn({ type: 'quote', status: 'accepted', signed_at: '2026-12-01T10:00:00Z' }, u)).toBe(true);
        expect(keepsHoursColumn({ type: 'invoice', status: 'paid', date: '2026-11-02' }, u)).toBe(true);
    });
    it('pas pour un devis en cours, récent, ou chiffré en m²', () => {
        expect(keepsHoursColumn({ type: 'quote', status: 'sent', date: '2026-12-01' }, u)).toBe(false);
        expect(keepsHoursColumn({ type: 'quote', status: 'accepted', date: '2026-12-20', signed_at: '2026-12-28T10:00:00Z' }, u)).toBe(false);
        expect(keepsHoursColumn({ type: 'invoice', status: 'paid', date: '2026-11-02' }, [...u, { quantity: 25, unit: 'm²' }])).toBe(false);
    });
});

describe('PDF', () => {
    const render = async (over) => {
        const devis = { id: 1, quote_number: 1, date: '2026-12-28', type: 'quote', status: 'sent', title: 'Cloisons', total_ht: 625, total_tva: 125, total_ttc: 750, ...over };
        const blob = await generateDevisPDF(devis, { name: 'Client Test' }, { company_name: 'Placo Test' }, devis.type === 'invoice', 'blob');
        return new TextDecoder('latin1').decode(await blob.arrayBuffer());
    };
    const items = [{ id: 1, description: 'Pose de cloison', quantity: 25, price: 25, unit: 'm²', type: 'service' }];

    it.each(['quote', 'invoice'])('%s : 25 m², sans « (h) »', async (type) => {
        const text = await render({ type, items });
        expect(text).toContain('25 m\xB2');
        expect(text).not.toMatch(/Qt. \\\(h\\\)/);
    });
    it('devis signé avant : colonne « Qté (h) » inchangée', async () => {
        const text = await render({ status: 'accepted', signed_at: '2026-12-01T10:00:00Z', items: [{ ...items[0], unit: 'u' }] });
        expect(text).toMatch(/Qt. \\\(h\\\)/);
    });
});
