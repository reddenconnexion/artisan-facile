// Pilote automatique (plan Pro) : ce que l'appli fait toute seule pour
// l'artisan, et quand.
//
//   1. Relancer les devis envoyés et pas encore signés (séquence de relance
//      de l'artisan : J+7, J+14, J+21 puis clôture à J+34 par défaut).
//   2. Rappeler les factures en retard (rappel amiable puis 2e rappel). La
//      mise en demeure n'est jamais envoyée seule : elle est signalée à
//      l'artisan, qui décide.
//   3. Demander un avis à la fin du chantier, quand l'artisan quitte les
//      lieux (après son pointage) : Google d'abord, puis Facebook et
//      PagesJaunes pour un client qui a déjà été sollicité ou déjà laissé un
//      avis Google (second chantier chez lui).
//   4. Prendre des nouvelles d'un ancien client, six mois ou un an après son
//      dernier chantier (désactivé par défaut : l'artisan l'active).
//   5. Résumer la journée le soir (notification).
//
// Logique pure, sans accès réseau : la même source sert l'Edge Function
// `autopilot-run` (qui envoie) et l'appli (qui montre ce qui partirait).

import { clientGreetingName } from './clientGreeting.js';
import { formatDate, formatPrice } from './format.js';
import { idsBilledByChildren, invoiceReminderStatus, buildInvoiceReminderEmail, invoiceReference, isUnpaidInvoice, WORK_STARTED_STAGES } from './unpaidInvoices.js';
import { renderTemplate } from './mailTemplate.js';

export { renderTemplate };

export const AUTOPILOT_DEFAULTS = {
    enabled: false,
    quotes: true,
    invoices: true,
    reviews: true,
    summary: true,
    // Nouvelles d'un ancien client : jamais lancé d'office (un nouveau type de
    // mail ne part pas chez les clients d'un artisan sans qu'il l'ait choisi).
    checkins: false,
    checkin_months: 6,
    // Relances de devis, rappels de factures, demandes d'avis et prises de
    // nouvelles : 'auto' (ils partent seuls) ou 'validation' (ils attendent le
    // feu vert de l'artisan dans l'écran Pilote).
    relances_mode: 'auto',
};

/** Les relances attendent-elles le feu vert de l'artisan ? */
export const relancesNeedApproval = (settings) => readAutopilotSettings(settings).relances_mode === 'validation';

/** Types de mails soumis au feu vert en mode « après vérification ». */
export const APPROVAL_KINDS = ['quote_followup', 'invoice_reminder', 'review_request', 'client_checkin'];

/** Réglages de l'artisan complétés par les valeurs par défaut. */
export const readAutopilotSettings = (raw) => ({ ...AUTOPILOT_DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) });

/** Séquence de relance des devis quand l'artisan n'en a pas défini. */
export const DEFAULT_FOLLOW_UP_STEPS = [
    { delay: 7, label: 'Première relance', context: 'Vérifier que le devis a bien été reçu et proposer de répondre à toute question immédiate.' },
    { delay: 7, label: 'Deuxième relance', context: 'Apporter de la valeur : partager un cas client similaire, une précision technique ou un comparatif pour aider à la décision.' },
    { delay: 7, label: 'Troisième relance', context: 'Proposer un appel téléphonique ou un contact via un autre canal (LinkedIn) pour lever les derniers freins.' },
    { delay: 13, label: 'Message de clôture', context: "Informer que le devis va être archivé sous peu, proposer un recontact futur si le projet se concrétise, et demander sans insister ce qui a pesé dans la décision si le client a fait un autre choix." },
];

export const TIME_ZONE = 'Europe/Paris';
// Envois aux heures de bureau, du lundi au vendredi : un mail de relance reçu
// un dimanche soir fait mauvais effet.
export const SEND_DAYS = [1, 2, 3, 4, 5];
export const SEND_START_HOUR = 9;
export const SEND_END_HOUR = 18;
export const SUMMARY_HOUR = 18;

// Garde-fous : un devis de plus de 60 jours ou expiré n'est plus relancé
// automatiquement (le client a souvent tranché), une facture en retard de
// plus de 90 jours est signalée plutôt que rappelée (elle a peut-être été
// réglée en espèces sans être pointée).
export const MAX_QUOTE_AGE_DAYS = 60;
export const MAX_AUTO_OVERDUE_DAYS = 90;
export const REVIEW_DELAY_DAYS = 2;
export const REVIEW_MAX_DAYS = 30;
export const MAX_EMAILS_PER_DAY = 15;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Date du jour, heure et jour de la semaine à Paris. */
export const parisClock = (now = new Date()) => {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
            timeZone: TIME_ZONE,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', hourCycle: 'h23', weekday: 'short',
        }).formatToParts(now).map((p) => [p.type, p.value]),
    );
    return {
        dateKey: `${parts.year}-${parts.month}-${parts.day}`,
        hour: Number(parts.hour) % 24,
        weekday: WEEKDAYS[parts.weekday],
    };
};

export const isSendingWindow = (now = new Date()) => {
    const { hour, weekday } = parisClock(now);
    return SEND_DAYS.includes(weekday) && hour >= SEND_START_HOUR && hour < SEND_END_HOUR;
};

/**
 * Prochain passage de l'envoi horaire (h05) dans la plage d'envoi.
 * Les fuseaux de Paris sont décalés d'heures entières : h05 UTC = h05 Paris.
 */
export const nextSendTime = (now = new Date()) => {
    const t = new Date(now.getTime());
    t.setUTCSeconds(0, 0);
    if (t.getUTCMinutes() >= 5 || t.getTime() < now.getTime()) t.setUTCHours(t.getUTCHours() + 1);
    t.setUTCMinutes(5);
    for (let i = 0; i < 8 * 24; i++) {
        if (isSendingWindow(t)) return t;
        t.setUTCHours(t.getUTCHours() + 1);
    }
    return t;
};

const WEEKDAY_NAMES = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

/** « aujourd'hui vers 14 h 05 », « demain vers 9 h 05 », « lundi vers 9 h 05 ». */
export const sendTimeLabel = (when, now = new Date()) => {
    const a = parisClock(when);
    const b = parisClock(now);
    const days = Math.round((Date.parse(`${a.dateKey}T00:00:00Z`) - Date.parse(`${b.dateKey}T00:00:00Z`)) / DAY_MS);
    const day = days === 0 ? "aujourd'hui" : days === 1 ? 'demain' : WEEKDAY_NAMES[a.weekday];
    return `${day} vers ${a.hour} h 05`;
};

export const isSummaryHour = (now = new Date()) => {
    const { hour, weekday } = parisClock(now);
    return SEND_DAYS.includes(weekday) && hour === SUMMARY_HOUR;
};

// Numéro de jour (jours depuis 1970) d'une date « AAAA-MM-JJ » ou d'un
// horodatage, ramené au jour calendaire de Paris.
const dayNumber = (value) => {
    if (!value) return null;
    const s = String(value);
    const key = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : parisClock(new Date(value)).dateKey;
    const t = Date.parse(`${key}T00:00:00Z`);
    return Number.isNaN(t) ? null : Math.round(t / DAY_MS);
};

export const isValidEmail = (email) => EMAIL_RE.test(String(email || '').trim());

// ── 1. Relance des devis ─────────────────────────────────────────────────────

/**
 * Relance due aujourd'hui pour un devis envoyé, ou null.
 * @returns {null | { index: number, step: object, isLast: boolean, nextCount: number }}
 */
export const dueQuoteFollowUp = (quote, steps = DEFAULT_FOLLOW_UP_STEPS, now = new Date()) => {
    if (!quote || (quote.type || 'quote') === 'invoice') return null;
    if (quote.status !== 'sent' || quote.archived_at || quote.signed_at) return null;
    if (!Array.isArray(steps) || steps.length === 0) return null;

    const today = dayNumber(now);
    const issued = dayNumber(quote.date || quote.created_at);
    if (issued == null) return null;

    const snoozed = dayNumber(quote.relance_snoozed_until);
    if (snoozed != null && snoozed > today) return null;

    const index = quote.follow_up_count || 0;
    const last = dayNumber(quote.last_followup_at);

    // Projet reporté par le client (« ce sera pour le printemps ») : à la date
    // de reprise, un mail de reprise, même si le devis a expiré entre-temps
    // (on propose de le mettre à jour) ou dépasse 60 jours.
    if (quote.relance_postponed && snoozed != null && (last == null || last < snoozed)) {
        if (today - snoozed > MAX_QUOTE_AGE_DAYS) return null;
        return { index, step: { label: 'Reprise du projet' }, isLast: false, resumed: true, nextCount: index + 1 };
    }

    // Après la reprise d'un projet reporté, la séquence compte depuis la
    // reprise, et l'expiration du devis d'origine ne l'arrête pas.
    const postponed = Boolean(quote.relance_postponed && snoozed != null);
    const start = postponed ? Math.max(issued, snoozed) : issued;
    if (today - start > MAX_QUOTE_AGE_DAYS) return null;
    const validUntil = dayNumber(quote.valid_until);
    if (!postponed && validUntil != null && validUntil < today) return null;
    if (index >= steps.length) return null;

    const reference = index === 0 || last == null ? issued : last;
    const delay = Number(steps[index]?.delay) || 0;
    if (reference + delay > today) return null;

    return { index, step: steps[index], isLast: index === steps.length - 1, nextCount: index + 1 };
};

const signatureLines = (profile) => {
    const head = ['Cordialement,', profile?.full_name || profile?.company_name].filter(Boolean).join('\n');
    // Après le marqueur « -- », l'envoi remplace ces lignes par la signature
    // HTML de l'artisan (logo, téléphone, liens).
    const sig = [profile?.company_name, profile?.phone].filter(Boolean).join('\n');
    return sig ? `${head}\n\n-- \n${sig}` : head;
};

const quoteLabel = (quote) => (quote.title ? `« ${quote.title} »` : `n°${quote.quote_number || quote.id}`);

// ── Modèles de mails, modifiables par l'artisan ──────────────────────────────
//
// Repères entre accolades, remplacés à l'envoi. Une ligne qui contient un
// repère facultatif sans valeur (pas de lien de signature, pas de téléphone,
// devis déjà expiré…) disparaît entièrement, pour ne jamais envoyer
// « Mon numéro : » tout seul. La signature est ajoutée à la fin.

// Relances de devis : un modèle par moment de la séquence.
export const QUOTE_TEMPLATE_KINDS = [
    { key: 'first', label: '1re relance', when: 'J+7' },
    { key: 'middle', label: 'Relances suivantes', when: 'J+14, J+21' },
    { key: 'last', label: 'Dernier message', when: 'J+34' },
    { key: 'resume', label: "Reprise d'un projet reporté", when: 'à la date choisie' },
];

export const QUOTE_PLACEHOLDERS = ['client', 'devis', 'montant', 'date', 'lien', 'telephone', 'validite', 'entreprise'];
const QUOTE_OPTIONAL = ['lien', 'telephone', 'validite'];

const LINK_LINE = 'Vous pouvez le consulter et le signer en ligne ici : {lien}';
const LOST_REASON_LINE = "Et si vous avez finalement fait un autre choix, aucun souci : un mot en réponse pour me dire ce qui a pesé (le prix, le délai, un autre artisan, un projet reporté…) m'aiderait beaucoup à m'améliorer.";

export const DEFAULT_QUOTE_TEMPLATES = {
    first: {
        subject: 'Votre devis {devis}',
        body: 'Bonjour {client},\n\n' +
            'Je me permets de revenir vers vous au sujet du devis {devis} ({montant} TTC) que je vous ai adressé le {date}.\n\n' +
            "L'avez-vous bien reçu ? Si vous avez la moindre question sur les travaux, le matériel ou le planning, je suis disponible pour en parler.\n\n" +
            `${LINK_LINE}\n\n` +
            "Pour information, ce devis est valable jusqu'au {validite}.",
    },
    middle: {
        subject: 'Votre projet : devis {devis}',
        body: 'Bonjour {client},\n\n' +
            'Je reviens vers vous concernant le devis {devis} ({montant} TTC).\n\n' +
            'Si certains points vous font hésiter (choix du matériel, planning, budget), je peux tout à fait adapter la proposition. ' +
            'Un simple appel suffit souvent à y voir plus clair, ou répondez directement à ce message.\n' +
            'Mon numéro : {telephone}\n\n' +
            `${LINK_LINE}\n\n` +
            "Pour information, ce devis est valable jusqu'au {validite}.",
    },
    last: {
        subject: "Devis {devis} : votre projet est-il toujours d'actualité ?",
        body: 'Bonjour {client},\n\n' +
            'Je reviens une dernière fois vers vous au sujet du devis {devis} ({montant} TTC).\n\n' +
            'Sans nouvelles de votre part, je vais classer ce dossier prochainement. ' +
            "Si votre projet est toujours d'actualité, même plus tard, il suffit de répondre à ce message ou de m'appeler : je reprendrai le dossier avec plaisir.\n" +
            'Mon numéro : {telephone}\n\n' +
            // Seul moyen de savoir pourquoi un devis n'aboutit pas : le demander,
            // une fois, au moment de classer le dossier.
            `${LOST_REASON_LINE}\n\n` +
            LINK_LINE,
    },
    resume: {
        subject: 'Votre projet : devis {devis}',
        body: 'Bonjour {client},\n\n' +
            'Comme convenu lors de notre échange, je reviens vers vous au sujet de votre projet et du devis {devis} ({montant} TTC).\n\n' +
            "Est-il toujours d'actualité ? Si les choses ont évolué depuis, je peux mettre le devis à jour et convenir avec vous d'une date pour les travaux. " +
            "Il suffit de répondre à ce message ou de m'appeler.\n" +
            'Mon numéro : {telephone}\n\n' +
            LINK_LINE,
    },
};

/** Quel modèle pour cette relance ? */
export const quoteTemplateKind = (due) => {
    if (due?.resumed) return 'resume';
    // Devis rouvert par le client après expiration : on propose de l'adapter.
    if (due?.reopened) return 'middle';
    if (due?.isLast && due.index > 0) return 'last';
    return due?.index === 0 ? 'first' : 'middle';
};

/** Modèle de l'artisan pour ce moment, à défaut celui de l'appli. */
export const quoteTemplate = (kind, settings) => {
    const custom = readAutopilotSettings(settings).quote_templates?.[kind] || {};
    const base = DEFAULT_QUOTE_TEMPLATES[kind] || DEFAULT_QUOTE_TEMPLATES.middle;
    return {
        subject: String(custom.subject || '').trim() || base.subject,
        body: String(custom.body || '').trim() || base.body,
        custom: Boolean(String(custom.subject || '').trim() || String(custom.body || '').trim()),
    };
};

/**
 * E-mail de relance d'un devis, selon l'étape : accusé de réception, puis
 * proposition d'échange, puis message de clôture (ou reprise d'un projet
 * reporté). Texte : modèle de l'artisan s'il en a écrit un.
 */
export const buildQuoteFollowUpEmail = (quote, due, { client, profile, link, settings, now = new Date(), overrides = {} } = {}) => {
    const vars = {
        client: clientGreetingName(client?.name, 'fr', client?.civility) || '',
        devis: quoteLabel(quote),
        montant: quote.total_ttc != null ? formatPrice(quote.total_ttc) : '',
        date: quote.date ? formatDate(quote.date) : '',
        lien: link || '',
        telephone: profile?.phone || '',
        validite: quote.valid_until && dayNumber(quote.valid_until) >= dayNumber(now) ? formatDate(quote.valid_until) : '',
        entreprise: profile?.company_name || profile?.full_name || '',
        ...overrides,
    };
    const tpl = quoteTemplate(quoteTemplateKind(due), settings);
    return {
        subject: renderTemplate(tpl.subject, vars, QUOTE_OPTIONAL),
        body: `${renderTemplate(tpl.body, vars, QUOTE_OPTIONAL)}\n\n${signatureLines(profile)}`,
    };
};

/** « « A » », « « A » et « B » », « « A », « B » et « C » ». */
const joinLabels = (labels) => (labels.length <= 1 ? labels.join('')
    : `${labels.slice(0, -1).join(', ')} et ${labels[labels.length - 1]}`);

/**
 * Relance préparée à la main (suggestions du tableau de bord, centre de
 * relance) : même modèle que le pilote, pour l'étape choisie par l'artisan.
 * Plusieurs devis du même client → un seul mail qui les cite tous.
 */
export const buildManualQuoteFollowUp = (quotes, {
    stepIndex = 0, isLast = false, reopened = false, client, profile, settings, appUrl = '', now = new Date(),
} = {}) => {
    const list = (Array.isArray(quotes) ? quotes : [quotes]).filter(Boolean);
    const first = list[0];
    if (!first) return { subject: '', body: '' };
    const snoozed = dayNumber(first.relance_snoozed_until);
    const last = dayNumber(first.last_followup_at);
    const resumed = !reopened && Boolean(first.relance_postponed) && snoozed != null
        && snoozed <= dayNumber(now) && (last == null || last < snoozed);
    const due = { index: stepIndex, isLast: isLast && stepIndex > 0, reopened, resumed };
    const single = list.length === 1;
    const link = single && appUrl && first.public_token ? `${appUrl.replace(/\/$/, '')}/q/${first.public_token}` : '';
    const overrides = single ? {} : {
        devis: joinLabels(list.map(quoteLabel)),
        montant: formatPrice(list.reduce((sum, q) => sum + (Number(q.total_ttc) || 0), 0)),
        validite: '',
    };
    return buildQuoteFollowUpEmail(first, due, { client, profile, link, settings, now, overrides });
};

// ── 2. Rappel des factures impayées ──────────────────────────────────────────

/**
 * Rappel de paiement dû aujourd'hui, ou null. `needsArtisan` : rappel que
 * l'appli n'envoie pas seule (mise en demeure, retard très ancien).
 */
export const dueInvoiceReminder = (invoice, billedIds = new Set(), now = new Date()) => {
    if (!invoice || invoice.type !== 'invoice' || billedIds.has(invoice.id)) return null;
    const status = invoiceReminderStatus(invoice, now);
    if (!status?.dueNow) return null;
    const needsArtisan = status.level >= 2 || status.daysOverdue > MAX_AUTO_OVERDUE_DAYS;
    return { status, needsArtisan, nextCount: (invoice.follow_up_count || 0) + 1 };
};

// ── 3. Demande d'avis ────────────────────────────────────────────────────────
//
// Le bon moment : le chantier terminé, quand l'artisan quitte les lieux, après
// avoir fermé son pointage s'il en avait ouvert un. L'appli envoie alors la
// demande tout de suite (planReviewNow, appelé par l'appli). Si le téléphone
// n'avait pas de réseau, l'envoi horaire rattrape la demande de 3 h à 7 jours
// après la fin du chantier. Pour un travail jamais marqué « terminé »
// (dépannage facturé directement), la facture payée sert de repère.

export const REVIEW_CATCH_UP_HOURS = 3;
export const REVIEW_CATCH_UP_DAYS = 7;
// Pas de mail au client en pleine nuit : hors de 8 h – 21 h, la demande
// immédiate est laissée au rattrapage du lendemain.
export const REVIEW_NOW_START_HOUR = 8;
export const REVIEW_NOW_END_HOUR = 21;

const PARTIAL_INVOICE_RE = /acompte|situation/i;
const HOUR_MS = 3600 * 1000;

/** Chantier marqué « terminé » par l'artisan. */
export const isChantierFinished = (doc) => doc?.work_stage === 'completed';

/**
 * Rattrapage : chantier terminé depuis 3 h à 7 jours. `minHours` à 0 en mode
 * « après vérification » : la demande n'est pas partie à la fin du chantier,
 * elle se présente tout de suite au feu vert de l'artisan.
 */
export const dueReviewAfterWork = (doc, now = new Date(), minHours = REVIEW_CATCH_UP_HOURS) => {
    if (!isChantierFinished(doc) || !doc.work_completed_at) return false;
    const hours = (now.getTime() - new Date(doc.work_completed_at).getTime()) / HOUR_MS;
    return hours >= minHours && hours <= REVIEW_CATCH_UP_DAYS * 24;
};

/** Repère de secours : facture payée récemment (travail jamais marqué terminé). */
export const dueReviewRequest = (invoice, now = new Date()) => {
    if (!invoice || invoice.type !== 'invoice' || invoice.status !== 'paid' || !invoice.paid_at) return false;
    if (PARTIAL_INVOICE_RE.test(invoice.title || '')) return false; // chantier pas terminé
    const days = dayNumber(now) - dayNumber(invoice.paid_at);
    return days >= REVIEW_DELAY_DAYS && days <= REVIEW_MAX_DAYS;
};

/** La demande immédiate peut-elle partir à cette heure-ci ? */
export const isReviewNowHour = (now = new Date()) => {
    const { hour } = parisClock(now);
    return hour >= REVIEW_NOW_START_HOUR && hour < REVIEW_NOW_END_HOUR;
};

// Modèle de la demande d'avis, modifiable par l'artisan (réglages du pilote :
// review_subject / review_body). Repères remplacés à l'envoi :
//   {client}     → « Mme Lafitte » (formule de politesse de la fiche client)
//   {chantier}   → « Pose de prises extérieures » (intitulé du devis)
//   {lien}       → le lien d'avis Google de l'artisan
//   {entreprise} → le nom de l'entreprise
// La signature est ajoutée à la fin, comme pour tous les mails.
//   {plateforme} → « Google », « Facebook » ou « PagesJaunes »
//   {deja_avis}  → « Vous m'aviez déjà laissé un avis Google… » quand le
//                  client en a déjà laissé un (ligne retirée sinon)
export const REVIEW_PLACEHOLDERS = ['{client}', '{chantier}', '{lien}', '{entreprise}', '{plateforme}', '{deja_avis}'];

// Plateformes d'avis, dans l'ordre où l'appli les propose à un client : un
// client déjà sollicité pour Google (ou qui y a déjà laissé un avis) se voit
// proposer Facebook au chantier suivant, puis PagesJaunes. Seules les
// plateformes dont l'artisan a renseigné le lien sont proposées.
export const REVIEW_PLATFORMS = [
    { key: 'google', label: 'Google', field: 'google_review_url' },
    { key: 'facebook', label: 'Facebook', field: 'facebook_review_url' },
    { key: 'pages_jaunes', label: 'PagesJaunes', field: 'pages_jaunes_review_url' },
];
const PLATFORM_KEYS = REVIEW_PLATFORMS.map((p) => p.key);
export const reviewPlatformLabel = (key) => REVIEW_PLATFORMS.find((p) => p.key === key)?.label || 'Google';

/** Plateformes dont l'artisan a renseigné le lien d'avis. */
export const configuredReviewPlatforms = (profile) => REVIEW_PLATFORMS
    .map((p) => ({ ...p, url: String(profile?.[p.field] || '').trim() }))
    .filter((p) => p.url);

/** Avis que le client a déjà laissés (coché sur sa fiche). */
export const clientReviewsLeft = (client) => (Array.isArray(client?.reviews_left) ? client.reviews_left : [])
    .filter((k) => PLATFORM_KEYS.includes(k));

/**
 * Plateformes pour lesquelles le pilote a déjà sollicité ce client.
 * `reviewedClients` : Map client_id → plateformes demandées, ou (ancien
 * format) Set des clients sollicités, qui l'ont tous été pour Google.
 */
export const askedReviewPlatforms = (reviewedClients, clientId) => {
    if (reviewedClients instanceof Map) return new Set(reviewedClients.get(clientId) || []);
    if (reviewedClients?.has?.(clientId)) return new Set(['google']);
    return new Set();
};

/**
 * Regroupe les demandes d'avis déjà envoyées par client (lignes de
 * autopilot_actions : client_id, platform). Les demandes d'avant le choix de
 * plateforme étaient des demandes Google.
 */
export const reviewedClientsMap = (rows = []) => {
    const map = new Map();
    for (const r of rows) {
        if (r?.client_id == null) continue;
        if (!map.has(r.client_id)) map.set(r.client_id, new Set());
        map.get(r.client_id).add(r.platform || 'google');
    }
    return map;
};

/**
 * Plateforme à proposer à ce client : la première (Google, Facebook,
 * PagesJaunes) dont l'artisan a le lien, pour laquelle le client n'a pas
 * encore été sollicité et n'a pas déjà laissé d'avis. null : rien à demander.
 */
export const nextReviewPlatform = ({ profile, client, asked = new Set() }) => {
    const left = new Set(clientReviewsLeft(client));
    return configuredReviewPlatforms(profile).find((p) => !asked.has(p.key) && !left.has(p.key)) || null;
};

export const DEFAULT_REVIEW_SUBJECT = 'Merci pour votre confiance - {entreprise}';
export const DEFAULT_REVIEW_BODY = 'Bonjour {client},\n\n' +
    "Merci encore de m'avoir fait confiance pour {chantier}. J'espère que tout fonctionne parfaitement.\n\n" +
    '{deja_avis}\n\n' +
    "Si vous êtes satisfait, un avis {plateforme} m'aiderait beaucoup : pour un artisan, c'est le meilleur moyen de se faire connaître près de chez vous. " +
    "Cela prend moins d'une minute :\n{lien}\n\n" +
    // Jamais de texte d'avis prêt à recopier : Google supprime les avis rédigés par l'entreprise.
    "Deux lignes avec vos mots suffisent : dites simplement dans quelle commune et pour quels travaux je suis intervenu.\n\n" +
    "Et si quelque chose ne va pas, dites-le moi simplement en répondant à ce message : je reviens.";

export const buildReviewRequestEmail = (invoice, { client, profile, reviewUrl, settings, platform = 'google' } = {}) => {
    const cfg = readAutopilotSettings(settings);
    const label = reviewPlatformLabel(platform);
    const left = clientReviewsLeft(client).filter((k) => k !== platform).map(reviewPlatformLabel);
    const vars = {
        client: clientGreetingName(client?.name, 'fr', client?.civility) || '',
        chantier: invoice.title ? `« ${invoice.title} »` : 'vos travaux',
        lien: reviewUrl || '',
        entreprise: profile?.company_name || profile?.full_name || 'votre artisan',
        plateforme: label,
        deja_avis: left.length
            ? `Vous m'aviez déjà laissé un avis ${left.join(' et ')} : merci encore, il m'aide beaucoup.`
            : '',
    };
    let subjectTpl = String(cfg.review_subject || '').trim() || DEFAULT_REVIEW_SUBJECT;
    let bodyTpl = String(cfg.review_body || '').trim() || DEFAULT_REVIEW_BODY;
    // Modèle écrit pour Google (« un avis Google ») : adapté à la plateforme proposée.
    if (platform !== 'google') {
        subjectTpl = subjectTpl.replace(/\bGoogle\b/g, label);
        bodyTpl = bodyTpl.replace(/\bGoogle\b/g, label);
    }
    // Le lien est la raison d'être du mail : s'il a été effacé du modèle, on le remet.
    if (!bodyTpl.includes('{lien}')) bodyTpl += '\n\n{lien}';
    return {
        subject: renderTemplate(subjectTpl, vars, ['deja_avis']),
        body: `${renderTemplate(bodyTpl, vars, ['deja_avis'])}\n\n${signatureLines(profile)}`,
    };
};

// ── 4. Nouvelles d'un ancien client ──────────────────────────────────────────
//
// Six mois (ou un an) après son dernier chantier, un message pour savoir si
// tout va bien et rester en tête pour le prochain projet. Les travaux
// suivants viennent le plus souvent d'anciens clients : encore faut-il leur
// faire signe.
//
// Qui : un client pour qui un chantier est terminé (étape « terminé », devis
// payé ou facture finale payée), sans rien depuis (aucun devis, facture,
// relance ni paiement), qui ne doit rien et n'a aucun chantier en cours ni
// projet reporté. Un seul message par chantier ; s'il refait travailler
// l'artisan, le compteur repart du nouveau chantier.
//
// Jamais d'office : l'artisan l'active (réglage `checkins`). Et jamais en
// rafale : trois par jour au plus, le temps d'écouler les anciens clients.

export const CHECKIN_MONTH_OPTIONS = [6, 12];
export const CHECKIN_DAYS = { 6: 182, 12: 365 };
export const MAX_CHECKINS_PER_DAY = 3;

/** Délai choisi par l'artisan (6 mois par défaut). */
export const readCheckinMonths = (settings) => {
    const months = Number(readAutopilotSettings(settings).checkin_months);
    return CHECKIN_MONTH_OPTIONS.includes(months) ? months : 6;
};

const SIGNED_DOC_STATUSES = ['accepted', 'billed', 'paid'];
const IN_FLIGHT_STAGES = ['planned', 'material_order', 'in_progress'];
const isQuoteDoc = (doc) => (doc?.type || 'quote') === 'quote';

/** Facture finale payée d'un devis (ni acompte ni situation). */
const hasPaidFinalInvoice = (quote, docs) => docs.some((d) => d.type === 'invoice' && d.parent_id === quote.id
    && d.status === 'paid' && !PARTIAL_INVOICE_RE.test(d.title || ''));

/**
 * Le travail de ce document est-il terminé ? Un devis : étape « terminé »,
 * devis payé ou facture finale payée. Une facture directe (dépannage sans
 * devis) : payée.
 */
const isWorkDone = (doc, docs) => {
    if (!SIGNED_DOC_STATUSES.includes(doc.status)) return false;
    if (isQuoteDoc(doc)) return isChantierFinished(doc) || doc.status === 'paid' || hasPaidFinalInvoice(doc, docs);
    if (doc.type === 'invoice') return doc.status === 'paid' && doc.parent_id == null && !PARTIAL_INVOICE_RE.test(doc.title || '');
    return false;
};

/** Dernier signe de vie d'un document : fin du chantier, paiement, signature, relance, ou sa date. */
const lastDocDay = (doc) => [doc.work_completed_at, doc.paid_at, doc.signed_at, doc.last_followup_at, doc.date || doc.created_at]
    .map(dayNumber).filter((n) => n != null).reduce((max, n) => Math.max(max, n), -Infinity);

/**
 * Anciens clients à qui prendre des nouvelles aujourd'hui, celui qui attend
 * depuis le plus longtemps d'abord.
 *
 * @param {object[]} docs  devis et factures, avec `clients` joint
 * @param {{ months?: number, now?: Date }} [options]
 * @returns {{ doc: object, client_id: *, days: number }[]}  `doc` : le chantier
 *   terminé le plus récent du client (il donne son intitulé au message).
 */
export const dueClientCheckins = (docs, { months = 6, now = new Date() } = {}) => {
    const list = (Array.isArray(docs) ? docs : []).filter((d) => d && d.client_id != null);
    const today = dayNumber(now);
    const minDays = CHECKIN_DAYS[months] || CHECKIN_DAYS[6];
    const billedIds = idsBilledByChildren(list);

    const byClient = new Map();
    for (const doc of list) {
        if (!byClient.has(doc.client_id)) byClient.set(doc.client_id, []);
        byClient.get(doc.client_id).push(doc);
    }

    const due = [];
    for (const [clientId, clientDocs] of byClient) {
        // De l'argent encore dû : c'est l'affaire des rappels de factures.
        if (clientDocs.some((d) => isUnpaidInvoice(d) && !billedIds.has(d.id))) continue;
        // Projet reporté par le client : le mail de reprise s'en charge.
        if (clientDocs.some((d) => dayNumber(d.relance_snoozed_until) > today)) continue;
        // Chantier signé pas encore terminé : on ne demande pas « tout va bien ? ».
        const signedQuotes = clientDocs.filter((d) => isQuoteDoc(d) && !d.archived_at
            && (SIGNED_DOC_STATUSES.includes(d.status) || (d.signed_at && d.status === 'sent')));
        if (signedQuotes.some((d) => IN_FLIGHT_STAGES.includes(d.work_stage || 'planned') && !isWorkDone(d, clientDocs))) continue;

        const done = clientDocs.filter((d) => isWorkDone(d, clientDocs));
        if (done.length === 0) continue; // jamais été client

        const lastDay = clientDocs.reduce((max, d) => Math.max(max, lastDocDay(d)), -Infinity);
        if (!Number.isFinite(lastDay) || today - lastDay < minDays) continue;

        // Le chantier dont on parle : le dernier devis terminé, à défaut la
        // dernière facture directe.
        const latest = (rows) => rows.reduce((best, d) => (!best || lastDocDay(d) > lastDocDay(best) ? d : best), null);
        const anchor = latest(done.filter(isQuoteDoc)) || latest(done);
        due.push({ doc: anchor, client_id: clientId, days: today - lastDay });
    }
    return due.sort((a, b) => b.days - a.days || String(a.client_id).localeCompare(String(b.client_id)));
};

// Modèle du message, modifiable par l'artisan (réglages du pilote :
// checkin_subject / checkin_body). Repères remplacés à l'envoi :
//   {client}     → « Mme Lafitte »
//   {chantier}   → « Pose de prises extérieures » (intitulé du devis), ou « vos travaux »
//   {telephone}  → le téléphone de l'artisan (ligne retirée s'il est absent)
//   {entreprise} → le nom de l'entreprise
export const CHECKIN_PLACEHOLDERS = ['{client}', '{chantier}', '{telephone}', '{entreprise}'];

export const DEFAULT_CHECKIN_SUBJECT = 'Tout se passe bien depuis les travaux ?';
export const DEFAULT_CHECKIN_BODY = 'Bonjour {client},\n\n' +
    "Cela fait maintenant quelques mois que je suis intervenu chez vous pour {chantier}. Je prends simplement de vos nouvelles : tout fonctionne comme prévu ?\n\n" +
    "S'il y a le moindre souci ou une question, dites-le moi en répondant à ce message : je préfère le savoir, et je repasse si besoin.\n\n" +
    "Et si vous avez un autre projet en tête, même pour plus tard, je suis à votre disposition pour en parler.\n" +
    'Mon numéro : {telephone}';

export const buildClientCheckinEmail = (doc, { client, profile, settings } = {}) => {
    const cfg = readAutopilotSettings(settings);
    const vars = {
        client: clientGreetingName(client?.name, 'fr', client?.civility) || '',
        chantier: doc?.title ? `« ${doc.title} »` : 'vos travaux',
        telephone: profile?.phone || '',
        entreprise: profile?.company_name || profile?.full_name || 'votre artisan',
    };
    const subjectTpl = String(cfg.checkin_subject || '').trim() || DEFAULT_CHECKIN_SUBJECT;
    const bodyTpl = String(cfg.checkin_body || '').trim() || DEFAULT_CHECKIN_BODY;
    return {
        subject: renderTemplate(subjectTpl, vars, ['telephone']),
        body: `${renderTemplate(bodyTpl, vars, ['telephone'])}\n\n${signatureLines(profile)}`,
    };
};

// ── Plan d'une exécution ─────────────────────────────────────────────────────

/**
 * Retouches de l'artisan sur les mails prévus (table autopilot_drafts) :
 * texte modifié, ou mail retenu (« Ne pas envoyer »). Clé : action_key.
 */
const toDraftMap = (drafts) => {
    if (drafts instanceof Map) return drafts;
    return new Map((Array.isArray(drafts) ? drafts : []).filter((d) => d?.action_key).map((d) => [d.action_key, d]));
};

export const applyDraft = (action, drafts) => {
    const d = toDraftMap(drafts).get(action.key);
    if (!d) return action;
    const subject = String(d.subject || '').trim();
    const body = String(d.body || '').trim();
    return {
        ...action,
        subject: subject || action.subject,
        body: body || action.body,
        edited: Boolean(subject || body),
        skipped: Boolean(d.skipped),
        approved: Boolean(d.approved),
    };
};

/** Clé d'unicité d'une action (une relance donnée n'est envoyée qu'une fois). */
export const actionKey = (kind, refId, step) => `${kind}:${refId}:${step}`;

/**
 * Liste des e-mails à envoyer maintenant pour un artisan.
 *
 * @param {object} p
 * @param {object} p.settings         réglages du pilote (readAutopilotSettings)
 * @param {object} p.profile          profil de l'artisan
 * @param {object[]} p.docs           devis et factures, avec `clients` joint
 * @param {object[]} [p.steps]        séquence de relance des devis
 * @param {Set<string>} [p.doneKeys]  actions déjà envoyées (ou échouées aujourd'hui)
 * @param {Set<*>} [p.contactedToday] clients déjà contactés aujourd'hui
 * @param {Map<*, Set<string>>|Set<*>} [p.reviewedClients] plateformes d'avis déjà demandées, par client (cf. reviewedClientsMap)
 * @param {number} [p.sentToday]      e-mails déjà envoyés aujourd'hui
 * @param {number} [p.checkinsToday]  prises de nouvelles déjà envoyées aujourd'hui
 * @param {string} [p.appUrl]         adresse de l'appli (liens de signature)
 * @param {Date} [p.now]
 * @param {boolean} [p.preview]       aperçu : ignore l'interrupteur et le plafond
 * @param {object[]|Map<string, object>} [p.drafts] retouches de l'artisan (autopilot_drafts)
 * @returns {{ actions: object[], needsArtisan: object[], awaitingApproval: object[] }}
 *   awaitingApproval : mails prêts (relances, demandes d'avis) mais retenus tant que l'artisan ne les
 *   a pas validées (mode « après vérification »). En aperçu, elles figurent
 *   aussi dans `actions`, marquées `awaitingApproval: true`.
 */
export const planAutopilotRun = ({
    settings, profile, docs, steps, doneKeys = new Set(), contactedToday = new Set(),
    reviewedClients = new Set(), sentToday = 0, checkinsToday = 0, appUrl = '', now = new Date(), preview = false, drafts = [],
}) => {
    const cfg = readAutopilotSettings(settings);
    const actions = [];
    const needsArtisan = [];
    const awaitingApproval = [];
    if (!cfg.enabled && !preview) return { actions, needsArtisan, awaitingApproval };
    const approvalMode = cfg.relances_mode === 'validation';

    const list = Array.isArray(docs) ? docs : [];
    const sequence = Array.isArray(steps) && steps.length > 0 ? steps : DEFAULT_FOLLOW_UP_STEPS;
    const billedIds = idsBilledByChildren(list);
    const contacted = new Set(contactedToday);
    const budget = preview ? Infinity : Math.max(0, MAX_EMAILS_PER_DAY - sentToday);
    const hasReviewLink = configuredReviewPlatforms(profile).length > 0;

    const reachable = (doc) => {
        const client = doc.clients;
        if (!client || client.autopilot_paused) return null;
        if (!isValidEmail(client.email)) return null;
        if (contacted.has(doc.client_id)) return null;
        return client;
    };
    const linkFor = (doc) => (appUrl && doc.public_token ? `${appUrl.replace(/\/$/, '')}/q/${doc.public_token}` : '');

    const draftByKey = toDraftMap(drafts);
    const push = (raw) => {
        if (actions.length >= budget) return;
        const action = applyDraft(raw, draftByKey);
        // Mail retenu par l'artisan : il ne part pas (l'aperçu le montre barré).
        if (action.skipped && !preview) return;
        // Mode « après vérification » : le mail attend le feu vert.
        if (approvalMode && !action.skipped && !action.approved && APPROVAL_KINDS.includes(action.kind)) {
            awaitingApproval.push(action);
            if (preview) actions.push({ ...action, awaitingApproval: true });
            return;
        }
        actions.push(action);
        if (!action.skipped) contacted.add(action.client_id);
    };

    // L'argent dû d'abord, puis les devis, puis les avis, puis les anciens clients.
    if (cfg.invoices) {
        const startedIds = new Set(list.filter((d) => WORK_STARTED_STAGES.includes(d.work_stage)).map((d) => d.id));
        for (const doc of list) {
            const due = dueInvoiceReminder(doc, billedIds, now);
            if (!due) continue;
            const key = actionKey('invoice_reminder', doc.id, due.nextCount);
            if (doneKeys.has(key) || doc.clients?.autopilot_paused) continue;
            if (due.needsArtisan) {
                needsArtisan.push({ kind: 'invoice_reminder', quote_id: doc.id, client_id: doc.client_id, amount: Number(doc.total_ttc) || 0, label: due.status.label, reference: invoiceReference(doc), daysOverdue: due.status.daysOverdue });
                continue;
            }
            const client = reachable(doc);
            if (!client) continue;
            const { subject, body } = buildInvoiceReminderEmail({ ...doc, work_started: startedIds.has(doc.parent_id) }, due.status, { client, profile, settings: cfg });
            push({ kind: 'invoice_reminder', key, quote_id: doc.id, client_id: doc.client_id, step: due.nextCount, to: client.email.trim(), subject, body, amount: Number(doc.total_ttc) || 0, label: due.status.label });
        }
    }

    if (cfg.quotes) {
        for (const doc of list) {
            const due = dueQuoteFollowUp(doc, sequence, now);
            if (!due) continue;
            const key = actionKey('quote_followup', doc.id, due.nextCount);
            if (doneKeys.has(key)) continue;
            const client = reachable(doc);
            if (!client) continue;
            const { subject, body } = buildQuoteFollowUpEmail(doc, due, { client, profile, link: linkFor(doc), settings: cfg, now });
            push({ kind: 'quote_followup', key, quote_id: doc.id, client_id: doc.client_id, step: due.nextCount, to: client.email.trim(), subject, body, amount: Number(doc.total_ttc) || 0, label: due.step?.label || `Relance ${due.nextCount}` });
        }
    }

    if (cfg.reviews && hasReviewLink) {
        // Un chantier terminé décide seul de sa demande d'avis : sa facture
        // payée ne sert plus de repère (sinon, rattrapage manqué = demande
        // tardive au paiement).
        const finishedIds = new Set(list.filter(isChantierFinished).map((d) => d.id));
        // Un client ne reçoit qu'une demande par exécution (plusieurs documents
        // du même chantier), et jamais deux fois pour la même plateforme.
        const askedThisRun = new Set();
        for (const doc of list) {
            const afterWork = dueReviewAfterWork(doc, now, approvalMode ? 0 : REVIEW_CATCH_UP_HOURS);
            const afterPayment = !afterWork && !isChantierFinished(doc) && !finishedIds.has(doc.parent_id) && dueReviewRequest(doc, now);
            if ((!afterWork && !afterPayment) || askedThisRun.has(doc.client_id)) continue;
            const key = actionKey('review_request', doc.id, 1);
            if (doneKeys.has(key)) continue;
            const client = reachable(doc);
            if (!client) continue;
            const platform = nextReviewPlatform({ profile, client, asked: askedReviewPlatforms(reviewedClients, doc.client_id) });
            if (!platform) continue; // avis déjà demandés ou laissés partout
            push(reviewAction(doc, { client, profile, platform, key, settings: cfg }));
            askedThisRun.add(doc.client_id);
        }
    }

    if (cfg.checkins) {
        // Trois par jour au plus, envoyés ou en attente de feu vert : la liste
        // des anciens clients s'écoule sur plusieurs jours, sans rafale. Un
        // message retenu par l'artisan (« Ne pas envoyer ») ne prend pas de place.
        let room = Math.max(0, MAX_CHECKINS_PER_DAY - checkinsToday);
        for (const { doc } of dueClientCheckins(list, { months: readCheckinMonths(cfg), now })) {
            const key = actionKey('client_checkin', doc.id, 1);
            if (doneKeys.has(key)) continue;
            const held = Boolean(draftByKey.get(key)?.skipped);
            if (room <= 0 && !held) continue;
            const client = reachable(doc);
            if (!client) continue;
            const { subject, body } = buildClientCheckinEmail(doc, { client, profile, settings: cfg });
            const before = actions.length + awaitingApproval.length;
            push({ kind: 'client_checkin', key, quote_id: doc.id, client_id: doc.client_id, step: 1, to: client.email.trim(), subject, body, amount: 0, label: 'Ancien client' });
            if (!held && actions.length + awaitingApproval.length > before) room -= 1;
        }
    }

    return { actions, needsArtisan, awaitingApproval };
};

const reviewAction = (doc, { client, profile, platform, key, settings }) => {
    const { subject, body } = buildReviewRequestEmail(doc, { client, profile, reviewUrl: platform.url, settings, platform: platform.key });
    return {
        kind: 'review_request', key, quote_id: doc.id, client_id: doc.client_id, step: 1, to: client.email.trim(),
        subject, body, amount: Number(doc.total_ttc) || 0, label: `Avis ${platform.label}`, platform: platform.key,
    };
};

/**
 * Demande d'avis immédiate, au moment où l'artisan termine le chantier et
 * quitte les lieux. Renvoie l'e-mail à envoyer, ou la raison de ne pas le faire.
 * @param {{ settings: object, profile: object, doc: object, reviewedClients?: Set<*>, now?: Date, drafts?: object[]|Map<string, object> }} p
 * @returns {{ action: object } | { skipped: 'pilote_off'|'no_review_link'|'not_finished'|'already_asked'|'client_paused'|'no_email'|'night'|'held_by_artisan'|'awaiting_approval' }}
 *   awaiting_approval : mode « après vérification », la demande attend le
 *   feu vert de l'artisan dans l'écran Pilote (l'envoi horaire l'enverra).
 *   already_asked : le client a déjà été sollicité (ou a déjà laissé un avis)
 *   sur toutes les plateformes dont l'artisan a le lien.
 */
export const planReviewNow = ({ settings, profile, doc, reviewedClients = new Set(), now = new Date(), drafts = [] }) => {
    const cfg = readAutopilotSettings(settings);
    if (!cfg.enabled || !cfg.reviews) return { skipped: 'pilote_off' };
    if (configuredReviewPlatforms(profile).length === 0) return { skipped: 'no_review_link' };
    if (!isChantierFinished(doc)) return { skipped: 'not_finished' };
    const client = doc.clients;
    const platform = nextReviewPlatform({ profile, client, asked: askedReviewPlatforms(reviewedClients, doc.client_id) });
    if (!platform) return { skipped: 'already_asked' };
    if (client?.autopilot_paused) return { skipped: 'client_paused' };
    if (!client || !isValidEmail(client.email)) return { skipped: 'no_email' };
    if (!isReviewNowHour(now)) return { skipped: 'night' };
    const action = applyDraft(reviewAction(doc, { client, profile, platform, key: actionKey('review_request', doc.id, 1), settings: cfg }), drafts);
    if (action.skipped) return { skipped: 'held_by_artisan' };
    if (cfg.relances_mode === 'validation' && !action.approved) return { skipped: 'awaiting_approval' };
    return { action };
};

// ── Ce que le pilote a rapporté ──────────────────────────────────────────────

/**
 * Gains du pilote : devis signés après une de ses relances, factures payées
 * après un de ses rappels (le jour même compte), demandes d'avis et mails
 * envoyés. On ne compte que ce qui suit un envoi du pilote : pas de gain
 * attribué à une relance que l'artisan a faite lui-même.
 *
 * @param {{kind: string, quote_id: number, created_at: string, status?: string}[]} actions
 * @param {{id: number, signed_at?: string, paid_at?: string, status?: string, total_ttc?: number}[]} docs
 */
export const computeAutopilotGains = (actions = [], docs = []) => {
    const sent = (actions || []).filter((a) => a && a.kind !== 'summary' && (a.status ?? 'sent') === 'sent');
    const first = new Map();
    for (const a of sent) {
        if (a.quote_id == null) continue;
        const key = `${a.kind}:${a.quote_id}`;
        const day = dayNumber(a.created_at);
        if (day != null && (!first.has(key) || day < first.get(key))) first.set(key, day);
    }
    const byId = new Map((docs || []).map((d) => [d.id, d]));
    const signed = { count: 0, amount: 0 };
    const paid = { count: 0, amount: 0 };
    for (const [key, day] of first) {
        const [kind, id] = key.split(':');
        const doc = byId.get(Number(id)) ?? byId.get(id);
        if (!doc) continue;
        if (kind === 'quote_followup' && doc.signed_at && dayNumber(doc.signed_at) >= day) {
            signed.count += 1;
            signed.amount += Number(doc.total_ttc) || 0;
        }
        if (kind === 'invoice_reminder' && doc.status === 'paid' && doc.paid_at && dayNumber(doc.paid_at) >= day) {
            paid.count += 1;
            paid.amount += Number(doc.total_ttc) || 0;
        }
    }
    return {
        signed,
        paid,
        reviews: sent.filter((a) => a.kind === 'review_request').length,
        mails: sent.length,
        total: signed.amount + paid.amount,
    };
};

// ── Résumés ──────────────────────────────────────────────────────────────────

const sum = (rows) => rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
const euros = (n) => `${Math.round(n).toLocaleString('fr-FR')} €`;
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

/**
 * Totaux par type d'action, pour les récapitulatifs (« 3 devis relancés,
 * 4 200 € »).
 */
export const summarizeActions = (rows = []) => {
    const of = (kind) => rows.filter((r) => r.kind === kind);
    const quotes = of('quote_followup');
    const invoices = of('invoice_reminder');
    const reviews = of('review_request');
    const checkins = of('client_checkin');
    return {
        quotes: { count: quotes.length, amount: sum(quotes) },
        invoices: { count: invoices.length, amount: sum(invoices) },
        reviews: { count: reviews.length },
        checkins: { count: checkins.length },
        total: quotes.length + invoices.length + reviews.length + checkins.length,
    };
};

/**
 * Notification du soir, en mots simples. null quand il n'y a rien à dire.
 * @param {{ sent?: object[], signed?: object[], paid?: object[], needsArtisan?: object[], awaitingApproval?: object[] }} day
 */
export const buildEveningSummary = ({ sent = [], signed = [], paid = [], needsArtisan = [], awaitingApproval = [] } = {}) => {
    const s = summarizeActions(sent);
    const lines = [];
    if (signed.length) lines.push(`✍️ ${plural(signed.length, 'devis signé', 'devis signés')} (${euros(sum(signed.map((d) => ({ amount: d.total_ttc }))))})`);
    if (paid.length) lines.push(`✅ ${plural(paid.length, 'facture payée', 'factures payées')} (${euros(sum(paid.map((d) => ({ amount: d.total_ttc }))))})`);
    if (s.quotes.count) lines.push(`📨 ${plural(s.quotes.count, 'devis relancé', 'devis relancés')} (${euros(s.quotes.amount)})`);
    if (s.invoices.count) lines.push(`💶 ${plural(s.invoices.count, 'rappel de facture envoyé', 'rappels de facture envoyés')} (${euros(s.invoices.amount)})`);
    if (s.reviews.count) lines.push(`⭐ ${plural(s.reviews.count, "demande d'avis envoyée", "demandes d'avis envoyées")}`);
    if (s.checkins.count) lines.push(`👋 ${plural(s.checkins.count, 'ancien client recontacté', 'anciens clients recontactés')}`);
    if (awaitingApproval.length) lines.push(`📝 ${plural(awaitingApproval.length, 'mail attend', 'mails attendent')} votre feu vert`);
    if (needsArtisan.length) lines.push(`⚠️ ${plural(needsArtisan.length, 'facture très en retard attend', 'factures très en retard attendent')} votre décision`);
    if (lines.length === 0) return null;

    const worked = s.total > 0;
    return {
        title: worked ? `Aujourd'hui, l'appli a travaillé pour vous` : 'Votre journée',
        body: lines.join('\n'),
    };
};
