// Preuves de signature CÔTÉ SERVEUR (PGlite = vrai PostgreSQL), avec les
// migrations telles qu'elles partent en production.
//
//   1. chaque signature (lien, portail, appareil) laisse une preuve ;
//   2. la mention tapée par le client en ligne est enregistrée ;
//   3. un ancien front, sans le paramètre `mention`, signe toujours ;
//   4. l'artisan lit ses preuves, sans pouvoir les écrire ni voir celles des autres.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cwd } from 'node:process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

const MIGRATIONS = [
    '20260901120000_suspend_quote_signature.sql',
    '20260901180000_distinguish_suspension_from_expiry.sql',
    '20260928121000_require_otp_in_portal_signature.sql',
    '20261226160000_signature_proofs.sql',
].map((f) => path.join(cwd(), 'supabase/migrations', f));

const TOKEN = '9f1c3f4e-6f0a-4a26-9a5e-0f1b2c3d4e5f';
const PORTAL = '1a2b3c4d-5e6f-4071-8899-aabbccddeeff';
const ARTISAN = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const SIGNATURE = `data:image/png;base64,${'A'.repeat(120)}`;

let db;

beforeAll(async () => {
    db = await PGlite.create();
    await db.exec(`
        CREATE SCHEMA auth;
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
            AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
        CREATE ROLE anon; CREATE ROLE authenticated;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated;
        CREATE TABLE clients (id BIGINT PRIMARY KEY, name TEXT, email TEXT, notes TEXT, portal_token UUID);
        CREATE TABLE profiles (id UUID PRIMARY KEY, company_name TEXT, siret TEXT, stripe_customer_id TEXT, smtp_config JSONB);
        CREATE TABLE quotes (
            id BIGINT PRIMARY KEY, user_id UUID, client_id BIGINT, public_token UUID,
            token_revoked BOOLEAN DEFAULT FALSE, token_expires_at TIMESTAMPTZ, status TEXT,
            type TEXT DEFAULT 'quote', require_otp BOOLEAN DEFAULT FALSE, signature TEXT,
            signed_at TIMESTAMPTZ, bon_pour_accord TEXT, updated_at TIMESTAMPTZ, is_external BOOLEAN,
            include_tva BOOLEAN, items JSONB, total_ht NUMERIC, total_tva NUMERIC, total_ttc NUMERIC
        );
        CREATE TABLE quote_otps (
            id BIGSERIAL PRIMARY KEY, quote_id BIGINT, otp_hash TEXT, used_at TIMESTAMPTZ,
            expires_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW()
        );
    `);
    for (const file of MIGRATIONS) await db.exec(readFileSync(file, 'utf8'));
});

afterAll(async () => { await db?.close(); });

beforeEach(async () => {
    await db.exec(`
        RESET ROLE;
        DELETE FROM quotes; DELETE FROM clients; DELETE FROM profiles; DELETE FROM quote_otps;
        SELECT set_config('test.uid', '', false), set_config('request.headers', '', false);
        INSERT INTO clients VALUES (7, 'Mme Martin', 'Client@Example.com', 'note privée', '${PORTAL}');
        INSERT INTO profiles VALUES ('${ARTISAN}', 'Plâtre SARL', '123', 'cus_secret', '{"pass":"x"}');
        INSERT INTO quotes (id, user_id, client_id, public_token, status, items, total_ttc)
        VALUES (1, '${ARTISAN}', 7, '${TOKEN}', 'sent', '[{"id":"a","price":100}]', 100);
    `);
});

const headers = (value) => db.query("SELECT set_config('request.headers', $1, false)", [value]);
const proofs = async () => (await db.query('SELECT * FROM signature_proofs ORDER BY id')).rows;
const signPublic = async (otp = null, mention = 'Bon pour accord') => (await db.query(
    'SELECT sign_public_quote(lookup_token => $1, signature_base64 => $2, otp_code => $3, mention => $4) AS r',
    [TOKEN, SIGNATURE, otp, mention])).rows[0].r;

describe('preuve de signature', () => {
    it('lien public : mention, IP, appareil et empreinte enregistrés', async () => {
        await headers(JSON.stringify({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'user-agent': 'Safari' }));
        expect((await signPublic()).success).toBe(true);

        const [p] = await proofs();
        expect(p).toMatchObject({
            channel: 'public_link', mention: 'Bon pour accord', ip_address: '203.0.113.9',
            user_agent: 'Safari', otp_verified_at: null, otp_email: null,
        });
        expect(p.content_hash).toMatch(/^[0-9a-f]{64}$/);
        expect((await db.query('SELECT bon_pour_accord FROM quotes')).rows[0].bon_pour_accord).toBe('Bon pour accord');
    });

    it('fige le contenu signé sans les jetons ni les données privées', async () => {
        await signPublic();
        const { snapshot } = (await proofs())[0];
        expect(snapshot.quote).toMatchObject({ total_ttc: 100, signature: SIGNATURE, status: 'accepted' });
        expect(snapshot.client).toEqual({ id: 7, name: 'Mme Martin', email: 'Client@Example.com' });
        expect(snapshot.artisan).toEqual({ company_name: 'Plâtre SARL', siret: '123' });
        expect(JSON.stringify(snapshot)).not.toContain(TOKEN);
    });

    it('note le code e-mail validé', async () => {
        await db.exec(`
            UPDATE quotes SET require_otp = true;
            INSERT INTO quote_otps (quote_id, otp_hash, expires_at)
            VALUES (1, encode(sha256('123456'::bytea), 'hex'), NOW() + interval '5 min');
        `);
        expect((await signPublic('999999')).success).toBe(false);
        expect(await proofs()).toHaveLength(0);
        expect((await signPublic('123456')).success).toBe(true);
        const [p] = await proofs();
        expect(p.otp_email).toBe('client@example.com');
        expect(p.otp_verified_at).not.toBeNull();
        expect(p.otp_sent_at).not.toBeNull();
    });

    it('portail : canal et mention enregistrés', async () => {
        const { rows } = await db.query(
            'SELECT sign_quote_via_portal(portal_token_input => $1, quote_id_input => 1, signature_base64 => $2, mention => $3) AS r',
            [PORTAL, SIGNATURE, 'bon pour accord']);
        expect(rows[0].r.success).toBe(true);
        expect((await proofs())[0]).toMatchObject({ channel: 'portal', mention: 'bon pour accord' });
    });

    it("signature sur l'appareil de l'artisan : canal « device », même après une signature en ligne", async () => {
        await signPublic();
        await db.exec("UPDATE quotes SET signature = NULL, signed_at = NULL, status = 'draft'");
        await db.query("UPDATE quotes SET signature = $1, signed_at = NOW(), status = 'accepted'", [SIGNATURE]);
        expect((await proofs()).map((p) => p.channel)).toEqual(['public_link', 'device']);
    });

    it('un ancien front sans mention, ou un en-tête illisible, ne bloque pas la signature', async () => {
        await headers('pas du json');
        const { rows } = await db.query(
            'SELECT sign_public_quote(lookup_token => $1, signature_base64 => $2, otp_code => NULL) AS r', [TOKEN, SIGNATURE]);
        expect(rows[0].r.success).toBe(true);
        expect((await proofs())[0]).toMatchObject({ mention: null, ip_address: null });
    });

    it("une modification après signature n'ajoute ni ne change de preuve", async () => {
        await signPublic();
        const before = await proofs();
        await db.exec("UPDATE quotes SET total_ttc = 999, status = 'billed'");
        expect(await proofs()).toEqual(before);
    });
});

describe('accès aux preuves', () => {
    const as = async (uid, role = 'authenticated') => {
        await db.query("SELECT set_config('test.uid', $1, false)", [uid]);
        await db.exec(`SET ROLE ${role}`);
    };
    const read = async () => (await db.query('SELECT get_signature_proof(1) AS p')).rows[0].p;

    it("l'artisan lit sa preuve, un autre non", async () => {
        await signPublic();
        await as(ARTISAN);
        expect(await read()).toMatchObject({ quote_id: 1, intact: true });
        await db.exec('RESET ROLE');
        await as(OTHER);
        expect(await read()).toBeNull();
    });

    it('personne ne peut écrire une preuve depuis l’appli', async () => {
        await signPublic();
        await as(ARTISAN);
        await expect(db.exec("UPDATE signature_proofs SET mention = 'x'")).rejects.toThrow(/permission denied/);
        await expect(db.exec('DELETE FROM signature_proofs')).rejects.toThrow(/permission denied/);
        await db.exec('RESET ROLE');
        await as('', 'anon');
        await expect(db.query('SELECT * FROM signature_proofs')).rejects.toThrow(/permission denied/);
    });

    it('un contenu altéré en base se voit', async () => {
        await signPublic();
        await db.exec("UPDATE signature_proofs SET snapshot = jsonb_set(snapshot, '{quote,total_ttc}', '1')");
        await as(ARTISAN);
        expect((await read()).intact).toBe(false);
    });
});
