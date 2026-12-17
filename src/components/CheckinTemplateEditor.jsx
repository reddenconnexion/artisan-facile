import MailTemplateEditor from './MailTemplateEditor';
import { buildClientCheckinEmail, DEFAULT_CHECKIN_BODY, DEFAULT_CHECKIN_SUBJECT } from '../utils/autopilot';

const PLACEHOLDERS = [
    { tag: '{client}', label: 'Nom du client' },
    { tag: '{chantier}', label: 'Intitulé du devis' },
    { tag: '{telephone}', label: 'Votre téléphone' },
    { tag: '{entreprise}', label: 'Votre entreprise' },
];

/**
 * Message de prise de nouvelles envoyé à un ancien client, six mois ou un an
 * après son dernier chantier : l'artisan l'écrit une fois, l'appli remplace
 * les repères pour chaque client.
 */
const CheckinTemplateEditor = ({ settings, save, profile }) => (
    <MailTemplateEditor
        buttonLabel="Modifier le message envoyé au client"
        title="Nouvelles d'un ancien client"
        customized={Boolean(settings.checkin_subject || settings.checkin_body)}
        initial={{
            subject: settings.checkin_subject || DEFAULT_CHECKIN_SUBJECT,
            body: settings.checkin_body || DEFAULT_CHECKIN_BODY,
        }}
        placeholders={PLACEHOLDERS}
        help="Sans téléphone dans votre profil, la ligne « Mon numéro » n'est pas envoyée."
        renderPreview={({ subject, body }) => buildClientCheckinEmail({ title: 'Remplacement du tableau électrique' }, {
            client: { name: 'Mme DUPONT' },
            profile,
            settings: { checkin_subject: subject, checkin_body: body },
        })}
        onSave={({ subject, body }) => save({ checkin_subject: subject, checkin_body: body })}
        onReset={() => save({ checkin_subject: null, checkin_body: null })}
    />
);

export default CheckinTemplateEditor;
