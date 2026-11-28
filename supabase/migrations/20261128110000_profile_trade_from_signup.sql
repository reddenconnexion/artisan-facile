-- ──────────────────────────────────────────────────────────────────────────────
-- Le métier choisi à l'inscription arrive dans le profil
--
-- Le formulaire d'inscription enregistre le métier dans les métadonnées du
-- compte (raw_user_meta_data.job_type) pour importer la bonne bibliothèque de
-- prix, mais profiles.trade restait à « general » pour 23 artisans sur 31
-- (rapport UX de novembre 2026). Or ce champ nourrit la génération IA des
-- devis et les textes personnalisés.
--
-- 1. handle_new_user() recopie désormais le métier à la création du profil.
-- 2. Rattrapage des profils existants restés à « general » alors que le
--    compte déclare un métier connu.
-- ──────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job text := NULLIF(trim(NEW.raw_user_meta_data->>'job_type'), '');
  v_trade text := 'general';
BEGIN
  -- Seules les clés connues de l'application (src/constants/trades.js).
  IF v_job IN ('multiservice', 'autre', 'plombier', 'chauffagiste', 'electricien', 'peintre',
               'carreleur', 'macon', 'plaquiste', 'menuisier', 'charpentier', 'paysagiste') THEN
    v_trade := v_job;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, trade)
  VALUES (NEW.id, NEW.email, NEW.raw_user_meta_data->>'full_name', v_trade)
  ON CONFLICT (id) DO UPDATE
    SET trade = CASE WHEN public.profiles.trade IS NULL OR public.profiles.trade = 'general'
                     THEN EXCLUDED.trade ELSE public.profiles.trade END;
  RETURN NEW;
END;
$$;

-- Rattrapage : profils laissés au métier par défaut alors que l'inscription
-- en déclarait un autre.
UPDATE public.profiles p
SET trade = u.raw_user_meta_data->>'job_type'
FROM auth.users u
WHERE u.id = p.id
  AND COALESCE(p.trade, 'general') = 'general'
  AND u.raw_user_meta_data->>'job_type' IN ('multiservice', 'autre', 'plombier', 'chauffagiste', 'electricien', 'peintre',
                                            'carreleur', 'macon', 'plaquiste', 'menuisier', 'charpentier', 'paysagiste');
