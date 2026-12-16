import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cwd } from 'node:process';
import { describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import {
    ouvragePrice, ouvrageDescription, buildOuvrageRows, ouvragePriceUpdates, parseHourlyRate,
} from './ouvrages';
import { OUVRAGES_ELECTRICITE } from '../constants/ouvragesElectricite';

const rates = { hourlyRate: 60, marginCoef: 1.5 };

describe('ouvragePrice', () => {
    it('temps × taux + achat × coefficient', () => {
        expect(ouvragePrice(2.5, 120, rates)).toBe(330); // 150 + 180
        expect(ouvragePrice(0.6, 14, { hourlyRate: 55, marginCoef: 1.3 })).toBe(51.2);
    });
    it('sans coefficient, matériel au prix d\'achat', () => {
        expect(ouvragePrice(1, 10, { hourlyRate: 50 })).toBe(60);
    });
    it('null sans temps de pose ou sans taux horaire', () => {
        expect(ouvragePrice(null, 10, rates)).toBeNull();
        expect(ouvragePrice('', 10, rates)).toBeNull();
        expect(ouvragePrice(1, 10, { marginCoef: 1.5 })).toBeNull();
    });
    it('temps nul : seul le matériel compte', () => {
        expect(ouvragePrice(0, 25, rates)).toBe(37.5);
    });
});

describe('parseHourlyRate', () => {
    it('accepte la virgule, refuse le vide et le négatif', () => {
        expect(parseHourlyRate('55,5')).toBe(55.5);
        expect(parseHourlyRate('')).toBeNull();
        expect(parseHourlyRate('-3')).toBeNull();
    });
});

describe('buildOuvrageRows', () => {
    const prise = { code: 'P01', category: 'Prises', label: 'Prise encastrée', details: 'Boîte, prise', unit: 'u', laborHours: 0.6, renovationCoef: 1.5, buyingPrice: 14 };
    const dispo = { code: 'T08', category: 'Tableau', label: 'Ajout disjoncteur', details: '', unit: 'u', laborHours: 0.3, renovationCoef: 1, buyingPrice: 10 };

    it('ajoute la variante rénovation seulement si le coefficient diffère de 1', () => {
        const rows = buildOuvrageRows([prise, dispo], { userId: 'u1', ...rates });
        expect(rows.map(r => r.description)).toEqual([
            'Prise encastrée — boîte, prise',
            'Prise encastrée — boîte, prise (rénovation)',
            'Ajout disjoncteur',
        ]);
        expect(rows[1].labor_hours).toBe(0.9);
        expect(rows[1].price).toBe(75); // 0,9 × 60 + 14 × 1,5
        expect(rows[0]).toMatchObject({ user_id: 'u1', type: 'service', category: 'Prises', buying_price: 14, price: 57 });
    });

    it("n'écrase pas un ouvrage déjà présent (casse et espaces ignorés)", () => {
        const rows = buildOuvrageRows([prise], { userId: 'u1', ...rates, existingDescriptions: ['  PRISE ENCASTRÉE — boîte, prise '] });
        expect(rows.map(r => r.description)).toEqual(['Prise encastrée — boîte, prise (rénovation)']);
    });

    it('catalogue électricité : codes et descriptions uniques, temps positifs', () => {
        const codes = OUVRAGES_ELECTRICITE.map(o => o.code);
        expect(new Set(codes).size).toBe(codes.length);
        const rows = buildOuvrageRows(OUVRAGES_ELECTRICITE, { userId: 'u1', ...rates });
        expect(new Set(rows.map(r => r.description.toLowerCase())).size).toBe(rows.length);
        for (const o of OUVRAGES_ELECTRICITE) {
            expect(o.laborHours).toBeGreaterThanOrEqual(0);
            expect(o.renovationCoef).toBeGreaterThanOrEqual(1);
        }
        expect(ouvrageDescription(OUVRAGES_ELECTRICITE[0])).toMatch(/^Tableau 1 rangée/);
    });
});

describe('ouvragePriceUpdates', () => {
    it('ne touche que les articles avec un temps de pose et un prix différent', () => {
        const items = [
            { id: 1, labor_hours: 1, buying_price: 10, price: 50 },   // → 75
            { id: 2, labor_hours: 1, buying_price: 10, price: 75 },   // déjà juste
            { id: 3, labor_hours: null, buying_price: 10, price: 99 }, // fourniture
        ];
        expect(ouvragePriceUpdates(items, rates)).toEqual([{ id: 1, labor_hours: 1, buying_price: 10, price: 75 }]);
    });
});

describe('migration labor_hours', () => {
    it('ajoute la colonne et se rejoue sans erreur', async () => {
        const db = new PGlite();
        await db.exec('CREATE TABLE public.price_library (id serial PRIMARY KEY, description text NOT NULL);');
        const sql = readFileSync(path.join(cwd(), 'supabase/migrations/20261216120000_add_labor_hours_to_price_library.sql'), 'utf8');
        await db.exec(sql);
        await db.exec(sql);
        const { rows } = await db.query("SELECT data_type FROM information_schema.columns WHERE table_name = 'price_library' AND column_name = 'labor_hours'");
        expect(rows).toEqual([{ data_type: 'numeric' }]);
        await db.close();
    });
});
