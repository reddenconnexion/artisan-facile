import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
    ArrowLeft, Search, X, Loader2, CheckSquare, Square, FileText, ExternalLink,
    Package, Wrench, Plus, Trash2, Eye, EyeOff, Phone, MapPin, ClipboardCheck,
    CloudOff, Check, RotateCcw, AlertTriangle, StickyNote, ChevronDown, Archive, PartyPopper, Receipt,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../context/ConfirmContext';
import { finishChantierAndAskReview } from '../utils/reviewAtWorkEnd';
import { fetchWorksite, fetchWorksites, WORKSITE_STAGE_MAP } from '../utils/worksites';
import { formatQuantity } from '../utils/quoteInternalDetail';
import {
    checklistSections, progressStats, isLineDone, toggleLine, toggleComponent,
    setAll, lineMatches, matchesStatus, matchesKind,
} from '../utils/chantierProgress';
import { loadProgress, loadProgressMap, saveProgress, emptyProgress } from '../utils/chantierProgressStore';
import { formatCurrency } from '../utils/format';

// ─── Helpers d'affichage ──────────────────────────────────────────────────────

const euros = (value, decimals = 2) => formatCurrency(value, { decimals });

const percent = (ratio) => Math.round((Number(ratio) || 0) * 100);

const quoteLabel = (q) => q?.title?.trim() || `Devis #${q?.quote_number || q?.id}`;

const FILTERS = [
    { id: 'all', label: 'Tout' },
    { id: 'todo', label: 'À faire' },
    { id: 'done', label: 'Fait' },
    { id: 'options', label: 'Options' },
];

// Second filtre, indépendant du premier : la nature de la ligne. « À faire » +
// « Matériel » répond à « qu'est-ce qu'il me reste à poser ? », et les deux
// puces se désactivent d'un second appui pour revenir à tout le devis.
const KINDS = [
    { id: 'material', label: 'Matériel', Icon: Package, activeClass: 'bg-blue-600 text-white border-blue-600' },
    { id: 'service', label: 'Prestations', Icon: Wrench, activeClass: 'bg-gray-700 text-white border-gray-700' },
];

// Ordre d'affichage des chantiers : le travail en cours d'abord, puis ce qui
// démarre bientôt, et les terminés en dernier quand on les affiche.
const STAGE_ORDER = ['in_progress', 'material_order', 'planned', 'pending_deposit', 'completed'];

// ─── Barre de progression ─────────────────────────────────────────────────────

const ProgressBar = ({ ratio, className = '' }) => (
    <div className={`h-2 w-full bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden ${className}`}>
        <div
            className={`h-full rounded-full transition-all duration-300 ${percent(ratio) === 100 ? 'bg-emerald-500' : 'bg-blue-500'}`}
            style={{ width: `${Math.min(100, percent(ratio))}%` }}
        />
    </div>
);

// ─── Mode « Suivi de chantier » ───────────────────────────────────────────────
//
// Le devis en poche : ce qui est prévu, ce qui ne l'est pas (options, hors
// devis), et ce qui est déjà fait. Tout est cochable au doigt et enregistré
// hors ligne, pour ne plus imprimer le devis avant de partir sur le chantier.
//
// Avec `quoteId` (depuis une affaire), le suivi de ce devis s'ouvre directement,
// sans passer par la liste des chantiers.

const ChantierSuiviMode = ({ onBack, quoteId = null }) => {
    const navigate = useNavigate();
    const { user } = useAuth();
    const confirm = useConfirm();

    // ── Liste des chantiers ───────────────────────────────────────────────────
    const [loading, setLoading] = useState(true);
    const [worksites, setWorksites] = useState([]);
    const [progressMap, setProgressMap] = useState({});
    const [siteQuery, setSiteQuery] = useState('');
    const [showFinished, setShowFinished] = useState(false);

    useEffect(() => {
        let active = true;
        (async () => {
            try {
                if (quoteId) {
                    const target = await fetchWorksite(quoteId).catch((err) => {
                        console.error('Chargement du chantier :', err);
                        return null;
                    });
                    if (!active) return;
                    if (target) {
                        openQuote(target);
                        return;
                    }
                    toast.error('Suivi de ce devis introuvable, voici tous les chantiers');
                }
                const { worksites: list } = await fetchWorksites();
                if (!active) return;
                setWorksites(list);
                const map = await loadProgressMap(list.map((q) => q.id));
                if (active) setProgressMap(map);
            } catch (err) {
                console.error('Chargement des chantiers :', err);
                if (active) toast.error('Impossible de charger les chantiers');
            } finally {
                if (active) setLoading(false);
            }
        })();
        return () => { active = false; };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // ── Chantier ouvert ───────────────────────────────────────────────────────
    const [quote, setQuote] = useState(null);
    const [progress, setProgress] = useState(emptyProgress);
    const [opening, setOpening] = useState(false);
    const [synced, setSynced] = useState(true);
    const [filter, setFilter] = useState('all');
    const [kind, setKind] = useState('all');
    const [lineQuery, setLineQuery] = useState('');
    const [showPrices, setShowPrices] = useState(() => localStorage.getItem('af-chantier-prices') !== 'off');
    const [showNotes, setShowNotes] = useState(false);
    const [extraDraft, setExtraDraft] = useState('');
    const [finishing, setFinishing] = useState(false);

    // Dernier état connu, pour les boutons « Annuler » des toasts : ils sont
    // touchés plusieurs secondes après l'action, parfois après d'autres coches.
    const live = useRef({ quoteId: null, progress: emptyProgress() });
    live.current = { quoteId: quote?.id ?? null, progress };

    const saveTimer = useRef(null);
    const pending = useRef(null);

    // Écriture différée : on coche vite plusieurs lignes d'affilée, une seule
    // sauvegarde suffit (le local, lui, est écrit à chaque fois par saveProgress).
    const persist = useCallback((quoteId, next) => {
        pending.current = { quoteId, next };
        clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(async () => {
            const job = pending.current;
            pending.current = null;
            if (!job) return;
            const ok = await saveProgress(user?.id, job.quoteId, job.next);
            setSynced(ok);
            setProgressMap((prev) => ({ ...prev, [job.quoteId]: job.next }));
        }, 500);
    }, [user?.id]);

    // Sauvegarde immédiate de ce qui reste en attente (sortie de l'écran).
    const flush = useCallback(async () => {
        clearTimeout(saveTimer.current);
        const job = pending.current;
        pending.current = null;
        if (job) {
            const ok = await saveProgress(user?.id, job.quoteId, job.next);
            setSynced(ok);
            setProgressMap((prev) => ({ ...prev, [job.quoteId]: job.next }));
        }
    }, [user?.id]);

    useEffect(() => () => clearTimeout(saveTimer.current), []);

    const openQuote = async (q) => {
        setOpening(true);
        setQuote(q);
        setFilter('all');
        setKind('all');
        setLineQuery('');
        try {
            const { progress: loaded, synced: ok } = await loadProgress(q.id, user?.id);
            setProgress(loaded);
            setSynced(ok);
        } finally {
            setOpening(false);
        }
    };

    // Venu d'une affaire : la flèche retour y ramène, pas à la liste.
    const openedDirectly = quoteId != null && quote?.id === quoteId;

    const closeQuote = async () => {
        await flush();
        if (openedDirectly) {
            onBack();
            return;
        }
        setQuote(null);
        setExtraDraft('');
    };

    const update = (next) => {
        setProgress(next);
        if (quote) persist(quote.id, next);
    };

    // « Annuler » d'un toast : ne s'applique que si le même chantier est encore
    // ouvert, et repart de l'état du moment (pas de celui d'avant le toast).
    const undoOn = (quoteId, apply) => () => {
        if (live.current.quoteId !== quoteId) return;
        const next = apply(live.current.progress);
        setProgress(next);
        persist(quoteId, next);
    };

    // « Tout cocher » et « Remettre à zéro » écrasent tout l'avancement d'un
    // seul appui : on garde les coches d'avant pour pouvoir revenir en arrière.
    const replaceAllDone = (nextDone, message) => {
        const previous = progress.done;
        update({ ...progress, done: nextDone });
        toast(message, {
            duration: 10000,
            action: { label: 'Annuler', onClick: undoOn(quote.id, (p) => ({ ...p, done: previous })) },
        });
    };

    const checkAll = () => replaceAllDone(setAll(sections, true), 'Tout le devis est coché');

    const resetAll = async () => {
        const ok = await confirm({
            title: 'Remettre à zéro ?',
            message: `Les ${stats.doneUnits} opération${stats.doneUnits > 1 ? 's' : ''} cochée${stats.doneUnits > 1 ? 's' : ''} seront décochées.`,
            confirmLabel: 'Tout décocher',
            danger: true,
        });
        if (ok) replaceAllDone({}, 'Avancement remis à zéro');
    };

    // ── Fin de chantier ───────────────────────────────────────────────────────
    const finishChantier = async () => {
        if (finishing || !quote) return;
        setFinishing(true);
        try {
            await flush();
            const ok = await finishChantierAndAskReview(quote.id);
            if (!ok) return;
            const id = quote.id;
            setQuote((prev) => (prev && prev.id === id ? { ...prev, work_stage: 'completed' } : prev));
            setWorksites((prev) => prev.map((w) => (w.id === id ? { ...w, work_stage: 'completed' } : w)));
        } finally {
            setFinishing(false);
        }
    };

    const leaveTo = async (path) => {
        await flush();
        navigate(path);
    };

    const togglePrices = () => {
        setShowPrices((prev) => {
            localStorage.setItem('af-chantier-prices', prev ? 'off' : 'on');
            return !prev;
        });
    };

    // ── Check-list du devis ouvert ────────────────────────────────────────────
    const sections = useMemo(() => checklistSections(quote?.items), [quote]);
    const stats = useMemo(() => progressStats(sections, progress.done), [sections, progress.done]);

    const visibleSections = useMemo(() => sections
        .map((section) => ({
            ...section,
            lines: section.lines.filter((line) =>
                lineMatches(line, lineQuery)
                && matchesStatus(line, filter, progress.done)
                && matchesKind(line, kind)
            ),
        }))
        .filter((section) => section.lines.length > 0),
        [sections, filter, kind, lineQuery, progress.done]);

    // Chaque famille de puces compte ce qui resterait visible si on la choisissait :
    // les compteurs tiennent donc compte de l'autre filtre et de la recherche.
    const counts = useMemo(() => {
        const lines = sections.flatMap((s) => s.lines)
            .filter((l) => lineMatches(l, lineQuery) && matchesKind(l, kind));
        return {
            all: lines.length,
            todo: lines.filter((l) => matchesStatus(l, 'todo', progress.done)).length,
            done: lines.filter((l) => matchesStatus(l, 'done', progress.done)).length,
            options: lines.filter((l) => l.isOptional).length,
        };
    }, [sections, kind, lineQuery, progress.done]);

    const kindCounts = useMemo(() => {
        const lines = sections.flatMap((s) => s.lines)
            .filter((l) => lineMatches(l, lineQuery) && matchesStatus(l, filter, progress.done));
        return {
            material: lines.filter((l) => matchesKind(l, 'material')).length,
            service: lines.filter((l) => matchesKind(l, 'service')).length,
        };
    }, [sections, filter, lineQuery, progress.done]);

    // ── Travaux hors devis ────────────────────────────────────────────────────
    const addExtra = () => {
        const description = extraDraft.trim();
        if (!description) return;
        const now = new Date().toISOString();
        update({
            ...progress,
            extras: [...(progress.extras || []), {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                description,
                created_at: now,
                updated_at: now,
            }],
        });
        setExtraDraft('');
        toast.success('Noté hors devis — à chiffrer en avenant');
    };

    // On marque supprimé plutôt que d'effacer, et la marque reste enregistrée :
    // sans elle, une ligne supprimée hors ligne revenait du suivi distant à la
    // réouverture. Elle n'est masquée qu'à l'affichage.
    const markExtra = (list, id, deleted) => (list || []).map((e) =>
        e.id === id ? { ...e, deleted, updated_at: new Date().toISOString() } : e
    );

    const removeExtra = async (extra) => {
        if (extra.amendment_id) {
            const ok = await confirm({
                title: 'Supprimer ce travail ?',
                message: `« ${extra.description} » est déjà chiffré en avenant. L'avenant, lui, ne sera pas modifié.`,
                confirmLabel: 'Supprimer',
                danger: true,
            });
            if (!ok) return;
        }
        update({ ...progress, extras: markExtra(progress.extras, extra.id, true) });
        toast('Travail hors devis supprimé', {
            duration: 10000,
            action: {
                label: 'Annuler',
                onClick: undoOn(quote.id, (p) => ({ ...p, extras: markExtra(p.extras, extra.id, false) })),
            },
        });
    };

    const openPdf = () => {
        if (quote?.original_pdf_url) {
            window.open(quote.original_pdf_url, '_blank', 'noopener,noreferrer');
        } else {
            navigate(`/app/devis/${quote.id}`);
        }
    };

    // ═══ Écran 1 : choix du chantier ══════════════════════════════════════════

    // Ouverture directe : pas de liste affichée un instant avant le bon devis.
    if (!quote && quoteId && loading && worksites.length === 0) {
        return (
            <div className="fixed inset-0 z-50 bg-gray-50 dark:bg-gray-800 flex items-center justify-center text-gray-400">
                <Loader2 className="w-7 h-7 animate-spin" aria-label="Chargement du suivi" />
            </div>
        );
    }

    if (!quote) {
        const q = siteQuery.trim().toLowerCase();
        // Sur le chantier, seuls les chantiers non terminés ont un intérêt : les
        // terminés (de loin les plus nombreux avec le temps) restent accessibles
        // d'un appui, mais ne noient plus la liste du jour.
        const running = worksites.filter((w) => w.work_stage !== 'completed');
        const finishedCount = worksites.length - running.length;
        const listed = (showFinished ? worksites : running)
            .slice()
            .sort((a, b) => STAGE_ORDER.indexOf(a.work_stage) - STAGE_ORDER.indexOf(b.work_stage));
        const filtered = listed.filter((w) => !q
            || (w.clients?.name || w.client_name || '').toLowerCase().includes(q)
            || quoteLabel(w).toLowerCase().includes(q));

        return (
            <div className="fixed inset-0 z-50 bg-gray-50 dark:bg-gray-800 flex flex-col font-sans overflow-hidden">
                <div className="shrink-0 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 shadow-sm safe-area-top">
                    <div className="px-3 py-3 flex items-center gap-2">
                        <button
                            onClick={onBack}
                            className="p-2 -ml-1 text-gray-500 dark:text-gray-400 hover:text-gray-800 rounded-xl active:bg-gray-100"
                            aria-label="Retour"
                        >
                            <ArrowLeft className="w-5 h-5" />
                        </button>
                        <div className="min-w-0">
                            <p className="font-bold text-gray-900 dark:text-white text-base leading-tight">Suivi de chantier</p>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                                {showFinished ? 'Tous les chantiers' : 'Chantiers en cours'} · le devis en poche
                            </p>
                        </div>
                    </div>
                    <div className="px-3 pb-3">
                        <div className="relative">
                            <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                            <input
                                type="search"
                                value={siteQuery}
                                onChange={(e) => setSiteQuery(e.target.value)}
                                placeholder="Rechercher un chantier ou un client"
                                className="w-full pl-10 pr-4 py-3 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl text-base focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                            />
                        </div>
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    {loading ? (
                        <div className="flex items-center justify-center py-16 text-gray-400">
                            <Loader2 className="w-7 h-7 animate-spin" />
                        </div>
                    ) : filtered.length === 0 ? (
                        <div className="text-center py-16">
                            <ClipboardCheck className="w-12 h-12 mx-auto mb-3 text-gray-200 dark:text-gray-700" />
                            <p className="text-sm font-medium text-gray-600 dark:text-gray-300">
                                {siteQuery.trim() ? 'Aucun chantier ne correspond' : 'Aucun chantier en cours'}
                            </p>
                            <p className="text-xs text-gray-400 dark:text-gray-500 mt-1 px-8">
                                {!siteQuery.trim() && finishedCount > 0
                                    ? `${finishedCount} chantier${finishedCount > 1 ? 's' : ''} terminé${finishedCount > 1 ? 's' : ''} — affichez-les ci-dessous pour les retrouver.`
                                    : 'Les chantiers apparaissent ici dès qu\'un devis est accepté.'}
                            </p>
                        </div>
                    ) : filtered.map((w) => {
                        const done = progressMap[w.id]?.done || {};
                        const s = progressStats(checklistSections(w.items), done);
                        const stage = WORKSITE_STAGE_MAP[w.work_stage];
                        const toClose = s.totalUnits > 0 && s.ratio >= 1 && w.work_stage !== 'completed';
                        return (
                            <button
                                key={w.id}
                                onClick={() => openQuote(w)}
                                className="w-full bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl p-4 text-left hover:border-blue-400 active:scale-[0.99] transition-all"
                            >
                                <div className="flex items-start justify-between gap-3 mb-2">
                                    <div className="min-w-0">
                                        <p className="font-bold text-gray-900 dark:text-white text-base leading-tight truncate">
                                            {w.clients?.name || w.client_name || 'Client'}
                                        </p>
                                        <p className="text-sm text-gray-500 dark:text-gray-400 truncate">{quoteLabel(w)}</p>
                                    </div>
                                    {toClose ? (
                                        <span className="shrink-0 text-[11px] font-bold px-2 py-1 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                                            À clôturer
                                        </span>
                                    ) : stage && (
                                        <span className={`shrink-0 text-[10px] font-semibold px-2 py-1 rounded-full ${stage.badge}`}>
                                            {stage.title}
                                        </span>
                                    )}
                                </div>
                                <ProgressBar ratio={s.ratio} />
                                <div className="flex items-center justify-between mt-1.5">
                                    <span className="text-xs font-semibold text-gray-600 dark:text-gray-300">
                                        {percent(s.ratio)}% · {s.doneUnits}/{s.totalUnits} opérations
                                    </span>
                                    <span className="text-xs text-gray-400">{euros(w.total_ttc, 0)} TTC</span>
                                </div>
                            </button>
                        );
                    })}

                    {!loading && finishedCount > 0 && (
                        <button
                            onClick={() => setShowFinished((v) => !v)}
                            className="w-full flex items-center justify-center gap-2 py-3 text-sm font-medium text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                        >
                            <Archive className="w-4 h-4" />
                            {showFinished
                                ? 'Masquer les chantiers terminés'
                                : `Voir aussi les ${finishedCount} chantier${finishedCount > 1 ? 's' : ''} terminé${finishedCount > 1 ? 's' : ''}`}
                        </button>
                    )}
                </div>
            </div>
        );
    }

    // ═══ Écran 2 : le devis, cochable ═════════════════════════════════════════

    const client = quote.clients || {};
    const extras = (progress.extras || []).filter((e) => !e.deleted);
    const unpricedExtras = extras.filter((e) => !e.amendment_id).length;
    const allDone = stats.totalUnits > 0 && stats.ratio >= 1;

    const renderComponent = (line, component) => {
        const done = !!progress.done[component.key];
        return (
            <li key={component.key}>
                <button
                    type="button"
                    onClick={() => update({ ...progress, done: toggleComponent(progress.done, line, component) })}
                    className={`w-full flex items-start gap-3 pl-10 pr-3 py-2.5 rounded-xl text-left transition-colors ${done ? 'bg-emerald-50/60 dark:bg-emerald-900/10' : 'active:bg-gray-100 dark:active:bg-gray-800'}`}
                >
                    {done
                        ? <CheckSquare className="w-5 h-5 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        : <Square className="w-5 h-5 mt-0.5 shrink-0 text-gray-300 dark:text-gray-600" />}
                    <span className="flex-1 min-w-0">
                        <span className={`block text-sm ${done ? 'line-through text-gray-400 dark:text-gray-500' : 'text-gray-700 dark:text-gray-200'}`}>
                            {component.description}
                        </span>
                        <span className="block text-xs text-gray-400">
                            {formatQuantity(component.quantity)} {component.unit}
                        </span>
                    </span>
                </button>
            </li>
        );
    };

    const renderLine = (line) => {
        const done = isLineDone(line, progress.done);
        return (
            <li key={line.key} className="border-b border-gray-50 dark:border-gray-800 last:border-0">
                <button
                    type="button"
                    onClick={() => update({ ...progress, done: toggleLine(progress.done, line) })}
                    className={`w-full flex items-start gap-3 px-3 py-3 text-left transition-colors ${done ? 'bg-emerald-50 dark:bg-emerald-900/20' : 'active:bg-gray-100 dark:active:bg-gray-800'}`}
                >
                    {done
                        ? <CheckSquare className="w-6 h-6 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        : <Square className="w-6 h-6 mt-0.5 shrink-0 text-gray-300 dark:text-gray-600" />}
                    <span className="flex-1 min-w-0">
                        <span className={`block text-[15px] leading-snug ${done ? 'line-through text-gray-400 dark:text-gray-500' : 'text-gray-900 dark:text-gray-100'}`}>
                            {line.description}
                        </span>
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1">
                            <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                                {formatQuantity(line.quantity)} {line.unit}
                            </span>
                            {showPrices && line.total > 0 && (
                                <span className="text-xs font-semibold text-gray-600 dark:text-gray-300">
                                    {euros(line.total)}
                                </span>
                            )}
                            <span className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded ${line.type === 'material'
                                ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-300'
                                : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300'}`}>
                                {line.type === 'material' ? <Package className="w-3 h-3" /> : <Wrench className="w-3 h-3" />}
                                {line.type === 'material' ? 'Matériel' : "Main d'œuvre"}
                            </span>
                            {line.isOptional && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-50 text-purple-600 dark:bg-purple-900/30 dark:text-purple-300">
                                    Option — non prévue
                                </span>
                            )}
                        </span>
                        {line.note && (
                            <span className="block text-xs text-amber-700 dark:text-amber-400 mt-1.5 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-2 py-1">
                                {line.note}
                            </span>
                        )}
                    </span>
                </button>
                {line.components.length > 0 && (
                    <ul className="pb-2">{line.components.map((c) => renderComponent(line, c))}</ul>
                )}
            </li>
        );
    };

    return (
        <div className="fixed inset-0 z-50 bg-gray-50 dark:bg-gray-800 flex flex-col font-sans overflow-hidden">

            {/* ── En-tête : chantier + avancement ───────────────────────────── */}
            <div className="shrink-0 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 shadow-sm safe-area-top">
                <div className="px-3 py-3 flex items-center gap-2">
                    <button
                        onClick={closeQuote}
                        className="p-2 -ml-1 text-gray-500 dark:text-gray-400 hover:text-gray-800 rounded-xl active:bg-gray-100"
                        aria-label={openedDirectly ? "Retour à l'affaire" : 'Retour aux chantiers'}
                    >
                        <ArrowLeft className="w-5 h-5" />
                    </button>
                    <div className="flex-1 min-w-0">
                        <p className="font-bold text-gray-900 dark:text-white text-[15px] leading-tight truncate">
                            {client.name || quote.client_name || 'Client'}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                            {quoteLabel(quote)} · {euros(quote.total_ttc, 0)} TTC
                        </p>
                    </div>
                    <button
                        onClick={togglePrices}
                        className="p-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-xl active:bg-gray-100 dark:active:bg-gray-800"
                        title={showPrices ? 'Masquer les prix' : 'Afficher les prix'}
                        aria-label={showPrices ? 'Masquer les prix' : 'Afficher les prix'}
                    >
                        {showPrices ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
                    </button>
                </div>

                <div className="px-3 pb-3">
                    <ProgressBar ratio={stats.ratio} />
                    <div className="flex items-center justify-between mt-1.5 gap-2">
                        <span className="text-sm font-bold text-gray-800 dark:text-gray-100">
                            {percent(stats.ratio)}% — {stats.doneUnits}/{stats.totalUnits} opérations
                        </span>
                        {showPrices && stats.totalAmount > 0 && (
                            <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0">
                                {euros(stats.doneAmount, 0)} / {euros(stats.totalAmount, 0)} HT réalisé
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-1 mt-0.5">
                        {synced ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                                <Check className="w-3 h-3" /> Enregistré
                            </span>
                        ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                                <CloudOff className="w-3 h-3" /> Hors ligne — gardé sur le téléphone
                            </span>
                        )}
                        {stats.totalUnits > 0 && (
                            <>
                                {!allDone && (
                                    <button
                                        onClick={checkAll}
                                        className="ml-auto inline-flex items-center gap-1.5 min-h-[44px] px-2.5 rounded-xl text-xs font-semibold text-blue-600 dark:text-blue-400 active:bg-blue-50 dark:active:bg-blue-900/30"
                                    >
                                        <CheckSquare className="w-4 h-4" /> Tout cocher
                                    </button>
                                )}
                                {stats.doneUnits > 0 && (
                                    <button
                                        onClick={resetAll}
                                        className={`${allDone ? 'ml-auto ' : ''}inline-flex items-center gap-1.5 min-h-[44px] px-2.5 rounded-xl text-xs font-semibold text-gray-500 dark:text-gray-400 active:bg-gray-100 dark:active:bg-gray-800`}
                                    >
                                        <RotateCcw className="w-4 h-4" /> Remettre à zéro
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                </div>

                {/* Recherche dans le devis + filtres */}
                <div className="px-3 pb-3 space-y-2">
                    <div className="relative">
                        <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                            type="search"
                            value={lineQuery}
                            onChange={(e) => setLineQuery(e.target.value)}
                            placeholder="C'est prévu ? (ex. prise garage)"
                            className="w-full pl-10 pr-9 py-2.5 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl text-base focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                        {lineQuery && (
                            <button
                                onClick={() => setLineQuery('')}
                                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-400"
                                aria-label="Effacer la recherche"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        )}
                    </div>
                    <div className="flex gap-2 overflow-x-auto">
                        {FILTERS.map((f) => (
                            <button
                                key={f.id}
                                onClick={() => setFilter(f.id)}
                                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${filter === f.id
                                    ? 'bg-blue-600 text-white border-blue-600'
                                    : 'bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700'}`}
                            >
                                {f.label} ({counts[f.id]})
                            </button>
                        ))}
                        <span className="shrink-0 w-px my-1 bg-gray-200 dark:bg-gray-700" aria-hidden="true" />
                        {KINDS.map((k) => (
                            <button
                                key={k.id}
                                onClick={() => setKind((prev) => (prev === k.id ? 'all' : k.id))}
                                aria-pressed={kind === k.id}
                                className={`shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${kind === k.id
                                    ? k.activeClass
                                    : 'bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700'}`}
                            >
                                <k.Icon className="w-3 h-3" /> {k.label} ({kindCounts[k.id]})
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            {/* ── Contenu ───────────────────────────────────────────────────── */}
            <div className="flex-1 overflow-y-auto pb-4">
                {opening ? (
                    <div className="flex items-center justify-center py-16 text-gray-400">
                        <Loader2 className="w-7 h-7 animate-spin" />
                    </div>
                ) : (
                    <div className="p-3 space-y-4">

                        {/* Coordonnées du client — remplace le devis papier */}
                        {(client.phone || client.address) && (
                            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl divide-y divide-gray-50 dark:divide-gray-800">
                                {client.phone && (
                                    <a href={`tel:${client.phone}`} className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 dark:text-gray-200">
                                        <Phone className="w-4 h-4 text-blue-500 shrink-0" /> {client.phone}
                                    </a>
                                )}
                                {client.address && (
                                    <a
                                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(client.address)}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 dark:text-gray-200"
                                    >
                                        <MapPin className="w-4 h-4 text-blue-500 shrink-0" />
                                        <span className="flex-1 min-w-0 truncate">{client.address}</span>
                                        <ExternalLink className="w-3.5 h-3.5 text-gray-300 shrink-0" />
                                    </a>
                                )}
                            </div>
                        )}

                        {sections.length === 0 ? (
                            <div className="text-center py-12">
                                <FileText className="w-10 h-10 mx-auto mb-3 text-gray-200 dark:text-gray-700" />
                                <p className="text-sm font-medium text-gray-600 dark:text-gray-300">Ce devis n'a pas de lignes détaillées</p>
                                <p className="text-xs text-gray-400 mt-1">Ouvrez le PDF depuis le bas de l'écran pour le consulter.</p>
                            </div>
                        ) : visibleSections.length === 0 ? (
                            <p className="text-center text-sm text-gray-400 py-10">
                                {lineQuery
                                    ? <>Rien de tel dans ce devis — ce n'est pas prévu. Ajoutez-le en hors devis ci-dessous.</>
                                    : 'Aucune ligne dans ce filtre.'}
                            </p>
                        ) : visibleSections.map((section) => (
                            <div key={section.title} className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl overflow-hidden">
                                <p className="px-3 py-2 text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wide bg-gray-50 dark:bg-gray-800/60">
                                    {section.title}
                                </p>
                                <ul>{section.lines.map(renderLine)}</ul>
                            </div>
                        ))}

                        {/* ── Travaux hors devis ───────────────────────────── */}
                        <div className="bg-white dark:bg-gray-900 border border-amber-200 dark:border-amber-900/50 rounded-2xl overflow-hidden">
                            <p className="px-3 py-2 text-xs font-bold text-amber-700 dark:text-amber-400 uppercase tracking-wide bg-amber-50 dark:bg-amber-900/20 flex items-center gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5" /> Hors devis {extras.length > 0 && `(${extras.length})`}
                            </p>
                            <ul className="divide-y divide-gray-50 dark:divide-gray-800">
                                {extras.map((extra) => (
                                    <li key={extra.id} className="flex items-start gap-3 px-3 py-3">
                                        <span className="flex-1 min-w-0 text-sm text-gray-800 dark:text-gray-100">
                                            {extra.description}
                                            {extra.amendment_id && (
                                                <span className="ml-2 text-[11px] font-semibold text-emerald-600">Chiffré en avenant</span>
                                            )}
                                        </span>
                                        <button
                                            onClick={() => removeExtra(extra)}
                                            className="p-3 -my-2 -mr-2 rounded-xl text-gray-400 hover:text-red-500 active:bg-red-50 dark:active:bg-red-900/20 shrink-0"
                                            aria-label={`Supprimer « ${extra.description} »`}
                                        >
                                            <Trash2 className="w-5 h-5" />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                            <div className="p-3 flex gap-2">
                                <input
                                    type="text"
                                    value={extraDraft}
                                    onChange={(e) => setExtraDraft(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') addExtra(); }}
                                    placeholder="Travail demandé en plus…"
                                    className="flex-1 min-w-0 px-3 py-2.5 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-base focus:ring-2 focus:ring-amber-500 focus:border-transparent"
                                />
                                <button
                                    onClick={addExtra}
                                    disabled={!extraDraft.trim()}
                                    className="px-3 py-2.5 bg-amber-500 text-white rounded-xl font-semibold disabled:opacity-40"
                                    aria-label="Ajouter au hors devis"
                                >
                                    <Plus className="w-5 h-5" />
                                </button>
                            </div>
                            <p className="px-3 pb-3 text-[11px] text-gray-400">
                                Ce qui n'est pas au devis : à chiffrer en avenant avant de le faire.
                            </p>
                        </div>

                        {/* ── Notes du devis ───────────────────────────────── */}
                        {quote.notes && (
                            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl overflow-hidden">
                                <button
                                    onClick={() => setShowNotes((v) => !v)}
                                    className="w-full px-3 py-3 flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-200"
                                >
                                    <StickyNote className="w-4 h-4 text-gray-400" />
                                    Notes et conditions du devis
                                    <ChevronDown className={`w-4 h-4 ml-auto text-gray-400 transition-transform ${showNotes ? 'rotate-180' : ''}`} />
                                </button>
                                {showNotes && (
                                    <p className="px-3 pb-3 text-sm text-gray-600 dark:text-gray-300 whitespace-pre-wrap">
                                        {quote.notes}
                                    </p>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* ── Tout est coché : clôturer sans quitter l'écran ────────────── */}
            {allDone && !opening && (
                <div className="shrink-0 bg-emerald-50 dark:bg-emerald-900/20 border-t border-emerald-200 dark:border-emerald-900/50 px-3 py-3">
                    <p className="flex items-center gap-2 text-sm font-bold text-emerald-800 dark:text-emerald-200">
                        <PartyPopper className="w-4 h-4 shrink-0" />
                        {quote.work_stage === 'completed' ? 'Chantier terminé' : 'Tout est fait'}
                    </p>
                    {unpricedExtras > 0 && (
                        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                            {unpricedExtras} trava{unpricedExtras > 1 ? 'ux' : 'il'} hors devis à chiffrer en avenant.
                        </p>
                    )}
                    {quote.work_stage !== 'completed' && (
                        <button
                            onClick={finishChantier}
                            disabled={finishing}
                            className="mt-2 w-full inline-flex items-center justify-center gap-2 min-h-[48px] bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-base font-bold rounded-2xl disabled:opacity-60 transition-colors"
                        >
                            {finishing ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" />}
                            Chantier terminé
                        </button>
                    )}
                    <div className="mt-2 flex gap-2">
                        <button
                            onClick={() => leaveTo('/app/interventions/new')}
                            className="flex-1 inline-flex items-center justify-center gap-2 min-h-[44px] bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-200 text-sm font-semibold rounded-2xl"
                        >
                            <ClipboardCheck className="w-4 h-4" /> Rapport
                        </button>
                        <button
                            onClick={() => leaveTo(`/app/devis/${quote.id}`)}
                            className="flex-1 inline-flex items-center justify-center gap-2 min-h-[44px] bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-200 text-sm font-semibold rounded-2xl"
                        >
                            <Receipt className="w-4 h-4" /> Facturer
                        </button>
                    </div>
                </div>
            )}

            {/* ── Accès direct au devis complet ─────────────────────────────── */}
            <div className="shrink-0 bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-700 px-3 py-3 flex gap-2 safe-area-bottom">
                <button
                    onClick={openPdf}
                    className="flex-1 inline-flex items-center justify-center gap-2 py-3 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-sm font-bold rounded-2xl transition-colors"
                >
                    {quote.original_pdf_url
                        ? <><ExternalLink className="w-4 h-4" /> Ouvrir le PDF</>
                        : <><FileText className="w-4 h-4" /> Voir le devis complet</>}
                </button>
            </div>
        </div>
    );
};

export default ChantierSuiviMode;
