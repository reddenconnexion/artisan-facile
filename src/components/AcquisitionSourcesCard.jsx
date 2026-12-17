import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Compass, X, Check } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../utils/supabase';
import { toastError } from '../utils/supabaseErrorHandler';
import { useModalA11y } from '../hooks/useModalA11y';
import { formatCurrencyRounded, formatDate } from '../utils/format';
import {
    summarizeAcquisition, clientsMissingSource, isMissingAcquisitionColumn, acquisitionSourceLabel,
} from '../utils/acquisitionSource';
import { SegmentedControl } from './ui';
import AcquisitionSourcePicker from './AcquisitionSourcePicker';

const OPEN_KEY = 'clients_acquisition_open';
const PERIODS = [
    { id: 'year', label: '12 derniers mois' },
    { id: 'all', label: 'Depuis le début' },
];
const PAGE_SIZE = 25;

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

const readOpen = () => {
    try { return localStorage.getItem(OPEN_KEY) === '1'; } catch { return false; }
};

/** Une ligne du tableau : canal, clients, clients signés, chiffre signé. */
const SourceRow = ({ row, max, muted = false, action }) => (
    <li className="px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
            <span className={`text-sm font-semibold truncate ${muted ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-white'}`}>
                {row.label}
            </span>
            <span className={`text-sm font-bold tabular-nums shrink-0 ${muted ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-white'}`}>
                {formatCurrencyRounded(row.signedTotal)}
            </span>
        </div>
        <div className="mt-1.5 h-1.5 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden" aria-hidden="true">
            <div
                className={`h-full rounded-full ${muted ? 'bg-gray-300 dark:bg-gray-600' : 'bg-ios'}`}
                style={{ width: `${max > 0 ? Math.max(row.signedTotal > 0 ? 3 : 0, Math.round((row.signedTotal / max) * 100)) : 0}%` }}
            />
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-3">
            <span className="text-xs text-gray-500 dark:text-gray-400">
                {plural(row.clients, 'client', 'clients')} · {row.signedClients > 0
                    ? `${row.signedClients} ${row.signedClients > 1 ? 'ont signé' : 'a signé'}`
                    : 'aucun signé'}
            </span>
            {action}
        </div>
    </li>
);

/**
 * Rattrapage : les clients sans origine, ceux qui ont le plus signé d'abord.
 * Un appui sur un canal enregistre tout de suite.
 */
const BackfillModal = ({ clients, docs, onClose, onSaved }) => {
    // La liste derrière n'est rafraîchie qu'à la fermeture, une seule fois.
    const dirty = useRef(false);
    const close = () => {
        if (dirty.current) onSaved();
        onClose();
    };
    const containerRef = useModalA11y(true, close);
    // Liste figée à l'ouverture : un client renseigné reste à sa place (on
    // peut corriger un appui raté) au lieu de faire sauter la liste.
    const [entries] = useState(() => clientsMissingSource(clients, docs));
    const [chosen, setChosen] = useState({});
    const [savingId, setSavingId] = useState(null);
    const [limit, setLimit] = useState(PAGE_SIZE);
    const done = Object.values(chosen).filter(Boolean).length;

    const choose = async (clientId, source) => {
        const previous = chosen[clientId] ?? null;
        setChosen(prev => ({ ...prev, [clientId]: source }));
        setSavingId(clientId);
        const { error } = await supabase.from('clients').update({ acquisition_source: source }).eq('id', clientId);
        setSavingId(null);
        if (error) {
            setChosen(prev => ({ ...prev, [clientId]: previous }));
            if (isMissingAcquisitionColumn(error)) {
                toast.error("Origine non enregistrée : la mise à jour de l'appli n'est pas encore terminée. Réessayez dans quelques minutes.");
            } else {
                toastError(error, 'Origine non enregistrée');
            }
            return;
        }
        dirty.current = true;
    };

    return createPortal(
        <div className="fixed inset-0 z-[70] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={close}>
            <div
                ref={containerRef}
                role="dialog"
                aria-modal="true"
                aria-label="Renseigner l'origine de mes clients"
                onClick={(e) => e.stopPropagation()}
                className="w-full sm:max-w-lg max-h-[90vh] flex flex-col bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl shadow-xl safe-area-bottom"
            >
                <div className="flex items-start justify-between gap-3 p-5 pb-3 border-b border-gray-100 dark:border-gray-800">
                    <div>
                        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">D'où viennent ces clients ?</h2>
                        <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
                            Un appui par client, c'est enregistré tout de suite. Les clients qui ont le plus signé sont en premier.
                        </p>
                    </div>
                    <button type="button" onClick={close} className="p-1 -mr-1 text-gray-400" aria-label="Fermer">
                        <X className="w-5 h-5" />
                    </button>
                </div>

                <ul className="flex-1 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-800">
                    {entries.slice(0, limit).map(({ client, signedTotal }) => {
                        const value = chosen[client.id] ?? null;
                        return (
                            <li key={client.id} className="px-5 py-3.5">
                                <div className="flex items-baseline justify-between gap-3 mb-2">
                                    <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                                        {value && <Check className="inline w-4 h-4 mr-1 -mt-0.5 text-green-600" aria-label={`Enregistré : ${acquisitionSourceLabel(value)}`} />}
                                        {client.name}
                                        {client.city ? <span className="font-normal text-gray-500 dark:text-gray-400"> · {client.city}</span> : null}
                                    </p>
                                    <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0 tabular-nums">
                                        {signedTotal > 0 ? `${formatCurrencyRounded(signedTotal)} signés` : `ajouté le ${formatDate(client.created_at)}`}
                                    </span>
                                </div>
                                <AcquisitionSourcePicker
                                    id={`backfill-source-${client.id}`}
                                    size="sm"
                                    value={value}
                                    disabled={savingId === client.id}
                                    onChange={(source) => choose(client.id, source)}
                                />
                            </li>
                        );
                    })}
                    {entries.length > limit && (
                        <li className="px-5 py-3 text-center">
                            <button type="button" onClick={() => setLimit(l => l + PAGE_SIZE)} className="text-sm font-medium text-ios">
                                Voir {Math.min(PAGE_SIZE, entries.length - limit)} clients de plus
                            </button>
                        </li>
                    )}
                </ul>

                <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-gray-100 dark:border-gray-800">
                    <span className="text-sm text-gray-500 dark:text-gray-400">
                        {done > 0 ? `${done} sur ${entries.length} renseigné${done > 1 ? 's' : ''}` : plural(entries.length, 'client à renseigner', 'clients à renseigner')}
                    </span>
                    <button type="button" onClick={close} className="px-5 py-2.5 text-sm font-semibold text-white bg-ios hover:opacity-90 rounded-xl">
                        Terminé
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

/**
 * « D'où viennent vos clients » (page Clients) : par canal, le nombre de
 * clients, ceux qui ont signé et le chiffre signé. Repliée par défaut ; les
 * clients sans origine se renseignent d'un appui depuis la carte.
 *
 * @param {object[]} clients  table clients (avec acquisition_source)
 * @param {object[]} docs     table quotes (devis, avenants, factures)
 * @param {() => void} onChanged  rafraîchit la liste des clients
 */
const AcquisitionSourcesCard = ({ clients, docs, onChanged }) => {
    const [open, setOpen] = useState(readOpen);
    const [period, setPeriod] = useState('year');
    const [backfill, setBackfill] = useState(false);

    const since = useMemo(() => {
        if (period !== 'year') return null;
        const d = new Date();
        d.setFullYear(d.getFullYear() - 1);
        return d;
    }, [period]);

    const summary = useMemo(() => summarizeAcquisition(clients, docs, { since }), [clients, docs, since]);
    const overall = useMemo(() => summarizeAcquisition(clients, docs), [clients, docs]);

    if (overall.totals.clients === 0) return null;

    const toggle = () => {
        setOpen(prev => {
            const next = !prev;
            try { localStorage.setItem(OPEN_KEY, next ? '1' : '0'); } catch { /* stockage indisponible */ }
            return next;
        });
    };

    const missing = overall.unknown.clients;
    const { rows, unknown, totals } = summary;
    const max = Math.max(unknown.signedTotal, ...rows.map(r => r.signedTotal), 0);
    // Résumé de l'en-tête : version courte sur téléphone, où le titre prend
    // presque toute la largeur.
    const headline = overall.totals.knownClients === 0
        ? { short: 'À renseigner', long: 'À renseigner' }
        : missing > 0
            ? { short: `${overall.totals.knownClients}/${overall.totals.clients}`, long: `${overall.totals.knownClients} sur ${overall.totals.clients} renseignés` }
            : rows[0] && rows[0].signedTotal > 0 ? { short: '', long: `1er : ${rows[0].label}` } : null;

    return (
        <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 overflow-hidden">
            <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
            >
                <span className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white min-w-0">
                    <Compass className="w-4 h-4 text-ios shrink-0" />
                    <span className="truncate">D'où viennent vos clients</span>
                </span>
                <span className="flex items-center gap-2 shrink-0">
                    {headline && (
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                            <span className="sm:hidden">{headline.short}</span>
                            <span className="hidden sm:inline">{headline.long}</span>
                        </span>
                    )}
                    <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
                </span>
            </button>

            {open && (
                <div className="border-t border-gray-100 dark:border-gray-800">
                    {overall.totals.knownClients === 0 ? (
                        <div className="p-4">
                            <p className="text-sm text-gray-700 dark:text-gray-300">
                                Indiquez comment chaque client vous a connu (Google, site, réseaux sociaux, bouche-à-oreille…) :
                                vous verrez ici quel canal vous rapporte le plus de chantiers signés.
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                Pour les nouveaux clients, c'est un appui à la création. Pour les {missing} déjà enregistrés :
                            </p>
                            <button
                                type="button"
                                onClick={() => setBackfill(true)}
                                className="mt-3 px-4 py-2.5 text-sm font-semibold text-white bg-ios hover:opacity-90 rounded-xl"
                            >
                                Renseigner mes clients
                            </button>
                        </div>
                    ) : (
                        <>
                            <div className="px-4 pt-3">
                                <SegmentedControl options={PERIODS} value={period} onChange={setPeriod} />
                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                                    {period === 'year'
                                        ? `${plural(totals.clients, 'client arrivé', 'clients arrivés')} depuis 12 mois, et ce qu'ils ont signé.`
                                        : `${plural(totals.clients, 'client', 'clients')} depuis le début, et ce qu'ils ont signé.`}
                                </p>
                            </div>
                            <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                                {rows.map(row => <SourceRow key={row.source} row={row} max={max} />)}
                                {unknown.clients > 0 && (
                                    <SourceRow
                                        row={unknown}
                                        max={max}
                                        muted
                                        action={missing > 0 ? (
                                            <button type="button" onClick={() => setBackfill(true)} className="text-xs font-semibold text-ios shrink-0">
                                                Renseigner
                                            </button>
                                        ) : null}
                                    />
                                )}
                                {rows.length === 0 && unknown.clients === 0 && (
                                    <li className="px-4 py-3 text-sm text-gray-500 dark:text-gray-400">Aucun nouveau client sur cette période.</li>
                                )}
                            </ul>
                            <p className="px-4 pb-3 pt-1 text-xs text-gray-400 dark:text-gray-500">
                                Chiffre signé TTC : devis signés, avenants acceptés et factures directes (sans devis).
                            </p>
                        </>
                    )}
                </div>
            )}

            {backfill && (
                <BackfillModal
                    clients={clients}
                    docs={docs}
                    onClose={() => setBackfill(false)}
                    onSaved={onChanged}
                />
            )}
        </div>
    );
};

export default AcquisitionSourcesCard;
