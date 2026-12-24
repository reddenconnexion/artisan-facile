// Suggestions de remplissage d'un devis d'après les devis déjà faits : une
// ligne (prix, quantité, coût) ou un bloc de travaux entier (« Remplacement de
// tableau » : main d'œuvre et matériel).
//
// La source est l'historique des devis, pas la Bibliothèque de prix : la main
// d'œuvre y est mélangée à des taux horaires et à des acomptes.
//
// Règles de prix :
//   - les heures d'un bloc ne sont corrigées que si son chantier est TERMINÉ et
//     que le temps pointé peut lui être attribué, et seulement à la HAUSSE :
//     un chantier plus rapide que prévu garde son prix ;
//   - une heure n'est jamais proposée sous le taux horaire actuel.
//
// Fonctions PURES : aucune dépendance React/réseau.

import {
    chantierHours, chantierRootId, estimatedHoursFromItems, isChantierDone, isLaborLine, normalizeWorkBlock,
} from './timeTracking';
import { isAmendmentRow } from './amendmentIndex';
import { forfaitHistory, forfaitLabel } from './forfaitHistory';
import { lineComponents } from './quoteInternalDetail';

const SIGNED_STATUSES = ['accepted', 'billed', 'paid'];
const USABLE_STATUSES = [...SIGNED_STATUSES, 'sent'];

// Un devis entier n'est proposé comme bloc que s'il reste un vrai bloc.
const MAX_BLOCK_LINES = 45;
// Part des heures du chantier qu'une section doit représenter pour que le temps
// pointé sans bloc de travaux lui soit attribué.
const MIN_SECTION_SHARE = 0.8;
// En dessous, l'écart entre heures chiffrées et pointées n'est pas significatif.
const MIN_OVERRUN_HOURS = 0.25;
const MIN_OVERRUN_RATIO = 1.05;

// Liste courte : elle doit se lire d'un coup d'œil ou s'ignorer.
const MAX_BLOCKS = 3;
const MAX_LINES = 4;
const MAX_LINES_WITH_BLOCKS = 2;

const MIN_RECALL = 0.7;
const MIN_WHOLE_PRECISION = 0.3;

const num = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
};
const round2 = (n) => Math.round(n * 100) / 100;
// Heures proposées au quart d'heure supérieur.
const ceilQuarter = (h) => Math.ceil(round2(h) * 4) / 4;

// ── Recherche par mots ───────────────────────────────────────────────────────

const STOP_WORDS = new Set([
    'des', 'les', 'une', 'aux', 'sur', 'sous', 'pour', 'par', 'avec', 'sans', 'dans', 'chez', 'depuis', 'vers',
    'pose', 'poser', 'fourniture', 'forfait', 'travaux', 'main', 'oeuvre', 'electrique', 'section', 'lot',
    'existant', 'existante', 'neuf', 'neuve', 'nouveau', 'nouvelle', 'ancien', 'ancienne', 'type',
]);

const SYNONYMS = {
    renovation: 'remplacement', changement: 'remplacement', changer: 'remplacement',
    remplacer: 'remplacement', depose: 'remplacement', refection: 'remplacement',
    installer: 'installation', creer: 'creation', luminaire: 'eclairage', differentielle: 'differentiel',
    exterieure: 'exterieur', interieure: 'interieur',
};

const normalizeText = (text) => String(text || '')
    .toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const singular = (word) => (word.length > 3 ? word.replace(/[sx]$/, '') : word);

/** Mots utiles d'un texte ; un nombre reste collé au mot qui le suit (« 3 rangées »). */
export const searchTokens = (text) => {
    const words = normalizeText(text).split(/[^a-z0-9]+/).filter(Boolean);
    const tokens = new Set();
    words.forEach((word, i) => {
        if (/^\d+$/.test(word)) {
            if (words[i + 1] && !/^\d/.test(words[i + 1])) tokens.add(`${word}${singular(words[i + 1])}`);
            return;
        }
        if (word.length < 3) return;
        const base = singular(word);
        if (STOP_WORDS.has(word) || STOP_WORDS.has(base)) return;
        tokens.add(SYNONYMS[base] || base);
    });
    return [...tokens];
};

const lineHead = (description) => String(description || '').split(/\s*:\s|\n/)[0];

/** Correspondance de 0 à 1 : intitulé d'abord, détail pour la moitié. */
const matchScore = (query, entry, weight) => {
    let total = 0;
    let found = 0;
    query.forEach((token, i) => {
        const w = weight(token);
        total += w;
        // Le dernier mot est peut-être encore en cours de frappe.
        const typing = i === query.length - 1 && token.length >= 4;
        const has = (set) => set.has(token) || (typing && [...set].some(t => t.startsWith(token)));
        if (has(entry.head)) found += w;
        else if (has(entry.body)) found += w * 0.75;
    });
    if (total === 0) return { recall: 0, score: 0 };
    const recall = found / total;
    const headHits = [...entry.head].filter(t => query.some(q => t.startsWith(q))).length;
    const precision = entry.head.size > 0 ? headHits / entry.head.size : 0;
    // Un devis entier doit porter sur ce qui est tapé, pas seulement le
    // mentionner parmi d'autres travaux.
    if (entry.whole && precision < MIN_WHOLE_PRECISION) return { recall: 0, score: 0 };
    return { recall, score: recall * 0.8 + precision * 0.2 };
};

// ── Lignes et blocs de l'historique ──────────────────────────────────────────

const isTravel = (item) => /d[ée]placement/i.test(lineHead(item.description));
const isBillingLine = (item) =>
    item.is_settlement_deduction === true || item.deducted_from_item_id != null
    || /^(acompte|d[ée]duction|solde|remise|avoir)\b/i.test(String(item.description || '').trim());

const isReusable = (item) => !!item && item.type !== 'section' && !isBillingLine(item)
    && !!String(item.description || '').trim() && num(item.quantity) > 0 && num(item.price) > 0;

const isMaterial = (item) => item.type === 'material';
const isForfait = (item) => !isMaterial(item) && String(item.unit || '').trim().toLowerCase() === 'forfait';

/** Ne garde que ce qui décrit la prestation : ni notes ni options du client d'avant. */
const cleanLine = (item) => {
    const components = lineComponents(item);
    return {
        type: item.type || 'service',
        description: String(item.description).trim().replace(/^option\s*:\s*/i, ''),
        quantity: num(item.quantity),
        unit: item.unit || 'u',
        price: num(item.price),
        buying_price: num(item.buying_price),
        ...(components.length > 0 ? { components } : {}),
    };
};

// Seul bloc de pointage qu'un titre de section désigne sans ambiguïté : une
// section « Cuisine » ou « Prises » mélange câbles et appareillage.
const isTableauSection = (section) => /tableau|parafoudre|differentiel|disjoncteur/.test(normalizeText(section.title));

/** Sections d'un devis ; deux sections du même nom n'en font qu'une. */
const quoteSections = (items) => {
    const sections = new Map();
    let title = '';
    for (const item of Array.isArray(items) ? items : []) {
        if (!item) continue;
        if (item.type === 'section') { title = String(item.description || '').trim(); continue; }
        const key = normalizeText(title);
        if (!sections.has(key)) sections.set(key, { title, items: [] });
        sections.get(key).items.push(item);
    }
    return [...sections.values()];
};

const sumHt = (lines) => round2(lines.reduce((sum, l) => sum + l.quantity * l.price, 0));

const applyRate = (line, hourlyRate) =>
    (isLaborLine(line) && /^h/i.test(line.unit) && line.price < hourlyRate ? { ...line, price: hourlyRate } : line);

/**
 * Index de recherche construit une fois par chargement de l'historique.
 *
 * @param {Array} quotes   Devis et avenants (quote_number, title, date, status, items, work_stage…).
 * @param {Array} tracking Pointages (quote_id, hours_spent, work_block).
 * @param {{hourlyRate?:number, costRate?:number, excludeId?:number|string}} options
 */
export const buildSuggestionIndex = (quotes, tracking, { hourlyRate = 0, costRate = 0, excludeId = null } = {}) => {
    // Acomptes, situations et factures de clôture recopient le devis : écartés.
    const all = (Array.isArray(quotes) ? quotes : []).filter(q => q && (q.type === 'quote' || isAmendmentRow(q)));
    const spentByQuote = {};
    const blocksByQuote = {};
    for (const t of Array.isArray(tracking) ? tracking : []) {
        const h = num(t?.hours_spent);
        if (h <= 0 || t.quote_id == null) continue;
        spentByQuote[t.quote_id] = (spentByQuote[t.quote_id] || 0) + h;
        const block = normalizeWorkBlock(t.work_block);
        if (block) {
            blocksByQuote[t.quote_id] = blocksByQuote[t.quote_id] || {};
            blocksByQuote[t.quote_id][block] = (blocksByQuote[t.quote_id][block] || 0) + h;
        }
    }
    const hoursByRoot = chantierHours(all, spentByQuote);
    const doneRoots = all.filter(q => Number(chantierRootId(q)) === Number(q.id) && isChantierDone(q));
    const doneIds = new Set(doneRoots.map(q => Number(q.id)));
    const forfaits = new Map(forfaitHistory(
        doneRoots, all.filter(q => SIGNED_STATUSES.includes(q.status)), hoursByRoot, { hourlyRate, costRate },
    ).map(f => [f.label.toLowerCase(), f]));

    /** Forfait remonté au temps moyen réel s'il a été vendu sous le taux horaire. */
    const forfaitPrice = (line) => {
        const past = isForfait(line) ? forfaits.get(forfaitLabel(line.description).toLowerCase()) : null;
        if (!past?.ratePrice || line.components) return null;
        const price = Math.ceil(past.ratePrice);
        return price > line.price ? { price, hours: past.avgHours, floorPrice: past.floorPrice } : null;
    };

    // Heures chiffrées et réelles d'un bloc, null si on ne peut pas trancher.
    const realHours = (quote, sections, section, planned) => {
        if (!doneIds.has(Number(quote.id)) || planned <= 0) return null;
        const chantier = hoursByRoot.get(Number(quote.id));
        if (!chantier || chantier.spent <= 0 || chantier.estimated <= 0) return null;
        if (!section || planned >= chantier.estimated * MIN_SECTION_SHARE) {
            return round2(planned * chantier.spent / chantier.estimated);
        }
        // Le pointage « Tableau » couvre toutes les sections de tableau du devis.
        // S'il représente presque tout le chantier, il déborde sur les autres
        // sections (dépose, essais…) et ne dit plus rien de celle-ci.
        const spent = isTableauSection(section) ? num(blocksByQuote[quote.id]?.tableau) : 0;
        if (spent <= 0 || spent >= chantier.spent * MIN_SECTION_SHARE) return null;
        const tableauPlanned = sections.filter(isTableauSection)
            .reduce((sum, s) => sum + estimatedHoursFromItems(s.items), 0);
        return tableauPlanned > 0 ? round2(planned * spent / tableauPlanned) : null;
    };

    const blocks = [];
    const lines = [];
    const seenLines = new Set();
    const usable = all
        .filter(q => USABLE_STATUSES.includes(q.status) && String(q.id) !== String(excludeId))
        .sort((a, b) => Number(b.id) - Number(a.id));

    usable.forEach((quote, rank) => {
        const recency = 1 - rank / usable.length;
        const source = { quoteId: quote.id, number: quote.quote_number || quote.id, date: quote.date || null };
        const signed = SIGNED_STATUSES.includes(quote.status);
        const done = doneIds.has(Number(chantierRootId(quote)));
        // À intitulé équivalent : d'abord les travaux signés, faits, au temps
        // connu, et les devis récents.
        const bonusOf = (hasRealHours) =>
            (signed ? 0.03 : 0) + (done ? 0.02 : 0) + (hasRealHours ? 0.05 : 0) + recency * 0.05;
        const sections = quoteSections(quote.items);

        for (const section of sections) {
            for (const item of section.items) {
                if (!isReusable(item)) continue;
                const line = applyRate(cleanLine(item), hourlyRate);
                const key = normalizeText(line.description);
                // Devis du plus récent au plus ancien : le dernier prix gagne.
                if (seenLines.has(key)) continue;
                seenLines.add(key);
                const raised = forfaitPrice(line);
                lines.push({
                    kind: 'line', key: `l${quote.id}-${lines.length}`, ...source, bonus: bonusOf(false),
                    line, raised,
                    head: new Set(searchTokens(lineHead(line.description))),
                    body: new Set(searchTokens(line.description)),
                });
            }
        }

        const makeBlock = (title, parts, section) => {
            const kept = parts
                .map(p => ({ title: p.title, raw: p.items.filter(i => isReusable(i) && !isTravel(i) && !i.is_optional) }))
                .filter(p => p.raw.length > 0);
            const raw = kept.flatMap(p => p.raw);
            if (!title || raw.length < 2 || raw.length > MAX_BLOCK_LINES || raw.every(isMaterial)) return;
            const groups = kept.map(p => ({ title: p.title, lines: p.raw.map(i => applyRate(cleanLine(i), hourlyRate)) }));
            const all = groups.flatMap(g => g.lines);
            const plannedHours = estimatedHoursFromItems(all);
            const actualHours = realHours(quote, sections, section, plannedHours);
            const labor = all.filter(l => !isMaterial(l));
            const material = all.find(isMaterial);
            blocks.push({
                kind: 'block', key: `b${quote.id}-${blocks.length}`, ...source, bonus: bonusOf(actualHours !== null),
                title, groups, whole: !section,
                lineCount: all.length,
                total: sumHt(all),
                detail: material ? lineHead(material.description) : '',
                advice: blockAdvice(all, { plannedHours, actualHours, costRate, forfaitPrice }),
                plannedHours, actualHours,
                head: new Set(searchTokens(title)),
                body: new Set(searchTokens(labor.map(l => l.description).join(' '))),
            });
        };

        for (const section of sections) makeBlock(section.title, [section], section);
        if (sections.length > 1 || !sections[0]?.title) makeBlock(String(quote.title || '').trim(), sections, null);
    });

    // Un mot rare (« parafoudre ») pèse plus qu'un mot présent partout.
    const frequency = new Map();
    for (const l of lines) for (const t of l.body) frequency.set(t, (frequency.get(t) || 0) + 1);
    const weight = (token) => 1 + Math.log((lines.length + 1) / ((frequency.get(token) || 0) + 1));

    return { blocks, lines, weight };
};

/** Correction à la hausse d'un bloc dont le chantier a pris plus de temps que prévu. */
const blockAdvice = (lines, { plannedHours, actualHours, costRate, forfaitPrice }) => {
    if (actualHours !== null
        && actualHours - plannedHours >= MIN_OVERRUN_HOURS
        && actualHours >= plannedHours * MIN_OVERRUN_RATIO) {
        const hours = ceilQuarter(actualHours);
        const laborTotal = sumHt(lines.filter(isLaborLine));
        return {
            hours,
            ratio: hours / plannedHours,
            laborTotal,
            newLaborTotal: Math.round(laborTotal * hours / plannedHours),
            floorPrice: costRate > 0 ? Math.round(hours * costRate) : null,
        };
    }
    const forfait = lines.map(l => ({ line: l, raised: forfaitPrice(l) })).find(f => f.raised);
    if (!forfait) return null;
    return {
        hours: forfait.raised.hours,
        forfaitDescription: forfait.line.description,
        forfaitPrice: forfait.raised.price,
        laborTotal: forfait.line.price,
        newLaborTotal: forfait.raised.price,
        floorPrice: forfait.raised.floorPrice === null ? null : Math.round(forfait.raised.floorPrice),
    };
};

/**
 * Suggestions pour l'intitulé en cours de frappe.
 * @returns {{blocks:Array, lines:Array}} Vides tant que l'intitulé est trop vague.
 */
export const suggestForQuery = (index, text, { blocksAllowed = true, linesAllowed = true } = {}) => {
    const query = searchTokens(text);
    if (!index || query.length === 0) return { blocks: [], lines: [] };

    const rank = (entries) => entries
        .map(entry => {
            const { recall, score } = matchScore(query, entry, index.weight);
            return { entry, recall, score: score + entry.bonus };
        })
        .filter(r => r.recall >= MIN_RECALL)
        .sort((a, b) => b.score - a.score || Number(b.entry.quoteId) - Number(a.entry.quoteId));

    const blocks = [];
    if (blocksAllowed) {
        const quotesSeen = new Set();
        for (const { entry } of rank(index.blocks)) {
            // Un seul bloc par devis : le plus proche de ce qui est tapé.
            if (quotesSeen.has(entry.quoteId)) continue;
            quotesSeen.add(entry.quoteId);
            blocks.push(entry);
            if (blocks.length === MAX_BLOCKS) break;
        }
    }
    const typed = normalizeText(text).trim();
    const shown = new Set(blocks.map(b => b.quoteId));
    const lines = !linesAllowed ? [] : rank(index.lines)
        .map(r => r.entry)
        // Une ligne d'un bloc déjà proposé ferait doublon.
        .filter(e => !shown.has(e.quoteId) && normalizeText(e.line.description) !== typed)
        .slice(0, blocks.length > 0 ? MAX_LINES_WITH_BLOCKS : MAX_LINES);
    return { blocks, lines };
};

/** Lignes d'un bloc prêtes à insérer, corrigées ou non du temps réel. */
export const blockItems = (block, { adjusted = false, withTitles = true, startId = Date.now() } = {}) => {
    const advice = adjusted ? block.advice : null;
    let id = startId;
    const items = [];
    const single = block.groups.length === 1;
    for (const group of block.groups) {
        const title = single ? block.title : group.title;
        if (withTitles && title) items.push({ id: id++, description: title, type: 'section' });
        for (const line of group.lines) {
            let next = line;
            if (advice?.ratio && isLaborLine(line)) next = { ...line, quantity: round2(line.quantity * advice.ratio) };
            else if (advice?.forfaitPrice && line.description === advice.forfaitDescription) next = { ...line, price: advice.forfaitPrice };
            items.push({ ...next, id: id++ });
        }
    }
    return items;
};

/**
 * Remplace la ligne en cours par un bloc. Les titres du bloc ne sont repris que
 * s'ils ne coupent pas une section déjà commencée.
 */
export const insertBlock = (items, itemId, block, { adjusted = false, startId = Date.now() } = {}) => {
    const index = items.findIndex(i => i.id === itemId);
    if (index === -1) return items;
    const current = items[index];
    const next = items[index + 1];
    const endsSection = !next || next.type === 'section';
    if (current.type === 'section') {
        // Titre déjà tapé par l'artisan : on le garde pour un bloc d'une section.
        const single = block.groups.length === 1 || !endsSection;
        const added = blockItems(block, { adjusted, withTitles: !single, startId });
        return [...items.slice(0, single ? index + 1 : index), ...added, ...items.slice(index + 1)];
    }
    const underTitle = items[index - 1]?.type === 'section';
    const added = blockItems(block, { adjusted, withTitles: endsSection && !underTitle, startId });
    return [...items.slice(0, index), ...added, ...items.slice(index + 1)];
};
