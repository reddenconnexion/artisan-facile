import { describe, it, expect } from 'vitest';
import { explainReceiverError } from './receiverErrors';

describe('explainReceiverError', () => {
    it('explique en français le refus observé en production (régime de TVA, date de début)', () => {
        const raw = "VAT Regime can't be blank, Start date must be greater than or equal to 2026-11-25, Code has already been taken";
        expect(explainReceiverError(raw)).toMatch(/régime de TVA/);
    });

    it('renvoie vers le SIRET quand le prestataire le rejette', () => {
        expect(explainReceiverError('Siren is invalid')).toMatch(/SIRET/);
    });

    it('a toujours une consigne par défaut, même sans message', () => {
        expect(explainReceiverError(null)).toMatch(/réessayez/i);
        expect(explainReceiverError('')).toMatch(/réessayez/i);
    });
});
