// Paiement par carte d'une facture, depuis le lien public /q/:token.
// Appelée par le navigateur du CLIENT de l'artisan : pas de JWT, le jeton
// public de la facture fait office d'accès (mêmes règles que get_public_quote).
//
//   POST { token, action: 'check' } → { available }
//   POST { token, action: 'pay' }   → { url } (page de paiement Stripe)
//
// La session Checkout est créée SUR le compte Stripe de l'artisan (charge
// directe) : l'argent lui revient, Stripe lui facture ses frais. La facture
// passe en « payée » à la réception du webhook (stripe-connect-webhook).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsPreflight, json } from '../_shared/http.ts';
import { APP_URL } from '../_shared/app-url.ts';
import {
    CARD_PAYMENT_KIND, amountCents, artisanBlocker, invoiceBlocker, paymentLabel,
} from '../_shared/cardPayment.ts';
import { getConnectRow, stripe, stripeMode } from '../_shared/stripeConnect.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return corsPreflight();
    if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405);

    try {
        const body = await req.json().catch(() => ({}));
        const token = String(body.token ?? '');
        const action = body.action === 'pay' ? 'pay' : 'check';
        const lang = body.lang === 'en' ? 'en' : 'fr';
        const langParam = lang === 'en' ? '&lang=en' : '';
        if (!UUID_RE.test(token)) return json({ available: false, reason: 'not_found' }, 404);

        const admin = createClient(
            Deno.env.get('SUPABASE_URL') ?? '',
            Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
        );

        const { data: invoice } = await admin
            .from('quotes')
            .select('id, user_id, type, status, total_ttc, invoice_number, title, client_id, token_revoked, token_expires_at')
            .eq('public_token', token)
            .maybeSingle();

        const linkOpen = invoice
            && !invoice.token_revoked
            && (!invoice.token_expires_at || new Date(invoice.token_expires_at) > new Date());
        if (!linkOpen) return json({ available: false, reason: 'not_found' }, 404);

        const { count: installments } = await admin
            .from('invoice_installments')
            .select('id', { count: 'exact', head: true })
            .eq('quote_id', invoice.id);

        const invoiceReason = invoiceBlocker(invoice, { hasInstallments: (installments ?? 0) > 0 });

        const { data: profile } = await admin
            .from('profiles')
            .select('plan')
            .eq('id', invoice.user_id)
            .single();
        const account = await getConnectRow(admin, invoice.user_id);
        const artisanReason = artisanBlocker(profile?.plan, account);

        const reason = invoiceReason || artisanReason;
        if (action === 'check' || reason) {
            // On ne détaille au client que ce qui le concerne (déjà payée…),
            // pas l'abonnement ou le compte Stripe de l'artisan.
            return json({ available: !reason, reason: invoiceReason ?? (artisanReason ? 'unavailable' : null) });
        }

        let clientEmail: string | undefined;
        if (invoice.client_id) {
            const { data: client } = await admin.from('clients').select('email').eq('id', invoice.client_id).maybeSingle();
            const email = String(client?.email ?? '').trim();
            if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) clientEmail = email;
        }

        const label = paymentLabel(invoice);
        const metadata = {
            kind: CARD_PAYMENT_KIND,
            quote_id: String(invoice.id),
            supabase_user_id: invoice.user_id,
            stripe_mode: stripeMode,
        };

        const session = await stripe.checkout.sessions.create({
            mode: 'payment',
            payment_method_types: ['card'],
            line_items: [{
                quantity: 1,
                price_data: {
                    currency: 'eur',
                    unit_amount: amountCents(invoice.total_ttc),
                    product_data: { name: label },
                },
            }],
            customer_email: clientEmail,
            locale: lang,
            client_reference_id: String(invoice.id),
            metadata,
            payment_intent_data: { description: label, metadata },
            success_url: `${APP_URL}/q/${token}?paiement=ok${langParam}`,
            cancel_url: `${APP_URL}/q/${token}?paiement=annule${langParam}`,
            // Une session oubliée ne doit pas rester payable indéfiniment.
            expires_at: Math.floor(Date.now() / 1000) + 60 * 60,
        }, { stripeAccount: account!.account_id });

        return json({ url: session.url });
    } catch (err) {
        console.error('invoice-card-payment error:', err);
        return json({ error: 'Le paiement par carte est momentanément indisponible.' }, 500);
    }
});
