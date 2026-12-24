import { describe, it, expect } from 'vitest';
import { forfaitHistory, forfaitLabel } from './forfaitHistory';
import { chantierHours } from './timeTracking';

const pose = (price, detail = 'pose murale') => ({ type: 'service', unit: 'forfait', quantity: 1, price, description: `Forfait de pose de la borne : ${detail}` });
const travel = { type: 'service', unit: 'forfait', quantity: 1, price: 30, description: 'Frais de déplacement.' };
const quote = (id, items, extra = {}) => ({ id, type: 'quote', status: 'accepted', client_name: `Client ${id}`, items, ...extra });
const run = (quotes, spent, rates = { hourlyRate: 60, costRate: 40 }) =>
    forfaitHistory(quotes.filter(q => !q.parent_quote_id), quotes, chantierHours(quotes, spent), rates);

describe('forfaitHistory', () => {
    it('regroupe le même forfait malgré un détail différent, déplacement ignoré', () => {
        const [g, ...rest] = run([quote(1, [pose(390), travel]), quote(2, [pose(450, 'autre détail')])], { 1: 4, 2: 6 });
        expect(rest).toEqual([]);
        expect(g).toMatchObject({ label: 'Forfait de pose de la borne', count: 2, avgHours: 5, lastPrice: 450, floorPrice: 200, ratePrice: 300, verdict: 'ok' });
    });

    it('signale un forfait à perte, puis un forfait sous le taux horaire', () => {
        expect(run([quote(1, [pose(390)])], { 1: 10 })[0].verdict).toBe('loss');
        expect(run([quote(1, [pose(390)])], { 1: 8 })[0].verdict).toBe('low');
        expect(run([quote(1, [pose(390)])], { 1: 8 }, {})[0].verdict).toBeNull();
    });

    it('le repère d\'heures saisi ne modifie pas le temps réel', () => {
        expect(run([quote(1, [pose(390)], { planned_hours: 6 })], { 1: 4 })[0].avgHours).toBe(4);
    });

    it('déduit un petit travail au temps, écarte les chantiers où le partage est impossible', () => {
        const hour = (quantity) => ({ type: 'service', unit: 'h', quantity, price: 60, description: 'Reprise' });
        const amendment = quote(2, [hour(0.5)], { type: 'amendment', parent_quote_id: 1 });
        expect(run([quote(1, [pose(490)]), amendment], { 1: 5.5 })[0].avgHours).toBe(5);
        expect(run([quote(1, [pose(490), hour(3)])], { 1: 6 })).toEqual([]);
        expect(run([quote(1, [pose(490), { ...pose(200), description: 'Pose tableau' }])], { 1: 6 })).toEqual([]);
        expect(run([quote(1, [pose(490)])], {})).toEqual([]);
    });

    it('déduit les fournitures comprises dans le forfait', () => {
        expect(run([quote(1, [{ ...pose(390), buying_price: 90 }])], { 1: 4 })[0].lastPrice).toBe(300);
    });

    it('raccourcit l\'intitulé', () => {
        expect(forfaitLabel('Forfait pose - tableau neuf')).toBe('Forfait pose');
        expect(forfaitLabel(null)).toBe('');
    });
});
