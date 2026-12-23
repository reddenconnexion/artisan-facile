import { describe, it, expect } from 'vitest';
import {
    normalizeRef, isSearchableRef, isLot, parsePrice, extractProduct, pageMatchesRef,
    productLinksFromSearch, applyRules, isFresh, savingPercent, compareBlocker,
} from '../../supabase/functions/_shared/priceCompare.ts';

const offer = (host, price, extra = {}) => ({
    seller: host, host, url: `https://www.${host}/p/1`, price, source: 'page', ...extra,
});

describe('normalizeRef / isSearchableRef', () => {
    it('ignore espaces, points et tirets', () => {
        expect(normalizeRef('111.300.00.5')).toBe('111300005');
        expect(normalizeRef(' a9c-21834 ')).toBe('A9C21834');
    });
    it('exige au moins 4 caractères dont un chiffre', () => {
        expect(isSearchableRef('406783')).toBe(true);
        expect(isSearchableRef('A9C21834')).toBe(true);
        expect(isSearchableRef('ABCD')).toBe(false);
        expect(isSearchableRef('12')).toBe(false);
        expect(isSearchableRef(null)).toBe(false);
    });
});

describe('isLot', () => {
    it('repère lots, kits et conditionnements', () => {
        expect(isLot('Lot de 10 disjoncteurs Legrand 406783')).toBe(true);
        expect(isLot('Disjoncteur 16A x10')).toBe(true);
        expect(isLot('Kit va-et-vient Odace')).toBe(true);
        expect(isLot('Disjoncteur DNX³ 1P+N 16A Legrand 406783')).toBe(false);
    });
});

describe('parsePrice', () => {
    it('lit les formats français et anglais', () => {
        expect(parsePrice('8,52')).toBe(8.52);
        expect(parsePrice('1 234,50')).toBe(1234.5);
        expect(parsePrice('1.234,50')).toBe(1234.5);
        expect(parsePrice('8.52')).toBe(8.52);
        expect(parsePrice(7.98)).toBe(7.98);
        expect(parsePrice('')).toBeNull();
        expect(parsePrice('0')).toBeNull();
    });
});

describe('extractProduct', () => {
    it('lit le prix et le stock dans le JSON-LD', () => {
        const html = `<title>Disjoncteur 20A Legrand 406784 | Elecdistrib</title>
            <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Disjoncteur DNX3 20A","sku":"406784",
            "offers":{"@type":"Offer","price":"7.98","priceCurrency":"EUR","availability":"https://schema.org/InStock"}}</script>`;
        const p = extractProduct(html);
        expect(p.price).toBe(7.98);
        expect(p.in_stock).toBe(true);
        expect(p.sku).toBe('406784');
        expect(p.title).toContain('406784');
    });
    it('suit un @graph et une rupture de stock', () => {
        const html = `<script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":"Product","name":"Coffret","offers":[{"@type":"Offer","price":14.27,"availability":"OutOfStock"}]}]}</script>`;
        const p = extractProduct(html);
        expect(p.price).toBe(14.27);
        expect(p.in_stock).toBe(false);
    });
    it('se replie sur la balise meta de prix', () => {
        const html = '<meta property="product:price:amount" content="2,85"><title>Peigne</title>';
        expect(extractProduct(html).price).toBe(2.85);
    });
    it('ignore un JSON-LD illisible', () => {
        expect(extractProduct('<script type="application/ld+json">{oops</script>').price).toBeUndefined();
    });
});

describe('pageMatchesRef', () => {
    it('trouve la référence dans le titre, le SKU ou l’adresse', () => {
        expect(pageMatchesRef({ title: 'Disjoncteur 406784' }, 'https://x.fr/a', '406784')).toBe(true);
        expect(pageMatchesRef({ sku: '111.300.00.5' }, 'https://x.fr/a', '111300005')).toBe(true);
        expect(pageMatchesRef({ title: 'Autre' }, 'https://x.fr/disj-406784.html', '406784')).toBe(true);
        expect(pageMatchesRef({ title: 'Disjoncteur 16A' }, 'https://x.fr/a', '406784')).toBe(false);
    });
});

describe('productLinksFromSearch', () => {
    it('garde les fiches du même site, celles qui portent la référence en premier', () => {
        const html = `
            <a href="/fr/c/18-tableau-electrique">Catégorie</a>
            <a href="/panier">Panier</a>
            <a href="https://autre-site.fr/406784.html">Ailleurs</a>
            <a href="/1234-disjoncteur-20a.html">Fiche</a>
            <a href="/5678-disjoncteur-legrand-406784.html?x=1">Fiche réf</a>`;
        const links = productLinksFromSearch(html, 'https://www.elec44.fr/recherche?s=406784', '406784');
        expect(links[0]).toBe('https://www.elec44.fr/5678-disjoncteur-legrand-406784.html');
        expect(links).toContain('https://www.elec44.fr/1234-disjoncteur-20a.html');
        expect(links.some((l) => l.includes('autre-site'))).toBe(false);
        expect(links.some((l) => l.includes('panier') || l.includes('/c/18'))).toBe(false);
    });
});

describe('applyRules', () => {
    it('garde un prix par vendeur et exige 3 vendeurs', () => {
        const r = applyRules('406784', [
            offer('elecdistrib.fr', 7.98), offer('elecdistrib.fr', 9.5),
            offer('elec44.fr', 8.99), offer('materiels-electriques.fr', 8.52),
        ]);
        expect(r.status).toBe('ok');
        expect(r.sources).toBe(3);
        expect(r.best.host).toBe('elecdistrib.fr');
        expect(r.best.price).toBe(7.98);
        expect(r.min_price).toBe(7.98);
        expect(r.max_price).toBe(8.99);
    });
    it('écarte un prix plus de 2 fois sous le suivant', () => {
        const r = applyRules('406783', [
            offer('groupeworolink.fr', 1), offer('elecdistrib.fr', 7.98),
            offer('maisonmoderne-electricite.fr', 8.46), offer('elec44.fr', 8.99),
        ]);
        expect(r.best.price).toBe(7.98);
        expect(r.rejected.map((x) => x.reason)).toContain('plus de 2 fois sous le suivant');
    });
    it('écarte les places de marché', () => {
        const r = applyRules('X1234', [offer('leboncoin.fr', 5), offer('a.fr', 6), offer('b.fr', 7)]);
        expect(r.sources).toBe(2);
        expect(r.status).toBe('not_enough_sources');
        expect(r.best).toBeNull();
    });
    it('rien trouvé', () => {
        expect(applyRules('X1234', []).status).toBe('not_found');
    });
});

describe('isFresh', () => {
    const now = new Date('2026-12-23T12:00:00Z');
    it('48 h de validité', () => {
        expect(isFresh('2026-12-22T12:00:00Z', now)).toBe(true);
        expect(isFresh('2026-12-21T11:00:00Z', now)).toBe(false);
        expect(isFresh(null, now)).toBe(false);
    });
});

describe('savingPercent', () => {
    it('écart en % du prix habituel', () => {
        expect(savingPercent(8.7, 7.98)).toBe(-8);
        expect(savingPercent(13.93, 14.52)).toBe(4);
        expect(savingPercent(0, 5)).toBeNull();
    });
});

describe('compareBlocker', () => {
    it('Pro, électricien et référence requis', () => {
        expect(compareBlocker('free', 'electricien', '406784')).toBe('not_pro');
        expect(compareBlocker('pro', 'plombier', '406784')).toBe('trade');
        expect(compareBlocker('pro', 'electricien', '')).toBe('no_reference');
        expect(compareBlocker('pro', 'electricien', '406784')).toBeNull();
        expect(compareBlocker('owner', 'general', '406784')).toBeNull();
    });
});
