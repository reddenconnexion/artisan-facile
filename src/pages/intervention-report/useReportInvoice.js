import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { supabase } from '../../utils/supabase';
import { clientGreetingName } from '../../utils/clientGreeting';
import { generateInterventionReportPDF } from '../../utils/pdfGenerator';
import { formatDate } from '../../utils/format';
import { blobToBase64 } from '../../utils/mediaConverters';
import { buildReportEmailSubject, buildReportEmailBody, REPORT_ATTACHMENT_MAX_BYTES } from '../../utils/reportEmail';
import { forfaitInvoiceItems, splitReportLines } from '../../utils/reportForfaits';

const reportFileName = (data) =>
    `rapport-${data.report_number || 'intervention'}.pdf`.replace(/[^\w.-]+/g, '-');

// PDF du rapport en pièce jointe, s'il n'est pas trop lourd.
const reportAttachments = async (blob, filename) => (blob && blob.size <= REPORT_ATTACHMENT_MAX_BYTES)
    ? [{ filename, contentType: 'application/pdf', content_base64: await blobToBase64(blob) }]
    : [];

// Phrase du mail de facture qui annonce le rapport.
const reportLine = (attached, reportUrl) => {
    if (attached) return `Le rapport d'intervention est joint à ce mail (PDF).\n\n`;
    if (reportUrl) return `Le rapport d'intervention est également disponible depuis ce lien.\n\n`;
    return '';
};

/**
 * Facturation depuis le rapport : facture liée, clôture (facture générée +
 * PDF du rapport), renvoi par email, envoi du rapport seul et création
 * d'une facture pré-remplie.
 *
 * `handleSave(statusOverride)` enregistre le rapport et renvoie son id
 * (ou false en cas d'échec).
 */
export const useReportInvoice = ({
    user, isEditing,
    formData, setFormData,
    clients, allQuotes, userProfile,
    navigate, handleSave,
}) => {
    const [sendInvoiceModal, setSendInvoiceModal] = useState(null);
    const [linkedInvoice, setLinkedInvoice] = useState(null);
    // Passe à true une fois la recherche de facture liée terminée (trouvée
    // ou non) : « Facturer » depuis le mode Terrain attend ce signal pour ne
    // jamais créer une seconde facture.
    const [linkedInvoiceChecked, setLinkedInvoiceChecked] = useState(false);

    // Charger la facture liée quand le rapport est terminé/signé
    useEffect(() => {
        if (!isEditing || !user) return;
        const status = formData.status;
        // Rapport créé depuis une facture : rattaché dès le brouillon.
        if (status !== 'completed' && status !== 'signed' && !formData.invoice_id) return;

        const fetchLinkedInvoice = async () => {
            const base = supabase
                .from('quotes')
                .select('id, title, status, invoice_number, public_token, report_pdf_url, client_id, client_name')
                .eq('type', 'invoice');

            // 1. Lien direct via invoice_id (le plus fiable)
            if (formData.invoice_id) {
                const { data } = await base.eq('id', formData.invoice_id).maybeSingle();
                if (data) { setLinkedInvoice(data); return; }
            }

            // 2. Par parent_id (devis lié)
            if (formData.quote_id) {
                const { data } = await base.eq('parent_id', formData.quote_id).maybeSingle();
                if (data) { setLinkedInvoice(data); return; }
            }

            // 3. Par report_pdf_url
            if (formData.report_pdf_url) {
                const { data } = await base.eq('report_pdf_url', formData.report_pdf_url).maybeSingle();
                if (data) { setLinkedInvoice(data); return; }
            }
        };

        setLinkedInvoiceChecked(false);
        fetchLinkedInvoice().finally(() => setLinkedInvoiceChecked(true));
    }, [isEditing, formData.status, formData.quote_id, formData.invoice_id, formData.report_pdf_url, user]);

    const handleResendInvoice = async () => {
        if (!linkedInvoice) return;
        const clientId = formData.client_id || linkedInvoice.client_id;
        let client = clients.find(c => String(c.id) === String(clientId));
        if (!client && clientId) {
            const { data } = await supabase.from('clients').select('*').eq('id', clientId).single();
            client = data;
        }
        if (!client?.email) {
            toast.error(`Le client n'a pas d'email enregistré`);
            return;
        }

        // PDF du rapport : joint au mail, et uploadé s'il n'a pas encore de lien
        let reportUrl = linkedInvoice.report_pdf_url || formData.report_pdf_url;
        let attachments = [];
        const fileName = reportFileName(formData);
        const toastId = 'uploading-report-pdf';
        toast.loading('Préparation du rapport PDF…', { id: toastId });
        try {
            const reportBlob = await generateInterventionReportPDF(formData, userProfile, true);
            attachments = await reportAttachments(reportBlob, fileName);
            if (!reportUrl) {
                const reportPath = `interventions/${user.id}/rapport-${formData.report_number || 'INT'}-${Date.now()}.pdf`;
                const { error: uploadError } = await supabase.storage
                    .from('quote_files')
                    .upload(reportPath, reportBlob, { contentType: 'application/pdf' });
                if (uploadError) throw uploadError;
                const { data: { publicUrl } } = supabase.storage.from('quote_files').getPublicUrl(reportPath);
                reportUrl = publicUrl;
                // Persister le lien PDF sur le rapport et la facture
                await supabase.from('intervention_reports').update({ report_pdf_url: reportUrl }).eq('id', formData.id);
                await supabase.from('quotes').update({ report_pdf_url: reportUrl }).eq('id', linkedInvoice.id);
                setFormData(prev => ({ ...prev, report_pdf_url: reportUrl }));
                setLinkedInvoice(prev => ({ ...prev, report_pdf_url: reportUrl }));
            }
        } catch (err) {
            console.error('Rapport PDF non préparé :', err);
            toast.warning(`Rapport PDF non préparé : ${err?.message || 'erreur inconnue'}`, { duration: 5000 });
        }
        toast.dismiss(toastId);

        const invoiceUrl = `${window.location.origin}/q/${linkedInvoice.public_token}`;
        const companyName = userProfile?.company_name || userProfile?.full_name || 'Votre Artisan';
        const signatureBlock = [companyName, userProfile?.phone || '', userProfile?.professional_email || userProfile?.email || ''].filter(Boolean).join('\n');
        const subject = `Facture : ${linkedInvoice.title || formData.title} - ${companyName}`;
        const body =
            `Bonjour ${clientGreetingName(client.name, 'fr', client.civility)},\n\n` +
            `Le rapport d'intervention "${formData.title}" est terminé.\n\n` +
            `Vous trouverez ci-dessous le lien pour consulter et télécharger les documents :\n\n` +
            `Facture :\n${invoiceUrl}\n\n` +
            reportLine(attachments.length > 0, reportUrl) +
            `Cordialement,\n\n-- \n${signatureBlock}`;
        setSendInvoiceModal({
            email: client.email,
            subject,
            body,
            invoice_id: linkedInvoice.id,
            invoice_draft: linkedInvoice.status === 'draft',
            client_id: client.id,
            attachments,
            attachmentName: attachments.length ? fileName : null,
        });
    };

    // Émission de la facture au moment où elle part chez le client : le
    // passage hors brouillon attribue son numéro légal (trigger
    // set_invoice_number) et la verrouille. Renvoie l'objet du mail complété
    // du numéro, ou false si l'émission a échoué (rien n'est envoyé).
    const issueInvoiceBeforeSend = async (modal) => {
        if (!modal?.invoice_id || !modal.invoice_draft) return { subject: modal?.subject };
        const { data, error } = await supabase
            .from('quotes')
            .update({ status: 'sent', updated_at: new Date().toISOString() })
            .eq('id', modal.invoice_id)
            .eq('status', 'draft')
            .select('invoice_number, status')
            .maybeSingle();
        if (error) {
            console.error('Émission de la facture échouée :', error);
            toast.error("La facture n'a pas pu être émise : rien n'a été envoyé. Réessayez.");
            return false;
        }
        const invoiceNumber = data?.invoice_number || null;
        setLinkedInvoice(prev => (prev && prev.id === modal.invoice_id
            ? { ...prev, status: 'sent', ...(invoiceNumber ? { invoice_number: invoiceNumber } : {}) }
            : prev));
        if (invoiceNumber) toast.success(`Facture émise sous le numéro ${invoiceNumber}`);
        const subject = invoiceNumber && modal.subject.startsWith('Facture : ')
            ? modal.subject.replace('Facture : ', `Facture ${invoiceNumber} : `)
            : modal.subject;
        return { subject };
    };

    // Envoi du rapport seul, sans facture : PDF joint au mail (s'il n'est pas
    // trop lourd) et lien de téléchargement dans le texte, en secours.
    const handleSendReport = async () => {
        const savedId = await handleSave();
        if (!savedId) return;

        const clientId = formData.client_id;
        let client = clientId ? clients.find(c => String(c.id) === String(clientId)) : null;
        if (!client && clientId) {
            const { data } = await supabase.from('clients').select('*').eq('id', clientId).maybeSingle();
            client = data;
        }
        if (!client) {
            toast.error('Associez un client au rapport pour pouvoir l\'envoyer');
            return;
        }
        if (!client.email) {
            toast.error(`${client.name || 'Ce client'} n'a pas d'email enregistré`);
            return;
        }

        const toastId = 'sending-report-pdf';
        toast.loading('Préparation du rapport PDF…', { id: toastId });
        let reportUrl = null;
        let attachments = [];
        let fileName = '';
        try {
            const reportBlob = await generateInterventionReportPDF(formData, userProfile, true);
            fileName = reportFileName(formData);
            const reportPath = `interventions/${user.id}/rapport-${formData.report_number || 'INT'}-${Date.now()}.pdf`;
            const { error: uploadError } = await supabase.storage
                .from('quote_files')
                .upload(reportPath, reportBlob, { contentType: 'application/pdf' });
            if (uploadError) {
                console.error('Upload rapport PDF échoué :', uploadError);
            } else {
                reportUrl = supabase.storage.from('quote_files').getPublicUrl(reportPath).data.publicUrl;
                await supabase.from('intervention_reports').update({ report_pdf_url: reportUrl }).eq('id', savedId);
                setFormData(prev => ({ ...prev, report_pdf_url: reportUrl }));
            }
            // Pièce jointe si le PDF reste raisonnable (photos lourdes : lien seul).
            attachments = await reportAttachments(reportBlob, fileName);
        } catch (err) {
            console.error('Génération du rapport PDF échouée :', err);
        }
        toast.dismiss(toastId);
        if (!reportUrl && attachments.length === 0) {
            toast.error('Impossible de préparer le PDF du rapport. Réessayez, ou téléchargez-le depuis le menu.');
            return;
        }

        setSendInvoiceModal({
            kind: 'report',
            email: client.email,
            subject: buildReportEmailSubject(formData, userProfile),
            body: buildReportEmailBody({ formData, userProfile, client, reportUrl, attached: attachments.length > 0 }),
            client_id: client.id,
            invoice_id: null,
            attachments,
            attachmentName: attachments.length ? fileName : null,
        });
    };

    const handleMarkCompleted = async () => {
        const savedId = await handleSave('completed');
        if (!savedId) return;

        const toastId = 'completing-invoice';
        toast.loading(formData.invoice_id ? 'Clôture du rapport…' : 'Génération de la facture de clôture…', { id: toastId });

        try {
            // Rapport PDF : uploadé, lié au rapport et au document rattaché.
            // Le fichier est gardé pour être joint au mail de la facture.
            let reportBlob = null;
            const uploadReportPdf = async () => {
                reportBlob = await generateInterventionReportPDF(formData, userProfile, true);
                const reportPath = `interventions/${user.id}/rapport-${formData.report_number || 'INT'}-${Date.now()}.pdf`;
                const { error: uploadError } = await supabase.storage
                    .from('quote_files')
                    .upload(reportPath, reportBlob, { contentType: 'application/pdf' });

                if (uploadError) {
                    console.error('Upload rapport PDF échoué :', uploadError);
                    toast.warning(`PDF non uploadé : ${uploadError.message}`, { duration: 5000 });
                }

                let reportUrl = null;
                if (!uploadError) {
                    const { data: { publicUrl: rUrl } } = supabase.storage
                        .from('quote_files')
                        .getPublicUrl(reportPath);
                    reportUrl = rUrl;
                }

                // Stocker le lien PDF sur le rapport lui-même (pour retrouver le lien depuis n'importe quelle facture liée)
                if (reportUrl) {
                    await supabase
                        .from('intervention_reports')
                        .update({ report_pdf_url: reportUrl })
                        .eq('id', savedId);
                }

                // Si un devis/facture est lié au rapport, on lui affecte aussi le lien du PDF
                const linkedDocId = formData.invoice_id || formData.quote_id;
                if (reportUrl && linkedDocId) {
                    await supabase
                        .from('quotes')
                        .update({ report_pdf_url: reportUrl })
                        .eq('id', linkedDocId);
                }
                return reportUrl;
            };

            // Rapport rédigé pour une facture déjà faite : il se clôt sans
            // créer de seconde facture et reste rattaché à la sienne.
            if (formData.invoice_id) {
                const reportUrl = await uploadReportPdf();
                setFormData(prev => ({
                    ...prev,
                    status: 'completed',
                    ...(reportUrl ? { report_pdf_url: reportUrl } : {}),
                }));
                toast.dismiss(toastId);
                toast.success('Rapport terminé', {
                    description: 'Il reste rattaché à sa facture. Envoyez-le au client avec « Envoyer le rapport ».',
                    duration: 8000,
                });
                return;
            }

            // --- Résoudre le devis lié ---
            const linkedQuote = formData.quote_id
                ? allQuotes.find(q => q.id.toString() === formData.quote_id.toString())
                    ?? (await supabase.from('quotes').select('*').eq('id', formData.quote_id).single()).data
                : null;

            // Rapport rattaché à un devis : la facture de clôture se fait depuis
            // le suivi de l'affaire, qui déduit les acomptes déjà facturés et
            // bloque une seconde clôture. Recopier ici tout le devis
            // facturerait le client deux fois.
            if (linkedQuote?.id) {
                await uploadReportPdf();
                setFormData(prev => ({ ...prev, status: 'completed' }));
                toast.dismiss(toastId);
                const affaireId = linkedQuote.parent_id || linkedQuote.id;
                toast.success('Rapport terminé', {
                    description: 'Facturez le solde depuis le suivi de l\'affaire (acomptes déduits).',
                    duration: 10000,
                    action: { label: 'Facturer', onClick: () => navigate(`/app/affaires/${affaireId}`) },
                });
                return;
            }

            // --- Résoudre le client (cache → fallback DB) ---
            const clientId = formData.client_id || linkedQuote?.client_id;
            if (!clientId) {
                toast.dismiss(toastId);
                toast.error('Aucun client associé au rapport — facture non générée');
                return;
            }
            let client = clients.find(c => c.id.toString() === clientId.toString());
            if (!client) {
                const { data: dbClient } = await supabase
                    .from('clients').select('*').eq('id', clientId).single();
                client = dbClient;
            }
            const hasEmail = !!client?.email;
            if (!hasEmail) {
                toast.warning(`${client?.name || 'Ce client'} n'a pas d'email : la facture reste en brouillon. Envoyez-la depuis la facture quand c'est prêt.`, { duration: 8000 });
            }

            // Dépannage sans devis : la facture reprend le matériel et la
            // main-d'œuvre du rapport.
            // --- 1. Forfaits (main-d'œuvre) et matériel du rapport ---
            const forfaitItems = forfaitInvoiceItems(formData.materials_used);
            const reportMaterials = splitReportLines(formData.materials_used).materials
                .filter(m => m.description?.trim())
                .map(m => ({
                    description: `[Matériel rapport] ${m.description}`,
                    quantity: parseFloat(m.quantity) || 1,
                    unit: m.unit || 'unité',
                    price: parseFloat(m.price) || 0,
                    buying_price: 0,
                    type: 'material',
                }));

            // --- 2. Main d'œuvre (heures du rapport) ---
            const hours = parseFloat(formData.duration_hours);
            const hourlyRate = parseFloat(userProfile?.ai_hourly_rate);
            const laborItems = (hours > 0 && hourlyRate > 0)
                ? [{
                    description: `Main d'œuvre — ${formData.title || 'Intervention'} (${hours}h)`,
                    quantity: hours,
                    unit: 'h',
                    price: hourlyRate,
                    buying_price: 0,
                    type: 'service',
                }]
                : [];

            const items = [...forfaitItems, ...laborItems, ...reportMaterials];
            if (items.length === 0) {
                items.push({ description: formData.title || 'Intervention', quantity: 1, unit: 'forfait', price: 0, buying_price: 0, type: 'service' });
            }

            // Les micro-entrepreneurs (auto-entrepreneurs) sont en franchise de TVA
            const isAutoEntrepreneur = userProfile?.artisan_status === 'micro_entreprise';
            const includeTva = !isAutoEntrepreneur;
            const totalHT = items.reduce((s, i) => s + i.quantity * i.price, 0);
            const totalTVA = includeTva ? totalHT * 0.2 : 0;
            const totalTTC = totalHT + totalTVA;

            // --- 3. Créer la facture dans Supabase ---
            const invoiceToken = crypto.randomUUID();

            const reportUrl = await uploadReportPdf();
            const fileName = reportFileName(formData);
            const attachments = await reportAttachments(reportBlob, fileName);

            const invoicePayload = {
                user_id: user.id,
                client_id: clientId ? Number(clientId) : null,
                client_name: client?.name || formData.client_name || null,
                title: formData.title || 'Facture de clôture',
                date: new Date().toISOString().split('T')[0],
                type: 'invoice',
                // Brouillon tant qu'elle n'est pas envoyée : modifiable, et
                // sans numéro légal (attribué à l'émission, cf. issueInvoice).
                status: 'draft',
                items,
                total_ht: totalHT,
                total_tva: totalTVA,
                total_ttc: totalTTC,
                include_tva: includeTva,
                public_token: invoiceToken,
                notes: `Facture de clôture — rapport d'intervention du ${formData.date || formatDate(new Date())}`,
                report_pdf_url: reportUrl,
            };

            const { data: newInvoice, error: invoiceError } = await supabase
                .from('quotes')
                .insert([invoicePayload])
                .select()
                .single();

            if (invoiceError) throw invoiceError;

            toast.dismiss(toastId);
            toast.success('Facture de clôture créée en brouillon');

            // Stocker invoice_id sur le rapport pour retrouver la facture facilement
            await supabase
                .from('intervention_reports')
                .update({ invoice_id: newInvoice.id })
                .eq('id', savedId);

            // Mettre à jour le state local pour que le bouton "Envoyer la facture" apparaisse
            setLinkedInvoice(newInvoice);
            setFormData(prev => ({ ...prev, status: 'completed', invoice_id: newInvoice.id }));

            // --- 6. Préparer le modal email ---
            const invoiceUrl = `${window.location.origin}/q/${invoiceToken}`;
            const companyName = userProfile?.company_name || userProfile?.full_name || 'Votre Artisan';
            const subject = `Facture : ${newInvoice.title} - ${companyName}`;
            const signatureBlock = [
                companyName,
                userProfile?.phone || '',
                userProfile?.professional_email || userProfile?.email || '',
            ].filter(Boolean).join('\n');

            const body =
                `Bonjour ${clientGreetingName(client.name, 'fr', client.civility)},\n\n` +
                `Le rapport d'intervention "${formData.title}" est terminé.\n\n` +
                `Vous trouverez ci-dessous le lien pour consulter et télécharger les documents :\n\n` +
                `Facture de clôture :\n${invoiceUrl}\n\n` +
                reportLine(attachments.length > 0, reportUrl) +
                `Cordialement,\n\n-- \n${signatureBlock}`;

            if (hasEmail) {
                setSendInvoiceModal({
                    email: client.email,
                    subject,
                    body,
                    invoice_id: newInvoice.id,
                    invoice_draft: true,
                    client_id: client.id,
                    attachments,
                    attachmentName: attachments.length ? fileName : null,
                });
            }

        } catch (err) {
            toast.dismiss(toastId);
            console.error('handleMarkCompleted error:', err);
            toast.error(`Erreur : ${err?.message || err?.code || 'inconnue'}`, { duration: 8000 });
        }
    };

    const handleCreateInvoiceFromReport = () => {
        const now = Date.now();
        const forfaits = forfaitInvoiceItems(formData.materials_used)
            .map((f, i) => ({ id: now + i + 50, ...f }));
        const materials = splitReportLines(formData.materials_used).materials
            .filter(m => m.description?.trim())
            .map((m, i) => ({
                id: now + i + 100,
                description: m.description,
                quantity: parseFloat(m.quantity) || 1,
                unit: m.unit || 'unité',
                price: parseFloat(m.price) || 0,
                buying_price: 0,
                type: 'material',
            }));

        const hours = parseFloat(formData.duration_hours);
        const hourlyRate = parseFloat(userProfile?.ai_hourly_rate) || 0;
        const laborItems = (hours > 0 && hourlyRate > 0)
            ? [{
                id: now,
                description: `Main d'œuvre — ${formData.title || 'Intervention'} (${hours}h)`,
                quantity: hours,
                unit: 'h',
                price: hourlyRate,
                buying_price: 0,
                type: 'service',
            }]
            : forfaits.length ? [] : [{
                id: now,
                description: formData.work_done || formData.description || formData.title || 'Intervention',
                quantity: 1,
                unit: 'forfait',
                price: 0,
                buying_price: 0,
                type: 'service',
            }];

        const items = [...forfaits, ...laborItems, ...materials];
        const notes = [
            `Rapport d'intervention ${formData.report_number || ''} du ${formData.date || ''}`,
            formData.work_done || formData.description || '',
        ].filter(Boolean).join('\n\n').trim();

        navigate('/app/devis/new', {
            state: {
                fromReport: {
                    client_id: formData.client_id,
                    title: formData.title,
                    items,
                    notes,
                },
            },
        });
    };

    return {
        linkedInvoice, linkedInvoiceChecked, sendInvoiceModal, setSendInvoiceModal,
        handleResendInvoice, handleSendReport, issueInvoiceBeforeSend, handleMarkCompleted, handleCreateInvoiceFromReport,
    };
};

