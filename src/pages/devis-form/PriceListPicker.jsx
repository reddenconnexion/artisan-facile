import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Minus, PenLine, Plus, Search, X } from 'lucide-react';
import { SegmentedControl } from '../../components/ui';
import { formatCurrency } from '../../utils/format';
import { parseQuantity, pricesToLines, visiblePrices } from '../../utils/quotePriceList';

const KINDS = [
    { id: 'service', label: "Main d'œuvre" },
    { id: 'material', label: 'Matériel' },
];
const PAGE = 40;

const priceLabel = (entry) => {
    if (!entry.price) return 'Prix à compléter';
    const unit = entry.unit && entry.unit !== 'u' ? ` / ${entry.unit}` : '';
    return `${formatCurrency(entry.price)}${unit}`;
};

const PriceRow = ({ entry, otherKind, quantity, onChange }) => {
    const picked = quantity !== undefined;
    const add = () => onChange(String(picked ? parseQuantity(quantity) + 1 : 1).replace('.', ','));
    const remove = () => {
        const next = Math.round((parseQuantity(quantity) - 1) * 1000) / 1000;
        onChange(next > 0 ? String(next).replace('.', ',') : undefined);
    };
    const facts = [
        priceLabel(entry),
        otherKind && (entry.kind === 'material' ? 'matériel' : "main d'œuvre"),
        entry.uses > 0 && `dans ${entry.uses} devis`,
    ].filter(Boolean).join(' · ');

    return (
        <li className={`flex items-center gap-3 px-4 py-2.5 border-t border-gray-100 dark:border-gray-800 ${picked ? 'bg-blue-50 dark:bg-blue-900/20' : ''}`}>
            <button type="button" onClick={add} className="flex-1 min-w-0 min-h-[44px] text-left" aria-label={`Ajouter ${entry.description}`}>
                <span className="block text-[15px] font-medium text-gray-900 dark:text-white line-clamp-2">{entry.description}</span>
                <span className="block mt-0.5 text-[13px] text-gray-600 dark:text-gray-400">{facts}</span>
            </button>
            {picked ? (
                <div className="shrink-0 flex items-center rounded-xl border border-blue-300 dark:border-blue-700 bg-white dark:bg-gray-900">
                    <button type="button" onClick={remove} className="w-11 h-11 flex items-center justify-center text-ios" aria-label={`Diminuer la quantité de ${entry.description}`}>
                        <Minus className="w-4 h-4" />
                    </button>
                    <input
                        type="text"
                        inputMode="decimal"
                        value={quantity}
                        onChange={(e) => onChange(e.target.value)}
                        onFocus={(e) => e.target.select()}
                        // Champ vidé puis quitté : la ligne n'est plus choisie.
                        onBlur={() => { if (parseQuantity(quantity) === 0) onChange(undefined); }}
                        aria-label={`Quantité de ${entry.description}`}
                        className="w-12 h-11 text-center text-base font-semibold bg-transparent text-gray-900 dark:text-white outline-none"
                    />
                    <button type="button" onClick={add} className="w-11 h-11 flex items-center justify-center text-ios" aria-label={`Augmenter la quantité de ${entry.description}`}>
                        <Plus className="w-4 h-4" />
                    </button>
                </div>
            ) : (
                <button type="button" onClick={add} tabIndex={-1} aria-hidden="true" className="shrink-0 w-11 h-11 flex items-center justify-center rounded-xl border border-blue-200 dark:border-blue-800 text-ios">
                    <Plus className="w-5 h-5" />
                </button>
            )}
        </li>
    );
};

/**
 * Liste de prix ouverte par « + Main d'œuvre » et « + Matériel » : on coche
 * plusieurs articles, on règle les quantités, tout s'ajoute d'un coup.
 * Monté seulement à l'ouverture : l'état part toujours propre.
 *
 * @param {object} props
 * @param {Array} props.prices               Bibliothèque rangée (rankPriceList).
 * @param {'service'|'material'} props.initialKind
 * @param {(lines:Array) => void} props.onAdd
 * @param {(kind:string, description:string, lines:Array) => void} props.onFreeLine  Reçoit
 *   aussi les articles déjà choisis, pour ne pas les perdre.
 * @param {() => void} props.onClose
 */
const PriceListPicker = ({ prices, initialKind, onAdd, onFreeLine, onClose }) => {
    const [kind, setKind] = useState(initialKind);
    const [search, setSearch] = useState('');
    const [limit, setLimit] = useState(PAGE);
    // Map : garde l'ordre dans lequel les articles ont été choisis.
    const [picks, setPicks] = useState(() => new Map());
    const dialogRef = useRef(null);
    const searchRef = useRef(null);

    useEffect(() => {
        const opener = document.activeElement;
        // Sur téléphone, le clavier cacherait la moitié de la liste.
        if (window.innerWidth >= 1024) searchRef.current?.focus();
        else dialogRef.current?.focus();
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.body.style.overflow = overflow;
            opener?.focus?.({ preventScroll: true });
        };
    }, []);

    const visible = useMemo(() => visiblePrices(prices, { kind, search }), [prices, kind, search]);
    const lines = pricesToLines([...picks.values()]);
    const total = lines.reduce((sum, l) => sum + l.quantity * l.price, 0);
    const typed = search.trim();
    const used = visible.some(e => e.uses > 0);

    const setQuantity = (entry, quantity) => setPicks(prev => {
        const next = new Map(prev);
        if (quantity === undefined) next.delete(entry.key);
        else next.set(entry.key, { entry, quantity });
        return next;
    });

    const onKeyDown = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
        if (e.key !== 'Tab') return;
        const focusable = [...dialogRef.current.querySelectorAll('button:not([disabled]):not([tabindex="-1"]), input')];
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };

    return createPortal(
        <div
            className="fixed inset-0 z-[110] sm:bg-black/50 sm:flex sm:items-center sm:justify-center sm:p-6"
            // Un clic à côté ne doit pas effacer une sélection commencée.
            onClick={(e) => { if (e.target === e.currentTarget && picks.size === 0) onClose(); }}
        >
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label="Choisir dans mes prix"
                tabIndex={-1}
                onKeyDown={onKeyDown}
                className="h-full sm:h-[min(720px,90vh)] w-full sm:max-w-xl flex flex-col bg-white dark:bg-gray-900 sm:rounded-2xl sm:shadow-2xl overflow-hidden outline-none"
            >
                <div className="px-4 pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-3 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                        <SegmentedControl options={KINDS} value={kind} onChange={(k) => { setKind(k); setLimit(PAGE); }} />
                        <button type="button" onClick={onClose} aria-label="Fermer" className="w-11 h-11 -mr-2 flex items-center justify-center rounded-full text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800">
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                    <div className="relative">
                        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
                        <input
                            ref={searchRef}
                            type="text"
                            value={search}
                            onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }}
                            onKeyDown={(e) => {
                                // Au clavier : rien ne correspond, Entrée crée la ligne telle que tapée.
                                if (e.key === 'Enter' && typed && visible.length === 0) { e.preventDefault(); onFreeLine(kind, typed, lines); }
                            }}
                            placeholder="Rechercher dans mes prix"
                            aria-label="Rechercher dans mes prix"
                            className="w-full h-11 pl-9 pr-3 text-base rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-ios focus:border-ios"
                        />
                    </div>
                    <button type="button" onClick={() => onFreeLine(kind, typed, lines)} className="w-full min-h-[44px] flex items-center gap-2 text-left text-[15px] font-medium text-blue-700 dark:text-blue-400">
                        <PenLine className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 truncate">{typed ? `Créer la ligne « ${typed} »` : 'Écrire une ligne libre'}</span>
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto overscroll-contain">
                    {visible.length === 0 ? (
                        <p className="px-4 py-6 text-sm text-gray-600 dark:text-gray-400">
                            {typed
                                ? 'Aucun prix enregistré ne correspond.'
                                : `Aucun prix de ${kind === 'material' ? 'matériel' : "main d'œuvre"} enregistré. Les lignes de vos devis s'ajoutent ici toutes seules.`}
                        </p>
                    ) : (
                        <>
                            {!typed && used && <p className="px-4 pb-1.5 text-[13px] text-gray-600 dark:text-gray-400">Vos plus utilisés d'abord</p>}
                            <ul>
                                {visible.slice(0, limit).map(entry => (
                                    <PriceRow
                                        key={entry.key}
                                        entry={entry}
                                        otherKind={entry.kind !== kind}
                                        quantity={picks.get(entry.key)?.quantity}
                                        onChange={(quantity) => setQuantity(entry, quantity)}
                                    />
                                ))}
                            </ul>
                            {visible.length > limit && (
                                <button type="button" onClick={() => setLimit(l => l + PAGE)} className="w-full py-3 text-sm font-medium text-blue-700 dark:text-blue-400 border-t border-gray-100 dark:border-gray-800">
                                    Afficher la suite ({visible.length - limit})
                                </button>
                            )}
                        </>
                    )}
                </div>

                {lines.length > 0 && (
                    <div className="px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] border-t border-gray-200 dark:border-gray-800">
                        <button type="button" onClick={() => onAdd(lines)} className="w-full min-h-[52px] rounded-2xl bg-ios hover:bg-ios-dark text-white font-semibold">
                            {`Ajouter ${lines.length} ligne${lines.length > 1 ? 's' : ''} · ${formatCurrency(total)} HT`}
                        </button>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
};

export default PriceListPicker;
