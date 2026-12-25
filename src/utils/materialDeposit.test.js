import { describe, it, expect } from 'vitest';
import { materialDepositAmounts, quoteLineAmount, depositMaterialItems, depositAmendmentShare, amendmentsTotalTTC, materialDepositInvoices, materialDepositComplement, materialDepositStatus } from './materialDeposit';

// Cas réel (devis n° 226) : main d'œuvre 580 € + fournitures fermes 1118,35 €
// + une option non retenue à 190 €, sans TVA (art. 293 B du CGI).
// Le total ferme exclut l'option (1698,35 €) ; l'acompte doit l'exclure aussi,
// sinon le solde affiché (total − acompte) ne retombe pas sur la main d'œuvre.
const devis226 = {
    include_tva: false,
    total_ht: 1698.35,
    total_tva: 0,
    total_ttc: 1698.35,
    has_material_deposit: true,
    items: [
        { type: 'service', description: "Main d'œuvre", quantity: 1, price: 580 },
        { type: 'material', description: 'Fournitures', quantity: 1, price: 1118.35 },
        { type: 'material', description: 'Reprise de la prise de terre', quantity: 1, price: 190, is_optional: true },
    ],
};

describe('materialDepositAmounts', () => {
    it("exclut les fournitures optionnelles : le solde retombe sur la main d'œuvre (devis 226)", () => {
        const amounts = materialDepositAmounts(devis226);
        expect(amounts.materialTTC).toBeCloseTo(1118.35, 2);
        expect(amounts.balanceTTC).toBeCloseTo(580, 2);
    });

    it('applique la TVA effective déduite des totaux quand le devis est TTC', () => {
        const amounts = materialDepositAmounts({
            include_tva: true,
            total_ht: 1000,
            total_tva: 200,
            total_ttc: 1200,
            items: [
                { type: 'service', quantity: 10, price: 40 },
                { type: 'material', quantity: 2, price: 300 },
            ],
        });
        expect(amounts.materialTTC).toBeCloseTo(720, 2); // 600 HT × 1,20
        expect(amounts.balanceTTC).toBeCloseTo(480, 2); // main d'œuvre TTC
    });

    it('retourne null quand toutes les fournitures sont optionnelles (rien à provisionner)', () => {
        expect(materialDepositAmounts({
            include_tva: false,
            total_ht: 500,
            total_tva: 0,
            total_ttc: 500,
            items: [
                { type: 'service', quantity: 1, price: 500 },
                { type: 'material', quantity: 1, price: 190, is_optional: true },
            ],
        })).toBeNull();
    });

    it('retourne null sans aucune fourniture', () => {
        expect(materialDepositAmounts({ items: [{ type: 'service', quantity: 1, price: 100 }] })).toBeNull();
        expect(materialDepositAmounts({})).toBeNull();
    });

    it('ne laisse jamais le solde négatif', () => {
        const amounts = materialDepositAmounts({
            include_tva: false,
            total_ht: 100,
            total_tva: 0,
            total_ttc: 100,
            items: [{ type: 'material', quantity: 1, price: 150 }],
        });
        expect(amounts.balanceTTC).toBe(0);
    });
});

describe('quoteLineAmount', () => {
    it('utilise line_total pour les postes fusionnés (mode poste global)', () => {
        expect(quoteLineAmount({ line_total: '250.50' })).toBeCloseTo(250.5, 2);
    });
    it('calcule quantité × prix sinon', () => {
        expect(quoteLineAmount({ quantity: 3, price: 10 })).toBe(30);
    });
});

describe('depositMaterialItems', () => {
    const material = (description, price, extra = {}) => ({
        type: 'material', description, quantity: 1, price, ...extra,
    });
    const labour = (description, price) => ({ type: 'service', description, quantity: 1, price });

    it("retient les fournitures fermes du devis et écarte main d'œuvre et options", () => {
        const items = depositMaterialItems(
            [material('Coffret', 136), labour('Pose', 200), material('Piquet', 125, { is_optional: true })],
            [],
        );
        expect(items.map(i => i.description)).toEqual(['Coffret']);
    });

    // Un avenant signé engage le client : ses fournitures sont à acheter comme
    // les autres, et la facture de clôture les reprend déjà.
    it('ajoute les fournitures des avenants signés, étiquetées', () => {
        const items = depositMaterialItems(
            [material('Coffret', 136)],
            [{ type: 'amendment', status: 'accepted', quote_number: 236, items: [material('Terre hangar', 80)] }],
        );
        expect(items.map(i => [i.description, i.amendmentLabel])).toEqual([
            ['Coffret', undefined],
            ['Terre hangar', 'Avenant n°236'],
        ]);
    });

    it("ignore un avenant non signé : rien n'y est dû", () => {
        const items = depositMaterialItems(
            [material('Coffret', 136)],
            [{ type: 'amendment', status: 'draft', quote_number: 236, items: [material('Terre hangar', 80)] }],
        );
        expect(items).toHaveLength(1);
    });

    it("ignore les factures liées, qui ne sont pas des fournitures à provisionner", () => {
        const items = depositMaterialItems(
            [material('Coffret', 136)],
            [{ type: 'invoice', status: 'billed', items: [material('Acompte', 500)] }],
        );
        expect(items).toHaveLength(1);
    });

    it('écarte aussi les options non retenues portées par un avenant', () => {
        const items = depositMaterialItems(
            [],
            [{ type: 'amendment', status: 'paid', quote_number: 12, items: [material('Option', 90, { is_optional: true })] }],
        );
        expect(items).toEqual([]);
    });

    it('retombe sur le titre quand l’avenant n’a pas encore de numéro', () => {
        const items = depositMaterialItems(
            [],
            [{ type: 'amendment', status: 'accepted', title: 'Avenant tranchée', items: [material('Câble', 40)] }],
        );
        expect(items[0].amendmentLabel).toBe('Avenant tranchée');
    });

    it('accepte un devis sans document lié', () => {
        expect(depositMaterialItems([material('Coffret', 136)], null)).toHaveLength(1);
        expect(depositMaterialItems(null, null)).toEqual([]);
    });
});

describe('depositAmendmentShare', () => {
    const fromAmendment = (price, label) => ({
        type: 'material', quantity: 1, price, amendmentLabel: label,
    });

    // Le cas du devis 223 : 80 € + 50 € de fournitures portées par l'avenant.
    it("somme la part venant des avenants et liste-les sans doublon", () => {
        const share = depositAmendmentShare([
            { type: 'material', quantity: 1, price: 1356.91 },
            fromAmendment(80, 'Avenant n°236'),
            fromAmendment(50, 'Avenant n°236'),
        ]);
        expect(share.totalHT).toBe(130);
        expect(share.labels).toEqual(['Avenant n°236']);
    });

    it('renvoie une part nulle sans avenant', () => {
        expect(depositAmendmentShare([{ type: 'material', quantity: 1, price: 100 }]))
            .toEqual({ totalHT: 0, labels: [] });
    });
});

describe('amendmentsTotalTTC', () => {
    const amendment = (total_ttc, status = 'accepted') => ({ type: 'amendment', status, total_ttc });

    // Le cas du devis 223 : 2 181,91 € de devis + un avenant signé de 230 €,
    // soit une assiette de 2 411,91 € pour l'acompte en pourcentage.
    it('somme les totaux TTC des avenants signés', () => {
        expect(amendmentsTotalTTC([amendment(230)])).toBe(230);
        expect(amendmentsTotalTTC([amendment(230), amendment(120, 'paid')])).toBe(350);
    });

    it("ignore un avenant non signé : il n'engage pas encore le client", () => {
        expect(amendmentsTotalTTC([amendment(230, 'draft'), amendment(90, 'sent')])).toBe(0);
    });

    it('ignore les factures liées, déjà déduites par ailleurs', () => {
        expect(amendmentsTotalTTC([{ type: 'invoice', status: 'billed', total_ttc: 1356.91 }])).toBe(0);
    });

    // Un avenant de moins-value réduit le chantier : l'assiette doit suivre.
    it("prend en compte un avenant négatif", () => {
        expect(amendmentsTotalTTC([amendment(230), amendment(-80)])).toBe(150);
    });

    it('accepte une liste vide ou absente', () => {
        expect(amendmentsTotalTTC([])).toBe(0);
        expect(amendmentsTotalTTC(null)).toBe(0);
    });

    it('traite un total manquant ou illisible comme nul', () => {
        expect(amendmentsTotalTTC([amendment(null), amendment(undefined), amendment(230)])).toBe(230);
    });
});

// ── Acompte matériel complémentaire (devis 184 : avenant signé après l'acompte) ──

const linked184 = [
    { id: 230, type: 'invoice', status: 'paid', invoice_number: 'FAC-2026-0096', total_ht: 1984.59,
      title: "Facture Acompte Matériel - Travaux d'installation électrique",
      items: [{ type: 'material', description: 'Acompte Matériel (100%) sur devis n°227', quantity: 1, price: 1984.59 }] },
    { id: 268, type: 'amendment', status: 'accepted', total_ht: 338.51, title: 'Avenant au devis', items: [] },
    { id: 300, type: 'invoice', status: 'billed', invoice_number: 'FAC-2026-0120', total_ht: 500, title: 'Facture de clôture', items: [] },
    { id: 301, type: 'invoice', status: 'cancelled', invoice_number: 'FAC-2026-0099', total_ht: 1984.59, title: 'Facture Acompte Matériel - annulée', items: [] },
];

describe('materialDepositInvoices', () => {
    it("reconnaît les acomptes matériel au titre ou à la ligne, hors annulés, clôtures et avenants", () => {
        expect(materialDepositInvoices(linked184).map(d => d.id)).toEqual([230]);
        // Titre libre mais ligne générée par l'app
        const byLine = [{ id: 9, type: 'invoice', status: 'paid', title: 'Facture', items: [{ description: 'Acompte matériel (100%) sur devis n°1' }] }];
        expect(materialDepositInvoices(byLine)).toHaveLength(1);
        expect(materialDepositInvoices(null)).toEqual([]);
    });
});

describe('materialDepositComplement', () => {
    it('ne facture que les fournitures non encore couvertes (devis 184 + avenant 220)', () => {
        const total = 1984.59 + 213.51;
        const r = materialDepositComplement(total, linked184);
        expect(r.alreadyIssuedHT).toBeCloseTo(1984.59, 2);
        expect(r.remainingHT).toBeCloseTo(213.51, 2);
        expect(r.previous).toEqual([{ id: 230, invoice_number: 'FAC-2026-0096', netHT: 1984.59 }]);
    });

    it('rend 0 à facturer quand le matériel est déjà entièrement couvert', () => {
        const r = materialDepositComplement(1984.59, linked184);
        expect(r.remainingHT).toBe(0);
        // Un avenant de moins-value ne crée pas de « complément négatif »
        expect(materialDepositComplement(1500, linked184).remainingHT).toBe(0);
    });

    it("sans acompte antérieur, facture tout le matériel", () => {
        const r = materialDepositComplement(1984.59, [linked184[1]]);
        expect(r.alreadyIssuedHT).toBe(0);
        expect(r.remainingHT).toBeCloseTo(1984.59, 2);
        expect(r.previous).toEqual([]);
    });

    it('retranche les avoirs qui annulent un acompte, en tout ou partie', () => {
        const full = [{ id: 77, parent_id: 230, total_ht: -1984.59 }];
        expect(materialDepositComplement(1984.59, linked184, full).remainingHT).toBeCloseTo(1984.59, 2);
        const partial = [{ id: 78, parent_id: 230, total_ht: -500 }];
        const r = materialDepositComplement(1984.59, linked184, partial);
        expect(r.alreadyIssuedHT).toBeCloseTo(1484.59, 2);
        expect(r.remainingHT).toBeCloseTo(500, 2);
    });
});

describe('materialDepositStatus', () => {
    // Devis 184 après signature de l'avenant 220 : +213,51 € de fournitures
    // nouvelles, −106,55 € de fournitures du devis non posées.
    const root184 = {
        include_tva: false,
        items: [
            { type: 'service', description: "Main d'œuvre", quantity: 1, price: 1975 },
            { type: 'material', description: 'Fournitures', quantity: 1, price: 1984.59 },
        ],
    };
    const amendment220 = {
        id: 268, type: 'amendment', status: 'accepted', quote_number: 220, total_ttc: 6.96,
        items: [
            { type: 'service', quantity: 1, price: 125 },
            { type: 'material', quantity: 1, price: 213.51 },
            { type: 'service', quantity: 4.5, price: -50 },
            { type: 'material', quantity: 1, price: -106.55 },
        ],
    };
    const deposit = { id: 230, type: 'invoice', status: 'paid', invoice_number: 'FAC-2026-0096', total_ht: 1984.59,
        title: 'Facture Acompte Matériel - Travaux', items: [] };

    it('après un acompte initial et un avenant signé, ne reste que le matériel net de l\'avenant', () => {
        const s = materialDepositStatus(root184, [deposit, amendment220]);
        expect(s.materialTotalHT).toBeCloseTo(2091.55, 2);
        expect(s.alreadyIssuedHT).toBeCloseTo(1984.59, 2);
        expect(s.remainingHT).toBeCloseTo(106.96, 2);
        expect(s.isComplement).toBe(true);
        expect(s.amendmentShare.totalHT).toBeCloseTo(106.96, 2);
        expect(s.amendmentShare.labels).toEqual(['Avenant n°220']);
        expect(s.previous.map(p => p.invoice_number)).toEqual(['FAC-2026-0096']);
    });

    it("avant tout acompte, facture 100 % des fournitures du devis", () => {
        const s = materialDepositStatus(root184, []);
        expect(s.isComplement).toBe(false);
        expect(s.remainingHT).toBeCloseTo(1984.59, 2);
        expect(s.amendmentShare.totalHT).toBe(0);
    });

    it("ignore un avenant non signé et signale « rien à facturer » quand tout est couvert", () => {
        const s = materialDepositStatus(root184, [deposit, { ...amendment220, status: 'sent' }]);
        expect(s.remainingHT).toBe(0);
        expect(s.isComplement).toBe(true);
    });
});

describe('acompte matériel et taux de TVA', () => {
    const quote = {
        id: 1, include_tva: true, total_ht: 1500, total_tva: 0, total_ttc: 0,
        items: [
            { type: 'service', quantity: 1, price: 900, tva_rate: 20 },
            { type: 'material', quantity: 1, price: 400, tva_rate: 10 },
            { type: 'material', quantity: 1, price: 200, tva_rate: 5.5 },
        ],
    };

    it('applique le taux des fournitures, pas celui de la main d\'œuvre', () => {
        expect(materialDepositAmounts(quote).materialTTC).toBeCloseTo(440 + 211, 2);
    });

    it('ventile le reste à facturer par taux', () => {
        const status = materialDepositStatus(quote, []);
        expect(status.remainingBases).toEqual([{ rate: 10, base: 400 }, { rate: 5.5, base: 200 }]);
        expect(status.remainingTTC).toBeCloseTo(651, 2);
    });

    it('autoliquidation : aucun supplément de TVA', () => {
        expect(materialDepositAmounts({ ...quote, reverse_charge: true, total_ttc: 1500 }).materialTTC).toBe(600);
    });
});
