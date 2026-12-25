// Mentions de TVA imprimées sur les PDF (taux multiples, autoliquidation, n° de TVA).

import { describe, expect, it } from 'vitest';
import { generateDevisPDF } from './pdfGenerator';
import { computeVat } from './vat';
import { logoBox } from './pdf/logo';

const client = { name: 'Client Test', address: '1 rue des Lilas', postal_code: '33230', city: 'Coutras' };
const artisan = { company_name: 'Placo Test', full_name: 'Jean Test', siret: '73282932000074', vat_number: 'FR44732829320' };

const line = (price, tva_rate, extra = {}) => ({ id: `${price}-${tva_rate}`, description: 'Pose', quantity: 1, price, type: 'service', tva_rate, ...extra });

const doc = (over = {}) => {
    const d = { id: 7, quote_number: 12, date: '2026-12-25', title: 'Cloisons', type: 'quote', status: 'sent', include_tva: true, ...over };
    const { ht, tva, ttc } = computeVat(d, d.items);
    return { ...d, total_ht: ht, total_tva: tva, total_ttc: ttc };
};

// jsPDF écrit le texte non compressé, encodé en WinAnsi ; un texte découpé en
// lignes l'est aussi dans le fichier, d'où la recherche de fragments courts.
const pdfText = async (d) => {
    const blob = await generateDevisPDF(d, client, artisan, false, 'blob');
    return new TextDecoder('latin1').decode(await blob.arrayBuffer());
};

describe('TVA sur le PDF', () => {
    it('plusieurs taux : une ligne par taux et le certificat du client', async () => {
        const text = await pdfText(doc({ items: [line(1000, 10), line(500, 5.5), line(100, 20)] }));
        expect(text).toContain('TVA 10 % sur');
        expect(text).toContain('TVA 5,5 % sur');
        expect(text).toContain('TVA 20 % sur');
        expect(text).toMatch(/taux r.duit/);
        expect(text).toContain('FR44732829320');
    });

    it('un seul taux à 20 % : pas de certificat', async () => {
        const text = await pdfText(doc({ items: [line(1000, 20)] }));
        expect(text).not.toMatch(/taux r.duit/);
        expect(text).not.toContain('% sur');
    });

    it('autoliquidation : mention légale, jamais la franchise', async () => {
        const text = await pdfText(doc({ reverse_charge: true, items: [line(1000, 20)] }));
        expect(text).toContain('283-2 nonies');
        expect(text).not.toContain('293 B');
    });
});

describe('taille du logo', () => {
    it('garde le carré d’origine en « compact »', () => {
        expect(logoBox('compact', 3)).toEqual({ width: 16, height: 16 });
        expect(logoBox(undefined, 3)).toEqual({ width: 16, height: 16 });
    });

    it('suit les proportions sans déborder', () => {
        expect(logoBox('large', 1)).toEqual({ width: 30, height: 30 });
        const wide = logoBox('large', 5);
        expect(wide.width).toBe(65);
        expect(wide.height).toBeCloseTo(13);
    });
});
