-- ──────────────────────────────────────────────────────────────────────────────
-- Comptes de test marqués explicitement
--
-- Le rapport UX du 5 décembre a trouvé un compte Pro avec dix documents,
-- six clients « example.com » et quatre factures numérotées créés à la même
-- seconde : un jeu de données de test, compté comme un artisan actif dans
-- toutes les statistiques, et qui consommait des numéros de facture légaux.
--
-- 1. profiles.is_test : marque posée par l'administrateur (set_test_account).
-- 2. Les lectures administrateur (statistiques, suivi de navigation) et la
--    relance d'accueil excluent ces comptes.
-- 3. Un compte de test ne consomme pas la numérotation légale des factures :
--    il reçoit un numéro « TEST-… » hors séquence.
-- ──────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false;

-- ── Marquage par l'administrateur ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_test_account(p_user_id uuid, p_is_test boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  admin_emails text[] := array['rotvener97@gmail.com', 'reddenconnexion@gmail.com'];
  caller_email text;
BEGIN
  SELECT email INTO caller_email FROM auth.users WHERE id = auth.uid();
  IF caller_email IS NULL OR NOT (caller_email = ANY (admin_emails)) THEN
    RAISE EXCEPTION 'Accès refusé : réservé à l''administrateur.' USING errcode = '42501';
  END IF;
  UPDATE public.profiles SET is_test = COALESCE(p_is_test, false) WHERE id = p_user_id;
END;
$$;
REVOKE ALL ON FUNCTION public.set_test_account(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_test_account(uuid, boolean) TO authenticated;

-- ── Statistiques administrateur : totaux hors comptes de test, marque visible ──
CREATE OR REPLACE FUNCTION public.get_admin_stats()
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

  WITH u AS (
    SELECT
      usr.id,
      usr.email,
      usr.created_at,
      usr.last_sign_in_at,
      GREATEST(
        usr.last_sign_in_at,
        (SELECT max(COALESCE(s.refreshed_at, s.updated_at)) FROM auth.sessions s WHERE s.user_id = usr.id),
        (SELECT max(rt.updated_at) FROM auth.refresh_tokens rt WHERE rt.user_id = usr.id::text),
        (SELECT max(COALESCE(q.updated_at, q.created_at)) FROM public.quotes q WHERE q.user_id = usr.id),
        (SELECT max(COALESCE(c.updated_at, c.created_at)) FROM public.clients c WHERE c.user_id = usr.id),
        (SELECT max(e.created_at) FROM public.product_events e WHERE e.user_id = usr.id)
      ) AS last_activity_at,
      (usr.email IS NULL
        OR usr.email ILIKE '%@artisan-facile.local'
        OR usr.email ILIKE '%+test%'
        OR COALESCE(usr.is_anonymous, false)) AS is_demo,
      COALESCE(p.is_test, false) AS is_test,
      (usr.email = ANY (admin_emails)) AS is_owner,
      (SELECT count(*) FROM public.clients c WHERE c.user_id = usr.id) AS nb_clients,
      (SELECT count(*) FROM public.quotes q WHERE q.user_id = usr.id) AS nb_quotes
    FROM auth.users usr
    LEFT JOIN public.profiles p ON p.id = usr.id
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'totals', jsonb_build_object(
      'all_accounts',   (SELECT count(*) FROM u),
      'test_accounts',  (SELECT count(*) FROM u WHERE is_test),
      'real_artisans',  (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test),
      'other_artisans', (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test AND NOT is_owner),
      'active_7d',      (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test AND last_activity_at > now() - interval '7 days'),
      'active_30d',     (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test AND last_activity_at > now() - interval '30 days'),
      'new_30d',        (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test AND created_at > now() - interval '30 days'),
      'with_activity',  (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test AND (nb_clients > 0 OR nb_quotes > 0)),
      'total_quotes',   (SELECT COALESCE(sum(nb_quotes), 0)  FROM u WHERE NOT is_demo AND NOT is_test),
      'total_clients',  (SELECT COALESCE(sum(nb_clients), 0) FROM u WHERE NOT is_demo AND NOT is_test)
    ),
    'artisans', (
      SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC), '[]'::jsonb)
      FROM (
        SELECT id, email, created_at, last_sign_in_at, last_activity_at, nb_clients, nb_quotes, is_owner, is_test
        FROM u
        WHERE NOT is_demo
      ) r
    )
  ) INTO result;

  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_admin_stats() FROM public;
REVOKE ALL ON FUNCTION public.get_admin_stats() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_admin_stats() TO authenticated;

-- ── Suivi de navigation : les comptes de test n'y figurent plus ──────────────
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
    LEFT JOIN public.profiles p ON p.id = u.id
    WHERE e.created_at > now() - make_interval(days => GREATEST(1, LEAST(p_days, 365)))
      AND u.email IS NOT NULL
      AND u.email NOT ILIKE '%@artisan-facile.local'
      AND u.email NOT ILIKE '%+test%'
      AND NOT COALESCE(u.is_anonymous, false)
      AND NOT COALESCE(p.is_test, false)
      AND NOT (u.email = ANY (admin_emails))
    ORDER BY e.created_at DESC
    LIMIT GREATEST(1, LEAST(p_limit, 20000))
  ) r;

  RETURN result;
END;
$$;

-- ── Relance d'accueil : pas de mail aux comptes de test ──────────────────────
CREATE OR REPLACE FUNCTION public.onboarding_nudge_candidates()
RETURNS TABLE (id uuid, email text, trade text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT u.id, u.email, p.trade
  FROM auth.users u
  JOIN public.profiles p ON p.id = u.id
  WHERE u.created_at BETWEEN now() - interval '7 days' AND now() - interval '2 days'
    AND u.email IS NOT NULL
    AND u.email_confirmed_at IS NOT NULL
    AND NOT COALESCE(u.is_anonymous, false)
    AND NOT COALESCE(p.is_test, false)
    AND u.email NOT ILIKE '%@artisan-facile.local'
    AND u.email NOT ILIKE '%+test%'
    AND u.email NOT IN ('rotvener97@gmail.com', 'reddenconnexion@gmail.com')
    AND p.onboarding_nudge_sent_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.quotes q WHERE q.user_id = u.id)
  ORDER BY u.created_at
  LIMIT 200;
$$;

-- ── Numérotation : un compte de test ne consomme pas la séquence légale ───────
CREATE OR REPLACE FUNCTION public.assign_invoice_number()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_test boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.invoice_number IS NOT NULL THEN
    -- Numéro figé : on ignore toute tentative de modification ou d'effacement.
    NEW.invoice_number := OLD.invoice_number;
    IF NEW.type IS DISTINCT FROM 'invoice' THEN
      RAISE EXCEPTION 'La facture % a été émise : elle ne peut plus redevenir un devis. Émettez un avoir pour l''annuler.', OLD.invoice_number
        USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.type = 'invoice'
     AND NEW.invoice_number IS NULL
     AND COALESCE(NEW.is_external, false) = false
     AND COALESCE(NEW.status, 'draft') NOT IN ('draft', 'cancelled') THEN
    SELECT COALESCE(p.is_test, false) INTO v_is_test FROM public.profiles p WHERE p.id = NEW.user_id;
    IF COALESCE(v_is_test, false) THEN
      -- Hors séquence, reconnaissable, unique par compte.
      NEW.invoice_number := 'TEST-' || to_char(clock_timestamp(), 'YYYYMMDD-HH24MISSMS');
    ELSE
      NEW.invoice_number := get_next_invoice_number(
        NEW.user_id,
        EXTRACT(YEAR FROM COALESCE(NEW.date, CURRENT_DATE))::integer
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
