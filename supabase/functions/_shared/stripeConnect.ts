// Accès partagé au compte Stripe Connect de l'artisan (table
// stripe_connect_accounts, écrite uniquement par le service_role).
import Stripe from 'https://esm.sh/stripe@13?target=deno';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { stripeModeFromKey, type StripeMode } from './cardPayment.ts';

export const stripeSecretKey = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
export const stripeMode: StripeMode = stripeModeFromKey(stripeSecretKey);

export const stripe = new Stripe(stripeSecretKey, {
    apiVersion: '2023-10-16',
    httpClient: Stripe.createFetchHttpClient(),
});

export interface ConnectRow {
    user_id: string;
    account_id: string;
    charges_enabled: boolean;
    details_submitted: boolean;
}

export async function getConnectRow(admin: SupabaseClient, userId: string): Promise<ConnectRow | null> {
    const { data } = await admin
        .from('stripe_connect_accounts')
        .select('user_id, account_id, charges_enabled, details_submitted')
        .eq('user_id', userId)
        .eq('mode', stripeMode)
        .maybeSingle();
    return (data as ConnectRow | null) ?? null;
}

/** Recopie l'état du compte Stripe (prêt à encaisser ?) dans la base. */
export async function syncAccount(admin: SupabaseClient, account: Stripe.Account): Promise<void> {
    await admin
        .from('stripe_connect_accounts')
        .update({
            charges_enabled: Boolean(account.charges_enabled),
            details_submitted: Boolean(account.details_submitted),
            updated_at: new Date().toISOString(),
        })
        .eq('account_id', account.id);
}
