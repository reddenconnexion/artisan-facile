import { CheckCircle, Send, Mail, Paperclip } from 'lucide-react';
import { toast } from 'sonner';
import { sendDocumentEmail, probablySentMessage, sendingLabel, sendsFromOwnAddress } from '../../utils/sendDocumentEmail';

// Modal d'envoi de la facture (automatique à la clôture, ou renvoi) ou du
// rapport seul (kind « report », PDF joint) : SMTP pro, inbox du mode test
// ou repli sur la messagerie (mailto:, sans pièce jointe : le lien du texte
// prend le relais). Affichée seulement quand sendInvoiceModal est renseigné.
const HEADINGS = {
    report: {
        icon: Mail,
        title: 'Envoyer le rapport',
        text: "Le rapport d'intervention part seul, sans facture.",
    },
    invoice: {
        icon: CheckCircle,
        title: 'Rapport terminé !',
        text: "Facture de clôture prête. Envoyez-la au client avec le rapport d'intervention.",
    },
};

export const SendInvoiceModal = ({
    sendInvoiceModal, setSendInvoiceModal, userProfile, isTestMode, captureEmail,
    onBeforeSend,
}) => {
    const isDraftInvoice = sendInvoiceModal.kind !== 'report' && !!sendInvoiceModal.invoice_draft;
    const heading = HEADINGS[sendInvoiceModal.kind] || HEADINGS.invoice;
    const HeadingIcon = heading.icon;
    return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-lg">
            <div className="p-6 space-y-4">
                <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center shrink-0">
                        <HeadingIcon className="w-5 h-5 text-green-600 dark:text-green-400" />
                    </div>
                    <div>
                        <h3 className="font-semibold text-gray-900 dark:text-white text-lg">{heading.title}</h3>
                        <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{heading.text}</p>
                    </div>
                </div>

                <div className="space-y-2">
                    <div>
                        <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">Destinataire</label>
                        <input
                            type="text"
                            value={sendInvoiceModal.email}
                            onChange={e => setSendInvoiceModal(prev => ({ ...prev, email: e.target.value }))}
                            className="mt-1 w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-600 rounded-lg bg-gray-50 dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-ios outline-none"
                        />
                    </div>
                    <div>
                        <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">Objet</label>
                        <input
                            type="text"
                            value={sendInvoiceModal.subject}
                            onChange={e => setSendInvoiceModal(prev => ({ ...prev, subject: e.target.value }))}
                            className="mt-1 w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-600 rounded-lg bg-gray-50 dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-ios outline-none"
                        />
                    </div>
                    <div>
                        <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">Message</label>
                        <textarea
                            rows={7}
                            value={sendInvoiceModal.body}
                            onChange={e => setSendInvoiceModal(prev => ({ ...prev, body: e.target.value }))}
                            className="mt-1 w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-600 rounded-lg bg-gray-50 dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-ios outline-none resize-none"
                        />
                    </div>
                    {(sendInvoiceModal.kind === 'report' || sendInvoiceModal.attachmentName) && (
                        <p className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                            <Paperclip className="w-3.5 h-3.5 flex-shrink-0" />
                            {sendInvoiceModal.attachmentName
                                ? <>Pièce jointe : <span className="font-medium text-gray-700 dark:text-gray-200">{sendInvoiceModal.attachmentName}</span></>
                                : 'PDF trop lourd pour être joint (photos) : le client le télécharge avec le lien du message.'}
                        </p>
                    )}
                </div>

                <div className="flex gap-3 pt-1">
                    <button
                        onClick={() => {
                            if (isDraftInvoice) {
                                toast.info('Facture gardée en brouillon : vous pouvez encore la modifier. Envoyez-la depuis le rapport quand elle est prête.', { duration: 8000 });
                            }
                            setSendInvoiceModal(null);
                        }}
                        className="flex-1 px-4 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                    >
                        {sendInvoiceModal.kind === 'report' ? 'Annuler' : 'Ignorer'}
                    </button>
                    <button
                        onClick={async () => {
                            // Facture en brouillon : émise (numéro légal) juste avant l'envoi.
                            let subject = sendInvoiceModal.subject;
                            if (isDraftInvoice && onBeforeSend) {
                                const issued = await onBeforeSend(sendInvoiceModal);
                                if (issued === false) return;
                                subject = issued?.subject ?? subject;
                            }
                            if (isTestMode) {
                                captureEmail({ email: sendInvoiceModal.email, subject, body: sendInvoiceModal.body });
                                toast.success('📬 Email capturé dans l\'inbox test', { duration: 4000 });
                            } else if (sendInvoiceModal.email) {
                                const sendingToast = toast.loading(sendingLabel(userProfile));
                                const { status, error } = await sendDocumentEmail({
                                    to: sendInvoiceModal.email,
                                    subject,
                                    text: sendInvoiceModal.body,
                                    quote_id: sendInvoiceModal.invoice_id ?? null,
                                    client_id: sendInvoiceModal.client_id ?? null,
                                    ...(sendInvoiceModal.attachments?.length ? { attachments: sendInvoiceModal.attachments } : {}),
                                });
                                toast.dismiss(sendingToast);
                                if (status === 'sent') {
                                    toast.success(`Email envoyé à ${sendInvoiceModal.email}`);
                                } else if (status === 'probably_sent') {
                                    toast.warning(probablySentMessage(sendInvoiceModal.email), { duration: 12000 });
                                } else {
                                    toast.error(error || 'Échec — ouverture du client mail');
                                    const url = `mailto:${sendInvoiceModal.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(sendInvoiceModal.body)}`;
                                    window.location.href = url;
                                }
                            } else {
                                const url = `mailto:${sendInvoiceModal.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(sendInvoiceModal.body)}`;
                                window.location.href = url;
                            }
                            setSendInvoiceModal(null);
                        }}
                        className="flex-1 flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-ios rounded-lg hover:bg-ios-dark transition-colors"
                    >
                        <Send className="w-4 h-4" />
                        {sendsFromOwnAddress(userProfile) ? 'Envoyer depuis mon mail pro' : 'Envoyer'}
                    </button>
                </div>
            </div>
        </div>
    </div>
    );
};
