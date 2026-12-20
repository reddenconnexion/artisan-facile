import { describe, it, expect } from 'vitest';
import { COMPARISON_ROWS, COMPETITORS } from './competitors';
import { JOB_LIBRARIES } from '../constants/jobLibraries';

describe('comparatif de la page d\'accueil', () => {
    it('renseigne chaque case, pour nous et pour chaque logiciel comparé', () => {
        for (const row of COMPARISON_ROWS) {
            const cells = [row.us({ proPrice: '14,99 €/mois' }), ...COMPETITORS.map((c) => row[c.key])];
            for (const cell of cells) {
                expect(['yes', 'no', 'neutral']).toContain(cell?.tone);
                expect(cell.text.trim().length).toBeGreaterThan(0);
            }
        }
    });

    it('annonce le nombre de métiers réellement fournis avec une base de prix', () => {
        const library = COMPARISON_ROWS.find((r) => r.key === 'library').us({});
        expect(library.text).toContain(`${Object.keys(JOB_LIBRARIES).length} métiers`);
    });
});
