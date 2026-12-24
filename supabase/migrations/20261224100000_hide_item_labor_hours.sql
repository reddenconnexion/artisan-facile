-- Heures prévues des lignes au forfait (quotes.items[].labor_hours) : donnée
-- privée de l'artisan, retirée comme le prix d'achat avant toute exposition au
-- client (lien public et portail). À appliquer AVANT de déployer le front.
CREATE OR REPLACE FUNCTION public.strip_internal_item_fields(p_items jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_items IS NULL THEN '[]'::jsonb
    WHEN jsonb_typeof(p_items) <> 'array' THEN p_items
    ELSE COALESCE(
      (
        SELECT jsonb_agg(
                 CASE WHEN jsonb_typeof(elem) = 'object'
                      THEN elem - 'buying_price' - 'components' - 'internal_note' - 'labor_hours'
                      ELSE elem
                 END
                 ORDER BY ord
               )
          FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord)
      ),
      '[]'::jsonb
    )
  END;
$$;
