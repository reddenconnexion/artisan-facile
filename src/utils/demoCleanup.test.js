import { describe, it, expect, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: { from: vi.fn() } }));

import { detectDemoData, isDemoClient, demoProfileFields, DEMO_PROFILE } from './demoCleanup';

describe('demoCleanup', () => {
    it('reconnaît un client de la démo par son e-mail ou son nom', () => {
        expect(isDemoClient({ name: 'Bernard Dupont', email: 'b.dupont@example.com' })).toBe(true);
        expect(isDemoClient({ name: 'bernard dupont ', email: '' })).toBe(true);
        expect(isDemoClient({ name: 'Autre', email: 'S.Aubert@example.com' })).toBe(true);
        expect(isDemoClient({ name: 'Jean Dupont', email: 'jean@dupont.fr' })).toBe(false);
        expect(isDemoClient(null)).toBe(false);
    });

    it('liste les champs du profil encore égaux aux valeurs fictives', () => {
        expect(demoProfileFields({ ...DEMO_PROFILE })).toHaveLength(Object.keys(DEMO_PROFILE).length);
        expect(demoProfileFields({ ...DEMO_PROFILE, company_name: 'Red Den Connexion', siret: '123 456 789 00011' }))
            .not.toContain('company_name');
        expect(demoProfileFields({ company_name: 'Ma Boîte', siret: '' })).toEqual([]);
        expect(demoProfileFields(null)).toEqual([]);
    });

    it("détecte la présence d'exemples et ne s'alarme pas d'un compte propre", () => {
        const dirty = detectDemoData({
            clients: [{ name: 'Sylvie Aubert', email: '' }, { name: 'Vrai Client', email: 'v@c.fr' }],
            profile: { ...DEMO_PROFILE },
        });
        expect(dirty.hasAny).toBe(true);
        expect(dirty.clients).toHaveLength(1);
        expect(dirty.profileFields).toContain('siret');

        const clean = detectDemoData({
            clients: [{ name: 'Vrai Client', email: 'v@c.fr' }],
            profile: { company_name: 'Ma Boîte', siret: '123' },
        });
        expect(clean.hasAny).toBe(false);
    });
});
