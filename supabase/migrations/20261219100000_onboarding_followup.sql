-- ──────────────────────────────────────────────────────────────────────────────
-- Relance d'accueil revue, et question à J+7
--
-- Rapport UX du 19 décembre : 13 relances d'accueil envoyées, aucun devis
-- derrière ; les sollicitations dans l'application sont toutes fermées
-- (0 réponse sur 11). On change la cible et le contenu de la relance, et on
-- déplace la collecte des retours hors de l'application : un e-mail à J+7
-- avec une seule question ouverte, réponse par simple réponse au mail.
--
-- 1. onboarding_nudge_candidates : ne relance que ceux qui ont réellement
--    ouvert l'application (au moins une page vue), toujours sans document.
-- 2. profiles.onboarding_followup_sent_at + onboarding_followup_candidates :
--    inscrits depuis 7 à 14 jours, relancés une fois, toujours sans document.
-- ──────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS onboarding_followup_sent_at TIMESTAMPTZ;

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
    -- A ouvert l'application au moins une fois : sinon la cible n'existe pas.
    AND EXISTS (SELECT 1 FROM public.product_events e WHERE e.user_id = u.id AND e.event = 'page_vue')
  ORDER BY u.created_at
  LIMIT 200;
$$;

CREATE OR REPLACE FUNCTION public.onboarding_followup_candidates()
RETURNS TABLE (id uuid, email text, trade text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT u.id, u.email, p.trade
  FROM auth.users u
  JOIN public.profiles p ON p.id = u.id
  WHERE u.created_at BETWEEN now() - interval '14 days' AND now() - interval '7 days'
    AND u.email IS NOT NULL
    AND u.email_confirmed_at IS NOT NULL
    AND NOT COALESCE(u.is_anonymous, false)
    AND NOT COALESCE(p.is_test, false)
    AND u.email NOT ILIKE '%@artisan-facile.local'
    AND u.email NOT ILIKE '%+test%'
    AND u.email NOT IN ('rotvener97@gmail.com', 'reddenconnexion@gmail.com')
    AND p.onboarding_nudge_sent_at IS NOT NULL
    AND p.onboarding_followup_sent_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.quotes q WHERE q.user_id = u.id)
  ORDER BY u.created_at
  LIMIT 200;
$$;

REVOKE ALL ON FUNCTION public.onboarding_followup_candidates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.onboarding_followup_candidates() TO service_role;
