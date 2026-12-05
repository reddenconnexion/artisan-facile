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
