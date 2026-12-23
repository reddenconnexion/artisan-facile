import { describe, it, expect, vi } from 'vitest';

vi.mock('../../utils/supabase', () => ({ supabase: {} }));

import { createInitialFormData, documentValidUntil, followUpResetOnInvoicing } from './quoteHelpers';

describe('followUpResetOnInvoicing', () => {
    it('remet le compteur à zéro quand un devis relancé devient facture', () => {
        expect(followUpResetOnInvoicing({ type: 'invoice', invoice_number: null, follow_up_count: 2 }))
            .toEqual({ follow_up_count: 0, last_followup_at: null });
    });

    it('garde les rappels de paiement d\'une facture déjà émise', () => {
        expect(followUpResetOnInvoicing({ type: 'invoice', invoice_number: 'FAC-2026-0004', follow_up_count: 1 })).toEqual({});
    });

    it('ne touche pas aux relances d\'un devis', () => {
        expect(followUpResetOnInvoicing({ type: 'quote', follow_up_count: 2 })).toEqual({});
    });
});

describe('documentValidUntil', () => {
    it('une nouvelle facture est payable à réception, sans échéance', () => {
        expect(documentValidUntil({ type: 'invoice', valid_until: '2027-01-16' })).toBeNull();
    });

    it('une facture déjà émise garde l\'échéance annoncée au client', () => {
        expect(documentValidUntil({ type: 'invoice', invoice_number: 'FAC-1', valid_until: '2027-01-16' })).toBe('2027-01-16');
    });

    it('un devis garde sa validité, 30 jours par défaut', () => {
        expect(documentValidUntil(createInitialFormData())).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
});
