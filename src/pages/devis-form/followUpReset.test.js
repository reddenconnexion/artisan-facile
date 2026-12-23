import { describe, it, expect, vi } from 'vitest';

vi.mock('../../utils/supabase', () => ({ supabase: {} }));

import { followUpResetOnInvoicing } from './quoteHelpers';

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
