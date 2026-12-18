// Conditions de règlement d'un avenant, vérifiées sur le PDF produit : le solde
// de fin de travaux doit reprendre ce qui reste à régler sur le devis initial,
// et non se limiter au solde de l'avenant.

import { describe, expect, it, vi } from 'vitest';
import { generateDevisPDF } from './pdfGenerator';

vi.mock('./supabase', () => ({ supabase: {} }));

const amendment = (over = {}) => ({
    id: 2,
    quote_number: 12,
    date: '2026-12-18',
    type: 'amendment',
    status: 'sent',
    title: 'Avenant',
    include_tva: false,
    has_material_deposit: true,
    amendment_details: { amendment_index: 1 },
    items: [
        { id: 'a', description: 'Module', quantity: 1, price: 267.43, type: 'material' },
        { id: 'b', description: 'Pose', quantity: 0.5, price: 60, type: 'service' },
    ],
    total_ht: 297.43,
    total_tva: 0,
    total_ttc: 297.43,
    ...over,
});

const pdfText = async (q) => {
    const blob = await generateDevisPDF(q, { name: 'Client Test' }, { company_name: 'Entreprise Test' }, false, 'blob');
    return new TextDecoder('latin1').decode(await blob.arrayBuffer());
};

describe('conditions de règlement d’un avenant', () => {
    it('détaille solde de l’avenant, reste du devis initial et solde total', async () => {
        const text = await pdfText(amendment({
            parent_quote_data: { id: 1, quote_number: 11, total_ttc: 1500, deposit_total: 1010 },
        }));
        expect(text).toContain('Solde de cet avenant');
        expect(text).toContain('490.00');
        expect(text).toContain('520.00');
        expect(text).not.toContain('Solde à la fin des travaux (main');
    });

    it('sans contexte du devis initial, annonce le solde comme celui de l’avenant', async () => {
        const text = await pdfText(amendment());
        expect(text).toContain('Solde de cet avenant');
        expect(text).not.toContain('520.00');
    });
});
