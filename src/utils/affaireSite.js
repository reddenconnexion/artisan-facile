// Fiche Affaire : regroupe ce qui se passe sur le chantier (photos, RDV,
// matériel, heures, rapports, suivi terrain) autour du devis racine.
// Fonctions pures, testées dans affaireSite.test.js.

/** Identifiants des documents de l'affaire : devis racine + documents liés. */
export const affaireQuoteIds = (root, children = []) => {
    const ids = new Set();
    if (root?.id != null) ids.add(Number(root.id));
    (children || []).forEach((doc) => {
        if (doc?.id != null) ids.add(Number(doc.id));
    });
    return [...ids].filter(Number.isFinite);
};

/**
 * Noms des dossiers photos de l'affaire. Un dossier est créé au nom du devis
 * (puis de chaque avenant) chez le client : on le retrouve par ce nom.
 */
export const photoFolderNames = (root, children = []) => {
    const names = new Set();
    [root, ...(children || []).filter((d) => d?.type === 'amendment')].forEach((doc) => {
        const name = (doc?.title || '').trim();
        if (name) names.add(name);
    });
    return [...names];
};

/** Nom de dossier comparable : espaces et majuscules ne comptent pas. */
export const folderKey = (name) => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Noms des dossiers que montre une affaire du client : titres des devis
 * racines et des avenants, hors documents annulés.
 */
export const shownFolderKeys = (docs = []) => new Set((docs || [])
    .filter((d) => d && d.status !== 'cancelled' && (d.parent_id == null || d.type === 'amendment'))
    .map((d) => folderKey(d.title))
    .filter(Boolean));

/**
 * Répartit les photos du client pour une affaire :
 * - `photos` : rangées dans un dossier de l'affaire ;
 * - `unsorted` : visibles dans aucune affaire (sans dossier, ou dossier qui
 *   ne porte plus le nom d'un devis), à proposer au classement.
 * Une photo sans dossier dont la description cite le titre d'une autre
 * affaire (photo prise depuis un RDV) n'est proposée que dans celle-là.
 */
export const splitClientPhotos = ({ photos = [], folders = [], folderNames = [], clientDocs = [] } = {}) => {
    const own = new Set((folderNames || []).map(folderKey).filter(Boolean));
    const shown = shownFolderKeys(clientDocs);
    const keyById = new Map((folders || []).map((f) => [String(f.id), folderKey(f.name)]));
    // Le titre le plus long d'abord : « Borne 7 kW triphasée » avant « Borne 7 kW ».
    const titles = [...new Set([...own, ...shown])].sort((a, b) => b.length - a.length);
    const out = { photos: [], unsorted: [] };
    (photos || []).forEach((photo) => {
        const key = photo?.project_id != null ? keyById.get(String(photo.project_id)) : null;
        if (key && own.has(key)) { out.photos.push(photo); return; }
        if (key && shown.has(key)) return;
        const description = folderKey(photo?.description);
        const cited = !key && description ? titles.find((t) => description.includes(t)) : null;
        if (cited && !own.has(cited)) return;
        out.unsorted.push(photo);
    });
    return out;
};

const MATERIAL_STATUSES = ['pending', 'ordered', 'received'];

/** Matériel de l'affaire compté par état (à commander / commandé / reçu). */
export const summarizeMaterial = (rows = []) => {
    const counts = { pending: 0, ordered: 0, received: 0 };
    let cost = 0;
    (rows || []).forEach((row) => {
        const status = MATERIAL_STATUSES.includes(row?.status) ? row.status : 'pending';
        counts[status] += 1;
        const qty = Number(row?.quantity) || 0;
        const price = Number(row?.buying_price) || 0;
        cost += qty * price;
    });
    return { ...counts, total: (rows || []).length, cost: Math.round(cost * 100) / 100 };
};

/** Heures pointées sur l'affaire : total et dernier pointage. */
export const summarizeHours = (rows = []) => {
    const list = (rows || []).filter((r) => Number(r?.hours_spent) > 0);
    const total = list.reduce((sum, r) => sum + Number(r.hours_spent), 0);
    const last = list.reduce((acc, r) => (!acc || String(r.date || '') > String(acc.date || '') ? r : acc), null);
    return { total: Math.round(total * 100) / 100, count: list.length, lastDate: last?.date || null };
};

const eventDay = (ev) => String(ev?.date || '').slice(0, 10);

/**
 * RDV de l'affaire : ceux rattachés à un de ses documents, sinon ceux du
 * client depuis la date du devis. À venir d'abord (du plus proche au plus
 * lointain), puis les passés (du plus récent au plus ancien).
 */
export const affaireEvents = (events = [], { quoteIds = [], clientId = null, sinceDate = null, today } = {}) => {
    const ids = new Set((quoteIds || []).map(Number));
    const since = String(sinceDate || '').slice(0, 10);
    const todayStr = today || new Date().toISOString().slice(0, 10);
    const linked = (events || []).filter((ev) => ev?.quote_id != null && ids.has(Number(ev.quote_id)));
    const pool = linked.length > 0
        ? linked
        : (events || []).filter((ev) =>
            clientId != null && String(ev?.client_id) === String(clientId)
            && (!since || eventDay(ev) >= since));
    const key = (ev) => `${eventDay(ev)} ${ev?.time || ''}`;
    const upcoming = pool.filter((ev) => eventDay(ev) >= todayStr).sort((a, b) => key(a).localeCompare(key(b)));
    const past = pool.filter((ev) => eventDay(ev) < todayStr).sort((a, b) => key(b).localeCompare(key(a)));
    return { upcoming, past };
};

/**
 * Champs d'un nouveau RDV pour l'affaire, passés à l'agenda (`state.prefill`) :
 * client, chantier, lieu et titre sont déjà remplis, il ne reste que la date
 * et l'heure à régler. Le lieu est l'adresse d'intervention du devis, sinon
 * l'adresse du client.
 */
export const affaireAgendaPrefill = (quote) => {
    const clientName = (quote?.clients?.name || quote?.client_name || '').trim();
    const clean = (v) => String(v || '').trim();
    const fullAddress = (street, postalCode, city) =>
        [clean(street), [clean(postalCode), clean(city)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const site = clean(quote?.intervention_address)
        ? fullAddress(quote.intervention_address, quote.intervention_postal_code, quote.intervention_city)
        : fullAddress(quote?.clients?.address, quote?.clients?.postal_code, quote?.clients?.city);
    const subject = (quote?.title || '').trim();
    return {
        client_id: quote?.client_id ?? null,
        client_name: clientName,
        quote_id: quote?.id ?? null,
        address: site,
        title: [clientName ? `Intervention ${clientName}` : 'Intervention', subject].filter(Boolean).join(' - '),
    };
};

/** Travaux notés « hors devis » sur le chantier et pas encore chiffrés en avenant. */
export const openExtras = (extras = []) =>
    (Array.isArray(extras) ? extras : []).filter((e) => e && !e.deleted && !e.amendment_id && (e.description || '').trim());

/**
 * Lignes d'avenant à partir des notes « hors devis » : une ligne par note,
 * quantité 1, prix à renseigner par l'artisan.
 */
export const extrasToAmendmentItems = (extras = [], now = Date.now()) =>
    openExtras(extras).map((extra, i) => ({
        id: now + i,
        description: extra.description.trim(),
        quantity: 1,
        unit: 'forfait',
        price: 0,
        buying_price: 0,
        type: 'service',
    }));

/** Marque les notes reprises dans un avenant (elles quittent la liste à chiffrer). */
export const markExtrasConverted = (extras = [], amendmentId, at = new Date().toISOString()) => {
    const open = new Set(openExtras(extras).map((e) => e.id));
    return (Array.isArray(extras) ? extras : []).map((e) =>
        open.has(e.id) ? { ...e, amendment_id: amendmentId, updated_at: at } : e);
};
