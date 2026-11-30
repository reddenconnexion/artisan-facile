import { describe, it, expect } from 'vitest';
import { countPhotosByStep, pickDefaultStep, swipeDirection } from './photoSteps';

describe('countPhotosByStep', () => {
    it('compte les photos de chaque étape et ignore les catégories inconnues', () => {
        const photos = [
            { category: 'before' }, { category: 'before' }, { category: 'after' },
            { category: 'autre' }, null,
        ];
        expect(countPhotosByStep(photos)).toEqual({ before: 2, during: 0, after: 1 });
    });

    it('renvoie des zéros sans photo', () => {
        expect(countPhotosByStep()).toEqual({ before: 0, during: 0, after: 0 });
    });
});

describe('pickDefaultStep', () => {
    it('commence par « Avant » sans photo', () => {
        expect(pickDefaultStep([])).toBe('before');
    });

    it('ouvre « Pendant » quand les travaux ont commencé', () => {
        expect(pickDefaultStep([{ category: 'before' }, { category: 'during' }])).toBe('during');
    });

    it('ouvre « Après » dès qu\'une photo de fin existe', () => {
        expect(pickDefaultStep([{ category: 'after' }, { category: 'before' }])).toBe('after');
    });
});

describe('swipeDirection', () => {
    it('glissé vers la gauche → photo suivante', () => {
        expect(swipeDirection({ x: 300, y: 100 }, { x: 200, y: 110 })).toBe(1);
    });

    it('glissé vers la droite → photo précédente', () => {
        expect(swipeDirection({ x: 100, y: 100 }, { x: 220, y: 90 })).toBe(-1);
    });

    it('ignore un glissé trop court', () => {
        expect(swipeDirection({ x: 100, y: 100 }, { x: 130, y: 100 })).toBe(0);
    });

    it('ignore un glissé surtout vertical', () => {
        expect(swipeDirection({ x: 100, y: 100 }, { x: 40, y: 300 })).toBe(0);
    });

    it('ignore un geste incomplet', () => {
        expect(swipeDirection(null, { x: 0, y: 0 })).toBe(0);
    });
});
