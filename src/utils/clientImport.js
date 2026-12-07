import Papa from 'papaparse';
import { parseFrenchAddress } from './addressParser';
import { normalizeSearch } from './format';

// Import d'un fichier clients à l'inscription : export d'un autre logiciel de
// devis/factures (CSV ou Excel), tableau tenu à la main, export Google/Outlook,
// ou carnet de contacts du téléphone (.vcf).
//
// Tout est pur (pas de DOM, pas de réseau) : la lecture du fichier et l'écriture
// en base vivent dans ClientImportModal. Le parcours est le même pour toutes les
// sources :
//   fichier → lignes brutes → normalizeClient() → detectDuplicates() → insertion
//
// Les fichiers réels sont sales : zéros de tête mangés par Excel (téléphones,
// codes postaux), accents en Windows-1252, « M. DUPONT Jean » dans une seule
// cellule, adresse complète dans une seule colonne. On répare ce qui se répare
// sans ambiguïté et on laisse le reste tel quel — jamais d'invention.

export const MAX_IMPORT_ROWS = 5000;

/** Champs proposés dans le sélecteur de correspondance des colonnes. */
export const IMPORT_FIELDS = [
    { id: 'name', label: 'Nom (ou nom complet)' },
    { id: 'first_name', label: 'Prénom' },
    { id: 'last_name', label: 'Nom de famille' },
    { id: 'company', label: 'Société' },
    { id: 'civility', label: 'Civilité' },
    { id: 'email', label: 'E-mail' },
    { id: 'phone', label: 'Téléphone' },
    { id: 'address', label: 'Adresse' },
    { id: 'postal_code', label: 'Code postal' },
    { id: 'city', label: 'Ville' },
    { id: 'siren', label: 'SIREN / SIRET' },
    { id: 'tva_intracom', label: 'N° TVA' },
    { id: 'notes', label: 'Notes' },
];

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** En-tête comparable : minuscules, sans accents ni ponctuation. */
export const normalizeHeader = (header) =>
    normalizeSearch(header).replace(/[^a-z0-9]+/g, ' ').trim();

// Règles d'en-têtes, dans l'ordre : la première qui correspond l'emporte.
// L'ordre porte le sens — « prénom » contient « nom », « adresse e-mail »
// contient « adresse », « nom de la société » contient « nom ». `null` =
// colonne connue mais volontairement ignorée (libellés Google, fax, pays…).
const HEADER_RULES = [
    // Colonnes d'accompagnement des exports Google / Outlook.
    [null, /\b(label|type|country|pays|region|po box|formatted|fax|telecopie)\b/],
    [null, /\b(job|fonction|poste|department|organization title|organisation title)\b/],
    [null, /\b(middle|nickname|surnom|suffix|phonetic|yomi|maiden|additional)\b/],
    // Adresse de chantier / livraison : à ne pas fusionner avec la facturation.
    [null, /\b(livraison|chantier|shipping|delivery)\b/],
    ['email', /\b(e ?mails?|mail|courriel)\b/],
    ['tva_intracom', /\bvat\b|\btva\b/],
    ['siren', /\bsire[nt]\b/],
    ['postal_code', /code postal|^code post|\bcp\b|postal code|\bzip\b|postcode/],
    ['city', /\b(ville|commune|city|localite)\b/],
    ['phone', /\btel|phone|portable|mobile|\bgsm\b|\bfixe\b/],
    // « Code client », « N° », « Réf. » : un identifiant, pas un nom.
    [null, /^(id|code|ref|reference|numero|num|no|n)( (du |de )?(client|compte|fiche|tiers|contact))?$/],
    ['civility', /civilite|\bcivil\b|\bciv\b|\btitre\b|\btitle\b|prefix/],
    ['name', /\bnom\b.*\bprenom\b|\bprenom\b.*\bnom\b|full name|display name|nom complet/],
    ['first_name', /prenom|first name|firstname|given name/],
    ['last_name', /last name|lastname|family name|surname|nom de famille/],
    ['company', /societe|raison sociale|entreprise|company|organi[sz]ation|denomination/],
    ['address', /adresse|address|\brue\b|street|\bvoie\b|complement/],
    ['notes', /note|remarque|commentaire|observation|\bmemo\b/],
    ['name', /\bnom\b|\bname\b|\bclient\b|contact|interlocuteur|intitule|libelle|designation/],
];

/** Champ cible deviné pour un en-tête, ou '' s'il n'est pas reconnu. */
export const guessField = (header) => {
    const h = normalizeHeader(header);
    if (!h) return '';
    // Un taux ou un montant de TVA n'est pas un numéro de TVA.
    if (/\btva\b/.test(h) && /taux|montant|total/.test(h)) return '';
    for (const [field, re] of HEADER_RULES) {
        if (re.test(h)) return field || '';
    }
    return '';
};

// ── Normalisation des valeurs ────────────────────────────────────────────────

/**
 * Téléphone français remis au format « 06 12 34 56 78 ». Répare le zéro de
 * tête perdu par Excel (612345678) et l'indicatif +33. Un numéro étranger ou
 * atypique est gardé tel quel ; une cellule sans numéro donne ''.
 */
export const normalizePhone = (raw) => {
    const text = clean(raw);
    if (!text) return '';
    let digits = text.replace(/\D/g, '');
    if (digits.length < 6) return '';
    const international = /^\s*(\+|00)/.test(text);
    if (international) {
        if (!/^(?:\+|00)\s*33/.test(text)) return text; // étranger : tel quel
        digits = digits.replace(/^(00)?33/, '').replace(/^0/, '');
    }
    if (digits.length === 11 && digits.startsWith('33')) digits = digits.slice(2); // « 33612345678 »
    if (digits.length === 9 && /^[1-9]/.test(digits)) digits = `0${digits}`;
    if (digits.length === 10 && digits.startsWith('0')) {
        return digits.replace(/(\d{2})(?=\d)/g, '$1 ');
    }
    return text;
};

/** Tous les numéros d'une cellule (« 06… / 05… »), normalisés. */
const splitPhones = (raw) =>
    String(raw ?? '')
        .split(/[/;|\n]|\s+ou\s+/i)
        .map(normalizePhone)
        .filter(Boolean);

const isMobile = (phone) => /^0[67]/.test(phone);

const phoneKey = (phone) => {
    const digits = String(phone || '').replace(/\D/g, '');
    return digits.length >= 9 ? digits.slice(-9) : '';
};

/** Code postal : remet le zéro de tête perdu par Excel (1000 → 01000). */
export const normalizePostalCode = (raw) => {
    const text = clean(raw);
    if (/^\d{4}$/.test(text)) return `0${text}`;
    if (/^\d{5}$/.test(text)) return text;
    // « 33230.0 » : nombre décimal sorti d'un tableur.
    const decimal = text.match(/^(\d{4,5})[.,]0+$/);
    if (decimal) return decimal[1].padStart(5, '0');
    return text.slice(0, 10);
};

/** SIREN (9 chiffres) — un SIRET (14 chiffres) est ramené à son SIREN. */
export const normalizeSiren = (raw) => {
    const digits = String(raw ?? '').replace(/\D/g, '');
    if (digits.length === 9) return digits;
    if (digits.length === 14) return digits.slice(0, 9);
    return '';
};

const normalizeTva = (raw) => {
    const compact = String(raw ?? '').toUpperCase().replace(/[\s.-]/g, '');
    return /^[A-Z]{2}[A-Z0-9]{2,13}$/.test(compact) ? compact : '';
};

const MR = '(?:m|mr|monsieur)';
const MRS = '(?:mme|madame|mlle|mademoiselle|mrs|ms|miss)';
const AND = '(?:et|&|/)';

/** 'm' | 'mme' | 'm_et_mme' | '' depuis « M. », « Madame », « Mr et Mme »… */
export const normalizeCivility = (raw) => {
    const t = normalizeSearch(raw).replace(/\./g, '').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    if (new RegExp(`^(${MR} ?${AND} ?${MRS}|${MRS} ?${AND} ?${MR})$`).test(t)) return 'm_et_mme';
    if (new RegExp(`^${MRS}$`).test(t)) return 'mme';
    if (new RegExp(`^${MR}$`).test(t)) return 'm';
    return '';
};

// Civilité collée devant le nom (« M. DUPONT Jean », « Mme Martin »). Un « M »
// nu, sans point, est laissé en place : ce peut être une initiale.
const NAME_PREFIXES = [
    ['m_et_mme', /^(?:m\.?|mr\.?|monsieur)\s*(?:et|&)\s*(?:mme|madame)\.?\s+/i],
    ['m_et_mme', /^(?:mme|madame)\.?\s*(?:et|&)\s*(?:m\.?|mr\.?|monsieur)\s+/i],
    ['mme', /^(?:mme|madame|mlle|mademoiselle)\.?\s+/i],
    ['m', /^(?:m\.|mr\.?|monsieur)\s+/i],
];

const splitCivility = (name) => {
    for (const [civility, re] of NAME_PREFIXES) {
        const rest = name.replace(re, '');
        if (rest !== name && rest.trim()) return { civility, name: rest.trim() };
    }
    return { civility: '', name };
};

const nameKey = (name) =>
    normalizeSearch(name)
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(' ')
        .filter(Boolean)
        .sort()
        .join(' ');

const sameText = (a, b) => nameKey(a) === nameKey(b);

const uniq = (values, key = (v) => v) => {
    const seen = new Set();
    return values.filter((v) => {
        const k = key(v);
        if (!k || seen.has(k)) return false;
        seen.add(k);
        return true;
    });
};

/**
 * Ligne brute → fiche client prête à insérer, ou null si elle n'a pas de nom.
 *
 * @param {Object} raw
 *   { name, first_name, last_name, company, civility, emails[], phones[],
 *     addressParts[], postal_code, city, siren, tva_intracom, notes[],
 *     companyIsClient } — `companyIsClient: false` (carnet de contacts) garde
 *   la personne comme client et relègue la société en note.
 */
export const normalizeClient = (raw) => {
    const first = clean(raw.first_name);
    const last = clean(raw.last_name);
    let person = clean(raw.name) || last;
    // « Nom » + « Prénom » dans deux colonnes : on recompose « Prénom Nom »,
    // sauf si le nom complet contient déjà le prénom.
    const personWords = nameKey(person).split(' ');
    if (first && !nameKey(first).split(' ').every((word) => personWords.includes(word))) {
        person = `${first} ${person}`.trim();
    }

    let civility = normalizeCivility(raw.civility);
    const stripped = splitCivility(person);
    person = stripped.name;
    if (!civility) civility = stripped.civility;

    const company = clean(raw.company);
    const companyIsClient = raw.companyIsClient !== false;
    const notes = [];
    const contacts = [];

    let name = person;
    let isCompany = false;
    if (company && (!person || sameText(company, person))) {
        name = company;
        isCompany = !person;
    } else if (company && companyIsClient) {
        // Export d'un logiciel de facturation : la société est le client, la
        // personne devient son interlocuteur.
        name = company;
        isCompany = true;
        contacts.push({ id: 1, name: person, role: '', email: '', phone: '' });
    } else if (company) {
        notes.push(`Société : ${company}`);
    }
    name = name.slice(0, 200);
    if (!name) return null;

    const emails = uniq(
        (raw.emails || []).flatMap((e) => String(e ?? '').match(EMAIL_RE) || []).map((e) => e.toLowerCase())
    );
    const phones = uniq((raw.phones || []).flatMap(splitPhones), phoneKey);
    // Le portable d'abord : c'est lui qu'on appelle et à qui on envoie un SMS.
    const phone = phones.find(isMobile) || phones[0] || '';

    let address = uniq((raw.addressParts || []).map(clean), (v) => v.toLowerCase()).join(', ');
    let postal_code = normalizePostalCode(raw.postal_code);
    let city = clean(raw.city);

    // « 33230 Saint-Médard » dans la colonne Ville.
    const cityWithCode = city.match(/^(\d{5})\s+(.+)$/);
    if (cityWithCode && !postal_code) {
        postal_code = cityWithCode[1];
        city = cityWithCode[2];
    }
    // Adresse complète dans une seule cellule : le code postal sert de repère.
    if (address && !postal_code && !city) {
        const parsed = parseFrenchAddress(address);
        if (parsed) ({ address, postal_code, city } = parsed);
    }

    const siren = normalizeSiren(raw.siren);
    const tva_intracom = normalizeTva(raw.tva_intracom);

    notes.push(...(raw.notes || []).map((n) => String(n ?? '').trim()).filter(Boolean));
    const otherPhones = phones.filter((p) => p !== phone);
    if (otherPhones.length) notes.push(`Autre tél. : ${otherPhones.join(', ')}`);
    if (emails.length > 1) notes.push(`Autre e-mail : ${emails.slice(1).join(', ')}`);

    return {
        name,
        civility: isCompany ? '' : civility,
        email: emails[0] || '',
        phone,
        address,
        postal_code,
        city,
        notes: notes.join('\n').slice(0, 5000),
        type: isCompany || siren || tva_intracom ? 'professional' : 'individual',
        siren,
        tva_intracom,
        contacts,
    };
};

// ── Tableaux (CSV, Excel) ────────────────────────────────────────────────────

const detectDelimiter = (text) => {
    const firstLines = String(text).split(/\r?\n/, 5).join('\n').replace(/"[^"]*"/g, '');
    const count = (ch) => firstLines.split(ch).length - 1;
    const candidates = [[';', count(';')], ['\t', count('\t')], [',', count(',')]];
    candidates.sort((a, b) => b[1] - a[1]);
    return candidates[0][1] > 0 ? candidates[0][0] : ',';
};

/**
 * Octets d'un fichier texte → chaîne. Les CSV sortis d'Excel en France sont
 * très souvent en Windows-1252 : lus en UTF-8, « Médard » devient « M�dard ».
 */
export const decodeText = (buffer) => {
    const bytes = new Uint8Array(buffer);
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1252').decode(bytes);
    }
};

/** CSV (ou cellules collées depuis un tableur) → grille de cellules. */
export const csvToGrid = (text) => {
    const source = String(text || '').replace(/^\uFEFF/, '');
    if (!source.trim()) return [];
    const parsed = Papa.parse(source, {
        header: false,
        delimiter: detectDelimiter(source),
        skipEmptyLines: 'greedy',
    });
    return parsed.data || [];
};

const looksLikeEmail = (v) => /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(v);
const looksLikePhone = (v) => /^0\d( \d{2}){4}$/.test(normalizePhone(v)) || /^\+\d[\d\s.-]{7,}$/.test(v);
const looksLikePostalCode = (v) => /^\d{4,5}$/.test(v);
const looksLikeValue = (v) =>
    looksLikeEmail(v) || looksLikePhone(v) || looksLikePostalCode(v) || looksLikeStreet(v);
function looksLikeStreet(v) {
    return (
        /^\d{1,4}\s?(bis|ter)?[ ,]+\D/i.test(v) ||
        /\b(rue|avenue|impasse|chemin|route|all[ée]e|place|boulevard|lotissement|r[ée]sidence|lieu[- ]dit)\b/i.test(v)
    );
}

// Un libellé d'en-tête est court et sans nombre (« Phone 1 - Value » excepté).
const headerField = (cell) => (cell.length <= 40 && !/\d{2,}/.test(cell) ? guessField(cell) : '');

const columnValues = (rows, c) => rows.map((row) => row[c]).filter((v) => v !== '').slice(0, 40);
const share = (values, test) => (values.length ? values.filter(test).length / values.length : 0);

/**
 * Grille brute → tableau exploitable : repère la ligne d'en-têtes (certains
 * exports commencent par un titre), devine la correspondance des colonnes.
 * Sans en-têtes reconnus, les colonnes sont devinées d'après leur contenu.
 * `hasHeader` (true/false) force la lecture de la première ligne comme titres
 * ou comme données ; non renseigné, c'est détecté.
 *
 * @returns {{ headers: string[], rows: string[][], mapping: string[], headerless: boolean, truncated: boolean }}
 *   `mapping[i]` = id du champ cible de la colonne i, '' si ignorée ;
 *   `truncated` = le fichier dépasse MAX_IMPORT_ROWS lignes.
 */
export const gridToTable = (grid, { hasHeader } = {}) => {
    const cells = (grid || [])
        .map((row) => (Array.isArray(row) ? row.map(clean) : []))
        .filter((row) => row.some((cell) => cell !== ''));
    if (!cells.length) return { headers: [], rows: [], mapping: [], headerless: false, truncated: false };

    const width = Math.max(...cells.map((row) => row.length));
    const padded = cells.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ''));

    // Ligne d'en-têtes : parmi les premières, celle qui porte le plus de
    // libellés reconnus. Une ligne de données ne franchit pas ce seuil.
    let headerIndex = -1;
    let bestScore = 0;
    padded.slice(0, 10).forEach((row, i) => {
        const fields = row.map(headerField).filter(Boolean);
        const hasName = fields.some((f) => ['name', 'last_name', 'company'].includes(f));
        const score = fields.length + (hasName ? 1 : 0);
        // Une ligne de données peut contenir un mot d'en-tête (« Entreprise
        // Martin », « 12 rue de la Ville ») : on l'écarte à ses valeurs, ou
        // parce que la ligne suivante lui ressemble colonne pour colonne.
        const resembles = (other) =>
            Boolean(other) && row.some((cell, c) => headerField(cell) && headerField(other[c]) === headerField(cell));
        const dataLike =
            row.some(looksLikeValue) ||
            (score < 3 && (resembles(padded[i - 1]) || resembles(padded[i + 1])));
        if (!dataLike && score >= 2 && score > bestScore) {
            bestScore = score;
            headerIndex = i;
        }
    });

    // En-têtes non reconnus (« Qui ; Portable ») : la première ligne reste une
    // ligne de titres si elle porte du texte là où la suite porte des
    // téléphones, des e-mails ou des codes postaux.
    if (headerIndex === -1 && hasHeader === undefined && padded.length >= 2) {
        const rest = padded.slice(1);
        const titled = padded[0].some(
            (cell, c) => cell !== '' && !looksLikeValue(cell) && share(columnValues(rest, c), looksLikeValue) >= 0.6
        );
        if (titled) headerIndex = 0;
    }
    // Choix explicite de l'utilisateur (case « La première ligne contient les titres »).
    if (hasHeader === true && headerIndex === -1) headerIndex = 0;
    if (hasHeader === false) headerIndex = -1;

    const headerless = headerIndex === -1;
    const allRows = headerless ? padded : padded.slice(headerIndex + 1);
    const rows = allRows.slice(0, MAX_IMPORT_ROWS);
    const headers = headerless
        ? Array.from({ length: width }, (_, i) => `Colonne ${i + 1}`)
        : padded[headerIndex].map((h, i) => h || `Colonne ${i + 1}`);
    const mapping = headerless ? headers.map(() => '') : headers.map(guessField);

    // Un e-mail se reconnaît sans en-tête, quel que soit le fichier.
    const taken = (field) => mapping.includes(field);
    const assign = (field, test, threshold = 0.6) => {
        if (taken(field)) return;
        const c = mapping.findIndex((m, i) => m === '' && share(columnValues(rows, i), test) >= threshold);
        if (c !== -1) mapping[c] = field;
    };
    assign('email', looksLikeEmail);
    // Les autres champs ne sont devinés au contenu que si les en-têtes n'ont
    // rien donné : avec de vrais en-têtes, une colonne « Code client » à
    // 4 chiffres ne doit pas passer pour un code postal.
    if (!mapping.some((field) => ['name', 'last_name', 'company'].includes(field))) {
        assign('phone', looksLikePhone);
        assign('postal_code', looksLikePostalCode);
        assign('address', looksLikeStreet, 0.5);
        // La ville suit le code postal dans tous les fichiers d'adresses.
        const cp = mapping.indexOf('postal_code');
        if (cp !== -1 && mapping[cp + 1] === '' && columnValues(rows, cp + 1).length) mapping[cp + 1] = 'city';
        // Le nom : première colonne de texte restante.
        assign('name', (v) => /[A-Za-zÀ-ÿ]{2,}/.test(v) && !/\d{3,}/.test(v));
    }

    return { headers, rows, mapping, headerless, truncated: allRows.length > rows.length };
};

/** Lignes d'un tableau + correspondance des colonnes → fiches clients. */
export const tableToClients = ({ rows, mapping }) => {
    const clients = [];
    let skipped = 0;
    for (const row of rows || []) {
        const pick = (field) => mapping.map((m, i) => (m === field ? row[i] : '')).filter((v) => clean(v) !== '');
        const client = normalizeClient({
            name: pick('name')[0],
            first_name: pick('first_name')[0],
            last_name: pick('last_name')[0],
            company: pick('company')[0],
            civility: pick('civility')[0],
            emails: pick('email'),
            phones: pick('phone'),
            addressParts: pick('address'),
            postal_code: pick('postal_code')[0],
            city: pick('city')[0],
            siren: pick('siren')[0],
            tva_intracom: pick('tva_intracom')[0],
            notes: pick('notes'),
        });
        if (client) clients.push(client);
        else skipped += 1;
    }
    return { clients, skipped };
};

// ── Carnet de contacts (.vcf) ────────────────────────────────────────────────

const decodeQuotedPrintable = (value, charset) => {
    const bytes = [];
    const text = value.replace(/=\r?\n/g, '');
    for (let i = 0; i < text.length; i += 1) {
        const hex = text.slice(i + 1, i + 3);
        if (text[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(hex)) {
            bytes.push(parseInt(hex, 16));
            i += 2;
        } else {
            bytes.push(...new TextEncoder().encode(text[i]));
        }
    }
    try {
        return new TextDecoder(charset || 'utf-8').decode(new Uint8Array(bytes));
    } catch {
        return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
    }
};

const unescapeVCard = (value) =>
    value.replace(/\\([nN,;\\])/g, (_, ch) => (ch === 'n' || ch === 'N' ? '\n' : ch));

// Découpe « a;b;c » sur les « ; » non échappés (champs N, ADR, ORG).
const splitComponents = (value) =>
    value.split(/(?<!\\);/).map((part) => unescapeVCard(part).trim());

/**
 * Fichier vCard (2.1, 3.0 ou 4.0 — export des contacts iPhone, Android,
 * Google, Outlook) → fiches clients.
 */
export const parseVCards = (text) => {
    // Lignes repliées : suite sur la ligne suivante commençant par un espace
    // (3.0/4.0) ou ligne « quoted-printable » finissant par « = » (2.1).
    const lines = [];
    for (const line of String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const previous = lines[lines.length - 1];
        if (/^[ \t]/.test(line) && lines.length) {
            lines[lines.length - 1] += line.slice(1);
        } else if (previous !== undefined && /QUOTED-PRINTABLE/i.test(previous.split(':')[0]) && previous.endsWith('=')) {
            lines[lines.length - 1] = previous.slice(0, -1) + line;
        } else {
            lines.push(line);
        }
    }

    const clients = [];
    let skipped = 0;
    let truncated = false;
    let card = null;

    for (const line of lines) {
        const upper = line.trim().toUpperCase();
        if (upper === 'BEGIN:VCARD') {
            card = { emails: [], phones: [], addressParts: [], notes: [], companyIsClient: false };
            continue;
        }
        if (!card) continue;
        if (upper === 'END:VCARD') {
            // Fiche d'entreprise : pas de personne (N vide), et un nom affiché
            // absent ou simple recopie de la société.
            if (!card.first_name && !card.last_name && card.company && (!card.name || sameText(card.name, card.company))) {
                card.name = '';
            }
            if (clients.length < MAX_IMPORT_ROWS) {
                const client = normalizeClient(card);
                if (client) clients.push(client);
                else skipped += 1;
            } else {
                truncated = true;
            }
            card = null;
            continue;
        }

        const colon = line.indexOf(':');
        if (colon === -1) continue;
        const [rawName, ...params] = line.slice(0, colon).split(';');
        const property = rawName.replace(/^[^.]*\./, '').toUpperCase(); // « item1.TEL » → TEL
        let value = line.slice(colon + 1);
        const paramText = params.join(';').toUpperCase();
        if (/QUOTED-PRINTABLE/.test(paramText)) {
            const charset = paramText.match(/CHARSET=([^;]+)/)?.[1];
            value = decodeQuotedPrintable(value, charset?.toLowerCase());
        }

        if (property === 'FN') {
            card.name = unescapeVCard(value);
        } else if (property === 'N') {
            const [family, given, , prefix] = splitComponents(value);
            card.last_name = family;
            card.first_name = given;
            card.civility = prefix;
        } else if (property === 'ORG') {
            card.company = splitComponents(value)[0];
        } else if (property === 'X-ABSHOWAS' && /COMPANY/i.test(value)) {
            card.companyIsClient = true; // fiche « société » sur iPhone
        } else if (property === 'TEL') {
            const number = unescapeVCard(value).replace(/^tel:/i, '');
            // Le portable en tête de liste, le fax hors liste.
            if (/FAX/.test(paramText)) continue;
            if (/CELL|MOBILE/.test(paramText)) card.phones.unshift(number);
            else card.phones.push(number);
        } else if (property === 'EMAIL') {
            card.emails.push(unescapeVCard(value));
        } else if (property === 'ADR' && !card.addressParts.length) {
            // boîte postale ; complément ; rue ; ville ; région ; code postal ; pays
            const [, extended, street, city, , postalCode] = splitComponents(value);
            card.addressParts = [street, extended].map((p) => (p || '').replace(/\n+/g, ', ')).filter(Boolean);
            card.city = city;
            card.postal_code = postalCode;
        } else if (property === 'NOTE') {
            card.notes.push(unescapeVCard(value));
        }
    }

    return { clients, skipped, truncated };
};

// ── Doublons ─────────────────────────────────────────────────────────────────

/**
 * Compare chaque fiche importée aux clients déjà enregistrés, puis aux fiches
 * précédentes du même fichier. Un doublon est reconnu au même e-mail, au même
 * téléphone, ou au même nom (ordre des mots indifférent : « Dupont Jean » =
 * « Jean Dupont ») quand les codes postaux ne se contredisent pas.
 *
 * @returns {Array<{ client, duplicate: null | { source: 'existing'|'file', name: string } }>}
 */
export const detectDuplicates = (clients, existingClients = []) => {
    const byEmail = new Map();
    const byPhone = new Map();
    const byName = new Map();

    const register = (entry, source) => {
        const record = { source, name: entry.name, postal_code: clean(entry.postal_code) };
        const email = clean(entry.email).toLowerCase();
        if (email && !byEmail.has(email)) byEmail.set(email, record);
        const phone = phoneKey(entry.phone);
        if (phone && !byPhone.has(phone)) byPhone.set(phone, record);
        const key = nameKey(entry.name);
        if (key) byName.set(key, [...(byName.get(key) || []), record]);
    };

    const lookup = (entry) => {
        const email = clean(entry.email).toLowerCase();
        if (email && byEmail.has(email)) return byEmail.get(email);
        const phone = phoneKey(entry.phone);
        if (phone && byPhone.has(phone)) return byPhone.get(phone);
        const postal = clean(entry.postal_code);
        return (byName.get(nameKey(entry.name)) || []).find(
            (record) => !postal || !record.postal_code || record.postal_code === postal
        );
    };

    for (const existing of existingClients) register(existing, 'existing');

    return clients.map((client) => {
        const match = lookup(client);
        // Une fiche déjà écartée comme doublon n'est pas enregistrée : les
        // suivantes se comparent toujours à la première occurrence.
        if (!match) register(client, 'file');
        return { client, duplicate: match ? { source: match.source, name: match.name } : null };
    });
};

/** Fiche importée → ligne à insérer dans la table `clients`. */
export const toClientRow = (client, userId, now = Date.now()) => ({
    user_id: userId,
    name: client.name,
    civility: client.civility || null,
    email: client.email,
    phone: client.phone,
    address: client.address,
    postal_code: client.postal_code,
    city: client.city,
    notes: client.notes,
    status: 'lead',
    type: client.type,
    siren: client.siren,
    tva_intracom: client.tva_intracom,
    contacts: client.contacts.map((contact, i) => ({ ...contact, id: now + i })),
});

// ── Modèle à télécharger ─────────────────────────────────────────────────────

export const TEMPLATE_COLUMNS = [
    { key: 'civility', label: 'Civilité' },
    { key: 'name', label: 'Nom' },
    { key: 'first_name', label: 'Prénom' },
    { key: 'company', label: 'Société' },
    { key: 'email', label: 'Email' },
    { key: 'phone', label: 'Téléphone' },
    { key: 'address', label: 'Adresse' },
    { key: 'postal_code', label: 'Code postal' },
    { key: 'city', label: 'Ville' },
    { key: 'siren', label: 'SIREN' },
    { key: 'notes', label: 'Notes' },
];

export const TEMPLATE_ROWS = [
    {
        civility: 'M.', name: 'Dupont', first_name: 'Jean', company: '', email: 'jean.dupont@exemple.fr',
        phone: '06 12 34 56 78', address: '13 rue Robert Boulin', postal_code: '33230',
        city: 'Saint-Médard-de-Guizières', siren: '', notes: 'Tableau à refaire en 2026',
    },
    {
        civility: '', name: '', first_name: '', company: 'Boulangerie Martin', email: 'contact@boulangerie-martin.fr',
        phone: '05 57 00 00 00', address: '2 place de la Mairie', postal_code: '33500',
        city: 'Libourne', siren: '123456789', notes: '',
    },
];
