import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { X, Loader2, ExternalLink, TrendingDown, TrendingUp, Check } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { describeInvokeError } from '../utils/transcribeAudio';
import { savingPercent, MIN_SOURCES } from '../utils/priceCompare';
import { suggestedSellingPrice } from '../utils/priceLibraryCsv';

const eur = (n) => `${Number(n).toFixed(2).replace('.', ',')} €`;
const date = (iso) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * « Chercher moins cher » : lance la recherche web d'un article de la
 * bibliothèque et propose, sans rien imposer, de reprendre le meilleur prix
 * comme prix d'achat (et de recalculer le prix de vente au coefficient).
 */
export default function PriceCompareModal({ item, coefficient, onClose, onUpdated }) {
    const [state, setState] = useState({ loading: true });
    const [recalc, setRecalc] = useState(Number(coefficient) > 0);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            const { data, error } = await supabase.functions.invoke('price-compare', { body: { item_id: item.id } });
            if (cancelled) return;
            if (error) {
                const { message, network } = await describeInvokeError(error);
                setState({ error: network ? 'Réseau indisponible, réessayez dans un instant.' : message });
                return;
            }
            setState({ result: data.result, cached: data.cached });
        })();
        return () => { cancelled = true; };
    }, [item.id]);

    const { loading, error, result, cached } = state;
    const best = result?.best;
    // Écart du web par rapport au prix habituel : négatif = le web est moins cher.
    const saving_pct = best ? savingPercent(item.buying_price, best.price) : null;
    const newSelling = best && recalc ? suggestedSellingPrice(best.price, coefficient) : null;
    const tooLow = (result?.rejected ?? [])
        .filter((r) => r.reason?.startsWith('plus de 2 fois'))
        .map((r) => r.offer);

    const applyBest = async () => {
        if (!best) return;
        setSaving(true);
        const patch = { buying_price: best.price, supplier: best.seller };
        if (newSelling) patch.price = newSelling;
        const { error: updateError } = await supabase.from('price_library').update(patch).eq('id', item.id);
        setSaving(false);
        if (updateError) {
            toast.error("Le prix n'a pas pu être mis à jour");
            return;
        }
        toast.success('Prix d\'achat mis à jour');
        onUpdated?.();
        onClose();
    };

    return (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 sm:p-4" onClick={onClose}>
            <div
                role="dialog"
                aria-labelledby="price-compare-title"
                className="bg-white dark:bg-gray-900 w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl shadow-xl max-h-[90vh] flex flex-col"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-start justify-between gap-3 p-4 border-b border-gray-100 dark:border-gray-800">
                    <div className="min-w-0">
                        <h2 id="price-compare-title" className="font-semibold text-gray-900 dark:text-white">Prix sur le web</h2>
                        <p className="text-sm text-gray-500 dark:text-gray-400 truncate">{item.description}</p>
                        <p className="text-xs text-blue-600 font-mono">Réf: {item.reference}</p>
                    </div>
                    <button onClick={onClose} aria-label="Fermer" className="p-2 -m-2 text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
                </div>

                <div className="p-4 overflow-y-auto space-y-4">
                    {loading && (
                        <div className="py-10 flex flex-col items-center gap-3 text-gray-500 dark:text-gray-400 text-sm text-center">
                            <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                            <p>Recherche chez les vendeurs en ligne…<br />Cela peut prendre jusqu'à une minute.</p>
                        </div>
                    )}

                    {error && <p className="py-6 text-center text-sm text-red-600">{error}</p>}

                    {result && (
                        <>
                            <div className="grid grid-cols-2 gap-3">
                                <div className="rounded-lg bg-gray-50 dark:bg-gray-800 p-3">
                                    <p className="text-xs text-gray-500 dark:text-gray-400">Votre prix d'achat</p>
                                    <p className="text-lg font-semibold text-gray-900 dark:text-white">{item.buying_price > 0 ? eur(item.buying_price) : '—'}</p>
                                    {item.supplier && <p className="text-xs text-gray-500 truncate">{item.supplier}</p>}
                                </div>
                                <div className={`rounded-lg p-3 ${best ? 'bg-emerald-50 dark:bg-emerald-900/20' : 'bg-gray-50 dark:bg-gray-800'}`}>
                                    <p className="text-xs text-gray-500 dark:text-gray-400">Meilleur prix web (TTC)</p>
                                    <p className="text-lg font-semibold text-gray-900 dark:text-white">{best ? eur(best.price) : '—'}</p>
                                    {best && <p className="text-xs text-gray-500 truncate">{best.seller}</p>}
                                </div>
                            </div>

                            {best && saving_pct != null && saving_pct !== 0 && (
                                <p className={`flex items-center gap-2 text-sm font-medium ${saving_pct < 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                                    {saving_pct < 0 ? <TrendingDown className="w-4 h-4" /> : <TrendingUp className="w-4 h-4" />}
                                    {saving_pct < 0
                                        ? `${-saving_pct} % moins cher que votre prix actuel`
                                        : `Votre prix actuel est déjà ${saving_pct} % sous le web`}
                                </p>
                            )}

                            {result.status === 'not_enough_sources' && (
                                <p className="text-sm text-amber-700 dark:text-amber-400">
                                    Seulement {result.sources} vendeur{result.sources > 1 ? 's' : ''} trouvé{result.sources > 1 ? 's' : ''} : il en faut {MIN_SOURCES} pour proposer un prix fiable. Les offres sont listées pour information.
                                </p>
                            )}
                            {result.status === 'not_found' && (
                                <p className="text-sm text-gray-600 dark:text-gray-400">Aucune offre trouvée en ligne pour cette référence exacte.</p>
                            )}

                            {result.offers?.length > 0 && (
                                <div>
                                    <p className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400 mb-2">
                                        {result.sources} vendeur{result.sources > 1 ? 's' : ''}
                                        {result.min_price != null && result.max_price != null && ` · de ${eur(result.min_price)} à ${eur(result.max_price)}`}
                                    </p>
                                    <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                                        {result.offers.map((o) => (
                                            <li key={`${o.host}-${o.url}`} className="py-2 flex items-center justify-between gap-3">
                                                <div className="min-w-0">
                                                    <p className="text-sm text-gray-900 dark:text-white truncate">{o.seller}</p>
                                                    <p className="text-xs text-gray-500 dark:text-gray-400">
                                                        {o.in_stock === true && <span className="text-emerald-600">En stock</span>}
                                                        {o.in_stock === false && <span className="text-red-600">Rupture</span>}
                                                        {o.shipping != null && <span>{o.in_stock != null && ' · '}{o.shipping > 0 ? `port ${eur(o.shipping)}` : 'port offert'}</span>}
                                                    </p>
                                                </div>
                                                <div className="shrink-0 flex items-center gap-2">
                                                    <span className="text-sm font-medium text-gray-900 dark:text-white">{eur(o.price)}</span>
                                                    {o.url && (
                                                        <a href={o.url} target="_blank" rel="noopener noreferrer nofollow" aria-label={`Voir l'offre ${o.seller}`} className="p-1 text-gray-400 hover:text-blue-600">
                                                            <ExternalLink className="w-4 h-4" />
                                                        </a>
                                                    )}
                                                </div>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}

                            {tooLow.length > 0 && (
                                <p className="text-xs text-gray-400">
                                    Écarté{tooLow.length > 1 ? 's' : ''} car trop bas pour être fiable : {tooLow.map((o) => `${o.seller} ${eur(o.price)}`).join(', ')}
                                </p>
                            )}

                            <p className="text-xs text-gray-400">
                                Relevé {cached ? 'partagé ' : ''}du {date(result.checked_at)}. Prix TTC hors port, à vérifier sur la fiche avant de commander.
                            </p>

                            {best && (
                                <div className="space-y-2 pt-2 border-t border-gray-100 dark:border-gray-800">
                                    {Number(coefficient) > 0 && (
                                        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                                            <input type="checkbox" checked={recalc} onChange={(e) => setRecalc(e.target.checked)} className="rounded" />
                                            Recalculer le prix de vente (× {String(coefficient).replace('.', ',')})
                                            {newSelling && <span className="text-gray-500">→ {eur(newSelling)}</span>}
                                        </label>
                                    )}
                                    <button
                                        onClick={applyBest}
                                        disabled={saving}
                                        className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-medium rounded-lg py-2.5"
                                    >
                                        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                                        Prendre {eur(best.price)} chez {best.seller} comme prix d'achat
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
