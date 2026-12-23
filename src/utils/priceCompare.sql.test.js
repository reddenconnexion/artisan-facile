// Migration du comparateur de prix web dans un vrai PostgreSQL (PGlite) :
// plafond mensuel atomique, compteur en lecture seule pour l'artisan, cache
// partagé invisible des comptes, colonne web_check sur la bibliothèque.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cwd } from 'node:process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

const mig = (name) => readFileSync(path.join(cwd(), 'supabase/migrations', name), 'utf8');

const USER_A = '11111111-1111-1111-1111-111111111111';
const USER_B = '22222222-2222-2222-2222-222222222222';

const SCHEMA = `
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;
INSERT INTO auth.users VALUES ('${USER_A}'), ('${USER_B}');
CREATE TABLE public.price_library (id serial PRIMARY KEY, user_id uuid, description text, price numeric,
  updated_at timestamptz DEFAULT '2026-11-08T10:00:00Z');
`;

let db;

const as = async (role, sub, sql, params = []) => {
    await db.exec(`SET ROLE ${role}`);
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [sub ?? '']);
    try {
        return await db.query(sql, params);
    } finally {
        await db.exec('RESET ROLE');
    }
};

const claim = async (sub, limit, month = '2026-12') =>
    (await as('authenticated', sub, 'SELECT public.claim_price_compare($1, $2) AS ok', [month, limit])).rows[0].ok;

beforeAll(async () => {
    db = await PGlite.create();
    await db.exec(SCHEMA);
    await db.exec(mig('20261223112332_price_compare.sql'));
    await db.exec('GRANT SELECT ON public.price_compare_usage, public.price_compare_cache TO authenticated');
});

afterAll(async () => {
    await db?.close();
});

describe('claim_price_compare', () => {
    it('compte les recherches jusqu’au plafond', async () => {
        expect(await claim(USER_A, 2)).toBe(true);
        expect(await claim(USER_A, 2)).toBe(true);
        expect(await claim(USER_A, 2)).toBe(false);
        expect(await claim(USER_B, 2)).toBe(true);
    });

    it('repart à zéro le mois suivant', async () => {
        expect(await claim(USER_A, 2, '2027-01')).toBe(true);
    });

    it('refuse un appel sans compte', async () => {
        await expect(as('authenticated', '', "SELECT public.claim_price_compare('2026-12', 5)")).rejects.toThrow(/forbidden/);
    });

    it('refuse un plafond ou un mois invalide', async () => {
        expect(await claim(USER_B, 0)).toBe(false);
        expect(await claim(USER_B, 5, 'décembre')).toBe(false);
    });

    it('n’est pas appelable par un visiteur', async () => {
        await expect(as('anon', USER_A, "SELECT public.claim_price_compare('2026-12', 5)")).rejects.toThrow(/permission denied/);
    });
});

describe('tables', () => {
    it('l’artisan ne lit que son compteur', async () => {
        const { rows } = await as('authenticated', USER_B, 'SELECT user_id, calls FROM public.price_compare_usage');
        expect(rows).toEqual([{ user_id: USER_B, calls: 1 }]);
    });

    it('le cache partagé est invisible des comptes (RLS sans politique)', async () => {
        await db.exec(`INSERT INTO public.price_compare_cache (ref_key, result) VALUES ('406784', '{"status":"ok"}')`);
        const { rows } = await as('authenticated', USER_A, 'SELECT * FROM public.price_compare_cache');
        expect(rows).toEqual([]);
    });

    it('ajoute web_check à la bibliothèque, migration rejouable', async () => {
        await db.exec(mig('20261223112332_price_compare.sql'));
        const { rows } = await db.query(
            "SELECT data_type FROM information_schema.columns WHERE table_name = 'price_library' AND column_name = 'web_check'",
        );
        expect(rows[0].data_type).toBe('jsonb');
    });

    it('un relevé web ne change pas la date du prix, une modification si', async () => {
        await db.exec(`INSERT INTO public.price_library (description, price) VALUES ('Disjoncteur 20A', 13.75)`);
        await db.exec(`UPDATE public.price_library SET web_check = '{"best_price":7.98}' WHERE description = 'Disjoncteur 20A'`);
        let { rows } = await db.query(`SELECT updated_at FROM public.price_library WHERE description = 'Disjoncteur 20A'`);
        expect(rows[0].updated_at.toISOString()).toBe('2026-11-08T10:00:00.000Z');
        await db.exec(`UPDATE public.price_library SET price = 12.61 WHERE description = 'Disjoncteur 20A'`);
        ({ rows } = await db.query(`SELECT updated_at FROM public.price_library WHERE description = 'Disjoncteur 20A'`));
        expect(rows[0].updated_at.getTime()).toBeGreaterThan(Date.parse('2026-12-01'));
    });
});
