-- ──────────────────────────────────────────────────────────────────────────────
-- SUPER PDP : un compte de Plateforme Agréée par artisan.
--
-- Jusqu'ici toutes les factures passaient par le seul compte B2BRouter
-- d'Artisan Facile. Avec SUPER PDP, chaque artisan connecte son propre compte
-- (OAuth 2.1, flux « Authorization Code ») : ses factures partent sous son
-- SIREN, et les ventes aux particuliers sont déclarées en e-reporting.
--
-- Les jetons OAuth (access + refresh, qui tourne à chaque usage) sont gardés
-- dans Supabase Vault, sous forme d'un JSON. La table ne garde que l'id du
-- secret, inutilisable sans service_role.
--
-- La synchronisation (statuts des factures émises, factures reçues) se fait
-- par interrogation régulière : SUPER PDP n'envoie pas de webhook. Les
-- curseurs last_event_id / last_invoice_id suivent la séquence strictement
-- croissante des ids SUPER PDP (cf. leur documentation « Synchronisation »).
-- ──────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.superpdp_connections (
    user_id            uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    company_id         bigint NOT NULL,
    company_name       text,
    company_number     text,               -- SIREN (ou numéro fictif en bac à sable)
    env                text NOT NULL DEFAULT 'production', -- 'production' | 'sandbox'
    vat_regime         text,               -- monthly | quarterly | simplified | vat_exemption
    seller_vat_number  text,               -- n° TVA intracom de l'artisan, facultatif
    tokens_secret_id   uuid,               -- secret Vault : {"access_token","refresh_token","expires_at"}
    token_version      integer NOT NULL DEFAULT 0,
    last_event_id      bigint NOT NULL DEFAULT 0,
    last_invoice_id    bigint NOT NULL DEFAULT 0,
    status             text NOT NULL DEFAULT 'active', -- 'active' | 'error' | 'revoked'
    last_error         text,
    connected_at       timestamptz NOT NULL DEFAULT now(),
    last_synced_at     timestamptz,
    updated_at         timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.superpdp_connections IS 'Compte SUPER PDP (Plateforme Agréée) connecté par chaque artisan';

ALTER TABLE public.superpdp_connections ENABLE ROW LEVEL SECURITY;

-- Lecture par l'artisan de sa propre connexion, sans les champs internes :
-- on passe par la fonction ci-dessous plutôt que par une policy SELECT.
CREATE OR REPLACE FUNCTION public.get_my_superpdp_connection()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT jsonb_build_object(
        'company_name', company_name,
        'company_number', company_number,
        'env', env,
        'vat_regime', vat_regime,
        'seller_vat_number', seller_vat_number,
        'status', status,
        'last_error', last_error,
        'connected_at', connected_at,
        'last_synced_at', last_synced_at
    )
    FROM superpdp_connections
    WHERE user_id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.get_my_superpdp_connection() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_superpdp_connection() TO authenticated;

-- ── Suivi côté documents ──
-- payment_reported_at : date d'envoi du statut « Encaissée » (fr:212), qui
-- alimente l'e-reporting des paiements. Envoyé une fois, quand paid_at est
-- renseigné sur une facture déjà transmise à SUPER PDP.
ALTER TABLE public.quotes
    ADD COLUMN IF NOT EXISTS payment_reported_at timestamptz,
    ADD COLUMN IF NOT EXISTS transmission_rule   text; -- B2B | B2C | B2BInt (règle calculée par la plateforme)

COMMENT ON COLUMN public.quotes.payment_reported_at IS 'Statut Encaissée (fr:212) envoyé à SUPER PDP';
COMMENT ON COLUMN public.quotes.transmission_rule IS 'Règle de traitement calculée par la PA : B2B (facture transmise) ou B2C (e-reporting)';

-- Factures reçues via SUPER PDP : identifiant propre, à côté de b2brouter_id.
ALTER TABLE public.received_invoices
    ADD COLUMN IF NOT EXISTS superpdp_id bigint UNIQUE;

COMMENT ON COLUMN public.received_invoices.superpdp_id IS 'Identifiant de la facture chez SUPER PDP';

-- Le bucket des factures reçues accepte aussi le XML d'origine (UBL / CII),
-- quand le fournisseur n'a pas envoyé de PDF.
UPDATE storage.buckets
   SET allowed_mime_types = ARRAY['application/pdf', 'application/xml', 'text/xml']
 WHERE id = 'received-invoices';

-- ── Appel planifié de superpdp-sync (toutes les 15 minutes) ──
-- Même mécanisme que le pilote automatique : secret généré dans le Vault,
-- vérifié par la fonction via cette RPC.
CREATE OR REPLACE FUNCTION public.superpdp_cron_secret_matches(p_secret text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(length(p_secret) >= 32, false) AND EXISTS (
    SELECT 1 FROM vault.decrypted_secrets
    WHERE name = 'superpdp_cron_secret' AND decrypted_secret = p_secret
  );
$$;

REVOKE ALL ON FUNCTION public.superpdp_cron_secret_matches(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.superpdp_cron_secret_matches(text) TO service_role;

-- Planification (à exécuter une fois, cf. DEPLOYMENT.md § SUPER PDP) :
--
--   select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'superpdp_cron_secret');
--   select cron.schedule('superpdp-sync', '*/15 * * * *', $$
--     select net.http_post(
--       url := 'https://<project-ref>.supabase.co/functions/v1/superpdp-sync',
--       headers := jsonb_build_object(
--         'Content-Type', 'application/json',
--         'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'superpdp_cron_secret')
--       ),
--       body := '{}'::jsonb
--     );
--   $$);
