import { describe, it, expect } from 'vitest';
import {
    ACQUISITION_SOURCES, UNKNOWN_SOURCE, acquisitionSourceLabel, normalizeAcquisitionSource,
    isSignedBusinessDoc, summarizeAcquisition, clientsMissingSource, isMissingAcquisitionColumn,
} from './acquisitionSource';

describe('acquisitionSource : libellés', () => {
    it('donne le libellé d\'une origine connue, « Non renseigné » sinon', () => {
        expect(acquisitionSourceLabel('google')).toBe('Google');
        expect(acquisitionSourceLabel('referral')).toBe('Bouche-à-oreille');
        expect(acquisitionSourceLabel(null)).toBe('Non renseigné');
        expect(acquisitionSourceLabel('inconnu')).toBe('Non renseigné');
    });

    it('n\'enregistre que les clés connues', () => {
        expect(normalizeAcquisitionSource('social')).toBe('social');
        expect(normalizeAcquisitionSource('')).toBeNull();
        expect(normalizeAcquisitionSource('toString')).toBeNull();
        expect(normalizeAcquisitionSource(undefined)).toBeNull();
    });

    it('a des clés uniques, identiques à la contrainte de la base', () => {
        const keys = ACQUISITION_SOURCES.map(s => s.value);
        expect(new Set(keys).size).toBe(keys.length);
        expect(keys).toEqual(['google', 'website', 'social', 'referral', 'partner', 'directory', 'signage', 'other']);
    });
});

describe('isSignedBusinessDoc', () => {
    it('compte un devis signé, facturé ou payé', () => {
        expect(isSignedBusinessDoc({ type: 'quote', status: 'accepted' })).toBe(true);
        expect(isSignedBusinessDoc({ type: 'quote', status: 'billed' })).toBe(true);
        expect(isSignedBusinessDoc({ status: 'paid' })).toBe(true);
        expect(isSignedBusinessDoc({ type: 'quote', status: 'sent', signed_at: '2026-03-01' })).toBe(true);
    });

    it('ignore les devis non signés, refusés ou annulés', () => {
        expect(isSignedBusinessDoc({ type: 'quote', status: 'sent' })).toBe(false);
        expect(isSignedBusinessDoc({ type: 'quote', status: 'draft' })).toBe(false);
        expect(isSignedBusinessDoc({ type: 'quote', status: 'refused' })).toBe(false);
        expect(isSignedBusinessDoc({ type: 'quote', status: 'cancelled', signed_at: '2026-03-01' })).toBe(false);
    });

    it('compte une facture directe mais pas les factures filles d\'un devis', () => {
        expect(isSignedBusinessDoc({ type: 'invoice', status: 'paid' })).toBe(true);
        expect(isSignedBusinessDoc({ type: 'invoice', status: 'paid', parent_id: 12 })).toBe(false);
        expect(isSignedBusinessDoc({ type: 'invoice', status: 'paid', parent_quote_id: 12 })).toBe(false);
        expect(isSignedBusinessDoc({ type: 'invoice', status: 'cancelled' })).toBe(false);
    });

    it('compte un avenant accepté, jamais un avoir', () => {
        expect(isSignedBusinessDoc({ type: 'amendment', status: 'accepted', parent_id: 3 })).toBe(true);
        expect(isSignedBusinessDoc({ type: 'amendment', status: 'refused', parent_id: 3 })).toBe(false);
        expect(isSignedBusinessDoc({ type: 'credit_note', status: 'billed', parent_id: 3 })).toBe(false);
    });
});

const clients = [
    { id: 1, name: 'Durand', acquisition_source: 'google', created_at: '2026-02-01' },
    { id: 2, name: 'Martin', acquisition_source: 'google', created_at: '2026-03-01' },
    { id: 3, name: 'Petit', acquisition_source: 'referral', created_at: '2025-01-15' },
    { id: 4, name: 'Leroy', acquisition_source: null, created_at: '2026-04-01' },
    { id: 5, name: '⚗️ Client test', acquisition_source: 'google', created_at: '2026-04-01' },
];

const docs = [
    // Durand (Google) : devis signé + son acompte (non recompté) + avenant.
    { id: 10, type: 'quote', status: 'accepted', client_id: 1, total_ttc: '1000' },
    { id: 11, type: 'invoice', status: 'paid', client_id: 1, total_ttc: '300', parent_id: 10 },
    { id: 12, type: 'amendment', status: 'accepted', client_id: 1, total_ttc: '200', parent_id: 10, parent_quote_id: 10 },
    // Martin (Google) : devis envoyé seulement.
    { id: 20, type: 'quote', status: 'sent', client_id: 2, total_ttc: '5000' },
    // Petit (bouche-à-oreille) : deux dépannages facturés sans devis.
    { id: 30, type: 'invoice', status: 'paid', client_id: 3, total_ttc: '150' },
    { id: 31, type: 'invoice', status: 'paid', client_id: 3, total_ttc: '90' },
    // Leroy (non renseigné) : devis signé.
    { id: 40, type: 'quote', status: 'paid', client_id: 4, total_ttc: '400' },
    // Client test : ignoré.
    { id: 50, type: 'quote', status: 'accepted', client_id: 5, total_ttc: '9999' },
    // Avoir : ignoré.
    { id: 60, type: 'credit_note', status: 'billed', client_id: 1, total_ttc: '-300', parent_id: 11 },
];

describe('summarizeAcquisition', () => {
    it('regroupe clients, clients signés et chiffre signé par origine', () => {
        const { rows, unknown, totals } = summarizeAcquisition(clients, docs);
        expect(rows.map(r => r.source)).toEqual(['google', 'referral']);

        const google = rows[0];
        expect(google.label).toBe('Google');
        expect(google.clients).toBe(2);
        expect(google.signedClients).toBe(1);
        expect(google.signedCount).toBe(1); // l'avenant grossit le chantier, sans en créer un
        expect(google.signedTotal).toBe(1200);

        const referral = rows[1];
        expect(referral.clients).toBe(1);
        expect(referral.signedClients).toBe(1);
        expect(referral.signedCount).toBe(2);
        expect(referral.signedTotal).toBe(240);

        expect(unknown.source).toBe(UNKNOWN_SOURCE);
        expect(unknown.clients).toBe(1);
        expect(unknown.signedTotal).toBe(400);

        expect(totals.clients).toBe(4);
        expect(totals.knownClients).toBe(3);
        expect(totals.signedTotal).toBe(1840);
    });

    it('avec « since », ne garde que les clients arrivés depuis cette date', () => {
        const { rows, totals } = summarizeAcquisition(clients, docs, { since: new Date('2026-01-01') });
        expect(rows.map(r => r.source)).toEqual(['google']);
        expect(totals.clients).toBe(3); // Durand, Martin, Leroy
        expect(totals.signedTotal).toBe(1600);
    });

    it('trie par chiffre signé, puis par nombre de clients', () => {
        const { rows } = summarizeAcquisition(
            [
                { id: 1, name: 'A', acquisition_source: 'social', created_at: '2026-01-01' },
                { id: 2, name: 'B', acquisition_source: 'website', created_at: '2026-01-01' },
                { id: 3, name: 'C', acquisition_source: 'website', created_at: '2026-01-01' },
                { id: 4, name: 'D', acquisition_source: 'partner', created_at: '2026-01-01' },
            ],
            [{ id: 1, type: 'quote', status: 'accepted', client_id: 4, total_ttc: 50 }],
        );
        expect(rows.map(r => r.source)).toEqual(['partner', 'website', 'social']);
    });

    it('tolère des entrées vides ou une origine inconnue', () => {
        const empty = summarizeAcquisition(null, undefined);
        expect(empty.rows).toEqual([]);
        expect(empty.unknown.clients).toBe(0);
        expect(empty.totals.clients).toBe(0);

        const odd = summarizeAcquisition([{ id: 1, name: 'X', acquisition_source: 'minitel' }], []);
        expect(odd.rows).toEqual([]);
        expect(odd.unknown.clients).toBe(1);
    });
});

describe('clientsMissingSource', () => {
    it('liste les clients sans origine, les plus gros signataires d\'abord puis les plus récents', () => {
        const list = clientsMissingSource(
            [
                { id: 1, name: 'Ancien', acquisition_source: null, created_at: '2025-01-01' },
                { id: 2, name: 'Récent', acquisition_source: null, created_at: '2026-06-01' },
                { id: 3, name: 'Gros', created_at: '2025-06-01' },
                { id: 4, name: 'Renseigné', acquisition_source: 'google', created_at: '2026-06-01' },
                { id: 5, name: '⚗️ Test', acquisition_source: null, created_at: '2026-06-01' },
            ],
            [
                { id: 1, type: 'quote', status: 'accepted', client_id: 3, total_ttc: 2000 },
                { id: 2, type: 'quote', status: 'sent', client_id: 2, total_ttc: 9000 },
            ],
        );
        expect(list.map(e => e.client.name)).toEqual(['Gros', 'Récent', 'Ancien']);
        expect(list[0].signedTotal).toBe(2000);
        expect(list[1].signedTotal).toBe(0);
    });
});

describe('isMissingAcquisitionColumn', () => {
    it('reconnaît une base pas encore migrée', () => {
        expect(isMissingAcquisitionColumn({ code: 'PGRST204', message: "Could not find the 'acquisition_source' column of 'clients' in the schema cache" })).toBe(true);
        expect(isMissingAcquisitionColumn({ code: '42703', message: 'column clients.acquisition_source does not exist' })).toBe(true);
    });

    it('ne masque pas les autres erreurs', () => {
        expect(isMissingAcquisitionColumn(null)).toBe(false);
        expect(isMissingAcquisitionColumn({ code: '23505', message: 'duplicate key value' })).toBe(false);
        expect(isMissingAcquisitionColumn({ code: '23514', message: 'new row violates check constraint "clients_acquisition_source_check"' })).toBe(false);
    });
});
