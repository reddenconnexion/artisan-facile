// Règles du paiement par carte des factures (Stripe Connect).
// Fichier sans dépendance Deno : les tests Vitest l'importent tel quel
// (src/utils/cardPayment.test.js).

/** Le paiement par carte est une fonction du plan Pro (décision du 20/12/2026). */
export const CARD_PAYMENT_PLANS = ['pro', 'owner'];

/** Marque des sessions Checkout créées pour régler une facture. */
export const CARD_PAYMENT_KIND = 'invoice_card_payment';

/** Stripe refuse un paiement par carte de moins de 0,50 €. */
export const MIN_AMOUNT_CENTS = 50;

export type StripeMode = 'live' | 'test';

export interface PayableInvoice {
    type?: string | null;
    status?: string | null;
    total_ttc?: number | string | null;
}

export interface ConnectAccount {
    account_id?: string | null;
    charges_enabled?: boolean | null;
}

/** Montant TTC en centimes (arrondi au centime le plus proche). */
export function amountCents(totalTtc: number | string | null | undefined): number {
    const value = typeof totalTtc === 'string' ? parseFloat(totalTtc) : Number(totalTtc);
    if (!Number.isFinite(value)) return 0;
    return Math.round(value * 100);
}

/**
 * Pourquoi la facture ne peut pas être réglée par carte, ou null si elle le
 * peut. Le montant d'une facture est déjà son « net à payer » : la facture de
 * clôture porte les lignes de déduction des acomptes. Une facture avec un
 * échéancier se règle échéance par échéance : pas de carte pour elle (v1).
 */
export function invoiceBlocker(
    invoice: PayableInvoice | null | undefined,
    opts: { hasInstallments?: boolean } = {},
): string | null {
    if (!invoice) return 'not_found';
    if (invoice.type !== 'invoice') return 'not_invoice';
    const status = String(invoice.status ?? '').toLowerCase();
    if (status === 'paid') return 'already_paid';
    if (status === 'cancelled' || status === 'draft') return 'not_payable';
    if (opts.hasInstallments) return 'installments';
    if (amountCents(invoice.total_ttc) < MIN_AMOUNT_CENTS) return 'amount_too_low';
    return null;
}

/** L'artisan peut-il encaisser par carte ? (plan Pro + compte Stripe actif) */
export function artisanBlocker(
    plan: string | null | undefined,
    account: ConnectAccount | null | undefined,
): string | null {
    if (!CARD_PAYMENT_PLANS.includes(String(plan ?? ''))) return 'not_pro';
    if (!account?.account_id) return 'not_connected';
    if (!account.charges_enabled) return 'onboarding_incomplete';
    return null;
}

/** Libellé de la ligne de paiement affichée par Stripe au client. */
export function paymentLabel(invoice: { invoice_number?: string | null; title?: string | null }): string {
    const number = String(invoice.invoice_number ?? '').trim();
    const title = String(invoice.title ?? '').trim();
    const base = number ? `Facture ${number}` : 'Facture';
    let label = base;
    if (title && title.toLowerCase().startsWith('facture')) label = number ? `${title} - n° ${number}` : title;
    else if (title) label = `${base} - ${title}`;
    return label.slice(0, 250);
}

export function stripeModeFromKey(secretKey: string): StripeMode {
    return secretKey.startsWith('sk_test_') ? 'test' : 'live';
}
