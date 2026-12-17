// Origine des clients : par quel canal le client a connu l'artisan.
// Renseignée d'un appui à la création du client, elle permet de savoir quel
// canal rapporte vraiment des chantiers (tableau « D'où viennent vos clients »
// de la page Clients). Logique pure, sans accès à la base.
//
// Les clés sont celles de la contrainte clients_acquisition_source_check
// (supabase/migrations/20261217100000_clients_acquisition_source.sql) :
// en ajouter une ici demande de l'ajouter aussi là-bas.

export const ACQUISITION_SOURCES = [
    { value: 'google', label: 'Google', hint: 'Recherche Google, fiche Google, Maps' },
    { value: 'website', label: 'Site internet', hint: 'Formulaire ou numéro trouvé sur votre site' },
    { value: 'social', label: 'Réseaux sociaux', hint: 'Facebook, Instagram, TikTok, LinkedIn…' },
    { value: 'referral', label: 'Bouche-à-oreille', hint: 'Recommandé par un client, un voisin, un proche' },
    { value: 'partner', label: 'Partenaire pro', hint: 'Architecte, agence, bailleur, autre artisan' },
    { value: 'directory', label: 'Annuaire / plateforme', hint: 'PagesJaunes, plateforme de mise en relation…' },
    { value: 'signage', label: 'Véhicule / panneau', hint: 'Véhicule, panneau de chantier, flyer, carte de visite' },
    { value: 'other', label: 'Autre', hint: '' },
];

/** Clé utilisée dans les regroupements pour les clients sans origine. */
export const UNKNOWN_SOURCE = 'unknown';
export const UNKNOWN_SOURCE_LABEL = 'Non renseigné';

const LABELS = Object.fromEntries(ACQUISITION_SOURCES.map(s => [s.value, s.label]));

export const isAcquisitionSource = (value) => Object.prototype.hasOwnProperty.call(LABELS, value);

/** Libellé d'une origine ; « Non renseigné » pour une valeur absente ou inconnue. */
export const acquisitionSourceLabel = (value) => LABELS[value] || UNKNOWN_SOURCE_LABEL;

/** Valeur à enregistrer : la clé si elle est connue, sinon null. */
export const normalizeAcquisitionSource = (value) => (isAcquisitionSource(value) ? value : null);

/**
 * La base ne connaît pas encore la colonne (migration pas encore passée) :
 * l'enregistrement du client doit quand même réussir, sans l'origine.
 */
export const isMissingAcquisitionColumn = (error) =>
    Boolean(error) && /acquisition_source/.test(`${error.message || ''} ${error.details || ''}`)
    && (error.code === 'PGRST204' || error.code === '42703' || /column|colonne|schema cache/i.test(error.message || ''));

const SIGNED_STATUSES = ['accepted', 'billed', 'paid'];

const amount = (doc) => parseFloat(doc?.total_ttc) || 0;

const docType = (doc) => (doc?.type || 'quote').toLowerCase();

/**
 * Document qui compte dans le « chiffre signé » : un devis signé, un avenant
 * accepté, ou une facture directe (sans devis parent : dépannage facturé sur
 * place). Les factures filles d'un devis (acompte, situation, clôture) ne
 * sont pas recomptées, les avoirs et les documents annulés non plus.
 */
export const isSignedBusinessDoc = (doc) => {
    if (!doc) return false;
    const type = docType(doc);
    const signed = SIGNED_STATUSES.includes(doc.status);
    if (type === 'quote') return signed || (!!doc.signed_at && !['cancelled', 'refused', 'rejected'].includes(doc.status));
    if (type === 'amendment') return signed;
    if (type === 'invoice') return signed && !doc.parent_id && !doc.parent_quote_id;
    return false;
};

const isTestClient = (client) => typeof client?.name === 'string' && client.name.includes('⚗️');

/**
 * Regroupe les clients par origine et y rattache le chiffre signé.
 *
 * Vue « cohorte » : avec `since`, on ne garde que les clients créés depuis
 * cette date, et tout ce qu'ils ont signé depuis leur arrivée. La question
 * posée est « les clients arrivés par ce canal, combien ont signé, et pour
 * combien ? ».
 *
 * @param {object[]} clients  lignes de la table clients
 * @param {object[]} docs     devis, avenants, factures (table quotes)
 * @param {{ since?: Date|null }} [options]
 * @returns {{ rows: object[], totals: object, unknown: object }}
 *   rows : une ligne par origine renseignée ayant au moins un client, triées
 *   par chiffre signé puis nombre de clients ; unknown : la ligne des clients
 *   sans origine (toujours présente) ; totals : ensemble des clients retenus.
 */
export const summarizeAcquisition = (clients, docs, { since = null } = {}) => {
    const emptyRow = (source) => ({
        source,
        label: acquisitionSourceLabel(source),
        clients: 0,
        signedClients: 0,
        signedCount: 0,
        signedTotal: 0,
    });

    const bySource = new Map();
    const sourceByClient = new Map();
    const rowFor = (source) => {
        if (!bySource.has(source)) bySource.set(source, emptyRow(source));
        return bySource.get(source);
    };
    rowFor(UNKNOWN_SOURCE);

    for (const client of Array.isArray(clients) ? clients : []) {
        if (!client || client.id == null || isTestClient(client)) continue;
        if (since) {
            const created = new Date(client.created_at);
            if (Number.isNaN(created.getTime()) || created < since) continue;
        }
        const source = isAcquisitionSource(client.acquisition_source) ? client.acquisition_source : UNKNOWN_SOURCE;
        sourceByClient.set(client.id, source);
        rowFor(source).clients += 1;
    }

    const signedClientIds = new Set();
    for (const doc of Array.isArray(docs) ? docs : []) {
        if (!isSignedBusinessDoc(doc)) continue;
        const source = sourceByClient.get(doc.client_id);
        if (!source) continue;
        const value = amount(doc);
        if (value <= 0) continue;
        const row = rowFor(source);
        row.signedTotal += value;
        // Un avenant grossit le chantier signé, il n'en crée pas un nouveau.
        if (docType(doc) !== 'amendment') row.signedCount += 1;
        if (!signedClientIds.has(doc.client_id)) {
            signedClientIds.add(doc.client_id);
            row.signedClients += 1;
        }
    }

    const unknown = bySource.get(UNKNOWN_SOURCE);
    const rows = [...bySource.values()]
        .filter(row => row.source !== UNKNOWN_SOURCE && row.clients > 0)
        .sort((a, b) => b.signedTotal - a.signedTotal || b.clients - a.clients || a.label.localeCompare(b.label));

    const all = [...rows, unknown];
    const totals = {
        clients: all.reduce((sum, row) => sum + row.clients, 0),
        signedClients: all.reduce((sum, row) => sum + row.signedClients, 0),
        signedCount: all.reduce((sum, row) => sum + row.signedCount, 0),
        signedTotal: all.reduce((sum, row) => sum + row.signedTotal, 0),
        knownClients: rows.reduce((sum, row) => sum + row.clients, 0),
    };

    return { rows, unknown, totals };
};

/**
 * Clients sans origine, pour le rattrapage : d'abord ceux qui ont signé (du
 * plus gros chiffre au plus petit), puis les autres du plus récent au plus
 * ancien. Chaque entrée porte le chiffre signé du client.
 */
export const clientsMissingSource = (clients, docs) => {
    const signedByClient = new Map();
    for (const doc of Array.isArray(docs) ? docs : []) {
        if (!isSignedBusinessDoc(doc) || doc.client_id == null) continue;
        const value = amount(doc);
        if (value <= 0) continue;
        signedByClient.set(doc.client_id, (signedByClient.get(doc.client_id) || 0) + value);
    }
    return (Array.isArray(clients) ? clients : [])
        .filter(client => client && client.id != null && !isTestClient(client) && !isAcquisitionSource(client.acquisition_source))
        .map(client => ({ client, signedTotal: signedByClient.get(client.id) || 0 }))
        .sort((a, b) =>
            b.signedTotal - a.signedTotal
            || new Date(b.client.created_at || 0) - new Date(a.client.created_at || 0));
};
