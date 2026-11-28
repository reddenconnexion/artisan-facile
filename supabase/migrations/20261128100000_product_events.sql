-- ──────────────────────────────────────────────────────────────────────────────
-- Suivi de navigation et d'usage produit
--
-- L'application n'enregistrait aucune trace de navigation : impossible de
-- savoir où les artisans bloquent (rapport UX de novembre 2026). Cette table
-- reçoit des événements courts envoyés par lots depuis le client
-- (src/utils/analytics.js) : pages vues, PDF téléchargé, devis partagé,
-- brouillon repris, mémo vocal en erreur…
--
-- Vie privée : aucune donnée nominative. Le chemin est normalisé (les
-- identifiants deviennent « :id »), les propriétés sont des valeurs simples
-- et courtes, l'appareil n'est que « mobile » / « desktop » (+ « -pwa »).
--
-- Sécurité : RLS. Un artisan ne peut qu'insérer ses propres lignes et lire
-- les siennes. L'administrateur lit l'ensemble via get_admin_product_events()
-- (SECURITY DEFINER + liste d'e-mails autorisés, comme get_admin_stats).
-- ──────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.product_events (
    id          BIGSERIAL PRIMARY KEY,
    user_id     UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    session_id  TEXT,
    event       TEXT        NOT NULL CHECK (char_length(event) BETWEEN 1 AND 60),
    path        TEXT        CHECK (path IS NULL OR char_length(path) <= 200),
    props       JSONB       NOT NULL DEFAULT '{}'::jsonb CHECK (pg_column_size(props) <= 2048),
    device      TEXT        CHECK (device IS NULL OR char_length(device) <= 20),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS product_events_user_created_idx ON public.product_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS product_events_event_created_idx ON public.product_events(event, created_at DESC);
CREATE INDEX IF NOT EXISTS product_events_created_idx ON public.product_events(created_at DESC);

ALTER TABLE public.product_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "insert_own_product_events" ON public.product_events;
CREATE POLICY "insert_own_product_events" ON public.product_events
    FOR INSERT TO authenticated
    WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "select_own_product_events" ON public.product_events;
CREATE POLICY "select_own_product_events" ON public.product_events
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

-- Pas de UPDATE ni DELETE côté client : un événement est immuable.

GRANT INSERT, SELECT ON public.product_events TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.product_events_id_seq TO authenticated;

-- ── Lecture administrateur ───────────────────────────────────────────────────
-- Retourne les événements des N derniers jours, hors comptes de démo, test et
-- administrateur, avec l'utilisateur pseudonymisé (8 premiers caractères de
-- son identifiant) : suffisant pour reconstituer des parcours sans exposer
-- d'e-mail.
CREATE OR REPLACE FUNCTION public.get_admin_product_events(p_days integer DEFAULT 30, p_limit integer DEFAULT 5000)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  admin_emails text[] := array['rotvener97@gmail.com', 'reddenconnexion@gmail.com'];
  caller_email text;
  result jsonb;
BEGIN
  SELECT email INTO caller_email FROM auth.users WHERE id = auth.uid();
  IF caller_email IS NULL OR NOT (caller_email = ANY (admin_emails)) THEN
    RAISE EXCEPTION 'Accès refusé : réservé à l''administrateur.' USING errcode = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at), '[]'::jsonb) INTO result
  FROM (
    SELECT left(e.user_id::text, 8) AS usr, e.session_id, e.event, e.path, e.props, e.device, e.created_at
    FROM public.product_events e
    JOIN auth.users u ON u.id = e.user_id
    WHERE e.created_at > now() - make_interval(days => GREATEST(1, LEAST(p_days, 365)))
      AND u.email IS NOT NULL
      AND u.email NOT ILIKE '%@artisan-facile.local'
      AND u.email NOT ILIKE '%+test%'
      AND NOT COALESCE(u.is_anonymous, false)
      AND NOT (u.email = ANY (admin_emails))
    ORDER BY e.created_at DESC
    LIMIT GREATEST(1, LEAST(p_limit, 20000))
  ) r;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_product_events(integer, integer) FROM public;
REVOKE ALL ON FUNCTION public.get_admin_product_events(integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_admin_product_events(integer, integer) TO authenticated;
