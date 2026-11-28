// Relance d'accueil à J+2 : un e-mail aux artisans inscrits depuis 2 à 7 jours
// qui n'ont encore créé aucun devis, avec un exemple concret de leur métier.
//
// Pourquoi : 71 % des inscrits n'utilisaient l'application qu'un seul jour et
// ne revenaient jamais (rapport UX de novembre 2026). Un rappel court, le
// lendemain ou le surlendemain, au moment où ils ont un devis à faire, est le
// levier le moins coûteux.
//
// Appel : pg_cron une fois par jour (cf. DEPLOYMENT.md), header `x-cron-secret`
// vérifié par la RPC autopilot_cron_secret_matches (même secret que le pilote
// automatique) ou, à défaut, CRON_SECRET. Un seul envoi par compte
// (profiles.onboarding_nudge_sent_at). `{"dry_run": true}` liste sans envoyer.
//
// Envoi : Resend, depuis l'adresse de la plateforme, réponses vers
// ONBOARDING_REPLY_TO si défini (sinon l'adresse de la plateforme).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeadersWith, corsPreflight, json } from '../_shared/http.ts';
import { escapeHtml, platformFromAddress, sendViaPlatform } from '../_shared/email.ts';

const corsHeaders = corsHeadersWith('x-cron-secret');

const APP_URL = (Deno.env.get('APP_URL') || 'https://artisanfacile.fr').replace(/\/$/, '');

// Exemples par métier : le même esprit que src/constants/aiExamples.js.
const EXAMPLES: Record<string, { label: string; prompt: string; lines: string[] }> = {
  electricien: { label: 'électricien', prompt: 'Remplacement du tableau électrique, 12 circuits, maison des années 80.', lines: ['Dépose de l\'ancien tableau', 'Tableau 3 rangées, 2 différentiels 30 mA', '12 disjoncteurs', 'Mise en service et Consuel'] },
  plombier: { label: 'plombier', prompt: 'Remplacement d\'un chauffe-eau 200 L, groupe de sécurité HS.', lines: ['Dépose de l\'ancien ballon', 'Chauffe-eau 200 L', 'Groupe de sécurité', 'Mise en eau et contrôle'] },
  chauffagiste: { label: 'chauffagiste', prompt: 'Entretien chaudière gaz et remplacement du vase d\'expansion.', lines: ['Entretien et contrôle de combustion', 'Vase d\'expansion 12 L', 'Attestation d\'entretien'] },
  peintre: { label: 'peintre', prompt: 'Peinture d\'un salon de 24 m², murs et plafond, deux couches.', lines: ['Protection et rebouchage', 'Sous-couche', 'Deux couches de finition', 'Nettoyage'] },
  carreleur: { label: 'carreleur', prompt: 'Pose de carrelage 60×60 dans une cuisine de 15 m².', lines: ['Ragréage', 'Fourniture carrelage', 'Pose et colle flex', 'Joints et plinthes'] },
  macon: { label: 'maçon', prompt: 'Ouverture d\'une porte dans un mur porteur, linteau béton.', lines: ['Étaiement', 'Ouverture 1,00 × 2,10 m', 'Linteau béton armé', 'Reprise des enduits'] },
  plaquiste: { label: 'plaquiste', prompt: 'Doublage d\'un mur de 18 m² avec isolant 100 mm.', lines: ['Ossature et isolant', 'Plaques BA13', 'Bandes et enduit'] },
  menuisier: { label: 'menuisier', prompt: 'Remplacement de 3 fenêtres PVC double vitrage.', lines: ['Dépose totale', '3 fenêtres PVC', 'Pose et calfeutrement'] },
  charpentier: { label: 'charpentier', prompt: 'Remplacement de 6 chevrons et reprise de la couverture sur 8 m².', lines: ['Dépose des tuiles', '6 chevrons', 'Écran sous-toiture', 'Repose'] },
  paysagiste: { label: 'paysagiste', prompt: 'Pose de gazon synthétique sur 40 m² avec bordures.', lines: ['Décaissement', 'Géotextile et sable', 'Gazon 40 m²', 'Bordures'] },
  multiservice: { label: 'artisan multiservice', prompt: 'Montage d\'une cuisine en kit, 8 éléments.', lines: ['Montage des meubles', 'Plan de travail', 'Raccordement évier et plaque'] },
  general: { label: 'artisan', prompt: 'Remplacement de 3 prises de courant dans un salon.', lines: ['Déplacement', 'Dépose des prises', '3 prises 2P+T', 'Essais'] },
};

async function secretsMatch(a: string, b: string): Promise<boolean> {
  const digest = async (v: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
  const [da, db] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < da.length; i++) diff |= da[i] ^ db[i];
  return diff === 0;
}

function buildEmail(trade: string) {
  const ex = EXAMPLES[trade] || EXAMPLES.general;
  const subject = 'Votre premier devis en 2 minutes';
  const text = [
    'Bonjour,',
    '',
    `Vous avez créé votre compte Artisan Facile il y a deux jours. Le plus simple pour voir ce que l'appli vous apporte : faire un vrai devis, celui que vous avez en tête en ce moment.`,
    '',
    `Dictez ou tapez une phrase, par exemple pour un ${ex.label} :`,
    `« ${ex.prompt} »`,
    '',
    `L'appli propose les lignes (${ex.lines.join(', ')}), vous ajustez les prix, et le PDF est prêt. Le client se crée au passage, en trois champs.`,
    '',
    `Créer mon premier devis : ${APP_URL}/app/devis/new`,
    '',
    'Une question, un blocage ? Répondez simplement à ce mail.',
    '',
    'Bonne journée,',
    'Artisan Facile',
  ].join('\n');
  const html = `
<p>Bonjour,</p>
<p>Vous avez créé votre compte Artisan Facile il y a deux jours. Le plus simple pour voir ce que l'appli vous apporte : faire un vrai devis, celui que vous avez en tête en ce moment.</p>
<p>Dictez ou tapez une phrase, par exemple pour un ${escapeHtml(ex.label)} :<br><em>« ${escapeHtml(ex.prompt)} »</em></p>
<p>L'appli propose les lignes (${escapeHtml(ex.lines.join(', '))}), vous ajustez les prix, et le PDF est prêt. Le client se crée au passage, en trois champs.</p>
<p><a href="${APP_URL}/app/devis/new" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Créer mon premier devis</a></p>
<p>Une question, un blocage ? Répondez simplement à ce mail.</p>
<p>Bonne journée,<br>Artisan Facile</p>`;
  return { subject, text, html };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return corsPreflight(corsHeaders);
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405);

  const provided = req.headers.get('x-cron-secret') ?? '';
  if (!provided) return json({ error: 'Non autorisé' }, 401);
  const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');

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

  // Candidats : inscrits il y a 2 à 7 jours, e-mail confirmé, pas de devis,
  // jamais relancés. Les comptes de test et de démo sont exclus.
  const { data: candidates, error } = await admin.rpc('onboarding_nudge_candidates');
  if (error) return json({ error: error.message }, 500);

  const results: Array<{ user: string; trade: string; status: string }> = [];
  for (const c of (candidates || []) as Array<{ id: string; email: string; trade: string | null }>) {
    const trade = c.trade || 'general';
    const tag = c.id.slice(0, 8);
    if (dryRun) { results.push({ user: tag, trade, status: 'dry_run' }); continue; }
    try {
      const { subject, text, html } = buildEmail(trade);
      await sendViaPlatform({
        apiKey: resendKey!,
        displayName: 'Artisan Facile',
        replyTo: Deno.env.get('ONBOARDING_REPLY_TO') || platformFromAddress(),
        to: [c.email],
        subject,
        text,
        html,
      });
      await admin.from('profiles').update({ onboarding_nudge_sent_at: new Date().toISOString() }).eq('id', c.id);
      results.push({ user: tag, trade, status: 'sent' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[onboarding-nudge] ${tag} : ${message}`);
      results.push({ user: tag, trade, status: `error: ${message.slice(0, 120)}` });
    }
  }

  return json({ count: results.length, results });
});
