-- Reprise de la numérotation des factures à l'arrivée d'un autre logiciel.
--
-- Un artisan qui change d'outil en cours d'année a déjà émis des factures :
-- si l'ancien logiciel s'est arrêté à la 147, la prochaine doit être la 148.
-- Sans cela, la série repartait à FAC-<année>-0001 et pouvait reproduire des
-- numéros déjà portés par ses factures de l'année.
--
-- L'artisan indique une fois le numéro de sa dernière facture de l'année en
-- cours. Ce n'est possible que TANT QU'AUCUNE facture n'a été émise ici cette
-- année : ensuite la série est en route et ne se modifie plus (elle doit rester
-- continue). Les avoirs (AV-) et les années suivantes ne sont pas concernés.

-- État de la série de l'année en cours, pour l'écran de réglages. Le compteur
-- n'a pas de policy RLS : il ne se lit que par cette fonction.
CREATE OR REPLACE FUNCTION public.get_invoice_numbering_state()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_year integer := EXTRACT(YEAR FROM (now() AT TIME ZONE 'Europe/Paris'))::integer;
  v_last integer;
  v_issued boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Connexion requise.' USING ERRCODE = '28000';
  END IF;

  SELECT last_number INTO v_last FROM invoice_counters WHERE user_id = v_uid AND year = v_year;
  v_last := COALESCE(v_last, 0);
  SELECT EXISTS (
    SELECT 1 FROM quotes
    WHERE user_id = v_uid AND invoice_number LIKE format('FAC-%s-%%', v_year)
  ) INTO v_issued;

  RETURN jsonb_build_object(
    'year', v_year,
    'last_number', v_last,
    'next_number', format('FAC-%s-%s', v_year, lpad((v_last + 1)::text, 4, '0')),
    'locked', v_issued
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_invoice_numbering_state() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_invoice_numbering_state() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_invoice_numbering_state() TO authenticated;

-- Fixe le dernier numéro déjà utilisé cette année (0 = repartir de 1).
CREATE OR REPLACE FUNCTION public.set_invoice_numbering_start(p_last_number integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_year integer := EXTRACT(YEAR FROM (now() AT TIME ZONE 'Europe/Paris'))::integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Connexion requise.' USING ERRCODE = '28000';
  END IF;
  -- Le numéro tient sur 4 chiffres (FAC-AAAA-NNNN) : le suivant doit y tenir aussi.
  IF p_last_number IS NULL OR p_last_number < 0 OR p_last_number > 9998 THEN
    RAISE EXCEPTION 'Le dernier numéro de facture doit être compris entre 0 et 9998.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Verrou sur la ligne du compteur AVANT la vérification : une émission
  -- simultanée attend la fin de cette transaction (et prendra le numéro
  -- suivant), ou bien elle est passée avant et la vérification la voit.
  INSERT INTO invoice_counters (user_id, year, last_number)
  VALUES (v_uid, v_year, 0)
  ON CONFLICT (user_id, year)
  DO UPDATE SET last_number = invoice_counters.last_number;

  IF EXISTS (
    SELECT 1 FROM quotes
    WHERE user_id = v_uid AND invoice_number LIKE format('FAC-%s-%%', v_year)
  ) THEN
    RAISE EXCEPTION 'Une facture a déjà été émise cette année : la numérotation ne peut plus être modifiée.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE invoice_counters SET last_number = p_last_number
  WHERE user_id = v_uid AND year = v_year;

  RETURN public.get_invoice_numbering_state();
END;
$$;

REVOKE ALL ON FUNCTION public.set_invoice_numbering_start(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_invoice_numbering_start(integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.set_invoice_numbering_start(integer) TO authenticated;
