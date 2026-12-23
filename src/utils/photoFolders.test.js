import { describe, it, expect, vi, beforeEach } from 'vitest';

// Base en mémoire : juste ce que photoFolders.js utilise du client Supabase.
const db = vi.hoisted(() => ({ tables: {}, failDelete: false, seq: 100 }));
vi.mock('./supabase', () => ({
    supabase: {
        from: (table) => {
            const filters = [];
            let action = 'select';
            let payload = null;
            const run = () => {
                const rows = db.tables[table];
                const match = (r) => filters.every((f) => f(r));
                if (action === 'insert') {
                    const added = payload.map((r) => ({ id: ++db.seq, ...r }));
                    rows.push(...added);
                    return { data: added, error: null };
                }
                if (action === 'update') rows.filter(match).forEach((r) => Object.assign(r, payload));
                if (action === 'delete') {
                    if (db.failDelete) { db.failDelete = false; return { data: null, error: new Error('refus') }; }
                    db.tables[table] = rows.filter((r) => !match(r));
                }
                return { data: rows.filter(match), error: null };
            };
            const first = () => { const r = run(); return Promise.resolve({ ...r, data: r.data?.[0] ?? null }); };
            const q = {
                select: () => q,
                order: () => q,
                eq: (c, v) => { filters.push((r) => r[c] === v); return q; },
                in: (c, v) => { filters.push((r) => v.includes(r[c])); return q; },
                insert: (rows) => { action = 'insert'; payload = rows; return q; },
                update: (values) => { action = 'update'; payload = values; return q; },
                delete: () => { action = 'delete'; return q; },
                single: first,
                maybeSingle: first,
                then: (ok, ko) => Promise.resolve(run()).then(ok, ko),
            };
            return q;
        },
    },
}));

const { ensurePhotoFolder, photoFolderForQuote, movePhotosToFolder, renamePhotoFolder } = await import('./photoFolders');

beforeEach(() => {
    db.failDelete = false;
    db.tables = {
        projects: [{ id: 1, name: 'Éclairage cuisine', client_id: 7 }],
        quotes: [
            { id: 20, title: 'Éclairage cuisine', type: 'quote', status: 'accepted', client_id: 7, parent_id: null },
            { id: 21, title: 'Facture - Éclairage cuisine', type: 'invoice', status: 'paid', client_id: 7, parent_id: 20 },
            { id: 22, title: 'Borne de recharge', type: 'quote', status: 'accepted', client_id: 7, parent_id: null },
        ],
        project_photos: [
            { id: 50, client_id: 7, project_id: null, photo_url: 'a.jpg', category: 'during', description: 'x', created_at: '2026-12-22' },
            { id: 51, client_id: 7, project_id: 9, photo_url: 'b.jpg', category: 'after', description: '', created_at: '2026-12-21' },
        ],
    };
});

describe('dossier du chantier', () => {
    it('reprend le dossier existant, sans doublon', async () => {
        expect(await ensurePhotoFolder({ userId: 'u', clientId: 7, name: ' éclairage cuisine' })).toBe(1);
        expect(db.tables.projects).toHaveLength(1);
    });
    it("crée le dossier du devis d'un RDV", async () => {
        const id = await photoFolderForQuote({ userId: 'u', clientId: 7, quoteId: 22 });
        expect(db.tables.projects.find((p) => p.id === id)).toMatchObject({ name: 'Borne de recharge', client_id: 7, user_id: 'u' });
    });
    it('renvoie une facture au dossier de son devis', async () => {
        expect(await photoFolderForQuote({ userId: 'u', clientId: 7, quoteId: 21 })).toBe(1);
    });
    it("ignore un devis supprimé ou d'un autre client", async () => {
        expect(await photoFolderForQuote({ userId: 'u', clientId: 7, quoteId: 999 })).toBeNull();
        expect(await photoFolderForQuote({ userId: 'u', clientId: 8, quoteId: 20 })).toBeNull();
    });
});

describe('movePhotosToFolder', () => {
    it('range les photos sans rien perdre, et sait revenir en arrière', async () => {
        const moved = await movePhotosToFolder({ userId: 'u', photos: [...db.tables.project_photos], targetOf: () => 1 });
        expect(db.tables.project_photos).toHaveLength(2);
        expect(db.tables.project_photos.every((p) => p.project_id === 1)).toBe(true);
        expect(db.tables.project_photos[0]).toMatchObject({ photo_url: 'a.jpg', category: 'during', description: 'x', created_at: '2026-12-22' });
        await movePhotosToFolder({ userId: 'u', photos: moved, targetOf: (p) => p.previousProjectId });
        expect(db.tables.project_photos.map((p) => p.project_id)).toEqual([null, 9]);
    });
    it('ne laisse pas de double si la suppression échoue', async () => {
        db.failDelete = true;
        await expect(movePhotosToFolder({ userId: 'u', photos: [...db.tables.project_photos], targetOf: () => 1 })).rejects.toThrow();
        expect(db.tables.project_photos.map((p) => p.id)).toEqual([50, 51]);
    });
});

describe('renamePhotoFolder', () => {
    const rename = (over = {}) => renamePhotoFolder({ clientId: 7, quoteId: 20, from: 'Éclairage cuisine', to: 'Éclairage cuisine et séjour', ...over });
    it('suit le nouveau titre du devis', async () => {
        expect(await rename()).toBe(true);
        expect(db.tables.projects[0].name).toBe('Éclairage cuisine et séjour');
    });
    it('ne touche à rien si le titre est inchangé ou le nouveau nom déjà pris', async () => {
        expect(await rename({ to: 'Éclairage cuisine ' })).toBe(false);
        db.tables.projects.push({ id: 2, name: 'Éclairage cuisine et séjour', client_id: 7 });
        expect(await rename()).toBe(false);
    });
    it("garde le nom si un autre devis du client porte l'ancien titre", async () => {
        db.tables.quotes.push({ id: 23, title: 'Éclairage cuisine', type: 'quote', status: 'sent', client_id: 7 });
        expect(await rename()).toBe(false);
        expect(db.tables.projects[0].name).toBe('Éclairage cuisine');
    });
});
