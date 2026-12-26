-- ──────────────────────────────────────────────────────────────────────────────
-- Preuves de signature et certificat
--
-- 1. La mention « Bon pour accord » tapée par le client en ligne était perdue :
--    la page publique tentait un UPDATE anonyme (bloqué par la RLS, sans erreur)
--    et le portail ne la transmettait pas. Elle passe désormais par les RPC.
-- 2. Chaque signature d'un devis ou d'un avenant fige une preuve : contenu
--    signé, client, entreprise, date serveur, adresse IP, appareil, code e-mail
--    vérifié, et empreinte SHA-256 de l'ensemble.
--
-- DÉPLOIEMENT : à appliquer AVANT le front, qui envoie le paramètre `mention`.
-- L'ancien front reste compatible avec cette migration.
-- ──────────────────────────────────────────────────────────────────────────────

-- ── 1. Table, en lecture seule pour l'artisan ───────────────────────────────
CREATE TABLE IF NOT EXISTS public.signature_proofs (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    quote_id        BIGINT NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
    user_id         UUID,
    signed_at       TIMESTAMPTZ NOT NULL,
    recorded_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    channel         TEXT NOT NULL CHECK (channel IN ('public_link', 'portal', 'device')),
    mention         TEXT,
    otp_email       TEXT,
    otp_sent_at     TIMESTAMPTZ,
    otp_verified_at TIMESTAMPTZ,
    ip_address      TEXT,
    user_agent      TEXT,
    snapshot        JSONB NOT NULL,
    content_hash    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS signature_proofs_quote_id_idx ON public.signature_proofs (quote_id);

ALTER TABLE public.signature_proofs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Artisan reads own signature proofs" ON public.signature_proofs;
CREATE POLICY "Artisan reads own signature proofs" ON public.signature_proofs
    FOR SELECT TO authenticated USING (user_id = auth.uid());

-- Ni l'artisan ni le client ne peut écrire, modifier ou effacer une preuve.
REVOKE ALL ON public.signature_proofs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.signature_proofs TO authenticated;

-- ── 2. Enregistrement automatique à la signature ────────────────────────────
-- Un déclencheur plutôt que du code dans chaque RPC : la signature sur
-- l'appareil de l'artisan est un simple UPDATE, elle doit laisser une preuve
-- aussi. Les RPC annoncent leur canal et le code vérifié par set_config, limité
-- à la transaction ; sans annonce, la signature vient de l'appareil.
CREATE OR REPLACE FUNCTION public.record_signature_proof()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    headers  JSONB := '{}'::jsonb;
    otp      RECORD;
    snap     JSONB;
    v_client JSONB;
    v_artisan JSONB;
    v_otp_email TEXT;
BEGIN
    -- Un en-tête illisible ne doit jamais empêcher un client de signer.
    BEGIN
        headers := COALESCE(NULLIF(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
    EXCEPTION WHEN OTHERS THEN
        headers := '{}'::jsonb;
    END;

    SELECT to_jsonb(c) - ARRAY['portal_token', 'portal_token_expires_at', 'portal_token_revoked', 'notes']
      INTO v_client FROM clients c WHERE c.id = NEW.client_id;

    -- Liste blanche : le profil porte aussi des réglages et identifiants privés.
    SELECT jsonb_object_agg(e.key, e.value) INTO v_artisan
    FROM profiles p, jsonb_each(to_jsonb(p)) e
    WHERE p.id = NEW.user_id
      AND e.key = ANY (ARRAY[
        'company_name', 'full_name', 'address', 'postal_code', 'city', 'phone', 'email',
        'professional_email', 'website', 'siret', 'vat_number', 'trade', 'iban', 'wero_phone',
        'logo_url', 'logo_size', 'brand_color', 'insurance_company', 'insurance_contract_number',
        'insurance_company_address', 'insurance_coverage_area']);

    snap := jsonb_build_object(
        'quote', to_jsonb(NEW) - ARRAY['public_token', 'token_expires_at', 'token_revoked'],
        'client', v_client,
        'artisan', v_artisan
    );

    SELECT o.created_at, o.used_at INTO otp
    FROM quote_otps o
    WHERE o.id = NULLIF(current_setting('app.signature_otp_id', true), '')::bigint
      AND o.quote_id = NEW.id;
    IF FOUND THEN
        v_otp_email := lower(trim(v_client ->> 'email'));
    END IF;

    INSERT INTO signature_proofs (
        quote_id, user_id, signed_at, channel, mention,
        otp_email, otp_sent_at, otp_verified_at,
        ip_address, user_agent, snapshot, content_hash
    ) VALUES (
        NEW.id, NEW.user_id, NEW.signed_at,
        COALESCE(NULLIF(current_setting('app.signature_channel', true), ''), 'device'),
        NEW.bon_pour_accord,
        v_otp_email, otp.created_at, otp.used_at,
        left(COALESCE(headers ->> 'cf-connecting-ip', trim(split_part(headers ->> 'x-forwarded-for', ',', 1))), 64),
        left(headers ->> 'user-agent', 500),
        snap,
        encode(sha256(convert_to(snap::text, 'UTF8')), 'hex')
    );

    RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_signature_proof() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS quotes_record_signature_proof ON public.quotes;
CREATE TRIGGER quotes_record_signature_proof
    AFTER UPDATE ON public.quotes
    FOR EACH ROW
    WHEN (OLD.signed_at IS NULL AND NEW.signed_at IS NOT NULL AND NEW.signature IS NOT NULL)
    EXECUTE FUNCTION public.record_signature_proof();

-- Dernière preuve d'un devis, avec l'empreinte recalculée à la demande.
-- SECURITY INVOKER : la RLS limite chaque artisan à ses propres preuves.
CREATE OR REPLACE FUNCTION public.get_signature_proof(p_quote_id BIGINT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
    SELECT to_jsonb(p) || jsonb_build_object(
        'intact', p.content_hash = encode(sha256(convert_to(p.snapshot::text, 'UTF8')), 'hex')
    )
    FROM signature_proofs p
    WHERE p.quote_id = p_quote_id
    ORDER BY p.id DESC
    LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.get_signature_proof(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_signature_proof(BIGINT) TO authenticated;

-- ── 3. Les deux signatures en ligne transmettent la mention ─────────────────
-- Un paramètre de plus = une autre fonction pour PostgreSQL : l'ancienne est
-- retirée, sinon l'appel deviendrait ambigu. Le paramètre est facultatif, les
-- pages déjà ouvertes chez un client continuent donc de signer.
DROP FUNCTION IF EXISTS sign_public_quote(uuid, text, text);
CREATE OR REPLACE FUNCTION sign_public_quote(
    lookup_token      UUID,
    signature_base64  TEXT,
    otp_code          TEXT DEFAULT NULL,
    mention text DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    quote_record  RECORD;
    client_email  TEXT;
    otp_id        BIGINT;
    row_count     INT;
    block_reason  TEXT;
BEGIN
    -- 1. Récupérer le devis avec verrou anti-concurrence
    SELECT q.id, q.status, q.signed_at, q.token_expires_at, q.token_revoked, q.client_id,
           q.require_otp, q.signature_suspended_at
    INTO quote_record
    FROM quotes q
    WHERE q.public_token = lookup_token
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Devis introuvable ou lien invalide');
    END IF;

    IF quote_record.token_revoked = TRUE THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', CASE
                WHEN quote_record.signature_suspended_at IS NOT NULL
                    THEN 'La signature de ce document a été suspendue par l''artisan. Contactez-le pour recevoir un nouveau lien.'
                ELSE 'Ce lien n''est plus valable. Demandez-en un nouveau à votre artisan.'
            END
        );
    END IF;

    IF quote_record.token_expires_at IS NOT NULL
       AND quote_record.token_expires_at < NOW() THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Ce lien a expiré. Veuillez demander un nouveau lien à votre artisan.'
        );
    END IF;

    IF quote_record.signed_at IS NOT NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Ce devis a déjà été signé le ' || to_char(quote_record.signed_at, 'DD/MM/YYYY')
        );
    END IF;

    block_reason := quote_signature_block_reason(quote_record.status);
    IF block_reason IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'error', block_reason);
    END IF;

    -- 2. Vérification OTP — uniquement si l'artisan l'a activée ET que le client a un email
    IF quote_record.require_otp = TRUE THEN
        SELECT lower(trim(c.email)) INTO client_email
        FROM clients c
        WHERE c.id = quote_record.client_id;

        IF client_email IS NOT NULL AND client_email <> '' THEN
            IF otp_code IS NULL OR trim(otp_code) = '' THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'error', 'Un code de vérification est requis pour signer ce devis.'
                );
            END IF;

            SELECT qo.id INTO otp_id
            FROM quote_otps qo
            WHERE qo.quote_id    = quote_record.id
              AND qo.otp_hash    = encode(sha256(trim(otp_code)::bytea), 'hex')
              AND qo.used_at     IS NULL
              AND qo.expires_at  > NOW()
            ORDER BY qo.created_at DESC
            LIMIT 1;

            IF otp_id IS NULL THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'error', 'Code de vérification invalide ou expiré. Veuillez en demander un nouveau.'
                );
            END IF;

            UPDATE quote_otps SET used_at = NOW() WHERE id = otp_id;
            PERFORM set_config('app.signature_otp_id', otp_id::text, true);
        END IF;
    END IF;

    -- 3. Valider le format de la signature
    IF signature_base64 IS NULL OR length(signature_base64) < 100 THEN
        RETURN jsonb_build_object('success', false, 'error', 'La signature fournie est invalide');
    END IF;

    IF NOT (signature_base64 LIKE 'data:image/%') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Format de signature non reconnu');
    END IF;

    -- 4. Enregistrer la signature
    PERFORM set_config('app.signature_channel', 'public_link', true);

    UPDATE quotes
    SET signature  = signature_base64,
        bon_pour_accord = left(NULLIF(trim(mention), ''), 200),
        status     = 'accepted',
        signed_at  = NOW(),
        updated_at = NOW()
    WHERE id = quote_record.id;

    GET DIAGNOSTICS row_count = ROW_COUNT;
    IF row_count = 0 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'La signature n''a pas pu être enregistrée. Veuillez réessayer.'
        );
    END IF;

    RETURN jsonb_build_object(
        'success',   true,
        'message',   'Devis signé avec succès',
        'signed_at', NOW()
    );
END;
$$;

GRANT EXECUTE ON FUNCTION sign_public_quote(uuid, text, text, text) TO anon, authenticated;

DROP FUNCTION IF EXISTS sign_quote_via_portal(uuid, bigint, text, text);
CREATE OR REPLACE FUNCTION sign_quote_via_portal(
    portal_token_input uuid,
    quote_id_input bigint,
    signature_base64 text,
    otp_code text DEFAULT NULL,
    mention text DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    target_client_id bigint;
    target_quote quotes%ROWTYPE;
    block_reason text;
    client_email text;
    otp_id bigint;
BEGIN
    -- 1. Validate portal token and get client
    SELECT id INTO target_client_id
    FROM clients
    WHERE portal_token = portal_token_input;

    IF target_client_id IS NULL THEN
        RETURN json_build_object('success', false, 'error', 'Lien de portail invalide');
    END IF;

    -- 2. Fetch the quote and validate ownership
    SELECT * INTO target_quote
    FROM quotes
    WHERE id = quote_id_input AND client_id = target_client_id;

    IF target_quote.id IS NULL THEN
        RETURN json_build_object('success', false, 'error', 'Devis introuvable');
    END IF;

    -- 3. Reject if already signed, suspendu, annulé, refusé…
    IF target_quote.signed_at IS NOT NULL THEN
        RETURN json_build_object('success', false, 'error', 'Ce devis a déjà été signé');
    END IF;

    block_reason := public.quote_signature_block_reason(target_quote.status);
    IF block_reason IS NOT NULL THEN
        RETURN json_build_object('success', false, 'error', block_reason);
    END IF;

    IF target_quote.signature_suspended_at IS NOT NULL THEN
        RETURN json_build_object(
            'success', false,
            'error', 'La signature de ce devis a été suspendue par l''artisan. Contactez-le.'
        );
    END IF;

    IF target_quote.type NOT IN ('quote', 'devis') THEN
        RETURN json_build_object('success', false, 'error', 'Seuls les devis peuvent être signés');
    END IF;

    -- 4. Vérification OTP — même règle que sign_public_quote : uniquement si
    -- l'artisan l'a activée ET que le client a un email.
    IF target_quote.require_otp = TRUE THEN
        SELECT lower(trim(c.email)) INTO client_email
        FROM clients c
        WHERE c.id = target_client_id;

        IF client_email IS NOT NULL AND client_email <> '' THEN
            IF otp_code IS NULL OR trim(otp_code) = '' THEN
                RETURN json_build_object(
                    'success', false,
                    'error', 'Un code de vérification est requis pour signer ce devis.'
                );
            END IF;

            SELECT qo.id INTO otp_id
            FROM quote_otps qo
            WHERE qo.quote_id    = target_quote.id
              AND qo.otp_hash    = encode(sha256(trim(otp_code)::bytea), 'hex')
              AND qo.used_at     IS NULL
              AND qo.expires_at  > NOW()
            ORDER BY qo.created_at DESC
            LIMIT 1;

            IF otp_id IS NULL THEN
                RETURN json_build_object(
                    'success', false,
                    'error', 'Code de vérification invalide ou expiré. Veuillez en demander un nouveau.'
                );
            END IF;

            UPDATE quote_otps SET used_at = NOW() WHERE id = otp_id;
            PERFORM set_config('app.signature_otp_id', otp_id::text, true);
        END IF;
    END IF;

    -- 5. Validate signature format
    IF signature_base64 NOT LIKE 'data:image/%' THEN
        RETURN json_build_object('success', false, 'error', 'Format de signature invalide');
    END IF;

    -- 6. Save signature and update status
    PERFORM set_config('app.signature_channel', 'portal', true);

    UPDATE quotes
    SET
        signature = signature_base64,
        bon_pour_accord = left(NULLIF(trim(mention), ''), 200),
        signed_at = NOW(),
        status = 'accepted'
    WHERE id = quote_id_input;

    RETURN json_build_object('success', true, 'signed_at', NOW());
END;
$$;

GRANT EXECUTE ON FUNCTION sign_quote_via_portal(uuid, bigint, text, text, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
