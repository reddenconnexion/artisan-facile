// Textes du mail d'envoi du rapport d'intervention seul (sans facture).
import { clientGreetingName } from './clientGreeting';
import { formatDate } from './format';

const companyNameOf = (userProfile) =>
    userProfile?.company_name || userProfile?.full_name || 'Votre Artisan';

export const buildReportEmailSubject = (formData, userProfile) =>
    `Rapport d'intervention${formData.title ? ` : ${formData.title}` : ''} - ${companyNameOf(userProfile)}`;

export const buildReportEmailBody = ({ formData, userProfile, client, reportUrl, attached }) => {
    const signatureBlock = [
        companyNameOf(userProfile),
        userProfile?.phone || '',
        userProfile?.professional_email || userProfile?.email || '',
    ].filter(Boolean).join('\n');
    const what = `le rapport de l'intervention${formData.title ? ` « ${formData.title} »` : ''}`
        + (formData.date ? ` du ${formatDate(formData.date)}` : '');
    const lines = [
        `Bonjour ${clientGreetingName(client.name, 'fr', client.civility)},`,
        '',
        attached
            ? `Veuillez trouver ci-joint ${what}.`
            : `Voici ${what}.`,
    ];
    if (reportUrl) {
        lines.push('', attached
            ? `Vous pouvez aussi le consulter et le télécharger ici :\n${reportUrl}`
            : `Vous pouvez le consulter et le télécharger ici :\n${reportUrl}`);
    }
    lines.push('', 'Cordialement,', '', `-- \n${signatureBlock}`);
    return lines.join('\n');
};

// Au-delà, le PDF (photos comprises) part en lien seulement : le serveur
// d'envoi refuse plus de 8 Mo de pièces jointes, base64 compris.
export const REPORT_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;

/**
 * PDF du rapport déjà enregistré (son lien public), prêt à joindre au mail
 * de la facture. Renvoie null s'il est introuvable ou trop lourd : le mail
 * garde alors le lien seul.
 */
export const fetchReportPdfFile = async (url, reportNumber, fetchImpl = globalThis.fetch) => {
    if (!url || !fetchImpl) return null;
    try {
        const res = await fetchImpl(url);
        if (!res.ok) return null;
        const blob = await res.blob();
        if (!blob.size || blob.size > REPORT_ATTACHMENT_MAX_BYTES) return null;
        const name = `rapport-${reportNumber || 'intervention'}.pdf`.replace(/[^\w.-]+/g, '-');
        return new File([blob], name, { type: 'application/pdf' });
    } catch {
        return null;
    }
};
