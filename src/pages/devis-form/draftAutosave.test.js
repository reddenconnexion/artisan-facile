import { describe, it, expect } from 'vitest';
import { canAutoSaveDraft, hasDraftContent, proposedTitle } from './draftAutosave';

const draft = (over = {}) => ({
    type: 'quote',
    status: 'draft',
    client_id: 12,
    title: '',
    items: [{ type: 'service', description: 'Pose prise de courant', quantity: 1, price: 45 }],
    ...over,
});
const base = { isEditing: false, initialStatus: 'draft', online: true, closed: false, duplicate: false };

describe('hasDraftContent', () => {
    it('une ligne décrite ou un titre suffisent', () => {
        expect(hasDraftContent(draft())).toBe(true);
        expect(hasDraftContent(draft({ items: [], title: 'Salle de bain' }))).toBe(true);
    });

    it('un formulaire vide ou fait de sections ne compte pas', () => {
        expect(hasDraftContent(draft({ items: [{ type: 'service', description: '  ' }] }))).toBe(false);
        expect(hasDraftContent(draft({ items: [{ type: 'section', description: 'Cuisine' }] }))).toBe(false);
        expect(hasDraftContent(draft({ items: [], title: 'ab' }))).toBe(false);
        expect(hasDraftContent(null)).toBe(false);
    });
});

describe('canAutoSaveDraft', () => {
    it('enregistre un nouveau brouillon de devis dès qu’il a un contenu', () => {
        expect(canAutoSaveDraft({ ...base, formData: draft() })).toBe(true);
    });

    it('enregistre les modifications d’un brouillon déjà en base', () => {
        expect(canAutoSaveDraft({ ...base, isEditing: true, formData: draft() })).toBe(true);
    });

    it('n’attend pas le client : des lignes saisies sans client ne doivent pas se perdre', () => {
        expect(canAutoSaveDraft({ ...base, formData: draft({ client_id: '' }) })).toBe(true);
        expect(canAutoSaveDraft({ ...base, isEditing: true, formData: draft({ client_id: '' }) })).toBe(true);
    });

    it('mais pas un formulaire vide, ni un devis sans client passé à « envoyé »', () => {
        expect(canAutoSaveDraft({ ...base, formData: draft({ client_id: '', items: [] }) })).toBe(false);
        expect(canAutoSaveDraft({ ...base, formData: draft({ client_id: '', status: 'sent' }) })).toBe(false);
    });

    it('ne touche ni aux factures, ni aux avenants, ni aux devis envoyés ou signés', () => {
        expect(canAutoSaveDraft({ ...base, formData: draft({ type: 'invoice' }) })).toBe(false);
        expect(canAutoSaveDraft({ ...base, formData: draft({ type: 'amendment' }) })).toBe(false);
        expect(canAutoSaveDraft({ ...base, formData: draft({ status: 'sent' }) })).toBe(false);
        expect(canAutoSaveDraft({ ...base, isEditing: true, initialStatus: 'sent', formData: draft() })).toBe(false);
        expect(canAutoSaveDraft({ ...base, closed: true, formData: draft() })).toBe(false);
    });

    it('ni hors-ligne, ni un PDF importé, ni un doublon de brouillon existant', () => {
        expect(canAutoSaveDraft({ ...base, online: false, formData: draft() })).toBe(false);
        expect(canAutoSaveDraft({ ...base, formData: draft({ is_external: true }) })).toBe(false);
        expect(canAutoSaveDraft({ ...base, duplicate: true, formData: draft() })).toBe(false);
    });
});

describe('proposedTitle', () => {
    it('reprend la première ligne quand le titre est vide', () => {
        expect(proposedTitle(draft())).toBe('Pose prise de courant');
        expect(proposedTitle(draft({
            items: [{ type: 'section', description: 'Cuisine' }, { type: 'service', description: 'Spots LED' }],
        }))).toBe('Spots LED');
    });

    it('garde le titre de l’artisan', () => {
        expect(proposedTitle(draft({ title: 'Rénovation tableau' }))).toBeNull();
    });
});
