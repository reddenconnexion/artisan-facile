-- Heures prévues pour les lignes au forfait d'un chantier : simple repère de
-- rentabilité au pointage, porté par le devis initial et ajouté aux lignes
-- vendues en heures. Jamais sur le devis : ni PDF, ni lien public, ni portail
-- (leurs RPC n'exposent que des colonnes listées). À appliquer AVANT le front.
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS planned_hours numeric
  CHECK (planned_hours IS NULL OR planned_hours > 0);
