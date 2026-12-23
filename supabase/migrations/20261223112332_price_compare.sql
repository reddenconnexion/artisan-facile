-- ──────────────────────────────────────────────────────────────────────────────
-- Comparateur de prix web (fonction Pro « Chercher moins cher »), phase 1.
--
-- 1. price_compare_cache : un relevé par référence fabricant, partagé entre
--    tous les artisans pendant 48 h. Le coût dépend du nombre de références
--    différentes, pas du nombre d'abonnés. Lu et écrit par la fonction
--    price-compare seulement (clé de service) : aucune politique RLS.
-- 2. price_compare_usage + claim_price_compare : plafond mensuel par compte,
--    sur le modèle de premium_ai_usage (l'utilisateur ne peut que lire son
--    compteur ; il n'avance que par la fonction, qui ne sait qu'incrémenter).
-- 3. price_library.web_check : dernier relevé affiché à côté de l'article.
--    Le prix d'achat ne change jamais tout seul : l'artisan valide.
-- ──────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.price_compare_cache (
  ref_key TEXT PRIMARY KEY,            -- référence normalisée (sans espace, point ni tiret)
  result JSONB NOT NULL,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.price_compare_cache ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.price_compare_usage (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  month TEXT NOT NULL, -- 'YYYY-MM'
  calls INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, month)
);

ALTER TABLE public.price_compare_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read their price compare usage" ON public.price_compare_usage;
CREATE POLICY "Users read their price compare usage"
  ON public.price_compare_usage FOR SELECT
  USING (auth.uid() = user_id);

-- Réserve une recherche pour l'utilisateur connecté si son plafond du mois
-- n'est pas atteint. Atomique. Renvoie false au plafond.
CREATE OR REPLACE FUNCTION public.claim_price_compare(p_month text, p_limit integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_claimed boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_month !~ '^\d{4}-\d{2}$' THEN
    RETURN false;
  END IF;

  INSERT INTO price_compare_usage (user_id, month, calls, updated_at)
  VALUES (v_uid, p_month, 1, NOW())
  ON CONFLICT (user_id, month)
  DO UPDATE SET
    calls = price_compare_usage.calls + 1,
    updated_at = NOW()
  WHERE price_compare_usage.calls < p_limit
  RETURNING true INTO v_claimed;

  RETURN COALESCE(v_claimed, false);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_price_compare(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_price_compare(text, integer) TO authenticated;

-- Dernier relevé web de l'article : { best_price, best_seller, best_url,
-- sources, min_price, max_price, status, checked_at }.
ALTER TABLE public.price_library ADD COLUMN IF NOT EXISTS web_check JSONB;

-- updated_at sert de date du prix (la skill veille-tarifs s'en sert pour
-- savoir qu'un prix a moins de 30 jours) : un simple relevé web, qui ne
-- touche pas au prix, ne doit pas le faire avancer.
CREATE OR REPLACE FUNCTION public.price_library_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (to_jsonb(NEW) - 'web_check' - 'updated_at') = (to_jsonb(OLD) - 'web_check' - 'updated_at') THEN
    NEW.updated_at := OLD.updated_at;
  ELSE
    NEW.updated_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS update_price_library_updated_at ON public.price_library;
CREATE TRIGGER update_price_library_updated_at
  BEFORE UPDATE ON public.price_library
  FOR EACH ROW
  EXECUTE FUNCTION public.price_library_touch_updated_at();
