-- ──────────────────────────────────────────────────────────────────────────────
-- Relance d'accueil à J+2 (Edge Function `onboarding-nudge`)
--
-- 71 % des inscrits n'utilisaient l'application qu'un seul jour (rapport UX de
-- novembre 2026). Un e-mail unique, 2 à 7 jours après l'inscription, aux
-- comptes sans aucun devis, avec un exemple de leur métier.
--
-- 1. profiles.onboarding_nudge_sent_at : un seul envoi par compte.
-- 2. onboarding_nudge_candidates() : la sélection, côté base, réservée au
--    service_role (la fonction est appelée par pg_cron avec la clé service).
--    Exclut les comptes anonymes (démo), les e-mails de test, les comptes
--    administrateur, les e-mails non confirmés.
-- ──────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS onboarding_nudge_sent_at TIMESTAMPTZ;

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
    AND u.email NOT ILIKE '%@artisan-facile.local'
    AND u.email NOT ILIKE '%+test%'
    AND u.email NOT IN ('rotvener97@gmail.com', 'reddenconnexion@gmail.com')
    AND p.onboarding_nudge_sent_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.quotes q WHERE q.user_id = u.id)
  ORDER BY u.created_at
  LIMIT 200;
$$;

REVOKE ALL ON FUNCTION public.onboarding_nudge_candidates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.onboarding_nudge_candidates() TO service_role;
