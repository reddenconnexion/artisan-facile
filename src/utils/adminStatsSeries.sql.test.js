// Courbes « Statistiques plateforme » (RPC get_admin_stats_series) dans un vrai
// PostgreSQL (PGlite) : accès réservé, exclusions, découpage des périodes.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cwd } from 'node:process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

const mig = (name) => readFileSync(path.join(cwd(), 'supabase/migrations', name), 'utf8');

const id = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const [ADMIN, PAUL, LEA, TESTEUR, DEMO] = [1, 2, 3, 4, 5].map(id);

const SCHEMA = `
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, is_anonymous boolean, created_at timestamptz);
CREATE TABLE profiles (id uuid PRIMARY KEY, is_test boolean);
CREATE TABLE quotes (user_id uuid, type text, created_at timestamptz);
CREATE TABLE clients (user_id uuid, created_at timestamptz);
CREATE TABLE product_events (user_id uuid, created_at timestamptz);

INSERT INTO auth.users VALUES
  ('${ADMIN}', 'reddenconnexion@gmail.com', false, now() - interval '300 days'),
  ('${PAUL}', 'paul@exemple.fr', false, now() - interval '200 days'),
  ('${LEA}', 'lea@exemple.fr', false, now()),
  ('${TESTEUR}', 'testeur@exemple.fr', false, now()),
  ('${DEMO}', 'demo@artisan-facile.local', false, now());
INSERT INTO profiles VALUES ('${TESTEUR}', true);
INSERT INTO quotes VALUES
  ('${PAUL}', 'quote', now()), ('${PAUL}', NULL, now()), ('${PAUL}', 'invoice', now()),
  ('${PAUL}', 'credit_note', now()),
  ('${ADMIN}', 'quote', now()), ('${TESTEUR}', 'invoice', now()), ('${DEMO}', 'quote', now());
INSERT INTO clients VALUES ('${PAUL}', now()), ('${ADMIN}', now());
INSERT INTO product_events VALUES ('${PAUL}', now()), ('${PAUL}', now()), ('${LEA}', now()), ('${ADMIN}', now());
`;

let db;

const seriesAs = async (sub, period) => {
    await db.exec('SET ROLE authenticated');
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [sub]);
    try {
        const { rows } = await db.query('SELECT public.get_admin_stats_series($1) AS s', [period]);
        return rows[0].s;
    } finally {
        await db.exec('RESET ROLE');
    }
};

beforeAll(async () => {
    db = await PGlite.create();
    await db.exec(SCHEMA);
    await db.exec(mig('20261223170000_admin_stats_series.sql'));
});

afterAll(async () => {
    await db?.close();
});

describe('get_admin_stats_series', () => {
    it('refusée à un artisan et à un visiteur', async () => {
        await expect(seriesAs(PAUL, '3m')).rejects.toThrow(/Accès refusé/);
        await db.exec('SET ROLE anon');
        await expect(db.query(`SELECT public.get_admin_stats_series('3m')`)).rejects.toThrow(/permission denied/);
        await db.exec('RESET ROLE');
    });

    it.each([['30d', 'day', 30], ['3m', 'week', 13], ['12m', 'month', 12]])(
        '%s : un point par %s', async (period, unit, count) => {
            const s = await seriesAs(ADMIN, period);
            expect(s.unit).toBe(unit);
            expect(s.points).toHaveLength(count);
        });

    it('compte la période en cours sans les comptes admin, test et démo', async () => {
        const { points } = await seriesAs(ADMIN, '30d');
        expect(points.at(-1)).toMatchObject({
            total: 2, signups: 1, openers: 2, creators: 1, quotes: 2, invoices: 1, clients: 1,
        });
        expect(points[0]).toMatchObject({ total: 1, signups: 0, creators: 0, quotes: 0 });
    });

    it("ouvertures inconnues (et non zéro) avant le début du suivi", async () => {
        const { points } = await seriesAs(ADMIN, '12m');
        expect(points[0].openers).toBeNull();
        expect(points.at(-1).openers).toBe(2);
    });

    it('période inconnue refusée', async () => {
        await expect(seriesAs(ADMIN, '5y')).rejects.toThrow(/Période inconnue/);
    });
});
