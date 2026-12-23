// Relance préparée depuis le suivi d'une affaire : même texte et même niveau
// que le centre de relance, pour un devis sans réponse ou une facture impayée.
// Fonction pure ; l'envoi et l'enregistrement vivent dans ClientReminderModal.

import { buildManualQuoteFollowUp } from './autopilot';
import { clientGreetingName } from './clientGreeting';
import { formatDate, formatPrice } from './format';
import { reopenedAfterExpiryAt } from './quoteReopen';
import { buildInvoiceReminderEmail, invoiceDueDate, invoiceReference, invoiceReminderStatus } from './unpaidInvoices';

/** Facture pas encore échue : un simple point, sans parler de retard. */
const buildBeforeDueEmail = (invoice, { client, profile }) => {
    const name = clientGreetingName(client?.name, 'fr', client?.civility);
    const ref = invoiceReference(invoice);
    return {
        subject: `Facture ${ref} : règlement à venir`,
        body: [
            `Bonjour${name ? ` ${name}` : ''},`,
            `Je me permets de vous rappeler la facture ${ref} du ${formatDate(invoice.date)}, d'un montant de ${formatPrice(invoice.total_ttc, '—')} TTC, à régler au plus tard le ${formatDate(invoiceDueDate(invoice))}.`,
            profile?.iban ? `Le règlement peut se faire par virement sur le compte suivant : ${profile.iban}` : null,
            'Si le paiement a été effectué entre-temps, merci de ne pas tenir compte de ce message.',
            ['Cordialement,', profile?.full_name, profile?.company_name].filter(Boolean).join('\n'),
        ].filter(Boolean).join('\n\n'),
    };
};

/**
 * @param {object} doc   Devis ou facture (ligne `quotes`, avec `clients`).
 * @param {object} opts  { profile, steps, hasSchedule, appUrl, now } — steps : séquence de relance
 *   des devis ; hasSchedule : facture payable en plusieurs échéances.
 * @returns {{ subject: string, body: string, label: string, notice: string|null, count: number, crmLabel: string|null }}
 *   count : valeur de `follow_up_count` à enregistrer après l'envoi.
 */
export const buildClientReminder = (doc, { profile, steps = [], hasSchedule = false, appUrl = '', now = new Date() } = {}) => {
    const client = doc.clients;
    const settings = profile?.autopilot_settings;
    const already = doc.follow_up_count || 0;
    const lastNotice = already > 0 && doc.last_followup_at
        ? `Dernière relance envoyée le ${formatDate(doc.last_followup_at)}.`
        : null;
    const scheduleNotice = hasSchedule
        ? 'Cette facture a un échéancier : adaptez le montant demandé à ce qui est dû.'
        : null;

    if (doc.type === 'invoice') {
        const ref = invoiceReference(doc);
        const status = invoiceReminderStatus(doc, now);
        if (!status) {
            return {
                ...buildBeforeDueEmail(doc, { client, profile }),
                label: 'Rappel avant échéance',
                notice: [`Cette facture n'est pas encore en retard : échéance le ${formatDate(invoiceDueDate(doc))}.`, scheduleNotice].filter(Boolean).join(' '),
                // Ne compte pas dans la séquence des impayés : le premier
                // rappel après l'échéance doit rester le rappel amiable.
                count: already,
                crmLabel: `Rappel avant échéance facture ${ref}`,
            };
        }
        return {
            ...buildInvoiceReminderEmail(doc, status, { client, profile, settings }),
            label: status.label,
            notice: [
                `En retard de ${status.daysOverdue} jour${status.daysOverdue > 1 ? 's' : ''}.`,
                lastNotice,
                scheduleNotice,
                status.level === 2 ? 'Pour valoir preuve, envoyez aussi ce courrier en recommandé avec accusé de réception.' : null,
            ].filter(Boolean).join(' '),
            count: already + 1,
            crmLabel: `Rappel de paiement facture ${ref} (${status.label})`,
        };
    }

    const stepIndex = steps.length > 0 ? Math.min(already, steps.length - 1) : already;
    return {
        ...buildManualQuoteFollowUp([doc], {
            stepIndex,
            isLast: steps.length > 0 && stepIndex === steps.length - 1,
            reopened: Boolean(reopenedAfterExpiryAt(doc)),
            client,
            profile,
            settings,
            appUrl,
            now,
        }),
        label: steps[stepIndex]?.label || 'Relance du devis',
        notice: lastNotice,
        count: already + 1,
        crmLabel: null,
    };
};
