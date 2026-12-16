import { describe, it, expect, vi } from 'vitest';
import { allowScreenRotation } from './screenRotation';

const fakeWindow = ({ standalone = true, lock } = {}) => ({
    matchMedia: () => ({ matches: standalone }),
    navigator: {},
    screen: { orientation: lock ? { lock } : {} },
});

describe('allowScreenRotation', () => {
    it('demande la rotation libre dans l\'appli installée', async () => {
        const lock = vi.fn().mockResolvedValue(undefined);
        expect(await allowScreenRotation(fakeWindow({ lock }))).toBe(true);
        expect(lock).toHaveBeenCalledWith('any');
    });

    it('ne demande rien dans un onglet de navigateur', async () => {
        const lock = vi.fn();
        expect(await allowScreenRotation(fakeWindow({ standalone: false, lock }))).toBe(false);
        expect(lock).not.toHaveBeenCalled();
    });

    it('reste silencieux si le navigateur refuse ou ne connaît pas l\'appel', async () => {
        const refused = vi.fn().mockRejectedValue(new Error('NotSupportedError'));
        expect(await allowScreenRotation(fakeWindow({ lock: refused }))).toBe(false);
        expect(await allowScreenRotation(fakeWindow())).toBe(false);
        const thrower = vi.fn(() => { throw new Error('SecurityError'); });
        expect(await allowScreenRotation(fakeWindow({ lock: thrower }))).toBe(false);
    });
});
