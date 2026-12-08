import { useEffect, useState } from 'react';
import { Hash, Lock, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../components/ui';
import { supabase } from '../../utils/supabase';
import { toastError } from '../../utils/supabaseErrorHandler';

/**
 * Reprise de la numérotation des factures : l'artisan qui arrive d'un autre
 * logiciel en cours d'année indique le numéro de sa dernière facture, et la
 * série continue à la suite (dernière = 147 → prochaine = FAC-AAAA-0148).
 *
 * Modifiable tant qu'aucune facture n'a été émise ici cette année ; ensuite la
 * série est en route et le réglage devient une simple information. La règle
 * est appliquée côté base (set_invoice_numbering_start), pas seulement ici.
 */
const formatNext = (year, last) => `FAC-${year}-${String(last + 1).padStart(4, '0')}`;

const InvoiceNumberingSection = () => {
    const [state, setState] = useState(null); // { year, last_number, next_number, locked }
    const [input, setInput] = useState('');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let cancelled = false;
        supabase.rpc('get_invoice_numbering_state').then(({ data, error }) => {
            if (cancelled) return;
            if (error) {
                // Sans réponse (hors ligne…), la section reste masquée plutôt
                // que d'afficher un réglage qu'on ne peut pas lire.
                console.error('Invoice numbering: state unavailable', error);
                return;
            }
            setState(data);
            setInput(data.last_number > 0 ? String(data.last_number) : '');
        });
        return () => { cancelled = true; };
    }, []);

    // Lien direct « …/settings?tab=envoi#numerotation » : la section n'existe
    // qu'une fois son état chargé, le navigateur ne peut donc pas y défiler seul.
    const loaded = state !== null;
    useEffect(() => {
        if (loaded && window.location.hash === '#numerotation') {
            document.getElementById('numerotation')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }, [loaded]);

    if (!state) return null;

    const value = input.trim() === '' ? 0 : Number(input);
    const valid = Number.isInteger(value) && value >= 0 && value <= 9998;
    const changed = valid && value !== state.last_number;

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!changed || saving) return;
        setSaving(true);
        const { data, error } = await supabase.rpc('set_invoice_numbering_start', { p_last_number: value });
        setSaving(false);
        if (error) {
            toastError(error, "La numérotation n'a pas pu être enregistrée.");
            // La série a pu démarrer entre-temps (facture émise sur un autre appareil).
            const refreshed = await supabase.rpc('get_invoice_numbering_state');
            if (refreshed.data) setState(refreshed.data);
            return;
        }
        setState(data);
        toast.success(`Votre prochaine facture portera le numéro ${data.next_number}`);
    };

    return (
        <div id="numerotation" className="mt-8 bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 overflow-hidden">
            <div className="p-8">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1 flex items-center">
                    <Hash className="w-5 h-5 mr-2 text-blue-600" />
                    Numérotation des factures
                </h3>

                {state.locked ? (
                    <>
                        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                            Vos factures {state.year} sont numérotées à la suite, sans trou ni doublon.
                        </p>
                        <div className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-800/60 rounded-lg px-3 py-2 max-w-lg">
                            <Lock className="w-4 h-4 mt-0.5 flex-shrink-0 text-gray-400" />
                            <span>
                                Prochaine facture : <strong>{state.next_number}</strong>. La série {state.year} a commencé :
                                son point de départ ne se modifie plus.
                            </span>
                        </div>
                    </>
                ) : (
                    <>
                        <p className="text-sm text-gray-500 dark:text-gray-400 mb-5">
                            Vous avez déjà fait des factures en {state.year} avec un autre logiciel ? Indiquez le numéro
                            de la dernière : Artisan Facile continue à la suite, sans refaire un numéro déjà utilisé.
                            Sinon, laissez vide — la première facture portera le numéro 1.
                        </p>
                        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3 max-w-lg">
                            <div className="flex-1">
                                <label htmlFor="invoice-last-number" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                                    Numéro de votre dernière facture {state.year}
                                </label>
                                <input
                                    id="invoice-last-number"
                                    type="number"
                                    inputMode="numeric"
                                    min="0"
                                    max="9998"
                                    step="1"
                                    value={input}
                                    onChange={(e) => setInput(e.target.value)}
                                    placeholder="ex. 147"
                                    className="block w-full px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-blue-500 focus:border-blue-500"
                                />
                            </div>
                            <div className="flex items-end">
                                <Button type="submit" disabled={!changed || saving}>
                                    <Save className="w-4 h-4" />
                                    {saving ? 'Enregistrement…' : 'Enregistrer'}
                                </Button>
                            </div>
                        </form>
                        <p className="text-sm text-gray-700 dark:text-gray-300 mt-3" aria-live="polite">
                            {valid
                                ? <>Prochaine facture : <strong>{formatNext(state.year, value)}</strong></>
                                : <span className="text-red-600 dark:text-red-400">Entrez un nombre entier entre 0 et 9998.</span>}
                        </p>
                        <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                            Seul le chiffre compte : si votre dernière facture est « F-2026-147 », entrez 147.
                            Ce réglage se fige dès la première facture émise ici.
                        </p>
                    </>
                )}
            </div>
        </div>
    );
};

export default InvoiceNumberingSection;
