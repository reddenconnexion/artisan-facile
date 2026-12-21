import { describe, it, expect } from 'vitest';
import {
    amountCents, invoiceBlocker, artisanBlocker, paymentLabel, stripeModeFromKey,
} from '../../supabase/functions/_shared/cardPayment.ts';

describe('amountCents', () => {
    it('convertit et arrondit au centime', () => {
        expect(amountCents(300)).toBe(30000);
        expect(amountCents('149.9')).toBe(14990);
        expect(amountCents(10.005)).toBe(1001);
        expect(amountCents(null)).toBe(0);
        expect(amountCents('abc')).toBe(0);
    });
});

describe('invoiceBlocker', () => {
    const invoice = { type: 'invoice', status: 'sent', total_ttc: 480 };

    it('accepte une facture envoyée non payée', () => {
        expect(invoiceBlocker(invoice)).toBeNull();
        expect(invoiceBlocker({ ...invoice, status: 'accepted' })).toBeNull();
    });

    it('refuse ce qui ne se règle pas par carte', () => {
        expect(invoiceBlocker(null)).toBe('not_found');
        expect(invoiceBlocker({ ...invoice, type: 'quote' })).toBe('not_invoice');
        expect(invoiceBlocker({ ...invoice, type: 'credit_note' })).toBe('not_invoice');
        expect(invoiceBlocker({ ...invoice, status: 'paid' })).toBe('already_paid');
        expect(invoiceBlocker({ ...invoice, status: 'cancelled' })).toBe('not_payable');
        expect(invoiceBlocker({ ...invoice, status: 'draft' })).toBe('not_payable');
        expect(invoiceBlocker(invoice, { hasInstallments: true })).toBe('installments');
        expect(invoiceBlocker({ ...invoice, total_ttc: 0.4 })).toBe('amount_too_low');
        expect(invoiceBlocker({ ...invoice, total_ttc: -120 })).toBe('amount_too_low');
    });
});

describe('artisanBlocker', () => {
    const ready = { account_id: 'acct_1', charges_enabled: true };

    it('réserve la carte au plan Pro', () => {
        expect(artisanBlocker('free', ready)).toBe('not_pro');
        expect(artisanBlocker(null, ready)).toBe('not_pro');
        expect(artisanBlocker('pro', ready)).toBeNull();
        expect(artisanBlocker('owner', ready)).toBeNull();
    });

    it('exige un compte Stripe prêt à encaisser', () => {
        expect(artisanBlocker('pro', null)).toBe('not_connected');
        expect(artisanBlocker('pro', { account_id: 'acct_1', charges_enabled: false })).toBe('onboarding_incomplete');
    });
});

describe('paymentLabel', () => {
    it('nomme la facture comme sur le document', () => {
        expect(paymentLabel({ invoice_number: 'FAC-2026-0042', title: 'Tableau électrique' }))
            .toBe('Facture FAC-2026-0042 - Tableau électrique');
        expect(paymentLabel({ invoice_number: 'FAC-1', title: 'Facture de Clôture - Cuisine' }))
            .toBe('Facture de Clôture - Cuisine - n° FAC-1');
        expect(paymentLabel({})).toBe('Facture');
    });
});

describe('stripeModeFromKey', () => {
    it('reconnaît une clé de test', () => {
        expect(stripeModeFromKey('sk_test_123')).toBe('test');
        expect(stripeModeFromKey('sk_live_123')).toBe('live');
    });
});
