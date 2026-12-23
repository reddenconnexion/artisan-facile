// Règles du comparateur de prix web (fonction Pro « Chercher moins cher »).
// Fichier sans dépendance Deno : les tests Vitest l'importent tel quel
// (src/utils/priceCompare.test.js).
//
// Méthode retenue après les essais du 20/12/2026 (étude « Comparateur de prix
// web pour le plan Pro ») :
//   1. une recherche Google classique sur la référence (DataForSEO), qui donne
//      l'adresse des fiches produit chez les vendeurs ;
//   2. la recherche interne de quelques vendeurs qui la servent en HTML ;
//   3. la lecture du prix sur chaque fiche (données structurées JSON-LD que
//      les sites publient pour Google) : seule la fiche fait foi ;
//   4. en secours, la liste des vendeurs Google Shopping (DataForSEO).
// Les annonces Shopping ne sont visibles d'aucune API : elles sont absentes.

/** Le comparateur est une fonction du plan Pro. */
export const PRICE_COMPARE_PLANS = ['pro', 'owner'];

/**
 * Métiers ouverts. Phase 1 : électricité seulement (13 références sur 13 au
 * test, contre 1 sur 10 en plomberie). « multiservice » achète surtout de
 * l'électricité. Les autres métiers viendront avec leur liste de vendeurs.
 */
export const PRICE_COMPARE_TRADES = ['electricien', 'multiservice'];

/** Trois vendeurs distincts minimum, sinon le prix n'est pas une référence. */
export const MIN_SOURCES = 3;

/** Un relevé est partagé entre artisans pendant 48 h. */
export const CACHE_TTL_HOURS = 48;

/** Plafond de recherches par compte et par mois (réglable par secret). */
export const DEFAULT_MONTHLY_LIMIT = 200;

/**
 * Vendeurs dont la recherche interne renvoie des résultats en HTML lisible.
 * `REF` est remplacé par la référence. 123elec et elec-fournitures affichent
 * leurs résultats en JavaScript : on ne les atteint que par Google.
 * achat-electrique refuse les serveurs (erreur 500) : absent.
 */
export const VENDOR_SEARCHES: { name: string; url: string }[] = [
    { name: 'Maison Moderne', url: 'https://www.maisonmoderne-electricite.fr/recherche?controller=search&s=REF' },
    { name: 'Elec44', url: 'https://www.elec44.fr/recherche?controller=search&s=REF' },
    { name: 'Elecdistrib', url: 'https://www.elecdistrib.fr/recherche?controller=search&s=REF' },
    { name: 'Materiels-electriques.fr', url: 'https://www.materiels-electriques.fr/recherche?controller=search&s=REF' },
];

/** Places de marché et sites de particuliers : prix non comparables. */
const EXCLUDED_HOSTS = /leboncoin|ebay\.|rakuten|kaufland|aliexpress|wish\.com|vinted/i;

/** Lots, kits et conditionnements multiples. */
const LOT_PATTERN = /\blots?\b|\bx\s?\d{1,3}\b|\b\d{1,3}\s?x\b|\bpack\b|\bkit\b|carton|\bpar\s\d{1,3}\b|\bboite de\b|\bboîte de \d/i;

export interface Offer {
    seller: string;
    host: string;
    url: string;
    price: number;            // TTC, à l'unité
    shipping?: number | null; // port, quand il est connu
    in_stock?: boolean | null;
    source: 'page' | 'shopping';
}

export interface CompareResult {
    status: 'ok' | 'not_enough_sources' | 'not_found';
    reference: string;
    best: Offer | null;
    offers: Offer[];          // retenues, triées par prix
    rejected: { offer: Offer; reason: string }[];
    sources: number;
    min_price: number | null;
    max_price: number | null;
    checked_at: string;
}

/** Référence ramenée à une clé de comparaison : sans espace, point ni tiret. */
export function normalizeRef(ref: string | null | undefined): string {
    return String(ref ?? '').replace(/[\s.\-_/]/g, '').toUpperCase();
}

/** Une référence exploitable : au moins 4 caractères dont un chiffre. */
export function isSearchableRef(ref: string | null | undefined): boolean {
    const key = normalizeRef(ref);
    return key.length >= 4 && key.length <= 30 && /\d/.test(key);
}

export function isLot(text: string | null | undefined): boolean {
    return LOT_PATTERN.test(String(text ?? ''));
}

export function hostOf(url: string): string {
    try {
        return new URL(url).host.replace(/^www\./, '').toLowerCase();
    } catch {
        return '';
    }
}

export function isExcludedHost(url: string): boolean {
    return EXCLUDED_HOSTS.test(hostOf(url));
}

/** « 1 234,50 » → 1234.5 ; tout le reste → null. */
export function parsePrice(raw: unknown): number | null {
    if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
    const text = String(raw ?? '').replace(/\s|\u00a0/g, '');
    if (!text) return null;
    const normalized = /,\d{1,2}$/.test(text) ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
    const n = Number(normalized);
    return Number.isFinite(n) && n > 0 ? n : null;
}

export interface PageData {
    name?: string;
    sku?: string;
    price?: number | null;
    in_stock?: boolean | null;
    title?: string;
}

/**
 * Lit le produit d'une page : données structurées JSON-LD d'abord (ce que
 * les sites publient pour Google), balises meta de prix sinon.
 */
export function extractProduct(html: string): PageData {
    const out: PageData = {};
    const scripts = html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi);
    for (const match of scripts) {
        let data: unknown;
        try {
            data = JSON.parse(match[1].trim());
        } catch {
            continue;
        }
        const walk = (node: unknown): void => {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) {
                node.forEach(walk);
                return;
            }
            const o = node as Record<string, unknown>;
            const type = ([] as unknown[]).concat(o['@type'] ?? []).join(',');
            if (/Product/i.test(type)) {
                out.name ??= typeof o.name === 'string' ? o.name : undefined;
                const sku = o.sku ?? o.mpn;
                out.sku ??= sku != null ? String(sku) : undefined;
            }
            if (/Offer/i.test(type) && out.price == null) {
                const price = parsePrice(o.price ?? o.lowPrice);
                if (price != null) {
                    out.price = price;
                    const availability = String(o.availability ?? '');
                    out.in_stock = availability ? /InStock|LimitedAvailability|OnlineOnly/i.test(availability) : null;
                }
            }
            if (o.offers) walk(o.offers);
            if (o['@graph']) walk(o['@graph']);
        };
        walk(data);
    }
    if (out.price == null) {
        const meta = html.match(/(?:product:price:amount|itemprop=["']price["'])[^>]*content=["']([\d.,]+)/i)
            || html.match(/content=["']([\d.,]+)["'][^>]*(?:product:price:amount|itemprop=["']price["'])/i);
        if (meta) out.price = parsePrice(meta[1]);
    }
    const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    if (title) out.title = decodeEntities(title.trim()).slice(0, 160);
    return out;
}

function decodeEntities(text: string): string {
    return text
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ');
}

/** La page parle-t-elle bien de cette référence (titre, nom, SKU ou adresse) ? */
export function pageMatchesRef(page: PageData, url: string, ref: string): boolean {
    const key = normalizeRef(ref);
    if (!key) return false;
    return normalizeRef([page.title, page.name, page.sku, url].join(' ')).includes(key);
}

/**
 * Liens de fiches produit trouvés dans une page de résultats de recherche
 * d'un vendeur : d'abord ceux qui portent la référence, puis ceux qui ont
 * la forme d'une fiche (PrestaShop « /123-nom », Magento « .html »).
 */
export function productLinksFromSearch(html: string, pageUrl: string, ref: string, max = 4): string[] {
    const key = normalizeRef(ref);
    let host = '';
    try {
        host = new URL(pageUrl).host;
    } catch {
        return [];
    }
    const links = new Set<string>();
    for (const m of html.matchAll(/href=["']([^"'#]+)["']/gi)) {
        try {
            const abs = new URL(m[1], pageUrl);
            if (abs.host !== host) continue;
            const href = abs.origin + abs.pathname;
            if (/recherche|search|panier|cart|login|compte|account|contact|\/content\/|\/cms|blog|marque|brand|categor|\/c\/|\.(css|js|png|jpe?g|svg|webp|ico|xml)$/i.test(href)) continue;
            links.add(href);
        } catch { /* lien illisible */ }
    }
    const all = [...links];
    const withRef = all.filter((h) => normalizeRef(h).includes(key));
    const productLike = all.filter((h) => /\.html$/i.test(h) || /\/\d+-[a-z0-9-]+/i.test(h));
    return [...new Set([...withRef, ...productLike])].slice(0, max);
}

/**
 * Applique les règles de la skill veille-tarifs aux offres relevées :
 * référence exacte, pas de lot, un seul prix par vendeur (le plus bas),
 * prix isolé plus de 2× sous le suivant écarté, 3 vendeurs minimum.
 */
export function applyRules(reference: string, candidates: Offer[], now = new Date()): CompareResult {
    const rejected: { offer: Offer; reason: string }[] = [];
    const byHost = new Map<string, Offer>();
    for (const offer of candidates) {
        if (!(offer.price > 0)) {
            rejected.push({ offer, reason: 'prix absent' });
            continue;
        }
        if (isExcludedHost(offer.url)) {
            rejected.push({ offer, reason: 'place de marché' });
            continue;
        }
        const host = offer.host || hostOf(offer.url);
        if (!host) continue;
        const current = byHost.get(host);
        if (!current || offer.price < current.price) byHost.set(host, { ...offer, host });
    }
    let offers = [...byHost.values()].sort((a, b) => a.price - b.price);

    // Prix aberrant : plus de 2 fois sous le suivant, sans recoupement.
    while (offers.length >= 2 && offers[0].price * 2 < offers[1].price) {
        rejected.push({ offer: offers[0], reason: 'plus de 2 fois sous le suivant' });
        offers = offers.slice(1);
    }

    const sources = offers.length;
    const status: CompareResult['status'] = sources === 0 ? 'not_found' : sources < MIN_SOURCES ? 'not_enough_sources' : 'ok';
    return {
        status,
        reference,
        best: status === 'ok' ? offers[0] : null,
        offers,
        rejected,
        sources,
        min_price: sources ? offers[0].price : null,
        max_price: sources ? offers[sources - 1].price : null,
        checked_at: now.toISOString(),
    };
}

/** Le relevé en cache est-il encore valable ? */
export function isFresh(checkedAt: string | null | undefined, now = new Date(), ttlHours = CACHE_TTL_HOURS): boolean {
    if (!checkedAt) return false;
    const t = Date.parse(checkedAt);
    return Number.isFinite(t) && now.getTime() - t < ttlHours * 3600 * 1000;
}

/** Écart entre le prix habituel et le meilleur prix web, en % du prix habituel. */
export function savingPercent(buyingPrice: number | null | undefined, webPrice: number | null | undefined): number | null {
    const bp = Number(buyingPrice);
    const wp = Number(webPrice);
    if (!(bp > 0) || !(wp > 0)) return null;
    return Math.round(((wp - bp) / bp) * 100);
}

/** Pourquoi un article ne peut pas être comparé (null = il peut l'être). */
export function compareBlocker(
    plan: string | null | undefined,
    trade: string | null | undefined,
    reference: string | null | undefined,
): 'not_pro' | 'trade' | 'no_reference' | null {
    if (!PRICE_COMPARE_PLANS.includes(String(plan ?? ''))) return 'not_pro';
    if (plan !== 'owner' && !PRICE_COMPARE_TRADES.includes(String(trade ?? ''))) return 'trade';
    if (!isSearchableRef(reference)) return 'no_reference';
    return null;
}

export const BLOCKER_MESSAGES: Record<string, string> = {
    not_pro: 'La comparaison des prix web est incluse dans la formule Pro.',
    trade: 'La comparaison des prix web est pour l’instant réservée à l’électricité. Elle arrive bientôt pour votre métier.',
    no_reference: 'Ajoutez la référence fabricant de l’article (ex. 406783) pour comparer son prix sur le web.',
};
