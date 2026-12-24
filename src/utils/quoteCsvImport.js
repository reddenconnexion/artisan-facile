import Papa from 'papaparse';
import { parseHoursInput } from './timeTracking';

// Import des lignes d'un devis depuis un CSV — fichier (export Excel/LibreOffice,
// chiffrage préparé dans un tableur, export d'un autre logiciel…) ou tableau
// collé directement dans le formulaire, sans passer par un fichier.
//
// Format attendu : une ligne d'en-têtes puis une ligne par prestation. Seule la
// colonne « Description » est obligatoire ; tout le reste a une valeur par
// défaut. Les intitulés d'en-têtes courants (FR/EN) sont reconnus, le
// séparateur (";" prioritaire, puis tabulation, puis ",") est déduit de la
// ligne d'en-têtes, les champs entre guillemets sont respectés et les nombres
// au format français ("1 234,56 €") sont compris. Sans ligne d'en-têtes
// reconnue — le cas d'une sélection de cellules copiée depuis Excel — les
// colonnes sont devinées d'après leur contenu et leur ordre (voir
// parseWithoutHeaders).
//
// Sections : soit une colonne « Section » (ou Lot/Groupe/Catégorie) — un titre
// de section est inséré à chaque changement de valeur — soit des lignes dont la
// colonne Type vaut « section ».
//
// Réserves et notes : un devis ne se résume pas à son tableau de prix. Les
// réserves techniques (« sous réserve de… ») et les notes/conditions du devis
// sont reprises telles quelles au niveau du devis (champ « Notes / Conditions »,
// imprimé sur le PDF) — soit via une colonne « Réserve(s) » / « Notes »
// (« Conditions », « Observations »…), soit via des lignes dont la colonne Type
// vaut « réserve » ou « note ». Ces lignes-là ne deviennent pas des
// prestations : elles ne sont ni facturées ni comptées comme ignorées.

export const HEADER_ALIASES = {
    description: ['description', 'désignation', 'designation', 'libellé', 'libelle', 'ouvrage', 'prestation', 'intitulé', 'intitule', 'nom'],
    quantity: ['quantité', 'quantite', 'qté', 'qte', 'qty', 'quantity'],
    unit: ['unité', 'unite', 'unit', 'u'],
    price: ['prix unitaire ht', 'prix unitaire', 'prix u. ht', 'prix u ht', 'pu ht', 'pu', 'prix u.', 'prix u', 'prix ht', 'prix', 'price', 'unit price', 'tarif'],
    buying_price: ["prix d'achat ht", 'prix achat ht', "prix d'achat", 'prix achat', 'achat u.', 'achat', 'buying_price', 'coût', 'cout', 'cost'],
    // Heures prévues pour une unité d'un forfait — privées, pour le suivi.
    labor_hours: ['heures prévues', 'heures prevues', 'heures', 'temps de pose', 'labor_hours'],
    type: ['type', 'type de ligne', 'nature'],
    section: ['section', 'lot', 'groupe', 'catégorie', 'categorie', 'category'],
    optional: ['option', 'optionnel', 'optionnelle', 'optional'],
    // Texte privé de la ligne (réf fournisseur, remarque) : rejoint le
    // chiffrage interne (item.internal_note) — jamais montré au client.
    internal_note: ['référence', 'reference', 'réf', 'ref', 'référence fournisseur', 'ref fournisseur', 'note interne', 'note', 'remarque', 'internal_note'],
    // Réserve technique de la ligne : remontée au niveau du devis (visible client).
    reserve: ['réserve', 'reserve', 'réserves', 'reserves', 'réserve technique'],
    // Note/condition du devis (visible client). Attention : « Note » et
    // « Remarque » au singulier restent la note interne privée de la ligne
    // (ci-dessus) — le pluriel et les intitulés explicites désignent ici le
    // texte du devis.
    quote_note: ['notes', 'note client', 'notes client', 'commentaire', 'commentaires', 'observation', 'observations', 'condition', 'conditions', 'conditions particulières', 'note devis', 'notes devis'],
};

/**
 * Séparateur : décidé sur la ligne d'en-têtes, priorité au « ; » (format
 * Excel FR — la virgule y sert de séparateur décimal), puis tabulation,
 * puis virgule. On ne laisse pas l'auto-détection statistique trancher :
 * des libellés pleins de virgules (« prises, boîtes et accessoires »)
 * pourraient faire gagner la virgule sur un fichier pourtant en « ; ».
 */
const detectDelimiter = (text) => {
    const headerLine = String(text).split(/\r?\n/, 1)[0] || '';
    const outsideQuotes = headerLine.replace(/"[^"]*"/g, '');
    if (outsideQuotes.includes(';')) return ';';
    if (outsideQuotes.includes('\t')) return '\t';
    return ',';
};

/** Nombre au format français ou anglais : "1 234,56 €", "1,234.56", "12.5"… */
export const parseCsvNumber = (value) => {
    if (value === null || value === undefined) return null;
    let s = String(value).replace(/[€\s\u00a0\u202f]/g, '');
    if (!s) return null;
    if (/,\d{1,2}$/.test(s)) {
        // décimale à la française : la virgule est le séparateur décimal
        s = s.replace(/\./g, '').replace(',', '.');
    } else {
        // sinon la virgule ne peut être qu'un séparateur de milliers
        s = s.replace(/,/g, '');
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
};

const TRUTHY = /^(oui|o|x|1|true|vrai|yes|y)$/i;

/**
 * Lignes de texte du devis : `Type` = « réserve » ou « note »/« condition ».
 * Renvoie 'reserve', 'note', ou null si la ligne est une vraie prestation.
 * Ancré en début de valeur pour ne pas confondre « note interne » d'un
 * intitulé de prestation qui contiendrait le mot.
 */
const quoteTextType = (raw) => {
    const t = String(raw || '').toLowerCase().trim();
    if (!t) return null;
    if (/^r[ée]serves?\b/.test(t)) return 'reserve';
    if (/^(notes?|remarques?|commentaires?|observations?|conditions?)\b/.test(t)) return 'note';
    return null;
};

const normalizeType = (raw, description) => {
    const t = String(raw || '').toLowerCase();
    if (/section|titre/.test(t)) return 'section';
    if (/mat|fourniture/.test(t)) return 'material';
    if (/serv|main|œuvre|oeuvre|presta|mo\b/.test(t)) return 'service';
    // Repli : même détection par mots-clés que la saisie manuelle du devis
    if (/fourniture|matériel|materiel|pièce|consommable/i.test(description || '')) return 'material';
    return 'service';
};

// En-têtes qui décrivent le document et non la ligne : ce sont ceux de
// l'export « Détail des lignes » d'Artisan Facile, où chaque ligne recopie
// l'identité de son devis.
const DOCUMENT_HEADERS = ['type document', 'objet', 'statut'];

/**
 * « Référence » est ambigu. Dans un chiffrage préparé au tableur c'est la
 * référence fournisseur d'une ligne (→ note interne privée). Dans un export
 * Artisan Facile c'est le numéro du devis (« DEV #12 »), recopié sur chaque
 * ligne : le reprendre en note interne tatouerait tout le chiffrage avec le
 * numéro du document.
 *
 * On tranche au contexte plutôt qu'en renommant l'en-tête de l'export (qui
 * casserait les tableurs déjà en place) ou en changeant le sens de
 * « Référence » à l'import (qui casserait les fichiers fournisseurs) : la
 * présence des autres colonnes de document signe un fichier sorti de chez
 * nous, et « Référence » y est alors ignorée.
 */
const isDocumentExport = (normalized) =>
    normalized.includes('type document')
    || DOCUMENT_HEADERS.filter((h) => normalized.includes(h)).length >= 2;

const DOCUMENT_REFERENCE_HEADERS = ['référence', 'reference'];

/** Résout, pour chaque champ, le nom de colonne réellement présent dans le CSV. */
const resolveColumns = (fields) => {
    const normalized = fields.map((f) => String(f || '').toLowerCase().trim());
    const ignored = isDocumentExport(normalized) ? DOCUMENT_REFERENCE_HEADERS : [];
    const mapping = {};
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
        const idx = normalized.findIndex((h) => aliases.includes(h) && !ignored.includes(h));
        if (idx !== -1) mapping[field] = fields[idx];
    }
    return mapping;
};

/** Une cellule qui se lit comme un nombre : « 12 », « 18,50 € », « 1 234 ». */
const isNumericCell = (value) => {
    const s = String(value ?? '').trim();
    return s !== '' && parseCsvNumber(s) !== null;
};

/** Nom de colonne synthétique employé quand le tableau n'a pas d'en-têtes. */
const positionalKey = (index) => `col${index}`;

const filledValues = (rows, c) => rows.map((r) => r[c]).filter((v) => v !== '');

/** Colonne de chiffres : la majorité de ses cellules remplies sont des nombres. */
const isNumericColumn = (rows, c) => {
    const values = filledValues(rows, c);
    return values.length > 0 && values.filter(isNumericCell).length * 2 >= values.length;
};

/** Colonne « Type » : vocabulaire métier (Matériel, Fourniture, Main d'œuvre…). */
const looksLikeTypeColumn = (rows, c) => {
    const values = filledValues(rows, c);
    if (!values.length) return false;
    const hits = values.filter(
        (v) => /^(mat[ée]riel|fournitures?|main[\s'’-]*d|[œo]euvre|presta|service|section|titre)/i.test(v)
            || /^mo\.?$/i.test(v)
    );
    return hits.length * 2 >= values.length;
};

/** Colonne « Unité » : des valeurs courtes (u, ml, m², forfait, h, ens…). */
const looksLikeUnitColumn = (rows, c) => {
    const values = filledValues(rows, c);
    return values.length > 0 && values.every((v) => v.length <= 10);
};

/**
 * Colonne de numérotation en tête de tableau (« 1, 2, 3… ») : des entiers qui
 * se suivent, en première colonne. Sans ce garde-fou elle passerait pour la
 * quantité et décalerait tout le reste d'un cran.
 */
const isRowNumberColumn = (rows, c) => {
    if (c !== 0 || rows.length < 2) return false;
    const values = filledValues(rows, c);
    if (values.length !== rows.length) return false;
    const numbers = values.map((v) => parseCsvNumber(v));
    return numbers[0] === 1 && numbers.every((n, i) => Number.isInteger(n) && (i === 0 || n === numbers[i - 1] + 1));
};

/**
 * Colonne « Total » : ses valeurs valent Qté × PU sur la majorité des lignes.
 * On l'écarte — c'est un calcul, pas une donnée à réimporter ; la reprendre
 * comme prix d'achat fausserait la marge du devis.
 */
const isProductColumn = (rows, target, a, b) => {
    let checked = 0;
    let matches = 0;
    for (const row of rows) {
        const v = parseCsvNumber(row[target]);
        const x = parseCsvNumber(row[a]);
        const y = parseCsvNumber(row[b]);
        if (v === null || x === null || y === null) continue;
        checked += 1;
        if (Math.abs(v - x * y) <= 0.011) matches += 1; // tolérance : arrondi au centime
    }
    return checked > 0 && matches * 2 >= checked;
};

/**
 * Tableau sans ligne d'en-têtes reconnue : le cas d'une sélection de cellules
 * copiée depuis Excel, ou d'un fichier aux intitulés maison (« Poste ; Nb ; PU »).
 * Les colonnes sont alors devinées d'après leur contenu et leur ordre :
 *
 *  - Description : la première colonne de texte — une colonne de numérotation
 *    « 1, 2, 3 » posée devant est donc ignorée ;
 *  - colonnes de chiffres, dans l'ordre : une seule → Prix (une désignation
 *    suivie d'un seul nombre, c'est un prix) ; deux → Quantité puis Prix ;
 *    trois ou plus → Quantité, Prix, Prix d'achat ;
 *  - colonne de texte courte → Unité, vocabulaire métier → Type ;
 *  - première ligne retirée si elle se lit comme un en-tête (du texte là où
 *    les lignes suivantes portent des nombres).
 *
 * Renvoie null si aucune colonne ne ressemble à une Description : mieux vaut
 * le message d'erreur sur les en-têtes que des lignes inventées.
 *
 * @returns {{rows: Array<Object>, cols: Object}|null}
 */
const parseWithoutHeaders = (text, delimiter) => {
    const parsed = Papa.parse(text, { header: false, delimiter, skipEmptyLines: 'greedy' });
    const grid = (parsed.data || [])
        .map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : []))
        .filter((row) => row.some((cell) => cell !== ''));
    if (!grid.length) return null;

    const width = Math.max(...grid.map((row) => row.length));
    const padded = grid.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ''));

    let rows = padded;
    if (padded.length >= 2) {
        const rest = padded.slice(1);
        const headerLike = padded[0].some(
            (cell, c) => cell !== '' && !isNumericCell(cell) && isNumericColumn(rest, c)
        );
        if (headerLike) rows = rest;
    }
    if (!rows.length) return null;

    const numericCols = [];
    const textCols = [];
    for (let c = 0; c < width; c += 1) {
        if (!filledValues(rows, c).length) continue; // colonne vide : ignorée
        if (!isNumericColumn(rows, c)) { textCols.push(c); continue; }
        if (isRowNumberColumn(rows, c)) continue; // numérotation : ni quantité ni prix
        numericCols.push(c);
    }

    const descriptionCol = textCols.shift();
    if (descriptionCol === undefined) return null;

    // Colonne Total : cherchée en partant de la droite, une seule écartée —
    // quand toutes les quantités valent 1, Total et PU sont interchangeables
    // et on ne veut pas perdre le prix.
    const numbers = [...numericCols];
    for (let i = numbers.length - 1; i >= 2; i -= 1) {
        const others = numbers.filter((_, j) => j !== i);
        const product = others.some((a, ai) =>
            others.slice(ai + 1).some((b) => isProductColumn(rows, numbers[i], a, b))
        );
        if (product) {
            numbers.splice(i, 1);
            break;
        }
    }

    const cols = { description: positionalKey(descriptionCol) };
    if (numbers.length === 1) {
        cols.price = positionalKey(numbers[0]);
    } else if (numbers.length >= 2) {
        cols.quantity = positionalKey(numbers[0]);
        cols.price = positionalKey(numbers[1]);
        if (numbers.length >= 3) cols.buying_price = positionalKey(numbers[2]);
    }
    for (const c of textCols) {
        if (!cols.type && looksLikeTypeColumn(rows, c)) cols.type = positionalKey(c);
        else if (!cols.unit && looksLikeUnitColumn(rows, c)) cols.unit = positionalKey(c);
    }

    const objectRows = rows.map((row) =>
        Object.fromEntries(row.map((cell, c) => [positionalKey(c), cell]))
    );
    return { rows: objectRows, cols };
};

/**
 * Parse un CSV de devis en lignes prêtes pour le formulaire.
 *
 * @param {string} text Contenu brut du CSV (fichier lu ou tableau collé).
 * @returns {{ items: Array, notes: string, skipped: number, headerless: boolean, error: string|null }}
 *   `items` au format des lignes de devis ({description, quantity, unit,
 *   price, buying_price, type, is_optional}), `notes` = texte du devis
 *   (notes/conditions puis bloc « Réserves : ») à reporter dans le champ
 *   Notes / Conditions, `skipped` = lignes sans description ignorées,
 *   `error` = message bloquant (en-têtes introuvables…), `headerless` = les
 *   colonnes ont été devinées faute d'en-têtes reconnus (à signaler avant
 *   de valider l'import).
 */
export const parseQuoteCsv = (text) => {
    const clean = String(text || '').replace(/^\uFEFF/, '');
    if (!clean.trim()) {
        return { items: [], notes: '', skipped: 0, headerless: false, error: 'Rien à importer : le contenu est vide.' };
    }

    const delimiter = detectDelimiter(clean);
    const result = Papa.parse(clean, {
        header: true,
        delimiter,
        skipEmptyLines: 'greedy',
        transformHeader: (h) => String(h || '').trim(),
    });

    const fields = result.meta?.fields || [];
    let cols = resolveColumns(fields);
    let rows = result.data;
    let headerless = false;

    if (!cols.description) {
        // Pas d'en-têtes reconnus : on tente la lecture par position, qui rend
        // exploitable une simple sélection de cellules copiée depuis Excel.
        const positional = parseWithoutHeaders(clean, delimiter);
        if (!positional) {
            return {
                items: [],
                notes: '',
                skipped: 0,
                headerless: false,
                error: 'Colonne « Description » introuvable. Ajoutez une ligne d\'en-têtes (Description, Quantité, Unité, Prix…) ou commencez chaque ligne par sa désignation.',
            };
        }
        ({ rows, cols } = positional);
        headerless = true;
    }

    const items = [];
    let skipped = 0;
    let currentSection = null;
    const baseId = Date.now();
    const pushItem = (item) => items.push({ id: baseId + items.length, ...item });

    // Textes du devis. Dédoublonnés (insensibles à la casse) : une colonne
    // Réserve/Notes est souvent recopiée à l'identique sur chaque ligne du
    // tableau — on ne veut pas le même paragraphe vingt fois.
    const reserves = [];
    const quoteNotes = [];
    const seenText = new Set();
    const collectText = (bucket, value) => {
        const text = String(value ?? '').trim();
        if (!text) return false;
        const key = `${bucket === reserves ? 'r' : 'n'}:${text.toLowerCase()}`;
        if (seenText.has(key)) return true;
        seenText.add(key);
        bucket.push(text);
        return true;
    };

    for (const row of rows) {
        const description = String(row[cols.description] ?? '').trim();

        // Colonnes Réserve / Notes : leur contenu appartient au devis, pas à la
        // ligne. Lu même sur une ligne sans description (bloc de réserves
        // ajouté sous le tableau).
        let carriedText = false;
        if (cols.reserve) carriedText = collectText(reserves, row[cols.reserve]) || carriedText;
        if (cols.quote_note) carriedText = collectText(quoteNotes, row[cols.quote_note]) || carriedText;

        // Lignes « Type = réserve / note » : du texte, jamais une prestation
        const textType = quoteTextType(cols.type ? row[cols.type] : '');
        if (textType && description) {
            collectText(textType === 'reserve' ? reserves : quoteNotes, description);
            continue;
        }

        // Colonne Section/Lot : insérer un titre à chaque changement de valeur
        if (cols.section) {
            const sectionLabel = String(row[cols.section] ?? '').trim();
            if (sectionLabel && sectionLabel !== currentSection) {
                currentSection = sectionLabel;
                pushItem({ description: sectionLabel, type: 'section' });
            }
        }

        if (!description) {
            // Ligne sans description : ignorée (sauf si elle portait une
            // section, une réserve ou une note — elle a alors servi à quelque chose)
            if (!carriedText && (!cols.section || !String(row[cols.section] ?? '').trim())) skipped += 1;
            continue;
        }

        const type = normalizeType(cols.type ? row[cols.type] : '', description);
        if (type === 'section') {
            currentSection = description;
            pushItem({ description, type: 'section' });
            continue;
        }

        const laborHours = cols.labor_hours ? parseHoursInput(row[cols.labor_hours]) : null;
        const internalNote = String((cols.internal_note ? row[cols.internal_note] : '') ?? '').trim();
        pushItem({
            description,
            quantity: parseCsvNumber(cols.quantity ? row[cols.quantity] : null) ?? 1,
            unit: String((cols.unit ? row[cols.unit] : '') ?? '').trim() || 'u',
            price: parseCsvNumber(cols.price ? row[cols.price] : null) ?? 0,
            buying_price: parseCsvNumber(cols.buying_price ? row[cols.buying_price] : null) ?? 0,
            type,
            ...(cols.optional && TRUTHY.test(String(row[cols.optional] ?? '').trim()) ? { is_optional: true } : {}),
            ...(laborHours ? { labor_hours: laborHours } : {}),
            ...(internalNote ? { internal_note: internalNote } : {}),
        });
    }

    // Notes d'abord, réserves ensuite sous un titre : c'est l'ordre de lecture
    // d'un devis papier, et le bloc reste identifiable si l'artisan le retouche.
    const notesBlocks = [];
    if (quoteNotes.length) notesBlocks.push(quoteNotes.join('\n'));
    if (reserves.length) notesBlocks.push(['Réserves :', ...reserves.map((r) => `- ${r}`)].join('\n'));
    const notes = notesBlocks.join('\n\n');

    if (items.filter((i) => i.type !== 'section').length === 0) {
        return {
            items: [],
            notes: '',
            skipped,
            headerless,
            error: 'Aucune ligne exploitable : vérifiez que la colonne Description est remplie sous la ligne d\'en-têtes.',
        };
    }

    return { items, notes, skipped, headerless, error: null };
};
