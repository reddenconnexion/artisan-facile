import { describe, expect, it } from 'vitest';
import { generateFacturXXML } from './facturxGenerator';

// Les trois cas ci-dessous ont été validés sans erreur par le validateur
// public SUPER PDP (XSD CII D22B, EN16931, BR-FR Flux 2) le 21/12/2026.
const profile = {
    siret: '00000000200019',
    company_name: 'Burger Queen',
    address: '1 rue X',
    city: 'Paris',
    postal_code: '75001',
    iban: 'FR76 3000 6000 0112 3456 7890 189',
};

const tag = (xml, name) => [...xml.matchAll(new RegExp(`<ram:${name}[^>]*>([^<]*)</ram:${name}>`, 'g'))].map((m) => m[1]);

describe('generateFacturXXML', () => {
    it('facture particulier en franchise : B2C, motif d’exonération, notes légales', () => {
        const xml = generateFacturXXML({
            id: 'q1', invoice_number: 'F-1', date: '2026-12-20', valid_until: '2027-01-20', include_tva: false,
            items: [{ description: 'Tableau', quantity: 1, price: 300 }, { description: 'Prise & co', quantity: 3, price: 25 }],
        }, { name: 'Mme Martin', email: 'm@ex.fr' }, profile);

        expect(xml).toContain('<ram:ID>S1</ram:ID>');
        expect(xml).toContain('<ram:ID>urn:cen.eu:en16931:2017</ram:ID>');
        expect(tag(xml, 'SubjectCode')).toEqual(expect.arrayContaining(['BAR', 'AAI', 'PMD', 'PMT', 'AAB']));
        expect(xml).toContain('<ram:URIID schemeID="EM">m@ex.fr</ram:URIID>');
        expect(xml).toContain('<ram:ExemptionReasonCode>VATEX-FR-FRANCHISE</ram:ExemptionReasonCode>');
        expect(xml).toContain('<ram:ID schemeID="FC">000000002</ram:ID>');
        expect(xml).toContain('Prise &amp; co');
        expect(tag(xml, 'GrandTotalAmount')).toEqual(['375.00']);
    });

    it('ligne de déduction : prix positif, quantité négative (BR-27)', () => {
        const xml = generateFacturXXML({
            id: 'q2', invoice_number: 'F-2', date: '2026-12-20', include_tva: true,
            items: [{ description: 'MO', quantity: 1, price: 200, tva_rate: 10 }, { description: 'Acompte', quantity: 1, price: -50, tva_rate: 20 }],
        }, { name: 'SARL Bati', siren: '000000001', tva_intracom: 'FR00000000001' }, profile);

        expect(tag(xml, 'ChargeAmount').every((v) => !v.startsWith('-'))).toBe(true);
        expect(xml).toContain('<ram:BilledQuantity unitCode="C62">-1</ram:BilledQuantity>');
        expect(xml).toContain('<ram:PayeePartyCreditorFinancialAccount>');
        expect(xml).toContain('<ram:URIID schemeID="0225">000000001</ram:URIID>');
        expect(tag(xml, 'SubjectCode')).not.toContain('BAR');
        expect(tag(xml, 'GrandTotalAmount')).toEqual(['160.00']);
        // Sans échéance : payable à réception, donc à la date d'émission.
        expect(xml).toMatch(/DueDateDateTime>[\s\S]*?20261220/);
    });

    it('avoir : type 381, référence à la facture d’origine, sans échéance', () => {
        const xml = generateFacturXXML({
            id: 'q3', type: 'credit_note', invoice_number: 'AV-1', date: '2026-12-20', include_tva: false,
            items: [{ description: 'Prise', quantity: 2, price: -25 }],
            amendment_details: { credit_note: { parent_invoice_number: 'F-1', parent_invoice_date: '2026-12-15' } },
        }, { name: 'Mme Martin' }, profile);

        expect(tag(xml, 'TypeCode')).toContain('381');
        expect(xml).toContain('<ram:IssuerAssignedID>F-1</ram:IssuerAssignedID>');
        expect(xml).not.toContain('DueDateDateTime');
        expect(tag(xml, 'GrandTotalAmount')).toEqual(['50.00']);
    });
});

describe('autoliquidation et n° de TVA du vendeur', () => {
    const invoice = {
        id: 'q9', invoice_number: 'F-9', date: '2026-12-25', include_tva: true, reverse_charge: true,
        items: [{ description: 'Cloisons', quantity: 1, price: 1000, tva_rate: 20 }],
    };
    const client = { name: 'SARL Bati', siren: '000000001', tva_intracom: 'FR00000000001' };
    const seller = { ...profile, vat_number: 'FR 18 000000002' };

    it('catégorie AE à 0 %, motif légal, sans mention de franchise', () => {
        const xml = generateFacturXXML(invoice, client, seller);
        expect(tag(xml, 'CategoryCode').every((c) => c === 'AE')).toBe(true);
        expect(xml).toContain('<ram:ExemptionReasonCode>VATEX-EU-AE</ram:ExemptionReasonCode>');
        expect(xml).toContain('Autoliquidation');
        expect(xml).not.toContain('293 B');
        expect(tag(xml, 'GrandTotalAmount')).toEqual(['1000.00']);
        expect(xml).toContain('<ram:ID schemeID="VA">FR18000000002</ram:ID>');
        expect(xml).not.toContain('schemeID="FC"');
    });
});
