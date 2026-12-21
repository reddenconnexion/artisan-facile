// Connexion de l'entreprise de l'artisan à SUPER PDP (plateforme agréée).
//
// Appelée par l'appli avec le JWT de l'artisan, corps JSON { action, ... } :
//   - start      → { url } : page d'autorisation SUPER PDP (SIREN prérempli)
//   - callback   → { code, state } reçus au retour : échange du code, lecture
//                  de l'entreprise, enregistrement des jetons dans le Vault
//   - status     → état de la connexion (sans aucun secret)
//   - settings   → { vat_regime, seller_vat_number } : régime de TVA déclaré
//                  à SUPER PDP (rythme du e-reporting) et n° de TVA vendeur
//   - disconnect → révoque les jetons et supprime la connexion
//
// Secrets : SUPERPDP_CLIENT_ID, SUPERPDP_CLIENT_SECRET (application OAuth
// Artisan Facile chez SUPER PDP), SUPERPDP_SANDBOX=true pour le bac à sable.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsPreflight, json, requireUser } from '../_shared/http.ts';
import { APP_URL } from '../_shared/app-url.ts';
import {
  apiRequest, buildAuthorizeUrl, exchangeCode, getSuperPdpConfig, revokeToken,
  signState, siretToSiren, storeNewTokens, verifyState, type Connection,
} from '../_shared/superpdp.ts';
import { hasProPlan, PRO_REQUIRED_MESSAGE } from '../_shared/superpdp-flow.ts';

const VAT_REGIMES = ['vat_exemption', 'monthly', 'quarterly', 'simplified'];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return corsPreflight();
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405);

  const auth = await requireUser(req);
  if (auth.response) return auth.response;
  const { user } = auth;

  const cfg = getSuperPdpConfig(APP_URL);
  const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  const sandbox = Deno.env.get('SUPERPDP_SANDBOX') === 'true';
  const body = await req.json().catch(() => ({}));
  const action = String(body?.action ?? '');

  const loadConnection = async (): Promise<Connection | null> => {
    const { data } = await admin.from('superpdp_connections').select('*').eq('user_id', user.id).maybeSingle();
    return data ?? null;
  };

  try {
    if (action === 'status') {
      const conn = await loadConnection();
      return json({
        available: !!cfg,
        connected: !!conn && conn.status !== 'revoked',
        connection: conn ? {
          status: conn.status,
          company_name: conn.company_name,
          company_number: conn.company_number,
          env: conn.env,
          vat_regime: conn.vat_regime,
          seller_vat_number: conn.seller_vat_number,
          connected_at: conn.connected_at,
          last_synced_at: conn.last_synced_at ?? null,
          last_error: conn.last_error ?? null,
        } : null,
      });
    }

    if (!cfg) return json({ error: "La connexion à SUPER PDP n'est pas encore ouverte." }, 503);

    // Chaque entreprise connectée est facturée (vérification d'identité) :
    // connexion réservée aux abonnés Pro.
    if ((action === 'start' || action === 'callback') && !(await hasProPlan(admin, user.id))) {
      return json({ error: PRO_REQUIRED_MESSAGE, reason: 'pro_required' }, 403);
    }

    if (action === 'start') {
      const { data: profile } = await admin.from('profiles').select('siret, professional_email').eq('id', user.id).maybeSingle();
      const siren = siretToSiren(profile?.siret);
      if (!sandbox && !/^\d{9}$/.test(siren)) {
        return json({ error: "Renseignez d'abord votre SIRET dans Mon entreprise." }, 400);
      }
      const state = await signState(user.id, cfg.clientSecret);
      const url = buildAuthorizeUrl(cfg, state, {
        siren,
        email: profile?.professional_email || user.email,
        sandbox,
      });
      return json({ url });
    }

    if (action === 'callback') {
      const code = String(body?.code ?? '');
      const stateUser = await verifyState(String(body?.state ?? ''), cfg.clientSecret);
      if (!code || stateUser !== user.id) {
        return json({ error: 'Lien de connexion expiré ou invalide : relancez la connexion depuis votre profil.' }, 400);
      }
      const tokens = await exchangeCode(cfg, code);
      const existing = await loadConnection();

      // Jetons d'abord, connexion ensuite : getAccessToken lit le Vault.
      const secretId = await storeNewTokens(admin, user.id, tokens);
      const draft: Connection = {
        user_id: user.id, company_id: 0, tokens_secret_id: secretId, token_version: 0, status: 'active',
      };
      const company = await apiRequest(admin, cfg, draft, '/companies/me');
      const companyNumber = String(company?.number ?? company?.company_number ?? '');

      const { data: profile } = await admin.from('profiles').select('siret').eq('id', user.id).maybeSingle();
      const siren = siretToSiren(profile?.siret);
      if (!sandbox && siren && companyNumber && companyNumber !== siren) {
        await revokeToken(cfg, tokens.refresh_token);
        await admin.rpc('vault_delete_secret', { p_secret_id: secretId });
        return json({ error: `Le compte SUPER PDP choisi est celui du SIREN ${companyNumber}, pas du vôtre (${siren}).` }, 400);
      }

      const row = {
        user_id: user.id,
        company_id: Number(company?.id),
        company_name: company?.formal_name ?? company?.name ?? null,
        company_number: companyNumber || null,
        env: sandbox ? 'sandbox' : 'production',
        vat_regime: company?.vat_regime ?? null,
        tokens_secret_id: secretId,
        token_version: (existing?.token_version ?? 0) + 1,
        status: 'active',
        last_error: null,
        connected_at: existing?.status === 'active' ? existing.connected_at : new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      const { error } = await admin.from('superpdp_connections').upsert(row, { onConflict: 'user_id' });
      if (error) throw new Error(error.message);
      // Inscription à l'annuaire (réception des factures fournisseurs) sous
      // le SIREN de l'artisan. Déjà inscrit ailleurs (B2BRouter) : SUPER PDP
      // renvoie une erreur, que l'on garde pour l'afficher sans bloquer.
      let directory: { ok: boolean; error?: string } = { ok: true };
      try {
        const connected: Connection = { ...draft, company_id: row.company_id, token_version: row.token_version };
        await apiRequest(admin, cfg, connected, '/directory_entries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sandbox
            ? { directory: 'peppol', identifier: `0225:${companyNumber}` }
            : { directory: 'ppf', identifier: companyNumber, effective_date: new Date().toISOString().slice(0, 10) }),
        });
        await admin.from('profiles').update({ b2b_receiver_status: 'registered' }).eq('id', user.id);
      } catch (err) {
        directory = { ok: false, error: err instanceof Error ? err.message : String(err) };
        await admin.from('superpdp_connections').update({ last_error: `Annuaire : ${directory.error}`.slice(0, 500) }).eq('user_id', user.id);
      }
      if (existing?.tokens_secret_id && existing.tokens_secret_id !== secretId) {
        await admin.rpc('vault_delete_secret', { p_secret_id: existing.tokens_secret_id });
      }
      return json({ ok: true, company_name: row.company_name, vat_regime: row.vat_regime, directory });
    }

    const conn = await loadConnection();
    if (!conn) return json({ error: "Aucun compte SUPER PDP n'est connecté." }, 404);

    if (action === 'settings') {
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (body?.vat_regime !== undefined) {
        if (!VAT_REGIMES.includes(body.vat_regime)) return json({ error: 'Régime de TVA inconnu.' }, 400);
        await apiRequest(admin, cfg, conn, '/companies', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ vat_regime: body.vat_regime }),
        });
        patch.vat_regime = body.vat_regime;
      }
      if (body?.seller_vat_number !== undefined) {
        const vat = String(body.seller_vat_number ?? '').replace(/\s+/g, '').toUpperCase();
        if (vat && !/^FR[0-9A-Z]{2}\d{9}$/.test(vat)) return json({ error: 'N° de TVA intracommunautaire invalide (FR + 11 caractères).' }, 400);
        patch.seller_vat_number = vat || null;
      }
      await admin.from('superpdp_connections').update(patch).eq('user_id', user.id);
      return json({ ok: true });
    }

    if (action === 'disconnect') {
      const { data: raw } = await admin.rpc('vault_read_secret', { p_secret_id: conn.tokens_secret_id });
      try {
        const t = JSON.parse(raw ?? '{}');
        if (t.refresh_token) await revokeToken(cfg, t.refresh_token);
      } catch { /* jetons illisibles : on supprime quand même */ }
      if (conn.tokens_secret_id) await admin.rpc('vault_delete_secret', { p_secret_id: conn.tokens_secret_id });
      await admin.from('superpdp_connections').delete().eq('user_id', user.id);
      return json({ ok: true });
    }

    return json({ error: 'Action inconnue' }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('superpdp-connect', action, message);
    return json({ error: message }, 502);
  }
});
