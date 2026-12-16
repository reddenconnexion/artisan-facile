-- Temps de pose (en heures, pour une unité) des ouvrages de la Bibliothèque de prix.
-- Prix de vente d'un ouvrage = temps de pose × taux horaire + prix d'achat matériel × coefficient.
-- NULL : article sans temps de pose (fourniture seule, ou prix saisi à la main).
ALTER TABLE public.price_library ADD COLUMN IF NOT EXISTS labor_hours numeric;
