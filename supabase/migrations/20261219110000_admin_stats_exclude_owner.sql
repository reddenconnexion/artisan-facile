-- ──────────────────────────────────────────────────────────────────────────────
-- Statistiques administrateur : le compte de l'administrateur n'est plus compté
--
-- Les comptes de l'administrateur figuraient dans tous les totaux (inscrits,
-- actifs, devis, clients) et dans le tableau : ils gonflaient les chiffres
-- d'usage de la plateforme avec l'activité de son propre métier.
-- Ils sortent des totaux et du détail ; « Comptes au total » reste brut.
-- Le marquage is_test n'est pas utilisé pour cela : il ferait sortir leurs
-- factures de la numérotation légale.
-- ──────────────────────────────────────────────────────────────────────────────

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
      'real_artisans',  (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test AND NOT is_owner),
      'other_artisans', (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test AND NOT is_owner),
      'active_7d',      (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test AND NOT is_owner AND last_activity_at > now() - interval '7 days'),
      'active_30d',     (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test AND NOT is_owner AND last_activity_at > now() - interval '30 days'),
      'new_30d',        (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test AND NOT is_owner AND created_at > now() - interval '30 days'),
      'with_activity',  (SELECT count(*) FROM u WHERE NOT is_demo AND NOT is_test AND NOT is_owner AND (nb_clients > 0 OR nb_quotes > 0)),
      'total_quotes',   (SELECT COALESCE(sum(nb_quotes), 0)  FROM u WHERE NOT is_demo AND NOT is_test AND NOT is_owner),
      'total_clients',  (SELECT COALESCE(sum(nb_clients), 0) FROM u WHERE NOT is_demo AND NOT is_test AND NOT is_owner)
    ),
    'artisans', (
      SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC), '[]'::jsonb)
      FROM (
        SELECT id, email, created_at, last_sign_in_at, last_activity_at, nb_clients, nb_quotes, is_owner, is_test
        FROM u
        WHERE NOT is_demo AND NOT is_owner
      ) r
    )
  ) INTO result;

  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_admin_stats() FROM public;
REVOKE ALL ON FUNCTION public.get_admin_stats() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_admin_stats() TO authenticated;
