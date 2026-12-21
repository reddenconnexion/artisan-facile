// Webhook Stripe Connect : événements des comptes Stripe des ARTISANS.
// Endpoint distinct du webhook d'abonnement (stripe-webhook), à déclarer
// dans Stripe › Développeurs › Webhooks en cochant « Événements sur les
// comptes connectés ». Secret : STRIPE_CONNECT_WEBHOOK_SECRET.
//
//   account.updated                         → compte prêt à encaisser ?
//   checkout.session.completed              → facture réglée par carte
//   checkout.session.async_payment_succeeded   (idem, paiement différé)
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3';
import type Stripe from 'https://esm.sh/stripe@13?target=deno';
import { CARD_PAYMENT_KIND } from '../_shared/cardPayment.ts';
import { stripe, syncAccount } from '../_shared/stripeConnect.ts';

const admin = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
);

const euros = (cents: number | null | undefined) =>
    `${((cents ?? 0) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

async function notifyArtisan(userId: string, quoteId: number, body: string) {
    const publicKey = Deno.env.get('VAPID_PUBLIC_KEY');
    const privateKey = Deno.env.get('VAPID_PRIVATE_KEY');
    if (!publicKey || !privateKey) return;
    webpush.setVapidDetails('mailto:admin@artisanfacile.fr', publicKey, privateKey);

    const { data: subs } = await admin
        .from('push_subscriptions')
        .select('endpoint, p256dh, auth')
        .eq('user_id', userId);

    for (const sub of subs ?? []) {
        try {
            await webpush.sendNotification(
                { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                JSON.stringify({
                    title: 'Facture payée par carte',
                    body,
                    url: `/app/devis/${quoteId}`,
                    tag: `card-payment-${quoteId}`,
                }),
            );
        } catch (err: any) {
            if (err.statusCode === 410 || err.statusCode === 404) {
                await admin.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
            }
            console.error('Web Push error:', err.statusCode, err.message);
        }
    }
}

async function handlePaidSession(session: Stripe.Checkout.Session, accountId: string | undefined) {
    if (session.metadata?.kind !== CARD_PAYMENT_KIND) return;
    if (session.payment_status !== 'paid') return;

    const quoteId = Number(session.metadata?.quote_id);
    const userId = session.metadata?.supabase_user_id;
    if (!quoteId || !userId || !accountId) return;

    // La session doit venir du compte Stripe de CET artisan.
    const { data: account } = await admin
        .from('stripe_connect_accounts')
        .select('user_id')
        .eq('account_id', accountId)
        .maybeSingle();
    if (!account || account.user_id !== userId) {
        console.warn(`Paiement ignoré : compte ${accountId} ≠ artisan ${userId}`);
        return;
    }

    const now = new Date().toISOString();
    const { data: updated, error } = await admin
        .from('quotes')
        .update({
            status: 'paid',
            paid_at: now,
            payment_method: 'carte',
            stripe_payment_ref: session.id,
            updated_at: now,
        })
        .eq('id', quoteId)
        .eq('user_id', userId)
        .eq('type', 'invoice')
        .neq('status', 'paid')
        .select('id, parent_id, title, invoice_number, client_name');
    if (error) throw error;
    if (!updated?.length) return; // déjà payée (webhook rejoué) : rien à refaire

    const invoice = updated[0];

    // Même règle que markInvoicePaid : un règlement vaut accord du devis lié.
    if (invoice.parent_id) {
        await admin
            .from('quotes')
            .update({ status: 'accepted', updated_at: now })
            .eq('id', invoice.parent_id)
            .eq('user_id', userId)
            .eq('type', 'quote')
            .eq('status', 'sent');
    }

    const who = invoice.client_name ? `${invoice.client_name} a réglé` : 'Réglé :';
    const what = invoice.invoice_number ? `la facture ${invoice.invoice_number}` : (invoice.title || 'une facture');
    try {
        await notifyArtisan(userId, invoice.id, `${who} ${what} - ${euros(session.amount_total)}`);
    } catch (err) {
        console.error('Notification paiement carte :', err);
    }
    console.log(`[${session.livemode ? 'LIVE' : 'TEST'}] Facture ${quoteId} payée par carte (${session.id})`);
}

Deno.serve(async (req) => {
    const signature = req.headers.get('stripe-signature');
    const secret = Deno.env.get('STRIPE_CONNECT_WEBHOOK_SECRET');
    if (!signature || !secret) return new Response('Missing signature or secret', { status: 400 });

    let event: Stripe.Event;
    try {
        event = await stripe.webhooks.constructEventAsync(await req.text(), signature, secret);
    } catch (err) {
        console.error('Connect webhook signature verification failed:', (err as Error).message);
        return new Response(`Webhook error: ${(err as Error).message}`, { status: 400 });
    }

    try {
        switch (event.type) {
            case 'account.updated':
                await syncAccount(admin, event.data.object as Stripe.Account);
                break;
            case 'checkout.session.completed':
            case 'checkout.session.async_payment_succeeded':
                await handlePaidSession(event.data.object as Stripe.Checkout.Session, event.account);
                break;
            default:
                console.log(`Connect event ignoré : ${event.type}`);
        }
        return new Response(JSON.stringify({ received: true }), { headers: { 'Content-Type': 'application/json' } });
    } catch (err) {
        console.error('Connect webhook handler error:', err);
        // 500 : Stripe réessaiera plus tard.
        return new Response('Handler error', { status: 500 });
    }
});
