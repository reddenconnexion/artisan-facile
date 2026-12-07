-- Rétablit la numérotation légale des avoirs.
--
-- 20261205100000_test_accounts a réécrit assign_invoice_number() à partir de
-- la version d'origine (20260822130000), antérieure aux avoirs : la branche
-- credit_note de 20260822150000_add_credit_notes a disparu. Depuis, un avoir
-- émis ne reçoit plus de numéro AV-AAAA-NNNN, et le gel du type d'un document
-- émis ne valait plus que pour les factures.
--
-- Cette version réunit les trois : factures, avoirs, comptes de test hors
-- séquence légale.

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
    IF NEW.type IS DISTINCT FROM OLD.type THEN
      RAISE EXCEPTION 'Le document % a été émis : son type ne peut plus changer. Émettez un avoir pour l''annuler.', OLD.invoice_number
        USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.type IN ('invoice', 'credit_note')
     AND NEW.invoice_number IS NULL
     AND COALESCE(NEW.is_external, false) = false
     AND COALESCE(NEW.status, 'draft') NOT IN ('draft', 'cancelled') THEN
    SELECT COALESCE(p.is_test, false) INTO v_is_test FROM public.profiles p WHERE p.id = NEW.user_id;
    IF COALESCE(v_is_test, false) THEN
      -- Hors séquence, reconnaissable, unique par compte.
      NEW.invoice_number := CASE WHEN NEW.type = 'credit_note' THEN 'TEST-AV-' ELSE 'TEST-' END
        || to_char(clock_timestamp(), 'YYYYMMDD-HH24MISSMS');
    ELSIF NEW.type = 'invoice' THEN
      NEW.invoice_number := get_next_invoice_number(
        NEW.user_id,
        EXTRACT(YEAR FROM COALESCE(NEW.date, CURRENT_DATE))::integer
      );
    ELSE
      NEW.invoice_number := get_next_credit_note_number(
        NEW.user_id,
        EXTRACT(YEAR FROM COALESCE(NEW.date, CURRENT_DATE))::integer
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Avoirs émis pendant la régression (sans numéro) : numérotés un par un,
-- dans l'ordre d'émission. Le trigger leur attribue le numéro suivant.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT id FROM public.quotes
    WHERE type = 'credit_note'
      AND invoice_number IS NULL
      AND COALESCE(is_external, false) = false
      AND COALESCE(status, 'draft') NOT IN ('draft', 'cancelled')
    ORDER BY created_at, id
  LOOP
    UPDATE public.quotes SET updated_at = updated_at WHERE id = r.id;
  END LOOP;
END;
$$;
