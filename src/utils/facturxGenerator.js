/**
 * Factur-X XML Generator — Profil EN 16931 (Confort), règles françaises 2026
 *
 * Norme : CEN EN 16931 / Factur-X 1.08, avec les règles BR-FR de la réforme
 * (validateur des plateformes agréées). Le XML doit pouvoir être déposé tel
 * quel sur une plateforme agréée : c'est ce que fait l'artisan en formule
 * Essentiel, sur son compte gratuit SUPER PDP.
 *
 * Mêmes règles que la facture envoyée par l'API SUPER PDP (buildEnInvoice,
 * supabase/functions/_shared/superpdp.ts), validées au bac à sable le
 * 20/12/2026 :
 *  - lignes de section et options non retenues écartées, avoir en positif ;
 *  - catégorie S pour tout taux positif (AA n'existe pas en EN 16931) ;
 *  - mentions de paiement PMD/PMT/AAB obligatoires (BR-FR-05) ;
 *  - adresse électronique vendeur et acheteur (BR-FR-12) : SIREN (0225), ou
 *    e-mail (EM) pour un particulier ;
 *  - sans n° de TVA, SIREN en identifiant fiscal BT-32 (BR-E-02) ;
 *  - vente à un particulier marquée B2C (note BAR) pour l'e-reporting.
 */
import {
  computeLines,
  transmissionRule,
  siretToSiren,
  LEGAL_PAYMENT_NOTES,
  VAT_EXEMPTION_REASON,
  REVERSE_CHARGE_REASON,
  isReverseCharge,
} from '../../supabase/functions/_shared/superpdp.ts';
import { isValidVatNumber, normalizeVatNumber } from './vat';

const escapeXml = (unsafe) => {
  if (unsafe == null) return '';
  return String(unsafe).replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case "'": return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
};

const formatDate = (dateStr) => {
  if (!dateStr) return new Date().toISOString().slice(0, 10).replace(/-/g, '');
  try {
    return new Date(dateStr).toISOString().slice(0, 10).replace(/-/g, '');
  } catch {
    return new Date().toISOString().slice(0, 10).replace(/-/g, '');
  }
};

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const formatAmount = (amt) => r2(amt).toFixed(2);
const formatQty = (q) => String(Math.round((Number(q) || 0) * 10000) / 10000);

const note = (content, subjectCode) => `
    <ram:IncludedNote>
      <ram:Content>${escapeXml(content)}</ram:Content>${subjectCode ? `
      <ram:SubjectCode>${subjectCode}</ram:SubjectCode>` : ''}
    </ram:IncludedNote>`;

const postalAddress = (party) => `
        <ram:PostalTradeAddress>${party.postal_code ? `
          <ram:PostcodeCode>${escapeXml(party.postal_code)}</ram:PostcodeCode>` : ''}${party.address ? `
          <ram:LineOne>${escapeXml(party.address)}</ram:LineOne>` : ''}${party.city ? `
          <ram:CityName>${escapeXml(party.city)}</ram:CityName>` : ''}
          <ram:CountryID>FR</ram:CountryID>
        </ram:PostalTradeAddress>`;

const buildLineItems = (lines) => lines.map((l, i) => `
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument>
        <ram:LineID>${i + 1}</ram:LineID>
      </ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct>
        <ram:Name>${escapeXml(l.description)}</ram:Name>
      </ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement>
        <ram:NetPriceProductTradePrice>
          <ram:ChargeAmount>${formatAmount(l.price)}</ram:ChargeAmount>
        </ram:NetPriceProductTradePrice>
      </ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery>
        <ram:BilledQuantity unitCode="C62">${formatQty(l.quantity)}</ram:BilledQuantity>
      </ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax>
          <ram:TypeCode>VAT</ram:TypeCode>
          <ram:CategoryCode>${l.category}</ram:CategoryCode>
          <ram:RateApplicablePercent>${l.rate}</ram:RateApplicablePercent>
        </ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation>
          <ram:LineTotalAmount>${formatAmount(l.quantity * l.price)}</ram:LineTotalAmount>
        </ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>`).join('');

// Franchise (E) et autoliquidation (AE) : motif obligatoire, TVA à zéro.
const EXEMPTIONS = {
  E: { reason: VAT_EXEMPTION_REASON, code: 'VATEX-FR-FRANCHISE' },
  AE: { reason: REVERSE_CHARGE_REASON, code: 'VATEX-EU-AE' },
};

const buildTaxBreakdown = (groups) => groups.map((g) => `
      <ram:ApplicableTradeTax>
        <ram:CalculatedAmount>${formatAmount(g.tax)}</ram:CalculatedAmount>
        <ram:TypeCode>VAT</ram:TypeCode>${EXEMPTIONS[g.category] ? `
        <ram:ExemptionReason>${escapeXml(EXEMPTIONS[g.category].reason)}</ram:ExemptionReason>` : ''}
        <ram:BasisAmount>${formatAmount(g.base)}</ram:BasisAmount>
        <ram:CategoryCode>${g.category}</ram:CategoryCode>${EXEMPTIONS[g.category] ? `
        <ram:ExemptionReasonCode>${EXEMPTIONS[g.category].code}</ram:ExemptionReasonCode>` : ''}
        <ram:RateApplicablePercent>${g.rate}</ram:RateApplicablePercent>
      </ram:ApplicableTradeTax>`).join('');

/**
 * Point d'entrée principal.
 * @param {object} devis       - Objet facture (quote) depuis Supabase
 * @param {object} client      - Objet client
 * @param {object} userProfile - Profil vendeur
 * @param {object} [options]   - { parentInvoice: { invoice_number, date } } pour un avoir
 */
export const generateFacturXXML = (devis, client, userProfile, options = {}) => {
  client = client || {};
  userProfile = userProfile || {};
  // Identifiant de facture : numéro légal (FAC-AAAA-NNNN), attribué à
  // l'émission ; repli sur la référence interne pour les anciens documents.
  const invoiceId = escapeXml(devis.invoice_number || devis.quote_number || devis.id);
  const issueDate = formatDate(devis.date);
  const isCreditNote = devis.type === 'credit_note';
  const isDeposit = !isCreditNote && /acompte/i.test(String(devis.title ?? ''));
  // 380 = facture ; 381 = avoir ; 386 = facture d'acompte
  const typeCode = isCreditNote ? '381' : isDeposit ? '386' : '380';
  const dueDate = devis.valid_until
    ? formatDate(devis.valid_until)
    : devis.paid_at
      ? formatDate(devis.paid_at)
      : issueDate; // payable à réception, comme l'indique le PDF
  const currency = 'EUR';
  const includeTva = devis.include_tva !== false;
  const reverseCharge = isReverseCharge(devis);

  // Montants recalculés ligne par ligne : la ventilation de TVA et les totaux
  // sont ainsi toujours cohérents entre eux (règles BR-CO du validateur).
  const { lines, groups } = computeLines(devis);
  const sumLines = r2(lines.reduce((acc, l) => acc + r2(l.quantity * l.price), 0));
  const totalVat = r2(groups.reduce((acc, g) => acc + g.tax, 0));
  const totalTtc = r2(sumLines + totalVat);

  const rule = transmissionRule(client);
  const sellerSiren = siretToSiren(userProfile.siret);
  // N° de TVA du vendeur (BT-31), à défaut son SIREN (BT-32).
  const sellerVat = normalizeVatNumber(userProfile.vat_number);
  const sellerTaxId = sellerVat && isValidVatNumber(sellerVat)
    ? `<ram:ID schemeID="VA">${sellerVat}</ram:ID>`
    : `<ram:ID schemeID="FC">${sellerSiren}</ram:ID>`;
  const buyerSiren = siretToSiren(client.siren);
  const buyerEmail = String(client.email ?? '').trim();
  const buyerIsPro = rule === 'B2B';

  const notes = [
    rule === 'B2C' ? note('B2C', 'BAR') : '',
    !includeTva ? note(VAT_EXEMPTION_REASON, 'AAI') : '',
    reverseCharge ? note(REVERSE_CHARGE_REASON, 'AAI') : '',
    includeTva && !reverseCharge && devis.vat_on_debits ? note("Option pour le paiement de la TVA d'après les débits", 'AAI') : '',
    ...LEGAL_PAYMENT_NOTES.map((n) => note(n.note, n.subject_code)),
  ].join('');

  const iban = String(userProfile.iban ?? '').replace(/\s+/g, '').toUpperCase();
  const paymentMeans = iban
    ? `
      <ram:SpecifiedTradeSettlementPaymentMeans>
        <ram:TypeCode>58</ram:TypeCode>
        <ram:PayeePartyCreditorFinancialAccount>
          <ram:IBANID>${escapeXml(iban)}</ram:IBANID>
        </ram:PayeePartyCreditorFinancialAccount>
      </ram:SpecifiedTradeSettlementPaymentMeans>`
    : `
      <ram:SpecifiedTradeSettlementPaymentMeans>
        <ram:TypeCode>20</ram:TypeCode>
      </ram:SpecifiedTradeSettlementPaymentMeans>`;

  const cnRef = devis.amendment_details?.credit_note;
  const parent = options.parentInvoice
    ?? (cnRef?.parent_invoice_number
      ? { invoice_number: cnRef.parent_invoice_number, date: cnRef.parent_invoice_date }
      : null);
  const precedingInvoice = isCreditNote && parent?.invoice_number ? `
      <ram:InvoiceReferencedDocument>
        <ram:IssuerAssignedID>${escapeXml(parent.invoice_number)}</ram:IssuerAssignedID>${parent.date ? `
        <ram:FormattedIssueDateTime>
          <qdt:DateTimeString format="102">${formatDate(parent.date)}</qdt:DateTimeString>
        </ram:FormattedIssueDateTime>` : ''}
      </ram:InvoiceReferencedDocument>` : '';

  // Adresse électronique de l'acheteur : SIREN pour un pro, sinon e-mail, et à
  // défaut un identifiant neutre propre au client (l'adresse est obligatoire).
  const buyerUri = buyerIsPro
    ? `<ram:URIID schemeID="0225">${buyerSiren}</ram:URIID>`
    : `<ram:URIID schemeID="EM">${escapeXml(buyerEmail || `client-${devis.client_id ?? devis.id}@particulier.invalid`)}</ram:URIID>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice
  xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">

  <rsm:ExchangedDocumentContext>
    <ram:BusinessProcessSpecifiedDocumentContextParameter>
      <ram:ID>S1</ram:ID>
    </ram:BusinessProcessSpecifiedDocumentContextParameter>
    <ram:GuidelineSpecifiedDocumentContextParameter>
      <ram:ID>urn:cen.eu:en16931:2017</ram:ID>
    </ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>

  <rsm:ExchangedDocument>
    <ram:ID>${invoiceId}</ram:ID>
    <ram:TypeCode>${typeCode}</ram:TypeCode>
    <ram:IssueDateTime>
      <udt:DateTimeString format="102">${issueDate}</udt:DateTimeString>
    </ram:IssueDateTime>${notes}
  </rsm:ExchangedDocument>

  <rsm:SupplyChainTradeTransaction>
${buildLineItems(lines)}

    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty>
        <ram:Name>${escapeXml(userProfile.company_name || userProfile.full_name || 'Vendeur')}</ram:Name>${sellerSiren ? `
        <ram:SpecifiedLegalOrganization>
          <ram:ID schemeID="0002">${sellerSiren}</ram:ID>
        </ram:SpecifiedLegalOrganization>` : ''}${postalAddress(userProfile)}${sellerSiren ? `
        <ram:URIUniversalCommunication>
          <ram:URIID schemeID="0225">${sellerSiren}</ram:URIID>
        </ram:URIUniversalCommunication>
        <ram:SpecifiedTaxRegistration>
          ${sellerTaxId}
        </ram:SpecifiedTaxRegistration>` : ''}
      </ram:SellerTradeParty>

      <ram:BuyerTradeParty>
        <ram:Name>${escapeXml(client.name || 'Client')}</ram:Name>${buyerIsPro ? `
        <ram:SpecifiedLegalOrganization>
          <ram:ID schemeID="0002">${buyerSiren}</ram:ID>
        </ram:SpecifiedLegalOrganization>` : ''}${postalAddress(client)}
        <ram:URIUniversalCommunication>
          ${buyerUri}
        </ram:URIUniversalCommunication>${buyerIsPro && client.tva_intracom ? `
        <ram:SpecifiedTaxRegistration>
          <ram:ID schemeID="VA">${escapeXml(String(client.tva_intracom).replace(/\s+/g, '').toUpperCase())}</ram:ID>
        </ram:SpecifiedTaxRegistration>` : ''}
      </ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>

    <ram:ApplicableHeaderTradeDelivery>${devis.intervention_address ? `
      <ram:ShipToTradeParty>${postalAddress({
        address: devis.intervention_address,
        postal_code: devis.intervention_postal_code,
        city: devis.intervention_city,
      })}
      </ram:ShipToTradeParty>` : ''}
      <ram:ActualDeliverySupplyChainEvent>
        <ram:OccurrenceDateTime>
          <udt:DateTimeString format="102">${issueDate}</udt:DateTimeString>
        </ram:OccurrenceDateTime>
      </ram:ActualDeliverySupplyChainEvent>
    </ram:ApplicableHeaderTradeDelivery>

    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>${currency}</ram:InvoiceCurrencyCode>${paymentMeans}${buildTaxBreakdown(groups)}${isCreditNote ? '' : `
      <ram:SpecifiedTradePaymentTerms>
        <ram:DueDateDateTime>
          <udt:DateTimeString format="102">${dueDate}</udt:DateTimeString>
        </ram:DueDateDateTime>
      </ram:SpecifiedTradePaymentTerms>`}
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>${formatAmount(sumLines)}</ram:LineTotalAmount>
        <ram:TaxBasisTotalAmount>${formatAmount(sumLines)}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="${currency}">${formatAmount(totalVat)}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>${formatAmount(totalTtc)}</ram:GrandTotalAmount>
        <ram:DuePayableAmount>${formatAmount(totalTtc)}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>${precedingInvoice}
    </ram:ApplicableHeaderTradeSettlement>

  </rsm:SupplyChainTradeTransaction>

</rsm:CrossIndustryInvoice>`;
};
