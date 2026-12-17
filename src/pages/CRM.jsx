import { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { supabase } from '../utils/supabase';
import { useAuth } from '../context/AuthContext';
import { useRealtimeSubscription } from '../hooks/useRealtimeSubscription';
import RealtimeStatusBadge from '../components/RealtimeStatusBadge';
import { toast } from 'sonner';
import {
    Maximize2, Minimize2, Search, MapPin, FileText,
    Calendar, ArrowLeft, ArrowRight, CheckCircle, Hammer, Phone,
    Kanban, Timer, CalendarRange, X
} from 'lucide-react';
import SegmentedControl from '../components/ui/SegmentedControl';
import WorksitePlanning from '../components/WorksitePlanning';
import { estimatedHoursFromItems, formatHours, laborProfitability } from '../utils/timeTracking';
import { fetchWorksites as fetchWorksitesData, WORKSITE_STAGE_MAP, updateWorksiteUrgency } from '../utils/worksites';
import { urgencyWeight } from '../utils/urgency';
import { UrgencyBadge } from '../components/ui';
import { formatDate } from '../utils/format';
import { useChantierMargins } from '../hooks/useChantierMargins';
import { MarginBadge, MarginAlertBanner } from '../components/ChantierMargin';
import { askReviewAfterUndoDelay } from '../utils/reviewAtWorkEnd';

const WorksitePilot = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { user } = useAuth();
    const [updating, setUpdating] = useState(false);
    const [loading, setLoading] = useState(true);
    const [worksites, setWorksites] = useState([]);
    const [spentByQuote, setSpentByQuote] = useState({});
    const [estimatedByQuote, setEstimatedByQuote] = useState({});
    const [amendments, setAmendments] = useState([]);
    const [searchTerm, setSearchTerm] = useState('');
    // Une arrivée depuis l'agenda (« Planning chantiers ») ouvre directement la
    // vue planning, sinon on reprend la dernière vue utilisée.
    const [view, setView] = useState(() => location.state?.view || localStorage.getItem('crm_view') || 'kanban');
    const [zoomLevel, setZoomLevel] = useState(() => {
        const saved = localStorage.getItem('crm_zoom_level');
        return saved ? parseFloat(saved) : 1;
    });
    const [focusedColumn, setFocusedColumn] = useState(null);
    const containerRef = useRef(null);

    const columns = [
        {
            id: 'pending_deposit',
            title: WORKSITE_STAGE_MAP.pending_deposit.title,
            color: 'bg-red-50 dark:bg-red-900/20 border-red-100 dark:border-red-900/40',
            icon: FileText,
            description: 'Devis signé, attente paiement acompte matériel'
        },
        {
            id: 'material_order',
            title: WORKSITE_STAGE_MAP.material_order.title,
            color: 'bg-indigo-50 dark:bg-indigo-900/20 border-indigo-100 dark:border-indigo-900/40',
            icon: CheckCircle,
            description: 'Acompte reçu, matériel à commander/recevoir'
        },
        {
            id: 'planned',
            title: WORKSITE_STAGE_MAP.planned.title,
            color: 'bg-blue-50 dark:bg-blue-900/20 border-blue-100 dark:border-blue-900/40',
            icon: Calendar,
            description: 'Matériel OK, en attente de dates'
        },
        {
            id: 'in_progress',
            title: WORKSITE_STAGE_MAP.in_progress.title,
            color: 'bg-amber-50 dark:bg-amber-900/20 border-amber-100 dark:border-amber-900/40',
            icon: Hammer,
            description: 'Chantiers démarrés'
        },
        {
            id: 'completed',
            title: WORKSITE_STAGE_MAP.completed.title,
            color: 'bg-green-50 dark:bg-green-900/20 border-green-100 dark:border-green-900/40',
            icon: CheckCircle,
            description: 'Travaux finis, à facturer (disparaît une fois payé)'
        }
    ];

    useEffect(() => {
        localStorage.setItem('crm_zoom_level', zoomLevel.toString());
    }, [zoomLevel]);

    useEffect(() => {
        localStorage.setItem('crm_view', view);
    }, [view]);

    useEffect(() => {
        if (user) {
            fetchWorksites();
        }
    }, [user]);

    const { status: realtimeStatus } = useRealtimeSubscription(
        user ? 'crm_worksite_subscription' : null,
        { table: 'quotes' },
        () => fetchWorksites()
    );

    // Handle Wheel Zoom
    useEffect(() => {
        if (loading) return;
        const container = containerRef.current;
        if (!container) return;

        const handleWheel = (e) => {
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                const delta = e.deltaY * -0.001;
                setZoomLevel(prev => Math.min(Math.max(prev + delta, 0.5), 1));
            }
        };

        container.addEventListener('wheel', handleWheel, { passive: false });
        return () => container.removeEventListener('wheel', handleWheel);
    }, [loading, view]);

    const fetchWorksites = async () => {
        try {
            // Chantiers + heures pointées, avec étapes auto-classées (util partagé
            // avec le widget du tableau de bord pour garder des chiffres cohérents).
            const { worksites: processedData, amendments: amendmentRows, spentByQuote: spent, estimatedByQuote: estimated } = await fetchWorksitesData();
            setAmendments(amendmentRows);
            setSpentByQuote(spent);
            setEstimatedByQuote(estimated);
            setWorksites(processedData);
        } catch (error) {
            toast.error('Erreur chargement chantiers');
            console.error('Error fetching worksites:', error);
        } finally {
            setLoading(false);
        }
    };

    // Marge réelle par chantier (devis + avenants signés vs achats saisis et
    // heures pointées) et alertes sous le seuil.
    const { reports: marginReports, alerts: marginAlerts, threshold: marginThreshold } = useChantierMargins(worksites, amendments);

    const updateStage = async (quoteId, newStage, { silent = false } = {}) => {
        const previousStage = worksites.find(w => w.id === quoteId)?.work_stage;
        try {
            // Optimistic Update
            setWorksites(prev => prev.map(w =>
                w.id === quoteId ? { ...w, work_stage: newStage } : w
            ));

            const { error } = await supabase
                .from('quotes')
                .update({ work_stage: newStage })
                .eq('id', quoteId);

            if (error) throw error;
            if (silent) {
                toast.success('Chantier remis à son étape');
            } else {
                const stageTitle = columns.find(c => c.id === newStage)?.title;
                // Déplacement annulable : un appui involontaire (gants, chantier) se rattrape en un geste
                toast.success(stageTitle ? `Chantier déplacé vers « ${stageTitle} »` : 'Chantier déplacé', {
                    duration: 6000,
                    action: previousStage && previousStage !== newStage
                        ? { label: 'Annuler', onClick: () => updateStage(quoteId, previousStage, { silent: true }) }
                        : undefined,
                });
                if (newStage === 'completed') askReviewAfterUndoDelay(quoteId);
            }
        } catch (error) {
            console.error('Error updating stage:', error);
            toast.error('Erreur mise à jour: ' + error.message);
            fetchWorksites(); // Revert on error
        }
    };

    const getWorksitesByStage = (stageId) => {
        return worksites
            .filter(site => {
                // Logic to determine stage
                // If work_stage is set, respect it.
                // If NOT set, default to 'planned' (since we only fetched accepted+ status)
                const currentStage = site.work_stage || 'planned';

                const matchesStage = currentStage === stageId;

                // Search
                const term = searchTerm.toLowerCase();
                const clientName = site.clients?.name?.toLowerCase() || '';
                const city = site.clients?.city?.toLowerCase() || '';
                const matchesSearch = !term || clientName.includes(term) || city.includes(term) || site.id.toString().includes(term);

                return matchesStage && matchesSearch;
            })
            // Les chantiers les plus urgents remontent en tête de colonne, pour
            // prioriser leur préparation (acompte/matériel) et leur planification.
            .sort((a, b) => urgencyWeight(b.urgency) - urgencyWeight(a.urgency));
    };

    const handleUrgencyChange = async (quoteId, urgency) => {
        setWorksites(prev => prev.map(w => (w.id === quoteId ? { ...w, urgency } : w)));
        try {
            await updateWorksiteUrgency(quoteId, urgency);
        } catch (error) {
            toast.error("Impossible de mettre à jour l'urgence : " + error.message);
            fetchWorksites();
        }
    };

    const handleDragStart = (e, quoteId) => {
        e.dataTransfer.setData('quoteId', quoteId);
        e.dataTransfer.effectAllowed = 'move';
    };

    const handleDragOver = (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
    };

    const handleDrop = (e, stageId) => {
        e.preventDefault();
        const quoteId = e.dataTransfer.getData('quoteId');
        if (quoteId) {
            updateStage(parseInt(quoteId), stageId);
        }
    };

    const handleZoomIn = () => setZoomLevel(prev => Math.min(prev + 0.1, 1));
    const handleZoomOut = () => setZoomLevel(prev => Math.max(prev - 0.1, 0.5));

    if (loading) return <div className="flex justify-center items-center h-64">Chargement des chantiers...</div>;

    return (
        <div className={`flex flex-col ${view === 'kanban' ? 'md:h-[calc(100vh-100px)] md:overflow-hidden' : ''}`}>
            {/* Header */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 px-4 shrink-0 gap-4">
                <div>
                    <h2 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                        <Kanban className="w-8 h-8 text-blue-600" />
                        Pilotage Chantiers
                        {focusedColumn && <span className="text-gray-400 text-lg font-normal">/ {columns.find(c => c.id === focusedColumn)?.title}</span>}
                        <RealtimeStatusBadge status={realtimeStatus} className="ml-1" />
                    </h2>
                    <p className="text-sm text-gray-500 dark:text-gray-400">Gérez l'avancement de vos travaux signés.</p>
                </div>

                <div className="flex gap-2 w-full md:w-auto items-center flex-wrap">
                    {/* Bascule Kanban / Planning */}
                    <SegmentedControl
                        options={[
                            { id: 'kanban', label: 'Kanban', icon: Kanban },
                            { id: 'planning', label: 'Planning', icon: CalendarRange },
                        ]}
                        value={view}
                        onChange={setView}
                    />

                    {/* Zoom Controls */}
                    {view === 'kanban' && (
                    <div className="hidden md:flex items-center bg-white dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-700 mr-4 shadow-sm">
                        <button onClick={handleZoomOut} className="p-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400 rounded-l-lg disabled:opacity-50"><Minimize2 className="w-4 h-4" /></button>
                        <span className="px-2 text-xs font-medium text-gray-600 dark:text-gray-400 w-12 text-center">{Math.round(zoomLevel * 100)}%</span>
                        <button onClick={handleZoomIn} className="p-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400 rounded-r-lg disabled:opacity-50"><Maximize2 className="w-4 h-4" /></button>
                    </div>
                    )}

                    {/* Search */}
                    {view === 'kanban' && (
                    <div className="relative flex-1 md:w-64">
                        <input
                            type="search"
                            inputMode="search"
                            enterKeyHint="search"
                            placeholder="Rechercher chantier..."
                            className="w-full pl-9 pr-11 py-3 md:py-2 border border-gray-300 rounded-lg text-base md:text-sm focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 [&::-webkit-search-cancel-button]:appearance-none"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={() => setSearchTerm('')}
                                aria-label="Effacer la recherche"
                                className="tap-target absolute right-0 top-1/2 -translate-y-1/2 flex items-center justify-center w-10 h-10 text-gray-400 hover:text-gray-600"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        )}
                    </div>
                    )}

                    {focusedColumn && view === 'kanban' && (
                        <button onClick={() => setFocusedColumn(null)} className="px-3 py-2 bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-200 flex items-center">
                            <Minimize2 className="w-4 h-4 md:mr-2" />
                            <span className="hidden md:inline">Vue d'ensemble</span>
                        </button>
                    )}
                </div>
            </div>

            {/* Alerte marge réelle sous le seuil */}
            {marginReports.size > 0 && (
                <div className="px-4 mb-3 shrink-0">
                    <MarginAlertBanner
                        alerts={marginAlerts}
                        threshold={marginThreshold}
                        trackedCount={marginReports.size}
                        showWhenEmpty
                        collapsible
                    />
                </div>
            )}

            {/* Planning — timeline des chantiers */}
            {view === 'planning' && <WorksitePlanning worksites={worksites} />}

            {/* Canvas */}
            {view === 'kanban' && (
            <div
                ref={containerRef}
                className={`flex gap-4 px-4 pb-4 md:h-full ${focusedColumn ? 'overflow-hidden' : 'flex-col md:flex-row md:overflow-x-auto'}`}
            >
                {/* Raccourcis de colonnes (téléphone) : évite de faire défiler toutes les étapes */}
                <div className="md:hidden -mx-4 px-4 flex gap-2 overflow-x-auto pb-1 shrink-0" role="tablist" aria-label="Étapes des chantiers">
                    {[{ id: null, title: 'Tout', count: null }, ...columns.map(c => ({ id: c.id, title: c.title, count: getWorksitesByStage(c.id).length }))].map(chip => {
                        const active = (focusedColumn || null) === chip.id;
                        return (
                            <button
                                key={chip.id || 'all'}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => setFocusedColumn(chip.id)}
                                className={`tap-target shrink-0 min-h-[44px] px-4 rounded-full text-sm font-medium border transition-colors ${active
                                    ? 'bg-blue-600 border-blue-600 text-white'
                                    : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300'}`}
                            >
                                {chip.title}{chip.count !== null && ` (${chip.count})`}
                            </button>
                        );
                    })}
                </div>
                <div className="flex flex-col md:flex-row gap-4 md:h-full" style={{ zoom: zoomLevel }}>
                    {columns.map((column, columnIndex) => {
                        if (focusedColumn && focusedColumn !== column.id) return null;
                        const items = getWorksitesByStage(column.id);
                        const prevColumn = columns[columnIndex - 1];
                        const nextColumn = columns[columnIndex + 1];

                        return (
                            <div
                                key={column.id}
                                className={`
                                    flex flex-col rounded-xl border ${column.color} transition-all duration-300
                                    ${focusedColumn ? 'w-full max-w-4xl mx-auto h-full' : 'w-full shrink-0 md:w-80 md:h-full md:max-h-full'}
                                `}
                                onDragOver={handleDragOver}
                                onDrop={(e) => handleDrop(e, column.id)}
                            >
                                {/* Column Header */}
                                <div className="p-4 font-semibold text-gray-700 dark:text-gray-300 flex justify-between items-center bg-white/60 dark:bg-gray-900/40 rounded-t-xl border-b border-gray-200/50 dark:border-gray-700/50 backdrop-blur-sm shrink-0">
                                    <div className="flex items-center gap-2">
                                        <div className={`p-1.5 rounded-lg ${column.color.split(' ')[0]} dark:bg-gray-800 bg-opacity-100`}>
                                            {column.icon && <column.icon className="w-4 h-4 text-gray-700 dark:text-gray-300" />}
                                        </div>
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <span>{column.title}</span>
                                                <span className="bg-white dark:bg-gray-900 px-2 py-0.5 rounded-full text-xs text-gray-500 dark:text-gray-400 shadow-sm border border-gray-100 dark:border-gray-800">
                                                    {items.length}
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                    {!focusedColumn && (
                                        <button onClick={() => setFocusedColumn(column.id)} aria-label={`Agrandir la colonne ${column.title}`} className="tap-target flex items-center justify-center p-2 hover:bg-white/50 dark:hover:bg-gray-700/50 rounded text-gray-400 hover:text-gray-600 dark:hover:text-gray-300">
                                            <Maximize2 className="w-5 h-5" />
                                        </button>
                                    )}
                                </div>
                                <div className="text-xs text-gray-500 dark:text-gray-400 px-4 pb-2 italic">{column.description}</div>

                                {/* Items List */}
                                <div className="p-3 flex-1 overflow-y-auto space-y-3">
                                    {items.map(job => (
                                        <div
                                            key={job.id}
                                            draggable="true"
                                            onDragStart={(e) => handleDragStart(e, job.id)}
                                            className="bg-white dark:bg-gray-900 p-4 rounded-lg shadow-sm border border-gray-100 dark:border-gray-800 hover:shadow-md transition-shadow group cursor-move active:cursor-grabbing border-l-4"
                                            style={{
                                                borderLeftColor:
                                                    column.id === 'in_progress' ? '#F59E0B' :
                                                        column.id === 'completed' ? '#10B981' :
                                                            column.id === 'pending_deposit' ? '#EF4444' :
                                                                column.id === 'material_order' ? '#6366F1' :
                                                                    '#3B82F6'
                                            }}
                                        >
                                            {/* Card Top: Client & Price */}
                                            <div className="flex justify-between items-start mb-2 gap-2">
                                                <div className="min-w-0 flex-1">
                                                    <h4 className="font-bold text-gray-900 dark:text-white truncate pr-2">{job.clients?.name || 'Client Inconnu'}</h4>
                                                    <div
                                                        onClick={() => navigate(`/app/devis/${job.id}`)}
                                                        className="text-xs text-blue-600 hover:underline cursor-pointer flex items-center gap-1 mt-0.5"
                                                    >
                                                        <FileText className="w-3 h-3 shrink-0" />
                                                        <span className="truncate">Devis #{job.id} {job.title ? `- ${job.title}` : ''}</span>
                                                    </div>
                                                    <div
                                                        onClick={() => navigate(`/app/affaires/${job.id}`)}
                                                        className="text-xs text-gray-500 dark:text-gray-400 hover:text-blue-600 hover:underline cursor-pointer mt-0.5"
                                                    >
                                                        Suivi de l'affaire →
                                                    </div>
                                                </div>
                                                <div className="flex flex-col items-end gap-1 shrink-0">
                                                    <span className="font-bold text-gray-700 dark:text-gray-300 text-sm whitespace-nowrap">{Number(job.total_ttc || 0).toFixed(2)} €</span>
                                                    <UrgencyBadge value={job.urgency} onChange={(u) => handleUrgencyChange(job.id, u)} />
                                                    <MarginBadge report={marginReports.get(Number(job.id))} />
                                                </div>
                                            </div>

                                            {/* Card Middle: Address & Info */}
                                            <div className="space-y-1.5 mb-3">
                                                {(job.intervention_address || job.clients?.address) && (
                                                    <div className="flex items-start text-xs text-gray-500 dark:text-gray-400">
                                                        <MapPin className="w-3 h-3 mr-1.5 mt-0.5 shrink-0" />
                                                        <span className="line-clamp-2">
                                                            {job.intervention_address
                                                                ? `${job.intervention_address} ${job.intervention_city || ''} (Chantier)`
                                                                : `${job.clients.address} ${job.clients.city || ''}`}
                                                        </span>
                                                    </div>
                                                )}
                                                {job.clients?.phone && (
                                                    <div className="flex items-center text-xs text-gray-500 dark:text-gray-400">
                                                        <Phone className="w-3 h-3 mr-1.5" />
                                                        {job.clients.phone}
                                                    </div>
                                                )}
                                                {(() => {
                                                    // Heures pointées vs prévues — indicateur discret, absent si rien à dire
                                                    const spentH = spentByQuote[job.id] || 0;
                                                    // Devis initial + avenants signés, comptés ensemble
                                                    const estimatedH = estimatedByQuote[job.id] ?? estimatedHoursFromItems(job.items);
                                                    if (spentH <= 0 && estimatedH <= 0) return null;
                                                    const { status } = laborProfitability(estimatedH, spentH);
                                                    const dot = status === 'over' ? 'bg-red-500'
                                                        : status === 'warning' ? 'bg-amber-500'
                                                        : status === 'ok' ? 'bg-emerald-500'
                                                        : 'bg-gray-300 dark:bg-gray-600';
                                                    return (
                                                        <div className="flex items-center text-xs text-gray-500 dark:text-gray-400">
                                                            <Timer className="w-3 h-3 mr-1.5" />
                                                            <span className="tabular-nums">
                                                                {formatHours(spentH)}
                                                                {estimatedH > 0 && <span className="text-gray-400"> / {formatHours(estimatedH)}</span>}
                                                            </span>
                                                            <span className={`ml-1.5 w-1.5 h-1.5 rounded-full ${dot}`} />
                                                        </div>
                                                    );
                                                })()}
                                            </div>

                                            {/* Card Bottom: Actions */}
                                            <div className="flex justify-between items-center pt-2 border-t border-gray-50 dark:border-gray-800">
                                                <span className="text-xs text-gray-500 bg-gray-50 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                                                    MAJ: {formatDate(job.updated_at)}
                                                </span>

                                                <div className="flex gap-3">
                                                    <button
                                                        onClick={() => {
                                                            const address = job.intervention_address
                                                                ? `${job.intervention_address} ${job.intervention_postal_code || ''} ${job.intervention_city || ''}`
                                                                : `${job.clients?.address || ''} ${job.clients?.city || ''}`;

                                                            navigate('/app/agenda', {
                                                                state: {
                                                                    prefill: {
                                                                        client_id: job.client_id,
                                                                        client_name: job.clients?.name,
                                                                        address: address.trim(),
                                                                        title: `Intervention ${job.clients?.name} - ${job.title}`
                                                                    }
                                                                }
                                                            });
                                                        }}
                                                        className="tap-target flex items-center justify-center p-2.5  hover:bg-purple-50 dark:hover:bg-purple-900/20 text-purple-600 rounded transition-colors"
                                                        title="Planifier"
                                                    >
                                                        <Calendar className="w-5 h-5" />
                                                    </button>

                                                    {(job.intervention_address || job.clients?.address) && (
                                                        <a
                                                            href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
                                                                job.intervention_address
                                                                    ? `${job.intervention_address} ${job.intervention_postal_code || ''} ${job.intervention_city || ''}`
                                                                    : `${job.clients?.address} ${job.clients?.city || ''}`
                                                            )}`}
                                                            target="_blank"
                                                            rel="noreferrer"
                                                            className="tap-target flex items-center justify-center p-2.5  hover:bg-blue-50 dark:hover:bg-blue-900/20 text-blue-600 rounded transition-colors"
                                                            title={job.intervention_address ? "GPS Chantier" : "GPS Client"}
                                                        >
                                                            <MapPin className="w-5 h-5" />
                                                        </a>
                                                    )}
                                                    {prevColumn && (
                                                        <button
                                                            onClick={() => updateStage(job.id, prevColumn.id)}
                                                            className="tap-target flex items-center justify-center p-2.5 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400 rounded"
                                                            title={`Reculer vers « ${prevColumn.title} »`}
                                                        >
                                                            <ArrowLeft className="w-5 h-5" />
                                                        </button>
                                                    )}
                                                    {nextColumn && (
                                                        <button
                                                            onClick={() => updateStage(job.id, nextColumn.id)}
                                                            className="tap-target flex items-center justify-center p-2.5 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400 rounded"
                                                            title={`Avancer vers « ${nextColumn.title} »`}
                                                        >
                                                            <ArrowRight className="w-5 h-5" />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                    {items.length === 0 && (
                                        <div className="text-center py-8 text-gray-400 text-sm border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-lg">
                                            Aucun chantier
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
            )}
        </div>
    );
};

export default WorksitePilot;
