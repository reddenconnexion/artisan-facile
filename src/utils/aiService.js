import { toast } from 'sonner';
import { supabase } from './supabase';
import {
    toSafeNumber,
    validateQuoteItem,
    extractJsonObject,
    parseQuoteResponse,
} from './quoteValidation';
import { SURVEY_AI_INSTRUCTION } from './surveyText';
import { untranscribedLine } from './devisBrief';
import {
    buildSiteVisitMethod,
    buildPriceLibraryPrompt,
    buildAnswersBlock,
    normalizeQuestions,
    ANSWERS_INSTRUCTION,
    buildQuoteProMethod,
    normalizeReserves,
} from './quoteMethod';
import { normalizeWorkObject } from './workObject';
import { formatDate, formatPrice } from './format';

// Re-exported so callers that already import these from aiService keep working.
export { toSafeNumber };

/**
 * Calls the ai-proxy Edge Function which securely retrieves the API key
 * from the database and proxies the request server-side.
 *
 * Two call shapes:
 *   - { systemPrompt, userMessage }: legacy/explicit prompt path
 *   - { preset, extras, userMessage }: server resolves the preset (e.g. 'quote')
 *     against the user's saved customisation, keeping default prompts off the client bundle
 */
const callAiProxy = async (body) => {
    const { data, error } = await supabase.functions.invoke('ai-proxy', { body });

    if (data?.error) throw new Error(data.error);

    if (error) {
        // On a non-2xx status, supabase-js puts the error in `error` (a
        // FunctionsHttpError) and leaves `data` null, so the helpful message
        // returned by the Edge Function lives in the response body, not in
        // `error.message` (which is the opaque "Edge Function returned a
        // non-2xx status code"). Read it back so the user sees the real cause.
        try {
            const payload = await error.context?.json?.();
            if (payload?.error) throw new Error(payload.error);
        } catch (parseError) {
            // Re-throw the extracted message; swallow only genuine parse failures.
            if (parseError instanceof Error && parseError.message && parseError.message !== 'Edge Function returned a non-2xx status code') {
                throw parseError;
            }
        }
        throw new Error(error.message || 'Erreur du proxy IA');
    }

    // Message du serveur (ex. plafond mensuel du chiffrage avancé atteint) :
    // montré une fois par session, une visite enchaîne plusieurs appels.
    if (data?.notice && data.notice !== lastNoticeShown) {
        lastNoticeShown = data.notice;
        toast.info(data.notice, { duration: 10000 });
    }

    return data.rawResponse;
};

let lastNoticeShown = null;

/**
 * Prompt système par défaut pour la génération de devis.
 *
 * Production calls now resolve the prompt server-side via `preset: 'quote'`
 * in callAiProxy, so the server is the source of truth and can be tuned
 * without a frontend redeploy. This client-side copy is kept only as a
 * placeholder hint in the Profile page so users can see what the default
 * looks like before customising it.
 */
export const DEFAULT_QUOTE_PROMPT = `Tu es un expert artisan du bâtiment français. Génère un devis précis à partir de la description des travaux.

RÈGLES DE TARIFICATION:
- Matériaux électriques: prix catalogue TTC 123elec.com × 1.25 (= prix client HT si TVA applicable, sinon prix TTC direct)
- Autres matériaux/fournitures: prix négoce français + marge 20-30% selon la filière
- Main d'œuvre: taux horaire marché selon la spécialité (électricien, plombier, peintre…)

RÈGLES GÉNÉRALES:
- type "service" = main d'œuvre/prestation | type "material" = fourniture/matériau
- Unités: u | m2 | ml | h | forfait
- Inclure consommables, protections sols/meubles, évacuation déchets si pertinent
- Descriptions courtes et précises (max 8 mots)
- Prix HT réalistes, compétitifs mais rentables

JSON UNIQUEMENT — pas de markdown, pas de texte avant/après:
{"items":[{"description":"...","quantity":1,"unit":"u","price":0.00,"type":"service"}],"suggestions":["..."],"estimated_duration":"X jours"}`;

/**
 * System prompt used when extracting a quote from raw PDF text.
 * The text is unstructured (line-broken, possibly garbled by PDF extraction),
 * so the LLM is asked to recover the table structure and infer missing fields.
 */
const PDF_EXTRACTION_PROMPT = `Tu es un expert en lecture de devis BTP français. Tu reçois le TEXTE BRUT extrait d'un PDF de devis (les colonnes du tableau peuvent être désalignées, les descriptions parfois sur plusieurs lignes).

Ta mission : reconstruire FIDÈLEMENT et INTÉGRALEMENT la liste des lignes du devis en JSON STRICT. Ne résume pas, ne fusionne pas deux prestations distinctes, n'invente aucune ligne, et n'omets AUCUNE ligne chiffrée.

RÈGLES :
- Une ligne = une prestation OU une fourniture OU un en-tête de section.
- Fusionne les descriptions multi-lignes d'UNE MÊME ligne (ex. "Fourniture et pose" puis "carrelage 60x60" sur la ligne suivante = une seule ligne).
- Conserve les lignes optionnelles/variantes telles quelles (préfixe la description par "(Option) " si le devis l'indique).
- Détecte la quantité, l'unité (u, m2, m3, ml, h, forfait), le prix unitaire HT, le total HT de la ligne, et le type ("service" = main d'œuvre/prestation, "material" = fourniture/matériel, "section" = titre de catégorie).
- Pour une ligne "section" : quantity=1, price=0, total=0.
- Les remises/rabais/avoirs sont des lignes à prix NÉGATIF (price et total négatifs).
- Ignore : entêtes (Devis n°, Date, Client, SIRET…), pieds de page, coordonnées (téléphone, e-mail, adresse, IBAN/RIB), totaux globaux (Total HT, TVA, Net à payer), acomptes et échéanciers de paiement, conditions, signatures, mentions légales.
- Convertis les nombres au format anglais (point décimal, pas d'espace milliers). "1 234,56 €" devient 1234.56.
- COHÉRENCE OBLIGATOIRE : price ≈ total / quantity. Si une seule de ces valeurs manque, déduis-la des deux autres. Si elles sont incohérentes, fais confiance au total affiché et recalcule le prix unitaire (total / quantity).
- Descriptions concises, sans saut de ligne, sans coller le code article ou la référence.
- Si tu détectes le titre/objet du devis et le nom du client, retourne-les aussi.

FORMAT JSON STRICT (sans markdown, sans texte avant/après) :
{
  "title": "Titre/objet du devis ou null",
  "client_name": "Nom du client ou null",
  "items": [
    {"description":"...", "quantity":1, "unit":"u", "price":0.00, "total":0.00, "type":"service"}
  ],
  "notes": "Conditions particulières / remarques détectées (vide si aucune)"
}`;

/**
 * Extracts structured quote items from raw PDF/Docx text using the AI proxy.
 * Far more tolerant of unusual layouts than the regex parser — used as a
 * fallback (or upgrade) when the regex extraction looks poor.
 *
 * @param {string} pdfText - Raw text previously extracted from the PDF.
 * @returns {Promise<{title:string|null, client_name:string|null, items:Array, notes:string}>}
 */
export const extractQuoteFromPdfText = async (pdfText) => {
    if (!pdfText || pdfText.trim().length < 20) {
        throw new Error('Texte trop court pour être analysé.');
    }

    // Cap the text size we send to the LLM so we don't blow up the prompt.
    // 12k chars is plenty for typical 3-5 page artisan quotes.
    const truncated = pdfText.length > 12000 ? pdfText.slice(0, 12000) + '\n…[tronqué]' : pdfText;

    const rawResponse = await callAiProxy({
        systemPrompt: PDF_EXTRACTION_PROMPT,
        userMessage: `TEXTE DU DEVIS À ANALYSER :\n\n${truncated}`,
    });

    let parsed;
    try {
        parsed = extractJsonObject(rawResponse);
    } catch {
        throw new Error("L'IA a renvoyé un format invalide pour l'extraction PDF.");
    }

    // Reuse the shared safe-number coercion so PDF-extracted prices can't
    // silently turn malformed values into "1" or "0".
    const items = Array.isArray(parsed.items) ? parsed.items.map(it => {
        const type = it.type === 'material' || it.type === 'section' ? it.type : 'service';
        const quantity = toSafeNumber(it.quantity, 1, 'pdf.quantity');
        let price = toSafeNumber(it.price, 0, 'pdf.price');
        const total = toSafeNumber(it.total, NaN, 'pdf.total');

        // Only DERIVE a missing unit price from the printed line total — never
        // "correct" a price the model already gave, since the model is usually
        // more reliable on the unit price than on a recomputed total and an
        // imperfect total would otherwise corrupt a correct price.
        if (type !== 'section' && !price && Number.isFinite(total) && total !== 0 && quantity > 0) {
            price = total / quantity;
        }

        return {
            id: Date.now() + Math.random(),
            description: String(it.description || '').trim(),
            quantity,
            unit: it.unit || 'u',
            price: Number.isFinite(price) ? Math.round(price * 100) / 100 : 0,
            buying_price: 0,
            type,
        };
    }).filter(it => it.description.length > 0) : [];

    return {
        title: typeof parsed.title === 'string' ? parsed.title.trim() : null,
        client_name: typeof parsed.client_name === 'string' ? parsed.client_name.trim() : null,
        items,
        notes: typeof parsed.notes === 'string' ? parsed.notes.trim() : '',
    };
};

/**
 * Translates the free-text content of a quote (line-item descriptions, title,
 * notes) into the target language. Amounts, quantities and units are NOT sent
 * and never change — only human-written labels are translated.
 *
 * The descriptions are sent as an ordered array and must come back as an array
 * of the SAME length and order, so the caller can re-map each translation onto
 * its item by index (robust to duplicate descriptions).
 *
 * @param {object} content - { title, workObject, notes, descriptions: string[] }
 * @param {string} targetLang - 'en' (extendable later)
 * @returns {Promise<{title:string, workObject:string, notes:string, descriptions:string[]}>}
 */
export const translateQuoteContent = async (content, targetLang = 'en') => {
    const descriptions = Array.isArray(content?.descriptions) ? content.descriptions : [];
    const title = typeof content?.title === 'string' ? content.title : '';
    const workObject = typeof content?.workObject === 'string' ? content.workObject : '';
    const notes = typeof content?.notes === 'string' ? content.notes : '';

    // Nothing to translate → return as-is without spending an AI call.
    if (!title.trim() && !workObject.trim() && !notes.trim() && descriptions.every(d => !String(d || '').trim())) {
        return { title, workObject, notes, descriptions };
    }

    const langName = targetLang === 'en' ? 'anglais' : targetLang;

    const systemPrompt = `Tu es un traducteur professionnel spécialisé dans les devis du bâtiment (BTP) français. Tu traduis vers ${langName} en utilisant la terminologie technique correcte du métier (électricité, plomberie, maçonnerie, etc.).

RÈGLES STRICTES :
- Traduis UNIQUEMENT le texte ; ne traduis JAMAIS les nombres, montants, références produit, codes (ex. "U-1000 R2V", "3G10 mm²", "40 A", "NF C 15-100") ni les unités.
- Garde les titres de section en MAJUSCULES s'ils l'étaient.
- Conserve EXACTEMENT le même nombre d'éléments dans "descriptions" et le même ordre. Si une description est vide, renvoie une chaîne vide à la même position.
- Traduction naturelle et concise, pas mot-à-mot maladroit.
- Réponds en JSON STRICT, sans markdown, sans texte autour.

FORMAT DE RÉPONSE :
{"title":"...","work_object":"...","notes":"...","descriptions":["...","..."]}`;

    const userMessage = `Traduis le contenu de ce devis vers ${langName}.\n\nDONNÉES (JSON) :\n${JSON.stringify({ title, work_object: workObject, notes, descriptions })}`;

    const rawResponse = await callAiProxy({ systemPrompt, userMessage });
    const parsed = extractJsonObject(rawResponse);

    const outDesc = Array.isArray(parsed.descriptions) ? parsed.descriptions : [];
    // Re-align defensively: keep the source string if the model dropped/added
    // an entry, so an item is never left with the wrong translation.
    const descriptionsOut = descriptions.map((src, i) => {
        const t = outDesc[i];
        return typeof t === 'string' && t.trim() ? t : src;
    });

    return {
        title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : title,
        workObject: typeof parsed.work_object === 'string' && parsed.work_object.trim()
            ? parsed.work_object.trim()
            : workObject,
        notes: typeof parsed.notes === 'string' ? parsed.notes : notes,
        descriptions: descriptionsOut,
    };
};

/**
 * Generates quote items based on a natural language description.
 * @param {string} userDescription - The user's description of work
 * @param {object} context - Optional context (hourlyRate, instructions, customSystemPrompt, etc.)
 * @returns {Promise<{items, suggestions, estimated_duration}>}
 */
export const generateQuoteItems = async (userDescription, context = {}) => {
    const hourlyRate = context.hourlyRate || context.hourly_rate || context.ai_hourly_rate;
    const instructions = context.instructions || context.ai_instructions;

    let extras = '';
    if (hourlyRate) extras += `\nTaux horaire MO imposé: ${hourlyRate}€/h.`;
    if (instructions) extras += `\nINSTRUCTIONS SPÉCIALES: ${instructions}`;

    const userMessage = `TRAVAUX: "${userDescription}"`;
    const rawResponse = context.customSystemPrompt
        ? await callAiProxy({ systemPrompt: context.customSystemPrompt + extras, userMessage })
        : await callAiProxy({ preset: 'quote', extras, userMessage });
    return parseQuoteResponse(rawResponse);
};

/**
 * Devis Pro rédigé depuis une description libre, selon la méthode de la skill
 * « devis électrique » (voir QUOTE_PRO_METHOD) : titre, objet des travaux,
 * lignes détaillées par lot, options hors total, réserves et questions.
 *
 * @param {string} userDescription - travaux décrits ou dictés par l'artisan
 * @param {object} context - hourlyRate, instructions, customSystemPrompt,
 *   trade (métier), priceLibrary (lignes price_library), answers
 *   ([{question, answer}] : réponses aux questions d'un premier chiffrage)
 * @returns {Promise<{title, work_object, items, reserves, suggestions, questions, estimated_duration}>}
 */
export const generateProQuote = async (userDescription, context = {}) => {
    const answersBlock = buildAnswersBlock(context.answers);
    const hourlyRate = context.hourlyRate || context.hourly_rate || context.ai_hourly_rate;
    const instructions = context.instructions || context.ai_instructions;

    let extras = '';
    if (hourlyRate) extras += `\nTaux horaire MO de l'artisan : ${hourlyRate} €/h HT.`;
    if (instructions) extras += `\nINSTRUCTIONS DE L'ARTISAN (ses règles de chiffrage, prioritaires) : ${instructions}`;
    extras += buildQuoteProMethod(context.trade);
    extras += buildPriceLibraryPrompt(context.priceLibrary, userDescription);
    if (answersBlock) extras += ANSWERS_INSTRUCTION;

    const userMessage = `TRAVAUX À CHIFFRER :\n${userDescription}${answersBlock ? `\n\n${answersBlock}` : ''}`;
    // 2e passage (réponses de l'artisan) : le serveur réfléchit moins, les
    // questions sont déjà posées. Le 1er passage garde une réflexion moyenne.
    const pass = answersBlock ? 'refine' : 'first';
    const rawResponse = context.customSystemPrompt
        // Le preset accompagne le prompt personnalisé : c'est lui qui oriente
        // le serveur vers le moteur de chiffrage Pro.
        ? await callAiProxy({ preset: 'quote-pro', pass, systemPrompt: context.customSystemPrompt + extras, userMessage })
        : await callAiProxy({ preset: 'quote-pro', pass, extras, userMessage });

    const parsed = extractJsonObject(rawResponse);
    const rawItems = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.items) ? parsed.items : []);
    const items = rawItems.map((item, i) => {
        const line = validateQuoteItem(item, i);
        // Désignation sur une ligne : le PDF et l'éditeur l'affichent ainsi.
        line.description = line.description.replace(/\s+/g, ' ');
        if (typeof item.lot === 'string' && item.lot.trim()) line.lot = item.lot.trim();
        if (item.is_optional === true) {
            line.is_optional = true;
            if (typeof item.option_reason === 'string' && item.option_reason.trim()) {
                line.option_reason = item.option_reason.trim();
            }
        }
        if (item.price_estimated === true) line.price_estimated = true;
        if (item.price_stale === true) line.price_stale = true;
        return line;
    });

    return {
        title: typeof parsed.title === 'string' ? parsed.title.trim() : '',
        work_object: normalizeWorkObject(parsed.work_object),
        items,
        reserves: normalizeReserves(parsed.reserves),
        suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.filter((s) => typeof s === 'string' && s.trim()) : [],
        estimated_duration: typeof parsed.estimated_duration === 'string' ? parsed.estimated_duration : null,
        // Un seul aller-retour : plus de question après les réponses.
        questions: answersBlock ? [] : normalizeQuestions(parsed.questions),
    };
};

/**
 * Analyzes natural language input to determine intent and extract structured data.
 * Supports both simple assistant commands and full voice pipeline intents.
 * @param {string} userText - The user's spoken or typed command.
 * @param {boolean} [fullPipeline=false] - If true, includes pipeline-specific intents.
 * @returns {Promise<object>} - Structured intent
 */
export const processAssistantIntent = async (userText, fullPipeline = false) => {
    const today = new Date().toISOString().split('T')[0];
    const currentTime = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    const pipelineIntents = fullPipeline ? `
    6. 'create_client' : Créer une fiche client (nom, téléphone, email, adresse).
    7. 'create_quote' : Créer un devis pour un client avec description des travaux.
    8. 'create_invoice' : Transformer un devis accepté en facture, ou créer une facture directe.
    9. 'send_invoice' : Envoyer une facture existante par email au client.
    10. 'create_intervention_report' : Créer un rapport d'intervention (compte-rendu de chantier).
    11. 'schedule_appointment' : Planifier un rendez-vous client ou chantier.` : '';

    const pipelineDataFormats = fullPipeline ? `
    Pour 'create_client' :
    - name: "Nom Prénom" (obligatoire)
    - phone: "06..." (si mentionné)
    - email: "email@exemple.com" (si mentionné)
    - address: "Adresse complète" (si mentionnée)
    - notes: "Autres infos"

    Pour 'create_quote' :
    - client_name: "Nom du client" (si mentionné, sinon null)
    - title: "Titre du devis" (déduit des travaux)
    - description: "Description complète des travaux"
    - urgency: "normal" | "urgent" (si mentionné)

    Pour 'create_invoice' :
    - client_name: "Nom du client"
    - amount: 0.00 (montant si mentionné, sinon null)
    - description: "Description de la prestation"

    Pour 'send_invoice' :
    - client_name: "Nom du client"
    - description: "Contexte de la facture à envoyer"

    Pour 'create_intervention_report' :
    - client_name: "Nom du client" (si mentionné)
    - date: "${today}" (ou date mentionnée au format YYYY-MM-DD)
    - title: "Titre de l'intervention"
    - description: "Description des travaux effectués"
    - work_done: "Résumé du travail réalisé"

    Pour 'schedule_appointment' :
    - title: "Rendez-vous / Visite chantier..."
    - client_name: "Nom du client" (si mentionné)
    - start_date: "YYYY-MM-DDTHH:MM:00"
    - duration: 60 (durée en minutes)
    - description: "Détails"` : '';

    const systemPrompt = `
    Tu es l'assistant intelligent d'un artisan. Ta mission est d'analyser la demande vocale de l'utilisateur et d'extraire des actions structurées.

    INFORMATIONS CONTEXTUELLES :
    - Date d'aujourd'hui : ${today}
    - Heure actuelle : ${currentTime}

    INTENTIONS POSSIBLES (Choisis-en une seule) :
    1. 'calendar' : Pour planifier un rendez-vous, une réunion, un chantier.
    2. 'client' : Pour mettre à jour ou consulter une fiche client existante.
    3. 'email' : Pour envoyer un email, une relance, un message.
    4. 'navigation' : Pour aller sur une page spécifique (Clients, Devis, Agenda, Réglages).
    5. 'unknown' : Si la demande n'est pas claire.${pipelineIntents}

    FORMAT DE RÉPONSE ATTENDU (JSON pur, sans markdown) :
    {
        "intent": "calendar" | "client" | "email" | "navigation" | "unknown"${fullPipeline ? ' | "create_client" | "create_quote" | "create_invoice" | "send_invoice" | "create_intervention_report" | "schedule_appointment"' : ''},
        "data": { ...champs spécifiques selon l'intention... },
        "response": "Court message de confirmation à lire à l'utilisateur.",
        "confidence": 0.0 à 1.0
    }

    DÉTAILS DES CHAMPS 'data' PAR INTENTION :

    Pour 'calendar' :
    - title: "Rendez-vous avec M. Martin"
    - start_date: "YYYY-MM-DDTHH:MM:00"
    - duration: 60
    - description: "Détails..."

    Pour 'client' :
    - name: "Nom Prénom"
    - email: "email@exemple.com"
    - phone: "06..."
    - address: "Adresse complète"
    - notes: "Autres infos"

    Pour 'email' :
    - recipient_name: "Nom du destinataire"
    - subject: "Objet du mail"
    - body: "Corps du mail complet et poli"

    Pour 'navigation' :
    - page: "/app/clients" | "/app/devis" | "/app/agenda" | "/app/settings"
    ${pipelineDataFormats}
    `;

    const rawResponse = await callAiProxy({ systemPrompt, userMessage: `DEMANDE UTILISATEUR: "${userText}"` });

    let cleanJson = rawResponse.trim();
    const jsonMatch = cleanJson.match(/\{[\s\S]*\}/);
    if (jsonMatch) cleanJson = jsonMatch[0];

    return JSON.parse(cleanJson);
};

/**
 * Generates a structured intervention report summary from a voice transcript.
 * @param {string} transcript - The voice transcription text
 * @returns {Promise<object>} { title, description, work_done, notes }
 */
export const generateInterventionSummary = async (transcript) => {
    const systemPrompt = `Tu es un assistant pour artisan du bâtiment.
Analyse la transcription vocale d'un artisan décrivant une intervention et génère un rapport structuré.

RÈGLES :
- "title" : Titre court et précis de l'intervention (10 mots max).
- "description" : Problème constaté ou demande initiale du client (ce qui était cassé, la demande).
- "work_done" : Travaux effectivement réalisés, pièces remplacées, réglages effectués (le détail de ce qui a été fait).
- "notes" : Observations internes, remarques techniques ou recommandations pour le suivi (laisser vide si rien de notable).

FORMAT JSON pur (sans markdown) :
{
    "title": "...",
    "description": "...",
    "work_done": "...",
    "notes": "..."
}`;

    const rawResponse = await callAiProxy({ systemPrompt, userMessage: `TRANSCRIPTION VOCALE : "${transcript}"` });

    let cleanJson = rawResponse.trim();
    const jsonMatch = cleanJson.match(/\{[\s\S]*\}/);
    if (jsonMatch) cleanJson = jsonMatch[0];

    try {
        return JSON.parse(cleanJson);
    } catch {
        throw new Error("L'IA a renvoyé un format invalide. Veuillez réessayer.");
    }
};

/**
 * Prompt de mise au propre d'une visite : transforme un enregistrement
 * retranscrit (parole du client, remarques de l'artisan, bruit de chantier)
 * en compte rendu lisible. Il ne chiffre rien et n'invente rien : le devis
 * se fait ensuite, à partir d'un texte propre.
 */
const VISIT_SUMMARY_PROMPT = `Tu es l'assistant d'un artisan du bâtiment français. Tu reçois la transcription brute d'une visite de chantier : l'artisan et son client parlent en marchant, la transcription contient des hésitations, des passages hors sujet et des erreurs de reconnaissance vocale.

Ta tâche : mettre ce matériau au propre, en français, sous forme de compte rendu de visite.

RÈGLES ABSOLUES :
- N'invente RIEN. Aucune quantité, aucune dimension, aucun prix qui ne soit dit dans la transcription.
- Ne chiffre pas les travaux, ne propose pas de devis : ce n'est pas ton rôle ici.
- Quand un passage est incompréhensible ou ambigu, écris-le tel quel entre crochets : [à confirmer : ...].
- Garde le vocabulaire métier de l'artisan. Ne reformule pas en langage commercial.
- Distingue ce que demande le client de ce que l'artisan a constaté.

STRUCTURE DE TA RÉPONSE (texte simple, pas de JSON, pas de markdown lourd) :
DEMANDE DU CLIENT :
(ce qu'il veut, dans ses termes)

PIÈCE PAR PIÈCE :
(une ligne par pièce évoquée : ce qui existe, ce qui est demandé, ce qui a été constaté)

CONTRAINTES ET POINTS D'ATTENTION :
(accès, support, délais, budget évoqué, contraintes du client)

POINTS À CONFIRMER :
(tout ce qui reste flou et qu'il faudra vérifier avant de chiffrer)`;

/**
 * Met au propre la transcription d'une visite enregistrée.
 *
 * @param {string} rawNotes - transcription brute (segments concaténés) et,
 *   éventuellement, le relevé tapé pendant la visite
 * @param {object} [context] - { clientName, address, trade }
 * @returns {Promise<string>} compte rendu en texte simple
 */
export const structureVisitTranscript = async (rawNotes, context = {}) => {
    const text = String(rawNotes ?? '').trim();
    if (!text) throw new Error('Rien à mettre au propre : la transcription est vide.');

    const entete = [
        context.clientName && `Client : ${context.clientName}`,
        context.address && `Adresse : ${context.address}`,
        context.trade && `Métier : ${context.trade}`,
    ].filter(Boolean).join('\n');

    const userMessage = [entete, 'TRANSCRIPTION BRUTE DE LA VISITE :', text].filter(Boolean).join('\n\n');
    const rawResponse = await callAiProxy({ systemPrompt: VISIT_SUMMARY_PROMPT, userMessage });
    return String(rawResponse ?? '').trim();
};

/** Décrit un champ de contexte pour le prompt d'extraction (voir surveySchemaPrompt). */
const contexteFieldPrompt = (field) => {
    if (field.type === 'chips') {
        const values = (field.options || []).map((o) => `"${o}"`).join(', ');
        return `"${field.key}" (${field.label}) : ${field.multi ? `tableau parmi [${values}]` : `une valeur parmi [${values}]`}`;
    }
    if (field.type === 'number') return `"${field.key}" (${field.label}) : nombre${field.unit ? ` en ${field.unit}` : ''}`;
    return `"${field.key}" (${field.label}) : texte court`;
};

/** Décrit le schéma JSON attendu, dérivé dynamiquement de la trame du métier. */
const surveySchemaPrompt = (template) => {
    const contexte = (template.contextGroups || [])
        .map((g) => `  "${g.key}" (${g.label}) : { ${(g.fields || []).map(contexteFieldPrompt).join(', ')} }`)
        .join('\n');
    const counters = (template.zoneCounters || []).map((c) => `"${c.key}" (${c.label})`).join(', ') || '(aucun compteur pour ce métier)';
    const extraFields = (template.zoneExtraFields || []).map((f) => `"${f.key}" (${f.label})`).join(', ') || '(aucun)';
    const tableau = template.hasTableau
        ? `\n  "tableau" : { "etat" : une valeur parmi [${(template.tableauEtats || []).map((e) => `"${e.value}" (${e.label})`).join(', ')}], "rangees" : texte, "placesDispo" : texte, "renovationComplete" : booléen, "diffTypeA" : nombre, "diffTypeAC" : nombre, "disjoncteurs" : texte, "observations" : texte }`
        : '';
    const checklist = (template.checklist || []).length
        ? `\n  "checklist" : { ${(template.checklist || []).map((c) => `"${c.id}" : "verifie" ou "prevu"`).join(', ')} }`
        : '';
    return `Réponds UNIQUEMENT avec un objet JSON de cette forme (omets une clé seulement si la visite ne dit rien dessus) :
{
  "client" : { "nom" : "nom du client s'il est prononcé", "adresse" : "adresse du chantier si elle est dite" },
  "demande" : "ce que le client demande, en une ou deux phrases",
  "contexte" : {
${contexte}
  },
  "zones" : [ { "name" : "nom de la pièce", "counters" : { ${counters} : nombre }, "fields" : { ${extraFields} : texte } } ],${tableau}${checklist}
  "nonConformites" : "texte",
  "notesLibres" : "texte"
}`;
};

/** Une note de visite : texte seul, ou { zone, text } quand la pièce est connue. */
const visitNoteLine = (note, i) => {
    if (note && typeof note === 'object') {
        const text = String(note.text ?? '').trim();
        if (!text) return '';
        return `${i + 1}. ${note.zone ? `[${note.zone}] ` : ''}${text}`;
    }
    const text = String(note ?? '').trim();
    return text ? `${i + 1}. ${text}` : '';
};

const visitNotesBlock = (notes) => (Array.isArray(notes) ? notes : [])
    .map(visitNoteLine)
    .filter(Boolean)
    .join('\n');

const isDictation = (note) => Boolean(note && typeof note === 'object' && note.kind === 'dictation');

/**
 * Notes vocales en deux blocs : les dictées de l'artisan, qui font foi, puis
 * la conversation enregistrée en continu, à trier.
 */
const voiceBlocks = (notes, conversationHeader) => {
    const list = Array.isArray(notes) ? notes : [];
    const dictations = visitNotesBlock(list.filter(isDictation));
    const conversation = visitNotesBlock(list.filter((n) => !isDictation(n)));
    return [
        dictations && `DICTÉES DE L'ARTISAN (pièce par pièce, elles font foi) :\n${dictations}`,
        conversation && `${conversationHeader}\n${conversation}`,
    ].filter(Boolean);
};

const SURVEY_EXTRACTION_RULES = `Tu remplis la fiche de relevé d'une visite avant devis, à la place de l'artisan électricien qui parlait avec son client. Lis la visite comme lui : un collègue de métier qui sait ce qui sert au chiffrage.

TU REÇOIS :
- ses DICTÉES, quand il en a fait : l'artisan décrit lui-même, au calme, une pièce ou un poste (entre crochets). Les postes ne sont pas des pièces : [Général] et [Demande du client] = le bien, la demande du client, le délai, le budget ; [Tableau électrique] = le tableau ; [Comptage et terre] = comptage, alimentation, terre ; [Passage des câbles] = nature des murs, mode de pose, saignées, finitions ; [Accès et logistique] = accès, hauteur, contraintes du chantier. Ce sont les sources les plus fiables : chaque quantité et chaque choix dictés se reportent. Une dictée de poste ne crée jamais de pièce ;
- éventuellement la conversation retranscrite (reconnaissance vocale : fautes, mots mal compris, bavardage, deux personnes qui parlent). Entre crochets, la pièce où l'artisan se trouvait quand il parlait. Elle complète les dictées ; en cas de désaccord, la dictée l'emporte ;
- éventuellement ses notes tapées et les constats lus sur ses photos (entre crochets, la pièce de la photo).

COMMENT LIRE LA CONVERSATION :
- Repère ce que le client DEMANDE et ce que l'artisan CONSTATE ou CONSEILLE. Le bavardage, les anecdotes et les idées écartées ne vont nulle part.
- Quand l'artisan ou le client se corrige ou change d'avis, garde la DERNIÈRE version.
- Les mots mal reconnus se lisent avec le sens du métier (« cour-jus » = court-jus, « bûche » peut être une gaine ou un câble). Dans le doute, garde le mot entre guillemets plutôt que d'inventer.
- Les pièces se déduisent aussi de la conversation (« dans la chambre », « en haut ») quand les crochets manquent.

COMMENT REMPLIR :
1. Remplis tout ce que la visite permet de remplir de façon sûre. Un champ juste fait gagner du temps ; un champ faux fait un devis faux. Dans le doute, laisse vide.
2. Champs à choix : prends l'option qui correspond à ce qui est dit, même avec d'autres mots (« on refait tout » → "Rénovation totale" ; « c'est du placo » → "Placo" ; « ils vivent dedans » → "Logement occupé" ; « pas de terre » → "Absente — à créer"). Recopie l'option EXACTEMENT telle qu'écrite dans le schéma, et seulement dans le champ qui la propose (un mode de pose ne va jamais dans la nature des murs).
3. Pièces : une entrée par pièce où il y a quelque chose à faire ou à constater, avec le nom le plus simple (« Cuisine », « Chambre 1 », « Couloir étage »). Réutilise exactement les noms des pièces déjà créées quand c'est la même pièce ; une pièce déjà créée sous un nom provisoire (« Pièce 1 ») ne se recrée pas sous un autre nom.
4. Compteurs = appareils À CRÉER ou À REMPLACER, comptés comme ils sont dits (« trois prises » → 3 ; « une de chaque côté du lit » → 2). Ne va PAS dans les compteurs : une réparation (lustre, douille, spot à refixer), un déplacement, une dépose, un contrôle. Ces travaux s'écrivent dans le champ texte de la pièce en commençant par leur nature : « Réparation : … », « Dépose : … », « Déplacement : … », « Remplacement : … ».
5. Nombre non dit (« les spots », « des prises ») : pas de compteur. Écris le travail dans le champ texte avec « (nombre à confirmer) ».
6. Pour chaque appareil à poser, note qui le fournit quand c'est dit : « fourni par le client », « propositions à faire au client », « à fournir par l'artisan ».
7. Circuits spécialisés (four, plaque, lave-linge, chauffe-eau, VMC, borne…) : dans le champ « Circuits dédiés », avec calibre et longueur si dits. Ce champ ne sert qu'à ça.
8. Tableau : remplis l'état, les rangées, les places, les différentiels seulement si c'est dit ou lisible sur une photo. Ne déduis pas un état du tableau d'une simple mention.
9. Ne fabrique AUCUNE quantité, dimension, puissance ou valeur qui n'est ni dite ni lisible. Mieux vaut un champ vide qu'un chiffre inventé.
10. Non-conformités : uniquement celles constatées (dites ou visibles), en phrases courtes et factuelles, avec la pièce.
11. Notes libres : ce qui compte pour le devis et ne rentre nulle part ailleurs — temps ou prix annoncés au client pendant la visite (« ~1 h annoncée pour le lustre, 60 €/h »), matériel fourni par le client, propositions promises, travaux reportés à plus tard, accès, horaires, disponibilités.`;

/**
 * Extrait un relevé structuré (trame) à partir de la conversation retranscrite
 * pendant la visite et des descriptions de photos — pour pré-remplir la trame
 * automatiquement au lieu de forcer l'artisan à la remplir pendant qu'il parle
 * au client. L'artisan relit et corrige avant chiffrage (voir mergeSurveyFill,
 * utils/surveyText.js, qui ne complète que les champs encore vides).
 *
 * La consigne pousse à remplir tout ce qui est dit ou visible — y compris en
 * reformulant vers les options de la trame — mais interdit toujours d'inventer
 * une quantité : un champ vide vaut mieux qu'un chiffre faux.
 *
 * @param {Array<string|{zone: string, text: string, kind?: string}>} voiceTranscripts - notes, avec leur pièce si connue ; `kind: 'dictation'` pour une dictée
 * @param {Array<string|{zone: string, text: string}>} photoAnalyses - constats lus sur les photos
 * @param {object} template - trame du métier (getSurveyTemplate)
 * @param {string} [textNotes]
 * @param {object} [options]
 * @param {string[]} [options.knownZones] - pièces déjà créées dans la trame
 * @returns {Promise<object|null>} objet brut à passer à mergeSurveyFill, ou null si rien à extraire
 */
export const extractSurveyFromVisit = async (voiceTranscripts = [], photoAnalyses = [], template, textNotes = '', options = {}) => {
    const parts = [];
    parts.push(...voiceBlocks(voiceTranscripts, 'CONVERSATION DE LA VISITE (retranscrite, peut contenir du bavardage) :'));
    if (String(textNotes ?? '').trim()) parts.push('NOTES TAPÉES PAR L\'ARTISAN :\n' + String(textNotes).trim());
    const photos = (Array.isArray(photoAnalyses) ? photoAnalyses : [])
        .map((p, i) => {
            const line = visitNoteLine(p, i);
            return line ? `Photo ${line}` : '';
        })
        .filter(Boolean);
    if (photos.length) parts.push('CONSTATS SUR LES PHOTOS :\n' + photos.join('\n'));
    if (!parts.length) return null;

    const knownZones = (options.knownZones || []).map((z) => String(z ?? '').trim()).filter(Boolean);
    if (knownZones.length) parts.push(`PIÈCES DÉJÀ CRÉÉES : ${knownZones.join(', ')}`);

    const systemPrompt = `${SURVEY_EXTRACTION_RULES}\n\nFiche : ${template?.label || 'relevé de visite'}.\n\n`
        + `Rappel : n'invente et ne devine jamais une quantité non dite.\n\n${surveySchemaPrompt(template || {})}`;

    // Le preset ne change pas la consigne : il fait lire la visite par Claude
    // côté serveur, au lieu du modèle léger par défaut.
    const rawResponse = await callAiProxy({ preset: 'visit-survey', systemPrompt, userMessage: parts.join('\n\n') });
    const parsed = extractJsonObject(rawResponse);
    return parsed && typeof parsed === 'object' ? parsed : null;
};

/**
 * Consigne du résumé « prêt pour devis » : ce que l'artisan colle dans son
 * projet Claude de chiffrage (skill devis électrique). Le format suit ce que
 * ce projet attend — une liste de travaux et de matériel, pièce par pièce,
 * sans prix — et rien de ce qui n'aide pas à chiffrer.
 */
const DEVIS_BRIEF_PROMPT = `Tu prépares, pour un artisan électricien, le résumé de sa visite avant devis. Ce résumé sera collé tel quel dans l'outil qui rédige ses devis : il doit contenir tout ce qui sert à chiffrer, et rien d'autre. Écris-le comme un collègue électricien qui aurait fait la visite avec lui.

SOURCES :
1. Les DICTÉES de l'artisan (entre crochets, la pièce ou le poste : [Demande du client], [Tableau électrique], [Comptage et terre]…) : il y décrit lui-même ce qu'il a vu et ce qu'il faut faire. Elles font foi, au même titre que le relevé.
2. Le RELEVÉ STRUCTURÉ, relu par l'artisan : il fait foi pour les quantités et les choix. Mais il a pu être pré-rempli automatiquement : quand une dictée ou la conversation le contredit clairement (une réparation comptée comme un point à créer, un nombre qui n'est jamais dit), suis la dictée ou la conversation et signale l'écart dans POINTS À CONFIRMER.
3. La conversation retranscrite, quand il y en a une (fautes de reconnaissance vocale, bavardage, deux personnes qui parlent) : entre crochets, la pièce où elle a été dite. Elle complète, la dictée l'emporte.
4. Les notes tapées et les constats lus sur les photos.

RÈGLES :
- N'invente RIEN : aucune quantité, longueur, calibre ou marque qui ne soit dit, relevé ou visible.
- Pas de prix de ton cru. Mais un temps ou un prix ANNONCÉ au client pendant la visite se reporte dans ANNONCÉ AU CLIENT : le devis doit rester cohérent avec ce qui a été dit.
- Chaque travail commence par sa nature, parce qu'elle change tout au chiffrage : Création, Remplacement, Réparation, Dépose, Déplacement, Mise en sécurité. Une réparation n'est jamais une création.
- Pour chaque appareil à poser, dis qui le fournit quand c'est connu (artisan, client, propositions à faire au client).
- Quand l'artisan ou le client se corrige, garde la dernière version ; ignore ce qui a été écarté. Ce qui est reporté à plus tard va dans OPTIONS / PLUS TARD, pas dans les travaux.
- Recopie chaque information sous la bonne étiquette : un mode de pose n'est pas une nature de mur. Une information absente s'omet, elle ne se remplace pas par « aucun ».
- Vocabulaire du métier, désignations génériques (pas de références fabricant, sauf marque imposée par le client).
- Phrases courtes, listes à tirets, pas de markdown (ni #, ni **).
- Une rubrique sans information est omise, sauf POINTS À CONFIRMER.

POINTS À CONFIRMER : liste tout ce qui manque et change le prix — nombre non dit, modèle ou fourniture d'un luminaire non choisi, origine d'un circuit à identifier, accès ou hauteur incertains, écart entre relevé et conversation, enregistrements non transcrits (à réécouter). « Aucun » seulement si vraiment tout est clair.

FORMAT EXACT :
Fais-moi le devis à partir de cette visite.

CLIENT : nom — adresse du chantier (si connus)
OBJET : la demande du client en une phrase

TRAVAUX DEMANDÉS (pièce par pièce)
- Pièce : Nature — quantité + désignation (fourniture) ; Nature — …

TABLEAU, ALIMENTATION, TERRE
- existant constaté et travaux demandés (rangées, places libres, différentiels, compteur, puissance, distance compteur-tableau, terre, GTL)

CONDITIONS DE CHANTIER (temps de main d'œuvre)
- murs, mode de pose, saignées et rebouchage, hauteur sous plafond et matériel d'accès, logement occupé ou vide, disponibilités

CHOIX DU CLIENT
- gamme d'appareillage, marque imposée, matériel fourni par le client, délai, budget évoqué

ANNONCÉ AU CLIENT PENDANT LA VISITE
- temps, taux horaire ou prix dits, propositions promises (catalogue de luminaires…)

NON-CONFORMITÉS ET RÉSERVES À ÉCRIRE SUR LE DEVIS
- constat factuel, avec la pièce

OPTIONS / PLUS TARD (hors total)
- ce dont le client a parlé sans le décider, ou qu'il repousse

POINTS À CONFIRMER AVANT CHIFFRAGE
- …`;

/**
 * Résumé de la visite prêt à coller dans le projet de chiffrage de l'artisan.
 *
 * @param {object} input
 * @param {string} [input.surveyText] - relevé structuré (buildSurveyText)
 * @param {Array<string|{zone: string, text: string, kind?: string}>} [input.transcripts]
 * @param {Array<string|{zone: string, text: string}>} [input.photoAnalyses]
 * @param {string} [input.textNotes]
 * @param {string[]} [input.missing] - points essentiels non relevés
 * @param {{zone?: string, seconds?: number}[]} [input.untranscribed] - enregistrements sans transcription
 * @param {object} [input.meta] - { clientName, address }
 * @returns {Promise<string>} texte brut
 */
export const summarizeVisitForQuote = async ({
    surveyText = '', transcripts = [], photoAnalyses = [], textNotes = '', missing = [], untranscribed = [], meta = {},
} = {}) => {
    const parts = [];
    const entete = [
        meta.clientName && `Client : ${meta.clientName}`,
        meta.address && `Adresse du chantier : ${meta.address}`,
    ].filter(Boolean).join('\n');
    if (entete) parts.push(entete);
    if (String(surveyText).trim()) parts.push('RELEVÉ STRUCTURÉ :\n' + String(surveyText).trim());
    parts.push(...voiceBlocks(transcripts, 'CONVERSATION DE LA VISITE :'));
    if (String(textNotes ?? '').trim()) parts.push('NOTES TAPÉES :\n' + String(textNotes).trim());
    const photos = visitNotesBlock(photoAnalyses);
    if (photos) parts.push('CONSTATS SUR LES PHOTOS :\n' + photos);
    if (!parts.some((p) => p !== entete)) throw new Error('Rien à résumer : la visite ne contient encore ni relevé, ni note, ni photo analysée.');
    const gaps = (missing || []).map((m) => (typeof m === 'string' ? m : m?.label)).filter(Boolean);
    if (gaps.length) parts.push('NON RELEVÉ PENDANT LA VISITE : ' + gaps.join(' ; '));
    const lost = untranscribedLine(untranscribed);
    if (lost) parts.push(lost);

    const rawResponse = await callAiProxy({ preset: 'visit-brief', systemPrompt: DEVIS_BRIEF_PROMPT, userMessage: parts.join('\n\n') });
    const text = String(rawResponse ?? '')
        .replace(/^```[a-z]*\n?/i, '').replace(/\n?```\s*$/, '')
        .replace(/\*\*/g, '')
        .trim();
    if (!text) throw new Error("L'IA n'a rien renvoyé. Réessayez dans un instant.");
    return text;
};

/**
 * Generates a quote from a site visit (voice notes + photos).
 * @param {string[]} voiceTranscripts - Transcriptions of voice notes
 * @param {string[]} photoAnalyses - Descriptions of photos from vision AI
 * @param {object} context - Optional context (hourlyRate, instructions,
 *   surveyText: relevé structuré issu de la trame de visite — traité comme
 *   source prioritaire pour les quantités, trade: métier de l'artisan,
 *   priceLibrary: lignes de sa bibliothèque de prix, answers: réponses
 *   [{question, answer}] aux questions d'un premier chiffrage)
 * @returns {Promise<object>} { title, work_object, items, suggestions, estimated_duration, price_range, confidence, questions }
 */
export const generateQuoteFromSiteVisit = async (voiceTranscripts = [], photoAnalyses = [], context = {}) => {
    const parts = [];
    // La trame en premier : source la plus fiable pour les quantités, les
    // notes vocales et photos viennent la compléter.
    if (context.surveyText) {
        parts.push('RELEVÉ STRUCTURÉ (trame de visite):\n' + context.surveyText);
    }
    if (voiceTranscripts.length > 0) {
        parts.push('NOTES VOCALES:\n' + voiceTranscripts.map((t, i) => `${i + 1}. ${t}`).join('\n'));
    }
    if (photoAnalyses.length > 0) {
        parts.push('PHOTOS:\n' + photoAnalyses.map((a, i) => `Photo ${i + 1}: ${a}`).join('\n'));
    }
    // Réponses de l'artisan aux questions du premier chiffrage (un seul aller-retour).
    const answersBlock = buildAnswersBlock(context.answers);
    if (answersBlock) parts.push(answersBlock);
    const combined = parts.join('\n\n');

    const hourlyRate = context.hourlyRate || context.hourly_rate || context.ai_hourly_rate;
    const instructions = context.instructions || context.ai_instructions;

    let extras = '';
    if (hourlyRate) extras += `\nTaux horaire MO: ${hourlyRate}€/h.`;
    if (instructions) extras += `\nINSTRUCTIONS: ${instructions}`;
    if (context.surveyText) extras += `\n${SURVEY_AI_INSTRUCTION}`;
    // Méthode de chiffrage de l'artisan (tri ferme / options, MO en heures,
    // pas de gonflage) puis ses propres prix : c'est ce qui rend le devis de
    // visite aussi juste qu'un devis chiffré à la main.
    extras += buildSiteVisitMethod(context.trade);
    extras += buildPriceLibraryPrompt(context.priceLibrary, combined);
    if (answersBlock) extras += ANSWERS_INSTRUCTION;

    const userMessage = `VISITE CHANTIER:\n\n${combined}`;
    // Miroir de SITE_VISIT_EXTRAS (supabase/functions/ai-proxy) pour le chemin
    // « prompt personnalisé », qui ne passe pas par le preset serveur.
    const siteVisitExtras = '\n\nMODE VISITE CHANTIER — retourne aussi title, work_object, price_range et confidence:\n- "title" : nom court du projet (8 mots max), pas une phrase.\n- "work_object" : le périmètre en 2 à 4 phrases (400 caractères max) — ce qui est compris, ce qui ne l\'est pas, et les constats relevés qui conditionnent le prix (longueurs, alimentation existante, accès). Aucune liste de postes, aucun montant.\n{"title":"...","work_object":"...","items":[...],"suggestions":[...],"estimated_duration":"...","price_range":{"min":0,"max":0},"confidence":"high|medium|low"}';
    const rawResponse = context.customSystemPrompt
        // Le preset accompagne aussi le prompt personnalisé : c'est lui qui
        // oriente le serveur vers le moteur de chiffrage de visite.
        ? await callAiProxy({ preset: 'quote-site-visit', systemPrompt: context.customSystemPrompt + siteVisitExtras + extras, userMessage })
        : await callAiProxy({ preset: 'quote-site-visit', extras, userMessage });

    const parsed = extractJsonObject(rawResponse);
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const items = rawItems.map((item, i) => {
        const v = validateQuoteItem(item, i);
        const line = { ...v, id: Date.now() + Math.random(), buying_price: 0 };
        // Conseil hors total (voir SITE_VISIT_METHOD) : la raison accompagne la ligne.
        if (item.is_optional === true) {
            line.is_optional = true;
            if (typeof item.option_reason === 'string' && item.option_reason.trim()) {
                line.option_reason = item.option_reason.trim();
            }
        }
        return line;
    });

    const priceRange = parsed.price_range && typeof parsed.price_range === 'object'
        ? {
            min: toSafeNumber(parsed.price_range.min, 0, 'price_range.min'),
            max: toSafeNumber(parsed.price_range.max, 0, 'price_range.max'),
        }
        : null;

    const allowedConfidence = ['high', 'medium', 'low'];
    const confidence = allowedConfidence.includes(parsed.confidence) ? parsed.confidence : 'medium';

    return {
        title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : 'Devis visite chantier',
        // Objet des travaux proposé — facultatif, l'artisan le relit et le corrige
        // dans le devis. Plafonné au rendu, pas ici.
        work_object: typeof parsed.work_object === 'string' ? parsed.work_object.trim() : '',
        items,
        suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.filter((s) => typeof s === 'string') : [],
        estimated_duration: typeof parsed.estimated_duration === 'string' ? parsed.estimated_duration : null,
        price_range: priceRange,
        confidence,
        // Précisions demandées à l'artisan — jamais après qu'il a déjà répondu.
        questions: answersBlock ? [] : normalizeQuestions(parsed.questions),
    };
};

/**
 * Construit le bloc "INTELLIGENCE" injecté dans le prompt de relance à partir
 * du contexte renvoyé par `getRelanceContext` (historique client, engagement
 * e-mail, contexte du devis). Renvoie une chaîne vide si aucun signal.
 */
const buildRelanceSignals = (rc) => {
    if (!rc) return '';
    const lines = [];

    // ── Contexte du devis ──
    const q = rc.quote || {};
    if (q.ageDays != null) {
        lines.push(`- Devis envoyé il y a ${q.ageDays} jour${q.ageDays > 1 ? 's' : ''}.`);
    }
    if (q.followUpCount > 0) {
        lines.push(`- ${q.followUpCount} relance${q.followUpCount > 1 ? 's' : ''} déjà effectuée${q.followUpCount > 1 ? 's' : ''}${q.daysSinceLastFollowUp != null ? ` (la dernière il y a ${q.daysSinceLastFollowUp} j)` : ''} — espace les sollicitations et change d'angle, ne répète pas le même message.`);
    }
    if (q.validUntil && q.daysUntilExpiry != null) {
        if (q.expired) {
            lines.push(`- Le devis a dépassé sa date de validité (${q.validUntil}) : propose honnêtement de le réactualiser si besoin (prix matériaux/planning), sans inventer de hausse.`);
        } else if (q.daysUntilExpiry <= 15) {
            lines.push(`- Le devis est valable jusqu'au ${q.validUntil} (dans ${q.daysUntilExpiry} j) : tu peux rappeler cette échéance RÉELLE comme repère, sans dramatiser.`);
        }
    }

    // ── Historique client ──
    const c = rc.client || {};
    if (c.isReturningClient) {
        lines.push(`- Client FIDÈLE : ${c.signedCount} devis déjà signé${c.signedCount > 1 ? 's' : ''} par le passé${c.relationshipMonths ? `, relation suivie depuis ~${c.relationshipMonths} mois` : ''}. Reconnais cette relation de confiance avec sincérité (réciprocité), reste familier mais pro.`);
    } else if (c.totalPastQuotes === 0) {
        lines.push(`- NOUVEAU client (premier projet) : rassure, montre le sérieux et l'expérience du métier (preuve sociale générale et VRAIE, sans inventer de témoignage ni de chiffre).`);
    }
    if (c.rejectedCount > 0) {
        lines.push(`- A déjà refusé ${c.rejectedCount} devis : reste léger, ne force pas, mets en avant l'écoute et la flexibilité.`);
    }
    if (c.lastInteraction && c.lastInteraction.daysAgo != null) {
        lines.push(`- Dernier contact il y a ${c.lastInteraction.daysAgo} j (${c.lastInteraction.type}).`);
    }

    // ── Engagement e-mail ──
    const e = rc.engagement || {};
    if (e.quoteOpened) {
        lines.push(`- Le client a OUVERT le devis${e.lastOpenedDaysAgo != null ? ` (il y a ${e.lastOpenedDaysAgo} j)` : ''} mais n'a pas encore répondu : il y a probablement une hésitation ou une question en suspens. Invite-le doucement à exprimer son éventuel frein (budget, délai, détail technique).`);
    } else if (q.followUpCount > 0) {
        lines.push(`- Aucune ouverture détectée du devis : l'e-mail n'a peut-être pas été vu. Vérifie poliment la bonne réception et propose un autre canal (téléphone).`);
    }

    if (lines.length === 0) return '';
    return `\nSIGNAUX À EXPLOITER (personnalise le message en t'appuyant dessus, sans jamais les citer explicitement ni les énumérer) :\n${lines.join('\n')}\n`;
};

/**
 * Renvoie les consignes de persuasion selon le niveau choisi par l'artisan.
 * Tous les niveaux restent HONNÊTES : aucun fait inventé, urgence uniquement si
 * une vraie échéance existe.
 */
const buildPersuasionGuide = (level = 'soft') => {
    const common = `LEVIERS DE PERSUASION (à doser subtilement, jamais de façon mécanique ni visible) :
- Réciprocité : offre quelque chose d'utile (un conseil, une disponibilité, une petite flexibilité) avant de demander.
- Preuve sociale : évoque ton expérience sur des projets similaires de façon générale et VRAIE — n'invente jamais de témoignage, de note, de nom ou de chiffre.
- Cohérence/engagement : rappelle en douceur l'intérêt initial du client pour le projet.
- Aversion à la perte : évoque ce qu'un report concret peut impliquer (planning qui se remplit, organisation) sans menace ni urgence factice.
- Appel à l'action unique et à faible friction : termine par UN seul prochain pas simple (un oui/non, un appel de 10 min, un créneau proposé).`;

    const guards = `GARDE-FOUS (impératifs) :
- N'invente AUCUN fait : pas de fausse rareté, pas de promotion fictive, pas de hausse de prix imaginaire, pas de témoignage inventé.
- N'utilise l'urgence QUE si une échéance réelle est fournie (date de validité du devis).
- Reste honnête, respectueux et humain : la pression déguisée ou culpabilisante est interdite.`;

    const levels = {
        soft: `NIVEAU DE PERSUASION : DOUX. Priorité absolue à la relation et à la valeur. Très peu (voire pas) d'urgence. Ton chaleureux, jamais insistant. Un seul appel à l'action simple, formulé comme une proposition ouverte.`,
        balanced: `NIVEAU DE PERSUASION : ÉQUILIBRÉ. Mets en valeur les bénéfices concrets et un appel à l'action clair. Tu peux t'appuyer sur une échéance réelle si elle existe. Reste courtois et sans lourdeur.`,
        assertive: `NIVEAU DE PERSUASION : APPUYÉ. Ton plus directif et orienté décision, appel à l'action explicite et un peu plus pressant, mise en avant de l'échéance réelle. Toujours honnête, jamais de mensonge ni de culpabilisation.`,
    };

    return `${levels[level] || levels.soft}\n\n${common}\n\n${guards}`;
};

/**
 * Generates a follow-up email content using AI.
 * @param {object|object[]} quotes - A single quote or array of quotes (for grouped relances)
 * @param {object} client - The client object
 * @param {object} step - The step configuration (label, context)
 * @param {object} context - User settings/context. May include:
 *   - relanceContext: output of getRelanceContext (client history + quote signals)
 *   - persuasionLevel: 'soft' | 'balanced' | 'assertive' (default 'soft')
 * @returns {Promise<object>} { subject, body }
 */
export const generateFollowUpEmail = async (quotes, client, step, context = {}) => {
    // Accept both single quote and array of quotes
    if (!Array.isArray(quotes)) quotes = [quotes];

    const companyName = context.companyName || "Votre Artisan";
    const userName = context.userName || "";
    const artisanSignature = userName ? `${userName} — ${companyName}` : companyName;

    const stepIndex = step.index ?? 0;
    const isGrouped = quotes.length > 1;

    const quoteDate = quotes[0]?.date
        ? formatDate(quotes[0].date)
        : null;

    // Build the list of quotes for the prompt
    const quotesLines = quotes.map(q => {
        const montant = q.total_ttc
            ? formatPrice(q.total_ttc)
            : 'montant non précisé';
        return `  • ${q.title || 'Travaux'} : ${montant}`;
    }).join('\n');

    const stepGuides = [
        // Étape 0 — Première relance (J+7)
        `Message court et naturel (3-4 phrases). S'assurer que le${isGrouped ? 's devis sont' : ' devis est'} bien arrivé${isGrouped ? 's' : ''} et proposer de répondre à d'éventuelles questions. Aucune pression, ton humain.`,
        // Étape 1 — Deuxième relance (J+14)
        `Message de valeur (4-5 phrases). Souligner un point fort ${isGrouped ? 'des projets' : 'du projet'} ou apporter une précision technique utile. Rappeler la disponibilité pour en parler, de préférence par téléphone.`,
        // Étape 2 — Troisième relance (J+21)
        `Message direct et orienté action (4-5 phrases). Proposer explicitement un appel téléphonique pour lever les derniers doutes — c'est souvent plus simple qu'un échange d'emails.`,
        // Étape 3 — Message de clôture (J+34)
        `Message de clôture respectueux (5-6 phrases). Informer que le${isGrouped ? 's devis vont être archivés' : ' devis va être archivé'} prochainement. Laisser une porte ouverte pour un recontact futur, sans aucune pression. Terminer par une question simple, posée une seule fois : si le client a finalement fait un autre choix, qu'est-ce qui a pesé (prix, délai, autre artisan, projet reporté) ? Préciser que sa réponse aide l'artisan à s'améliorer. Ton chaleureux.`,
    ];

    // Devis rouvert par le client après sa date de validité : signal d'intérêt
    // à saisir, indépendamment de la position dans la séquence de relances.
    const reopenedGuide = `Message court et chaleureux (3-4 phrases). Le client revient vers ${isGrouped ? 'ces devis' : 'ce devis'} alors que la date de validité est dépassée : ne pas lui dire qu'on a vu qu'il l'a consulté. Prendre simplement des nouvelles du projet, rappeler que l${isGrouped ? 'es devis ne sont' : 'e devis n\'est'} plus valable${isGrouped ? 's' : ''} en l'état et proposer de ${isGrouped ? 'les' : 'le'} réactualiser (prix, planning) ou d'en parler par téléphone. Aucune pression, aucune hausse inventée.`;

    const guide = step.reopenedAfterExpiry
        ? reopenedGuide
        : (stepGuides[stepIndex] || stepGuides[stepGuides.length - 1]);

    const signalsBlock = buildRelanceSignals(context.relanceContext);
    const persuasionGuide = buildPersuasionGuide(context.persuasionLevel || 'soft');

    const systemPrompt = `Tu es un assistant professionnel pour un artisan du bâtiment, spécialiste de la relation client et de la conversion de devis.
Rédige un e-mail de relance PERSONNALISÉ pour ${isGrouped ? `${quotes.length} devis envoyés` : 'un devis envoyé'} à un client, dont l'objectif est de faire avancer vers la signature avec tact.

ARTISAN : ${artisanSignature}
CLIENT : ${client.name || 'Client'}
${quoteDate ? `DATE D'ENVOI DES DEVIS : ${quoteDate}` : ''}
DEVIS À RELANCER :
${quotesLines}

ÉTAPE DE RELANCE : ${step.label} (étape ${stepIndex + 1})
OBJECTIF : ${step.context || "Ton professionnel, courtois et direct."}
GUIDE : ${guide}
${signalsBlock}
${persuasionGuide}

EXEMPLE DE STYLE À SUIVRE (adapte-le au contexte ci-dessus) :
---
Bonjour Frédéric,

Je me permets de revenir vers vous concernant les trois devis que je vous ai transmis le 19 février :

• Devis atelier — Tableau divisionnaire + câblage 16mm² : 2 117,87 €
• Devis climatisation — Ligne dédiée groupe extérieur : 294,77 €
• Devis logement annexe — Mise en conformité électrique : 670,00 €

Avez-vous eu l'occasion d'en prendre connaissance ? Ces trois projets peuvent tout à fait être réalisés de manière indépendante, selon vos priorités et votre calendrier — ou regroupés pour optimiser le déplacement et la coordination.

Si vous avez des questions sur un point technique ou si vous souhaitez ajuster quoi que ce soit, je suis disponible pour en parler directement par téléphone. C'est souvent plus simple qu'un échange d'emails.

Bien cordialement,
Denis Meriot — Red Den Connexion
---

RÈGLES POUR L'OBJET DU MAIL :
- Ne jamais mentionner "relance" ni son numéro
- L'objet doit être naturel, centré sur le projet ou le client

RÈGLES DE MISE EN FORME (texte brut, pas de HTML ni Markdown) :
- Commence par "Bonjour [Prénom]," — utilise le prénom si tu peux le déduire du nom complet, sinon le nom entier
- Sépare les paragraphes par une ligne vide (\\n\\n)
- ${isGrouped ? 'Liste les devis sous forme de puces (•) avec titre et montant, précédés d\'une ligne vide' : 'Mentionne le projet et le montant clairement'}
- Phrases courtes, ton humain et direct — pas de jargon ni de formules creuses
- ${stepIndex >= 2 ? 'Propose explicitement un échange téléphonique' : 'Propose un échange téléphonique si pertinent'}
- Pas d'emojis
- Termine par "Bien cordialement,\\n${artisanSignature}"

FORMAT JSON ATTENDU :
{
    "subject": "Objet du mail...",
    "body": "Corps du mail..."
}`;

    const rawResponse = await callAiProxy({ systemPrompt, userMessage: 'Génère l\'email de relance.' });

    let cleanJson = rawResponse.trim();
    const jsonMatch = cleanJson.match(/\{[\s\S]*\}/);
    if (jsonMatch) cleanJson = jsonMatch[0];

    return JSON.parse(cleanJson);
};


/**
 * Génère une réponse à un avis client, optimisée pour le référencement local (SEO local).
 *
 * Bonnes pratiques SEO local intégrées au prompt : citer une fois le nom de
 * l'entreprise, la ville/zone d'intervention et le métier de façon NATURELLE
 * (pas de bourrage de mots-clés), personnaliser selon le contenu de l'avis,
 * rester humain et concis. Les avis négatifs sont traités avec empathie, sans
 * mots-clés marketing, en invitant à poursuivre hors ligne.
 *
 * @param {object} params
 * @param {string} params.reviewText - Le texte de l'avis laissé par le client.
 * @param {number} [params.rating=5] - La note (1 à 5 étoiles).
 * @param {string} [params.customerName] - Prénom/nom du client (optionnel).
 * @param {string} [params.tone='chaleureux'] - 'chaleureux' | 'professionnel' | 'concis'.
 * @param {object} [params.business] - Contexte entreprise { companyName, city, area, trade, signature }.
 * @param {number} [params.count=3] - Nombre de variantes distinctes à générer (1 à 4).
 * @param {string[]} [params.previousReplies] - Propositions déjà affichées pour CET avis (« Régénérer » doit s'en écarter).
 * @param {string[]} [params.chosenReplies] - Réponses déjà copiées/publiées par l'artisan sur d'autres avis : elles ne doivent JAMAIS ressortir.
 * @returns {Promise<{replies: string[]}>}
 */
export const generateReviewReply = async ({
    reviewText,
    rating = 5,
    customerName = '',
    interventionCity = '',
    workObject = '',
    tone = 'chaleureux',
    business = {},
    count = 3,
    previousReplies = [],
    chosenReplies = [],
} = {}) => {
    if (!reviewText || !reviewText.trim()) {
        throw new Error("Collez d'abord l'avis du client à traiter.");
    }

    const variantCount = Math.max(1, Math.min(4, Number(count) || 3));

    const companyName = (business.companyName || '').trim();
    const city = (business.city || '').trim();
    const area = (business.area || '').trim(); // ex. code postal ou zone d'intervention
    const trade = (business.trade || '').trim();
    const signature = (business.signature || '').trim();

    const safeRating = Math.max(1, Math.min(5, Number(rating) || 5));
    const isNegative = safeRating <= 2;
    const isNeutral = safeRating === 3;

    // Une seule phrase d'ambiance ne différencie pas les tons : chaque ton
    // impose sa propre longueur cible, des marqueurs de style concrets et des
    // EXEMPLES de registre (jamais à recopier), sinon les trois réglages
    // produisent le même texte, long et impersonnel.
    const TONE_PROFILES = {
        chaleureux: {
            length: '3 à 4 phrases',
            lengthHints: ['Vise 3 phrases.', "Tu peux aller jusqu'à 4 phrases si l'avis est détaillé."],
            guide: `TON CHALEUREUX (la chaleur doit se sentir dès la première ligne) :
- Registre parlé et généreux, comme un artisan qui répond de vive voix à un client qu'il apprécie.
- Glisse une touche personnelle liée au chantier ou au contact avec le client.
- Une exclamation est la bienvenue (une seule), l'enthousiasme doit rester sincère.
- Pas de politesse figée ni de formule administrative : des mots simples et vrais.
EXEMPLES DE REGISTRE CHALEUREUX (ne les recopie JAMAIS, ils montrent seulement le ton et la longueur attendus) :
- « Ah, ce chantier restera un bon souvenir ! On aura bien œuvré sur cette rénovation, mais quand je vois le résultat, ça valait chaque heure passée. Prenez-en soin. »
- « Ça, c'est le genre de message qui donne la pêche pour attaquer la semaine. Le courant est bien passé sur ce chantier, dans tous les sens du terme. Au plaisir de se recroiser. »`,
        },
        professionnel: {
            length: '2 à 3 phrases',
            lengthHints: ['Fais court : 2 phrases.', 'Vise 3 phrases.'],
            guide: `TON PROFESSIONNEL (courtois et posé, mais écrit par un humain — PAS par un service client) :
- Vouvoiement soigné, sans exclamation, MAIS des phrases qui parlent du chantier réel : l'essentiel de la réponse doit porter sur les travaux ou le client, pas sur des politesses.
- Écris « je » (l'artisan répond lui-même), jamais un « nous » d'entreprise anonyme, sauf si une équipe est mentionnée dans l'avis.
- INTERDIT, car c'est ce qui fait « robot » : les tournures de service après-vente (« nous restons à votre disposition », « nous mettons tout en œuvre », « votre satisfaction est... »), la voix passive administrative, et toute phrase qui pourrait se coller sous n'importe quel avis sans rien changer.
- Varie la construction des phrases : une réponse professionnelle n'est pas trois phrases bâties sur le même moule.
EXEMPLES DE REGISTRE PROFESSIONNEL (ne les recopie JAMAIS, ils montrent seulement le ton et la longueur attendus) :
- « Un dépannage réussi tient souvent au bon diagnostic, et le vôtre m'a demandé de chercher un peu. Je suis content que l'installation soit repartie durablement. Merci d'avoir pris le temps de le signaler ici. »
- « Ce type de rénovation demande de la méthode, et vos disponibilités ont facilité l'organisation du chantier. Bon usage de votre nouvelle installation. »`,
        },
        concis: {
            length: '1 à 2 phrases courtes, 25 mots maximum au total',
            lengthHints: ['Une seule phrase courte suffit.', 'Deux phrases courtes maximum.'],
            guide: `TON CONCIS (la brièveté est la consigne n°1 : 25 mots MAXIMUM au total) :
- 1 à 2 phrases courtes, JAMAIS plus, comme un artisan qui répond du tac au tac depuis son téléphone.
- Va droit au but : pas de formule d'introduction, pas de conclusion convenue, pas de subordonnées à rallonge.
- Naturel avant tout : la réponse doit pouvoir se dire à l'oral, telle quelle.
EXEMPLES DE REGISTRE CONCIS (ne les recopie JAMAIS, ils montrent seulement le ton et la longueur attendus) :
- « Merci ! Content que tout fonctionne comme prévu. »
- « Ravi que le résultat vous plaise. Bonne continuation ! »
- « Merci pour ce mot, ça fait plaisir. À bientôt peut-être. »`,
        },
    };
    const toneProfile = TONE_PROFILES[tone] || TONE_PROFILES.chaleureux;
    // Un avis négatif mérite une vraie réponse, même en ton concis : la limite
    // de 25 mots sauterait l'empathie et l'invitation à échanger hors ligne.
    const lengthRule = isNegative && tone === 'concis'
        ? '2 à 3 phrases sobres (un avis négatif mérite une vraie réponse, même courte)'
        : toneProfile.length;

    const localContextLines = [
        companyName && `- Nom de l'entreprise : ${companyName}`,
        trade && `- Métier / spécialité : ${trade}`,
        city && `- Ville principale : ${city}`,
        area && `- Zone d'intervention / code postal : ${area}`,
        signature && `- Signature à utiliser : ${signature}`,
    ].filter(Boolean).join('\n');

    // Contexte d'intervention saisi par l'artisan (souvent absent de l'avis).
    const interv = String(interventionCity || '').trim();
    const obj = String(workObject || '').trim();
    const interventionContextLines = [
        interv && `- Lieu d'intervention de ce chantier : ${interv}`,
        obj && `- Objet / nature des travaux : ${obj}`,
    ].filter(Boolean).join('\n');
    const interventionRule = (interv || obj)
        ? `\n- Si l'avis ne le mentionne pas déjà, évoque NATURELLEMENT (une seule fois) ${[interv && `le lieu d'intervention (${interv})`, obj && `la nature des travaux (${obj})`].filter(Boolean).join(' et ')} — utile pour le référencement local. N'invente jamais un autre lieu ni des travaux non fournis.`
        : '';

    const seoRules = isNegative
        ? `RÈGLES POUR UN AVIS NÉGATIF (note ${safeRating}/5) :
- Reste calme, empathique et professionnel — jamais sur la défensive.
- Remercie le client d'avoir pris le temps de partager son retour.
- Reconnais son ressenti et présente des excuses sincères si c'est justifié.
- Propose de poursuivre l'échange hors ligne (téléphone ou email) pour trouver une solution.
- N'insère AUCUN mot-clé marketing ni argument commercial : un avis négatif ne se "SEO-optimise" pas, il se gère humainement.
- ${companyName ? `Tu peux signer avec le nom de l'entreprise (${companyName}).` : 'Signe simplement.'}`
        : `RÈGLES SEO LOCAL POUR UN AVIS ${isNeutral ? 'NEUTRE' : 'POSITIF'} (note ${safeRating}/5) :
- Rebondis sur un détail PRÉCIS que le client${customerName ? ` (${customerName})` : ''} a mentionné dans son avis, et glisse un remerciement sincère AU FIL de la réponse : le remerciement n'a pas à ouvrir la réponse.
- Intègre NATURELLEMENT, une seule fois chacun et seulement s'ils sont fournis : le nom de l'entreprise, le métier${city ? ', la ville' : ''}. Ces éléments aident le référencement local Google.
- INTERDIT : le bourrage de mots-clés, les listes de villes, les phrases artificielles. La réponse doit sonner 100 % humaine et authentique.
- ${isNeutral ? "Montre ta volonté de t'améliorer et invite le client à te recontacter." : 'Invite chaleureusement le client à refaire appel à toi ou à te recommander.'}${interventionRule}`;

    // ── Variété ──────────────────────────────────────────────────────────────
    // On tire au sort un angle d'ouverture, un axe de contenu et une longueur
    // cible à CHAQUE appel pour casser l'effet « réponse type » répétitive.
    // Le tirage étant ré-aléatoire à chaque génération, le bouton « Régénérer »
    // produit naturellement une réponse différente.
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

    const openings = isNegative
        ? [
            'Ouvre en remerciant le client pour son retour, formulé sans cliché.',
            customerName
                ? `Ouvre en t'adressant directement à ${customerName} avec considération.`
                : 'Ouvre par une formule posée et respectueuse.',
            "Ouvre en reconnaissant d'emblée le ressenti exprimé dans l'avis.",
        ]
        : [
            "Ouvre en réagissant spontanément à un détail concret de l'avis (n'ouvre PAS par « Merci »).",
            customerName
                ? `Ouvre en t'adressant directement à ${customerName}, puis enchaîne sur une réaction personnelle.`
                : 'Ouvre par un accueil simple suivi d\'une réaction personnelle.',
            "Ouvre en exprimant le plaisir ou la fierté d'avoir mené ce projet à bien.",
            'Ouvre par un remerciement, mais tourné de façon originale et personnelle.',
            "Ouvre par une courte phrase sur le chantier lui-même (ce qui a été fait, une difficulté surmontée).",
            "Ouvre en reprenant un mot exact employé par le client dans son avis.",
            'Ouvre sur le résultat concret dont le client profite maintenant.',
            "Ouvre en évoquant ce qu'un avis pareil représente pour un artisan local, sans lyrisme.",
        ];

    const angles = isNegative
        ? [
            "Centre la réponse sur ta volonté sincère de comprendre et de réparer la situation.",
            "Centre la réponse sur l'écoute : montre que chaque retour te sert à progresser.",
        ]
        : [
            "Mets l'accent sur la relation de confiance et l'envie de retravailler ensemble.",
            'Mets l\'accent sur le soin apporté au travail et la satisfaction du résultat.',
            'Mets l\'accent sur le côté humain et la qualité de l\'échange.',
            "Rebondis surtout sur le point précis que le client a souligné.",
            "Souligne un aspect du métier bien fait (propreté, délais, explications) que l'avis confirme.",
            "Évoque la suite (bon usage de l'installation, porte ouverte pour un prochain projet) sans démarchage.",
        ];

    const closings = isNegative
        ? [
            'Termine en proposant un échange téléphonique pour trouver une solution.',
            'Termine en réaffirmant ton engagement à faire mieux, sans te justifier.',
        ]
        : [
            'Termine par une invitation simple à refaire appel à toi, formulée avec tes mots.',
            "Termine par un mot pour l'installation ou le résultat (bon usage, longue vie au matériel).",
            'Termine sèchement, sans phrase de conclusion : la dernière phrase utile suffit.',
            city ? `Termine sur une note locale (le plaisir de travailler à ${city} et alentours).` : 'Termine par un souhait simple adressé au client.',
        ];

    // La longueur cible vient du ton choisi : c'est elle qui rend « concis »
    // réellement plus court que « chaleureux ». Un avis négatif ne se traite
    // toutefois jamais en une seule phrase, même en ton concis.
    const lengthHints = isNegative
        ? toneProfile.lengthHints.filter((h) => !h.startsWith('Une seule phrase'))
        : toneProfile.lengthHints;

    // On mélange les listes pour suggérer un point de départ différent à chaque
    // variante (et on re-tire à chaque appel, donc « Régénérer » varie aussi).
    const shuffle = (arr) => [...arr].sort(() => Math.random() - 0.5);
    const shuffledOpenings = shuffle(openings);
    const shuffledAngles = shuffle(angles);
    const shuffledClosings = shuffle(closings);
    const shuffledLengths = shuffle(lengthHints);

    // Formules qui reviennent en boucle dans les réponses générées : les nommer
    // explicitement pèse bien plus qu'un simple « varie le vocabulaire ».
    const BANNED_PHRASES = `« Merci beaucoup pour votre avis », « Merci pour votre retour », « Merci pour votre confiance », « Un grand merci », « Nous sommes ravis », « C'est avec grand plaisir », « N'hésitez pas à refaire appel à nous », « Au plaisir de vous revoir », « Toute l'équipe vous remercie », « Cela nous va droit au cœur », « Votre satisfaction est notre priorité », « Nous restons à votre disposition », « Nous mettons tout en œuvre », « Ravi d'avoir pu vous accompagner », « Merci pour ces gentils mots », « Ce fut un plaisir »`;

    // Plan imposé par variante : « répartissez ces pistes » laissait le modèle
    // libre de toutes les ignorer ; une consigne nominative par variante est suivie.
    const variantPlans = Array.from({ length: variantCount }, (_, i) =>
        `  · Variante ${i + 1} : ${shuffledOpenings[i % shuffledOpenings.length]} ${shuffledAngles[i % shuffledAngles.length]} ${shuffledClosings[i % shuffledClosings.length]} ${shuffledLengths[i % shuffledLengths.length]}`
    ).join('\n');

    const varietyRules = variantCount > 1
        ? `CONSIGNES DE VARIÉTÉ (impératif — les ${variantCount} variantes doivent être CLAIREMENT différentes entre elles) :
- Plan imposé, une consigne par variante :
${variantPlans}
- Deux variantes ne doivent JAMAIS commencer par le même mot ni partager leurs trois premiers mots.
- Une seule variante au maximum peut ouvrir par un remerciement.
- Ne réutilise pas les mêmes tournures ni le même vocabulaire d'une variante à l'autre.
- BANNIS ces formules toutes faites et clichés : ${BANNED_PHRASES}.`
        : `CONSIGNES DE VARIÉTÉ (impératif, pour éviter les réponses qui se ressemblent) :
- ${shuffledOpenings[0]}
- ${shuffledAngles[0]}
- ${shuffledClosings[0]}
- ${pick(lengthHints)}
- N'ouvre pas par un remerciement convenu : varie la structure et le vocabulaire.
- BANNIS ces formules toutes faites et clichés : ${BANNED_PHRASES}.`;

    const openingOf = (r, words = 8) => String(r || '').trim().split(/\s+/).slice(0, words).join(' ');

    // Ouvertures des propositions déjà montrées à l'artisan pour cet avis :
    // les rappeler au modèle est ce qui fait que « Régénérer » repart vraiment
    // ailleurs au lieu de retomber sur les mêmes débuts de phrase.
    const previousOpenings = (Array.isArray(previousReplies) ? previousReplies : [])
        .map((r) => openingOf(r))
        .filter(Boolean)
        .slice(-12);
    // Réponses que l'artisan a réellement copiées/publiées, sur cet avis ou sur
    // d'autres : un client qui parcourt la fiche ne doit jamais lire deux fois
    // la même réponse, donc ces tournures sont définitivement grillées.
    const chosenOpenings = (Array.isArray(chosenReplies) ? chosenReplies : [])
        .map((r) => openingOf(r, 10))
        .filter(Boolean)
        .slice(-20);
    const antiRepeatRules = [
        chosenOpenings.length
            ? `\n\nRÉPONSES DÉJÀ PUBLIÉES PAR L'ARTISAN SOUS D'AUTRES AVIS (interdiction ABSOLUE de les reproduire ou de t'en rapprocher — ni l'ouverture, ni la structure, ni les tournures ; un client qui lit plusieurs avis ne doit jamais voir deux réponses semblables) :\n${chosenOpenings.map((o) => `- « ${o}… »`).join('\n')}`
            : '',
        previousOpenings.length
            ? `\n\nOUVERTURES DÉJÀ PROPOSÉES PRÉCÉDEMMENT (interdiction de commencer par l'une d'elles ou par une tournure proche) :\n${previousOpenings.map((o) => `- « ${o}… »`).join('\n')}`
            : '',
    ].join('');

    const systemPrompt = `Tu es l'artisan propriétaire de l'entreprise et tu rédiges TA réponse publique à un avis client (avis Google / fiche établissement). Tu réponds à la première personne ("je", "nous").

CONTEXTE ENTREPRISE :
${localContextLines || '- (aucune information fournie, reste générique mais authentique)'}
${interventionContextLines ? `\nCONTEXTE DE CETTE INTERVENTION (fourni par l'artisan, peut ne pas figurer dans l'avis) :\n${interventionContextLines}\n` : ''}
${seoRules}

${varietyRules}${antiRepeatRules}

${toneProfile.guide}

RÈGLES GÉNÉRALES DE STYLE :
- Réponds en français.
- Longueur : ${lengthRule} par réponse — cette limite fait partie du ton choisi, respecte-la strictement.
- Écris comme un artisan qui répond lui-même, pas comme un service communication : mots concrets du chantier, zéro langue de bois.
- Relis mentalement chaque réponse à voix haute : si une phrase ne se dirait pas à l'oral, reformule-la.
- ${customerName ? `Adresse-toi au client par son prénom (${customerName}) au fil de la réponse.` : "Si tu ne connais pas le prénom, n'en invente aucun."}
- Pas d'emojis. Pas de markdown. Texte brut uniquement.
- Ne mets pas de mentions entre crochets ni de champs à remplir : chaque réponse doit être directement publiable.
- N'invente aucun fait (pas de nom de chantier, de date ou de montant non mentionnés dans l'avis).

FORMAT DE RÉPONSE (JSON pur, sans markdown, sans texte avant/après) :
{"replies": [${Array.from({ length: variantCount }, () => '"Une réponse publiable"').join(', ')}]}`;

    const userMessage = `AVIS DU CLIENT (note ${safeRating}/5)${customerName ? ` — Client : ${customerName}` : ''} :
"""
${reviewText.trim()}
"""

Rédige ${variantCount > 1 ? `${variantCount} variantes distinctes` : 'la réponse'} publique(s) optimisée(s).`;

    const rawResponse = await callAiProxy({ systemPrompt, userMessage });

    // Normalise différentes formes possibles renvoyées par le modèle en un
    // tableau de chaînes non vides.
    const toReplies = (value) => {
        if (Array.isArray(value)) {
            return value
                .map((v) => (typeof v === 'string' ? v : v?.reply))
                .filter((v) => typeof v === 'string' && v.trim())
                .map((v) => v.trim());
        }
        return [];
    };

    let replies = [];
    try {
        const parsed = extractJsonObject(rawResponse);
        replies = toReplies(parsed.replies);
        // Repli si le modèle a renvoyé l'ancien format { reply: "..." }.
        if (replies.length === 0 && typeof parsed.reply === 'string' && parsed.reply.trim()) {
            replies = [parsed.reply.trim()];
        }
    } catch {
        // Repli : texte brut sans JSON exploitable.
        const cleaned = String(rawResponse || '').trim();
        if (cleaned) replies = [cleaned];
    }

    if (replies.length === 0) {
        throw new Error("L'IA n'a pas généré de réponse. Veuillez réessayer.");
    }

    // Filet de sécurité : même si le modèle ignore les consignes anti-répétition,
    // aucune proposition identique (ou ouvrant pareil) à une réponse déjà montrée
    // ou déjà publiée ne doit ressortir. Comparaison insensible à la casse, aux
    // accents et à la ponctuation.
    const normalize = (s) => String(s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const prefixOf = (s) => normalize(s).split(' ').slice(0, 6).join(' ');
    const history = [...(Array.isArray(chosenReplies) ? chosenReplies : []), ...(Array.isArray(previousReplies) ? previousReplies : [])];
    const bannedFull = new Set(history.map(normalize).filter(Boolean));
    const bannedPrefixes = new Set(history.map(prefixOf).filter((p) => p.split(' ').length >= 4));
    const fresh = replies.filter((r) => !bannedFull.has(normalize(r)) && !bannedPrefixes.has(prefixOf(r)));

    if (fresh.length === 0) {
        throw new Error('Les nouvelles propositions ressemblaient trop aux réponses déjà utilisées. Relancez la génération.');
    }
    return { replies: fresh };
};


/**
 * Génère un bilan comptable et des conseils d'optimisation personnalisés, à la
 * manière d'un expert-comptable, à partir d'agrégats financiers (jamais de
 * données client nominatives).
 *
 * @param {object} params
 * @param {string} params.facts - Bloc factuel construit par buildAdviceFacts().
 * @param {string} [params.question] - Question libre optionnelle de l'artisan.
 * @returns {Promise<object>} Conseils structurés (voir FORMAT JSON ci-dessous).
 */
export const generateAccountingAdvice = async ({ facts, question = '' } = {}) => {
    if (!facts || !facts.trim()) {
        throw new Error('Aucune donnée comptable à analyser pour le moment.');
    }

    const systemPrompt = `Tu es un expert-comptable français spécialisé dans l'accompagnement des artisans du bâtiment (TPE, micro-entreprises, EI, EURL, SASU). Tu analyses la situation chiffrée d'un artisan et tu lui donnes des conseils CONCRETS et CHIFFRÉS pour optimiser légalement ses cotisations sociales, son imposition et la déduction de ses charges.

RÈGLES IMPÉRATIVES :
- Base-toi UNIQUEMENT sur les chiffres fournis. N'invente AUCUN montant : si une donnée manque, dis-le.
- Raisonne sur le STATUT le plus adapté (micro-entreprise vs régime réel : EI au réel, EURL à l'IR ou à l'IS, SASU) selon le niveau et la trajectoire de CA, et le niveau réel de charges déductibles de l'artisan.
- EXPLOITE EN PRIORITÉ les charges professionnelles réelles déclarées par l'artisan et la comparaison micro/réel chiffrée fournie dans les données : confirme ou nuance ce calcul, explique quel régime est le plus avantageux et de combien. Si l'artisan n'a pas saisi ses charges, dis-lui clairement que la comparaison micro/réel sera bien plus fiable une fois ses charges renseignées.
- Couvre systématiquement, quand c'est pertinent : le choix micro vs réel (intérêt de déduire les charges réelles si elles dépassent l'abattement forfaitaire), l'option du versement libératoire de l'impôt, l'ACRE, le passage ou non à la TVA (récupération de la TVA sur achats vs franchise en base), et le seuil de bascule micro→réel.
- Liste des CHARGES DÉDUCTIBLES typiques d'un artisan qu'il devrait penser à comptabiliser (sous un régime réel) : matériaux, outillage, véhicule/carburant, assurance décennale, sous-traitance, frais de déplacement, téléphonie, comptable, etc. — uniquement celles plausibles pour un artisan.
- Chiffre les gains/économies estimés quand c'est possible (ordres de grandeur, en précisant « estimation »).
- Conseils actionnables, pédagogiques, sans jargon inutile. Tutoiement professionnel.
- Tu n'es pas un avis fiscal personnalisé opposable : rappelle brièvement de valider avec un expert-comptable avant toute démarche importante.
- Seuils/taux 2026 : micro services BIC cotisations ≈ 21,2 %, vente BIC ≈ 12,3 %, libéral BNC ≈ 25,6 % ; + CFP (0,3 % artisan) et taxe CMA (0,48 % services, 0,22 % vente) prélevées par l'URSSAF. Plafonds micro 2026-2028 : 83 600 € (services/BNC), 203 100 € (vente). Franchise TVA : 37 500 € (services), 85 000 € (vente).

FORMAT DE RÉPONSE — JSON STRICT UNIQUEMENT, sans markdown, sans texte avant/après :
{
  "synthese": "2-4 phrases résumant la situation et l'enjeu principal.",
  "statut": {
    "actuel": "Statut actuel en clair",
    "recommande": "Statut recommandé (peut être identique à l'actuel)",
    "raison": "Pourquoi, en 1-2 phrases chiffrées."
  },
  "comparatif_statut": {
    "verdict": "micro" | "reel" | "comparable",
    "explication": "Explication chiffrée du régime le plus avantageux compte tenu des charges réelles déclarées (ou indication que les charges manquent pour trancher).",
    "micro": { "cotisations": "Montant ou ordre de grandeur", "base_imposable": "Montant", "commentaire": "1 phrase" },
    "reel": { "cotisations": "Montant estimé", "base_imposable": "Montant estimé", "commentaire": "1 phrase" }
  },
  "recommandations": [
    {
      "titre": "Titre court de la recommandation",
      "categorie": "statut" | "cotisations" | "impot" | "tva" | "charges" | "tresorerie",
      "priorite": "haute" | "moyenne" | "basse",
      "explication": "Explication claire et chiffrée (2-4 phrases).",
      "gain_estime": "Économie/gain estimé ou 'Non chiffrable' ",
      "action": "Prochaine étape concrète."
    }
  ],
  "charges_deductibles": [
    { "poste": "Nom du poste", "exemple": "Exemple concret", "condition": "Condition pour déduire (ex: passage au réel)" }
  ],
  "points_vigilance": ["Point de vigilance 1", "Point de vigilance 2"],
  "avertissement": "Rappel que ces conseils sont informatifs et à valider avec un expert-comptable."
}`;

    const userMessage = `DONNÉES COMPTABLES DE L'ARTISAN :
${facts}
${question && question.trim() ? `\nQUESTION SPÉCIFIQUE DE L'ARTISAN : "${question.trim()}"` : ''}

Analyse cette situation et renvoie le bilan + les conseils au format JSON demandé.`;

    const rawResponse = await callAiProxy({ systemPrompt, userMessage });

    let parsed;
    try {
        parsed = extractJsonObject(rawResponse);
    } catch {
        throw new Error("L'IA a renvoyé un format invalide. Veuillez réessayer.");
    }

    // Normalisation défensive : on garantit la forme attendue côté UI.
    const asArray = (v) => (Array.isArray(v) ? v : []);
    const recommandations = asArray(parsed.recommandations)
        .filter((r) => r && typeof r === 'object')
        .map((r) => ({
            titre: String(r.titre || '').trim(),
            categorie: ['statut', 'cotisations', 'impot', 'tva', 'charges', 'tresorerie'].includes(r.categorie)
                ? r.categorie
                : 'charges',
            priorite: ['haute', 'moyenne', 'basse'].includes(r.priorite) ? r.priorite : 'moyenne',
            explication: String(r.explication || '').trim(),
            gain_estime: String(r.gain_estime || '').trim(),
            action: String(r.action || '').trim(),
        }))
        .filter((r) => r.titre || r.explication);

    const chargesDeductibles = asArray(parsed.charges_deductibles)
        .filter((c) => c && typeof c === 'object')
        .map((c) => ({
            poste: String(c.poste || '').trim(),
            exemple: String(c.exemple || '').trim(),
            condition: String(c.condition || '').trim(),
        }))
        .filter((c) => c.poste);

    const statut = parsed.statut && typeof parsed.statut === 'object' ? parsed.statut : {};

    // Comparatif micro vs réel (optionnel) — normalisé défensivement.
    const comp = parsed.comparatif_statut && typeof parsed.comparatif_statut === 'object' ? parsed.comparatif_statut : null;
    const regime = (r) => {
        const o = r && typeof r === 'object' ? r : {};
        return {
            cotisations: String(o.cotisations || '').trim(),
            base_imposable: String(o.base_imposable || '').trim(),
            commentaire: String(o.commentaire || '').trim(),
        };
    };
    const comparatifStatut = comp
        ? {
              verdict: ['micro', 'reel', 'comparable'].includes(comp.verdict) ? comp.verdict : 'comparable',
              explication: String(comp.explication || '').trim(),
              micro: regime(comp.micro),
              reel: regime(comp.reel),
          }
        : null;

    return {
        synthese: String(parsed.synthese || '').trim(),
        statut: {
            actuel: String(statut.actuel || '').trim(),
            recommande: String(statut.recommande || '').trim(),
            raison: String(statut.raison || '').trim(),
        },
        comparatif_statut: comparatifStatut,
        recommandations,
        charges_deductibles: chargesDeductibles,
        points_vigilance: asArray(parsed.points_vigilance).map((p) => String(p || '').trim()).filter(Boolean),
        avertissement: String(parsed.avertissement || '').trim(),
    };
};


/**
 * ─── Assistant conversationnel "Copilot Artisan" ──────────────────────────
 *
 * Aplatit l'historique de conversation en un seul `userMessage` pour passer
 * par le contrat existant de ai-proxy ({systemPrompt, userMessage}). Permet
 * un chat multi-tours sans modifier la Edge Function ni introduire de SSE.
 *
 * @param {string} systemPrompt - Instructions système (incluant le contexte page)
 * @param {Array<{role: "user"|"assistant", content: string}>} messages - Historique complet
 * @returns {Promise<string>} La réponse texte de l'assistant
 */
export const chatWithCopilot = async (systemPrompt, messages) => {
    if (!Array.isArray(messages) || messages.length === 0) {
        throw new Error('"messages" doit contenir au moins un tour de conversation');
    }

    // Si un seul message utilisateur, on l'envoie tel quel (pas d'historique à aplatir)
    if (messages.length === 1 && messages[0].role === 'user') {
        return callAiProxy(systemPrompt, messages[0].content);
    }

    // Sinon, on aplatit l'historique au format texte
    // Le dernier message est forcément user — c'est lui qui déclenche la réponse
    const history = messages.slice(0, -1);
    const last    = messages[messages.length - 1];

    const historyText = history
        .map(m => `${m.role === 'user' ? 'Artisan' : 'Toi (Assistant)'}: ${m.content}`)
        .join('\n\n');

    const userMessage = `Voici l'historique de notre conversation :

${historyText}

Nouvelle demande de l'Artisan :
${last.content}

Réponds en restant cohérent avec le fil de discussion.`;

    return callAiProxy(systemPrompt, userMessage);
};


/**
 * ─── Commande fournisseur (mail de confirmation) ─────────────────────────
 *
 * Lit le texte d'un mail de confirmation de commande web (ou d'un ticket
 * comptoir collé / PDF) et en sort les lignes achetées. L'artisan relit et
 * impute chaque ligne à un chantier avant l'enregistrement : rien n'est
 * enregistré sur la seule foi de l'IA.
 */
const SUPPLIER_ORDER_PROMPT = `Tu lis le mail de confirmation d'une commande de matériel électrique (site web d'un fournisseur ou ticket de comptoir) reçu par un artisan électricien français.

Extrais UNIQUEMENT ce qui est écrit, n'invente rien. Si une valeur est absente, mets null.

- supplier : nom du site ou du fournisseur (ex. « 123elec », « Rexel »)
- order_ref : numéro de commande tel qu'écrit
- order_date : date de la commande au format AAAA-MM-JJ
- prices_include_vat : true si les prix des lignes sont TTC, false s'ils sont HT
- lines : une entrée par article commandé (pas les frais de port, pas les remises, pas les sous-totaux)
  - reference : référence fabricant ou code article (ex. « 406774 »), null sinon
  - label : désignation courte de l'article
  - quantity : quantité
  - unit : « u », « m », « ml », « lot »…
  - unit_price : prix unitaire dans la même base (TTC ou HT) que prices_include_vat
  - line_total : total de la ligne s'il est affiché
- shipping : frais de livraison dans la même base, 0 si offerts
- discount : montant total des remises (positif), 0 sinon
- total : montant total payé de la commande dans la même base

JSON UNIQUEMENT — pas de markdown, pas de texte avant/après :
{"supplier":"","order_ref":"","order_date":"","prices_include_vat":true,"lines":[{"reference":null,"label":"","quantity":1,"unit":"u","unit_price":0,"line_total":0}],"shipping":0,"discount":0,"total":0}`;

export const extractSupplierOrder = async (rawText) => {
    const content = String(rawText || '').trim();
    if (content.length < 20) {
        throw new Error('Collez le contenu du mail de commande (trop court pour être analysé).');
    }
    const truncated = content.length > 15000 ? content.slice(0, 15000) + '\n…[tronqué]' : content;
    const rawResponse = await callAiProxy({
        systemPrompt: SUPPLIER_ORDER_PROMPT,
        userMessage: `MAIL DE COMMANDE :\n\n${truncated}`,
    });
    try {
        return extractJsonObject(rawResponse);
    } catch {
        throw new Error("L'IA n'a pas su lire cette commande. Vérifiez le texte collé.");
    }
};
