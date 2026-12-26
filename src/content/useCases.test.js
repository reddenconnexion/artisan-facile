import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { USE_CASE_GROUPS, USE_CASES_PATH } from './useCases';

const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8');
const cases = USE_CASE_GROUPS.flatMap((g) => g.cases);

// Chemins déclarés dans App.jsx, ceux du Layout étant relatifs à /app.
const routes = [...app.matchAll(/<Route path="([^"*]+)"/g)]
    .map(([, path]) => (path.startsWith('/') ? path : `/app/${path}`));
const isRoute = (to) => {
    const path = to.split(/[?#]/)[0];
    return routes.some((route) => new RegExp(`^${route.replace(/:\w+/g, '[^/]+')}$`).test(path));
};

describe('cas d\'usage du guide', () => {
    it('chaque bouton mène à une page qui existe', () => {
        expect(isRoute(USE_CASES_PATH)).toBe(true);
        for (const c of cases) expect(isRoute(c.link.to), `${c.id} → ${c.link.to}`).toBe(true);
        expect(isRoute('/app/page-inconnue')).toBe(false);
    });

    it('chaque cas a un identifiant unique, un bénéfice et trois étapes', () => {
        expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
        for (const c of cases) {
            expect(c.benefit.length, c.id).toBeGreaterThan(0);
            expect(c.steps, c.id).toHaveLength(3);
            if (c.pro) expect(c.pro, c.id).toEqual({ required: expect.any(Boolean), text: expect.any(String) });
        }
    });
});
