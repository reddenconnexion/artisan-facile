-- ──────────────────────────────────────────────────────────────────────────────
-- Courbes de la page « Statistiques plateforme »
--
-- get_admin_stats() ne donne qu'une photo du moment. Cette fonction renvoie
-- l'évolution, par jour, semaine ou mois selon la période demandée :
--   '30d' : 30 jours, un point par jour
--   '3m'  : 13 semaines, un point par semaine (du lundi)
--   '12m' : 12 mois, un point par mois
-- Le dernier point est la période en cours, donc incomplète.
--
-- Mêmes exclusions que get_admin_stats : comptes de démo, de test et de
-- l'administrateur. Les périodes sont découpées à l'heure de Paris.
--
-- « openers » (artisans ayant ouvert l'appli) vient de product_events, qui
-- n'existe que depuis fin novembre 2026 : NULL avant le premier événement,
-- et non 0, pour ne pas dessiner une absence d'usage qui n'a pas été mesurée.
-- ──────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.get_admin_stats_series(p_period text DEFAULT '3m')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  admin_emails text[] := array['rotvener97@gmail.com', 'reddenconnexion@gmail.com'];
  caller_email text;
  unit text;
  nb integer;
  step interval;
  last_start timestamp;
  tracking_start timestamptz;
  result jsonb;
BEGIN
  SELECT email INTO caller_email FROM auth.users WHERE id = auth.uid();
  IF caller_email IS NULL OR NOT (caller_email = ANY (admin_emails)) THEN
    RAISE EXCEPTION 'Accès refusé : réservé à l''administrateur.' USING errcode = '42501';
  END IF;

  CASE p_period
    WHEN '30d' THEN unit := 'day';   nb := 30;
    WHEN '3m'  THEN unit := 'week';  nb := 13;
    WHEN '12m' THEN unit := 'month'; nb := 12;
    ELSE RAISE EXCEPTION 'Période inconnue : %', p_period USING errcode = '22023';
  END CASE;
  step := ('1 ' || unit)::interval;
  last_start := date_trunc(unit, now() AT TIME ZONE 'Europe/Paris');
  SELECT min(created_at) INTO tracking_start FROM public.product_events;

  WITH u AS (
    SELECT usr.id, usr.created_at
    FROM auth.users usr
    LEFT JOIN public.profiles p ON p.id = usr.id
    WHERE usr.email IS NOT NULL
      AND usr.email NOT ILIKE '%@artisan-facile.local'
      AND usr.email NOT ILIKE '%+test%'
      AND NOT COALESCE(usr.is_anonymous, false)
      AND NOT COALESCE(p.is_test, false)
      AND NOT (usr.email = ANY (admin_emails))
  ),
  b AS (
    SELECT s AS start_local,
           s AT TIME ZONE 'Europe/Paris' AS t0,
           (s + step) AT TIME ZONE 'Europe/Paris' AS t1
    FROM generate_series(last_start - (nb - 1) * step, last_start, step) AS s
  ),
  points AS (
    SELECT
      b.start_local::date AS start,
      (SELECT count(*) FROM u WHERE u.created_at < b.t1) AS total,
      (SELECT count(*) FROM u WHERE u.created_at >= b.t0 AND u.created_at < b.t1) AS signups,
      CASE WHEN tracking_start < b.t1 THEN
        (SELECT count(DISTINCT e.user_id) FROM public.product_events e JOIN u ON u.id = e.user_id
          WHERE e.created_at >= b.t0 AND e.created_at < b.t1)
      END AS openers,
      (SELECT count(DISTINCT x.user_id) FROM (
          SELECT q.user_id FROM public.quotes q WHERE q.created_at >= b.t0 AND q.created_at < b.t1
          UNION ALL
          SELECT c.user_id FROM public.clients c WHERE c.created_at >= b.t0 AND c.created_at < b.t1
        ) x JOIN u ON u.id = x.user_id) AS creators,
      (SELECT count(*) FROM public.quotes q JOIN u ON u.id = q.user_id
        WHERE q.created_at >= b.t0 AND q.created_at < b.t1
          AND COALESCE(q.type, 'quote') NOT IN ('invoice', 'credit_note')) AS quotes,
      (SELECT count(*) FROM public.quotes q JOIN u ON u.id = q.user_id
        WHERE q.created_at >= b.t0 AND q.created_at < b.t1 AND q.type = 'invoice') AS invoices,
      (SELECT count(*) FROM public.clients c JOIN u ON u.id = c.user_id
        WHERE c.created_at >= b.t0 AND c.created_at < b.t1) AS clients
    FROM b
  )
  SELECT jsonb_build_object(
    'period', p_period,
    'unit', unit,
    'tracking_start', tracking_start,
    'points', (SELECT jsonb_agg(to_jsonb(points) ORDER BY points.start) FROM points)
  ) INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_stats_series(text) FROM public;
REVOKE ALL ON FUNCTION public.get_admin_stats_series(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_admin_stats_series(text) TO authenticated;
