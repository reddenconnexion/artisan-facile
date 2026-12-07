import { useState, useEffect } from 'react';
import { supabase } from '../utils/supabase';
import { toast } from 'sonner';
import { Calendar, Bell, Check } from 'lucide-react';
import { sendInstallmentReminder } from '../utils/followUpService';
import { useTestMode } from '../context/TestModeContext';
import { formatDate } from '../utils/format';
import { useConfirm } from '../context/ConfirmContext';

const PaymentSchedule = ({ invoiceId, totalAmount, onScheduleChange }) => {
    const { isTestMode, captureEmail } = useTestMode();
    const confirm = useConfirm();
    const [installments, setInstallments] = useState([]);
    const [loading, setLoading] = useState(true);
    // Échéance dont le rappel est en cours d'envoi : évite le double envoi.
    const [remindingId, setRemindingId] = useState(null);
    const [generating, setGenerating] = useState(false);

    useEffect(() => {
        if (invoiceId) {
            fetchInstallments();
        } else {
            setLoading(false);
        }
    }, [invoiceId]);

    const fetchInstallments = async () => {
        try {
            const { data, error } = await supabase
                .from('invoice_installments')
                .select('*, quotes (id, title, client_id, user_id, clients (name, email, civility))')
                .eq('quote_id', invoiceId)
                .order('due_date', { ascending: true });

            if (error) throw error;
            setInstallments(data || []);
            onScheduleChange && onScheduleChange(data || []);
        } catch (error) {
            console.error("Error fetching installments:", error);
            // toast.error("Erreur chargement échéancier");
        } finally {
            setLoading(false);
        }
    };

    const handleRemind = async (inst) => {
        if (remindingId) return;
        if (!inst.quotes?.user_id) {
            toast.error("Rappel impossible : facture introuvable. Rechargez la page.");
            return;
        }
        // L'e-mail part chez le client : on demande avant d'envoyer.
        const clientName = inst.quotes?.clients?.name;
        const already = inst.reminded_count > 0 ? ` (déjà ${inst.reminded_count} rappel${inst.reminded_count > 1 ? 's' : ''} envoyé${inst.reminded_count > 1 ? 's' : ''})` : '';
        const okToSend = await confirm({
            title: `Envoyer un rappel${clientName ? ` à ${clientName}` : ''} ?`,
            message: `Un e-mail de rappel sera envoyé pour l'échéance de ${inst.amount.toFixed(2)} €${already}.`,
            confirmLabel: 'Envoyer le rappel',
        });
        if (!okToSend) return;
        setRemindingId(inst.id);
        try {
            await sendInstallmentReminder(inst, inst.quotes.user_id, isTestMode ? captureEmail : null);
            toast.success("Rappel envoyé par email");
            fetchInstallments(); // Refresh to update reminder count/status
        } catch (e) {
            console.error(e);
            toast.error("Le rappel n'a pas pu être envoyé. Vérifiez la connexion et réessayez.");
        } finally {
            setRemindingId(null);
        }
    };

    const generateSchedule = async (count) => {
        if (generating) return;
        if (!invoiceId) {
            toast.error("Enregistrez d'abord la facture pour créer un échéancier.");
            return;
        }
        if (!totalAmount) {
            toast.error("Le montant de la facture est à 0 € : rien à échelonner.");
            return;
        }
        // Régénérer remplace tout : on prévient, surtout si des échéances sont déjà pointées.
        if (installments.length > 0) {
            const paid = installments.filter(i => i.status === 'paid' || i.status === 'partial').length;
            const detail = paid > 0
                ? ` ${paid} échéance${paid > 1 ? 's' : ''} déjà pointée${paid > 1 ? 's' : ''} (payée ou partielle) ser${paid > 1 ? 'ont' : 'a'} remise${paid > 1 ? 's' : ''} à « En attente ».`
                : '';
            const okToReplace = await confirm({
                title: `Remplacer l'échéancier par ${count} échéances ?`,
                message: `L'échéancier actuel (${installments.length} échéance${installments.length > 1 ? 's' : ''}) sera remplacé.${detail}`,
                confirmLabel: 'Remplacer',
                danger: true,
            });
            if (!okToReplace) return;
        }
        const amountPerInst = totalAmount / count;
        const today = new Date();

        const newInstallments = [];
        for (let i = 0; i < count; i++) {
            const date = new Date(today);
            date.setMonth(date.getMonth() + i);

            newInstallments.push({
                quote_id: invoiceId,
                due_date: date.toISOString().split('T')[0],
                amount: parseFloat(amountPerInst.toFixed(2)),
                amount_paid: 0,
                status: 'pending'
            });
        }

        // Adjust last installment for rounding errors
        const sum = newInstallments.reduce((acc, curr) => acc + curr.amount, 0);
        const diff = totalAmount - sum;
        if (Math.abs(diff) > 0.001) {
            newInstallments[newInstallments.length - 1].amount += diff;
        }

        const previousIds = installments.map(i => i.id);
        setGenerating(true);
        try {
            // On crée d'abord le nouvel échéancier, puis on retire l'ancien :
            // si la création échoue, l'échéancier existant reste intact.
            const { error } = await supabase.from('invoice_installments').insert(newInstallments).select();
            if (error) throw error;

            if (previousIds.length > 0) {
                const { error: deleteError } = await supabase
                    .from('invoice_installments')
                    .delete()
                    .in('id', previousIds);
                if (deleteError) throw deleteError;
            }

            toast.success(`Échéancier en ${count} fois généré`);
        } catch (e) {
            console.error(e);
            toast.error("L'échéancier n'a pas pu être généré. Vérifiez la connexion et réessayez.");
        } finally {
            // Recharge avec les infos client (nécessaires à « Relancer »).
            await fetchInstallments();
            setGenerating(false);
        }
    };

    const updateStatus = async (inst, newStatus) => {
        try {
            const { error } = await supabase
                .from('invoice_installments')
                .update({ status: newStatus })
                .eq('id', inst.id);

            if (error) throw error;
            fetchInstallments();
            return true;
        } catch (e) {
            console.error(e);
            toast.error("Le statut n'a pas pu être mis à jour. Vérifiez la connexion et réessayez.");
            return false;
        }
    };

    // Pointage en un appui, avec retour en arrière possible.
    const markPaid = async (inst) => {
        const previous = inst.status;
        const ok = await updateStatus(inst, 'paid');
        if (!ok) return;
        toast.success(`Échéance de ${inst.amount.toFixed(2)} € marquée payée`, {
            duration: 8000,
            action: { label: 'Annuler', onClick: () => updateStatus(inst, previous) },
        });
    };

    const getStatusColor = (status, date) => {
        if (status === 'paid') return 'text-green-600 bg-green-50 border-green-200';
        if (status === 'partial') return 'text-orange-600 bg-orange-50 border-orange-200';

        const isLate = new Date(date) < new Date() && status !== 'paid';
        if (isLate) return 'text-red-600 bg-red-50 border-red-200';

        return 'text-gray-600 bg-gray-50 border-gray-200';
    };

    if (loading) return <div className="text-sm text-gray-500">Chargement de l'échéancier...</div>;

    return (
        <div className="bg-white border border-gray-200 rounded-lg p-4 mt-4">
            <div className="flex justify-between items-center mb-4">
                <h3 className="font-semibold text-gray-800 flex items-center">
                    <Calendar className="w-4 h-4 mr-2" />
                    Échéancier de paiement
                </h3>
                {invoiceId && (
                    <div className="flex gap-2">
                        {[2, 3, 4].map(count => (
                            <button
                                key={count}
                                type="button"
                                onClick={() => generateSchedule(count)}
                                disabled={generating}
                                aria-label={`Générer un échéancier en ${count} fois`}
                                className="tap-target text-sm font-medium px-3 py-1.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 dark:text-gray-100 rounded-lg disabled:opacity-50"
                            >
                                {count}x
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {installments.length === 0 ? (
                <div className="text-center py-4 text-gray-500 text-sm">
                    Aucun échéancier défini.
                    <br />
                    {invoiceId
                        ? 'Touchez 2x, 3x ou 4x ci-dessus pour le générer automatiquement.'
                        : "Enregistrez d'abord la facture pour pouvoir créer un échéancier."}
                </div>
            ) : (
                <div className="space-y-2">
                    {installments.map((inst, idx) => (
                        <div key={inst.id} className={`flex items-center justify-between p-3 rounded-md border ${getStatusColor(inst.status, inst.due_date)}`}>
                            <div className="flex items-center gap-3">
                                <div className="text-sm font-medium">#{idx + 1}</div>
                                <div className="text-sm">
                                    <div className="font-semibold">{inst.amount.toFixed(2)} €</div>
                                    <div className="text-xs opacity-75">
                                        le {formatDate(inst.due_date)}
                                    </div>
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-2">
                                {(new Date(inst.due_date) < new Date() && inst.status !== 'paid') && (
                                    <button
                                        type="button"
                                        onClick={() => handleRemind(inst)}
                                        disabled={remindingId !== null}
                                        className="tap-target px-3 py-1.5 flex items-center gap-1.5 text-sm font-medium text-red-600 bg-red-100 hover:bg-red-200 rounded-lg border border-red-200 disabled:opacity-50"
                                        title="Envoyer un rappel par email"
                                    >
                                        <Bell className="w-4 h-4" />
                                        {remindingId === inst.id
                                            ? 'Envoi…'
                                            : <>Relancer {inst.reminded_count > 0 && `(${inst.reminded_count})`}</>}
                                    </button>
                                )}
                                {inst.status !== 'paid' && (
                                    <button
                                        type="button"
                                        onClick={() => markPaid(inst)}
                                        className="tap-target px-3 py-1.5 flex items-center gap-1.5 text-sm font-medium text-green-700 bg-green-100 hover:bg-green-200 rounded-lg border border-green-200"
                                    >
                                        <Check className="w-4 h-4" />
                                        Payé
                                    </button>
                                )}
                                <select
                                    value={inst.status}
                                    onChange={(e) => updateStatus(inst, e.target.value)}
                                    aria-label={`Statut de l'échéance ${idx + 1}`}
                                    className="tap-target text-sm border border-current/20 rounded-lg px-2 py-1.5 bg-transparent focus:ring-0 font-medium cursor-pointer"
                                >
                                    <option value="pending">En attente</option>
                                    <option value="paid">Payé</option>
                                    <option value="late">Retard</option>
                                    <option value="partial">Partiel</option>
                                </select>
                            </div>
                        </div>
                    ))}

                    <div className="mt-4 pt-4 border-t border-gray-100 flex justify-between text-sm font-medium">
                        <span>Total planifié :</span>
                        <span>{installments.reduce((sum, i) => sum + i.amount, 0).toFixed(2)} €</span>
                    </div>
                </div>
            )}
        </div>
    );
};

export default PaymentSchedule;
