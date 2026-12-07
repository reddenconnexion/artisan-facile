import { describe, it, expect } from 'vitest';
import { buildReportEmailSubject, buildReportEmailBody, fetchReportPdfFile, REPORT_ATTACHMENT_MAX_BYTES } from './reportEmail';

const profile = { company_name: 'Red Den Connexion', phone: '06 00 00 00 00', professional_email: 'contact@example.fr' };
const report = { title: 'Remplacement différentiel', date: '2026-12-05' };
const client = { name: 'Dupont', civility: 'M.' };

describe('mail du rapport seul', () => {
    it('objet avec le titre et le nom de l\'entreprise', () => {
        expect(buildReportEmailSubject(report, profile))
            .toBe("Rapport d'intervention : Remplacement différentiel - Red Den Connexion");
        expect(buildReportEmailSubject({}, {})).toBe("Rapport d'intervention - Votre Artisan");
    });

    it('PDF joint : le texte le dit et donne le lien en plus', () => {
        const body = buildReportEmailBody({ formData: report, userProfile: profile, client, reportUrl: 'https://x/r.pdf', attached: true });
        expect(body).toContain('ci-joint le rapport de l\'intervention « Remplacement différentiel » du 05/12/2026');
        expect(body).toContain('Vous pouvez aussi le consulter et le télécharger ici :\nhttps://x/r.pdf');
        expect(body).toContain('Red Den Connexion\n06 00 00 00 00\ncontact@example.fr');
        expect(body).not.toMatch(/facture/i);
    });

    it('PDF trop lourd : lien seul', () => {
        const body = buildReportEmailBody({ formData: report, userProfile: profile, client, reportUrl: 'https://x/r.pdf', attached: false });
        expect(body).not.toContain('ci-joint');
        expect(body).toContain('Vous pouvez le consulter et le télécharger ici :\nhttps://x/r.pdf');
    });
});

describe('fetchReportPdfFile', () => {
    const okFetch = (size) => async () => ({ ok: true, blob: async () => new Blob([new Uint8Array(size)], { type: 'application/pdf' }) });

    it('renvoie le PDF du rapport nommé d\'après son numéro', async () => {
        const file = await fetchReportPdfFile('https://x/r.pdf', 'INT-2026-007', okFetch(1200));
        expect(file).toBeInstanceOf(File);
        expect(file.name).toBe('rapport-INT-2026-007.pdf');
        expect(file.type).toBe('application/pdf');
        expect(file.size).toBe(1200);
    });

    it('rien sans lien, en cas d\'erreur, de fichier vide ou trop lourd', async () => {
        expect(await fetchReportPdfFile(null, 'X', okFetch(10))).toBeNull();
        expect(await fetchReportPdfFile('https://x/r.pdf', 'X', async () => ({ ok: false }))).toBeNull();
        expect(await fetchReportPdfFile('https://x/r.pdf', 'X', async () => { throw new Error('réseau'); })).toBeNull();
        expect(await fetchReportPdfFile('https://x/r.pdf', 'X', okFetch(0))).toBeNull();
        expect(await fetchReportPdfFile('https://x/r.pdf', 'X', okFetch(REPORT_ATTACHMENT_MAX_BYTES + 1))).toBeNull();
    });
});
