import { describe, it, expect } from 'vitest';
import { isCompactQuoteForm, quoteOptionsSummary } from './quoteOptions';

const TODAY = '2026-12-25';
const form = (over = {}) => ({
    type: 'quote', status: 'draft', is_external: false, date: TODAY, valid_until: '2027-01-24', items: [],
    client_display_mode: 'detailed', has_material_deposit: true, deposit_percentage: 0, chantier_type: '',
    include_tva: true, reverse_charge: false, notes: '', work_object: '', ...over,
});
const summary = (over = {}, ctx = {}) => quoteOptionsSummary({
    formData: form(over), diffAddress: false, subtotal: 0, tva: 0, total: 0, today: TODAY, ...ctx,
});

describe('isCompactQuoteForm', () => {
    it('allège un devis neuf ou encore en brouillon', () => {
        expect(isCompactQuoteForm(form(), 'draft')).toBe(true);
        expect(isCompactQuoteForm(form(), undefined)).toBe(true);
    });

    it('garde la page en place tant que le nouveau statut n’est pas enregistré', () => {
        expect(isCompactQuoteForm(form({ status: 'accepted' }), 'draft')).toBe(true);
        expect(isCompactQuoteForm(form({ status: 'accepted' }), 'accepted')).toBe(false);
    });

    it('laisse les autres documents complets', () => {
        for (const type of ['invoice', 'amendment', 'credit_note']) {
            expect(isCompactQuoteForm(form({ type }), 'draft')).toBe(false);
        }
        expect(isCompactQuoteForm(form({ is_external: true }), 'draft')).toBe(false);
        expect(isCompactQuoteForm(form(), 'sent')).toBe(false);
    });
});

describe('quoteOptionsSummary', () => {
    it('ne dit que la validité pour un devis neuf', () => {
        expect(summary()).toEqual(["Valable jusqu'au 24/01/2027"]);
    });

    it('annonce l’acompte matériel dès qu’il y a du matériel', () => {
        const items = [{ id: 1, type: 'material', description: 'Câble', quantity: 2, price: 50, tva_rate: 20 }];
        expect(summary({ items }, { subtotal: 100, tva: 20, total: 120 })).toContain('Acompte matériel 120.00 €');
        expect(summary({ items, has_material_deposit: false }).join()).not.toMatch(/Acompte/);
    });

    it('n’annonce le pourcentage que s’il s’imprime vraiment', () => {
        const items = [{ id: 1, type: 'material', description: 'Câble', quantity: 2, price: 50, tva_rate: 20 }];
        expect(summary({ deposit_percentage: 30 })).toContain('Acompte 30 %');
        expect(summary({ deposit_percentage: 30, items })).not.toContain('Acompte 30 %');
    });

    it('signale tout réglage qui change ce que le client reçoit', () => {
        const parts = summary({
            date: '2026-12-01', status: 'accepted', client_display_mode: 'grouped', work_object: 'Cuisine',
            notes: 'Paiement à 30 jours', require_otp: true, vat_on_debits: true, chantier_type: 'depannage',
        }, { diffAddress: true });
        expect(parts).toEqual([
            'Statut : Accepté', 'Daté du 01/12/2026', "Valable jusqu'au 24/01/2027", 'Présentation groupée',
            'Objet des travaux', 'Autre adresse de chantier', 'Notes', 'Signature vérifiée par email',
            'TVA sur les débits', 'Dépannage',
        ]);
    });
});
