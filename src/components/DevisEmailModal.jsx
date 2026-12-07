import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Mail, Send, Copy, FileText, Loader2, X, ExternalLink, Paperclip, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import { generateDevisPDF } from '../utils/pdfGenerator';
import { clientFacingItems } from '../utils/clientView';
import { isIosLikeDevice, renderPdfBlobToPageImages } from '../utils/pdfPageImages';
import { formatBytes } from '../utils/storageQuota';
import { sendsFromOwnAddress } from '../utils/sendDocumentEmail';

// Boutons du pied de fenêtre : l'action principale est en couleur, la
// seconde en contour. Sur téléphone (colonne inversée), le dernier bouton
// rendu est en haut ; sur ordinateur il est à droite.
const PRIMARY_ACTION_CLASS = 'px-4 py-2 bg-blue-600 text-white hover:bg-blue-700 rounded-lg flex items-center justify-center';
const SECONDARY_ACTION_CLASS = 'px-4 py-2 border border-blue-600 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg flex items-center justify-center';

// Limites alignées sur celles de l'edge function `send-document-email`
// (voir supabase/functions/send-document-email/index.ts).
const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENTS_TOTAL_BYTES = 8 * 1024 * 1024; // 8 Mo

/**
 * Modal de prévisualisation avant envoi d'un devis/facture par email.
 * Gère en interne la génération du PDF d'aperçu et les onglets mobile.
 *
 * Props:
 *   preview    { email, rawSubject, rawBody } | null — null = fermé
 *   onClose    () => void
 *   onConfirm  (subject: string, body: string, email: string, attachments: File[], options?: { channel: 'share', shareText: string }) => void
 *   formData   objet courant du formulaire
 *   clients    liste des clients chargés
 *   userProfile profil de l'artisan
 *   quoteId    id du devis (string | undefined)
 *   isEditing  boolean
 *   totals     { subtotal, tva, total }
 */
const DevisEmailModal = ({ preview, onClose, onConfirm, formData, clients, userProfile, quoteId, isEditing, totals }) => {
    const [localPreview, setLocalPreview] = useState(null);
    const [pdfUrl, setPdfUrl] = useState(null);
    // Pages du PDF rendues en images : seul affichage fiable sur mobile/iOS,
    // où une <iframe> sur un blob PDF reste blanche (ou ne montre que la 1re page).
    const [pdfPageImages, setPdfPageImages] = useState([]);
    const [pdfLoading, setPdfLoading] = useState(false);
    const [activeTab, setActiveTab] = useState('pdf');
    const [attachments, setAttachments] = useState([]);
    const isIOS = isIosLikeDevice();
    // L'envoi direct passe toujours par le serveur (SMTP pro de l'artisan, ou
    // adresse de l'appli à son nom) : les pièces jointes partent dans les deux cas.
    const ownAddress = sendsFromOwnAddress(userProfile);

    // Synchronise l'état local quand le parent ouvre/ferme la modal
    useEffect(() => {
        if (preview) {
            setLocalPreview({ ...preview });
            setActiveTab('pdf');
            // Pièces jointes préparées (ex. le rapport d'intervention d'une facture)
            setAttachments(preview.attachments || []);
        } else {
            setLocalPreview(null);
        }
    }, [preview]);

    const handleAttachmentChange = (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = ''; // permet de resélectionner le même fichier
        if (files.length === 0) return;

        setAttachments(prev => {
            const next = [...prev, ...files];
            if (next.length > MAX_ATTACHMENTS) {
                toast.error(`Maximum ${MAX_ATTACHMENTS} pièces jointes`);
                return prev;
            }
            const totalSize = next.reduce((sum, f) => sum + f.size, 0);
            if (totalSize > MAX_ATTACHMENTS_TOTAL_BYTES) {
                toast.error(`Pièces jointes trop volumineuses (${formatBytes(MAX_ATTACHMENTS_TOTAL_BYTES)} maximum au total)`);
                return prev;
            }
            return next;
        });
    };

    const removeAttachment = (index) => {
        setAttachments(prev => prev.filter((_, i) => i !== index));
    };

    // Génère la prévisualisation PDF dès que la modal s'ouvre
    useEffect(() => {
        if (!localPreview || !userProfile) return;

        const selectedClient = clients.find(
            c => c.id?.toString() === formData.client_id?.toString()
        );
        if (!selectedClient) return;

        let cancelled = false;
        let blobUrl = null;
        let pageBlobUrls = [];
        setPdfLoading(true);
        setPdfUrl(null);
        setPdfPageImages([]);

        const { subtotal, tva, total } = totals;
        const devisData = {
            id: isEditing ? quoteId : 'PROVISOIRE',
            ...formData,
            items: formData.items.map(i => ({
                ...i,
                quantity: parseFloat(i.quantity) || 0,
                price: parseFloat(i.price) || 0,
            })),
            total_ht: subtotal,
            total_tva: tva,
            total_ttc: total,
            include_tva: formData.include_tva,
            has_material_deposit: formData.has_material_deposit,
            amendment_details: formData.amendment_details || {},
        };

        // En « poste global », l'aperçu montre exactement la version fusionnée
        // par le serveur (comme le lien public), pas le détail local.
        const renderPreview = async () => {
            const items = formData.client_display_mode === 'poste_global'
                ? await clientFacingItems(devisData.items, 'poste_global')
                : devisData.items;
            return generateDevisPDF(
                { ...devisData, items },
                selectedClient, userProfile, formData.type === 'invoice', 'blob', localPreview.lang || 'fr',
            );
        };

        renderPreview()
            .then(async pdfBlob => {
                if (cancelled) return;
                blobUrl = URL.createObjectURL(pdfBlob);
                setPdfUrl(blobUrl);
                // Rendu image pour mobile/iOS — en cas d'échec, l'iframe et le
                // bouton « Ouvrir le PDF » restent disponibles.
                try {
                    const urls = await renderPdfBlobToPageImages(pdfBlob, () => cancelled);
                    if (cancelled) return;
                    pageBlobUrls = urls;
                    setPdfPageImages(urls);
                } catch (renderErr) {
                    console.error('Email PDF page rendering failed:', renderErr);
                }
            })
            .catch(err => {
                if (!cancelled) {
                    console.error('Email PDF preview error:', err);
                    toast.error('Impossible de générer la prévisualisation PDF');
                }
            })
            .finally(() => { if (!cancelled) setPdfLoading(false); });

        return () => {
            cancelled = true;
            if (blobUrl?.startsWith('blob:')) URL.revokeObjectURL(blobUrl);
            pageBlobUrls.forEach(u => URL.revokeObjectURL(u));
            setPdfUrl(null);
            setPdfPageImages([]);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [localPreview?.email, localPreview?.lang, formData.client_id, isEditing, quoteId, userProfile?.id, totals.subtotal, totals.tva, totals.total]);

    // `preview` repasse à null (envoi confirmé, Annuler) un rendu avant que
    // l'effet ne vide `localPreview` : on ferme dès ce rendu-là.
    if (!preview || !localPreview) return null;

    return createPortal(
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center sm:p-4 z-50">
            <div className="bg-white dark:bg-gray-900 rounded-t-xl sm:rounded-xl shadow-xl w-full max-w-5xl flex flex-col h-[95vh] sm:h-[90vh]">
                {/* Header */}
                <div className="flex items-center justify-between p-4 border-b border-gray-100 dark:border-gray-800 flex-shrink-0">
                    <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center">
                        <Mail className="w-5 h-5 mr-2 text-blue-600" />
                        Vérifiez avant d'envoyer
                    </h3>
                    <button onClick={onClose} className="p-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full">
                        <X className="w-5 h-5 text-gray-500 dark:text-gray-400" />
                    </button>
                </div>

                {/* Onglets mobile */}
                <div className="md:hidden flex border-b border-gray-100 dark:border-gray-800 flex-shrink-0">
                    <button
                        type="button"
                        onClick={() => setActiveTab('pdf')}
                        className={`flex-1 py-2.5 text-sm font-medium ${activeTab === 'pdf' ? 'text-blue-700 dark:text-blue-300 border-b-2 border-blue-600' : 'text-gray-500 dark:text-gray-400'}`}
                    >
                        Aperçu du PDF
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('email')}
                        className={`flex-1 py-2.5 text-sm font-medium ${activeTab === 'email' ? 'text-blue-700 dark:text-blue-300 border-b-2 border-blue-600' : 'text-gray-500 dark:text-gray-400'}`}
                    >
                        Email
                    </button>
                </div>

                {/* Corps : 2 panneaux desktop, 1 selon onglet mobile */}
                <div className="flex-1 min-h-0 flex flex-col md:flex-row">
                    {/* Panneau PDF — min-h-0 indispensable : sans lui, ce flex item
                        grandit à la hauteur des images et le défilement interne
                        ne s'active jamais sur mobile. */}
                    <div className={`flex-1 min-w-0 min-h-0 bg-gray-100 dark:bg-gray-800 border-b md:border-b-0 md:border-r border-gray-200 dark:border-gray-700 ${activeTab === 'pdf' ? 'flex' : 'hidden md:flex'} flex-col`}>
                        {pdfLoading ? (
                            <div className="flex-1 flex flex-col items-center justify-center text-gray-400 dark:text-gray-500 gap-3">
                                <Loader2 className="w-7 h-7 animate-spin" />
                                <p className="text-sm">Génération de l'aperçu PDF…</p>
                            </div>
                        ) : pdfUrl ? (
                            <>
                                {/* Desktop (hors iOS) : iframe native, zoom et pagination du navigateur */}
                                {!isIOS && (
                                    <iframe src={pdfUrl} title="Aperçu PDF" className="hidden md:block flex-1 w-full border-0 bg-white" />
                                )}
                                {/* Mobile / iOS : pages rendues en images (l'iframe reste blanche) */}
                                <div className={`${isIOS ? 'flex' : 'md:hidden flex'} flex-1 min-h-0 flex-col overflow-y-auto overscroll-contain p-3 gap-3`}>
                                    {pdfPageImages.length > 0 ? (
                                        pdfPageImages.map((src, i) => (
                                            <img
                                                key={src}
                                                src={src}
                                                alt={`Page ${i + 1} du PDF`}
                                                className="w-full h-auto rounded shadow-sm bg-white"
                                            />
                                        ))
                                    ) : (
                                        <div className="flex-1 flex flex-col items-center justify-center text-gray-400 dark:text-gray-500 gap-3 px-6 text-center">
                                            <FileText className="w-7 h-7" />
                                            <p className="text-sm">L'aperçu intégré n'est pas disponible sur cet appareil.</p>
                                            <button
                                                type="button"
                                                onClick={() => window.open(pdfUrl, '_blank', 'noopener')}
                                                className="inline-flex items-center gap-2 px-4 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800"
                                            >
                                                <ExternalLink className="w-4 h-4" />
                                                Ouvrir le PDF
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </>
                        ) : (
                            <div className="flex-1 flex flex-col items-center justify-center text-gray-400 dark:text-gray-500 gap-2 px-6 text-center">
                                <FileText className="w-7 h-7" />
                                <p className="text-sm">Aperçu indisponible — vous pouvez quand même envoyer.</p>
                            </div>
                        )}
                    </div>

                    {/* Panneau Email — même contrainte : flex-1/min-h-0 sur mobile
                        pour que le panneau défile au lieu de déborder de la modale. */}
                    <div className={`flex-1 min-h-0 md:flex-none md:w-96 flex-shrink-0 ${activeTab === 'email' ? 'flex' : 'hidden md:flex'} flex-col overflow-y-auto overscroll-contain`}>
                        <div className="p-4 space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Pour</label>
                                <input
                                    type="email"
                                    value={localPreview.email}
                                    onChange={e => setLocalPreview(p => ({ ...p, email: e.target.value }))}
                                    placeholder="destinataire@email.fr"
                                    className="block w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-gray-100 text-sm focus:ring-blue-500 focus:border-blue-500"
                                />
                                {!localPreview.email?.trim() && (
                                    <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">
                                        Ce client n'a pas d'adresse email : saisissez-la ici, ou utilisez « Partager (SMS, WhatsApp…) ».
                                    </p>
                                )}
                                <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                                    Pré-rempli avec l'email du client. Modifiable (ex&nbsp;: tuteur, mandataire, comptable).
                                </p>
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Objet</label>
                                <div className="flex gap-2">
                                    <input
                                        type="text"
                                        value={localPreview.rawSubject}
                                        onChange={e => setLocalPreview(p => ({ ...p, rawSubject: e.target.value }))}
                                        className="block w-full px-3 py-2 border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-blue-500 focus:border-blue-500 text-sm"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => { navigator.clipboard.writeText(localPreview.rawSubject); toast.success('Objet copié !'); }}
                                        className="px-3 py-2 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-lg flex-shrink-0"
                                        title="Copier l'objet"
                                    >
                                        <Copy className="w-5 h-5" />
                                    </button>
                                </div>
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Message</label>
                                <div className="relative">
                                    <textarea
                                        rows={10}
                                        value={localPreview.rawBody}
                                        onChange={e => setLocalPreview(p => ({ ...p, rawBody: e.target.value }))}
                                        className="block w-full px-3 py-2 border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-blue-500 focus:border-blue-500 font-mono text-xs"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => { navigator.clipboard.writeText(localPreview.rawBody); toast.success('Message copié !'); }}
                                        className="absolute top-2 right-2 p-1.5 bg-white/80 dark:bg-gray-900/80 hover:bg-white dark:hover:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-gray-500 dark:text-gray-400 hover:text-blue-600 shadow-sm transition-colors"
                                        title="Copier le message"
                                    >
                                        <Copy className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                                    Document joint
                                </label>
                                <label
                                    className="flex items-center justify-center gap-2 w-full px-3 py-2 border border-dashed rounded-lg text-sm border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer"
                                >
                                    <Paperclip className="w-4 h-4" />
                                    Joindre un document
                                    <input
                                        type="file"
                                        multiple
                                        onChange={handleAttachmentChange}
                                        className="hidden"
                                    />
                                </label>
                                {attachments.length > 0 && (
                                    <ul className="mt-2 space-y-1">
                                        {attachments.map((file, i) => (
                                            <li key={`${file.name}-${i}`} className="flex items-center justify-between gap-2 px-2 py-1.5 bg-gray-50 dark:bg-gray-800 rounded text-xs text-gray-600 dark:text-gray-300">
                                                <span className="truncate">{file.name} <span className="text-gray-400 dark:text-gray-500">({formatBytes(file.size)})</span></span>
                                                <button
                                                    type="button"
                                                    onClick={() => removeAttachment(i)}
                                                    className="p-0.5 text-gray-400 hover:text-red-600 dark:hover:text-red-400 flex-shrink-0"
                                                    title="Retirer cette pièce jointe"
                                                >
                                                    <X className="w-3.5 h-3.5" />
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                                {!ownAddress && (
                                    <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                                        Le mail part de l'adresse de l'appli à votre nom ; les réponses du client arrivent dans votre boîte mail.
                                    </p>
                                )}
                            </div>
                            <p className="text-xs text-gray-400 dark:text-gray-500 leading-relaxed">
                                Le PDF affiché à gauche est exactement celui que recevra le client.
                                Vérifiez le montant, l'adresse et les coordonnées avant l'envoi.
                            </p>
                        </div>
                    </div>
                </div>

                {/* Footer */}
                <div className="p-4 border-t border-gray-100 dark:border-gray-800 flex flex-col-reverse sm:flex-row sm:justify-end gap-3 flex-shrink-0">
                    <button type="button" onClick={onClose} className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg">
                        Annuler
                    </button>
                    {/* Partage par SMS / WhatsApp… : message court avec le lien,
                        même suivi qu'un envoi par email (passage en « envoyé »).
                        Quand l'appareil sait partager (téléphone), c'est le
                        geste naturel de l'artisan : le partage devient l'action
                        principale et passe en tête ; sinon l'email reste
                        l'action principale. Un seul envoi réel sur onze mois :
                        les devis partaient hors de l'appli, sans suivi. */}
                    {(() => {
                        const canShare = !!localPreview.shareText && localPreview.kind !== 'withdrawal';
                        const nativeShare = canShare && typeof navigator !== 'undefined' && !!navigator.share;
                        const shareButton = canShare && (
                            <button
                                key="share"
                                type="button"
                                onClick={() => onConfirm(localPreview.rawSubject, localPreview.rawBody, localPreview.email, [], { channel: 'share', shareText: localPreview.shareText })}
                                className={nativeShare ? PRIMARY_ACTION_CLASS : SECONDARY_ACTION_CLASS}
                                title="Envoie le lien de signature par SMS, WhatsApp ou une autre application"
                            >
                                <Share2 className="w-4 h-4 mr-2" />
                                {nativeShare ? 'Partager le lien (SMS, WhatsApp…)' : 'Partager (SMS, WhatsApp…)'}
                            </button>
                        );
                        const emailButton = (
                            <button
                                key="email"
                                type="button"
                                onClick={() => onConfirm(localPreview.rawSubject, localPreview.rawBody, localPreview.email, attachments)}
                                className={nativeShare ? SECONDARY_ACTION_CLASS : PRIMARY_ACTION_CLASS}
                                title={ownAddress ? `Envoi direct depuis ${userProfile.smtp_config.from_email}` : "Envoi direct à votre nom ; les réponses arrivent chez vous"}
                            >
                                <Send className="w-4 h-4 mr-2" />
                                {ownAddress ? 'Envoyer depuis mon mail pro' : 'Envoyer par email'}
                            </button>
                        );
                        return nativeShare ? [emailButton, shareButton] : [shareButton, emailButton];
                    })()}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default DevisEmailModal;
