// Relance préparée depuis le suivi d'une affaire : même texte et même niveau
// que le centre de relance, pour un devis sans réponse ou une facture impayée.
// Fonction pure ; l'envoi et l'enregistrement vivent dans ClientReminderModal.

import { buildManualQuoteFollowUp } from './autopilot';
import { formatDate } from './format';
import { reopenedAfterExpiryAt } from './quoteReopen';
import { buildInvoiceReminderEmail, invoiceDueDate, invoiceReference, invoiceReminderStatus, isPendingMaterialDeposit } from './unpaidInvoices';

// Seule tournure du rappel aimable qui serait fausse avant l'échéance. Tout le
// reste du message est identique à l'aperçu, à la demande de Denis.
const DUE_WORDING = 'arrivée à échéance le';
const BEFORE_DUE_WORDING = 'à régler au plus tard le';

/** Facture pas encore échue : le rappel aimable de l'artisan, sans dire l'échéance passée. */
const buildBeforeDueEmail = (invoice, { client, profile, settings }) => {
    const status = { level: 0, daysOverdue: 0, dueDate: invoiceDueDate(invoice) };
    const email = buildInvoiceReminderEmail(invoice, status, { client, profile, settings });
    // Payable à réception et émise aujourd'hui : pas de date à annoncer.
    if (!invoice.valid_until) return email;
    return {
        subject: email.subject,
        body: email.body.replace(DUE_WORDING, BEFORE_DUE_WORDING),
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
                ...buildBeforeDueEmail(doc, { client, profile, settings }),
                label: 'Rappel avant échéance',
                notice: [
                    doc.valid_until
                        ? `Cette facture n'est pas encore en retard : échéance le ${formatDate(invoiceDueDate(doc))}.`
                        : isPendingMaterialDeposit(doc)
                            ? "Cet acompte matériel vient d'être facturé, à régler avant la commande du matériel."
                            : "Cette facture vient d'être émise, payable à réception.",
                    scheduleNotice,
                ].filter(Boolean).join(' '),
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
                doc.valid_until
                    ? `En retard de ${status.daysOverdue} jour${status.daysOverdue > 1 ? 's' : ''}.`
                    : `Émise il y a ${status.daysOverdue} jour${status.daysOverdue > 1 ? 's' : ''}, ${isPendingMaterialDeposit(doc) ? 'à régler avant la commande du matériel' : 'payable à réception'}.`,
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
