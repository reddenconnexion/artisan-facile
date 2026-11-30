import { describe, it, expect } from 'vitest';
import { isFirstVisitLabel } from './photoCategory';

describe('isFirstVisitLabel', () => {
    it('reconnaît un RDV de première visite', () => {
        expect(isFirstVisitLabel('Visite Mme Durand')).toBe(true);
        expect(isFirstVisitLabel('Visite technique pour devis')).toBe(true);
        expect(isFirstVisitLabel('Métré salle de bain')).toBe(true);
        expect(isFirstVisitLabel('1er RDV tableau')).toBe(true);
        expect(isFirstVisitLabel('Première visite')).toBe(true);
    });
    it("laisse les interventions dans « Pendant »", () => {
        expect(isFirstVisitLabel('Pose tableau électrique')).toBe(false);
        expect(isFirstVisitLabel('Dépannage prises')).toBe(false);
        expect(isFirstVisitLabel('')).toBe(false);
        expect(isFirstVisitLabel('Revisiter le câblage')).toBe(false);
    });
});
