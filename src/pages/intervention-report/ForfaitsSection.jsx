import { useMemo, useRef, useState } from 'react';
import { Plus, Trash2, Tag, Search, AlertTriangle } from 'lucide-react';
import { usePriceLibrary } from '../../hooks/useDataCache';
import { splitReportLines, searchForfaitPresets, linesTotal } from '../../utils/reportForfaits';
import { formatCurrency } from '../../utils/format';

const fieldClass = 'px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white rounded-lg text-sm focus:ring-2 focus:ring-ios focus:border-transparent';

// Forfaits de l'intervention (dépannage, déplacement, mise en service…) :
// pris dans la bibliothèque de prix ou saisis à la main. Ils passent en
// main-d'œuvre sur la facture, séparés du matériel.
export const ForfaitsSection = ({
    formData, userProfile, addForfait, updateMaterial, removeMaterial,
}) => {
    const { data: library = [] } = usePriceLibrary();
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const boxRef = useRef(null);

    const { forfaits } = splitReportLines(formData.materials_used);
    const total = linesTotal(forfaits);
    const presets = useMemo(() => searchForfaitPresets(library, query), [library, query]);

    const pick = (item) => {
        addForfait(item ? { description: item.description, unit: item.unit, price: item.price } : undefined);
        setQuery('');
        setOpen(false);
    };

    // Heures + taux horaire : la facture ajoutera aussi une ligne d'heures.
    const hours = parseFloat(formData.duration_hours);
    const hourlyRate = parseFloat(userProfile?.ai_hourly_rate);
    const alsoBillsHours = forfaits.some(f => (f.description || '').trim()) && hours > 0 && hourlyRate > 0;

    return (
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-6 space-y-4">
            <div className="flex items-center justify-between">
                <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                    <Tag className="w-5 h-5 text-blue-500" />
                    Forfaits
                </h2>
                <button
                    type="button"
                    onClick={() => pick()}
                    className="flex items-center gap-1 px-3 py-1.5 text-sm text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors"
                >
                    <Plus className="w-4 h-4" />
                    Ligne libre
                </button>
            </div>

            {/* Recherche dans la bibliothèque de prix */}
            <div
                ref={boxRef}
                className="relative"
                onBlur={(e) => { if (!boxRef.current?.contains(e.relatedTarget)) setOpen(false); }}
            >
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                <input
                    type="text"
                    value={query}
                    onChange={e => { setQuery(e.target.value); setOpen(true); }}
                    onFocus={() => setOpen(true)}
                    onKeyDown={e => {
                        if (e.key === 'Escape') setOpen(false);
                        if (e.key === 'Enter' && presets[0]) { e.preventDefault(); pick(presets[0]); }
                    }}
                    placeholder="Chercher un forfait dans ma bibliothèque (déplacement, dépannage…)"
                    aria-label="Chercher un forfait dans la bibliothèque de prix"
                    className={`w-full pl-9 ${fieldClass}`}
                />
                {open && (
                    <ul className="absolute z-20 w-full mt-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg shadow-lg max-h-72 overflow-y-auto">
                        {presets.length === 0 ? (
                            <li className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
                                {query.trim() ? 'Aucun forfait trouvé : ajoutez une ligne libre.' : 'Aucun forfait dans la bibliothèque de prix.'}
                            </li>
                        ) : presets.map(item => (
                            <li key={item.id ?? `${item.description}-${item.price}`}>
                                <button
                                    type="button"
                                    onMouseDown={e => e.preventDefault()}
                                    onClick={() => pick(item)}
                                    className="w-full flex items-start justify-between gap-3 px-3 py-2 text-left text-sm text-gray-900 dark:text-white hover:bg-blue-50 dark:hover:bg-blue-900/30"
                                >
                                    <span className="line-clamp-2">{item.description}</span>
                                    <span className="flex-shrink-0 font-medium text-gray-600 dark:text-gray-300 whitespace-nowrap">
                                        {formatCurrency(Number(item.price) || 0)}
                                        <span className="text-xs font-normal text-gray-400"> / {item.unit || 'forfait'}</span>
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            {forfaits.length === 0 ? (
                <p className="text-sm text-gray-400 dark:text-gray-500 italic">
                    Aucun forfait. Ils seront facturés en main-d'œuvre, séparés du matériel.
                </p>
            ) : (
                <div className="space-y-2">
                    <div className="hidden md:grid grid-cols-12 gap-2 text-xs font-medium text-gray-500 dark:text-gray-400 px-2">
                        <span className="col-span-7">Désignation</span>
                        <span className="col-span-2">Qté</span>
                        <span className="col-span-2">P.U. (€)</span>
                        <span className="col-span-1"></span>
                    </div>
                    {forfaits.map(f => (
                        <div key={f.id} className="grid grid-cols-12 gap-2 items-center">
                            <input
                                type="text"
                                value={f.description}
                                onChange={e => updateMaterial(f.id, 'description', e.target.value)}
                                placeholder="Ex : Forfait dépannage, déplacement…"
                                className={`col-span-12 md:col-span-7 ${fieldClass}`}
                            />
                            <input
                                type="number"
                                min="0"
                                step="0.5"
                                value={f.quantity}
                                onChange={e => updateMaterial(f.id, 'quantity', e.target.value)}
                                aria-label="Quantité"
                                className={`col-span-4 md:col-span-2 ${fieldClass}`}
                            />
                            <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={f.price}
                                onChange={e => updateMaterial(f.id, 'price', e.target.value)}
                                placeholder="0.00"
                                aria-label="Prix unitaire"
                                className={`col-span-7 md:col-span-2 ${fieldClass}`}
                            />
                            <button
                                type="button"
                                onClick={() => removeMaterial(f.id)}
                                className="col-span-1 flex items-center justify-center min-h-[44px] text-red-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                                title="Supprimer ce forfait"
                                aria-label="Supprimer ce forfait"
                            >
                                <Trash2 className="w-5 h-5" />
                            </button>
                        </div>
                    ))}
                    {total > 0 && (
                        <div className="flex justify-end pt-2 border-t border-gray-100 dark:border-gray-700">
                            <span className="text-sm font-semibold text-gray-900 dark:text-white">
                                Total forfaits : {formatCurrency(total)}
                            </span>
                        </div>
                    )}
                </div>
            )}

            {alsoBillsHours && (
                <p className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-3 py-2">
                    <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-px" />
                    La facture comptera aussi {hours.toLocaleString('fr-FR')} h de main-d'œuvre à {formatCurrency(hourlyRate)}/h (durée du suivi du temps).
                    Videz la durée si le forfait couvre déjà le temps passé.
                </p>
            )}
        </div>
    );
};
