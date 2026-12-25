// Client SUPER PDP (plateforme agréée) : connexion OAuth de chaque artisan,
// jetons dans le Vault, construction des factures EN 16931 et suivi des
// statuts.
//
// Chaque artisan relie SON entreprise (son SIREN) à Artisan Facile par OAuth :
// les factures et le e-reporting B2C partent ainsi sous son propre numéro, ce
// que le compte B2BRouter unique ne permettait pas.
//
// Les fonctions pures (buildEnInvoice, statusFromEvent, etc.) sont testées par
// vitest depuis src/utils/superpdpShared.test.js : elles ne doivent pas
// dépendre de Deno.

export const SUPERPDP_API = 'https://api.superpdp.tech';
export const SUPERPDP_API_BASE = `${SUPERPDP_API}/v1.beta`;

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface SuperPdpConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

const env = (name: string): string => {
  // deno-lint-ignore no-explicit-any
  const d = (globalThis as any).Deno;
  return d?.env?.get?.(name)?.trim?.() ?? '';
};

/**
 * Lit SUPERPDP_CLIENT_ID / SUPERPDP_CLIENT_SECRET. Sans eux, SUPER PDP est
 * inactif et l'appli garde l'ancien circuit B2BRouter.
 */
export function getSuperPdpConfig(appUrl: string): SuperPdpConfig | null {
  const clientId = env('SUPERPDP_CLIENT_ID');
  const clientSecret = env('SUPERPDP_CLIENT_SECRET');
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, redirectUri: `${appUrl}/app/superpdp/callback` };
}

// ---------------------------------------------------------------------------
// OAuth : état signé et URL d'autorisation
// ---------------------------------------------------------------------------

const enc = new TextEncoder();

const toB64Url = (bytes: Uint8Array): string => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return toB64Url(new Uint8Array(sig));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const STATE_TTL_MS = 30 * 60 * 1000;

/**
 * État OAuth « userId.horodatage.nonce.signature ». Signé avec le secret
 * client : pas besoin de table pour retrouver qui a lancé la connexion, et un
 * état ne peut pas être forgé pour rattacher l'entreprise d'un autre.
 */
export async function signState(userId: string, secret: string, now = Date.now()): Promise<string> {
  const nonce = toB64Url(crypto.getRandomValues(new Uint8Array(12)));
  const payload = `${userId}.${now}.${nonce}`;
  return `${payload}.${await hmac(secret, payload)}`;
}

/** Renvoie l'id utilisateur si l'état est authentique et récent, sinon null. */
export async function verifyState(state: string, secret: string, now = Date.now()): Promise<string | null> {
  const parts = String(state ?? '').split('.');
  if (parts.length !== 4) return null;
  const [userId, ts, nonce, sig] = parts;
  const expected = await hmac(secret, `${userId}.${ts}.${nonce}`);
  if (!constantTimeEqual(sig, expected)) return null;
  const age = now - Number(ts);
  if (!Number.isFinite(age) || age < 0 || age > STATE_TTL_MS) return null;
  return userId;
}

export interface AuthorizeOptions {
  siren?: string | null;
  email?: string | null;
  sandbox?: boolean;
}

export function buildAuthorizeUrl(cfg: SuperPdpConfig, state: string, opts: AuthorizeOptions = {}): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    state,
    superpdp_send_and_receive: 'any',
  });
  if (opts.email) params.set('login_hint', opts.email);
  if (opts.sandbox) {
    params.set('superpdp_company_number_scheme', 'sandbox');
  } else if (opts.siren && /^\d{9}$/.test(opts.siren)) {
    params.set('superpdp_company_number_scheme', 'fr_siren');
    params.set('superpdp_company_number', opts.siren);
  }
  return `${SUPERPDP_API}/oauth2/authorize?${params.toString()}`;
}

export interface TokenSet {
  access_token: string;
  refresh_token: string;
  expires_at: number; // ms epoch
}

/** Appel POST /oauth2/token (échange du code ou rafraîchissement). */
export async function tokenRequest(cfg: SuperPdpConfig, form: Record<string, string>): Promise<TokenSet> {
  const res = await fetch(`${SUPERPDP_API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...form }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    const err = new Error(`SUPER PDP OAuth ${res.status} : ${data?.error_description || data?.error || 'réponse invalide'}`);
    (err as Error & { code?: string }).code = data?.error;
    throw err;
  }
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + (Number(data.expires_in) || 1800) * 1000,
  };
}

export const exchangeCode = (cfg: SuperPdpConfig, code: string) =>
  tokenRequest(cfg, { grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri });

export const refreshTokens = (cfg: SuperPdpConfig, refreshToken: string) =>
  tokenRequest(cfg, { grant_type: 'refresh_token', refresh_token: refreshToken });

export async function revokeToken(cfg: SuperPdpConfig, token: string): Promise<void> {
  await fetch(`${SUPERPDP_API}/oauth2/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, token }).toString(),
  }).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Jetons dans le Vault et appels API
// ---------------------------------------------------------------------------

// deno-lint-ignore no-explicit-any
type Admin = any;

export interface Connection {
  user_id: string;
  company_id: number;
  tokens_secret_id: string | null;
  token_version: number;
  status: string;
  env?: string;
  seller_vat_number?: string | null;
  vat_regime?: string | null;
  company_number?: string | null;
  company_name?: string | null;
  last_event_id?: number;
  last_invoice_id?: number;
  connected_at?: string;
  last_synced_at?: string | null;
  last_error?: string | null;
}

async function readTokens(admin: Admin, secretId: string | null): Promise<TokenSet | null> {
  if (!secretId) return null;
  const { data, error } = await admin.rpc('vault_read_secret', { p_secret_id: secretId });
  if (error || !data) return null;
  try { return JSON.parse(data) as TokenSet; } catch { return null; }
}

export async function storeNewTokens(admin: Admin, userId: string, tokens: TokenSet): Promise<string> {
  const { data, error } = await admin.rpc('vault_create_secret', {
    p_secret: JSON.stringify(tokens),
    p_name: `superpdp_tokens_${userId}_${Date.now()}`,
  });
  if (error || !data) throw new Error(`Vault : ${error?.message ?? 'création impossible'}`);
  return data as string;
}

const REFRESH_MARGIN_MS = 2 * 60 * 1000;

/**
 * Jeton d'accès valide pour la connexion. Le jeton de rafraîchissement
 * change à chaque usage : deux appels simultanés (cron + bouton) ne doivent
 * pas le consommer deux fois. On verrouille par token_version : seul celui
 * qui incrémente la version enregistre les nouveaux jetons, l'autre relit.
 */
export async function getAccessToken(admin: Admin, cfg: SuperPdpConfig, conn: Connection): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const tokens = await readTokens(admin, conn.tokens_secret_id);
    if (!tokens) throw new Error('Connexion SUPER PDP sans jetons : reconnectez votre compte.');
    if (tokens.expires_at - Date.now() > REFRESH_MARGIN_MS) return tokens.access_token;

    let fresh: TokenSet;
    try {
      fresh = await refreshTokens(cfg, tokens.refresh_token);
    } catch (err) {
      // Un autre appel a pu rafraîchir entre-temps : on relit une fois.
      if ((err as { code?: string }).code === 'invalid_grant' && attempt === 0) {
        const { data } = await admin.from('superpdp_connections').select('*').eq('user_id', conn.user_id).maybeSingle();
        if (data) { conn = data; continue; }
      }
      await admin.from('superpdp_connections')
        .update({ status: 'error', last_error: (err as Error).message, updated_at: new Date().toISOString() })
        .eq('user_id', conn.user_id);
      throw err;
    }

    const { data: claimed } = await admin.from('superpdp_connections')
      .update({ token_version: conn.token_version + 1, status: 'active', last_error: null, updated_at: new Date().toISOString() })
      .eq('user_id', conn.user_id).eq('token_version', conn.token_version)
      .select('token_version').maybeSingle();
    if (claimed) {
      await admin.rpc('vault_update_secret', { p_secret_id: conn.tokens_secret_id, p_secret: JSON.stringify(fresh) });
      conn.token_version = claimed.token_version;
    }
    return fresh.access_token;
  }
  throw new Error('Jeton SUPER PDP indisponible.');
}

export class SuperPdpError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown, message: string) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** Message lisible depuis une réponse d'erreur SUPER PDP (validation incluse). */
export function errorMessage(status: number, body: unknown): string {
  const b = (body ?? {}) as Record<string, unknown>;
  const details = Array.isArray(b.details) ? b.details : Array.isArray(b.errors) ? b.errors : [];
  const lines = details.slice(0, 3).map((d) => {
    const o = (d ?? {}) as Record<string, unknown>;
    return [o.rule ?? o.code, o.message ?? o.description].filter(Boolean).join(' : ');
  }).filter(Boolean);
  const head = (b.message ?? b.error ?? b.title ?? `HTTP ${status}`) as string;
  return [String(head), ...lines].join(' — ').slice(0, 500);
}

export async function apiRequest(
  admin: Admin,
  cfg: SuperPdpConfig,
  conn: Connection,
  path: string,
  init: RequestInit & { raw?: boolean } = {},
  // deno-lint-ignore no-explicit-any
): Promise<any> {
  const token = await getAccessToken(admin, cfg, conn);
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  const res = await fetch(`${SUPERPDP_API_BASE}${path}`, { ...init, headers });
  if (init.raw && res.ok) return res;
  const text = await res.text();
  let body: unknown = text;
  try { body = text ? JSON.parse(text) : null; } catch { /* texte brut */ }
  if (!res.ok) throw new SuperPdpError(res.status, body, `SUPER PDP ${path.split('?')[0]} : ${errorMessage(res.status, body)}`);
  return body;
}

// ---------------------------------------------------------------------------
// Construction de la facture EN 16931 (format JSON SUPER PDP « en_invoice »)
// ---------------------------------------------------------------------------

export const normalizeSiren = (v: unknown): string => String(v ?? '').replace(/\D/g, '');
export const siretToSiren = (v: unknown): string => normalizeSiren(v).slice(0, 9);
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const money = (n: number) => r2(n).toFixed(2);
const qty = (n: number) => String(Math.round(n * 10000) / 10000);

export const VAT_EXEMPTION_REASON = 'TVA non applicable, art. 293 B du CGI';
/** Mention obligatoire du sous-traitant du bâtiment. */
export const REVERSE_CHARGE_REASON = 'Autoliquidation, art. 283-2 nonies du CGI';

export const LEGAL_PAYMENT_NOTES: Record<string, string>[] = [
  { subject_code: 'PMD', note: "Pénalités de retard : tout retard de paiement donne lieu à des pénalités au taux de 10 % annuel, exigibles le jour suivant la date d'échéance." },
  { subject_code: 'PMT', note: 'Pour les clients professionnels, indemnité forfaitaire de 40 € pour frais de recouvrement en cas de retard de paiement (art. L441-10 du Code de commerce).' },
  { subject_code: 'AAB', note: 'Pas d’escompte pour paiement anticipé.' },
];

const isoDate = (d: unknown): string => {
  const parsed = typeof d === 'string' && d ? new Date(d) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString().slice(0, 10) : parsed.toISOString().slice(0, 10);
};

/** Particulier (e-reporting B2C) ou professionnel français (facture B2B). */
export function transmissionRule(client: Record<string, unknown> | null | undefined): 'B2C' | 'B2B' {
  if (!client) return 'B2C';
  if (client.type === 'individual') return 'B2C';
  return /^\d{9}$/.test(siretToSiren(client.siren)) ? 'B2B' : 'B2C';
}

export interface Eligibility { eligible: boolean; reason: string | null; message: string | null }

/**
 * Début de l'e-reporting des ventes aux particuliers pour les PME et micro-
 * entreprises. Avant cette date, une vente B2C n'est pas déclarée (chaque
 * envoi est facturé par SUPER PDP et n'apporte rien à l'artisan).
 */
export const B2C_REPORTING_START = '2027-09-01';
export const B2C_NOT_YET_MESSAGE = "L'e-reporting des ventes aux particuliers démarre le 1er septembre 2027 : cette vente n'a pas à être déclarée.";

/**
 * Avec SUPER PDP, toute facture émise part : en facture électronique vers un
 * pro identifié par son SIREN, sinon en e-reporting B2C. Seuls un pro sans
 * SIREN et les documents non émis restent bloqués.
 */
export function getSuperPdpEligibility(
  doc: Record<string, unknown> | null | undefined,
  client: Record<string, unknown> | null | undefined,
): Eligibility {
  if (!doc || !['invoice', 'credit_note'].includes(String(doc.type))) {
    return { eligible: false, reason: 'not_document', message: 'Seules les factures et les avoirs se transmettent.' };
  }
  if (doc.is_external) {
    return { eligible: false, reason: 'external', message: "Document importé d'un autre outil : transmettez-le depuis cet outil." };
  }
  if (!doc.invoice_number) {
    return { eligible: false, reason: 'not_issued', message: "Émettez d'abord le document (attribution du numéro légal) avant de le transmettre." };
  }
  if (!client) {
    return { eligible: false, reason: 'no_client', message: 'Aucun client rattaché à ce document.' };
  }
  if (client.type && client.type !== 'individual' && !/^\d{9}$/.test(siretToSiren(client.siren))) {
    return { eligible: false, reason: 'no_siren', message: 'Renseignez le SIREN (9 chiffres) de ce client professionnel dans sa fiche pour pouvoir transmettre.' };
  }
  if (transmissionRule(client) === 'B2C' && String(doc.date ?? new Date().toISOString()).slice(0, 10) < B2C_REPORTING_START) {
    return { eligible: false, reason: 'b2c_not_yet', message: B2C_NOT_YET_MESSAGE };
  }
  return { eligible: true, reason: null, message: null };
}

/** Facture d'acompte (type 386) : repérée comme dans l'appli, par son titre. */
export const isDepositInvoice = (quote: Record<string, unknown>): boolean =>
  quote.type === 'invoice' && /acompte/i.test(String(quote.title ?? ''));

export interface BuildOptions {
  /** Facture rectifiée par un avoir : numéro et date. */
  parent?: { invoice_number?: string | null; date?: string | null } | null;
  /** N° de TVA intracommunautaire du vendeur, s'il en a un. */
  sellerVatNumber?: string | null;
}

interface Line { description: string; quantity: number; price: number; rate: number; category: string }

/** Autoliquidation (sous-traitance BTP) : assujetti, mais TVA due par le client. */
export const isReverseCharge = (quote: Record<string, unknown>): boolean =>
  quote.include_tva !== false && quote.reverse_charge === true;

const vatCategoryFor = (rate: number, includeTva: boolean, reverseCharge: boolean): string => {
  if (!includeTva) return 'E';
  if (reverseCharge) return 'AE';
  return rate === 0 ? 'Z' : 'S';
};

export interface VatGroup { category: string; rate: number; base: number; tax: number }

/**
 * Lignes facturables (sections et options non retenues écartées) et
 * ventilation par (catégorie, taux). Un avoir est redressé en positif.
 */
export function computeLines(quote: Record<string, unknown>): { lines: Line[]; groups: VatGroup[] } {
  const isCreditNote = quote.type === 'credit_note';
  const sign = isCreditNote ? -1 : 1;
  const includeTva = quote.include_tva !== false;
  const reverseCharge = isReverseCharge(quote);
  const items = (Array.isArray(quote.items) ? quote.items : []) as Record<string, unknown>[];
  const billable = items.filter((it) => it.type !== 'section' && !it.is_optional);
  const lines: Line[] = (billable.length > 0 ? billable : [{
    description: (quote.title as string) || (isCreditNote ? 'Avoir' : 'Prestation'),
    quantity: 1,
    price: Number(quote.total_ht) || 0,
  }]).map((it, i) => {
    const rate = includeTva && !reverseCharge ? (it.tva_rate != null && it.tva_rate !== '' ? Number(it.tva_rate) : 20) : 0;
    let quantity = Number(it.quantity) || 0;
    let price = sign * (Number(it.price) || 0);
    // BR-27 : le prix unitaire ne peut pas être négatif. Une ligne de
    // déduction (acompte, remise) passe en quantité négative.
    if (price < 0) { price = -price; quantity = -quantity; }
    return {
      description: String(it.description || `Ligne ${i + 1}`).slice(0, 500),
      quantity,
      price,
      rate,
      category: vatCategoryFor(rate, includeTva, reverseCharge),
    };
  }).filter((l) => l.quantity !== 0 || l.price !== 0);

  const map = new Map<string, VatGroup>();
  for (const l of lines) {
    const key = `${l.category}|${l.rate}`;
    const g = map.get(key) ?? { category: l.category, rate: l.rate, base: 0, tax: 0 };
    g.base = r2(g.base + r2(l.quantity * l.price));
    map.set(key, g);
  }
  const groups = [...map.values()].map((g) => ({ ...g, tax: r2(g.base * g.rate / 100) }));
  return { lines, groups };
}

/**
 * Facture au format JSON EN 16931 de SUPER PDP, convertie ensuite en UBL par
 * POST /invoices/convert. Les montants de l'avoir (stockés négatifs chez
 * nous) sont redressés : un avoir 381 porte des montants positifs.
 */
export function buildEnInvoice(
  quote: Record<string, unknown>,
  client: Record<string, unknown> | null,
  profile: Record<string, unknown> | null,
  opts: BuildOptions = {},
): { invoice: Record<string, unknown>; rule: 'B2C' | 'B2B'; totalWithVat: number } {
  const isCreditNote = quote.type === 'credit_note';
  const includeTva = quote.include_tva !== false;
  const rule = transmissionRule(client);

  const { lines, groups } = computeLines(quote);
  const sumLines = r2(lines.reduce((acc, l) => acc + r2(l.quantity * l.price), 0));
  const breakdown = groups.map((g) => {
    const entry: Record<string, unknown> = {
      vat_category_taxable_amount: money(g.base),
      vat_category_tax_amount: money(g.tax),
      vat_category_code: g.category,
      vat_identifier: 'VAT',
      vat_category_rate: String(g.rate),
    };
    if (g.category === 'E') {
      entry.vat_exemption_reason = VAT_EXEMPTION_REASON;
      entry.vat_exemption_reason_code = 'VATEX-FR-FRANCHISE';
    } else if (g.category === 'AE') {
      entry.vat_exemption_reason = REVERSE_CHARGE_REASON;
      entry.vat_exemption_reason_code = 'VATEX-EU-AE';
    }
    return { entry, tax: g.tax };
  });
  const totalVat = r2(breakdown.reduce((s, b) => s + b.tax, 0));
  const totalWithVat = r2(sumLines + totalVat);

  // Vendeur
  const sellerSiren = siretToSiren(profile?.siret);
  const seller: Record<string, unknown> = {
    name: (profile?.company_name as string) || (profile?.full_name as string) || 'Entreprise',
    legal_registration_identifier: { value: sellerSiren, scheme: '0002' },
    electronic_address: { value: sellerSiren, scheme: '0225' },
    postal_address: {
      address_line1: (profile?.address as string) || undefined,
      city: (profile?.city as string) || undefined,
      post_code: (profile?.postal_code as string) || undefined,
      country_code: 'FR',
    },
  };
  const vat = String(opts.sellerVatNumber || profile?.vat_number || '').replace(/\s+/g, '').toUpperCase();
  if (/^FR[0-9A-Z]{2}\d{9}$/.test(vat)) seller.vat_identifier = vat;
  else seller.tax_registration_identifier = sellerSiren; // BT-32 : accepté par le validateur (BR-E-02)

  // Acheteur
  const buyer: Record<string, unknown> = {
    name: (client?.name as string) || 'Client',
    postal_address: {
      address_line1: (client?.address as string) || undefined,
      city: (client?.city as string) || undefined,
      post_code: (client?.postal_code as string) || undefined,
      country_code: 'FR',
    },
  };
  const buyerSiren = siretToSiren(client?.siren);
  const buyerEmail = String(client?.email ?? '').trim();
  if (rule === 'B2B') {
    buyer.legal_registration_identifier = { value: buyerSiren, scheme: '0002' };
    buyer.electronic_address = { value: buyerSiren, scheme: '0225' };
    if (client?.tva_intracom) buyer.vat_identifier = String(client.tva_intracom).replace(/\s+/g, '').toUpperCase();
  } else {
    // BR-FR-12 : une adresse électronique acheteur est exigée, même pour un
    // particulier. L'e-mail (schéma EM) est accepté ; à défaut, un identifiant
    // neutre propre à la facture.
    buyer.electronic_address = buyerEmail
      ? { value: buyerEmail, scheme: 'EM' }
      : { value: `client-${String(quote.client_id ?? quote.id)}@particulier.invalid`, scheme: 'EM' };
  }
  if (buyerEmail) buyer.contact = { email_address: buyerEmail };

  const notes: Record<string, string>[] = [];
  if (rule === 'B2C') notes.push({ subject_code: 'BAR', note: 'B2C' });
  if (!includeTva) notes.push({ subject_code: 'AAI', note: VAT_EXEMPTION_REASON });
  if (isReverseCharge(quote)) notes.push({ subject_code: 'AAI', note: REVERSE_CHARGE_REASON });
  else if (quote.vat_on_debits && includeTva) notes.push({ subject_code: 'AAI', note: "Option pour le paiement de la TVA d'après les débits" });
  // BR-FR-05 : pénalités de retard, frais de recouvrement et escompte sont
  // obligatoires dans les notes (mêmes mentions que le PDF).
  notes.push(...LEGAL_PAYMENT_NOTES);

  const iban = String(profile?.iban ?? '').replace(/\s+/g, '').toUpperCase();
  const payment: Record<string, unknown> = iban
    ? { payment_means_type_code: '58', credit_transfers: [{ payment_account_identifier: { value: iban, scheme: 'IBAN' }, payment_account_name: seller.name }] }
    : { payment_means_type_code: '20' };

  const typeCode = isCreditNote ? 381 : isDepositInvoice(quote) ? 386 : 380;
  const issueDate = isoDate(quote.date);

  const invoice: Record<string, unknown> = {
    number: String(quote.invoice_number || quote.quote_number || quote.id),
    issue_date: issueDate,
    type_code: typeCode,
    currency_code: 'EUR',
    // Sans échéance, la facture est payable à réception, comme l'indique le PDF.
    ...(isCreditNote ? {} : { payment_due_date: quote.valid_until ? isoDate(quote.valid_until) : issueDate }),
    notes,
    process_control: { business_process_type: 'S1', specification_identifier: 'urn:cen.eu:en16931:2017' },
    seller,
    buyer,
    delivery_information: { delivery_date: issueDate },
    payment_instructions: payment,
    totals: {
      sum_invoice_lines_amount: money(sumLines),
      total_without_vat: money(sumLines),
      total_vat_amount: { value: money(totalVat), currency_code: 'EUR' },
      total_with_vat: money(totalWithVat),
      amount_due_for_payment: money(totalWithVat),
    },
    vat_break_down: breakdown.map((b) => b.entry),
    lines: lines.map((l, i) => ({
      identifier: String(i + 1),
      invoiced_quantity: qty(l.quantity),
      invoiced_quantity_code: 'C62',
      net_amount: money(l.quantity * l.price),
      price_details: { item_net_price: money(l.price) },
      vat_information: { invoiced_item_vat_category_code: l.category, invoiced_item_vat_rate: String(l.rate) },
      item_information: { name: l.description },
    })),
  };
  if (isCreditNote && opts.parent?.invoice_number) {
    invoice.preceding_invoice_references = [{
      reference: opts.parent.invoice_number,
      ...(opts.parent.date ? { issue_date: isoDate(opts.parent.date) } : {}),
    }];
  }
  return { invoice: stripUndefined(invoice) as Record<string, unknown>, rule, totalWithVat };
}

function stripUndefined(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripUndefined);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) if (val !== undefined) out[k] = stripUndefined(val);
    return out;
  }
  return v;
}

/** Écart entre le total recalculé et le total TTC enregistré (au centime près). */
export function totalMismatch(quote: Record<string, unknown>, totalWithVat: number): number | null {
  const expected = Math.abs(Number(quote.total_ttc) || 0);
  if (!expected) return null;
  const diff = Math.abs(Math.abs(totalWithVat) - expected);
  return diff > 0.05 ? r2(diff) : null;
}

// ---------------------------------------------------------------------------
// Statuts et paiements
// ---------------------------------------------------------------------------

const REJECTED = new Set(['api:invalid', 'api:rejected', 'fr:210', 'fr:213', 'fr:501', 'ppf:flow-1-rejected']);
const ACKNOWLEDGED = new Set([
  'fr:202', 'fr:203', 'fr:204', 'fr:205', 'fr:209', 'fr:212',
  'api:received', 'api:acknowledged', 'api:accepted', 'ppf:flow-1-response-ok', 'ppf:flow-1-ack',
]);
const SENT = new Set(['api:uploaded', 'api:validated', 'api:sent', 'fr:200', 'fr:201', 'ppf:flow-1']);

/** Statut de transmission de l'appli (sent / acknowledged / rejected) d'un événement. */
export function statusFromEvent(code: unknown): 'sent' | 'acknowledged' | 'rejected' | null {
  const c = String(code ?? '').toLowerCase();
  if (REJECTED.has(c)) return 'rejected';
  if (ACKNOWLEDGED.has(c)) return 'acknowledged';
  if (SENT.has(c)) return 'sent';
  return null;
}

const RANK: Record<string, number> = { sent: 1, acknowledged: 2, rejected: 3 };

/** Un statut n'est jamais rétrogradé (un vieil événement « envoyé » arrivé tard). */
export function mergeStatus(current: string | null | undefined, next: string | null): string | null {
  if (!next) return current ?? null;
  if (!current || !(current in RANK)) return next;
  return RANK[next] >= RANK[current] ? next : current;
}

/** Libellé court en français d'un code d'événement, pour l'historique. */
export const EVENT_LABELS: Record<string, string> = {
  'api:uploaded': 'Déposée', 'api:invalid': 'Refusée par le contrôle', 'api:validated': 'Contrôlée',
  'api:sent': 'Envoyée', 'api:rejected': 'Rejetée', 'fr:200': 'Déposée', 'fr:201': 'Émise',
  'fr:202': 'Reçue', 'fr:203': 'Mise à disposition', 'fr:204': 'Prise en charge', 'fr:205': 'Approuvée',
  'fr:207': 'En litige', 'fr:210': 'Refusée', 'fr:212': 'Encaissée', 'fr:213': 'Rejetée', 'fr:501': 'Irrecevable',
};

/**
 * Corps de l'événement « Encaissée » (fr:212). Le PPF exige, par taux de
 * TVA, le montant encaissé TTC (MDT-215) et le taux (MDT-224) : testé au bac
 * à sable le 20/12/2026. Sans ventilation, SUPER PDP retient le total de la
 * facture à la date du jour.
 */
export function paymentEventBody(invoiceId: number, paidAt: string, groups?: VatGroup[] | null): Record<string, unknown> {
  const body: Record<string, unknown> = { invoice_id: invoiceId, status_code: 'fr:212' };
  const shares = (groups ?? []).filter((g) => r2(g.base + g.tax) !== 0);
  if (shares.length > 0) {
    body.details = [{
      reported_data: shares.map((g) => ({
        type_code: 'MEN',
        amount: money(g.base + g.tax),
        currency_code: 'EUR',
        value_percent: String(g.rate),
        date: isoDate(paidAt),
      })),
    }];
  }
  return body;
}
