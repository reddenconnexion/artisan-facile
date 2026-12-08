import { useEffect, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../utils/supabase';
import { toastError } from '../utils/supabaseErrorHandler';
import { formatCurrency } from '../utils/format';
import { carryoverForYear, parseCarryoverAmount, withCarryover } from '../utils/revenueCarryover';

/**
 * Saisie du chiffre d'affaires déjà encaissé dans l'année avant Artisan Facile
 * (un seul montant HT). Il s'ajoute au suivi du plafond micro-entreprise et du
 * seuil de TVA — voir utils/revenueCarryover.js.
 */
const RevenueCarryoverField = ({ profile, userId, year, onSaved }) => {
    const prefs = profile?.ai_preferences;
    const current = carryoverForYear(prefs, year);
    // Lien direct « …/accounting#ca-anterieur » depuis l'accueil du nouvel
    // inscrit : on arrive sur le champ, déjà ouvert.
    const [editing, setEditing] = useState(() => window.location.hash === '#ca-anterieur');
    // null = pas encore modifié : le champ montre le montant enregistré.
    const [draft, setDraft] = useState(null);
    const [saving, setSaving] = useState(false);
    const input = draft ?? (current > 0 ? String(current).replace('.', ',') : '');

    const ready = Boolean(profile);
    useEffect(() => {
        if (ready && window.location.hash === '#ca-anterieur') {
            document.getElementById('ca-anterieur')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }, [ready]);

    const open = () => {
        setDraft(null);
        setEditing(true);
    };

    const amount = parseCarryoverAmount(input);
    const valid = amount !== null;

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!valid || saving || !userId) return;
        setSaving(true);
        const { error } = await supabase
            .from('profiles')
            .update({ ai_preferences: withCarryover(prefs, year, amount) })
            .eq('id', userId);
        setSaving(false);
        if (error) {
            toastError(error, "Le montant n'a pas pu être enregistré.");
            return;
        }
        setEditing(false);
        onSaved?.();
        toast.success(amount > 0
            ? `${formatCurrency(amount)} ajoutés à votre chiffre d'affaires ${year}`
            : `Chiffre d'affaires ${year} : montant repris retiré`);
    };

    if (!profile) return null;

    return (
        <div id="ca-anterieur" className="mb-4 text-sm">
            {!editing && current > 0 && (
                <p className="text-gray-600 dark:text-gray-400">
                    Dont <strong className="text-gray-900 dark:text-white">{formatCurrency(current)}</strong> encaissés
                    avant Artisan Facile.{' '}
                    <button type="button" onClick={open} className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline">
                        <Pencil className="w-3.5 h-3.5" /> Modifier
                    </button>
                </p>
            )}
            {!editing && current === 0 && (
                <button type="button" onClick={open} className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline text-left">
                    <Plus className="w-4 h-4 flex-shrink-0" />
                    Vous avez déjà encaissé du chiffre d'affaires en {year} avant Artisan Facile ? Ajoutez-le
                </button>
            )}
            {editing && (
                <form onSubmit={handleSubmit} className="bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800 rounded-lg p-4">
                    <label htmlFor="revenue-carryover" className="block font-medium text-gray-900 dark:text-white mb-1">
                        Chiffre d'affaires {year} encaissé avant Artisan Facile (hors taxes)
                    </label>
                    <p className="text-gray-600 dark:text-gray-400 mb-3">
                        Le total de ce que vos clients vous ont déjà payé cette année, facturé avec un autre logiciel
                        ou à la main. Il compte pour le plafond micro-entreprise et le seuil de TVA.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                        <div className="relative sm:w-56">
                            <input
                                id="revenue-carryover"
                                type="text"
                                inputMode="decimal"
                                autoFocus
                                value={input}
                                onChange={(e) => setDraft(e.target.value)}
                                placeholder="ex. 12 500"
                                aria-invalid={!valid}
                                className="block w-full pl-3 pr-8 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-blue-500 focus:border-blue-500"
                            />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400">€</span>
                        </div>
                        <button
                            type="submit"
                            disabled={!valid || saving}
                            className="px-4 py-2 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-50"
                        >
                            {saving ? 'Enregistrement…' : 'Enregistrer'}
                        </button>
                        <button type="button" onClick={() => setEditing(false)} className="px-3 py-2 text-gray-600 dark:text-gray-300 hover:underline">
                            Annuler
                        </button>
                    </div>
                    {!valid && (
                        <p className="text-red-600 dark:text-red-400 mt-2" role="alert">
                            Entrez un montant en euros, par exemple 12 500 ou 12 500,50.
                        </p>
                    )}
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                        Ce montant ne s'ajoute pas à vos déclarations URSSAF : celles-ci ne reprennent que ce qui est
                        encaissé ici. Laissez vide pour le retirer.
                    </p>
                </form>
            )}
        </div>
    );
};

export default RevenueCarryoverField;
