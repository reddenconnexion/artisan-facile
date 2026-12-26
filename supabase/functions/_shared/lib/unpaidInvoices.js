// Relance des factures impayées : quelles factures sont en retard, quel rappel
// leur est dû, et le texte de ce rappel. Logique pure (aucun accès réseau),
// les requêtes vivent dans followUpService.

import { clientGreetingName } from './clientGreeting.js';
import { formatDate, formatPrice } from './format.js';
import { renderTemplate } from './mailTemplate.js';

// Statuts d'une facture qui n'attend plus aucun paiement.
const SETTLED_STATUSES = ['paid', 'cancelled', 'draft'];

// Délai de grâce après l'échéance avant le premier rappel, puis écart minimal
// entre deux rappels : un rappel le lendemain de l'échéance braque le client,
// un écart trop court entre deux relances aussi.
export const GRACE_DAYS = 3;
export const DAYS_BETWEEN_REMINDERS = 10;

export const REMINDER_LEVELS = [
    { label: 'Rappel amiable', tone: 'amiable' },
    { label: 'Relance ferme', tone: 'ferme' },
    { label: 'Mise en demeure', tone: 'mise_en_demeure' },
];

const DAY_MS = 24 * 60 * 60 * 1000;

const startOfDay = (value) => {
    const d = new Date(value);
    d.setHours(0, 0, 0, 0);
    return d;
};

const daysBetween = (from, to) => Math.round((startOfDay(to) - startOfDay(from)) / DAY_MS);

export const isUnpaidInvoice = (doc) =>
    doc?.type === 'invoice' && !SETTLED_STATUSES.includes(doc.status || 'draft') && !doc.archived_at;

/**
 * Documents déjà facturés par des factures filles (acompte, situation,
 * clôture — `parent_id`) : c'est la facture fille qui est due, pas le parent,
 * même quand celui-ci porte lui-même `type: 'invoice'`.
 */
export const idsBilledByChildren = (docs) => new Set(
    (docs || [])
        .filter(d => d.type === 'invoice' && d.parent_id != null && d.status !== 'cancelled')
        .map(d => d.parent_id)
);

// Même règle que le PDF de la facture : l'échéance imprimée est `valid_until`,
// à défaut la facture est payable à réception, donc à sa date d'émission.
export const invoiceDueDate = (invoice) => startOfDay(invoice.valid_until || invoice.date);

export const invoiceReference = (invoice) =>
    invoice.invoice_number || `n°${invoice.quote_number || invoice.id}`;

const MATERIAL_DEPOSIT_RE = /acompte\s+mat[ée]riel/i;
const DEPOSIT_PREFIX_RE = /^\s*(facture\s+)?(d['’]\s*)?acompte(\s+mat[ée]riel)?(\s+compl[ée]mentaire)?(\s*\([^)]*\))?\s*[-–—:]\s*/i;

/**
 * Facture d'acompte matériel : « Facture Acompte Matériel - … », ou acompte en
 * pourcentage déclaré « matériel » (ligne unique de type `material`).
 * `first_item_type` remplace `items` quand la requête ne charge pas les lignes.
 */
export const isMaterialDepositInvoice = (doc) => {
    if (doc?.type !== 'invoice') return false;
    const title = doc.title || '';
    if (MATERIAL_DEPOSIT_RE.test(title)) return true;
    return DEPOSIT_PREFIX_RE.test(title) && (doc.first_item_type ?? doc.items?.[0]?.type) === 'material';
};

/** Étapes du devis où le matériel est déjà acheté : l'acompte ne lance plus le chantier. */
export const WORK_STARTED_STAGES = ['in_progress', 'completed'];

/** Acompte matériel attendu avant de lancer le chantier (`work_started` : posé par l'appelant d'après le devis). */
export const isPendingMaterialDeposit = (invoice) => isMaterialDepositInvoice(invoice) && !invoice.work_started;

/** « votre chantier « Tableau électrique » », d'après le titre de la facture d'acompte. */
const chantierLabel = (invoice) => {
    const name = (invoice.title || '').replace(DEPOSIT_PREFIX_RE, '').trim();
    return name && !/^facture\b|acompte/i.test(name) ? `votre chantier « ${name} »` : 'votre chantier';
};

/**
 * Situation de relance d'une facture impayée à la date `today`.
 * Le compteur de rappels réutilise `follow_up_count` / `last_followup_at`,
 * les colonnes de relance déjà portées par chaque document.
 *
 * @returns {null | {
 *   daysOverdue: number, dueDate: Date, level: number, label: string,
 *   dueNow: boolean, nextReminderDate: Date | null, exhausted: boolean
 * }} null si la facture n'est pas (encore) en retard.
 */
export const invoiceReminderStatus = (invoice, today = new Date()) => {
    if (!isUnpaidInvoice(invoice)) return null;

    const dueDate = invoiceDueDate(invoice);
    const daysOverdue = daysBetween(dueDate, today);
    if (daysOverdue < 1) return null;

    const sent = invoice.follow_up_count || 0;
    const exhausted = sent >= REMINDER_LEVELS.length;
    const level = Math.min(sent, REMINDER_LEVELS.length - 1);

    // Un `last_followup_at` antérieur au premier rappel de paiement peut dater
    // de la phase devis (relances de signature) : il ne compte qu'une fois un
    // rappel de paiement envoyé.
    const lastReminder = sent > 0 && invoice.last_followup_at ? startOfDay(invoice.last_followup_at) : null;
    const nextReminderDate = exhausted
        ? null
        : lastReminder
            ? new Date(lastReminder.getTime() + DAYS_BETWEEN_REMINDERS * DAY_MS)
            : new Date(dueDate.getTime() + GRACE_DAYS * DAY_MS);

    const snoozedUntil = invoice.relance_snoozed_until ? startOfDay(invoice.relance_snoozed_until) : null;
    const snoozed = snoozedUntil && snoozedUntil > startOfDay(today);

    return {
        daysOverdue,
        dueDate,
        level,
        label: REMINDER_LEVELS[level].label,
        dueNow: !exhausted && !snoozed && startOfDay(today) >= nextReminderDate,
        nextReminderDate,
        exhausted,
    };
};

// Client professionnel : l'indemnité forfaitaire de recouvrement (40 €,
// art. L441-10 du Code de commerce) ne s'applique qu'entre professionnels.
const isProfessionalClient = (client) => Boolean(client?.siren || client?.tva_intracom);

// ── Modèles des rappels, modifiables par l'artisan ───────────────────────────
// Stockés dans les réglages du pilote (autopilot_settings.invoice_templates) et
// utilisés partout : rappels automatiques et rappels envoyés à la main.

export const INVOICE_TEMPLATE_KINDS = [
    { key: 'amiable', label: 'Rappel aimable', when: "3 jours après l'échéance" },
    { key: 'ferme', label: 'Rappel ferme', when: '10 jours plus tard' },
    { key: 'mise_en_demeure', label: 'Mise en demeure', when: 'envoyée par vous seulement' },
    { key: 'acompte_materiel', label: 'Acompte matériel', when: 'avant le chantier, 1er rappel' },
    { key: 'acompte_materiel_2', label: 'Acompte matériel', when: 'avant le chantier, 2e rappel' },
];

export const INVOICE_PLACEHOLDERS = ['client', 'facture', 'montant', 'date', 'echeance', 'retard', 'dernier_rappel', 'iban', 'indemnite', 'entreprise', 'chantier'];
const INVOICE_OPTIONAL = ['iban'];
const LEVEL_KINDS = ['amiable', 'ferme', 'mise_en_demeure'];
// Acompte matériel : le client n'est pas en retard sur des travaux faits, c'est
// son règlement qui permet de commander et de lancer le chantier. La mise en
// demeure (jamais envoyée seule) garde le texte commun.
const MATERIAL_DEPOSIT_KINDS = ['acompte_materiel', 'acompte_materiel_2', 'mise_en_demeure'];

const FACTS = "la facture {facture} du {date}, d'un montant de {montant} TTC, arrivée à échéance le {echeance}";
const IBAN_LINE = 'Pour rappel, le règlement peut se faire par virement sur le compte suivant : {iban}';
const PAID_LINE = 'Si le paiement a été effectué entre-temps, merci de ne pas tenir compte de ce message.';

export const DEFAULT_INVOICE_TEMPLATES = {
    amiable: {
        subject: 'Rappel : facture {facture} en attente de règlement',
        body: 'Bonjour {client},\n\n' +
            `Sauf erreur de notre part, ${FACTS}, n'a pas encore été réglée.\n\n` +
            "Il s'agit sans doute d'un simple oubli : pourriez-vous procéder au règlement dans les meilleurs délais ?\n\n" +
            `${IBAN_LINE}\n\n${PAID_LINE}`,
    },
    ferme: {
        subject: '2e rappel : facture {facture} impayée',
        body: 'Bonjour {client},\n\n' +
            `Malgré notre précédent rappel {dernier_rappel}, ${FACTS}, reste impayée à ce jour, soit {retard} jours de retard.\n\n` +
            'Nous vous remercions de bien vouloir régulariser la situation sous 8 jours. ' +
            'Nous vous rappelons que des pénalités de retard sont prévues aux conditions figurant sur la facture.\n\n' +
            `${IBAN_LINE}\n\n${PAID_LINE}`,
    },
    mise_en_demeure: {
        subject: 'Mise en demeure de payer : facture {facture}',
        body: 'Bonjour {client},\n\n' +
            `Malgré nos précédentes relances, ${FACTS}, reste impayée à ce jour, soit {retard} jours de retard.\n\n` +
            'Par la présente, nous vous mettons en demeure de régler la somme de {montant} TTC dans un délai de 8 jours à compter de la réception de ce courrier.\n\n' +
            "À défaut de règlement dans ce délai, nous serons contraints d'engager une procédure de recouvrement. " +
            'Les pénalités de retard prévues aux conditions de la facture seront alors exigibles{indemnite}.\n\n' +
            IBAN_LINE,
    },
    acompte_materiel: {
        subject: 'Acompte matériel pour {chantier}',
        body: 'Bonjour {client},\n\n' +
            "Pour lancer {chantier}, il me reste à recevoir l'acompte matériel de {montant} TTC (facture {facture} du {date}).\n\n" +
            "Cet acompte sert à acheter les fournitures : dès que je l'ai reçu, je commande le matériel et nous fixons ensemble la date des travaux.\n\n" +
            `${IBAN_LINE}\n\n` +
            'Si vous venez de faire le règlement, ne tenez pas compte de ce message. Et si vous avez une question, il suffit de me répondre.',
    },
    acompte_materiel_2: {
        subject: 'Acompte matériel en attente pour {chantier}',
        body: 'Bonjour {client},\n\n' +
            "Je reviens vers vous au sujet de l'acompte matériel de {montant} TTC (facture {facture} du {date}), que je n'ai pas encore reçu.\n\n" +
            "Tant qu'il n'est pas réglé, je ne peux ni commander le matériel, ni réserver une date pour {chantier}.\n\n" +
            "Si un point est à revoir ou si vous préférez décaler les travaux, dites-le moi en répondant à ce message.\n\n" +
            `${IBAN_LINE}\n\n${PAID_LINE}`,
    },
};

// Facture sans échéance : elle est payable à réception, on ne cite donc pas de
// date d'échéance que le client ne trouverait pas sur sa facture.
const DUE_WORDING = 'arrivée à échéance le {echeance}';
const ON_RECEIPT_WORDING = 'payable à réception';
const BEFORE_ORDER_WORDING = 'à régler avant la commande du matériel';

/** Modèle de l'artisan pour ce niveau de rappel, à défaut celui de l'appli. */
export const invoiceTemplate = (kind, settings) => {
    const custom = settings?.invoice_templates?.[kind] || {};
    const base = DEFAULT_INVOICE_TEMPLATES[kind] || DEFAULT_INVOICE_TEMPLATES.amiable;
    const subject = String(custom.subject || '').trim();
    const body = String(custom.body || '').trim();
    return { subject: subject || base.subject, body: body || base.body, custom: Boolean(subject || body) };
};

/**
 * E-mail de rappel pour le niveau `status.level` (aimable, ferme, mise en
 * demeure), d'après le modèle de l'artisan s'il en a écrit un. Modifiable
 * ensuite par l'artisan avant envoi.
 */
export const buildInvoiceReminderEmail = (invoice, status, { client, profile, settings } = {}) => {
    const lastReminder = invoice.last_followup_at ? formatDate(invoice.last_followup_at) : '';
    const vars = {
        client: clientGreetingName(client?.name, 'fr', client?.civility) || '',
        facture: invoiceReference(invoice),
        montant: formatPrice(invoice.total_ttc, '—'),
        date: formatDate(invoice.date),
        echeance: formatDate(status.dueDate),
        retard: String(status.daysOverdue ?? ''),
        // « du 10/09/2026 », vide s'il n'y a pas encore eu de rappel.
        dernier_rappel: lastReminder ? `du ${lastReminder}` : '',
        iban: profile?.iban || '',
        indemnite: isProfessionalClient(client)
            ? ", ainsi que l'indemnité forfaitaire pour frais de recouvrement de 40 € (article L441-10 du Code de commerce)"
            : '',
        entreprise: profile?.company_name || profile?.full_name || '',
        chantier: chantierLabel(invoice),
    };
    const pendingDeposit = isPendingMaterialDeposit(invoice);
    const kinds = pendingDeposit ? MATERIAL_DEPOSIT_KINDS : LEVEL_KINDS;
    const kind = kinds[Math.min(Math.max(status.level || 0, 0), LEVEL_KINDS.length - 1)];
    const tpl = invoiceTemplate(kind, settings);
    const template = invoice.valid_until ? tpl.body : tpl.body.replace(DUE_WORDING, pendingDeposit ? BEFORE_ORDER_WORDING : ON_RECEIPT_WORDING);
    const signature = ['Cordialement,', profile?.full_name, profile?.company_name].filter(Boolean).join('\n');
    return {
        subject: renderTemplate(tpl.subject, vars, INVOICE_OPTIONAL),
        body: `${renderTemplate(template, vars, INVOICE_OPTIONAL)}\n\n${signature}`,
    };
};
