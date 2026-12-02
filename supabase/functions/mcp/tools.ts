// Outils MCP d'Artisan Facile — lecture (les créations sont dans writeTools.ts).
//
// Chaque outil reçoit un client Supabase aux droits de l'artisan connecté
// (jeton OAuth) : la RLS ne laisse voir que ses propres données. On filtre en
// plus sur `user_id` par précaution. Les outils de ce fichier n'écrivent pas.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

export type ToolArgs = Record<string, unknown>;
export interface ToolContext { supabase: SupabaseClient; userId: string; today?: Date }

export interface ToolDef {
    name: string;
    title: string;
    description: string;
    inputSchema: Record<string, unknown>;
    /** false pour un outil qui crée des données (lecture seule par défaut). */
    readOnly?: boolean;
    run: (args: ToolArgs, ctx: ToolContext) => Promise<unknown>;
}

// ── Petites aides ────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

const clampLimit = (value: unknown, fallback = 20, max = 50) => {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};

const toId = (value: unknown): number | null => {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : null;
};

/** Date AAAA-MM-JJ valide, sinon null. */
const toIsoDate = (value: unknown): string | null => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    return Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) ? null : value;
};

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Texte de recherche sans les caractères qui cassent un filtre PostgREST `or`. */
const cleanSearch = (value: unknown) =>
    typeof value === 'string' ? value.replace(/[,()*%\\]/g, ' ').trim().slice(0, 80) : '';

const round2 = (n: number) => Math.round(n * 100) / 100;

// deno-lint-ignore no-explicit-any
type Doc = Record<string, any>;

/** Montants d'un document : devis externes saisis à la main, sinon totaux calculés. */
const amounts = (doc: Doc) => ({
    total_ht: round2(Number(doc.total_ht ?? doc.manual_total_ht ?? 0) || 0),
    total_ttc: round2(Number(doc.total_ttc ?? doc.manual_total_ttc ?? doc.total_ht ?? 0) || 0),
});

const DOC_TYPE_LABELS: Record<string, string> = {
    quote: 'devis', invoice: 'facture', amendment: 'avenant', credit_note: 'avoir',
};
const STATUS_LABELS: Record<string, string> = {
    draft: 'brouillon', sent: 'envoyé', accepted: 'signé / accepté', paid: 'payé',
    refused: 'refusé', rejected: 'refusé', cancelled: 'annulé', billed: 'facturé',
};

const docReference = (doc: Doc) =>
    doc.type === 'invoice'
        ? (doc.invoice_number || `F${doc.quote_number || doc.id}`)
        : `${doc.type === 'amendment' ? 'AV' : 'D'}${doc.quote_number || doc.id}`;

const docSummary = (doc: Doc) => ({
    id: doc.id,
    reference: docReference(doc),
    type: DOC_TYPE_LABELS[doc.type || 'quote'] || doc.type,
    statut: STATUS_LABELS[doc.status || 'draft'] || doc.status,
    titre: doc.title || null,
    client: doc.client_name || null,
    client_id: doc.client_id ?? null,
    date: doc.date || null,
    ...amounts(doc),
});

// Mêmes règles que l'appli (supabase/functions/_shared/lib/unpaidInvoices.js) :
// une facture attend un paiement si elle n'est ni payée, ni annulée, ni en
// brouillon, ni archivée, et si aucune facture fille ne la facture à sa place.
const SETTLED_STATUSES = ['paid', 'cancelled', 'draft'];
const isUnpaidInvoice = (doc: Doc) =>
    doc.type === 'invoice' && !SETTLED_STATUSES.includes(doc.status || 'draft') && !doc.archived_at;
const idsBilledByChildren = (docs: Doc[]) => new Set(
    docs.filter((d) => d.type === 'invoice' && d.parent_id != null && d.status !== 'cancelled').map((d) => d.parent_id),
);

// Client de test de l'appli (préfixe ⚗️) : jamais compté dans les chiffres.
const isTestDoc = (doc: Doc) => typeof doc.client_name === 'string' && doc.client_name.includes('⚗️');

const DOC_LIST_COLUMNS = 'id, type, status, title, client_id, client_name, date, valid_until, total_ht, total_ttc, manual_total_ht, manual_total_ttc, quote_number, invoice_number, parent_id, archived_at, signed_at, paid_at, last_viewed_at, follow_up_count, last_followup_at';

function fail(message: string): never {
    throw new ToolError(message);
}

export class ToolError extends Error {}

// ── Les outils ───────────────────────────────────────────────────────────────

const rechercherClients: ToolDef = {
    name: 'rechercher_clients',
    title: 'Rechercher des clients',
    description: "Cherche des clients de l'artisan par nom, e-mail, téléphone ou ville. Sans texte de recherche, renvoie les clients les plus récents.",
    inputSchema: {
        type: 'object',
        properties: {
            recherche: { type: 'string', description: 'Nom, e-mail, téléphone ou ville (facultatif).' },
            limite: { type: 'integer', minimum: 1, maximum: 50, description: 'Nombre maximum de résultats (20 par défaut).' },
        },
        additionalProperties: false,
    },
    async run(args, { supabase, userId }) {
        const q = cleanSearch(args.recherche);
        let query = supabase.from('clients')
            .select('id, civility, name, type, email, phone, address, postal_code, city, status, siren, created_at')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(clampLimit(args.limite));
        if (q) {
            const like = `%${q}%`;
            query = query.or(`name.ilike.${like},email.ilike.${like},phone.ilike.${like},city.ilike.${like}`);
        }
        const { data, error } = await query;
        if (error) throw error;
        return { nombre: data.length, clients: data };
    },
};

const ficheClient: ToolDef = {
    name: 'fiche_client',
    title: 'Fiche client',
    description: "Fiche complète d'un client : coordonnées, notes, ses devis et factures, et ses prochains rendez-vous.",
    inputSchema: {
        type: 'object',
        properties: { client_id: { type: 'integer', description: 'Identifiant du client (voir rechercher_clients).' } },
        required: ['client_id'],
        additionalProperties: false,
    },
    async run(args, { supabase, userId, today = new Date() }) {
        const id = toId(args.client_id) ?? fail('client_id invalide.');
        const [client, docs, events] = await Promise.all([
            supabase.from('clients')
                .select('id, civility, name, type, email, phone, address, postal_code, city, notes, contacts, siren, tva_intracom, status, created_at')
                .eq('user_id', userId).eq('id', id).maybeSingle(),
            supabase.from('quotes').select(DOC_LIST_COLUMNS)
                .eq('user_id', userId).eq('client_id', id).is('archived_at', null)
                .order('date', { ascending: false }).limit(50),
            supabase.from('events').select('id, title, date, time, address, details, description')
                .eq('user_id', userId).eq('client_id', id).gte('date', isoDay(today))
                .order('date', { ascending: true }).limit(10),
        ]);
        if (client.error) throw client.error;
        if (!client.data) fail('Client introuvable.');
        if (docs.error) throw docs.error;
        if (events.error) throw events.error;
        return {
            client: client.data,
            documents: (docs.data || []).map(docSummary),
            prochains_rendez_vous: (events.data || []).map(formatEvent),
        };
    },
};

const DEVIS_STATUTS: Record<string, string[] | null> = {
    en_attente: ['sent'],
    signes: ['accepted'],
    brouillons: ['draft'],
    refuses: ['refused', 'rejected'],
    payes: ['paid'],
    tous: null,
};

const listerDevis: ToolDef = {
    name: 'lister_devis',
    title: 'Lister les devis',
    description: "Liste les devis et avenants de l'artisan. Le statut « en_attente » donne les devis envoyés pas encore signés, avec leur dernière consultation par le client et le nombre de relances.",
    inputSchema: {
        type: 'object',
        properties: {
            statut: { type: 'string', enum: Object.keys(DEVIS_STATUTS), description: 'Filtre (« tous » par défaut).' },
            client_id: { type: 'integer', description: "Limiter aux devis d'un client (facultatif)." },
            limite: { type: 'integer', minimum: 1, maximum: 50 },
        },
        additionalProperties: false,
    },
    async run(args, { supabase, userId }) {
        const statut = typeof args.statut === 'string' && args.statut in DEVIS_STATUTS ? args.statut : 'tous';
        let query = supabase.from('quotes').select(DOC_LIST_COLUMNS)
            .eq('user_id', userId).in('type', ['quote', 'amendment']).is('archived_at', null)
            .order('date', { ascending: false }).limit(clampLimit(args.limite));
        const statuses = DEVIS_STATUTS[statut];
        if (statuses) query = query.in('status', statuses);
        const clientId = toId(args.client_id);
        if (clientId) query = query.eq('client_id', clientId);
        const { data, error } = await query;
        if (error) throw error;
        const devis = (data || []).filter((d) => !isTestDoc(d)).map((d) => ({
            ...docSummary(d),
            valable_jusqu_au: d.valid_until || null,
            signe_le: d.signed_at || null,
            derniere_consultation_client: d.last_viewed_at || null,
            relances_envoyees: d.follow_up_count || 0,
        }));
        return {
            statut,
            nombre: devis.length,
            total_ht: round2(devis.reduce((s, d) => s + d.total_ht, 0)),
            devis,
        };
    },
};

const listerFacturesImpayees: ToolDef = {
    name: 'lister_factures_impayees',
    title: 'Factures impayées',
    description: "Factures envoyées qui attendent encore un paiement, avec leur échéance et leur retard éventuel en jours. Mêmes règles que le tableau de bord d'Artisan Facile.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run(_args, { supabase, userId, today = new Date() }) {
        const { data, error } = await supabase.from('quotes').select(DOC_LIST_COLUMNS)
            .eq('user_id', userId).eq('type', 'invoice').is('archived_at', null)
            .order('date', { ascending: true }).limit(500);
        if (error) throw error;
        const docs = (data || []).filter((d) => !isTestDoc(d));
        const billed = idsBilledByChildren(docs);
        const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
        const factures = docs.filter((d) => isUnpaidInvoice(d) && !billed.has(d.id)).map((d) => {
            const due = d.valid_until || d.date;
            const retard = due ? Math.round((todayUtc - new Date(`${String(due).slice(0, 10)}T00:00:00Z`).getTime()) / DAY_MS) : null;
            return {
                ...docSummary(d),
                echeance: due || null,
                jours_de_retard: retard !== null && retard > 0 ? retard : 0,
                rappels_envoyes: d.follow_up_count || 0,
            };
        });
        return {
            nombre: factures.length,
            total_ttc_du: round2(factures.reduce((s, f) => s + f.total_ttc, 0)),
            factures,
        };
    },
};

const voirDocument: ToolDef = {
    name: 'voir_document',
    title: 'Voir un devis ou une facture',
    description: "Détail complet d'un devis, avenant, facture ou avoir : lignes, quantités, prix, totaux, objet des travaux, adresse d'intervention et statut.",
    inputSchema: {
        type: 'object',
        properties: { id: { type: 'integer', description: 'Identifiant du document (champ « id » des listes).' } },
        required: ['id'],
        additionalProperties: false,
    },
    async run(args, { supabase, userId }) {
        const id = toId(args.id) ?? fail('id invalide.');
        const { data: d, error } = await supabase.from('quotes')
            .select(`${DOC_LIST_COLUMNS}, items, notes, work_object, intervention_address, intervention_postal_code, intervention_city, include_tva, total_tva, deposit_percentage, payment_method, is_external, parent_quote_id, work_stage, work_completed_at`)
            .eq('user_id', userId).eq('id', id).maybeSingle();
        if (error) throw error;
        if (!d) fail('Document introuvable.');
        const lignes = (Array.isArray(d.items) ? d.items : []).map((i: Doc) => {
            if (i.type === 'section') return { section: i.description || '' };
            const quantite = Number(i.quantity) || 0;
            const prix = Number(i.price) || 0;
            return {
                description: i.description || '',
                type: i.type === 'material' ? 'fourniture' : 'main-d’œuvre / prestation',
                quantite,
                unite: i.unit || null,
                prix_unitaire_ht: prix,
                total_ht: round2(quantite * prix),
                ...(i.buying_price != null ? { prix_achat_ht: Number(i.buying_price) || 0 } : {}),
                ...(i.is_optional ? { option: true } : {}),
                ...(i.internal_note ? { note_interne: i.internal_note } : {}),
            };
        });
        return {
            ...docSummary(d),
            valable_jusqu_au: d.valid_until || null,
            objet_des_travaux: d.work_object || null,
            adresse_intervention: [d.intervention_address, d.intervention_postal_code, d.intervention_city].filter(Boolean).join(' ') || null,
            tva_appliquee: Boolean(d.include_tva),
            total_tva: round2(Number(d.total_tva) || 0),
            acompte_pourcentage: d.deposit_percentage ?? null,
            signe_le: d.signed_at || null,
            paye_le: d.paid_at || null,
            mode_de_paiement: d.payment_method || null,
            document_parent_id: d.parent_id ?? d.parent_quote_id ?? null,
            document_externe: Boolean(d.is_external),
            notes: d.notes || null,
            lignes,
        };
    },
};

function formatEvent(e: Doc) {
    return {
        id: e.id,
        titre: e.title || null,
        date: e.date ? String(e.date).slice(0, 10) : null,
        heure: e.time || (e.start_time ? String(e.start_time).slice(11, 16) : null),
        fin: e.end_time || null,
        client: e.client_name || null,
        client_id: e.client_id ?? null,
        adresse: e.address || null,
        details: e.details || e.description || null,
        devis_id: e.quote_id ?? null,
    };
}

const consulterAgenda: ToolDef = {
    name: 'consulter_agenda',
    title: "Consulter l'agenda",
    description: "Rendez-vous et chantiers de l'agenda Artisan Facile entre deux dates (par défaut : aujourd'hui et les 14 jours suivants).",
    inputSchema: {
        type: 'object',
        properties: {
            du: { type: 'string', description: 'Date de début AAAA-MM-JJ (incluse).' },
            au: { type: 'string', description: 'Date de fin AAAA-MM-JJ (incluse).' },
        },
        additionalProperties: false,
    },
    async run(args, { supabase, userId, today = new Date() }) {
        const du = toIsoDate(args.du) ?? isoDay(today);
        const au = toIsoDate(args.au) ?? isoDay(new Date(new Date(`${du}T00:00:00Z`).getTime() + 14 * DAY_MS));
        if (au < du) fail('La date de fin est avant la date de début.');
        const endExclusive = isoDay(new Date(new Date(`${au}T00:00:00Z`).getTime() + DAY_MS));
        const { data, error } = await supabase.from('events')
            .select('id, title, date, time, start_time, end_time, client_name, client_id, address, details, description, quote_id')
            .eq('user_id', userId).gte('date', du).lt('date', endExclusive)
            .order('date', { ascending: true }).order('time', { ascending: true }).limit(200);
        if (error) throw error;
        return { du, au, nombre: data.length, rendez_vous: data.map(formatEvent) };
    },
};

const chiffreAffaires: ToolDef = {
    name: 'chiffre_affaires',
    title: "Chiffre d'affaires encaissé",
    description: "Chiffre d'affaires encaissé (factures payées, à leur date de paiement) sur un mois ou une année, avec la répartition main-d'œuvre / fournitures. Mêmes règles que le livre de recettes de l'appli.",
    inputSchema: {
        type: 'object',
        properties: {
            annee: { type: 'integer', description: 'Année (année en cours par défaut).' },
            mois: { type: 'integer', minimum: 1, maximum: 12, description: "Mois 1-12 (facultatif : sans mois, toute l'année)." },
        },
        additionalProperties: false,
    },
    async run(args, { supabase, userId, today = new Date() }) {
        const annee = toId(args.annee) ?? today.getFullYear();
        const mois = toId(args.mois);
        if (mois !== null && mois > 12) fail('mois doit être entre 1 et 12.');
        const { data, error } = await supabase.from('quotes')
            .select('id, type, status, parent_id, client_name, title, date, created_at, paid_at, items, total_ht, total_ttc, manual_total_ht, manual_total_ttc, quote_number, invoice_number')
            .eq('user_id', userId).eq('status', 'paid').limit(5000);
        if (error) throw error;
        const docs = (data || []).filter((d) => !isTestDoc(d));
        // Facture fille d'un devis déjà marqué payé : même encaissement, compté une fois.
        const paidQuoteIds = new Set(docs.filter((d) => (d.type || 'quote') !== 'invoice').map((d) => d.id));
        let total = 0, mainOeuvre = 0, fournitures = 0;
        const encaissements: Doc[] = [];
        for (const d of docs) {
            if (d.type === 'invoice' && d.parent_id && paidQuoteIds.has(d.parent_id)) continue;
            const paidDate = new Date(d.paid_at || d.date || d.created_at);
            if (Number.isNaN(paidDate.getTime()) || paidDate.getFullYear() !== annee) continue;
            if (mois !== null && paidDate.getMonth() + 1 !== mois) continue;
            const montant = Number(d.total_ht) || Number(d.total_ttc) || Number(d.manual_total_ht) || 0;
            total += montant;
            let mat = 0, serv = 0;
            const lines = Array.isArray(d.items) ? d.items.filter((i: Doc) => i.type !== 'section' && !i.is_optional) : [];
            if (lines.length) {
                for (const i of lines) {
                    const v = (Number(i.price) || 0) * (Number(i.quantity) || 0);
                    if (i.type === 'material') mat += v; else serv += v;
                }
            } else {
                serv = montant;
            }
            mainOeuvre += serv;
            fournitures += mat;
            encaissements.push({ id: d.id, reference: docReference(d), client: d.client_name, titre: d.title || null, encaisse_le: isoDay(paidDate), montant_ht: round2(montant) });
        }
        encaissements.sort((a, b) => a.encaisse_le.localeCompare(b.encaisse_le));
        return {
            periode: mois ? `${String(mois).padStart(2, '0')}/${annee}` : String(annee),
            chiffre_affaires_ht: round2(total),
            main_d_oeuvre_ht: round2(mainOeuvre),
            fournitures_ht: round2(fournitures),
            nombre_encaissements: encaissements.length,
            encaissements,
        };
    },
};

export const TOOLS: ToolDef[] = [
    rechercherClients,
    ficheClient,
    listerDevis,
    listerFacturesImpayees,
    voirDocument,
    consulterAgenda,
    chiffreAffaires,
];
