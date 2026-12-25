-- TVA complète, autoliquidation, n° de TVA et taille du logo.
--
--   • taux par ligne : porté par chaque ligne de `quotes.items` (`tva_rate`,
--     20 % en son absence), aucune colonne nécessaire ;
--   • quotes.reverse_charge   : autoliquidation (sous-traitance BTP, art. 283-2
--     nonies du CGI). include_tva reste vrai : l'artisan est assujetti, à la
--     différence de la franchise (include_tva = false) ;
--   • quotes.default_tva_rate : taux proposé aux nouvelles lignes du document ;
--   • profiles.vat_number / logo_size : imprimés sur les devis et factures.
--
-- À APPLIQUER AVANT le déploiement du front, qui écrit ces colonnes.
--
-- Les fonctions sont reprises à l'identique de leurs dernières versions
-- (vérifiées en production), hors ajouts liés à la TVA et au logo.

ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS reverse_charge boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS default_tva_rate numeric NOT NULL DEFAULT 20;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS vat_number text,
  ADD COLUMN IF NOT EXISTS logo_size text NOT NULL DEFAULT 'compact';

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_logo_size_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_logo_size_check
  CHECK (logo_size IN ('compact', 'medium', 'large'));

COMMENT ON COLUMN public.quotes.reverse_charge IS
  'Autoliquidation de la TVA (sous-traitance BTP, art. 283-2 nonies du CGI) : TVA à 0, due par le preneur.';
COMMENT ON COLUMN public.quotes.default_tva_rate IS
  'Taux de TVA proposé aux nouvelles lignes. Le taux qui compte est celui de chaque ligne (items[].tva_rate).';
COMMENT ON COLUMN public.profiles.vat_number IS
  'N° de TVA intracommunautaire de l''artisan, imprimé sur ses documents.';
COMMENT ON COLUMN public.profiles.logo_size IS
  'Taille du logo sur les devis et factures : compact, medium ou large.';

-- Fusion « poste global » : ventilation HT par taux.
CREATE OR REPLACE FUNCTION public.build_poste_global_items(p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_out       jsonb;
  v_sum_in    numeric;
  v_sum_out   numeric;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN COALESCE(p_items, '[]'::jsonb);
  END IF;

  WITH raw AS (
    SELECT
      elem,
      ord,
      elem->>'type' AS jtype,
      SUM(CASE WHEN elem->>'type' = 'section' THEN 1 ELSE 0 END)
        OVER (ORDER BY ord ROWS UNBOUNDED PRECEDING) AS sect_idx
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord)
  ),
  titles AS (
    SELECT sect_idx, elem->>'description' AS title
    FROM raw
    WHERE jtype = 'section'
  ),
  classified AS (
    SELECT
      r.elem,
      r.ord,
      r.sect_idx,
      CASE WHEN COALESCE(r.jtype, 'service') = 'material' THEN 'material' ELSE 'service' END AS grp,
      COALESCE(NULLIF(r.elem->>'quantity', '')::numeric, 0)
        * COALESCE(NULLIF(r.elem->>'price', '')::numeric, 0) AS amount,
      COALESCE(NULLIF(r.elem->>'tva_rate', '')::numeric, 20) AS tva_rate,
      COALESCE((r.elem->>'is_optional')::boolean, false) AS is_opt,
      -- « À l'unité » : flag explicite s'il est présent (surcharge artisan) ;
      -- sinon défaut = unité countable ET section NON technique (les composants
      -- d'un tableau/coffret… fusionnent dans le poste).
      CASE
        WHEN r.elem ? 'display_per_unit'
          THEN COALESCE((r.elem->>'display_per_unit')::boolean, false)
        ELSE
          lower(trim(COALESCE(r.elem->>'unit', ''))) IN
            ('u', 'unité', 'unite', 'pièce', 'piece', 'pce', 'pc', 'point', 'pt', 'points')
          AND COALESCE(ti.title, '') !~*
            '(tableau|coffret|armoire|gtl|goulotte technique|distribution|modulaire|appareillage)'
      END AS per_unit_raw
    FROM raw r
    LEFT JOIN titles ti ON ti.sect_idx = r.sect_idx
    WHERE COALESCE(r.jtype, 'service') <> 'section'
  ),
  lines AS (
    SELECT
      c.*,
      (c.grp = 'material' AND c.per_unit_raw) AS per_unit,
      (NOT c.is_opt AND NOT (c.grp = 'material' AND c.per_unit_raw)) AS mergeable
    FROM classified c
  ),
  -- Un poste fusionne des lignes de taux différents : le portail et le PDF du
  -- client ont besoin de la ventilation HT par taux. Rien n'est ajouté quand
  -- tout est à 20 %, le rendu des devis existants ne change pas.
  poste_vat AS (
    SELECT sect_idx, grp, jsonb_build_object('vat_bases', jsonb_object_agg(rate_key, base)) AS extra
    FROM (
      SELECT sect_idx, grp, tva_rate, trim_scale(tva_rate)::text AS rate_key, sum(amount) AS base
      FROM lines
      WHERE mergeable AND amount <> 0
      GROUP BY sect_idx, grp, tva_rate
    ) r
    GROUP BY sect_idx, grp
    HAVING bool_or(tva_rate <> 20)
  ),
  labor_postes AS (
    SELECT
      sect_idx, 0 AS slot, 0 AS ord2,
      jsonb_build_object(
        'type', 'service',
        'is_poste', true,
        'description', COALESCE(
          NULLIF(string_agg(NULLIF(trim(elem->>'description'), ''), ' ; ' ORDER BY ord), ''),
          (SELECT title FROM titles t WHERE t.sect_idx = l.sect_idx),
          'Main d''œuvre'
        ),
        'line_total', round(sum(amount), 2)
      ) || COALESCE((SELECT v.extra FROM poste_vat v WHERE v.sect_idx = l.sect_idx AND v.grp = 'service'), '{}'::jsonb) AS obj,
      sum(amount) AS amt_exact
    FROM lines l
    WHERE grp = 'service' AND mergeable
    GROUP BY sect_idx
  ),
  material_postes AS (
    SELECT
      sect_idx, 1 AS slot, 0 AS ord2,
      jsonb_build_object(
        'type', 'material',
        'is_poste', true,
        'description', COALESCE(
          (SELECT title FROM titles t WHERE t.sect_idx = l.sect_idx),
          CASE WHEN count(*) = 1 THEN NULLIF(trim(min(elem->>'description')), '') END,
          'Fournitures et matériel'
        ),
        'line_total', round(sum(amount), 2)
      ) || COALESCE((SELECT v.extra FROM poste_vat v WHERE v.sect_idx = l.sect_idx AND v.grp = 'material'), '{}'::jsonb) AS obj,
      sum(amount) AS amt_exact
    FROM lines l
    WHERE grp = 'material' AND mergeable
    GROUP BY sect_idx
  ),
  per_unit_lines AS (
    SELECT
      sect_idx, 2 AS slot, ord AS ord2,
      jsonb_build_object(
        'type', 'material',
        'per_unit', true,
        'description', trim(elem->>'description'),
        'quantity', COALESCE(NULLIF(elem->>'quantity', '')::numeric, 0),
        'unit', COALESCE(NULLIF(elem->>'unit', ''), 'u'),
        'line_total', round(amount, 2)
      ) || CASE WHEN tva_rate <> 20 THEN jsonb_build_object('tva_rate', trim_scale(tva_rate)) ELSE '{}'::jsonb END AS obj,
      amount AS amt_exact
    FROM lines
    WHERE grp = 'material' AND per_unit AND NOT is_opt
  ),
  option_lines AS (
    SELECT
      sect_idx, 3 AS slot, ord AS ord2,
      jsonb_strip_nulls(jsonb_build_object(
        'type', grp,
        'is_optional', true,
        'id', elem->'id',
        'option_group', NULLIF(elem->>'option_group', ''),
        'option_group_required', (elem->>'option_group_required')::boolean,
        'description', trim(elem->>'description'),
        'per_unit', CASE WHEN grp = 'material' AND per_unit THEN true ELSE NULL END,
        'quantity', CASE WHEN grp = 'material' AND per_unit
                         THEN COALESCE(NULLIF(elem->>'quantity', '')::numeric, 0) ELSE NULL END,
        'unit', CASE WHEN grp = 'material' AND per_unit
                     THEN COALESCE(NULLIF(elem->>'unit', ''), 'u') ELSE NULL END,
        'line_total', round(amount, 2)
      )) || CASE WHEN tva_rate <> 20 THEN jsonb_build_object('tva_rate', trim_scale(tva_rate)) ELSE '{}'::jsonb END AS obj,
      amount AS amt_exact
    FROM lines
    WHERE is_opt
  ),
  emitted AS (
    SELECT * FROM labor_postes
    UNION ALL SELECT * FROM material_postes
    UNION ALL SELECT * FROM per_unit_lines
    UNION ALL SELECT * FROM option_lines
  )
  SELECT
    COALESCE(jsonb_agg(obj ORDER BY sect_idx, slot, ord2), '[]'::jsonb),
    COALESCE(sum(amt_exact), 0)
  INTO v_out, v_sum_out
  FROM emitted;

  SELECT COALESCE(sum(
           COALESCE(NULLIF(elem->>'quantity', '')::numeric, 0)
             * COALESCE(NULLIF(elem->>'price', '')::numeric, 0)
         ), 0)
  INTO v_sum_in
  FROM jsonb_array_elements(p_items) AS e(elem)
  WHERE COALESCE(elem->>'type', 'service') <> 'section';

  IF abs(COALESCE(v_sum_in, 0) - COALESCE(v_sum_out, 0)) > 0.0001 THEN
    RAISE EXCEPTION
      'Poste global incohérent : somme des postes (%) ≠ somme du détail (%). Devis non produit.',
      round(COALESCE(v_sum_out, 0), 2), round(COALESCE(v_sum_in, 0), 2);
  END IF;

  RETURN v_out;
END;
$$;

-- Options choisies par le client : TVA au taux de chaque ligne.
CREATE OR REPLACE FUNCTION public.select_quote_options(p_token uuid, p_selected_ids text[])
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id          BIGINT;
  v_is_external BOOLEAN;
  v_include_tva BOOLEAN;
  v_items       JSONB;
  v_total_ht    NUMERIC;
  v_total_tva   NUMERIC;
BEGIN
  SELECT id, COALESCE(is_external, false), COALESCE(include_tva, true) AND NOT reverse_charge
    INTO v_id, v_is_external, v_include_tva
  FROM quotes
  WHERE public_token = p_token
    AND quote_signature_block_reason(status) IS NULL
    AND (token_revoked IS NULL OR token_revoked = FALSE)
    AND (token_expires_at IS NULL OR token_expires_at > NOW());

  IF NOT FOUND THEN RETURN FALSE; END IF;

  -- Toutes les lignes sont conservées, chaque option porte la réponse du client :
  --   • option RETENUE  → flag is_optional retiré (ligne ferme) + option_accepted ;
  --   • option ÉCARTÉE  → conservée, marquée option_declined (trace de l'offre).
  SELECT COALESCE(jsonb_agg(
    CASE
      WHEN (item->>'is_optional') = 'true'
           AND (item->>'id') = ANY(p_selected_ids)
      THEN (item - 'is_optional') || '{"option_accepted": true}'::jsonb
      WHEN (item->>'is_optional') = 'true'
      THEN item || '{"option_declined": true}'::jsonb
      ELSE item
    END
  ), '[]'::jsonb)
  INTO v_items
  FROM jsonb_array_elements((SELECT items FROM quotes WHERE id = v_id)) AS item;

  IF v_is_external THEN
    -- Totaux saisis manuellement : on ne touche qu'aux lignes.
    UPDATE quotes SET items = v_items WHERE id = v_id;
  ELSE
    -- Total ferme : ni les titres de section, ni les options écartées.
    SELECT COALESCE(SUM(
      COALESCE(NULLIF(elem->>'quantity', '')::numeric, 0)
      * COALESCE(NULLIF(elem->>'price', '')::numeric, 0)
    ), 0)
    INTO v_total_ht
    FROM jsonb_array_elements(v_items) AS elem
    WHERE (elem->>'type') IS DISTINCT FROM 'section'
      AND (elem->>'is_optional') IS DISTINCT FROM 'true';

    -- TVA par taux (20 % si la ligne n'en porte pas). Comme computeVat
    -- (src/utils/vat.js) : arrondie taux par taux seulement s'il y en a plusieurs.
    SELECT COALESCE(CASE WHEN count(*) > 1 THEN sum(round(tax, 2)) ELSE sum(tax) END, 0)
    INTO v_total_tva
    FROM (
      SELECT sum(amount) * rate / 100 AS tax
      FROM (
        SELECT COALESCE(NULLIF(elem->>'quantity', '')::numeric, 0)
                 * COALESCE(NULLIF(elem->>'price', '')::numeric, 0) AS amount,
               COALESCE(NULLIF(elem->>'tva_rate', '')::numeric, 20) AS rate
        FROM jsonb_array_elements(v_items) AS elem
        WHERE (elem->>'type') IS DISTINCT FROM 'section'
          AND (elem->>'is_optional') IS DISTINCT FROM 'true'
      ) l
      WHERE amount <> 0
      GROUP BY rate
    ) t;

    UPDATE quotes
    SET items     = v_items,
        total_ht  = round(v_total_ht, 2),
        total_tva = CASE WHEN v_include_tva THEN round(v_total_tva, 2) ELSE 0 END,
        total_ttc = CASE WHEN v_include_tva THEN round(v_total_ht + v_total_tva, 2) ELSE round(v_total_ht, 2) END
    WHERE id = v_id;
  END IF;

  RETURN TRUE;
END;
$$;

-- Archivage : passer en autoliquidation change le document.
CREATE OR REPLACE FUNCTION public.archive_quote_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  -- Statuts où le document engage l'artisan vis-à-vis du client
  protected_statuses text[] := ARRAY['sent', 'accepted', 'signed', 'billed', 'paid'];
  content_changed boolean;
BEGIN
  content_changed :=
       NEW.items::text   IS DISTINCT FROM OLD.items::text
    OR NEW.total_ht      IS DISTINCT FROM OLD.total_ht
    OR NEW.total_tva     IS DISTINCT FROM OLD.total_tva
    OR NEW.total_ttc     IS DISTINCT FROM OLD.total_ttc
    OR NEW.title         IS DISTINCT FROM OLD.title
    OR NEW.notes         IS DISTINCT FROM OLD.notes
    OR NEW.date          IS DISTINCT FROM OLD.date
    OR NEW.valid_until   IS DISTINCT FROM OLD.valid_until
    OR NEW.include_tva   IS DISTINCT FROM OLD.include_tva
    OR NEW.reverse_charge IS DISTINCT FROM OLD.reverse_charge
    OR NEW.client_id     IS DISTINCT FROM OLD.client_id
    OR NEW.has_material_deposit IS DISTINCT FROM OLD.has_material_deposit;

  -- 1. Contenu modifié alors que le devis est dans un statut engageant,
  --    ou sortie d'un statut engageant (ex. "envoyé" -> "brouillon") :
  --    on archive l'état AVANT modification.
  IF OLD.status = ANY(protected_statuses)
     AND (content_changed OR NOT (NEW.status = ANY(protected_statuses))) THEN
    PERFORM insert_quote_version(OLD, 'pre_modification');
  END IF;

  -- 2. Passage au statut "envoyé" : on archive la version transmise au client.
  IF NEW.status = 'sent' AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM insert_quote_version(NEW, 'sent');
  END IF;

  RETURN NEW;
END;
$$;

-- Page publique du devis.
CREATE OR REPLACE FUNCTION public.get_public_quote(lookup_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  result JSONB;
  v_quote_id BIGINT;
  v_user_id UUID;
BEGIN
  SELECT id, user_id INTO v_quote_id, v_user_id
  FROM quotes
  WHERE public_token = lookup_token
    AND (token_revoked IS NULL OR token_revoked = FALSE)
    AND (token_expires_at IS NULL OR token_expires_at > NOW());

  IF v_quote_id IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE quotes
  SET last_viewed_at = NOW()
  WHERE id = v_quote_id;

  INSERT INTO public.quote_views (quote_id, user_id, viewed_at)
  VALUES (v_quote_id, v_user_id, NOW());

  SELECT jsonb_build_object(
    'id', q.id,
    'quote_number', q.quote_number,
    'invoice_number', q.invoice_number,
    'date', q.date,
    'valid_until', q.valid_until,
    'updated_at', q.updated_at,
    'items', public.client_facing_items(q.items, q.client_display_mode),
    'total_ht', q.total_ht,
    'total_tva', q.total_tva,
    'total_ttc', q.total_ttc,
    'include_tva', q.include_tva,
    'reverse_charge', q.reverse_charge,
    'notes', q.notes,
    'content_en', q.content_en,
    'status', q.status,
    'title', q.title,
    'work_object', q.work_object,
    'type', q.type,
    'client_display_mode', q.client_display_mode,
    'is_external', q.is_external,
    'signature', q.signature,
    'signed_at', q.signed_at,
    'bon_pour_accord', q.bon_pour_accord,
    'original_pdf_url', q.original_pdf_url,
    'report_pdf_url', q.report_pdf_url,
    'has_material_deposit', q.has_material_deposit,
    'deposit_percentage', q.deposit_percentage,
    'intervention_address', q.intervention_address,
    'intervention_postal_code', q.intervention_postal_code,
    'intervention_city', q.intervention_city,
    'require_otp', q.require_otp,
    'amendment_details', q.amendment_details,
    'parent_id', q.parent_id,
    'parent_quote_id', q.parent_quote_id,
    'parent_quote_data', CASE WHEN pq.id IS NOT NULL THEN jsonb_build_object(
      'id', pq.id,
      'quote_number', pq.quote_number,
      'invoice_number', pq.invoice_number,
      'date', pq.date,
      'title', pq.title,
      'total_ht', pq.total_ht,
      'total_tva', pq.total_tva,
      'total_ttc', pq.total_ttc,
      -- Situations d'avancement uniquement (facturation par tranches).
      'progress_total', (
        SELECT COALESCE(SUM(total_ttc), 0)
        FROM quotes ci
        WHERE ci.parent_id = pq.id
          AND ci.type = 'invoice'
          AND ci.status != 'cancelled'
          AND COALESCE(ci.title, '') !~* 'cl[oô]ture'
          AND ( (ci.amendment_details -> 'situation') IS NOT NULL
                OR COALESCE(ci.title, '') ~* 'situation' )
      ),
      -- Acomptes déjà versés (tout le reste, hors clôture), à déduire du solde.
      'deposit_total', (
        SELECT COALESCE(SUM(total_ttc), 0)
        FROM quotes ci
        WHERE ci.parent_id = pq.id
          AND ci.type = 'invoice'
          AND ci.status != 'cancelled'
          AND COALESCE(ci.title, '') !~* 'cl[oô]ture'
          AND NOT ( (ci.amendment_details -> 'situation') IS NOT NULL
                    OR COALESCE(ci.title, '') ~* 'situation' )
      )
    ) ELSE NULL END,
    'client', jsonb_build_object(
      'name', c.name,
      'address', c.address,
      'email', c.email,
      'postal_code', c.postal_code,
      'city', c.city,
      'siren', c.siren,
      'tva_intracom', c.tva_intracom
    ),
    'artisan', jsonb_build_object(
      'id', p.id,
      'company_name', p.company_name,
      'full_name', p.full_name,
      'address', p.address,
      'city', p.city,
      'postal_code', p.postal_code,
      'phone', p.phone,
      'professional_email', p.professional_email,
      'email', p.professional_email,
      'siret', p.siret,
      'vat_number', p.vat_number,
      'logo_url', p.logo_url,
      'logo_size', p.logo_size,
      'website', p.website,
      'iban', p.iban,
      'wero_phone', p.wero_phone
    )
  ) INTO result
  FROM quotes q
  LEFT JOIN quotes pq ON q.parent_quote_id = pq.id
  LEFT JOIN clients c ON q.client_id = c.id
  LEFT JOIN profiles p ON q.user_id = p.id
  WHERE q.id = v_quote_id;

  RETURN result;
END;
$$;

-- Portail client.
CREATE OR REPLACE FUNCTION get_portal_data(token_input uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    target_client_id  bigint;
    target_user_id    uuid;
    v_revoked         boolean;
    v_expires_at      timestamptz;
    client_data       json;
    artisan_profile   json;
    client_quotes     json;
    client_photos     json;
    client_reports    json;
    v_quotes          jsonb := '[]'::jsonb;
    v_items           jsonb;
    q                 record;
    -- Colonnes de `quotes` visibles côté client (items est traité à part).
    v_quote_keys      constant text[] := ARRAY[
        'id', 'client_id', 'parent_id', 'parent_quote_id',
        'type', 'status', 'title', 'work_object',
        'quote_number', 'invoice_number',
        'date', 'valid_until', 'created_at', 'updated_at',
        'total_ht', 'total_tva', 'total_ttc', 'include_tva', 'reverse_charge',
        'operation_category', 'vat_on_debits',
        'notes', 'content_en', 'client_display_mode', 'amendment_details',
        'has_material_deposit', 'deposit_percentage', 'paid_at',
        'signature', 'signed_at', 'bon_pour_accord',
        'signature_suspended_at', 'require_otp',
        'is_external', 'original_pdf_url', 'report_pdf_url',
        'intervention_address', 'intervention_postal_code', 'intervention_city'
    ];
BEGIN
    -- Identifier client + artisan + état du token
    SELECT id, user_id, portal_token_revoked, portal_token_expires_at
      INTO target_client_id, target_user_id, v_revoked, v_expires_at
      FROM clients
     WHERE portal_token = token_input;

    IF target_client_id IS NULL THEN
        RETURN NULL;
    END IF;

    IF v_revoked THEN
        RETURN json_build_object('error', 'revoked');
    END IF;

    IF v_expires_at IS NOT NULL AND v_expires_at < NOW() THEN
        RETURN json_build_object('error', 'expired', 'expired_at', v_expires_at);
    END IF;

    -- Données client — liste blanche : ce que le portail affiche (nom), ce dont
    -- la signature a besoin (présence d'un e-mail pour l'OTP) et ce que le PDF
    -- imprime dans le bloc destinataire. Ni notes internes, ni contacts, ni
    -- jeton, ni réglages de relance.
    SELECT json_build_object(
        'id',           c.id,
        'name',         c.name,
        'email',        c.email,
        'address',      c.address,
        'postal_code',  c.postal_code,
        'city',         c.city,
        'siren',        c.siren,
        'tva_intracom', c.tva_intracom
    ) INTO client_data
      FROM clients c
     WHERE id = target_client_id;

    -- Profil artisan — liste blanche. Chaque clé est lue soit par ClientPortal.jsx
    -- (en-tête, paiement, avis), soit par les générateurs PDF exécutés dans le
    -- navigateur du client (quotePdf.js, reportPdf.js, facturxGenerator.js).
    -- Jamais : email de connexion, identifiants Stripe, plan, smtp_config,
    -- pdp_config, ai_preferences, follow_up_settings, autopilot_settings,
    -- marketing_data, objectif de CA, signature e-mail, b2b_receiver_*.
    SELECT json_build_object(
        -- Identité et coordonnées (en-tête du portail et des PDF)
        'company_name',       p.company_name,
        'full_name',          p.full_name,
        'logo_url',           p.logo_url,
        'logo_size',          p.logo_size,
        'phone',              p.phone,
        'professional_email', p.professional_email,
        'website',            p.website,
        'address',            p.address,
        'postal_code',        p.postal_code,
        'city',               p.city,
        'siret',              p.siret,
        'vat_number',         p.vat_number,
        'trade',              p.trade,
        'brand_color',        p.brand_color,
        -- Paiement (bloc « Régler » du portail, pied de facture, QR de virement)
        'iban',               p.iban,
        'wero_phone',         p.wero_phone,
        -- Avis clients
        'google_review_url',       p.google_review_url,
        'facebook_review_url',     p.facebook_review_url,
        'pages_jaunes_review_url', p.pages_jaunes_review_url,
        -- Assurance (mention légale du PDF, attestation)
        'insurance_company',                 p.insurance_company,
        'insurance_contract_number',         p.insurance_contract_number,
        'insurance_company_address',         p.insurance_company_address,
        'insurance_coverage_area',           p.insurance_coverage_area,
        'insurance_attestation_url',         p.insurance_attestation_url,
        'insurance_attestation_valid_until', p.insurance_attestation_valid_until
    ) INTO artisan_profile
      FROM profiles p
     WHERE id = target_user_id;

    -- Devis (hors brouillons) — items rendus selon le mode d'affichage client.
    --
    -- Résilience « lecture de liste » : le portail affiche PLUSIEURS devis. Si la
    -- fusion « poste global » d'un devis échoue (contrôle d'égalité, données
    -- incohérentes…), on ISOLE ce devis — repli en présentation détaillée de
    -- secours (les champs internes restent expurgés) — sans interrompre
    -- l'affichage des autres, et on consigne le devis fautif dans audit_logs pour
    -- que l'artisan le corrige. Le RAISE reste bloquant ailleurs (get_public_quote
    -- sur un devis isolé, et get_client_facing_items à la génération/l'envoi).
    FOR q IN
        SELECT *
          FROM quotes
         WHERE client_id = target_client_id
           AND status != 'draft'
         ORDER BY date DESC
    LOOP
        BEGIN
            v_items := public.client_facing_items(q.items, q.client_display_mode);
        EXCEPTION WHEN OTHERS THEN
            v_items := public.strip_internal_item_fields(q.items);
            BEGIN
                INSERT INTO audit_logs (user_id, action, entity_type, entity_id, entity_label, details)
                VALUES (
                    q.user_id,
                    'quote.display_fallback',
                    'quote',
                    q.id,
                    COALESCE(q.title, q.quote_number, 'Devis'),
                    jsonb_build_object(
                        'client_display_mode', q.client_display_mode,
                        'fallback', 'detailed',
                        'error', SQLERRM
                    )
                );
            EXCEPTION WHEN OTHERS THEN
                -- Ne jamais casser la lecture du portail pour un échec de log.
                NULL;
            END;
        END;

        -- Liste blanche des colonnes du devis : on ne garde de la ligne que les
        -- clés lues par le portail et le PDF. Filtrage par nom de clé plutôt que
        -- jsonb_build_object : une colonne ajoutée plus tard à `quotes` reste
        -- masquée tant qu'elle n'est pas inscrite ici.
        v_quotes := v_quotes || jsonb_build_array(
            jsonb_set(
                (SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
                   FROM jsonb_each(to_jsonb(q)) AS kv
                  WHERE kv.key = ANY (v_quote_keys)),
                '{items}', v_items
            )
        );
    END LOOP;

    client_quotes := v_quotes::json;

    -- Photos
    SELECT json_agg(pp ORDER BY created_at DESC) INTO client_photos
      FROM project_photos pp
     WHERE client_id = target_client_id;

    -- Rapports d'intervention
    SELECT json_agg(
        json_build_object(
            'id', ir.id,
            'title', ir.title,
            'date', ir.date,
            'status', ir.status,
            'report_number', ir.report_number,
            'report_pdf_url', ir.report_pdf_url,
            'signed_at', ir.signed_at,
            'signer_name', ir.signer_name,
            'description', ir.description,
            'work_done', ir.work_done,
            'materials_used', ir.materials_used,
            'photos', ir.photos,
            'client_signature', ir.client_signature,
            'client_name', ir.client_name,
            'intervention_address', ir.intervention_address,
            'intervention_postal_code', ir.intervention_postal_code,
            'intervention_city', ir.intervention_city,
            'start_time', ir.start_time,
            'end_time', ir.end_time,
            'duration_hours', ir.duration_hours,
            'notes', ir.notes
        )
        ORDER BY ir.date DESC
    ) INTO client_reports
      FROM intervention_reports ir
     WHERE ir.client_id = target_client_id
       AND ir.status IN ('completed', 'signed');

    RETURN json_build_object(
        'client',   client_data,
        'artisan',  artisan_profile,
        'quotes',   COALESCE(client_quotes,  '[]'::json),
        'photos',   COALESCE(client_photos,  '[]'::json),
        'reports',  COALESCE(client_reports, '[]'::json)
    );
END;
$$;
