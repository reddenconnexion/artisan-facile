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

describe('readClipboardImages / canReadClipboard', () => {
    const withClipboard = async (clipboard, fn) => {
        const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
        Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true });
        try { await fn(); } finally {
            if (desc) Object.defineProperty(globalThis, 'navigator', desc);
            else delete globalThis.navigator;
        }
    };

    it('lit les images du presse-papiers et leur donne un nom daté', async () => {
        const blob = new Blob(['x'], { type: 'image/png' });
        await withClipboard({
            read: async () => [
                { types: ['text/plain'], getType: async () => new Blob(['t']) },
                { types: ['text/html', 'image/png'], getType: async () => blob },
            ],
        }, async () => {
            const { readClipboardImages, canReadClipboard } = await import('./clipboardImages');
            expect(canReadClipboard()).toBe(true);
            const files = await readClipboardImages();
            expect(files).toHaveLength(1);
            expect(files[0].type).toBe('image/png');
            expect(files[0].name).toMatch(/^capture-.*\.png$/);
        });
    });

    it('renvoie [] sans image et signale un navigateur sans lecture', async () => {
        await withClipboard({ read: async () => [{ types: ['text/plain'], getType: async () => null }] }, async () => {
            const { readClipboardImages } = await import('./clipboardImages');
            expect(await readClipboardImages()).toEqual([]);
        });
        await withClipboard({}, async () => {
            const { canReadClipboard } = await import('./clipboardImages');
            expect(canReadClipboard()).toBe(false);
        });
    });
});
