// Comparateur de prix web (formule Pro) : « Chercher moins cher » sur un
// article de la bibliothèque de prix qui a une référence fabricant.
//
// Une recherche lancée par l'artisan, quelques fiches lues, rien d'aspiré en
// masse. Le relevé est partagé 48 h entre tous les artisans (même référence)
// et le prix d'achat de l'article ne change jamais ici : l'artisan valide
// lui-même dans l'appli. Règles et méthode : _shared/priceCompare.ts.
//
// Secrets : DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD (identifiants API, pas ceux
// du compte) ; PRICE_COMPARE_MONTHLY_LIMIT (optionnel, 200 par défaut).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, corsPreflight, json, requireUser } from '../_shared/http.ts';
import { enforceRateLimit, rateLimitResponse } from '../_shared/rate-limit.ts';
import {
    applyRules, BLOCKER_MESSAGES, compareBlocker, DEFAULT_MONTHLY_LIMIT, extractProduct, hostOf,
    isExcludedHost, isFresh, isLot, normalizeRef, pageMatchesRef, productLinksFromSearch,
    VENDOR_SEARCHES, MIN_SOURCES, type CompareResult, type Offer,
} from '../_shared/priceCompare.ts';

const DATAFORSEO = 'https://api.dataforseo.com/v3';
const LOCATION = { location_code: 2250, language_code: 'fr' }; // France, français
const PAGE_TIMEOUT_MS = 10_000;
const MAX_GOOGLE_PAGES = 10;
// Le secours Google Shopping passe par deux tâches en file : on borne
// l'attente pour rester loin des 150 s de Supabase.
const SHOPPING_BUDGET_MS = 60_000;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function monthlyLimit(): number {
    const raw = Number(Deno.env.get('PRICE_COMPARE_MONTHLY_LIMIT'));
    return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : DEFAULT_MONTHLY_LIMIT;
}

function dataForSeoAuth(): string | null {
    const login = Deno.env.get('DATAFORSEO_LOGIN');
    const password = Deno.env.get('DATAFORSEO_PASSWORD');
    return login && password ? 'Basic ' + btoa(`${login}:${password}`) : null;
}

// deno-lint-ignore no-explicit-any
async function dfs(auth: string, path: string, body?: unknown): Promise<any> {
    const res = await fetch(`${DATAFORSEO}/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (data?.status_code !== 20000) throw new Error(`DataForSEO ${data?.status_code ?? res.status} ${data?.status_message ?? ''}`.trim());
    return data;
}

async function fetchPage(url: string): Promise<{ url: string; html: string } | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
    try {
        const res = await fetch(url, {
            headers: { 'User-Agent': UA, 'Accept-Language': 'fr-FR,fr;q=0.9', Accept: 'text/html' },
            redirect: 'follow',
            signal: controller.signal,
        });
        if (!res.ok) return null;
        return { url: res.url || url, html: (await res.text()).slice(0, 1_500_000) };
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/** Lit une fiche et en tire une offre si elle porte bien la référence. */
async function offerFromPage(url: string, reference: string, sellerHint?: string): Promise<Offer | null> {
    const page = await fetchPage(url);
    if (!page) return null;
    const product = extractProduct(page.html);
    if (product.price == null || !pageMatchesRef(product, page.url, reference)) return null;
    if (isLot(`${product.title ?? ''} ${product.name ?? ''}`)) return null;
    const host = hostOf(page.url);
    return {
        seller: sellerHint || host,
        host,
        url: page.url,
        price: product.price,
        in_stock: product.in_stock ?? null,
        source: 'page',
    };
}

/** Étape 1 : recherche Google classique, puis lecture des fiches trouvées. */
async function offersFromGoogle(auth: string, reference: string, keyword: string): Promise<Offer[]> {
    const data = await dfs(auth, 'serp/google/organic/live/advanced', [{ ...LOCATION, keyword, depth: 30 }]);
    // deno-lint-ignore no-explicit-any
    const items: any[] = data.tasks?.[0]?.result?.[0]?.items ?? [];
    const targets = items
        .filter((i) => i.type === 'organic' && typeof i.url === 'string' && !isLot(i.description) && !isExcludedHost(String(i.breadcrumb ?? i.url)))
        .slice(0, MAX_GOOGLE_PAGES);
    const offers = await Promise.all(targets.map((i) => offerFromPage(i.url, reference, i.website_name)));
    return offers.filter((o): o is Offer => o !== null);
}

/** Étape 2 : recherche interne des vendeurs qui la servent en HTML. */
async function offersFromVendors(reference: string): Promise<Offer[]> {
    const perVendor = await Promise.all(VENDOR_SEARCHES.map(async (vendor) => {
        const searchUrl = vendor.url.replace('REF', encodeURIComponent(reference));
        const page = await fetchPage(searchUrl);
        if (!page) return [];
        // Recherche redirigée directement sur la fiche.
        if (!/recherche|search/i.test(page.url)) {
            const product = extractProduct(page.html);
            if (product.price != null && pageMatchesRef(product, page.url, reference) && !isLot(product.title)) {
                return [{ seller: vendor.name, host: hostOf(page.url), url: page.url, price: product.price, in_stock: product.in_stock ?? null, source: 'page' as const }];
            }
            return [];
        }
        const links = productLinksFromSearch(page.html, page.url, reference, 3);
        const offers = await Promise.all(links.map((l) => offerFromPage(l, reference, vendor.name)));
        return offers.filter((o): o is Offer => o !== null);
    }));
    return perVendor.flat();
}

// deno-lint-ignore no-explicit-any
async function waitTask(auth: string, path: string, id: string, deadline: number): Promise<any[] | null> {
    while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 4000));
        try {
            const data = await fetch(`${DATAFORSEO}/${path}/task_get/advanced/${id}`, { headers: { Authorization: auth } }).then((r) => r.json());
            const task = data?.tasks?.[0];
            if (task?.status_code === 20000) return task.result?.[0]?.items ?? [];
            if (task?.status_code && ![40601, 40602].includes(task.status_code)) return null; // erreur définitive
        } catch { /* on réessaie jusqu'à l'échéance */ }
    }
    return null;
}

/** Étape 3 (secours) : la liste des vendeurs de la fiche Google Shopping. */
async function offersFromShopping(auth: string, reference: string, keyword: string): Promise<Offer[]> {
    const deadline = Date.now() + SHOPPING_BUDGET_MS;
    const key = normalizeRef(reference);
    const posted = await dfs(auth, 'merchant/google/products/task_post', [{ ...LOCATION, keyword, priority: 2 }]);
    const productsTask = posted.tasks?.[0]?.id;
    if (!productsTask) return [];
    const products = await waitTask(auth, 'merchant/google/products', productsTask, deadline);
    const product = (products ?? []).find((p) => p.product_id && normalizeRef(p.title).includes(key) && !isLot(p.title));
    if (!product) return [];
    const sellersPosted = await dfs(auth, 'merchant/google/sellers/task_post', [{ ...LOCATION, product_id: product.product_id, priority: 2 }]);
    const sellersTask = sellersPosted.tasks?.[0]?.id;
    if (!sellersTask) return [];
    const sellers = await waitTask(auth, 'merchant/google/sellers', sellersTask, deadline);
    return (sellers ?? [])
        .filter((s) => Number(s.base_price) > 0)
        .map((s) => {
            const url = String(s.url ?? (s.domain ? `https://${s.domain}` : ''));
            return {
                seller: String(s.seller_name ?? s.domain ?? 'Vendeur'),
                host: String(s.domain ?? hostOf(url)).replace(/^www\./, ''),
                url,
                price: Number(s.base_price),
                shipping: s.shipping_price != null ? Number(s.shipping_price) : null,
                in_stock: s.product_availability ? /in_stock/i.test(String(s.product_availability)) : null,
                source: 'shopping' as const,
            };
        });
}

async function compare(reference: string, keyword: string): Promise<CompareResult> {
    const auth = dataForSeoAuth();
    if (!auth) throw new Error('DataForSEO non configuré');
    const [google, vendors] = await Promise.all([
        offersFromGoogle(auth, reference, keyword).catch((e) => {
            console.warn(`price-compare: recherche Google en échec — ${(e as Error).message}`);
            return [] as Offer[];
        }),
        offersFromVendors(reference),
    ]);
    let result = applyRules(reference, [...google, ...vendors]);
    if (result.sources < MIN_SOURCES) {
        const shopping = await offersFromShopping(auth, reference, keyword).catch((e) => {
            console.warn(`price-compare: secours Shopping en échec — ${(e as Error).message}`);
            return [] as Offer[];
        });
        if (shopping.length) result = applyRules(reference, [...google, ...vendors, ...shopping]);
    }
    return result;
}

/** Mot-clé de recherche : la référence, plus le premier mot de la désignation. */
function searchKeyword(reference: string, description: string | null): string {
    const first = String(description ?? '').trim().split(/\s+/)[0] ?? '';
    return /^[a-zà-ÿ]{4,}$/i.test(first) ? `${reference} ${first}` : reference;
}

function webCheck(result: CompareResult) {
    return {
        status: result.status,
        sources: result.sources,
        best_price: result.best?.price ?? null,
        best_seller: result.best?.seller ?? null,
        best_url: result.best?.url ?? null,
        min_price: result.min_price,
        max_price: result.max_price,
        checked_at: result.checked_at,
    };
}

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return corsPreflight();
    try {
        const auth = await requireUser(req);
        if (auth.response) return auth.response;
        const { user, supabase } = auth;

        const rl = await enforceRateLimit('price-compare', user.id, 30, 3600);
        if (!rl.allowed) return rateLimitResponse(rl, corsHeaders);

        const { item_id: itemId } = await req.json().catch(() => ({}));
        if (!itemId) return json({ error: 'Article manquant' }, 400);

        const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
        // Formule lue avec le rôle de service : elle fait foi, l'artisan ne peut pas la modifier.
        const [{ data: profile }, { data: item }] = await Promise.all([
            admin.from('profiles').select('plan, trade').eq('id', user.id).maybeSingle(),
            supabase.from('price_library').select('id, description, reference, buying_price, supplier').eq('id', itemId).maybeSingle(),
        ]);
        if (!item) return json({ error: 'Article introuvable' }, 404);

        const blocker = compareBlocker(profile?.plan, profile?.trade, item.reference);
        if (blocker) return json({ error: BLOCKER_MESSAGES[blocker], code: blocker }, 403);

        const reference = String(item.reference).trim();
        const refKey = normalizeRef(reference);

        // Relevé partagé encore frais : gratuit, ne compte pas dans le plafond.
        const { data: cached } = await admin.from('price_compare_cache').select('result, checked_at').eq('ref_key', refKey).maybeSingle();
        let result: CompareResult;
        let fromCache = false;
        if (cached && isFresh(cached.checked_at)) {
            result = cached.result as CompareResult;
            fromCache = true;
        } else {
            if (profile?.plan !== 'owner') {
                const { data: claimed, error: claimError } = await supabase.rpc('claim_price_compare', {
                    p_month: new Date().toISOString().slice(0, 7),
                    p_limit: monthlyLimit(),
                });
                if (claimError) return json({ error: 'Service momentanément indisponible, réessayez dans un instant.' }, 503);
                if (claimed !== true) {
                    return json({ error: `Vous avez utilisé vos ${monthlyLimit()} recherches de prix du mois. Elles reviennent le 1er du mois.`, code: 'quota' }, 429);
                }
            }
            result = await compare(reference, searchKeyword(reference, item.description));
            await admin.from('price_compare_cache').upsert({ ref_key: refKey, result, checked_at: result.checked_at });
        }

        const check = webCheck(result);
        await supabase.from('price_library').update({ web_check: check }).eq('id', item.id);

        return json({ result, web_check: check, cached: fromCache });
    } catch (err) {
        console.error('price-compare:', (err as Error).message);
        return json({ error: 'La recherche de prix a échoué. Réessayez dans un instant.' }, 500);
    }
});
