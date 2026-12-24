import { describe, expect, it, vi } from 'vitest';
import { importRetry } from './importRetry';

describe('importRetry', () => {
    it('réessaie après un échec', async () => {
        const fn = vi.fn().mockRejectedValueOnce(new Error('réseau')).mockResolvedValueOnce('module');
        expect(await importRetry(fn, [1, 1])).toBe('module');
        expect(fn).toHaveBeenCalledTimes(2);
    });
    it('remonte l’erreur quand tous les essais échouent', async () => {
        const fn = vi.fn().mockRejectedValue(new Error('réseau'));
        await expect(importRetry(fn, [1, 1])).rejects.toThrow('réseau');
        expect(fn).toHaveBeenCalledTimes(3);
    });
});
