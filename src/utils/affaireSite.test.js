import { describe, it, expect } from 'vitest';
import {
    affaireQuoteIds, photoFolderNames, splitClientPhotos, summarizeMaterial, summarizeHours,
    affaireEvents, affaireAgendaPrefill, openExtras, extrasToAmendmentItems, markExtrasConverted,
} from './affaireSite';

describe('affaireQuoteIds', () => {
    it('réunit le devis racine et ses documents liés, sans doublon', () => {
        expect(affaireQuoteIds({ id: 10 }, [{ id: 11 }, { id: '12' }, { id: 10 }])).toEqual([10, 11, 12]);
    });
    it('tolère une affaire sans document lié', () => {
        expect(affaireQuoteIds({ id: 5 })).toEqual([5]);
    });
});

describe('photoFolderNames', () => {
    it('prend le titre du devis et des avenants, pas des factures', () => {
        const names = photoFolderNames(
            { title: ' Rénovation cuisine ' },
            [{ type: 'amendment', title: 'Avenant prises' }, { type: 'invoice', title: 'Facture acompte' }],
        );
        expect(names).toEqual(['Rénovation cuisine', 'Avenant prises']);
    });
});

describe('summarizeMaterial', () => {
    it('compte par état et totalise le coût connu', () => {
        const s = summarizeMaterial([
            { status: 'pending', quantity: 2, buying_price: 10 },
            { status: 'ordered', quantity: 1, buying_price: 5.5 },
            { status: 'received', quantity: 3 },
            { status: 'bizarre' },
        ]);
        expect(s).toEqual({ pending: 2, ordered: 1, received: 1, total: 4, cost: 25.5 });
    });
});

describe('summarizeHours', () => {
    it('additionne les heures et garde la date du dernier pointage', () => {
        const s = summarizeHours([
            { hours_spent: 2.5, date: '2026-09-01' },
            { hours_spent: '1.25', date: '2026-09-03' },
            { hours_spent: 0, date: '2026-09-09' },
        ]);
        expect(s).toEqual({ total: 3.75, count: 2, lastDate: '2026-09-03' });
    });
});

describe('affaireEvents', () => {
    const events = [
        { id: 1, quote_id: null, client_id: 7, date: '2026-09-20', time: '09:00' },
        { id: 2, quote_id: null, client_id: 7, date: '2026-10-10', time: '14:00' },
        { id: 3, quote_id: null, client_id: 7, date: '2026-10-06', time: '08:00' },
        { id: 4, quote_id: null, client_id: 7, date: '2026-01-01', time: '08:00' },
        { id: 5, quote_id: null, client_id: 8, date: '2026-10-07', time: '08:00' },
    ];
    it('sans RDV rattaché, prend ceux du client depuis le devis', () => {
        const { upcoming, past } = affaireEvents(events, { quoteIds: [99], clientId: 7, sinceDate: '2026-09-01', today: '2026-10-04' });
        expect(upcoming.map(e => e.id)).toEqual([3, 2]);
        expect(past.map(e => e.id)).toEqual([1]);
    });
    it('préfère les RDV rattachés à un document de l\'affaire', () => {
        const linked = [...events, { id: 6, quote_id: 99, client_id: 7, date: '2026-10-05' }];
        const { upcoming, past } = affaireEvents(linked, { quoteIds: [99], clientId: 7, today: '2026-10-04' });
        expect(upcoming.map(e => e.id)).toEqual([6]);
        expect(past).toEqual([]);
    });
});

describe('affaireAgendaPrefill', () => {
    const quote = {
        id: 42,
        client_id: 7,
        title: 'Rénovation tableau',
        clients: { id: 7, name: 'Mme Durand', address: '3 rue des Lilas', postal_code: '33230', city: 'Coutras' },
    };
    it('remplit client, chantier, lieu et titre', () => {
        expect(affaireAgendaPrefill(quote)).toEqual({
            client_id: 7,
            client_name: 'Mme Durand',
            quote_id: 42,
            address: '3 rue des Lilas, 33230 Coutras',
            title: 'Intervention Mme Durand - Rénovation tableau',
        });
    });
    it("préfère l'adresse d'intervention du devis", () => {
        const prefill = affaireAgendaPrefill({
            ...quote,
            intervention_address: '12 chemin du Moulin',
            intervention_postal_code: '33910',
            intervention_city: 'Saint-Denis-de-Pile',
        });
        expect(prefill.address).toBe('12 chemin du Moulin, 33910 Saint-Denis-de-Pile');
    });
    it('tolère un devis sans fiche client ni objet', () => {
        expect(affaireAgendaPrefill({ id: 5, client_name: 'Passage' })).toEqual({
            client_id: null,
            client_name: 'Passage',
            quote_id: 5,
            address: '',
            title: 'Intervention Passage',
        });
    });
});

describe('notes hors devis', () => {
    const extras = [
        { id: 'a', description: 'Ajouter une prise cuisine' },
        { id: 'b', description: '  ' },
        { id: 'c', description: 'Déplacer le tableau', amendment_id: 42 },
        { id: 'd', description: 'Spot salle de bain', deleted: true },
    ];
    it('ne garde que les notes à chiffrer', () => {
        expect(openExtras(extras).map(e => e.id)).toEqual(['a']);
    });
    it('en fait des lignes d\'avenant à prix à renseigner', () => {
        expect(extrasToAmendmentItems(extras, 1000)).toEqual([
            { id: 1000, description: 'Ajouter une prise cuisine', quantity: 1, unit: 'forfait', price: 0, buying_price: 0, type: 'service' },
        ]);
    });
    it('marque les notes reprises sans toucher aux autres', () => {
        const out = markExtrasConverted(extras, 77, 'T');
        expect(out.find(e => e.id === 'a')).toMatchObject({ amendment_id: 77, updated_at: 'T' });
        expect(out.find(e => e.id === 'c').amendment_id).toBe(42);
        expect(out).toHaveLength(4);
    });
});

describe('splitClientPhotos', () => {
    const clientDocs = [
        { id: 1, title: 'Éclairage cuisine', type: 'quote', status: 'accepted', parent_id: null },
        { id: 2, title: 'Avenant : prises', type: 'amendment', status: 'accepted', parent_id: 1 },
        { id: 3, title: 'Borne 7 kW', type: 'quote', status: 'sent', parent_id: null },
        { id: 4, title: 'Borne 7 kW triphasée', type: 'quote', status: 'accepted', parent_id: null },
        { id: 5, title: 'Facture - Borne 7 kW', type: 'invoice', status: 'paid', parent_id: 3 },
        { id: 6, title: 'Devis annulé', type: 'quote', status: 'cancelled', parent_id: null },
    ];
    const folders = [
        { id: 10, name: 'éclairage  cuisine ' }, { id: 11, name: 'Avenant : prises' },
        { id: 12, name: 'Borne 7 kW' }, { id: 13, name: 'Ancien titre' },
        { id: 14, name: 'Devis annulé' }, { id: 15, name: 'Facture - Borne 7 kW' },
    ];
    const split = (photos, folderNames = ['Éclairage cuisine', 'Avenant : prises']) => {
        const r = splitClientPhotos({ photos, folders, folderNames, clientDocs });
        return { photos: r.photos.map(p => p.id), unsorted: r.unsorted.map(p => p.id) };
    };

    it("montre les dossiers de l'affaire, aux espaces et majuscules près", () => {
        expect(split([{ id: 'a', project_id: 10 }, { id: 'b', project_id: 11 }])).toEqual({ photos: ['a', 'b'], unsorted: [] });
    });
    it("laisse les photos d'une autre affaire dans la leur", () => {
        expect(split([{ id: 'a', project_id: 12 }])).toEqual({ photos: [], unsorted: [] });
    });
    it('propose les photos sans dossier et celles des dossiers sans devis', () => {
        expect(split([
            { id: 'a', project_id: null }, { id: 'b', project_id: 13 },
            { id: 'c', project_id: 14 }, { id: 'd', project_id: 15 }, { id: 'e', project_id: 999 },
        ])).toEqual({ photos: [], unsorted: ['a', 'b', 'c', 'd', 'e'] });
    });
    it("ne propose pas une photo de RDV qui cite une autre affaire", () => {
        const photo = { id: 'a', project_id: null, description: 'Intervention Durand - Borne 7 kW triphasée' };
        expect(split([photo]).unsorted).toEqual([]);
        expect(split([photo], ['Borne 7 kW']).unsorted).toEqual([]);
        expect(split([photo], ['Borne 7 kW triphasée']).unsorted).toEqual(['a']);
    });
});
