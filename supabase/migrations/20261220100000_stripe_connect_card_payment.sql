-- ──────────────────────────────────────────────────────────────────────────────
-- Paiement par carte des factures (Stripe Connect, plan Pro)
--
-- Chaque artisan relie SON compte Stripe (compte « Standard » : Stripe lui
-- facture directement ses frais, la plateforme ne paie rien). Le client règle
-- la facture depuis le lien public ; l'argent va sur le compte de l'artisan.
--
-- Table à part plutôt que des colonnes de `profiles` : la policy de mise à
-- jour de `profiles` laisse l'artisan écrire sa ligne, il ne doit pas pouvoir
-- se déclarer lui-même « prêt à encaisser ». Ici, lecture seule pour
-- l'artisan ; seules les Edge Functions (service_role) écrivent.
--
-- `mode` sépare le compte de test du compte réel, comme les champs
-- stripe_test_* de l'abonnement.
-- ──────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.stripe_connect_accounts (
    user_id            UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    mode               TEXT NOT NULL CHECK (mode IN ('live', 'test')),
    account_id         TEXT NOT NULL,
    charges_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
    details_submitted  BOOLEAN NOT NULL DEFAULT FALSE,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, mode),
    UNIQUE (account_id)
);

ALTER TABLE public.stripe_connect_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Artisan lit son compte Stripe" ON public.stripe_connect_accounts;
CREATE POLICY "Artisan lit son compte Stripe"
    ON public.stripe_connect_accounts
    FOR SELECT
    TO authenticated
    USING (user_id = auth.uid());

-- Pas de policy INSERT / UPDATE / DELETE : écriture réservée au service_role.

-- Identifiant de la session de paiement Stripe qui a réglé la facture :
-- rend le webhook idempotent et permet de retrouver le paiement chez Stripe.
ALTER TABLE public.quotes
    ADD COLUMN IF NOT EXISTS stripe_payment_ref TEXT;
