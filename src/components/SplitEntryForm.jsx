import { useMemo, useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../utils/supabase';
import {
    formatHours, groupBySameClient, parseHoursInput, splitEntry, WORK_BLOCKS,
} from '../utils/timeTracking';

const FIELD_CLASS = 'w-full bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl px-3 py-3 text-base text-gray-900 dark:text-white';
const LABEL_CLASS = 'block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1';

const ERRORS = {
    invalid: 'Choisissez un devis et des heures valides (ex : 1,5 ou 1h30) pour chaque ligne.',
    duplicate: 'Le même devis apparaît deux fois avec le même bloc de travaux : regroupez les heures.',
    too_much: 'Il doit rester des heures sur le devis de départ. Pour tout déplacer, changez plutôt son chantier.',
};

let nextKey = 0;
const emptyPart = () => ({ key: nextKey++, quoteId: '', hours: '', workBlock: '' });

/**
 * Répartition après coup d'un pointage entre plusieurs devis, quand on a oublié
 * de changer de chantier. On saisit seulement les heures à déplacer : le reste
 * demeure sur le devis de départ, donc le total de la journée ne change pas.
 *
 * @param {object} entry - ligne `task_tracking` à répartir
 * @param {object[]} quotes - devis signés, terminés compris
 * @param {Record<number,string>} labels - libellé par id de devis
 */
const SplitEntryForm = ({ entry, quotes, labels, userId, onSaved, onCancel }) => {
    const [parts, setParts] = useState(() => [emptyPart()]);
    const [saving, setSaving] = useState(false);

    const { sameClient, others } = useMemo(() => {
        const current = quotes.find(q => q.id === entry.quote_id) || { id: entry.quote_id };
        const groups = groupBySameClient(quotes, current);
        // Chez un autre client, seuls les chantiers encore ouverts sont utiles.
        return {
            sameClient: groups.sameClient,
            others: groups.others.filter(q => q.status === 'accepted' && q.work_stage !== 'completed'),
        };
    }, [quotes, entry.quote_id]);

    const sourceLabel = entry.quote_id != null
        ? (labels[entry.quote_id] || `Devis #${entry.quote_id}`)
        : 'Sans chantier';

    const result = splitEntry(entry, parts.map(p => ({ ...p, hours: parseHoursInput(p.hours) })));

    const update = (key, field, value) =>
        setParts(prev => prev.map(p => (p.key === key ? { ...p, [field]: value } : p)));

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (saving) return;
        if (result.error) {
            toast.error(ERRORS[result.error]);
            return;
        }
        setSaving(true);
        try {
            const { data: inserted, error } = await supabase.from('task_tracking')
                .insert(result.added.map(row => ({ ...row, user_id: userId })))
                .select('id');
            if (error) throw error;
            const { data: updated, error: updateError } = await supabase.from('task_tracking')
                .update({ hours_spent: result.remaining, reconstructed: true })
                .eq('id', entry.id)
                .select('id');
            if (updateError || !updated?.length) {
                // Le pointage de départ n'a pas été réduit : on retire les
                // nouvelles lignes pour ne pas compter ces heures deux fois.
                const { error: undoError } = await supabase.from('task_tracking')
                    .delete().in('id', inserted.map(r => r.id));
                if (undoError) {
                    console.error('Erreur annulation répartition:', undoError);
                    toast.error('Répartition incomplète : des heures sont comptées en double, vérifiez cette journée.', { duration: 15000 });
                    onSaved();
                    return;
                }
                throw updateError || new Error('Pointage introuvable');
            }
            toast.success('Heures réparties');
            onSaved();
        } catch (err) {
            console.error('Erreur répartition pointage:', err);
            toast.error('Impossible de répartir ces heures. Rien n\'a été modifié.');
        } finally {
            setSaving(false);
        }
    };

    const options = (list) => list.map(q => (
        <option key={q.id} value={q.id}>{labels[q.id] || `Devis #${q.id}`}</option>
    ));

    return (
        <form onSubmit={handleSubmit} className="mt-4 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-5 space-y-4">
            <div>
                <p className="text-sm font-bold text-gray-900 dark:text-white">
                    Répartir {formatHours(entry.hours_spent)} entre plusieurs devis
                </p>
                <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
                    Indiquez les heures passées sur les autres devis. Elles seront signalées comme reconstituées de mémoire.
                </p>
            </div>

            {parts.map((p, i) => (
                <div key={p.key} className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_1.5fr_auto] gap-3 sm:items-end pt-4 border-t border-gray-100 dark:border-gray-700">
                    <div>
                        <label htmlFor={`split-quote-${p.key}`} className={LABEL_CLASS}>Autre devis</label>
                        <select
                            id={`split-quote-${p.key}`} required value={p.quoteId}
                            onChange={(e) => update(p.key, 'quoteId', e.target.value)}
                            className={FIELD_CLASS}
                        >
                            <option value="">Choisir un devis</option>
                            {sameClient.length > 0 && <optgroup label="Même client">{options(sameClient)}</optgroup>}
                            {others.length > 0 && <optgroup label="Autres chantiers">{options(others)}</optgroup>}
                        </select>
                    </div>
                    <div>
                        <label htmlFor={`split-hours-${p.key}`} className={LABEL_CLASS}>Heures</label>
                        <input
                            id={`split-hours-${p.key}`} type="text" inputMode="decimal" required
                            placeholder="Ex : 1,5 ou 1h30" value={p.hours}
                            onChange={(e) => update(p.key, 'hours', e.target.value)}
                            className={FIELD_CLASS}
                        />
                    </div>
                    <div>
                        <label htmlFor={`split-block-${p.key}`} className={LABEL_CLASS}>Bloc de travaux</label>
                        <select
                            id={`split-block-${p.key}`} value={p.workBlock}
                            onChange={(e) => update(p.key, 'workBlock', e.target.value)}
                            className={FIELD_CLASS}
                        >
                            <option value="">Non précisé</option>
                            {WORK_BLOCKS.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
                        </select>
                    </div>
                    {parts.length > 1 && (
                        <button
                            type="button"
                            onClick={() => setParts(prev => prev.filter(x => x.key !== p.key))}
                            className="min-h-[48px] px-3 flex items-center justify-center gap-2 text-sm text-gray-600 dark:text-gray-300 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700"
                            aria-label={`Retirer la ligne ${i + 1}`}
                        >
                            <X className="w-4 h-4" /> <span className="sm:hidden">Retirer</span>
                        </button>
                    )}
                </div>
            ))}

            <button
                type="button" onClick={() => setParts(prev => [...prev, emptyPart()])}
                className="min-h-[44px] flex items-center gap-2 text-sm font-semibold text-blue-600 dark:text-blue-400"
            >
                <Plus className="w-4 h-4" /> Ajouter un devis
            </button>

            <p className={`text-sm rounded-xl px-3 py-3 ${result.remaining > 0
                ? 'bg-gray-50 dark:bg-gray-900 text-gray-700 dark:text-gray-300'
                : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400'}`}
            >
                {result.remaining > 0
                    ? <>Reste <strong className="tabular-nums">{formatHours(result.remaining)}</strong> sur {sourceLabel}</>
                    : ERRORS.too_much}
            </p>

            <div className="flex gap-2 sm:justify-end">
                <button
                    type="button" onClick={onCancel}
                    className="flex-1 sm:flex-none min-h-[48px] px-4 text-sm font-medium text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700"
                >
                    Annuler
                </button>
                <button
                    type="submit" disabled={saving}
                    className="flex-1 sm:flex-none min-h-[48px] justify-center flex items-center gap-2 bg-blue-600 text-white text-sm font-bold px-5 rounded-xl hover:bg-blue-700 disabled:opacity-60"
                >
                    {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                    Répartir
                </button>
            </div>
        </form>
    );
};

export default SplitEntryForm;
