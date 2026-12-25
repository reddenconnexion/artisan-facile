import { describe, it, expect } from 'vitest';
import {
    buildEnInvoice,
    transmissionRule,
    getSuperPdpEligibility,
    statusFromEvent,
    mergeStatus,
    totalMismatch,
    paymentEventBody,
    computeLines,
    signState,
    verifyState,
    buildAuthorizeUrl,
    errorMessage,
} from '../../supabase/functions/_shared/superpdp.ts';

const profile = {
    siret: '92508288500017',
    company_name: 'Red Den Connexion',
    address: '1 rue des Lilas',
    city: 'Saint-Médard-de-Guizières',
    postal_code: '33230',
    iban: '',
};

const individual = { name: 'Mme Martin', type: 'individual', email: 'martin@example.fr', city: 'Coutras', postal_code: '33230' };
const pro = { name: 'SARL Bâti', type: 'professional', siren: '123 456 789', tva_intracom: 'FR12123456789' };

const franchiseInvoice = {
    id: 'q1',
    type: 'invoice',
    invoice_number: 'FAC-2026-0042',
    date: '2026-12-15',
    include_tva: false,
    total_ht: 350,
    total_ttc: 350,
    items: [
        { type: 'section', description: 'Salon' },
        { description: 'Remplacement tableau', quantity: 1, price: 300 },
        { description: 'Prise', quantity: 2, price: 25 },
        { description: 'Option non retenue', quantity: 1, price: 999, is_optional: true },
    ],
};

describe('transmissionRule', () => {
    it("envoie un particulier en e-reporting B2C et un pro avec SIREN en B2B", () => {
        expect(transmissionRule(individual)).toBe('B2C');
        expect(transmissionRule(pro)).toBe('B2B');
        expect(transmissionRule({ type: 'professional' })).toBe('B2C');
        expect(transmissionRule(null)).toBe('B2C');
    });
});

describe('getSuperPdpEligibility', () => {
    it('accepte les factures aux particuliers à partir du 1er septembre 2027', () => {
        expect(getSuperPdpEligibility({ ...franchiseInvoice, date: '2027-09-01' }, individual).eligible).toBe(true);
    });
    it('ne déclare pas les ventes aux particuliers datées d’avant le 1er septembre 2027', () => {
        expect(getSuperPdpEligibility({ ...franchiseInvoice, date: '2027-08-31' }, individual).reason).toBe('b2c_not_yet');
        expect(getSuperPdpEligibility({ ...franchiseInvoice, date: '2026-12-21' }, { type: 'professional', siren: '732829320' }).eligible).toBe(true);
    });
    it("bloque un pro sans SIREN et un document non émis", () => {
        expect(getSuperPdpEligibility(franchiseInvoice, { type: 'professional' }).reason).toBe('no_siren');
        expect(getSuperPdpEligibility({ ...franchiseInvoice, invoice_number: null }, individual).reason).toBe('not_issued');
        expect(getSuperPdpEligibility({ ...franchiseInvoice, type: 'quote' }, individual).reason).toBe('not_document');
    });
});

describe('buildEnInvoice', () => {
    it('produit une facture B2C en franchise conforme aux règles testées en bac à sable', () => {
        const { invoice, rule, totalWithVat } = buildEnInvoice(franchiseInvoice, individual, profile);
        expect(rule).toBe('B2C');
        expect(totalWithVat).toBe(350);
        expect(invoice.type_code).toBe(380);
        expect(invoice.notes).toContainEqual({ subject_code: 'BAR', note: 'B2C' });
        // BR-E-02 : sans n° de TVA, le SIREN en BT-32
        expect(invoice.seller.tax_registration_identifier).toBe('925082885');
        expect(invoice.seller.vat_identifier).toBeUndefined();
        // BR-FR-12 : adresse électronique acheteur par e-mail
        expect(invoice.buyer.electronic_address).toEqual({ value: 'martin@example.fr', scheme: 'EM' });
        // BR-61 : pas d'IBAN, donc pas de virement (code 30/58)
        expect(invoice.payment_instructions).toEqual({ payment_means_type_code: '20' });
        expect(invoice.lines).toHaveLength(2);
        expect(invoice.vat_break_down).toEqual([{
            vat_category_taxable_amount: '350.00',
            vat_category_tax_amount: '0.00',
            vat_category_code: 'E',
            vat_identifier: 'VAT',
            vat_category_rate: '0',
            vat_exemption_reason: 'TVA non applicable, art. 293 B du CGI',
            vat_exemption_reason_code: 'VATEX-FR-FRANCHISE',
        }]);
        expect(invoice.totals.total_with_vat).toBe('350.00');
        // BR-FR-05 : mentions de paiement obligatoires
        expect(invoice.notes.map((n) => n.subject_code)).toEqual(expect.arrayContaining(['PMD', 'PMT', 'AAB']));
    });

    it('ventile la TVA par taux et identifie un acheteur pro par son SIREN', () => {
        const quote = {
            ...franchiseInvoice,
            include_tva: true,
            total_ttc: 380,
            items: [
                { description: 'Main-d’œuvre', quantity: 1, price: 200, tva_rate: 10 },
                { description: 'Matériel', quantity: 1, price: 100, tva_rate: 20 },
                { description: 'Déduction acompte', quantity: 1, price: -0, tva_rate: 20 },
            ],
        };
        const { invoice, rule, totalWithVat } = buildEnInvoice(quote, pro, { ...profile, iban: 'FR76 3000 6000 0112 3456 7890 189' }, { sellerVatNumber: 'FR00 925082885' });
        expect(rule).toBe('B2B');
        expect(totalWithVat).toBe(340);
        expect(invoice.notes.find((n) => n.subject_code === 'BAR')).toBeUndefined();
        expect(invoice.buyer.electronic_address).toEqual({ value: '123456789', scheme: '0225' });
        expect(invoice.buyer.vat_identifier).toBe('FR12123456789');
        expect(invoice.seller.vat_identifier).toBe('FR00925082885');
        expect(invoice.payment_instructions.payment_means_type_code).toBe('58');
        expect(invoice.vat_break_down.map((v) => [v.vat_category_code, v.vat_category_rate, v.vat_category_tax_amount]))
            .toEqual([['S', '10', '20.00'], ['S', '20', '20.00']]);
        expect(totalMismatch(quote, totalWithVat)).toBe(40);
    });

    it('redresse un avoir en montants positifs et cite la facture rectifiée', () => {
        const credit = { ...franchiseInvoice, type: 'credit_note', invoice_number: 'AV-2026-0003', total_ttc: -50, items: [{ description: 'Prise', quantity: 2, price: -25 }] };
        const { invoice, totalWithVat } = buildEnInvoice(credit, individual, profile, { parent: { invoice_number: 'FAC-2026-0042', date: '2026-12-15' } });
        expect(invoice.type_code).toBe(381);
        expect(totalWithVat).toBe(50);
        expect(invoice.lines[0].price_details.item_net_price).toBe('25.00');
        expect(invoice.preceding_invoice_references).toEqual([{ reference: 'FAC-2026-0042', issue_date: '2026-12-15' }]);
        expect(invoice.payment_due_date).toBeUndefined();
        expect(totalMismatch(credit, totalWithVat)).toBeNull();
    });

    it("marque une facture d'acompte en type 386", () => {
        const { invoice } = buildEnInvoice({ ...franchiseInvoice, title: 'Facture d’acompte - Rénovation' }, individual, profile);
        expect(invoice.type_code).toBe(386);
    });

    it("donne une adresse électronique neutre à un particulier sans e-mail", () => {
        const { invoice } = buildEnInvoice({ ...franchiseInvoice, client_id: 7 }, { ...individual, email: '' }, profile);
        expect(invoice.buyer.electronic_address).toEqual({ value: 'client-7@particulier.invalid', scheme: 'EM' });
    });
});

describe('statuts', () => {
    it('traduit les événements SUPER PDP en statuts de l’appli', () => {
        expect(statusFromEvent('api:validated')).toBe('sent');
        expect(statusFromEvent('fr:205')).toBe('acknowledged');
        expect(statusFromEvent('fr:210')).toBe('rejected');
        expect(statusFromEvent('api:invalid')).toBe('rejected');
        expect(statusFromEvent('fr:207')).toBeNull();
    });
    it('ne rétrograde jamais un statut', () => {
        expect(mergeStatus('acknowledged', 'sent')).toBe('acknowledged');
        expect(mergeStatus('sent', 'rejected')).toBe('rejected');
        expect(mergeStatus(null, 'sent')).toBe('sent');
        expect(mergeStatus('sent', null)).toBe('sent');
    });
});

describe('paymentEventBody', () => {
    it('déclare un encaissement fr:212 ventilé par taux (montant TTC + taux), à la date du paiement', () => {
        const quote = { type: 'invoice', include_tva: true, items: [
            { description: 'MO', quantity: 1, price: 200, tva_rate: 10 },
            { description: 'Mat', quantity: 1, price: 100, tva_rate: 20 },
        ] };
        expect(paymentEventBody(12, '2026-12-18T10:00:00Z', computeLines(quote).groups)).toEqual({
            invoice_id: 12,
            status_code: 'fr:212',
            details: [{ reported_data: [
                { type_code: 'MEN', amount: '220.00', currency_code: 'EUR', value_percent: '10', date: '2026-12-18' },
                { type_code: 'MEN', amount: '120.00', currency_code: 'EUR', value_percent: '20', date: '2026-12-18' },
            ] }],
        });
        expect(paymentEventBody(12, '2026-12-18')).toEqual({ invoice_id: 12, status_code: 'fr:212' });
    });
});

describe('OAuth', () => {
    it('signe et vérifie un état, refuse une falsification ou un état périmé', async () => {
        const state = await signState('user-1', 'secret', 1_000_000);
        expect(await verifyState(state, 'secret', 1_000_000 + 60_000)).toBe('user-1');
        expect(await verifyState(state, 'autre', 1_000_000)).toBeNull();
        expect(await verifyState(state.replace('user-1', 'user-2'), 'secret', 1_000_000)).toBeNull();
        expect(await verifyState(state, 'secret', 1_000_000 + 31 * 60_000)).toBeNull();
    });
    it("préremplit le SIREN de l'artisan dans l'URL d'autorisation", () => {
        const url = new URL(buildAuthorizeUrl({ clientId: 'cid', clientSecret: 's', redirectUri: 'https://artisanfacile.fr/app/superpdp/callback' }, 'st', { siren: '925082885', email: 'a@b.fr' }));
        expect(url.origin + url.pathname).toBe('https://api.superpdp.tech/oauth2/authorize');
        expect(url.searchParams.get('superpdp_company_number')).toBe('925082885');
        expect(url.searchParams.get('superpdp_company_number_scheme')).toBe('fr_siren');
        expect(url.searchParams.get('login_hint')).toBe('a@b.fr');
        expect(url.searchParams.get('redirect_uri')).toBe('https://artisanfacile.fr/app/superpdp/callback');
    });
});

describe('errorMessage', () => {
    it('résume les erreurs du validateur', () => {
        expect(errorMessage(422, { message: 'Invalid invoice', details: [{ rule: 'BR-FR-12', message: 'BT-49 manquant' }] }))
            .toBe('Invalid invoice — BR-FR-12 : BT-49 manquant');
    });
});

describe('autoliquidation (sous-traitance BTP)', () => {
    const invoice = {
        ...franchiseInvoice, include_tva: true, reverse_charge: true, total_ht: 350, total_tva: 0, total_ttc: 350,
        items: franchiseInvoice.items.map((i) => ({ ...i, tva_rate: 20 })),
    };

    it('catégorie AE, TVA nulle, motif et n° de TVA du vendeur', () => {
        const body = buildEnInvoice(invoice, pro, { ...profile, vat_number: 'FR12925082885' });
        const json = JSON.stringify(body);
        expect(json).toContain('VATEX-EU-AE');
        expect(json).toContain('"AE"');
        expect(json).toContain('283-2 nonies');
        expect(json).not.toContain('293 B');
        expect(json).toContain('FR12925082885');
        expect(computeLines(invoice).lines.length).toBe(2);
    });
});
