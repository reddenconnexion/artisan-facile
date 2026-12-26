import { describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { generateDevisPDF, generateSignatureCertificate } from './pdfGenerator';
import { certificateSections } from './pdf/signatureCertificatePdf';

const SIGNATURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGNgYGD4D8IABgMB/8+HxnAAAAAASUVORK5CYII=';

const proof = (over = {}, quote = {}) => ({
    id: 12,
    signed_at: '2026-12-26T15:00:00Z',
    recorded_at: '2026-12-26T15:00:01Z',
    channel: 'portal',
    mention: 'Bon pour accord',
    ip_address: '203.0.113.9',
    user_agent: 'Mozilla/5.0 (iPhone)',
    content_hash: 'a'.repeat(64),
    intact: true,
    snapshot: {
        quote: {
            id: 1, quote_number: 326, date: '2026-12-20', type: 'quote', status: 'accepted', title: 'Cloisons',
            items: [{ id: 'a', description: 'Pose', quantity: 1, price: 100, type: 'service' }],
            total_ht: 100, total_tva: 20, total_ttc: 120, include_tva: true, signature: SIGNATURE,
            signed_at: '2026-12-26T15:00:00Z', bon_pour_accord: 'Bon pour accord', ...quote,
        },
        client: { name: 'Mme Martin', address: '1 rue des Lilas' },
        artisan: { company_name: 'Plâtre SARL', siret: '12345678900011' },
    },
    ...over,
});

const values = (p) => Object.fromEntries(certificateSections(p).flatMap((s) => s.rows));

describe('certificat de signature', () => {
    it('donne la date en heure de Paris, la mention et le code vérifié', () => {
        const v = values(proof({ otp_verified_at: '2026-12-26T14:59:00Z', otp_email: 'c@ex.fr' }));
        expect(v['Date et heure']).toMatch(/16:00:00 \(heure de Paris\)/);
        expect(v['Mention saisie']).toBe('« Bon pour accord »');
        expect(v['Montant TTC'].match(/€/g)).toHaveLength(1);
        expect(v['Vérification par e-mail']).toMatch(/c@ex\.fr/);
    });

    it("dit ce qui manque et n'attribue pas l'appareil de l'artisan au client", () => {
        const v = values(proof({ channel: 'device', mention: null }));
        expect(v['Mention saisie']).toBe('Non enregistrée');
        expect(v['Vérification par e-mail']).toBe('Non demandée');
        expect(v['Adresse IP (entreprise)']).toBe('203.0.113.9');
        expect(v['Adresse IP']).toBeUndefined();
    });

    it('alerte quand l’empreinte ne correspond plus', () => {
        expect(values(proof({ intact: false })).Contrôle).toMatch(/^ATTENTION/);
    });

    it('joint le devis figé, sauf pour un PDF importé', async () => {
        const render = vi.fn((q, c, a) => generateDevisPDF(q, c, a, false, 'blob'));
        const pages = async (p) => (await PDFDocument.load(await (await generateSignatureCertificate(p, render)).arrayBuffer())).getPageCount();
        expect(await pages(proof())).toBe(2);
        expect(render.mock.calls[0][0].total_ttc).toBe(120);
        expect(await pages(proof({}, { is_external: true }))).toBe(1);
        expect(render).toHaveBeenCalledTimes(1);
    });
});
