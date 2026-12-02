// Outils MCP d'Artisan Facile — version 2 : création, toujours sans risque.
//
// Règles :
// - On ne fait que CRÉER : jamais de modification ni de suppression.
// - Un devis est toujours créé en brouillon : rien ne part chez le client,
//   l'artisan relit, complète et envoie lui-même depuis l'appli.
// - Garde-fou contre les doublons (client déjà connu, rendez-vous déjà posé).
// Les écritures passent par le jeton de l'artisan : la RLS s'applique et le
// journal d'audit de l'appli enregistre la création des devis.

import { ToolError, type ToolDef } from './tools.ts';

const APP_URL = 'https://artisanfacile.fr/app';
const DAY_MS = 24 * 60 * 60 * 1000;
const QUOTE_VALIDITY_DAYS = 30;
const MAX_LINES = 100;

// deno-lint-ignore no-explicit-any
type Doc = Record<string, any>;

function fail(message: string): never {
    throw new ToolError(message);
}

const text = (value: unknown, max = 500): string | null => {
    if (typeof value !== 'string') return null;
    const v = value.trim();
    return v ? v.slice(0, max) : null;
};

const toId = (value: unknown): number | null => {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : null;
};

const toIsoDate = (value: unknown): string | null => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const d = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? null : value;
};

const toTime = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const m = value.trim().match(/^(\d{1,2})[:hH](\d{2})?$/);
    if (!m) return null;
    const h = Number(m[1]), min = Number(m[2] ?? 0);
    return h < 24 && min < 60 ? `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` : null;
};

const money = (value: unknown): number => {
    const n = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const cleanSearch = (value: string) => value.replace(/[,()*%\\]/g, ' ').trim();
const digits = (value: string) => value.replace(/\D/g, '');

// ── Bibliothèque de prix (lecture) ───────────────────────────────────────────

const chercherPrix: ToolDef = {
    name: 'chercher_prix',
    title: 'Chercher dans la bibliothèque de prix',
    description: "Cherche des articles et prestations dans la bibliothèque de prix de l'artisan (ses prix de vente HT, unités, prix d'achat). À utiliser pour chiffrer un brouillon de devis avec SES tarifs plutôt qu'avec des prix inventés.",
    inputSchema: {
        type: 'object',
        properties: {
            recherche: { type: 'string', description: 'Mots de la désignation, référence ou catégorie (ex. « disjoncteur 16A », « prise »).' },
            limite: { type: 'integer', minimum: 1, maximum: 30, description: '15 par défaut.' },
        },
        required: ['recherche'],
        additionalProperties: false,
    },
    async run(args, { supabase, userId }) {
        const q = cleanSearch(text(args.recherche, 80) ?? '');
        if (!q) fail('Indiquez ce que vous cherchez.');
        const limit = Math.min(Math.max(Number(args.limite) || 15, 1), 30);
        // Chaque mot doit apparaître (désignation, référence ou catégorie).
        let query = supabase.from('price_library')
            .select('description, reference, category, type, unit, price, buying_price, supplier, updated_at')
            .eq('user_id', userId);
        for (const word of q.split(/\s+/).filter((w) => w.length > 1).slice(0, 5)) {
            const like = `%${word}%`;
            query = query.or(`description.ilike.${like},reference.ilike.${like},category.ilike.${like}`);
        }
        const { data, error } = await query.order('updated_at', { ascending: false, nullsFirst: false }).limit(limit);
        if (error) throw error;
        return {
            nombre: data.length,
            articles: data.map((a: Doc) => ({
                designation: a.description,
                reference: a.reference || null,
                categorie: a.category || null,
                type: a.type === 'material' ? 'fourniture' : 'main_oeuvre',
                unite: a.unit || null,
                prix_vente_ht: Number(a.price) || 0,
                prix_achat_ht: a.buying_price != null ? Number(a.buying_price) : null,
                fournisseur: a.supplier || null,
            })),
        };
    },
};

// ── Créer un client ──────────────────────────────────────────────────────────

// Valeurs acceptées par la contrainte clients_civility_check.
const CIVILITIES: Record<string, string> = { 'M.': 'm', 'Mme': 'mme', 'M. et Mme': 'm_et_mme' };

const creerClient: ToolDef = {
    name: 'creer_client',
    title: 'Créer un client',
    readOnly: false,
    description: "Ajoute un client dans Artisan Facile. Si un client du même nom, e-mail ou téléphone existe déjà, il n'est pas recréé : l'outil renvoie la fiche existante (sauf si « forcer » vaut true).",
    inputSchema: {
        type: 'object',
        properties: {
            nom: { type: 'string', description: 'Nom complet ou raison sociale (obligatoire).' },
            civilite: { type: 'string', enum: ['M.', 'Mme', 'M. et Mme'], description: 'Facultatif.' },
            type: { type: 'string', enum: ['particulier', 'professionnel'], description: '« particulier » par défaut.' },
            email: { type: 'string' },
            telephone: { type: 'string' },
            adresse: { type: 'string', description: 'Numéro et rue.' },
            code_postal: { type: 'string' },
            ville: { type: 'string' },
            notes: { type: 'string', description: 'Infos utiles (accès, code portail, demande initiale…).' },
            forcer: { type: 'boolean', description: 'Créer même si un client semblable existe.' },
        },
        required: ['nom'],
        additionalProperties: false,
    },
    async run(args, { supabase, userId }) {
        const nom = text(args.nom, 120) ?? fail('Le nom du client est obligatoire.');
        const email = text(args.email, 160)?.toLowerCase() ?? null;
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Adresse e-mail invalide.');
        const telephone = text(args.telephone, 30);
        const codePostal = text(args.code_postal, 10);
        if (codePostal && !/^\d{5}$/.test(codePostal)) fail('Code postal invalide (5 chiffres).');

        if (args.forcer !== true) {
            const { data: existing, error } = await supabase.from('clients')
                .select('id, name, email, phone, city')
                .eq('user_id', userId)
                .limit(1000);
            if (error) throw error;
            const lower = nom.toLowerCase();
            const phone = telephone ? digits(telephone).slice(-9) : '';
            const twin = (existing || []).find((c: Doc) =>
                (c.name || '').trim().toLowerCase() === lower
                || (email && (c.email || '').toLowerCase() === email)
                || (phone.length === 9 && digits(c.phone || '').slice(-9) === phone));
            if (twin) {
                return {
                    cree: false,
                    message: 'Un client semblable existe déjà : il n’a pas été recréé.',
                    client: twin,
                    lien: `${APP_URL}/clients/${twin.id}`,
                };
            }
        }

        const { data, error } = await supabase.from('clients').insert({
            user_id: userId,
            name: nom,
            civility: CIVILITIES[String(args.civilite)] ?? null,
            type: args.type === 'professionnel' ? 'professional' : 'individual',
            email,
            phone: telephone,
            address: text(args.adresse, 200),
            postal_code: codePostal,
            city: text(args.ville, 80),
            notes: text(args.notes, 2000),
            status: 'lead',
        }).select('id, name, email, phone, address, postal_code, city').single();
        if (error) throw error;
        return { cree: true, client: data, lien: `${APP_URL}/clients/${data.id}` };
    },
};

// ── Créer un brouillon de devis ──────────────────────────────────────────────

const LINE_TYPES: Record<string, string> = { main_oeuvre: 'service', fourniture: 'material', section: 'section' };
// Valeurs acceptées par la contrainte quotes_chantier_type_check.
const CHANTIER_TYPES = ['neuf', 'renovation_partielle', 'renovation_complete', 'depannage'];

const creerBrouillonDevis: ToolDef = {
    name: 'creer_brouillon_devis',
    title: 'Créer un brouillon de devis',
    readOnly: false,
    description: "Crée un devis en BROUILLON pour un client existant. Rien n'est envoyé au client : l'artisan le relit, le complète et l'envoie lui-même depuis Artisan Facile (lien renvoyé). Les lignes peuvent reprendre les prix de la bibliothèque de l'artisan. La TVA suit le statut de l'artisan (franchise pour un micro-entrepreneur).",
    inputSchema: {
        type: 'object',
        properties: {
            client_id: { type: 'integer', description: 'Client existant (rechercher_clients ou creer_client).' },
            titre: { type: 'string', description: 'Titre court du devis (ex. « Remplacement tableau électrique »).' },
            objet_des_travaux: { type: 'string', description: 'Description des travaux, affichée sur le devis.' },
            adresse_intervention: { type: 'string', description: "Si différente de l'adresse du client." },
            code_postal_intervention: { type: 'string' },
            ville_intervention: { type: 'string' },
            lignes: {
                type: 'array',
                minItems: 1,
                maxItems: MAX_LINES,
                description: "Lignes du devis, dans l'ordre. Une « section » sert de titre de groupe (sans prix).",
                items: {
                    type: 'object',
                    properties: {
                        description: { type: 'string' },
                        type: { type: 'string', enum: Object.keys(LINE_TYPES), description: '« main_oeuvre » par défaut.' },
                        quantite: { type: 'number', minimum: 0 },
                        unite: { type: 'string', description: 'u, h, m, ml, forfait…' },
                        prix_unitaire_ht: { type: 'number', minimum: 0 },
                        prix_achat_ht: { type: 'number', minimum: 0, description: 'Prix d’achat unitaire (fournitures), pour la marge.' },
                    },
                    required: ['description'],
                    additionalProperties: false,
                },
            },
            notes: { type: 'string', description: 'Conditions ou remarques affichées sur le devis.' },
            type_chantier: { type: 'string', enum: CHANTIER_TYPES, description: '« renovation_partielle » par défaut.' },
        },
        required: ['client_id', 'lignes'],
        additionalProperties: false,
    },
    async run(args, { supabase, userId, today = new Date() }) {
        const clientId = toId(args.client_id) ?? fail('client_id invalide.');
        const rawLines = Array.isArray(args.lignes) ? args.lignes : [];
        if (!rawLines.length) fail('Le devis doit contenir au moins une ligne.');
        if (rawLines.length > MAX_LINES) fail(`${MAX_LINES} lignes au maximum.`);

        const [{ data: client, error: clientError }, { data: profile }] = await Promise.all([
            supabase.from('clients').select('id, name, address, postal_code, city')
                .eq('user_id', userId).eq('id', clientId).maybeSingle(),
            supabase.from('profiles').select('ai_preferences').eq('id', userId).maybeSingle(),
        ]);
        if (clientError) throw clientError;
        if (!client) fail('Client introuvable : créez-le d’abord avec creer_client.');

        const baseId = Date.now();
        const items = rawLines.map((raw: Doc, i: number) => {
            const description = text(raw?.description, 1000) ?? fail(`Ligne ${i + 1} : description manquante.`);
            const type = LINE_TYPES[String(raw?.type ?? 'main_oeuvre')] ?? 'service';
            if (type === 'section') {
                return { id: baseId + i, type, description, quantity: 0, price: 0, buying_price: 0 };
            }
            return {
                id: baseId + i,
                type,
                description,
                quantity: raw?.quantite == null ? 1 : money(raw.quantite),
                unit: text(raw?.unite, 20) ?? (type === 'material' ? 'u' : 'forfait'),
                price: money(raw?.prix_unitaire_ht),
                buying_price: money(raw?.prix_achat_ht),
            };
        });

        // Mêmes règles que l'éditeur de devis (src/utils/quoteTotals.js).
        const billable = items.filter((i) => i.type !== 'section');
        const includeTva = profile?.ai_preferences?.artisan_status !== 'micro_entreprise';
        const totalHt = round2(billable.reduce((s, i) => s + i.quantity * i.price, 0));
        const totalTva = includeTva ? round2(totalHt * 0.2) : 0;
        const hasMaterial = billable.some((i) => i.type === 'material');
        const hasService = billable.some((i) => i.type !== 'material');
        const date = isoDay(today);

        const titre = text(args.titre, 120) ?? String((billable[0] ?? items[0]).description).slice(0, 60);
        const { data, error } = await supabase.from('quotes').insert({
            user_id: userId,
            type: 'quote',
            status: 'draft',
            client_id: client.id,
            client_name: client.name,
            title: titre,
            work_object: text(args.objet_des_travaux, 2000),
            date,
            valid_until: isoDay(new Date(today.getTime() + QUOTE_VALIDITY_DAYS * DAY_MS)),
            items,
            total_ht: totalHt,
            total_tva: totalTva,
            total_ttc: round2(totalHt + totalTva),
            include_tva: includeTva,
            notes: text(args.notes, 4000),
            intervention_address: text(args.adresse_intervention, 200),
            intervention_postal_code: text(args.code_postal_intervention, 10),
            intervention_city: text(args.ville_intervention, 80),
            operation_category: hasService && hasMaterial ? 'mixed' : hasMaterial ? 'goods' : 'service',
            chantier_type: CHANTIER_TYPES.includes(String(args.type_chantier)) ? args.type_chantier : 'renovation_partielle',
            used_ai_generation: true,
        }).select('id, quote_number, title, total_ht, total_ttc').single();
        if (error) throw error;

        const sansPrix = billable.filter((i) => !i.price).length;
        return {
            cree: true,
            statut: 'brouillon (rien n’a été envoyé au client)',
            devis: {
                id: data.id,
                reference: `D${data.quote_number || data.id}`,
                titre: data.title,
                client: client.name,
                total_ht: Number(data.total_ht),
                total_ttc: Number(data.total_ttc),
                tva_appliquee: includeTva,
                nombre_lignes: billable.length,
            },
            ...(sansPrix ? { attention: `${sansPrix} ligne(s) sans prix : à compléter dans l’appli.` } : {}),
            lien: `${APP_URL}/devis/${data.id}`,
        };
    },
};

// ── Ajouter un rendez-vous ───────────────────────────────────────────────────

const ajouterRendezVous: ToolDef = {
    name: 'ajouter_rendez_vous',
    title: 'Ajouter un rendez-vous',
    readOnly: false,
    description: "Ajoute un rendez-vous ou un chantier dans l'agenda Artisan Facile. Avec un client_id, le nom et l'adresse du client sont repris automatiquement. Ne crée pas de doublon (même date, heure et titre).",
    inputSchema: {
        type: 'object',
        properties: {
            titre: { type: 'string', description: 'Ex. « Visite technique », « Chantier tableau ».' },
            date: { type: 'string', description: 'AAAA-MM-JJ' },
            heure: { type: 'string', description: 'HH:MM (09:00 par défaut).' },
            client_id: { type: 'integer', description: 'Facultatif.' },
            adresse: { type: 'string', description: "Facultatif : sinon l'adresse du client." },
            details: { type: 'string', description: 'Notes pour le rendez-vous.' },
            devis_id: { type: 'integer', description: 'Devis lié (facultatif).' },
        },
        required: ['titre', 'date'],
        additionalProperties: false,
    },
    async run(args, { supabase, userId, today = new Date() }) {
        const titre = text(args.titre, 120) ?? fail('Le titre est obligatoire.');
        const date = toIsoDate(args.date) ?? fail('Date invalide : format AAAA-MM-JJ attendu.');
        if (date < isoDay(new Date(today.getTime() - DAY_MS))) fail('Cette date est déjà passée.');
        const heure = args.heure == null ? '09:00' : (toTime(args.heure) ?? fail('Heure invalide : format HH:MM attendu.'));

        let client: Doc | null = null;
        const clientId = toId(args.client_id);
        if (clientId) {
            const { data, error } = await supabase.from('clients').select('id, name, address, postal_code, city')
                .eq('user_id', userId).eq('id', clientId).maybeSingle();
            if (error) throw error;
            client = data ?? fail('Client introuvable.');
        }
        const devisId = toId(args.devis_id);
        if (devisId) {
            const { data, error } = await supabase.from('quotes').select('id').eq('user_id', userId).eq('id', devisId).maybeSingle();
            if (error) throw error;
            if (!data) fail('Devis introuvable.');
        }

        const dayStart = `${date}T00:00:00.000Z`;
        const { data: same, error: sameError } = await supabase.from('events')
            .select('id, title, date, time')
            .eq('user_id', userId).eq('date', dayStart).eq('time', heure).ilike('title', titre)
            .limit(1);
        if (sameError) throw sameError;
        if (same?.length) {
            return { cree: false, message: 'Ce rendez-vous existe déjà dans l’agenda.', rendez_vous: same[0], lien: `${APP_URL}/agenda` };
        }

        const clientAddress = client ? [client.address, client.postal_code, client.city].filter(Boolean).join(' ') : '';
        const { data, error } = await supabase.from('events').insert({
            user_id: userId,
            title: titre,
            date: dayStart, // même stockage que l'agenda de l'appli (minuit UTC)
            time: heure,
            client_id: client?.id ?? null,
            client_name: client?.name ?? null,
            address: text(args.adresse, 200) ?? (clientAddress || null),
            details: text(args.details, 2000),
            quote_id: devisId,
        }).select('id, title, date, time, client_name, address').single();
        if (error) throw error;
        return {
            cree: true,
            rendez_vous: { ...data, date: String(data.date).slice(0, 10) },
            lien: `${APP_URL}/agenda`,
        };
    },
};

export const WRITE_TOOLS: ToolDef[] = [chercherPrix, creerClient, creerBrouillonDevis, ajouterRendezVous];
