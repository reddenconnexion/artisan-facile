import { describe, it, expect, vi } from 'vitest';
import { extractProfileFields, isCompleteSiret, lookupSiret, normalizeSiret } from './sireneLookup';

const payload = {
    results: [{
        nom_complet: 'ELECTRICITE DURAND',
        nom_raison_sociale: 'ELECTRICITE DURAND',
        siege: {
            siret: '81234567800019', numero_voie: '24', type_voie: 'RUE', libelle_voie: 'AMPERE',
            code_postal: '33230', libelle_commune: 'SAINT-MEDARD-DE-GUIZIERES', adresse: '24 RUE AMPERE 33230 SAINT-MEDARD-DE-GUIZIERES',
        },
        matching_etablissements: [],
    }],
};

describe('sireneLookup', () => {
    it('normalise et valide un SIRET', () => {
        expect(normalizeSiret('812 345 678 00019')).toBe('81234567800019');
        expect(isCompleteSiret('812 345 678 00019')).toBe(true);
        expect(isCompleteSiret('812345678')).toBe(false);
    });

    it('extrait raison sociale, adresse, code postal et ville en casse lisible', () => {
        expect(extractProfileFields(payload, '81234567800019')).toEqual({
            company_name: 'Electricite Durand',
            address: '24 Rue Ampere',
            postal_code: '33230',
            city: 'Saint-Medard-De-Guizieres',
        });
    });

    it('préfère l\'établissement qui porte le SIRET demandé', () => {
        const p = {
            results: [{
                nom_complet: 'PLOMBERIE X',
                siege: { siret: '11111111100001', numero_voie: '1', type_voie: 'AV', libelle_voie: 'SIEGE', code_postal: '75001', libelle_commune: 'PARIS' },
                matching_etablissements: [{ siret: '11111111100002', numero_voie: '9', type_voie: 'RUE', libelle_voie: 'ATELIER', code_postal: '33000', libelle_commune: 'BORDEAUX' }],
            }],
        };
        expect(extractProfileFields(p, '11111111100002').city).toBe('Bordeaux');
    });

    it('renvoie null sans résultat et lève une erreur si l\'API tombe', async () => {
        expect(extractProfileFields({ results: [] }, '81234567800019')).toBeNull();
        const ok = vi.fn(async () => ({ ok: true, json: async () => payload }));
        expect((await lookupSiret('81234567800019', { fetchImpl: ok })).postal_code).toBe('33230');
        expect(ok.mock.calls[0][0]).toContain('q=81234567800019');
        const down = vi.fn(async () => ({ ok: false, status: 503 }));
        await expect(lookupSiret('81234567800019', { fetchImpl: down })).rejects.toThrow(/503/);
        expect(await lookupSiret('123', { fetchImpl: ok })).toBeNull();
    });
});
