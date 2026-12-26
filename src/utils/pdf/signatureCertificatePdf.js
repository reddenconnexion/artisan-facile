// Certificat de signature : une page qui réunit les éléments enregistrés par le
// serveur au moment de la signature (table signature_proofs), suivie du devis
// tel qu'il a été signé, reconstitué depuis le contenu figé.

import { jsPDF } from 'jspdf';
import { PDFDocument } from 'pdf-lib';
import { formatAmount } from '../format';

const CHANNELS = {
    public_link: 'En ligne, depuis le lien du devis',
    portal: 'En ligne, depuis le portail client',
    device: "Sur place, sur l'appareil de l'entreprise",
};

// Les polices de base de jsPDF n'ont pas les espaces fines d'Intl.
const plain = (text) => String(text ?? '').replace(/[\u202f\u00a0]/g, ' ');

const dateTime = (value) => (value
    ? `${plain(new Date(value).toLocaleString('fr-FR', {
        dateStyle: 'long', timeStyle: 'medium', timeZone: 'Europe/Paris',
    }))} (heure de Paris)`
    : null);

const joinAddress = (p) => [p?.address, [p?.postal_code, p?.city].filter(Boolean).join(' ')]
    .filter(Boolean).join(', ');

/** Contenu du certificat, en sections de lignes [libellé, valeur]. */
export const certificateSections = (proof) => {
    const { quote = {}, client, artisan } = proof.snapshot || {};
    const onDevice = proof.channel === 'device';
    const kind = quote.type === 'amendment' ? 'Avenant' : 'Devis';
    const rows = (list) => list.filter(([, value]) => value);

    return [
        {
            title: 'Document signé',
            rows: rows([
                ['Document', `${kind} n° ${quote.quote_number || quote.id}`],
                ['Titre', quote.title],
                ['Montant TTC', quote.total_ttc != null ? formatAmount(quote.total_ttc) : null],
                ['Entreprise', artisan?.company_name || artisan?.full_name],
                ['SIRET', artisan?.siret],
            ]),
        },
        {
            title: 'Client',
            rows: rows([
                ['Nom', client?.name || quote.client_name],
                ['Adresse', joinAddress(client)],
                ['E-mail', client?.email],
            ]),
        },
        {
            title: 'Signature',
            rows: rows([
                ['Date et heure', dateTime(proof.signed_at)],
                // Sur place, signed_at vient de l'horloge de l'appareil : la date
                // d'enregistrement par le serveur est donnée à côté.
                ['Enregistrée le', onDevice ? dateTime(proof.recorded_at) : null],
                ['Mode', CHANNELS[proof.channel] || proof.channel],
                ['Mention saisie', proof.mention ? `« ${proof.mention} »` : 'Non enregistrée'],
                ['Vérification par e-mail', proof.otp_verified_at
                    ? `Code envoyé à ${proof.otp_email || "l'adresse du client"}, validé le ${dateTime(proof.otp_verified_at)}`
                    : 'Non demandée'],
                [onDevice ? "Adresse IP (entreprise)" : 'Adresse IP', proof.ip_address || 'Non disponible'],
                [onDevice ? "Appareil (entreprise)" : 'Appareil', proof.user_agent || 'Non disponible'],
            ]),
        },
        {
            title: 'Intégrité',
            rows: [
                ['Empreinte SHA-256', proof.content_hash],
                ['Contrôle', proof.intact
                    ? "L'empreinte recalculée à l'édition de ce certificat est identique à celle enregistrée à la signature."
                    : "ATTENTION : l'empreinte recalculée ne correspond pas à celle enregistrée à la signature."],
            ],
        },
    ];
};

const drawCertificate = (proof, { withDocument }) => {
    const doc = new jsPDF();
    const left = 14;
    const valueX = 66;
    const valueWidth = 196 - valueX;
    let y = 22;

    const ensure = (height) => {
        if (y + height > 280) { doc.addPage(); y = 20; }
    };

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.setTextColor(17, 24, 39);
    doc.text('Certificat de signature', left, y);
    y += 7;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(107, 114, 128);
    doc.text(`Édité par Artisan Facile le ${dateTime(new Date())}. Preuve n° ${proof.id}.`, left, y);
    y += 10;

    for (const section of certificateSections(proof)) {
        ensure(18);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(17, 24, 39);
        doc.text(section.title, left, y);
        doc.setDrawColor(209, 213, 219);
        doc.line(left, y + 2, 196, y + 2);
        y += 8;
        doc.setFontSize(9);
        for (const [label, value] of section.rows) {
            doc.setFont('helvetica', 'normal');
            const lines = doc.splitTextToSize(plain(value), valueWidth);
            ensure(lines.length * 4.5);
            doc.setTextColor(107, 114, 128);
            doc.text(label, left, y);
            doc.setTextColor(17, 24, 39);
            doc.text(lines, valueX, y);
            y += lines.length * 4.5 + 1.5;
        }
        y += 4;
    }

    const signature = proof.snapshot?.quote?.signature;
    if (signature) {
        ensure(38);
        doc.setTextColor(107, 114, 128);
        doc.text('Signature tracée', left, y);
        try {
            const { width, height } = doc.getImageProperties(signature);
            const ratio = Math.min(60 / width, 28 / height);
            doc.addImage(signature, valueX, y - 3, width * ratio, height * ratio);
        } catch {
            doc.text('Image illisible', valueX, y);
        }
        y += 34;
    }

    const legal = [
        withDocument
            ? 'Les pages suivantes reproduisent le document à partir du contenu figé à la signature.'
            : "Le document signé est un PDF importé : joignez l'original à ce certificat. Son fichier n'est pas couvert par l'empreinte.",
        "L'empreinte porte sur les données du document, du client et de l'entreprise enregistrées à la signature, image de la signature comprise.",
        "Il s'agit d'une signature électronique simple, et non d'une signature qualifiée au sens du règlement (UE) n° 910/2014 (eIDAS). Ce certificat réunit des éléments de preuve, que le juge apprécie en cas de litige.",
    ];
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(107, 114, 128);
    for (const text of legal) {
        const lines = doc.splitTextToSize(text, 182);
        ensure(lines.length * 3.8);
        doc.text(lines, left, y);
        y += lines.length * 3.8 + 1.5;
    }
    return doc.output('arraybuffer');
};

/**
 * @param {object} proof          Résultat de la RPC get_signature_proof.
 * @param {Function} renderQuote  (devis, client, artisan) => Promise<Blob> : le PDF du devis.
 * @returns {Promise<Blob>}
 */
export const generateSignatureCertificate = async (proof, renderQuote) => {
    const { quote, client, artisan } = proof.snapshot;
    const withDocument = !quote.is_external;
    const merged = await PDFDocument.load(drawCertificate(proof, { withDocument }));

    if (withDocument) {
        const quoteBlob = await renderQuote(quote, client || { name: quote.client_name }, artisan || {});
        const source = await PDFDocument.load(await quoteBlob.arrayBuffer());
        const pages = await merged.copyPages(source, source.getPageIndices());
        pages.forEach((page) => merged.addPage(page));
    }

    merged.setTitle('Certificat de signature');
    return new Blob([await merged.save()], { type: 'application/pdf' });
};
