// Point d'entrée historique de la génération PDF.
//
// Le code est découpé par type de document dans ./pdf/ :
//   - quotePdf.js   : devis, avenants, factures, avoirs (mise en page commune) ;
//   - facturx.js    : intégration Factur-X des factures ;
//   - watermark.js  : filigranes « acquittée » et « document fermé » ;
//   - reportPdf.js  : rapports d'intervention ;
//   - signatureCertificatePdf.js : certificat de signature ;
//   - i18n.js, logo.js : libellés traduits et logo arrondi, partagés.

//
// Les bibliothèques PDF (plus de 300 Ko compressés) ne sont chargées qu'au
// premier document produit, pour ne pas ralentir l'ouverture de l'appli.

import { importRetry } from './importRetry';

const loadQuotePdf = () => importRetry(() => import('./pdf/quotePdf'));
const loadReportPdf = () => importRetry(() => import('./pdf/reportPdf'));

export const generateDevisPDF = async (...args) => (await loadQuotePdf()).generateDevisPDF(...args);
export const generateInterventionReportPDF = async (...args) =>
    (await loadReportPdf()).generateInterventionReportPDF(...args);
export const generateSignatureCertificate = async (...args) =>
    (await importRetry(() => import('./pdf/signatureCertificatePdf'))).generateSignatureCertificate(...args);

/** Commence le téléchargement en avance, sur un écran qui va produire un PDF. */
export const preloadQuotePdf = () => { loadQuotePdf().catch(() => {}); };
