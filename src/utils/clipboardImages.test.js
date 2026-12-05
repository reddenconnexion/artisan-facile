import { describe, it, expect } from 'vitest';
import { imagesFromClipboard } from './clipboardImages';

const file = (name, type) => new File(['x'], name, { type });
const item = (f) => ({ kind: 'file', type: f.type, getAsFile: () => f });
const textItem = { kind: 'string', type: 'text/plain', getAsFile: () => null };

describe('imagesFromClipboard', () => {
    it('ignore un presse-papiers vide ou sans image', () => {
        expect(imagesFromClipboard(null)).toEqual([]);
        expect(imagesFromClipboard({ items: [textItem], files: [] })).toEqual([]);
        expect(imagesFromClipboard({ items: [item(file('a.pdf', 'application/pdf'))] })).toEqual([]);
    });

    it('renomme une capture d\'écran « image.png » avec un nom daté', () => {
        const [f] = imagesFromClipboard({ items: [textItem, item(file('image.png', 'image/png'))] });
        expect(f.name).toMatch(/^capture-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.png$/);
        expect(f.type).toBe('image/png');
    });

    it('garde le nom d\'une image copiée depuis un fichier', () => {
        const [f] = imagesFromClipboard({ items: [item(file('tableau.jpg', 'image/jpeg'))] });
        expect(f.name).toBe('tableau.jpg');
    });

    it('numérote plusieurs captures et lit files à défaut d\'items (glisser-déposer)', () => {
        const out = imagesFromClipboard({
            items: [],
            files: [file('', 'image/jpeg'), file('', 'image/png'), file('doc.txt', 'text/plain')],
        });
        expect(out).toHaveLength(2);
        expect(out[0].name).toMatch(/-1\.jpg$/);
        expect(out[1].name).toMatch(/-2\.png$/);
    });
});
