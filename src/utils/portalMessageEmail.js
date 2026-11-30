import { buildDocumentEmailHtml } from '../pages/devis-form/quoteEmailHtml';
import { clientGreetingName } from './clientGreeting';

// Mail « vous avez un nouveau message » envoyé au client quand l'artisan lui
// répond : sans lui, le client n'avait aucun moyen de savoir qu'une réponse
// l'attendait dans son espace client (il n'y a ni appli ni notification côté
// client, seulement le lien). Le lien mène directement à l'onglet Messages.
const PORTAL_LABEL = 'Pour lire le message et répondre, ouvrez votre espace client :';
export const buildNewMessageEmail = ({ clientName, civility, artisanName, content, portalUrl }) => {
    const greeting = clientGreetingName(clientName || '', 'fr', civility);
    const preview = String(content || '').trim();
    const excerpt = preview.length > 400 ? `${preview.slice(0, 400).trimEnd()}…` : preview;
    const subject = `Nouveau message de ${artisanName}`;
    const text = [
        greeting ? `Bonjour ${greeting},` : 'Bonjour,',
        `${artisanName} vous a écrit dans votre espace client :`,
        `« ${excerpt} »`,
        `${PORTAL_LABEL}\n${portalUrl}`,
        'Bien cordialement,',
        `-- \n${artisanName}`,
    ].join('\n\n');
    const html = buildDocumentEmailHtml(text, {
        portalUrl,
        portalLabelLine: PORTAL_LABEL,
        portalTitle: 'Votre espace client',
        portalCaption: 'Lisez le message et répondez directement en ligne. Vous y retrouvez aussi vos devis, factures et règlements.',
        portalButtonLabel: 'Lire et répondre',
    });
    return { subject, text, html };
};
