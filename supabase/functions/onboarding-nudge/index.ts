// Relance d'accueil (J+2) et question à J+7, aux artisans inscrits qui n'ont
// encore créé aucun devis.
//
// Historique : la première version (28 nov.) envoyait un exemple de devis du
// métier à J+2. Treize envois, aucun devis derrière (rapport du 19 déc.) :
// ceux qui créent un devis le font dans l'heure, les autres ne reviennent
// pas sur un exemple. Deuxième version :
//   - J+2 : une question personnelle et courte (« qu'est-ce qui vous a
//     arrêté ? »), réponse par simple réponse au mail, un lien vers le
//     premier devis ; réservée à ceux qui ont ouvert l'application au moins
//     une fois ; pixel d'ouverture comme sur les mails de documents.
//   - J+7 : une seule question ouverte, sans lien, pour comprendre.
//
// Appel : pg_cron une fois par jour (cf. DEPLOYMENT.md), header `x-cron-secret`
// vérifié par la RPC autopilot_cron_secret_matches ou, à défaut, CRON_SECRET.
// `{"dry_run": true}` liste sans envoyer.
//
// Envoi : Resend, depuis l'adresse de la plateforme, réponses vers
// ONBOARDING_REPLY_TO si défini (sinon l'adresse de la plateforme).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeadersWith, corsPreflight, json } from '../_shared/http.ts';
import { escapeHtml, injectTrackingPixel, platformFromAddress, sendViaPlatform } from '../_shared/email.ts';

const corsHeaders = corsHeadersWith('x-cron-secret');

const APP_URL = (Deno.env.get('APP_URL') || 'https://artisanfacile.fr').replace(/^(?!https?:\/\/)/, 'https://').replace(/\/$/, '');

const TRADE_LABELS: Record<string, string> = {
  electricien: 'électricien', plombier: 'plombier', chauffagiste: 'chauffagiste', peintre: 'peintre',
  carreleur: 'carreleur', macon: 'maçon', plaquiste: 'plaquiste', menuisier: 'menuisier',
  charpentier: 'charpentier', paysagiste: 'paysagiste', multiservice: 'artisan multiservice',
};

async function secretsMatch(a: string, b: string): Promise<boolean> {
  const digest = async (v: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
  const [da, db] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < da.length; i++) diff |= da[i] ^ db[i];
  return diff === 0;
}

type Mail = { subject: string; text: string; html: string };

function wrapHtml(paragraphs: string[]): string {
  return `<div style="font-family:-apple-system,system-ui,sans-serif;font-size:15px;line-height:1.55;color:#1f2937">${paragraphs.join('')}</div>`;
}

// J+2 : question courte, lien vers le premier devis.
function buildNudge(trade: string): Mail {
  const label = TRADE_LABELS[trade] || 'artisan';
  const subject = 'Qu\'est-ce qui vous a arrêté ?';
  const text = [
    'Bonjour,',
    '',
    `Vous avez ouvert Artisan Facile il y a deux jours, et vous n'avez pas encore fait de devis. En tant que ${label}, vous en avez sûrement un en attente.`,
    '',
    'Une question, une seule : qu\'est-ce qui vous a arrêté ? Un champ pas clair, un doute sur les mentions légales, pas le temps ? Répondez à ce mail en une ligne, je lis tout.',
    '',
    `Et si c'est juste le moment : ${APP_URL}/app/devis/new (le client se crée au passage, le brouillon s'enregistre tout seul).`,
    '',
    'Denis, Artisan Facile',
  ].join('\n');
  const html = wrapHtml([
    '<p>Bonjour,</p>',
    `<p>Vous avez ouvert Artisan Facile il y a deux jours, et vous n'avez pas encore fait de devis. En tant que ${escapeHtml(label)}, vous en avez sûrement un en attente.</p>`,
    '<p><strong>Une question, une seule : qu\'est-ce qui vous a arrêté ?</strong> Un champ pas clair, un doute sur les mentions légales, pas le temps ? Répondez à ce mail en une ligne, je lis tout.</p>',
    `<p>Et si c'est juste le moment : <a href="${APP_URL}/app/devis/new" style="color:#2563eb">faire mon premier devis</a> (le client se crée au passage, le brouillon s'enregistre tout seul).</p>`,
    '<p>Denis, Artisan Facile</p>',
  ]);
  return { subject, text, html };
}

// J+7 : une seule question ouverte, sans lien.
function buildFollowup(): Mail {
  const subject = 'Une seule question';
  const text = [
    'Bonjour,',
    '',
    'Vous avez créé un compte Artisan Facile il y a une semaine et vous ne vous en servez pas. C\'est votre droit, et ça m\'intéresse.',
    '',
    'Qu\'est-ce qui vous aurait fait rester ? Un autre logiciel, un prix, une fonction qui manque, le temps ? Une ligne en réponse à ce mail suffit.',
    '',
    'Merci, et bonne continuation dans tous les cas.',
    'Denis, Artisan Facile',
  ].join('\n');
  const html = wrapHtml([
    '<p>Bonjour,</p>',
    '<p>Vous avez créé un compte Artisan Facile il y a une semaine et vous ne vous en servez pas. C\'est votre droit, et ça m\'intéresse.</p>',
    '<p><strong>Qu\'est-ce qui vous aurait fait rester ?</strong> Un autre logiciel, un prix, une fonction qui manque, le temps ? Une ligne en réponse à ce mail suffit.</p>',
    '<p>Merci, et bonne continuation dans tous les cas.<br>Denis, Artisan Facile</p>',
  ]);
  return { subject, text, html };
}

type Candidate = { id: string; email: string; trade: string | null };
type Outcome = { user: string; kind: string; status: string };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return corsPreflight(corsHeaders);
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405);

  const provided = req.headers.get('x-cron-secret') ?? '';
  if (!provided) return json({ error: 'Non autorisé' }, 401);
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');

  let authorized = false;
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (cronSecret) authorized = await secretsMatch(provided, cronSecret);
  if (!authorized) {
    const { data } = await admin.rpc('autopilot_cron_secret_matches', { p_secret: provided });
    authorized = data === true;
  }
  if (!authorized) return json({ error: 'Non autorisé' }, 401);

  const body = await req.json().catch(() => ({}));
  const dryRun = body?.dry_run === true;

  const resendKey = Deno.env.get('RESEND_API_KEY');
  if (!resendKey && !dryRun) return json({ error: 'RESEND_API_KEY manquant' }, 503);
  const replyTo = Deno.env.get('ONBOARDING_REPLY_TO') || platformFromAddress();

  const results: Outcome[] = [];

  const sendTo = async (c: Candidate, kind: 'nudge' | 'followup', mail: Mail, column: string) => {
    const tag = c.id.slice(0, 8);
    if (dryRun) { results.push({ user: tag, kind, status: 'dry_run' }); return; }
    try {
      // Pixel d'ouverture : même mécanisme que les mails de documents
      // (email_sends + track-email-open). Le destinataire est l'artisan.
      let html = mail.html;
      const { data: sendRow } = await admin
        .from('email_sends')
        .insert({ user_id: c.id, recipient_email: c.email, subject: `[${kind}] ${mail.subject}` })
        .select('tracking_token')
        .single();
      if (sendRow?.tracking_token) {
        html = injectTrackingPixel(html, `${supabaseUrl}/functions/v1/track-email-open?t=${sendRow.tracking_token}`);
      }
      await sendViaPlatform({
        apiKey: resendKey!,
        displayName: 'Denis, Artisan Facile',
        replyTo,
        to: [c.email],
        subject: mail.subject,
        text: mail.text,
        html,
      });
      await admin.from('profiles').update({ [column]: new Date().toISOString() }).eq('id', c.id);
      results.push({ user: tag, kind, status: 'sent' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[onboarding-nudge] ${kind} ${tag} : ${message}`);
      results.push({ user: tag, kind, status: `error: ${message.slice(0, 120)}` });
    }
  };

  const { data: nudges, error: e1 } = await admin.rpc('onboarding_nudge_candidates');
  if (e1) return json({ error: e1.message }, 500);
  for (const c of (nudges || []) as Candidate[]) {
    await sendTo(c, 'nudge', buildNudge(c.trade || 'general'), 'onboarding_nudge_sent_at');
  }

  const { data: followups, error: e2 } = await admin.rpc('onboarding_followup_candidates');
  if (e2) return json({ error: e2.message, results }, 500);
  for (const c of (followups || []) as Candidate[]) {
    await sendTo(c, 'followup', buildFollowup(), 'onboarding_followup_sent_at');
  }

  return json({ count: results.length, results });
});
