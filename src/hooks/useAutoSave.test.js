import { describe, it, expect } from 'vitest';
import { canAutoSave } from './useAutoSave';

describe('canAutoSave', () => {
    const initial = { title: '' };

    it("n'écrit jamais l'état initial (il écraserait le brouillon à relire au montage)", () => {
        expect(canAutoSave({ enabled: true, key: 'k', data: initial, initialData: initial })).toBe(false);
    });

    it('écrit dès la première modification', () => {
        expect(canAutoSave({ enabled: true, key: 'k', data: { title: 'Rénovation' }, initialData: initial })).toBe(true);
    });

    it("n'écrit pas sans clé, sans données ou désactivé", () => {
        expect(canAutoSave({ enabled: false, key: 'k', data: { a: 1 }, initialData: initial })).toBe(false);
        expect(canAutoSave({ enabled: true, key: null, data: { a: 1 }, initialData: initial })).toBe(false);
        expect(canAutoSave({ enabled: true, key: 'k', data: null, initialData: initial })).toBe(false);
    });
});
