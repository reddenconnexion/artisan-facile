/**
 * QCM « artisan actif » : quatre questions à un tap et une question libre,
 * posées une fois aux comptes qui se servent vraiment de l'appli (au moins
 * 10 documents).
 *
 * But : trouver les points de friction le plus précisément possible pour
 * les corriger vite. La question 1 situe l'endroit qui coince, la question 2
 * creuse cet endroit-là (ses choix dépendent de la réponse 1), les
 * suivantes cherchent les abandons et la correction la plus attendue.
 *
 * Ce fichier ne contient que la logique pure (questions, éligibilité, mise
 * en forme de la réponse) ; la carte est dans
 * components/ActiveArtisanSurvey.jsx.
 *
 * Les réponses partent dans la table `feedback` existante, écrites dans le
 * message. Aucune colonne ni migration dédiée.
 */

export const ACTIVE_SURVEY_MIN_DOCUMENTS = 10;
export const ACTIVE_SURVEY_MAX_SHOWS = 3;
export const ACTIVE_SURVEY_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

/** Première ligne du message : sert aussi à retrouver une réponse déjà envoyée. */
export const ACTIVE_SURVEY_PREFIX = 'QCM artisan actif';

/** Question libre finale (la cinquième). */
export const ACTIVE_SURVEY_FREE_QUESTION = {
    label: 'À corriger en premier',
    question: 'Si on ne corrigeait qu\'une seule chose cette semaine, ce serait quoi ?',
    placeholder: 'Le plus précis possible : quel écran, quel bouton, ce qui se passe…',
};

export const ACTIVE_SURVEY_QUESTIONS = [
    {
        id: 'ou',
        label: 'Où ça coince',
        question: 'Où perdez-vous le plus de temps dans l\'appli ?',
        options: [
            { value: 'devis', label: 'Faire le devis' },
            { value: 'prix', label: 'Trouver ou saisir mes prix' },
            { value: 'facture', label: 'Passer du devis à la facture' },
            { value: 'envoi', label: 'Envoyer le document au client' },
            { value: 'rien', label: 'Nulle part, ça roule' },
        ],
    },
    {
        id: 'detail',
        label: 'Précisément',
        dependsOn: 'ou',
        variants: {
            devis: {
                question: 'Dans le devis, qu\'est-ce qui coince le plus ?',
                options: [
                    { value: 'lignes', label: 'Ajouter les lignes une par une, c\'est long' },
                    { value: 'calculs', label: 'TVA, remise, acompte : je m\'y perds' },
                    { value: 'trop_de_champs', label: 'Trop de champs et de boutons, je ne sais pas où aller' },
                    { value: 'telephone', label: 'Sur le téléphone, c\'est petit ou lent' },
                ],
            },
            prix: {
                question: 'Avec vos prix, qu\'est-ce qui coince le plus ?',
                options: [
                    { value: 'liste_incomplete', label: 'Ma liste de prix est vide ou incomplète' },
                    { value: 'recherche', label: 'Retrouver un prix prend trop de temps' },
                    { value: 'pas_mes_prix', label: 'Les prix proposés ne sont pas les miens' },
                    { value: 'modifier', label: 'Modifier ou ajouter un prix est compliqué' },
                ],
            },
            facture: {
                question: 'Pour la facture, qu\'est-ce qui coince le plus ?',
                options: [
                    { value: 'transformer', label: 'Je ne trouve pas comment transformer le devis' },
                    { value: 'acompte', label: 'Les acomptes et factures partielles' },
                    { value: 'reste_brouillon', label: 'Mes factures restent en brouillon, je ne sais pas les valider' },
                    { value: 'paiement', label: 'Noter qu\'une facture est payée' },
                ],
            },
            envoi: {
                question: 'Pour l\'envoi, qu\'est-ce qui coince le plus ?',
                options: [
                    { value: 'ignore', label: 'Je ne savais pas qu\'on pouvait envoyer depuis l\'appli' },
                    { value: 'sms_whatsapp', label: 'Je préfère envoyer par SMS ou WhatsApp' },
                    { value: 'mail_confiance', label: 'Je ne sais pas ce que le client reçoit, je préfère mon mail' },
                    { value: 'pdf', label: 'Le PDF ne me convient pas tel quel' },
                ],
            },
        },
    },
    {
        id: 'apres',
        label: 'Une fois le document prêt',
        question: 'Une fois le document prêt, vous faites quoi ?',
        options: [
            { value: 'pdf_moi_meme', label: 'Je télécharge le PDF et je l\'envoie moi-même' },
            { value: 'depuis_appli', label: 'Je l\'envoie depuis l\'appli' },
            { value: 'imprime', label: 'Je l\'imprime' },
            { value: 'refait_ailleurs', label: 'Je le refais ailleurs (Word, Excel, papier)' },
        ],
    },
    {
        id: 'blocage',
        label: 'Document abandonné',
        question: 'Vous est-il arrivé d\'abandonner un document en cours de route ?',
        options: [
            { value: 'bug', label: 'Oui, un bug ou un message d\'erreur' },
            { value: 'perdu', label: 'Oui, je ne trouvais pas comment faire' },
            { value: 'trop_long', label: 'Oui, c\'était trop long' },
            { value: 'jamais', label: 'Non, jamais' },
        ],
    },
];

/** Question telle qu'elle doit être posée vu les réponses déjà données, ou null si elle saute. */
const resolveQuestion = (q, answers) => {
    if (!q.variants) return q;
    const variant = q.variants[answers[q.dependsOn]];
    return variant ? { ...q, ...variant } : null;
};

/** Questions à poser, dans l'ordre : la 2 dépend de la 1 et saute quand rien ne coince. */
export const surveySteps = (answers = {}) =>
    ACTIVE_SURVEY_QUESTIONS.map((q) => resolveQuestion(q, answers)).filter(Boolean);

const optionFor = (question, value) => question?.options.find((o) => o.value === value) || null;

export const answeredCount = (answers = {}) =>
    surveySteps(answers).filter((q) => optionFor(q, answers[q.id])).length;

/**
 * Message enregistré dans `feedback.message` : une ligne par question
 * répondue, lisible tel quel dans l'écran d'administration.
 */
export const buildSurveyMessage = (answers = {}, comment = '') => {
    const lines = [ACTIVE_SURVEY_PREFIX];
    ACTIVE_SURVEY_QUESTIONS.forEach((q, index) => {
        const option = optionFor(resolveQuestion(q, answers), answers[q.id]);
        if (option) lines.push(`${index + 1}. ${q.label} : ${option.label}`);
    });
    const text = (comment || '').trim();
    if (text) lines.push(`${ACTIVE_SURVEY_QUESTIONS.length + 1}. ${ACTIVE_SURVEY_FREE_QUESTION.label} : ${text}`);
    return lines.join('\n');
};

/** État local (localStorage) : { done, shows, lastShownAt }. */
export const parseSurveyState = (raw) => {
    try {
        const parsed = JSON.parse(raw || '{}');
        return {
            done: parsed?.done === true,
            shows: Number.isFinite(parsed?.shows) ? parsed.shows : 0,
            lastShownAt: Number.isFinite(parsed?.lastShownAt) ? parsed.lastShownAt : 0,
        };
    } catch {
        return { done: false, shows: 0, lastShownAt: 0 };
    }
};

/**
 * Faut-il proposer le QCM ? Jamais aux administrateurs ni aux comptes de
 * démonstration ; pas plus de trois fois, et pas deux fois en moins de
 * trois jours quand l'artisan l'a fermé sans répondre.
 */
export const shouldOfferActiveSurvey = ({
    isAdmin = false,
    isAnonymous = false,
    documentsCount = 0,
    alreadyAnswered = false,
    state = {},
    now = Date.now(),
} = {}) => {
    if (isAdmin || isAnonymous) return false;
    if (alreadyAnswered || state.done) return false;
    if (documentsCount < ACTIVE_SURVEY_MIN_DOCUMENTS) return false;
    if ((state.shows || 0) >= ACTIVE_SURVEY_MAX_SHOWS) return false;
    if (state.lastShownAt && now - state.lastShownAt < ACTIVE_SURVEY_SNOOZE_MS) return false;
    return true;
};

/**
 * Écrans où la carte peut apparaître : le tableau de bord et les listes
 * (/app, /app/devis, /app/clients…), jamais une fiche en cours de saisie
 * (/app/devis/123). Certains artisans rouvrent l'appli directement sur un
 * devis et ne passent pas par le tableau de bord.
 */
export const isSurveyFriendlyPath = (pathname = '') =>
    /^\/app(\/[^/]+)?\/?$/.test(pathname);
