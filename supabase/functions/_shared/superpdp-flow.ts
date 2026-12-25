// Opérations SUPER PDP sur la base : transmission d'une facture, déclaration
// des encaissements, suivi des statuts et réception des factures fournisseurs.
// Partagé par transmit-invoice (bouton de l'appli) et superpdp-sync (cron).

import webpush from 'npm:web-push@3';
import {
  apiRequest, buildEnInvoice, computeLines, getSuperPdpEligibility, mergeStatus, paymentEventBody,
  siretToSiren, statusFromEvent, totalMismatch, EVENT_LABELS,
  type Connection, type SuperPdpConfig,
} from './superpdp.ts';

// deno-lint-ignore no-explicit-any
type Admin = any;
type Row = Record<string, unknown>;

export const SERVICE = 'superpdp';

export const QUOTE_FIELDS = 'id, quote_number, invoice_number, type, is_external, parent_id, user_id, client_id, status, title, date, valid_until, items, include_tva, reverse_charge, vat_on_debits, total_ht, total_tva, total_ttc, paid_at, payment_reported_at, transmission_status, transmission_service, transmission_ref, transmission_rule';

/**
 * SUPER PDP facture chaque envoi et chaque entreprise connectée à Artisan
 * Facile : le service est réservé à la formule Pro (décision du 21/12/2026).
 */
export const PRO_PLANS = ['pro', 'owner'];
export const PRO_REQUIRED_MESSAGE = 'La facture électronique et l’e-reporting via SUPER PDP sont inclus dans la formule Pro.';

export async function hasProPlan(admin: Admin, userId: string): Promise<boolean> {
  const { data } = await admin.from('profiles').select('plan').eq('id', userId).maybeSingle();
  return PRO_PLANS.includes(String(data?.plan ?? ''));
}

export async function loadConnection(admin: Admin, userId: string): Promise<Connection | null> {
  const { data } = await admin.from('superpdp_connections').select('*').eq('user_id', userId).eq('status', 'active').maybeSingle();
  return data ?? null;
}

export interface TransmitOutcome {
  success: boolean;
  reference?: string | null;
  status?: string;
  rule?: string;
  error?: string;
  reason?: string;
  skipped?: boolean;
}

/**
 * Transmet une facture ou un avoir émis : facture électronique (pro avec
 * SIREN) ou e-reporting B2C (particulier). Le document est d'abord
 * « réservé » (statut sending) pour que le cron et le bouton ne l'envoient
 * pas deux fois.
 */
export async function transmitQuote(admin: Admin, cfg: SuperPdpConfig, conn: Connection, quote: Row): Promise<TransmitOutcome> {
  if (quote.transmission_service === SERVICE && quote.transmission_ref && quote.transmission_status !== 'rejected') {
    return { success: true, skipped: true, reference: String(quote.transmission_ref), status: String(quote.transmission_status) };
  }
  const { data: client } = quote.client_id
    ? await admin.from('clients').select('name, type, siren, tva_intracom, address, postal_code, city, email').eq('id', quote.client_id).maybeSingle()
    : { data: null };

  const elig = getSuperPdpEligibility(quote, client);
  if (!elig.eligible) return { success: false, error: elig.message ?? undefined, reason: elig.reason ?? undefined };

  const { data: profile } = await admin.from('profiles')
    .select('siret, company_name, full_name, address, city, postal_code, iban, vat_number').eq('id', quote.user_id).maybeSingle();
  if (!/^\d{9}$/.test(siretToSiren(profile?.siret))) {
    return { success: false, error: 'Renseignez votre SIRET dans Mon entreprise pour pouvoir transmettre.', reason: 'no_seller_siret' };
  }

  let parent: Row | null = null;
  if (quote.type === 'credit_note' && quote.parent_id) {
    const { data } = await admin.from('quotes').select('invoice_number, date').eq('id', quote.parent_id).maybeSingle();
    parent = data ?? null;
  }

  const { invoice, rule, totalWithVat } = buildEnInvoice(quote, client, profile, {
    parent: parent as { invoice_number?: string; date?: string } | null,
    sellerVatNumber: conn.seller_vat_number,
  });
  const gap = totalMismatch(quote, totalWithVat);
  if (gap != null) {
    return {
      success: false,
      reason: 'total_mismatch',
      error: `Le total recalculé ligne par ligne (${totalWithVat.toFixed(2)} €) ne correspond pas au total du document (${Math.abs(Number(quote.total_ttc)).toFixed(2)} €). Rien n'a été envoyé : vérifiez les lignes et la TVA.`,
    };
  }

  // Réservation : seul un document jamais transmis ou rejeté peut partir.
  const { data: claimed } = await admin.from('quotes')
    .update({ transmission_status: 'sending', transmission_error: null })
    .eq('id', quote.id)
    .or('transmission_status.is.null,transmission_status.eq.rejected')
    .select('id').maybeSingle();
  if (!claimed) return { success: true, skipped: true, status: String(quote.transmission_status ?? 'sending') };

  try {
    const xml = await apiRequest(admin, cfg, conn, '/invoices/convert?from=en16931&to=ubl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/xml' },
      body: JSON.stringify(invoice),
    });
    const params = new URLSearchParams({ external_id: String(quote.id).slice(0, 64), processing_rule: rule });
    const created = await apiRequest(admin, cfg, conn, `/invoices?${params}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/xml' },
      body: typeof xml === 'string' ? xml : String(xml),
    });
    const reference = created?.id != null ? String(created.id) : null;
    let status: string | null = 'sent';
    for (const ev of (Array.isArray(created?.events) ? created.events : [])) status = mergeStatus(status, statusFromEvent(ev?.status_code));
    await admin.from('quotes').update({
      transmission_status: status,
      transmission_service: SERVICE,
      transmission_ref: reference,
      transmission_rule: rule,
      transmitted_at: new Date().toISOString(),
      transmission_error: status === 'rejected' ? 'Refusée par le contrôle de SUPER PDP' : null,
    }).eq('id', quote.id);
    return { success: status !== 'rejected', reference, status: status ?? 'sent', rule };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await admin.from('quotes').update({
      transmission_status: 'rejected',
      transmission_service: SERVICE,
      transmission_rule: rule,
      transmission_error: message,
      transmitted_at: new Date().toISOString(),
    }).eq('id', quote.id);
    return { success: false, error: message, rule };
  }
}

/**
 * Déclare l'encaissement (fr:212) d'une facture transmise et payée. C'est ce
 * qui alimente le e-reporting des paiements (prestations de services, TVA
 * sur les encaissements) et le statut « Encaissée » côté client pro.
 */
export async function reportPayment(admin: Admin, cfg: SuperPdpConfig, conn: Connection, quote: Row): Promise<{ ok: boolean; error?: string }> {
  if (quote.type !== 'invoice' || !quote.paid_at || quote.payment_reported_at) return { ok: true };
  if (quote.transmission_service !== SERVICE || !quote.transmission_ref || quote.transmission_status === 'rejected') return { ok: true };
  try {
    await apiRequest(admin, cfg, conn, '/invoice_events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(paymentEventBody(Number(quote.transmission_ref), String(quote.paid_at), computeLines(quote).groups)),
    });
    await admin.from('quotes').update({ payment_reported_at: new Date().toISOString() }).eq('id', quote.id);
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Facture encore en traitement chez SUPER PDP : nouvel essai au prochain
    // passage du cron. Paiement déjà déclaré : on le note pour ne plus réessayer.
    if (/already|déjà/i.test(message)) {
      await admin.from('quotes').update({ payment_reported_at: new Date().toISOString() }).eq('id', quote.id);
      return { ok: true };
    }
    return { ok: false, error: message };
  }
}

/** Relit les nouveaux événements et met à jour les statuts des documents. */
export async function syncEvents(admin: Admin, cfg: SuperPdpConfig, conn: Connection): Promise<number> {
  let after = Number(conn.last_event_id ?? 0);
  let count = 0;
  for (let page = 0; page < 10; page++) {
    const res = await apiRequest(admin, cfg, conn, `/invoice_events?starting_after_id=${after}&limit=100`);
    const events = Array.isArray(res?.data) ? res.data : [];
    for (const ev of events) {
      after = Math.max(after, Number(ev.id) || 0);
      count++;
      const next = statusFromEvent(ev.status_code);
      const label = EVENT_LABELS[String(ev.status_code)] ?? String(ev.status_code);

      const { data: quote } = await admin.from('quotes')
        .select('id, transmission_status')
        .eq('user_id', conn.user_id).eq('transmission_service', SERVICE).eq('transmission_ref', String(ev.invoice_id))
        .maybeSingle();
      if (quote && next) {
        const merged = mergeStatus(quote.transmission_status, next);
        if (merged !== quote.transmission_status) {
          await admin.from('quotes').update({
            transmission_status: merged,
            transmission_error: merged === 'rejected' ? [label, ev.status_text].filter(Boolean).join(' : ') : null,
          }).eq('id', quote.id);
        }
        continue;
      }
      // Statut renvoyé par un fournisseur sur une facture reçue : rien à faire
      // de plus que la tracer (nos propres réponses partent de l'appli).
    }
    if (!res?.has_after || events.length === 0) break;
  }
  await admin.from('superpdp_connections').update({ last_event_id: after }).eq('user_id', conn.user_id);
  return count;
}

const num = (v: unknown): number | null => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** Champs de received_invoices tirés d'une facture EN 16931 reçue. */
export function receivedRowFromInvoice(userId: string, inv: Row): Row {
  const en = (inv.en_invoice ?? {}) as Row;
  const seller = (en.seller ?? {}) as Row;
  const totals = (en.totals ?? {}) as Row;
  const legal = (seller.legal_registration_identifier ?? {}) as Row;
  return {
    user_id: userId,
    superpdp_id: Number(inv.id),
    supplier_name: (seller.name as string) ?? (seller.trading_name as string) ?? null,
    supplier_siren: legal.value ? siretToSiren(legal.value) || String(legal.value) : null,
    supplier_tin: (seller.vat_identifier as string) ?? null,
    invoice_number: (en.number as string) ?? null,
    invoice_date: (en.issue_date as string) ?? null,
    due_date: (en.payment_due_date as string) ?? null,
    total_ht: num(totals.total_without_vat),
    total_ttc: num(totals.total_with_vat),
    currency: (en.currency_code as string) ?? 'EUR',
    status: 'new',
    raw_payload: { source: SERVICE, id: inv.id, created_at: inv.created_at, processing_rule: inv.processing_rule },
  };
}

/** Récupère les nouvelles factures fournisseurs, avec leur PDF lisible. */
export async function syncReceived(admin: Admin, cfg: SuperPdpConfig, conn: Connection): Promise<number> {
  let after = Number(conn.last_invoice_id ?? 0);
  let count = 0;
  for (let page = 0; page < 5; page++) {
    const res = await apiRequest(admin, cfg, conn, `/invoices?direction=in&starting_after_id=${after}&limit=50`);
    const list = Array.isArray(res?.data) ? res.data : [];
    for (const item of list) {
      after = Math.max(after, Number(item.id) || 0);
      const inv = item.en_invoice ? item : await apiRequest(admin, cfg, conn, `/invoices/${item.id}`);
      const row = receivedRowFromInvoice(conn.user_id, inv);
      const { data: saved, error } = await admin.from('received_invoices')
        .upsert(row, { onConflict: 'superpdp_id', ignoreDuplicates: true })
        .select('id').maybeSingle();
      if (error) { console.error('[superpdp] facture reçue', item.id, error.message); continue; }
      if (!saved) continue; // déjà connue
      count++;
      await storeReceivedPdf(admin, cfg, conn, saved.id, Number(item.id));
      await notifyReceived(admin, conn.user_id, row, saved.id).catch((e) => console.error('[superpdp] notification', e));
    }
    if (!res?.has_after || list.length === 0) break;
  }
  await admin.from('superpdp_connections').update({ last_invoice_id: after }).eq('user_id', conn.user_id);
  return count;
}

export async function storeReceivedPdf(admin: Admin, cfg: SuperPdpConfig, conn: Connection, rowId: string, superpdpId: number): Promise<string | null> {
  try {
    const res: Response = await apiRequest(admin, cfg, conn, `/invoices/${superpdpId}?format=factur-x`, { headers: { Accept: 'application/pdf' }, raw: true });
    const bytes = new Uint8Array(await res.arrayBuffer());
    const path = `${conn.user_id}/${rowId}.pdf`;
    const { error } = await admin.storage.from('received-invoices').upload(path, bytes, { contentType: 'application/pdf', upsert: true });
    if (error) throw new Error(error.message);
    await admin.from('received_invoices').update({ pdf_path: path }).eq('id', rowId);
    return path;
  } catch (err) {
    console.error('[superpdp] PDF facture reçue', superpdpId, err instanceof Error ? err.message : err);
    return null;
  }
}

async function notifyReceived(admin: Admin, userId: string, row: Row, rowId: string): Promise<void> {
  const supplier = (row.supplier_name as string) || 'Un fournisseur';
  const amount = row.total_ttc != null ? `${Number(row.total_ttc).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €` : null;
  const title = `Facture reçue — ${supplier}`;
  const body = [row.invoice_number ? `N° ${row.invoice_number}` : null, amount].filter(Boolean).join(' · ') || 'Nouvelle facture fournisseur';

  const pub = Deno.env.get('VAPID_PUBLIC_KEY');
  const priv = Deno.env.get('VAPID_PRIVATE_KEY');
  if (pub && priv) {
    webpush.setVapidDetails('mailto:admin@artisanfacile.fr', pub, priv);
    const { data: subs } = await admin.from('push_subscriptions').select('endpoint, p256dh, auth').eq('user_id', userId);
    for (const sub of subs ?? []) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({ title, body, url: '/app/received-invoices', tag: `received-invoice-${rowId}` }),
        );
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 410 || code === 404) await admin.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      }
    }
  }
  await fetch(`https://ntfy.sh/artisan-facile-${userId}`, {
    method: 'POST', body, headers: { Title: title, Priority: 'high', Tags: 'inbox_tray,euro' },
  }).catch(() => undefined);
}

/**
 * Réponse de l'artisan à une facture reçue : prise en charge (fr:204),
 * approuvée (fr:205), refusée (fr:210, motif obligatoire) ou payée (fr:212).
 */
export async function sendLifecycle(
  admin: Admin, cfg: SuperPdpConfig, conn: Connection, superpdpId: number, code: 'fr:204' | 'fr:205' | 'fr:210' | 'fr:212', reason?: string,
): Promise<void> {
  const body: Row = { invoice_id: superpdpId, status_code: code };
  if (code === 'fr:210') {
    // Un refus exige un code motif (liste AFNOR XP Z12-012) : « AUTRE », avec
    // le motif saisi par l'artisan en note pour le fournisseur.
    body.details = [{
      reason: 'AUTRE',
      ...(reason ? { notes: [{ subject: 'Motif du refus', contents: [{ content: reason.slice(0, 500) }] }] } : {}),
    }];
  }
  await apiRequest(admin, cfg, conn, '/invoice_events', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}
