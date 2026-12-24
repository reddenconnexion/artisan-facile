import { describe, it, expect } from 'vitest';
import { blockItems, buildSuggestionIndex, insertBlock, searchTokens, suggestForQuery } from './quoteSuggestions';

const section = (description) => ({ id: `s-${description}`, type: 'section', description });
const labor = (description, quantity, price = 60) => ({ type: 'service', unit: 'h', description, quantity, price, buying_price: 0 });
const material = (description, price = 100, quantity = 1) => ({ type: 'material', unit: 'u', description, quantity, price, buying_price: price / 2 });
const travel = { type: 'service', unit: 'forfait', description: 'Frais de déplacement.', quantity: 1, price: 30 };
const quote = (id, title, items, extra = {}) => ({
    id, quote_number: id + 100, type: 'quote', status: 'accepted', work_stage: 'completed', title, date: '2026-11-01', items, ...extra,
});
const tableau = [
    section('Dépose'), labor('Coupure et repérage des circuits', 2),
    section('Coffret'), material('Coffret 4 rangées : blanc'), labor('Pose du coffret', 6),
    section('Déplacement'), travel,
];
const mixed = [
    section('Tableau électrique'), labor("Remplacement du tableau : dépose de l'ancien", 7), material('Coffret 2 rangées'),
    section('Prises'), labor('Ajout de prises sous moulure', 13), material('Prise en saillie'),
];
const rates = { hourlyRate: 60, costRate: 40 };
const suggest = (quotes, tracking, text, options) => suggestForQuery(buildSuggestionIndex(quotes, tracking, rates), text, options);

describe('searchTokens', () => {
    it('ignore accents, pluriels et mots vides, rapproche les synonymes', () => {
        expect(searchTokens('Rénovation des tableaux électriques')).toEqual(['remplacement', 'tableau']);
        expect(searchTokens('Coffret 3 rangées')).toEqual(['coffret', '3rangee', 'rangee']);
    });
});

describe('suggestForQuery', () => {
    it('reste vide tant que l’intitulé est vague ou sans rapport', () => {
        const quotes = [quote(1, 'Remplacement du tableau', tableau)];
        for (const text of ['', 'po', 'pose', 'portail coulissant']) {
            expect(suggest(quotes, [], text)).toEqual({ blocks: [], lines: [] });
        }
    });

    it('propose le devis entier, déplacement exclu, dès un mot en cours de frappe', () => {
        const { blocks: [b] } = suggest([quote(1, 'Remplacement du tableau', tableau)], [], 'remplacement tabl');
        expect(b).toMatchObject({ number: 101, lineCount: 3, total: 580, plannedHours: 8, actualHours: null, advice: null });
    });

    it('propose la section visée d’un devis à plusieurs travaux, pas tout le devis', () => {
        const { blocks } = suggest([quote(1, 'Tableau, prises et ventilateur', mixed)], [], 'remplacement tableau');
        expect(blocks.map(b => b.title)).toEqual(['Tableau électrique']);
    });

    it('écarte refusés, annulés, brouillons, factures et le devis en cours', () => {
        const quotes = [
            ...['refused', 'cancelled', 'draft'].map((status, i) => quote(i + 1, 'Remplacement du tableau', tableau, { status })),
            quote(9, 'Remplacement du tableau', tableau, { type: 'invoice' }),
            quote(10, 'Remplacement du tableau', tableau),
        ];
        const index = buildSuggestionIndex(quotes, [], { ...rates, excludeId: '10' });
        expect(suggestForQuery(index, 'remplacement tableau')).toEqual({ blocks: [], lines: [] });
    });

    it('ne propose qu’un bloc par devis et pas de bloc sur une ligne matériel', () => {
        const quotes = [quote(1, 'Remplacement du tableau', tableau)];
        expect(suggest(quotes, [], 'tableau').blocks).toHaveLength(1);
        expect(suggest(quotes, [], 'tableau', { blocksAllowed: false }).blocks).toEqual([]);
    });

    it('reprend la ligne la plus récente, au taux horaire actuel, sans acompte ni note', () => {
        const old = { ...labor('Pose du ventilateur', 2, 50), internal_note: 'chez Mme X' };
        const { lines } = suggest([
            quote(1, 'A', [labor('Pose du ventilateur', 3, 40)]),
            quote(2, 'B', [old, { ...travel, description: 'Acompte ventilateur' }]),
        ], [], 'ventilateur');
        expect(lines.map(l => l.line)).toEqual([
            { type: 'service', description: 'Pose du ventilateur', quantity: 2, unit: 'h', price: 60, buying_price: 0 },
        ]);
    });
});

describe('correction au temps réel', () => {
    const block = (quotes, tracking, text = 'remplacement tableau') => suggest(quotes, tracking, text).blocks[0];

    it('conseille plus d’heures quand le chantier terminé a débordé', () => {
        const b = block([quote(1, 'Remplacement du tableau', tableau)], [{ quote_id: 1, hours_spent: 9.9 }]);
        expect(b.actualHours).toBe(9.9);
        expect(b.advice).toMatchObject({ hours: 10, laborTotal: 480, newLaborTotal: 600, floorPrice: 400 });
        expect(blockItems(b, { adjusted: true }).filter(i => i.unit === 'h').map(i => i.quantity)).toEqual([2.5, 7.5]);
        expect(blockItems(b).filter(i => i.unit === 'h').map(i => i.quantity)).toEqual([2, 6]);
    });

    it('garde le prix d’un chantier plus rapide que prévu', () => {
        const b = block([quote(1, 'Remplacement du tableau', tableau)], [{ quote_id: 1, hours_spent: 6 }]);
        expect(b).toMatchObject({ actualHours: 6, advice: null });
    });

    it('ne conclut rien d’un chantier en cours', () => {
        const b = block([quote(1, 'Remplacement du tableau', tableau, { work_stage: 'in_progress' })], [{ quote_id: 1, hours_spent: 20 }]);
        expect(b).toMatchObject({ actualHours: null, advice: null });
    });

    it('attribue à la section tableau les heures pointées « Tableau », jamais le total du chantier', () => {
        const quotes = [quote(1, 'Tableau, prises et ventilateur', mixed)];
        expect(block(quotes, [{ quote_id: 1, hours_spent: 30 }]).actualHours).toBe(null);
        const b = block(quotes, [
            { quote_id: 1, hours_spent: 9.5, work_block: 'tableau' }, { quote_id: 1, hours_spent: 12, work_block: 'appareillage' },
        ]);
        expect(b).toMatchObject({ plannedHours: 7, actualHours: 9.5, advice: { hours: 9.5 } });
    });

    it('relève un forfait vendu sous le taux horaire', () => {
        const forfait = { type: 'service', unit: 'forfait', quantity: 1, price: 390, description: 'Forfait de pose de la borne : murale' };
        const args = [[quote(1, 'Pose de borne de recharge', [forfait, material('Borne')])], [{ quote_id: 1, hours_spent: 8 }], 'forfait borne'];
        const { blocks: [b], lines } = suggest(...args);
        expect(lines).toEqual([]);
        const l = suggest(...args, { blocksAllowed: false }).lines.find(e => e.raised);
        expect(l.raised).toMatchObject({ price: 480, hours: 8 });
        expect(b.advice).toMatchObject({ forfaitPrice: 480, newLaborTotal: 480 });
        expect(blockItems(b, { adjusted: true }).find(i => i.unit === 'forfait').price).toBe(480);
    });
});

describe('insertBlock', () => {
    const [block] = suggest([quote(1, 'Tableau, prises et ventilateur', mixed)], [], 'remplacement tableau').blocks;
    const line = { id: 1, type: 'service', description: 'remplacement tableau' };
    const kinds = (items) => items.map(i => i.type);

    it('remplace la ligne tapée et ajoute le titre, avec des identifiants uniques', () => {
        const items = insertBlock([line], 1, block, { startId: 100 });
        expect(kinds(items)).toEqual(['section', 'service', 'material']);
        expect(items.map(i => i.id)).toEqual([100, 101, 102]);
    });

    it('n’ajoute pas de titre sous une section ou au milieu d’une section', () => {
        expect(kinds(insertBlock([section('Mon titre'), line], 1, block))).toEqual(['section', 'service', 'material']);
        const middle = insertBlock([line, { id: 2, type: 'material', description: 'x' }], 1, block);
        expect(kinds(middle)).toEqual(['service', 'material', 'material']);
    });

    it('garde le titre tapé quand le bloc part d’une section', () => {
        const items = insertBlock([{ id: 1, type: 'section', description: 'Remplacement tableau' }], 1, block, { startId: 100 });
        expect(items[0]).toMatchObject({ id: 1, description: 'Remplacement tableau' });
        expect(kinds(items)).toEqual(['section', 'service', 'material']);
    });
});
