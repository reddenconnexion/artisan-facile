import React, { useState, useEffect, lazy, Suspense } from 'react';
import { Search, Plus, FileText, CheckCircle, Clock, AlertCircle, Upload, Send, Layers, X, Radio, XCircle, Download, Eye, EyeOff, LayoutGrid, List, Archive, ArchiveRestore, MailOpen, Banknote, Route, CloudOff, Sparkles, Loader2 } from 'lucide-react';
import { affaireRootId } from '../utils/affaireJourney';
import { supabase } from '../utils/supabase';
import { exportToCSV } from '../utils/csvExport';
import { buildLineItemRows, LINE_ITEM_COLUMNS, STATUS_LABELS } from '../utils/quoteLineExport';
import { documentRef } from '../utils/documentNumber';
import { useNavigate, useLocation } from 'react-router-dom';
import { useQuotes, useInvalidateCache } from '../hooks/useDataCache';
import { idsBilledByChildren, invoiceReminderStatus } from '../utils/unpaidInvoices';
import DevisKanban from '../components/DevisKanban';
import { useDebounce } from '../hooks/useDebounce';
import { trackEvent } from '../utils/analytics';
import { useProgressiveList } from '../hooks/useProgressiveList';
import { useTestMode } from '../context/TestModeContext';
import { useAuth } from '../context/AuthContext';
import { archiveQuote, unarchiveQuote, markInvoicePaid } from '../utils/followUpService';
import { usePaymentMethodPrompt } from '../hooks/usePaymentMethodPrompt';
import { usePaymentReceivedEmail } from '../hooks/usePaymentReceivedEmail';
import { reopenedAfterExpiryAt } from '../utils/quoteReopen';
import { Button, UrgencyBadge, EmptyState, LoadingState, OverflowMenu } from '../components/ui';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatDate, formatDateTime, formatCurrency, normalizeSearch } from '../utils/format';
import { useQuoteOutbox } from '../hooks/useQuoteOutbox';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useExampleQuote } from '../hooks/useExampleQuote';

const FollowUps = lazy(() => import('./FollowUps'));

const StatusBadge = ({ status }) => {
    const styles = {
        draft: { bg: 'bg-gray-100 dark:bg-gray-800', text: 'text-gray-700 dark:text-gray-300', icon: Clock, label: 'Brouillon' },
        sent: { bg: 'bg-blue-100 dark:bg-blue-900/30', text: 'text-blue-700 dark:text-blue-300', icon: AlertCircle, label: 'Envoyé' },
        accepted: { bg: 'bg-green-100 dark:bg-green-900/30', text: 'text-green-700 dark:text-green-300', icon: CheckCircle, label: 'Accepté' },
        rejected: { bg: 'bg-red-100 dark:bg-red-900/30', text: 'text-red-700 dark:text-red-300', icon: AlertCircle, label: 'Refusé' },
        refused: { bg: 'bg-red-100 dark:bg-red-900/30', text: 'text-red-700 dark:text-red-300', icon: AlertCircle, label: 'Refusé' },
        billed: { bg: 'bg-purple-100 dark:bg-purple-900/30', text: 'text-purple-700 dark:text-purple-300', icon: CheckCircle, label: 'Facturé' },
        paid: { bg: 'bg-emerald-100 dark:bg-emerald-900/30', text: 'text-emerald-700 dark:text-emerald-300', icon: CheckCircle, label: 'Payé' },
        postponed: { bg: 'bg-orange-100 dark:bg-orange-900/30', text: 'text-orange-700 dark:text-orange-300', icon: Clock, label: 'Reporté' },
        // Une facture annulée par un avoir garde son numéro légal et ne peut
        // pas être supprimée : elle doit se lire comme annulée. Sans cette
        // entrée, le repli sur `draft` l'affichait « Brouillon », au risque
        // qu'on la prenne pour un document jetable.
        cancelled: { bg: 'bg-gray-100 dark:bg-gray-800', text: 'text-gray-500 dark:text-gray-400', icon: XCircle, label: 'Annulée' },
    };
    const style = styles[status] || styles.draft;
    const Icon = style.icon;

    return (
        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${style.bg} ${style.text}`}>
            <Icon className="w-3 h-3 mr-1" />
            {style.label}
        </span>
    );
};

const TransmissionBadge = ({ status }) => {
    if (!status) return null;
    const cfg = {
        sending:     { label: 'Transmission…', color: 'text-blue-500',   Icon: Radio },
        sent:        { label: 'Transmise',      color: 'text-green-600',  Icon: CheckCircle },
        acknowledged:{ label: 'Accusée',        color: 'text-green-700',  Icon: CheckCircle },
        rejected:    { label: 'Rejet PA',       color: 'text-red-600',    Icon: XCircle },
        pending:     { label: 'En attente PA',  color: 'text-yellow-600', Icon: Clock },
    }[status];
    if (!cfg) return null;
    const { label, color, Icon } = cfg;
    return (
        <span className={`inline-flex items-center gap-0.5 text-[10px] font-semibold ${color}`} title={`Transmission e-facture : ${label}`}>
            <Icon className="w-3 h-3" />
            {label}
        </span>
    );
};

const formatFollowUpDate = (dateStr) => {
    if (!dateStr) return null;
    const d = new Date(dateStr);
    const now = new Date();
    const diffDays = Math.floor((now - d) / (1000 * 60 * 60 * 24));
    if (diffDays === 0) return "Aujourd'hui";
    if (diffDays === 1) return 'Hier';
    if (diffDays < 7) return `il y a ${diffDays}j`;
    return formatDate(d, { day: '2-digit', month: '2-digit' });
};

const formatRelativeTime = (dateStr) => {
    if (!dateStr) return null;
    const d = new Date(dateStr);
    const diffMs = Date.now() - d.getTime();
    const sec = Math.floor(diffMs / 1000);
    const min = Math.floor(sec / 60);
    const hours = Math.floor(min / 60);
    const days = Math.floor(hours / 24);
    if (sec < 60)   return "à l'instant";
    if (min < 60)   return `il y a ${min} min`;
    if (hours < 24) return `il y a ${hours} h`;
    if (days < 7)   return `il y a ${days} j`;
    return formatDate(d, { day: '2-digit', month: '2-digit' });
};

// Badge "vu / non vu" pour les devis et factures envoyés
// Un seul signal d'engagement par document : le client a-t-il ouvert le
// document (lien public), ou au moins le mail ? Affiché uniquement quand
// l'information compte : devis envoyé en attente de réponse, ou facture
// envoyée en attente de paiement. Les factures étaient exclues jusqu'ici,
// alors que leurs ouvertures sont enregistrées comme celles des devis
// (get_public_quote → last_viewed_at / quote_views, pixel → email_opens).
const EngagementBadge = ({ devis, stats, onOpenHistory }) => {
    if (devis.status !== 'sent') return null;
    const doc = devis.type === 'invoice' ? 'Facture' : 'Devis';
    const docLower = doc.toLowerCase();
    const openCount = Number(stats?.open_count) || 0;

    if (devis.last_viewed_at) {
        return (
            <span
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-600 dark:text-blue-400"
                title={`${doc} ouvert${doc === 'Facture' ? 'e' : ''} par le client le ${formatDateTime(devis.last_viewed_at)}`}
            >
                <Eye className="w-3 h-3" />
                Vu {formatRelativeTime(devis.last_viewed_at)}
            </span>
        );
    }
    if (openCount > 0) {
        return (
            <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onOpenHistory?.(stats); }}
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                title={`Mail ouvert, ${docLower} pas encore consulté${doc === 'Facture' ? 'e' : ''} — cliquer pour l'historique`}
            >
                <MailOpen className="w-3 h-3" />
                Mail ouvert{openCount > 1 ? ` ${openCount} fois` : ''}
            </button>
        );
    }
    return (
        <span
            className="inline-flex items-center gap-1 text-[10px] font-medium text-gray-400 dark:text-gray-500"
            title={`Le client n'a pas encore ouvert ${doc === 'Facture' ? 'cette facture' : 'ce devis'}`}
        >
            <EyeOff className="w-3 h-3" />
            Non lu
        </span>
    );
};

// Hook : récupère les stats d'envoi par quote_id pour l'utilisateur courant
function useEmailSendStats() {
    return useQuery({
        queryKey: ['email-send-stats'],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('email_send_stats')
                .select('quote_id, email_send_id, open_count, first_opened_at, last_opened_at, sent_at')
                .not('quote_id', 'is', null);
            if (error) {
                // Table pas encore migrée ? On ignore silencieusement.
                console.warn('email_send_stats unavailable:', error.message);
                return { byQuote: new Map(), bySendId: new Map() };
            }
            // Agrège par quote_id : on prend l'envoi le plus récent
            const byQuote = new Map();
            const bySendId = new Map();
            for (const row of data || []) {
                bySendId.set(row.email_send_id, row);
                const prev = byQuote.get(row.quote_id);
                if (!prev || new Date(row.sent_at) > new Date(prev.sent_at)) {
                    byQuote.set(row.quote_id, row);
                }
            }
            return { byQuote, bySendId };
        },
        staleTime: 30_000,
        gcTime: 5 * 60_000,
    });
}

const DevisList = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { user } = useAuth();
    // Liste vide : proposer le devis d'exemple (voir utils/firstSteps.js).
    const { startExample, busy: exampleBusy } = useExampleQuote('liste_devis');
    const queryClient = useQueryClient();
    // Utilisation du cache React Query
    const { data: devisList = [], isLoading: loading } = useQuotes();
    const { data: emailStats } = useEmailSendStats();
    const { isTestMode, testClient } = useTestMode();
    const [openHistoryModal, setOpenHistoryModal] = useState(null);

    // « Reprendre le brouillon » : le dernier document laissé en brouillon
    // (moins de 30 jours), pour ne pas le recréer faute de le retrouver.
    const [resumeDismissed, setResumeDismissed] = useState(false);
    const [openedAt] = useState(() => Date.now());
    // Devis saisis sans réseau, en attente d'écriture en base (OfflineSync
    // s'en charge au retour du réseau).
    const { items: queuedQuotes } = useQuoteOutbox();
    const isOnline = useNetworkStatus();

    const latestDraft = React.useMemo(() => {
        const limit = openedAt - 30 * 24 * 3600 * 1000;
        return devisList
            .filter(d => d.status === 'draft' && !d.archived_at && (d.title || '').trim())
            .filter(d => isTestMode || !(d.client_name?.includes('⚗️') || (testClient?.id && d.client_id === testClient.id)))
            .filter(d => new Date(d.updated_at || d.created_at).getTime() > limit)
            .sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at))[0] || null;
    }, [devisList, isTestMode, testClient, openedAt]);
    // Brouillons vides (aucune ligne ou 0 €) de plus de 30 jours : des essais
    // ou des doublons abandonnés qui encombrent la liste. Suppression groupée.
    const { invalidateQuotes } = useInvalidateCache();
    const [staleDismissed, setStaleDismissed] = useState(false);
    const [purging, setPurging] = useState(false);
    const staleEmptyDrafts = React.useMemo(() => {
        const limit = openedAt - 30 * 24 * 3600 * 1000;
        return devisList.filter(d =>
            d.status === 'draft'
            && !d.archived_at
            && (!Array.isArray(d.items) || d.items.length === 0 || !(Number(d.total_ttc) > 0))
            && new Date(d.updated_at || d.created_at).getTime() < limit
        );
    }, [devisList, openedAt]);
    const purgeStaleDrafts = async () => {
        if (staleEmptyDrafts.length === 0) return;
        setPurging(true);
        try {
            const ids = staleEmptyDrafts.map(d => d.id);
            const { error } = await supabase.from('quotes').delete().in('id', ids);
            if (error) throw error;
            trackEvent('brouillons_vides_supprimes', { count: ids.length });
            invalidateQuotes();
            setStaleDismissed(true);
        } catch (err) {
            console.error('Purge drafts failed:', err);
        } finally {
            setPurging(false);
        }
    };
    const resumeDraftLabel = (d) => {
        const when = new Date(d.updated_at || d.created_at);
        const sameDay = when.toDateString() === new Date().toDateString();
        const time = when.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        return sameDay ? `aujourd'hui à ${time}` : `le ${when.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} à ${time}`;
    };

    const handleShowHistory = async (stats) => {
        if (!stats?.email_send_id) return;
        const { data, error } = await supabase
            .from('email_opens')
            .select('opened_at, user_agent, ip_address, is_bot')
            .eq('email_send_id', stats.email_send_id)
            .order('opened_at', { ascending: false });
        if (error) {
            toast.error("Impossible de charger l'historique");
            return;
        }
        setOpenHistoryModal({ stats, opens: data || [] });
    };

    const refreshQuotes = () => queryClient.invalidateQueries({ queryKey: ['quotes', user?.id] });

    // « Payée » directement depuis la liste : mode de règlement puis
    // enregistrement, sans ouvrir la facture.
    const [askPaymentMethod, paymentPrompt] = usePaymentMethodPrompt();
    const [offerPaymentEmail, paymentEmailModal] = usePaymentReceivedEmail();
    const canMarkPaid = (devis) => devis.type === 'invoice' && !devis.archived_at
        && ['accepted', 'sent', 'billed'].includes(devis.status);
    const handleMarkPaid = async (e, devis) => {
        e.stopPropagation();
        const ref = devis.invoice_number || `Facture #${devis.quote_number || devis.id}`;
        const method = await askPaymentMethod({
            title: `${ref} payée`,
            message: `${formatCurrency(devis.total_ttc || 0)} encaissés aujourd'hui.`,
            defaultMethod: devis.payment_method || undefined,
        });
        if (!method) return;
        try {
            await markInvoicePaid(devis.id, user.id, method);
            toast.success('Facture marquée payée');
            offerPaymentEmail(devis);
            refreshQuotes();
            queryClient.invalidateQueries({ queryKey: ['dashboard'] });
        } catch (err) {
            toast.error('Erreur : ' + err.message);
        }
    };

    const handleArchive = async (e, devisId) => {
        e.stopPropagation();
        try {
            await archiveQuote(devisId, user.id);
            toast.success('Devis archivé', {
                action: {
                    label: 'Annuler',
                    onClick: async () => {
                        try {
                            await unarchiveQuote(devisId, user.id);
                            refreshQuotes();
                        } catch (err2) {
                            toast.error('Erreur de restauration : ' + err2.message);
                        }
                    },
                },
            });
            refreshQuotes();
        } catch (err) {
            toast.error("Erreur d'archivage : " + err.message);
        }
    };

    const handleUnarchive = async (e, devisId) => {
        e.stopPropagation();
        try {
            await unarchiveQuote(devisId, user.id);
            toast.success('Devis restauré');
            refreshQuotes();
        } catch (err) {
            toast.error('Erreur de restauration : ' + err.message);
        }
    };

    const [searchTerm, setSearchTerm] = useState('');
    const debouncedSearch = useDebounce(searchTerm, 300);
    const importInputRef = React.useRef(null);

    const [viewMode, setViewMode] = useState(() => localStorage.getItem('devis_view_mode') || 'list');
    const toggleViewMode = () => setViewMode(v => {
        const next = v === 'list' ? 'kanban' : 'list';
        localStorage.setItem('devis_view_mode', next);
        return next;
    });

    const [statusFilter, setStatusFilter] = useState(location.state?.filter || 'all');
    const [mergeMode, setMergeMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState(new Set());

    const toggleSelect = (e, id) => {
        e.stopPropagation();
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const handleCancelMerge = () => { setMergeMode(false); setSelectedIds(new Set()); };

    const handleMerge = () => {
        if (selectedIds.size < 2) return;
        navigate('/app/devis/new', { state: { mergeIds: [...selectedIds] } });
    };

    // Reset filter if location state changes
    useEffect(() => {
        if (location.state?.filter) {
            setStatusFilter(location.state.filter);
        }
    }, [location.state]);

    // Mode d'import : 'archive' (votre devis) | 'competitor' (offre concurrente, contre-proposition)
    const [importMode, setImportMode] = useState('archive');

    const handleImportClick = (mode = 'archive') => {
        setImportMode(mode);
        importInputRef.current?.click();
    };

    const handleFileChange = (event) => {
        const file = event.target.files?.[0];
        if (file) {
            navigate('/app/devis/new', { state: { importFile: file, importMode } });
        }
    };

    const isArchivedTab = statusFilter === 'archived';

    const filteredDevis = devisList.filter(devis => {
        if (!isTestMode && (devis.client_name?.includes('⚗️') || (testClient?.id && devis.client_id === testClient.id))) return false;

        // Hide archived quotes from every tab except the dedicated "Archives" view
        if (isArchivedTab) {
            if (!devis.archived_at) return false;
        } else {
            if (devis.archived_at) return false;
        }

        const q = normalizeSearch(debouncedSearch.trim());
        const matchesSearch = !q ||
            normalizeSearch(devis.client_name).includes(q) ||
            devis.id.toString().includes(q) ||
            normalizeSearch(devis.title).includes(q) ||
            (devis.quote_number && devis.quote_number.toString().includes(q)) ||
            normalizeSearch(devis.invoice_number).includes(q);

        const matchesStatus = statusFilter === 'all' || isArchivedTab ||
            (statusFilter === 'pending' ? ['draft', 'sent'].includes(devis.status) :
            statusFilter === 'rejected' ? ['rejected', 'refused'].includes(devis.status) :
            devis.status === statusFilter);

        return matchesSearch && matchesStatus;
    });

    const {
        visibleItems: pagedDevis,
        hasMore: hasMoreDevis,
        hiddenCount: hiddenDevisCount,
        loadMore: loadMoreDevis,
        showAll: showAllDevis,
    } = useProgressiveList(filteredDevis, { pageSize: 100 });

    // Counts per filter tab (excluding test data). Active counts exclude archived;
    // the "archived" tab counts archived-only.
    const visibleDevis = devisList.filter(d =>
        isTestMode || (!d.client_name?.includes('⚗️') && !(testClient?.id && d.client_id === testClient.id))
    );
    const activeDevis = visibleDevis.filter(d => !d.archived_at);
    const archivedCount = visibleDevis.filter(d => !!d.archived_at).length;
    const countFor = (status) => {
        if (status === 'archived') return archivedCount;
        if (status === 'all') return activeDevis.length;
        if (status === 'pending') return activeDevis.filter(d => ['draft', 'sent'].includes(d.status)).length;
        if (status === 'rejected') return activeDevis.filter(d => ['rejected', 'refused'].includes(d.status)).length;
        return activeDevis.filter(d => d.status === status).length;
    };

    // Expiry warning: sent/draft devis with valid_until within 7 days
    const isExpiringSoon = (devis) => {
        if (!['sent', 'draft'].includes(devis.status) || !devis.valid_until) return false;
        const daysLeft = Math.ceil((new Date(devis.valid_until) - new Date()) / (1000 * 60 * 60 * 24));
        return daysLeft >= 0 && daysLeft <= 7;
    };
    const isExpired = (devis) => {
        if (!['sent', 'draft'].includes(devis.status) || !devis.valid_until) return false;
        return new Date(devis.valid_until) < new Date();
    };

    // Sous-onglet actif : 'liste' ou 'relances'
    const isFollowUpsTab = statusFilter === 'followups';

    // Estimation client-side des relances en retard (délais par défaut : 3-7-7-13j)
    const FOLLOW_UP_DEFAULT_DELAYS = [3, 7, 7, 13];
    const billedByChildren = idsBilledByChildren(devisList);
    const followUpDueCount = activeDevis.filter(d => {
        if (d.status !== 'sent') return false;
        if (reopenedAfterExpiryAt(d)) return true;
        const nextStep = d.follow_up_count || 0;
        if (nextStep >= FOLLOW_UP_DEFAULT_DELAYS.length) return false;
        const delay = FOLLOW_UP_DEFAULT_DELAYS[nextStep];
        const ref = d.last_followup_at ? new Date(d.last_followup_at) : new Date(d.date || d.created_at);
        const due = new Date(ref);
        due.setDate(due.getDate() + delay);
        return due <= new Date();
    }).length + activeDevis.filter(d => !billedByChildren.has(d.id) && invoiceReminderStatus(d)?.dueNow).length;

    if (loading) {
        return <LoadingState className="h-64" />;
    }

    return (
        <div className="space-y-6">
            {paymentPrompt}
            {paymentEmailModal}
            {queuedQuotes.length > 0 && !isArchivedTab && (
                <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-2xl p-3 sm:p-4 flex items-center gap-3">
                    <div className="p-1.5 bg-amber-100 dark:bg-amber-900/40 rounded-full text-amber-600 shrink-0">
                        <CloudOff className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                            {queuedQuotes.length > 1
                                ? `${queuedQuotes.length} devis saisis hors connexion attendent d'être enregistrés`
                                : 'Un devis saisi hors connexion attend d\'être enregistré'}
                        </p>
                        <p className="text-xs text-amber-700 dark:text-amber-400 truncate">
                            {queuedQuotes.map(q => q.title || 'Sans titre').join(' · ')}
                            {isOnline ? ' — enregistrement en cours.' : ' — ils partiront tout seuls au retour du réseau.'}
                        </p>
                    </div>
                </div>
            )}
            {latestDraft && !resumeDismissed && !isArchivedTab && (
                <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-2xl p-3 sm:p-4 flex items-center gap-3">
                    <div className="p-1.5 bg-amber-100 dark:bg-amber-900/40 rounded-full text-amber-600 shrink-0">
                        <Clock className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-amber-800 dark:text-amber-300 truncate">
                            Reprendre {latestDraft.type === 'invoice' ? 'la facture' : 'le devis'} « {latestDraft.title} »
                        </p>
                        <p className="text-xs text-amber-700 dark:text-amber-400">
                            Brouillon enregistré {resumeDraftLabel(latestDraft)}{latestDraft.client_name ? ` pour ${latestDraft.client_name}` : ''}.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            trackEvent('brouillon_repris', { source: 'liste', type: latestDraft.type || 'quote' });
                            navigate(`/app/devis/${latestDraft.id}`);
                        }}
                        className="px-3 py-1.5 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors shrink-0"
                    >
                        Reprendre
                    </button>
                    <button type="button" onClick={() => setResumeDismissed(true)} aria-label="Fermer" className="text-amber-500 hover:text-amber-700 shrink-0 p-3 -m-2">
                        <X className="w-4 h-4" />
                    </button>
                </div>
            )}
            {staleEmptyDrafts.length > 0 && !staleDismissed && !isArchivedTab && (
                <div className="bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 rounded-2xl p-3 sm:p-4 flex items-center gap-3">
                    <div className="p-1.5 bg-gray-200 dark:bg-gray-700 rounded-full text-gray-600 dark:text-gray-300 shrink-0">
                        <Archive className="w-4 h-4" />
                    </div>
                    <p className="flex-1 min-w-0 text-sm text-gray-700 dark:text-gray-300">
                        {staleEmptyDrafts.length === 1
                            ? 'Un brouillon vide de plus de 30 jours encombre la liste.'
                            : `${staleEmptyDrafts.length} brouillons vides de plus de 30 jours encombrent la liste.`}
                    </p>
                    <button
                        type="button"
                        onClick={purgeStaleDrafts}
                        disabled={purging}
                        className="px-3 py-1.5 text-sm font-semibold text-gray-800 dark:text-gray-100 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg disabled:opacity-60 shrink-0"
                    >
                        {purging ? 'Suppression…' : 'Supprimer'}
                    </button>
                    <button type="button" onClick={() => setStaleDismissed(true)} aria-label="Fermer" className="text-gray-400 hover:text-gray-600 shrink-0">
                        <X className="w-4 h-4" />
                    </button>
                </div>
            )}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <h1 className="ios-title">
                    Devis &amp; Factures
                </h1>
                <div className="flex gap-2 relative">
                    {!mergeMode ? (
                        <>
                            {/* Toggle Liste / Kanban */}
                            <button
                                onClick={toggleViewMode}
                                title={viewMode === 'list' ? 'Vue pipeline (Kanban)' : 'Vue liste'}
                                className="flex items-center justify-center w-10 h-10 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                            >
                                {viewMode === 'list'
                                    ? <LayoutGrid className="w-4 h-4" />
                                    : <List className="w-4 h-4" />
                                }
                            </button>
                            {/* Téléphone : la bulle « Nouveau devis » du bas d'écran fait déjà ce travail. */}
                            <Button className="hidden! nav:inline-flex!" onClick={() => navigate('/app/devis/new')}>
                                <Plus className="w-5 h-5" />
                                Nouveau Devis
                            </Button>
                            {/* Options secondaires (import, fusion, exports) */}
                            <OverflowMenu
                                label="Plus d'options"
                                width="w-72"
                                items={[
                                    {
                                        label: 'Importer un devis archivé',
                                        description: 'Récupérer un de vos anciens devis (PDF/Word)',
                                        icon: Upload,
                                        onClick: () => handleImportClick('archive'),
                                    },
                                    {
                                        label: 'Faire une contre-proposition',
                                        description: "Importer le devis d'un concurrent comme base",
                                        icon: Layers,
                                        iconClassName: 'text-blue-500',
                                        onClick: () => handleImportClick('competitor'),
                                    },
                                    {
                                        label: 'Fusionner des devis',
                                        icon: Layers,
                                        onClick: () => setMergeMode(true),
                                    },
                                    { divider: true },
                                    {
                                        label: 'Exporter en CSV',
                                        icon: Download,
                                        disabled: filteredDevis.length === 0,
                                        onClick: () => exportToCSV(
                                            filteredDevis,
                                            [
                                                { key: 'reference', label: 'Référence' },
                                                { key: 'type', label: 'Type' },
                                                { key: 'status', label: 'Statut' },
                                                { key: 'client_name', label: 'Client' },
                                                { key: 'date', label: 'Date', format: (v) => v ? formatDate(v) : '' },
                                                { key: 'valid_until', label: 'Valide jusqu\'au', format: (v) => v ? formatDate(v) : '' },
                                                { key: 'total_ht', label: 'Total HT' },
                                                { key: 'total_tva', label: 'TVA' },
                                                { key: 'total_ttc', label: 'Total TTC' },
                                            ],
                                            'devis'
                                        ),
                                    },
                                    {
                                        label: 'Exporter le détail des lignes (CSV)',
                                        description: 'Toutes les lignes (prix unitaires, marges) pour bâtir un référentiel',
                                        icon: Layers,
                                        iconClassName: 'text-purple-500',
                                        disabled: filteredDevis.length === 0,
                                        onClick: () => {
                                            const rows = buildLineItemRows(filteredDevis);
                                            if (rows.length === 0) {
                                                toast.info('Aucune ligne à exporter dans cette sélection.');
                                                return;
                                            }
                                            exportToCSV(rows, LINE_ITEM_COLUMNS, 'referentiel-lignes');
                                            toast.success(`${rows.length} ligne${rows.length > 1 ? 's' : ''} exportée${rows.length > 1 ? 's' : ''}`);
                                        },
                                    },
                                ]}
                            />
                        </>
                    ) : (
                        <button
                            onClick={handleCancelMerge}
                            className="flex items-center justify-center px-4 py-2 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                        >
                            <X className="w-5 h-5 mr-2" />
                            Annuler
                        </button>
                    )}
                </div>
                <input
                    type="file"
                    ref={importInputRef}
                    onChange={handleFileChange}
                    accept="application/pdf, .docx, application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    className="hidden"
                />
            </div>

            {/* Filtres et Recherche */}
            <div className="flex flex-col md:flex-row gap-4">
                {!isFollowUpsTab && (
                    <div className="relative flex-1">
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                            <Search className="h-5 w-5 text-gray-400" />
                        </div>
                        <input
                            type="search"
                            inputMode="search"
                            placeholder="Rechercher un devis, un client..."
                            className="block w-full pl-10 pr-11 py-2 border border-gray-300 dark:border-gray-700 rounded-lg leading-5 bg-white dark:bg-gray-900 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-gray-400 focus:outline-none focus:placeholder-gray-400 focus:ring-1 focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={() => setSearchTerm('')}
                                aria-label="Effacer la recherche"
                                className="absolute inset-y-0 right-0 w-11 flex items-center justify-center text-gray-400 hover:text-gray-600"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        )}
                    </div>
                )}
                <div className={`flex bg-gray-100 dark:bg-gray-800 p-1 rounded-lg overflow-x-auto ${isFollowUpsTab ? 'flex-1' : ''}`}>
                    {['all', 'pending', 'accepted', 'paid', 'rejected', 'archived', 'followups'].map((status) => {
                        const count = status !== 'followups' ? countFor(status) : null;
                        // Hide the "Archives" tab when there is nothing archived (avoids visual clutter
                        // for users who never use the feature).
                        if (status === 'archived' && count === 0 && statusFilter !== 'archived') return null;
                        const labels = {
                            all: 'Tous', pending: 'En cours',
                            accepted: 'Signés', rejected: 'Refusés',
                            paid: 'Payés', archived: 'Archives'
                        };
                        return (
                            <button
                                key={status}
                                onClick={() => setStatusFilter(status)}
                                className={`px-3 py-2.5 sm:py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap flex-shrink-0 flex items-center gap-1 ${status === 'followups' ? 'ml-auto' : ''} ${statusFilter === status
                                    ? status === 'followups'
                                        ? 'bg-ios text-white shadow-sm'
                                        : 'bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm'
                                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
                                    }`}
                            >
                                {status === 'followups' ? (
                                    <>
                                        <Send className="w-3 h-3" />
                                        Relances
                                        {followUpDueCount > 0 && (
                                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none ${statusFilter === 'followups' ? 'bg-white/30 text-white' : 'bg-amber-500 text-white'}`}>
                                                {followUpDueCount}
                                            </span>
                                        )}
                                    </>
                                ) : status === 'archived' ? (
                                    <>
                                        <Archive className="w-3 h-3" />
                                        {labels[status]}
                                        {count > 0 && (
                                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none ${statusFilter === status ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300' : 'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-400'}`}>
                                                {count}
                                            </span>
                                        )}
                                    </>
                                ) : (
                                    <>
                                        {labels[status]}
                                        {count > 0 && (
                                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none ${statusFilter === status ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300' : 'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-400'}`}>
                                                {count}
                                            </span>
                                        )}
                                    </>
                                )}
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Contenu : liste, kanban ou relances */}
            {isFollowUpsTab ? (
                <Suspense fallback={<LoadingState />}>
                    <FollowUps embedded />
                </Suspense>
            ) : viewMode === 'kanban' ? (
                <DevisKanban devis={filteredDevis} searchTerm={debouncedSearch} />
            ) : (
                <>
                    {/* Desktop Table View */}
                    <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 overflow-hidden hidden md:block">
                        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
                            <thead className="bg-gray-50 dark:bg-gray-800/50">
                                <tr>
                                    {mergeMode && <th className="pl-4 pr-2 py-3 w-10" />}
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Numéro</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Client / Objet</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Date</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Montant TTC</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Statut</th>
                                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Relance</th>
                                </tr>
                            </thead>
                            <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-800">
                                {pagedDevis.map((devis) => (
                                    <tr
                                        key={devis.id}
                                        className={`group hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors cursor-pointer ${mergeMode && selectedIds.has(devis.id) ? 'bg-blue-50 dark:bg-blue-900/20' : ''}`}
                                        onClick={mergeMode ? (e) => toggleSelect(e, devis.id) : () => navigate(`/app/devis/${devis.id}`)}
                                    >
                                        {mergeMode && (
                                            <td className="pl-4 pr-2 py-4 w-10">
                                                <input
                                                    type="checkbox"
                                                    checked={selectedIds.has(devis.id)}
                                                    onChange={(e) => toggleSelect(e, devis.id)}
                                                    onClick={(e) => e.stopPropagation()}
                                                    className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                                />
                                            </td>
                                        )}
                                        <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-blue-600 dark:text-blue-400">
                                            {documentRef(devis)}
                                        </td>
                                        <td className="px-6 py-4 text-sm">
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (devis.client_id) navigate(`/app/clients/${devis.client_id}`);
                                                }}
                                                className="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 hover:underline font-medium block"
                                            >
                                                {devis.client_name || 'Client inconnu'}
                                            </button>
                                            {devis.title && (
                                                <span className="text-xs text-gray-400 dark:text-gray-500 truncate block max-w-[220px]">{devis.title}</span>
                                            )}
                                        </td>
                                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">
                                            <div>{formatDate(devis.date)}</div>
                                            {isExpired(devis) && (
                                                <span className="text-xs font-medium text-red-600 dark:text-red-400">Expiré</span>
                                            )}
                                            {isExpiringSoon(devis) && !isExpired(devis) && (
                                                <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                                                    Expire bientôt
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-gray-900 dark:text-white">
                                            {devis.total_ttc ? formatCurrency(devis.total_ttc) : '-'}
                                        </td>
                                        <td className="px-6 py-4 whitespace-nowrap">
                                            <div className="flex flex-col gap-1">
                                                <StatusBadge status={devis.status} />
                                                {devis.type === 'invoice' && <TransmissionBadge status={devis.transmission_status} />}
                                                {['accepted', 'billed'].includes(devis.status) && (
                                                    <UrgencyBadge value={devis.urgency} />
                                                )}
                                                <EngagementBadge
                                                    devis={devis}
                                                    stats={emailStats?.byQuote.get(devis.id)}
                                                    onOpenHistory={handleShowHistory}
                                                />
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400">
                                            <div className="flex items-center justify-between gap-2">
                                                <span>
                                                    {devis.last_followup_at ? (
                                                        <span className="inline-flex items-center gap-1 text-orange-600 dark:text-orange-400">
                                                            <Send className="w-3 h-3" />
                                                            {formatFollowUpDate(devis.last_followup_at)}
                                                        </span>
                                                    ) : devis.status === 'sent' ? (
                                                        <span className="text-gray-400">-</span>
                                                    ) : null}
                                                </span>
                                                {!mergeMode && affaireRootId(devis) && (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); navigate(`/app/affaires/${affaireRootId(devis)}`); }}
                                                        title="Suivi de l'affaire : devis, signature, acompte, chantier, facture"
                                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold text-ios bg-ios/10 hover:bg-ios/20 transition-colors"
                                                    >
                                                        <Route className="w-4 h-4" />
                                                        Suivi
                                                    </button>
                                                )}
                                                {!mergeMode && canMarkPaid(devis) && (
                                                    <button
                                                        onClick={(e) => handleMarkPaid(e, devis)}
                                                        title="Paiement reçu : marquer la facture payée"
                                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors"
                                                    >
                                                        <Banknote className="w-4 h-4" />
                                                        Payée
                                                    </button>
                                                )}
                                                {!mergeMode && (
                                                    devis.archived_at ? (
                                                        <button
                                                            onClick={(e) => handleUnarchive(e, devis.id)}
                                                            title="Restaurer ce devis"
                                                            className="p-2.5 rounded-md text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 transition-colors"
                                                        >
                                                            <ArchiveRestore className="w-4 h-4" />
                                                        </button>
                                                    ) : (
                                                        <button
                                                            onClick={(e) => handleArchive(e, devis.id)}
                                                            title="Archiver (libère le tableau de bord, restaurable plus tard)"
                                                            className="p-2.5 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors opacity-100 md:opacity-0 md:group-hover:opacity-100"
                                                        >
                                                            <Archive className="w-4 h-4" />
                                                        </button>
                                                    )
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Card View */}
                    <div className="md:hidden space-y-4">
                        {pagedDevis.map((devis) => (
                            <div
                                key={devis.id}
                                className={`bg-white dark:bg-gray-900 p-4 rounded-2xl shadow-sm border flex flex-col gap-3 active:scale-[0.98] transition-transform cursor-pointer ${mergeMode && selectedIds.has(devis.id) ? 'border-blue-400 dark:border-blue-500 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-100 dark:border-gray-800'}`}
                                onClick={mergeMode ? (e) => toggleSelect(e, devis.id) : () => navigate(`/app/devis/${devis.id}`)}
                            >
                                {mergeMode && (
                                    <div className="flex items-center gap-2 text-sm text-blue-600 dark:text-blue-400">
                                        <input
                                            type="checkbox"
                                            checked={selectedIds.has(devis.id)}
                                            onChange={(e) => toggleSelect(e, devis.id)}
                                            onClick={(e) => e.stopPropagation()}
                                            className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                        />
                                        <span className="text-xs">{selectedIds.has(devis.id) ? 'Sélectionné' : 'Sélectionner'}</span>
                                    </div>
                                )}
                                <div className="flex justify-between items-start gap-2">
                                    <div className="min-w-0 overflow-hidden">
                                        <span className={`text-xs font-semibold px-2 py-1 rounded inline-block max-w-full truncate ${devis.type === 'invoice' ? 'text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-900/30' : (devis.type === 'amendment' ? 'text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-900/30' : 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/30')}`}>
                                            {devis.type === 'invoice'
                                                ? (devis.invoice_number || `Facture #${devis.quote_number || devis.id}`)
                                                : devis.type === 'credit_note'
                                                    ? (devis.invoice_number || `Avoir #${devis.quote_number || devis.id}`)
                                                    : `${devis.type === 'amendment' ? 'Avenant' : 'Devis'} #${devis.quote_number || devis.id}`}
                                        </span>
                                        <h3 className="font-bold text-gray-900 dark:text-white mt-2 truncate">{devis.client_name || 'Client inconnu'}</h3>
                                        {devis.title && (
                                            <p className="text-xs text-gray-400 dark:text-gray-500 truncate">{devis.title}</p>
                                        )}
                                        <p className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-2 flex-wrap mt-0.5">
                                            <span>{formatDate(devis.date)}</span>
                                            {isExpired(devis) && <span className="text-red-600 dark:text-red-400 font-medium">Expiré</span>}
                                            {isExpiringSoon(devis) && !isExpired(devis) && <span className="text-amber-600 dark:text-amber-400 font-medium">Expire bientôt</span>}
                                            {devis.last_followup_at && (
                                                <span className="text-orange-600 dark:text-orange-400 inline-flex items-center gap-0.5">
                                                    <Send className="w-2.5 h-2.5" />
                                                    {formatFollowUpDate(devis.last_followup_at)}
                                                </span>
                                            )}
                                        </p>
                                    </div>
                                    <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                                        <StatusBadge status={devis.status} />
                                        {devis.type === 'invoice' && <TransmissionBadge status={devis.transmission_status} />}
                                        {['accepted', 'billed'].includes(devis.status) && (
                                            <UrgencyBadge value={devis.urgency} />
                                        )}
                                        <EngagementBadge
                                            devis={devis}
                                            stats={emailStats?.byQuote.get(devis.id)}
                                            onOpenHistory={handleShowHistory}
                                        />
                                        <span className="font-bold text-gray-900 dark:text-white text-base whitespace-nowrap">
                                            {devis.total_ttc ? formatCurrency(devis.total_ttc) : '-'}
                                        </span>
                                        {/* Actions côte à côte : empilées, elles doublaient la
                                            hauteur de la carte (trois devis par écran). */}
                                        <div className="flex items-center justify-end gap-1">
                                        {!mergeMode && affaireRootId(devis) && (
                                            <button
                                                onClick={(e) => { e.stopPropagation(); navigate(`/app/affaires/${affaireRootId(devis)}`); }}
                                                className="inline-flex items-center justify-center gap-1 text-sm font-semibold text-ios px-3 min-h-[44px] rounded-md bg-ios/10"
                                            >
                                                <Route className="w-4 h-4" />
                                                Suivi
                                            </button>
                                        )}
                                        {!mergeMode && canMarkPaid(devis) && (
                                            <button
                                                onClick={(e) => handleMarkPaid(e, devis)}
                                                className="inline-flex items-center justify-center gap-1 text-sm font-semibold text-emerald-700 dark:text-emerald-300 px-3 min-h-[44px] rounded-md bg-emerald-50 dark:bg-emerald-900/30"
                                            >
                                                <Banknote className="w-4 h-4" />
                                                Payée
                                            </button>
                                        )}
                                        {!mergeMode && (
                                            devis.archived_at ? (
                                                <button
                                                    onClick={(e) => handleUnarchive(e, devis.id)}
                                                    className="inline-flex items-center justify-center gap-1 text-sm font-medium text-emerald-600 px-3 min-h-[44px] rounded-md bg-emerald-50 dark:bg-emerald-900/30"
                                                >
                                                    <ArchiveRestore className="w-4 h-4" />
                                                    Restaurer
                                                </button>
                                            ) : (
                                                <button
                                                    onClick={(e) => handleArchive(e, devis.id)}
                                                    className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                                                    title="Archiver"
                                                    aria-label="Archiver"
                                                >
                                                    <Archive className="w-5 h-5" />
                                                </button>
                                            )
                                        )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>

                    {filteredDevis.length === 0 && (
                        devisList.length === 0 ? (
                            /* Aucun devis en base — premier usage */
                            <EmptyState
                                size="lg"
                                icon={FileText}
                                title="Créez votre premier devis"
                                description="Envoyez un document professionnel à votre client en moins de 2 minutes, directement depuis votre téléphone."
                                action={{ label: 'Créer mon premier devis', icon: Plus, onClick: () => navigate('/app/devis/new') }}
                            >
                                <button
                                    type="button"
                                    onClick={startExample}
                                    disabled={exampleBusy}
                                    className="mt-3 inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#007AFF] border-2 border-[#007AFF]/30 hover:border-[#007AFF] bg-[#007AFF]/5 rounded-xl transition-colors disabled:opacity-60"
                                >
                                    {exampleBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                                    Essayer avec un exemple
                                </button>
                                <p className="mt-1.5 text-xs text-gray-400 dark:text-gray-500">
                                    Un devis déjà rempli pour votre métier. Rien n'est envoyé.
                                </p>
                                <p className="mt-4 text-sm text-gray-400 dark:text-gray-500">
                                    Vous avez déjà des devis ?{' '}
                                    <button onClick={() => handleImportClick('archive')} className="text-blue-500 hover:underline">
                                        Importez un PDF ou Word
                                    </button>
                                </p>
                            </EmptyState>
                        ) : searchTerm ? (
                            /* Recherche sans résultat */
                            <EmptyState
                                icon={Search}
                                title={<>Aucun résultat pour "<span className="font-medium">{searchTerm}</span>"</>}
                            />
                        ) : (
                            /* Filtre actif sans résultat */
                            <EmptyState title="Aucun devis dans cette catégorie." />
                        )
                    )}

                    {hasMoreDevis && (
                        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-4">
                            <p className="text-sm text-gray-500 dark:text-gray-400">
                                {pagedDevis.length} affichés sur {filteredDevis.length}
                            </p>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={loadMoreDevis}
                                    className="px-4 py-2 text-sm font-medium bg-white text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors dark:bg-gray-800 dark:text-gray-200 dark:border-gray-700"
                                >
                                    Voir {Math.min(100, hiddenDevisCount)} de plus
                                </button>
                                <button
                                    onClick={showAllDevis}
                                    className="px-4 py-2 text-sm font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
                                >
                                    Tout afficher
                                </button>
                            </div>
                        </div>
                    )}
                </>
            )}

            {/* Barre flottante de fusion */}
            {mergeMode && (
                <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-5 py-3 rounded-full shadow-xl border transition-all"
                    style={{ background: selectedIds.size >= 2 ? '#2563eb' : '#f3f4f6', color: selectedIds.size >= 2 ? '#fff' : '#6b7280', borderColor: selectedIds.size >= 2 ? '#1d4ed8' : '#e5e7eb' }}
                >
                    <Layers className="w-4 h-4 flex-shrink-0" />
                    {selectedIds.size < 2 ? (
                        <span className="text-sm">Sélectionnez au moins 2 devis</span>
                    ) : (
                        <>
                            <span className="text-sm font-medium">{selectedIds.size} devis sélectionnés</span>
                            <button
                                onClick={handleMerge}
                                className="ml-2 px-4 py-1.5 bg-white text-blue-600 text-sm font-semibold rounded-full hover:bg-blue-50 transition-colors"
                            >
                                Fusionner
                            </button>
                        </>
                    )}
                    <button onClick={handleCancelMerge} className="ml-1 opacity-70 hover:opacity-100 transition-opacity">
                        <X className="w-4 h-4" />
                    </button>
                </div>
            )}

            {openHistoryModal && (
                <div
                    className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4"
                    onClick={() => setOpenHistoryModal(null)}
                >
                    <div
                        className="bg-white dark:bg-gray-900 rounded-2xl shadow-xl max-w-md w-full max-h-[80vh] flex flex-col"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="p-5 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
                            <div>
                                <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                                    <MailOpen className="w-5 h-5 text-emerald-500" />
                                    Historique d'ouverture
                                </h3>
                                {(() => {
                                    const genuine = openHistoryModal.opens.filter(o => !o.is_bot).length;
                                    const bots = openHistoryModal.opens.length - genuine;
                                    return (
                                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                            {genuine} ouverture{genuine > 1 ? 's' : ''} client{genuine > 1 ? 's' : ''}
                                            {bots > 0 && (
                                                <span className="text-gray-400 dark:text-gray-500">
                                                    {' · '}{bots} automatique{bots > 1 ? 's' : ''} (ignorée{bots > 1 ? 's' : ''})
                                                </span>
                                            )}
                                        </p>
                                    );
                                })()}
                            </div>
                            <button
                                onClick={() => setOpenHistoryModal(null)}
                                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                        <div className="p-5 overflow-y-auto flex-1">
                            {openHistoryModal.opens.length === 0 ? (
                                <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-8">
                                    Pas encore d'ouverture détectée.
                                </p>
                            ) : (
                                <ul className="space-y-3">
                                    {openHistoryModal.opens.map((o, i) => (
                                        <li key={i} className={`flex items-start gap-3 pb-3 border-b border-gray-100 dark:border-gray-800 last:border-0 ${o.is_bot ? 'opacity-60' : ''}`}>
                                            <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${o.is_bot ? 'bg-gray-100 dark:bg-gray-800' : 'bg-emerald-100 dark:bg-emerald-900/30'}`}>
                                                <MailOpen className={`w-3.5 h-3.5 ${o.is_bot ? 'text-gray-400 dark:text-gray-500' : 'text-emerald-600 dark:text-emerald-400'}`} />
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <p className="text-sm font-medium text-gray-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                                    {formatDateTime(o.opened_at)}
                                                    {o.is_bot && (
                                                        <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                                                            Automatique
                                                        </span>
                                                    )}
                                                </p>
                                                {o.user_agent && (
                                                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate" title={o.user_agent}>
                                                        {o.user_agent}
                                                    </p>
                                                )}
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            <p className="mt-4 text-[11px] text-gray-400 dark:text-gray-500 italic">
                                ⓘ Les ouvertures « automatiques » (proxy d'images Gmail, antivirus/passerelles de sécurité, aperçus de lien) sont détectées puis écartées du compteur : seules les ouvertures réelles du client sont comptabilisées. Le filtrage reste indicatif et peut ne pas être exhaustif.
                            </p>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default DevisList;
