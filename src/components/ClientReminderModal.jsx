import { useState, useEffect, useRef } from 'react';
import { X, Mail, Copy, Send, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../utils/supabase';
import { useAuth } from '../context/AuthContext';
import { useTestMode } from '../context/TestModeContext';
import { useUserProfile } from '../hooks/useDataCache';
import { getFollowUpSettings, recordFollowUp } from '../utils/followUpService';
import { buildClientReminder } from '../utils/clientReminder';
import { WORK_STARTED_STAGES } from '../utils/unpaidInvoices';
import { sendDocumentEmail, probablySentMessage } from '../utils/sendDocumentEmail';

const FIELD = 'mt-1 w-full px-3 py-2 text-sm rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white';
const FIELD_LABEL = 'text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase';

/**
 * « Relancer le client » depuis le suivi d'une affaire : mail prêt à partir
 * (devis sans réponse ou facture impayée), à relire avant l'envoi.
 * `onSent` est appelé une fois la relance partie et enregistrée.
 */
const ClientReminderModal = ({ docId, onClose, onSent }) => {
    const { user } = useAuth();
    const { isTestMode, captureEmail } = useTestMode();
    const { data: profile, isLoading: profileLoading } = useUserProfile();

    const [source, setSource] = useState(null); // { doc, steps, hasSchedule }
    const [reminder, setReminder] = useState(null);
    const [sending, setSending] = useState(false);
    const [to, setTo] = useState('');
    const [subject, setSubject] = useState('');
    const [body, setBody] = useState('');

    useEffect(() => {
        let cancelled = false;
        (async () => {
            const { data: doc, error } = await supabase
                .from('quotes')
                .select('*, clients(name, email, phone, siren, tva_intracom, civility)')
                .eq('id', docId)
                .maybeSingle();
            if (cancelled) return;
            if (error || !doc) {
                console.error('Document introuvable pour la relance', error);
                toast.error('Impossible de préparer la relance.');
                onClose();
                return;
            }
            const isInvoice = doc.type === 'invoice';
            const [settings, installments, parent] = await Promise.all([
                isInvoice ? null : getFollowUpSettings(user.id),
                isInvoice ? supabase.from('invoice_installments').select('id').eq('quote_id', doc.id).limit(1) : null,
                isInvoice && doc.parent_id ? supabase.from('quotes').select('work_stage').eq('id', doc.parent_id).maybeSingle() : null,
            ]);
            if (cancelled) return;
            setTo(doc.clients?.email || '');
            setSource({ doc: { ...doc, work_started: WORK_STARTED_STAGES.includes(parent?.data?.work_stage) }, steps: settings?.steps || [], hasSchedule: Boolean(installments?.data?.length) });
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docId]);

    // Rédigé une seule fois, le profil connu (signature, IBAN, modèles) : un
    // rafraîchissement ne doit pas écraser les retouches de l'artisan.
    const draftedRef = useRef(false);
    useEffect(() => {
        if (!source || profileLoading || draftedRef.current) return;
        draftedRef.current = true;
        const draft = buildClientReminder(source.doc, { profile, steps: source.steps, hasSchedule: source.hasSchedule, appUrl: window.location.origin });
        setSubject(draft.subject);
        setBody(draft.body);
        setReminder(draft);
    }, [source, profile, profileLoading]);

    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape' && !sending) onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, sending]);

    const handleSend = async () => {
        const recipient = to.trim();
        if (!recipient) {
            toast.error("Indiquez l'adresse email du client.");
            return;
        }
        setSending(true);
        if (isTestMode) {
            captureEmail({ email: recipient, subject, body });
            toast.success("📬 Relance capturée dans l'inbox test", { duration: 4000 });
        } else {
            const { status, error } = await sendDocumentEmail({
                to: recipient,
                subject,
                text: body,
                quote_id: source.doc.id,
                client_id: source.doc.client_id,
            });
            if (status === 'sent') {
                toast.success(`Relance envoyée à ${recipient}`);
            } else if (status === 'probably_sent') {
                toast.warning(probablySentMessage(recipient), { duration: 12000 });
            } else {
                toast.error(`${error || "Échec de l'envoi direct"} — ouverture du client mail`);
                window.location.href = `mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
            }
        }
        try {
            await recordFollowUp(source.doc, user.id, body, 'email', reminder.count, reminder.crmLabel);
        } catch (err) {
            console.error('Error recording reminder:', err);
            toast.error("La relance n'a pas pu être enregistrée dans l'historique.");
        }
        setSending(false);
        onSent?.();
        onClose();
    };

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(`${subject}\n\n${body}`);
            toast.success('Message copié');
        } catch {
            toast.error('Copie impossible : sélectionnez le texte à la main.');
        }
    };

    return (
        <div
            className="fixed inset-0 z-[70] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => { if (!sending) onClose(); }}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label="Relancer le client"
                className="w-full sm:max-w-lg bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92vh] flex flex-col safe-area-bottom"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-start justify-between gap-3 p-5 pb-3 shrink-0">
                    <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-ios/10 text-ios flex items-center justify-center shrink-0">
                            <Mail className="w-5 h-5" />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Relancer le client</h2>
                            {reminder && (
                                <p className="text-sm text-gray-600 dark:text-gray-300">
                                    {reminder.label}, modifiable avant envoi.{reminder.notice ? ` ${reminder.notice}` : ''}
                                </p>
                            )}
                        </div>
                    </div>
                    <button type="button" onClick={onClose} disabled={sending} className="p-1 -mr-1 text-gray-400" aria-label="Fermer">
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {!reminder ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-sm text-gray-500">
                        <Loader2 className="w-4 h-4 animate-spin" /> Préparation du message…
                    </div>
                ) : (
                    <>
                        <div className="px-5 space-y-3 overflow-y-auto">
                            <label className="block">
                                <span className={FIELD_LABEL}>Pour</span>
                                <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="email du client" className={FIELD} />
                            </label>
                            <label className="block">
                                <span className={FIELD_LABEL}>Objet</span>
                                <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} className={FIELD} />
                            </label>
                            <label className="block">
                                <span className={FIELD_LABEL}>Message</span>
                                <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={11} className={FIELD} />
                            </label>
                        </div>
                        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 p-5 pt-4 shrink-0">
                            <button type="button" onClick={onClose} disabled={sending} className="px-4 py-2.5 text-sm text-gray-600 dark:text-gray-300 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800">
                                Annuler
                            </button>
                            <button type="button" onClick={handleCopy} disabled={sending} className="flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800">
                                <Copy className="w-4 h-4" /> Copier
                            </button>
                            <button type="button" onClick={handleSend} disabled={sending} className="flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-ios rounded-xl disabled:opacity-60">
                                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                                Envoyer la relance
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

export default ClientReminderModal;
