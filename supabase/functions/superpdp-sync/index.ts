// Synchronisation SUPER PDP, toutes les 15 minutes (pg_cron, x-cron-secret).
//
// Pour chaque artisan connecté :
//   1. relit les nouveaux statuts des documents envoyés ;
//   2. transmet les factures et avoirs émis depuis la connexion (facture
//      électronique vers un pro, e-reporting B2C pour un particulier), une
//      fois le document stable depuis 15 minutes ;
//   3. déclare les encaissements (fr:212) des factures payées ;
//   4. récupère les factures fournisseurs reçues.
//
// L'appli peut aussi l'appeler avec le JWT de l'artisan ({ } ou
// { action: 'sync_me' }) pour ne synchroniser que son compte.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeadersWith, corsPreflight, json, requireUser } from '../_shared/http.ts';
import { APP_URL } from '../_shared/app-url.ts';
import { getSuperPdpConfig, type Connection, type SuperPdpConfig } from '../_shared/superpdp.ts';
import { hasProPlan, PRO_PLANS, PRO_REQUIRED_MESSAGE, QUOTE_FIELDS, reportPayment, syncEvents, syncReceived, transmitQuote } from '../_shared/superpdp-flow.ts';

const corsHeaders = corsHeadersWith('x-cron-secret');
const SETTLE_MS = 15 * 60 * 1000;
const MAX_PER_RUN = 25;

// deno-lint-ignore no-explicit-any
type Admin = any;

async function syncConnection(admin: Admin, cfg: SuperPdpConfig, conn: Connection) {
  const report = { user_id: conn.user_id, events: 0, transmitted: 0, failed: 0, payments: 0, received: 0, error: null as string | null };
  try {
    report.events = await syncEvents(admin, cfg, conn);

    const settled = new Date(Date.now() - SETTLE_MS).toISOString();
    const since = (conn.connected_at ?? new Date().toISOString()).slice(0, 10);
    const { data: toSend } = await admin.from('quotes').select(QUOTE_FIELDS)
      .eq('user_id', conn.user_id)
      .in('type', ['invoice', 'credit_note'])
      .not('invoice_number', 'is', null)
      .neq('status', 'draft')
      .or('is_external.is.null,is_external.eq.false')
      .is('transmission_status', null)
      .gte('date', since)
      .lt('updated_at', settled)
      .order('date', { ascending: true })
      .limit(MAX_PER_RUN);
    for (const quote of toSend ?? []) {
      const out = await transmitQuote(admin, cfg, conn, quote);
      if (out.skipped) continue;
      // Vente à un particulier datée d'avant le début de l'e-reporting : rien
      // à déclarer. On la marque pour ne plus la reprendre à chaque passage.
      if (out.reason === 'b2c_not_yet') {
        await admin.from('quotes').update({ transmission_status: 'not_required', transmission_service: 'superpdp', transmission_error: null })
          .eq('id', quote.id).is('transmission_status', null);
        continue;
      }
      if (out.success) report.transmitted++;
      else {
        report.failed++;
        // Refus avant tout envoi (SIREN manquant, total incohérent) : on le
        // note sur le document pour que l'artisan le voie et corrige.
        if (out.reason) {
          await admin.from('quotes').update({ transmission_status: 'rejected', transmission_service: 'superpdp', transmission_error: out.error })
            .eq('id', quote.id).is('transmission_status', null);
        }
      }
    }

    const { data: paid } = await admin.from('quotes').select(QUOTE_FIELDS)
      .eq('user_id', conn.user_id)
      .eq('type', 'invoice')
      .eq('transmission_service', 'superpdp')
      .not('transmission_ref', 'is', null)
      .not('paid_at', 'is', null)
      .is('payment_reported_at', null)
      .neq('transmission_status', 'rejected')
      .limit(MAX_PER_RUN);
    for (const quote of paid ?? []) {
      const r = await reportPayment(admin, cfg, conn, quote);
      if (r.ok) report.payments++;
      else console.error('[superpdp-sync] paiement', quote.id, r.error);
    }

    report.received = await syncReceived(admin, cfg, conn);
    await admin.from('superpdp_connections').update({ last_synced_at: new Date().toISOString() }).eq('user_id', conn.user_id);
  } catch (err) {
    report.error = err instanceof Error ? err.message : String(err);
    console.error('[superpdp-sync]', conn.user_id, report.error);
    await admin.from('superpdp_connections').update({ last_error: report.error.slice(0, 500), updated_at: new Date().toISOString() }).eq('user_id', conn.user_id);
  }
  return report;
}

async function secretsMatch(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return corsPreflight(corsHeaders);
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405, corsHeaders);

  const cfg = getSuperPdpConfig(APP_URL);
  if (!cfg) return json({ skipped: 'SUPER PDP non configuré' }, 200, corsHeaders);
  const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');

  const provided = req.headers.get('x-cron-secret') ?? '';
  if (!provided) {
    const auth = await requireUser(req, { headers: corsHeaders });
    if (auth.response) return auth.response;
    const { data: conn } = await admin.from('superpdp_connections').select('*').eq('user_id', auth.user.id).eq('status', 'active').maybeSingle();
    if (!conn) return json({ error: "Aucun compte SUPER PDP n'est connecté." }, 404, corsHeaders);
    if (!(await hasProPlan(admin, auth.user.id))) return json({ error: PRO_REQUIRED_MESSAGE, reason: 'pro_required' }, 403, corsHeaders);
    return json(await syncConnection(admin, cfg, conn), 200, corsHeaders);
  }

  const cronSecret = Deno.env.get('CRON_SECRET');
  let authorized = cronSecret ? await secretsMatch(provided, cronSecret) : false;
  if (!authorized) {
    const { data } = await admin.rpc('superpdp_cron_secret_matches', { p_secret: provided });
    authorized = data === true;
  }
  if (!authorized) return json({ error: 'Non autorisé' }, 401, corsHeaders);

  const { data: conns } = await admin.from('superpdp_connections').select('*').eq('status', 'active');
  // Abonnement Pro terminé : plus aucun envoi facturé, on le signale à l'artisan.
  const { data: pros } = await admin.from('profiles').select('id')
    .in('id', (conns ?? []).map((c: { user_id: string }) => c.user_id)).in('plan', PRO_PLANS);
  const proIds = new Set((pros ?? []).map((p: { id: string }) => p.id));
  const reports = [];
  for (const conn of conns ?? []) {
    if (!proIds.has(conn.user_id)) {
      await admin.from('superpdp_connections').update({ last_error: `${PRO_REQUIRED_MESSAGE} Les envois sont en pause.` }).eq('user_id', conn.user_id);
      continue;
    }
    reports.push(await syncConnection(admin, cfg, conn));
  }
  return json({ connections: reports.length, reports }, 200, corsHeaders);
});
