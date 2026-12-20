// Réglages › Paiement par carte : relier le compte Stripe de l'artisan.
//
//   POST { action: 'status' }  → état du compte (relu chez Stripe)
//   POST { action: 'onboard' } → crée le compte Stripe si besoin et renvoie
//                                 l'adresse du formulaire Stripe à remplir
//
// Compte « Standard » : l'artisan a son propre tableau de bord Stripe, Stripe
// lui facture directement ses frais ; la plateforme ne paie rien.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsPreflight, json, requireUser } from '../_shared/http.ts';
import { APP_URL } from '../_shared/app-url.ts';
import { CARD_PAYMENT_PLANS } from '../_shared/cardPayment.ts';
import { getConnectRow, stripe, stripeMode, syncAccount } from '../_shared/stripeConnect.ts';

const RETURN_PATH = '/app/settings?tab=entreprise&stripe=retour#paiement-carte';
const REFRESH_PATH = '/app/settings?tab=entreprise&stripe=relance#paiement-carte';

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return corsPreflight();

    try {
        const auth = await requireUser(req);
        if (auth.response) return auth.response;
        const { user } = auth;

        const admin = createClient(
            Deno.env.get('SUPABASE_URL') ?? '',
            Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
        );

        const body = await req.json().catch(() => ({}));
        const action = body.action === 'onboard' ? 'onboard' : 'status';

        const { data: profile } = await admin
            .from('profiles')
            .select('plan, company_name, full_name, professional_email, website')
            .eq('id', user.id)
            .single();
        const isPro = CARD_PAYMENT_PLANS.includes(String(profile?.plan ?? ''));

        let row = await getConnectRow(admin, user.id);

        if (action === 'status') {
            if (row) {
                // Relire chez Stripe : l'artisan revient souvent du formulaire
                // avant que le webhook account.updated ne soit arrivé.
                try {
                    const account = await stripe.accounts.retrieve(row.account_id);
                    await syncAccount(admin, account);
                    row = { ...row, charges_enabled: Boolean(account.charges_enabled), details_submitted: Boolean(account.details_submitted) };
                } catch (err) {
                    console.warn('stripe-connect status: compte illisible', (err as Error)?.message);
                }
            }
            return json({
                isPro,
                mode: stripeMode,
                connected: Boolean(row),
                chargesEnabled: Boolean(row?.charges_enabled),
                detailsSubmitted: Boolean(row?.details_submitted),
            });
        }

        if (!isPro) {
            return json({ error: 'Le paiement par carte fait partie du plan Pro.' }, 403);
        }

        if (!row) {
            const account = await stripe.accounts.create({
                type: 'standard',
                country: 'FR',
                email: profile?.professional_email || user.email,
                business_profile: {
                    name: profile?.company_name || profile?.full_name || undefined,
                    url: profile?.website || undefined,
                },
                metadata: { supabase_user_id: user.id, stripe_mode: stripeMode },
            });
            const { error } = await admin.from('stripe_connect_accounts').insert({
                user_id: user.id,
                mode: stripeMode,
                account_id: account.id,
                charges_enabled: Boolean(account.charges_enabled),
                details_submitted: Boolean(account.details_submitted),
            });
            if (error) throw error;
            row = { user_id: user.id, account_id: account.id, charges_enabled: false, details_submitted: false };
        }

        const link = await stripe.accountLinks.create({
            account: row.account_id,
            type: 'account_onboarding',
            return_url: `${APP_URL}${RETURN_PATH}`,
            refresh_url: `${APP_URL}${REFRESH_PATH}`,
        });

        return json({ url: link.url });
    } catch (err) {
        console.error('stripe-connect error:', err);
        return json({ error: 'Stripe ne répond pas, réessayez dans un instant.' }, 500);
    }
});
