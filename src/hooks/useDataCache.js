import { useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../utils/supabase';
import { fetchAllRows } from '../utils/fetchAllRows';
import { procurementCostByQuote, spentHoursByQuote } from '../utils/realizedMargin';
import { useAuth } from '../context/AuthContext';
import { saveToOfflineCache, getFromOfflineCache } from '../utils/offlineCache';
import { savedCopy } from '../utils/savedCopy';
import { useRealtimeSubscription } from './useRealtimeSubscription';
import { toastError } from '../utils/supabaseErrorHandler';
import { isAdmin } from '../constants/admin';

/**
 * Hooks de cache pour les données principales
 * Utilise React Query pour :
 * - Éviter les rechargements inutiles
 * - Garder les données en mémoire entre les pages
 * - Synchroniser automatiquement après modifications
 * - Persister en localStorage pour consultation hors-ligne
 */

// Helper: wrap a queryFn with offline-aware caching.
// Single, predictable flow: try the fetch (Workbox may serve it from its
// runtime cache when offline). On success, persist the data to localStorage
// so it survives a page reload. On failure, fall back to whatever was last
// persisted; only re-throw when there's no usable cache.
function withOfflineCache(cacheKey, fetchFn) {
    return async () => {
        try {
            const data = await fetchFn();
            // Persist non-null payloads, including empty arrays — an empty
            // result is a legitimate state we want to honour offline.
            if (data !== undefined && data !== null) {
                saveToOfflineCache(cacheKey, data);
            }
            return data;
        } catch (error) {
            const cached = getFromOfflineCache(cacheKey);
            if (cached?.data !== undefined) return cached.data;
            throw error;
        }
    };
}

// Cache des clients
export function useClients() {
    const { user } = useAuth();

    return useQuery({
        queryKey: ['clients', user?.id],
        queryFn: withOfflineCache(`clients_${user?.id}`, async () => {
            const { data, error } = await supabase
                .from('clients')
                .select('*')
                .order('name');
            if (error) throw error;
            return data || [];
        }),
        enabled: !!user,
        ...savedCopy(`clients_${user?.id}`, !!user),
        staleTime: 5 * 60 * 1000,
        gcTime: 30 * 60 * 1000,
    });
}

// Cache des devis/factures
export function useQuotes(filters = {}) {
    const { user } = useAuth();
    const queryClient = useQueryClient();
    const filterKey = JSON.stringify(filters);

    useRealtimeSubscription(
        user ? `quotes_realtime_${user.id}` : null,
        { table: 'quotes', filter: user ? `user_id=eq.${user.id}` : undefined },
        () => {
            queryClient.invalidateQueries({ queryKey: ['quotes', user?.id] });
            queryClient.invalidateQueries({ queryKey: ['quote'] });
        }
    );

    return useQuery({
        queryKey: ['quotes', user?.id, filters],
        queryFn: withOfflineCache(`quotes_${user?.id}_${filterKey}`, async () => {
            let query = supabase
                .from('quotes')
                .select('*')
                .order('created_at', { ascending: false });

            if (filters.status) {
                query = query.eq('status', filters.status);
            }
            if (filters.type) {
                query = query.eq('type', filters.type);
            }
            if (filters.client_id) {
                query = query.eq('client_id', filters.client_id);
            }

            const { data, error } = await query;
            if (error) throw error;
            return data || [];
        }),
        enabled: !!user,
        ...savedCopy(`quotes_${user?.id}_${filterKey}`, !!user),
        staleTime: 2 * 60 * 1000,
        gcTime: 15 * 60 * 1000,
        // Le temps réel ne tourne que liste ouverte : un statut changé ailleurs
        // (signature client, acompte encaissé depuis le suivi d'affaire, appli
        // remise au premier plan) doit apparaître dès le retour sur la liste.
        refetchOnMount: 'always',
        refetchOnWindowFocus: true,
    });
}

// Cache d'un devis spécifique
export function useQuote(id) {
    const { user } = useAuth();

    return useQuery({
        queryKey: ['quote', id],
        queryFn: withOfflineCache(`quote_${id}`, async () => {
            const { data, error } = await supabase
                .from('quotes')
                .select('*')
                .eq('id', id)
                .single();
            if (error) throw error;
            return data;
        }),
        enabled: !!user && !!id && id !== 'new',
        staleTime: 1 * 60 * 1000,
    });
}

// Cache de la bibliothèque de prix
export function usePriceLibrary() {
    const { user } = useAuth();

    return useQuery({
        queryKey: ['priceLibrary', user?.id],
        queryFn: async () => {
            const { data, error } = await fetchAllRows((from, to) => supabase
                .from('price_library')
                .select('*')
                .order('description')
                .order('id')
                .range(from, to));
            if (error) throw error;
            return data || [];
        },
        enabled: !!user,
        staleTime: 10 * 60 * 1000, // 10 minutes (change peu)
        gcTime: 60 * 60 * 1000, // 1 heure
    });
}

// Cache du profil utilisateur — utilise la RPC `get_my_profile_safe` qui
// strippe les clés API sensibles côté serveur (jamais transmises au frontend).
export function useUserProfile() {
    const { user } = useAuth();

    return useQuery({
        queryKey: ['profile', user?.id],
        queryFn: withOfflineCache(`profile_${user?.id}`, async () => {
            const { data, error } = await supabase.rpc('get_my_profile_safe');
            if (error) throw error;
            if (!data) return null;

            const aiPrefs = data?.ai_preferences || {};
            const settings = user.user_metadata?.activity_settings || {};

            return {
                ...data,
                ...aiPrefs,
                email: user.email,
                ...settings
            };
        }),
        enabled: !!user,
        staleTime: 10 * 60 * 1000,
        gcTime: 60 * 60 * 1000,
    });
}

// Cache du matériel à commander (procurement_items)
// Gardé en mémoire entre les pages : revenir sur « Matériel à commander »
// n'entraîne plus de rechargement complet avec spinner.
export function useProcurementItems() {
    const { user } = useAuth();

    return useQuery({
        queryKey: ['procurementItems', user?.id],
        queryFn: withOfflineCache(`procurementItems_${user?.id}`, async () => {
            const { data, error } = await supabase
                .from('procurement_items')
                .select('*')
                .eq('user_id', user.id)
                .order('created_at', { ascending: false });
            if (error) throw error;
            return data || [];
        }),
        enabled: !!user,
        ...savedCopy(`procurementItems_${user?.id}`, !!user),
        staleTime: 2 * 60 * 1000,
        gcTime: 15 * 60 * 1000,
    });
}

// Coût d'achat réel agrégé par devis, dérivé du cache useProcurementItems
// (aucune requête supplémentaire). Alimente l'indicateur « Marge réalisée »
// des devis et l'ajustement aux coûts réels de la Comptabilité / du Dashboard.
export function useProcurementCostByQuote() {
    const { data: rows = [] } = useProcurementItems();
    return useMemo(() => procurementCostByQuote(rows), [rows]);
}

// Heures réellement pointées par devis (task_tracking), en cache partagé.
// Met en relation la main d'œuvre facturée et la durée réelle des
// interventions dans l'indicateur « Marge réalisée » des devis.
export function useSpentHoursByQuote() {
    const { user } = useAuth();
    const { data: rows = [] } = useQuery({
        queryKey: ['taskTracking', user?.id],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('task_tracking')
                .select('quote_id, hours_spent')
                .eq('user_id', user.id);
            if (error) throw error;
            return data || [];
        },
        enabled: !!user,
        staleTime: 2 * 60 * 1000,
        gcTime: 15 * 60 * 1000,
    });
    return useMemo(() => spentHoursByQuote(rows), [rows]);
}

// Devis déjà faits et temps pointé, pour suggérer lignes et blocs de travaux
// dans l'éditeur. Pas de copie hors ligne : trop volumineux pour localStorage.
export function useQuoteHistory(enabled = true) {
    const { user } = useAuth();
    return useQuery({
        queryKey: ['quoteHistory', user?.id],
        queryFn: async () => {
            const [quotes, tracking] = await Promise.all([
                fetchAllRows((from, to) => supabase
                    .from('quotes')
                    .select('id, quote_number, type, status, title, date, parent_quote_id, planned_hours, work_stage, items')
                    .eq('user_id', user.id)
                    .or('type.in.(quote,amendment),and(type.eq.invoice,parent_quote_id.not.is.null)')
                    .order('id')
                    .range(from, to)),
                fetchAllRows((from, to) => supabase
                    .from('task_tracking')
                    .select('quote_id, hours_spent, work_block')
                    .eq('user_id', user.id)
                    .order('id')
                    .range(from, to)),
            ]);
            if (quotes.error) throw quotes.error;
            if (tracking.error) throw tracking.error;
            return { quotes: quotes.data, tracking: tracking.data };
        },
        enabled: !!user && enabled,
        staleTime: 10 * 60 * 1000,
        gcTime: 30 * 60 * 1000,
    });
}

// Cache de l'inventaire (matériaux dans price_library)
export function useInventory() {
    const { user } = useAuth();

    return useQuery({
        queryKey: ['inventory', user?.id],
        queryFn: async () => {
            const { data, error } = await fetchAllRows((from, to) => supabase
                .from('price_library')
                .select('*')
                .or('type.eq.material,type.is.null')
                .order('stock_quantity', { ascending: false })
                .order('id')
                .range(from, to));
            if (error) throw error;
            return data || [];
        },
        enabled: !!user,
        staleTime: 5 * 60 * 1000,
        gcTime: 30 * 60 * 1000,
    });
}

// Cache des événements agenda
export function useAgendaEvents(startDate, endDate) {
    const { user } = useAuth();

    return useQuery({
        queryKey: ['agenda', user?.id, startDate, endDate],
        queryFn: async () => {
            let query = supabase
                .from('events')
                .select('*')
                .order('start_date');

            if (startDate) {
                query = query.gte('start_date', startDate);
            }
            if (endDate) {
                query = query.lte('start_date', endDate);
            }

            const { data, error } = await query;
            if (error) throw error;
            return data || [];
        },
        enabled: !!user,
        staleTime: 2 * 60 * 1000,
        gcTime: 15 * 60 * 1000,
    });
}

// Prochain événement agenda (pour le dashboard KPI)
export function useNextEvent() {
    const { user } = useAuth();

    return useQuery({
        queryKey: ['nextEvent', user?.id],
        queryFn: async () => {
            const now = new Date();
            const today = now.toISOString().split('T')[0]; // YYYY-MM-DD
            // Premier rendez-vous dont la date+heure réelle n'est pas passée.
            const pickNext = (events) => events.find(ev => {
                const evDate = new Date(ev.date);
                const [h, m] = (ev.time || '09:00').split(':');
                evDate.setHours(parseInt(h, 10), parseInt(m, 10), 0, 0);
                return evDate.getTime() >= now.getTime();
            }) || null;
            try {
                // On récupère les prochains événements à partir d'aujourd'hui, triés
                // par date puis par heure, puis on filtre côté client sur la date+heure
                // réelle pour ignorer les rendez-vous déjà passés dans la journée.
                const { data, error } = await supabase
                    .from('events')
                    .select('id, title, date, time, type, address')
                    .eq('user_id', user.id)
                    .gte('date', today)
                    .order('date', { ascending: true })
                    .order('time', { ascending: true })
                    .limit(20);
                if (error) throw error;
                return pickNext(data || []);
            } catch (error) {
                // Zone blanche : on repart de la copie de l'agenda gardée sur le
                // téléphone (cf. agendaEvents.js), recalculée à l'heure actuelle.
                const cached = getFromOfflineCache(`agenda_${user.id}`);
                if (!Array.isArray(cached?.data)) throw error;
                const sorted = [...cached.data].sort((a, b) =>
                    String(a.date).localeCompare(String(b.date)) || (a.time || '').localeCompare(b.time || ''));
                return pickNext(sorted);
            }
        },
        enabled: !!user,
        staleTime: 60 * 1000,
        gcTime: 10 * 60 * 1000,
        // Réévalue chaque minute pour qu'une fois le RDV passé, le prochain
        // s'affiche automatiquement sans rechargement de page.
        refetchInterval: 60 * 1000,
    });
}

// Compteurs d'actions en attente (pour badges de navigation)
// Dérivé du cache useQuotes — pas de requête supplémentaire
export function usePendingCounts() {
    const { data: quotes = [] } = useQuotes();
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const overdueQuotes = quotes.filter(q =>
        q.status === 'sent' && new Date(q.date || q.created_at) < sevenDaysAgo
    ).length;

    const pendingInvoices = quotes.filter(q => q.status === 'billed' && q.type === 'invoice').length;

    const signedNotBilled = quotes.filter(q => q.status === 'accepted').length;

    const total = overdueQuotes + pendingInvoices + signedNotBilled;

    return { overdueQuotes, pendingInvoices, signedNotBilled, total };
}

// Hook : nombre de factures fournisseurs non traitées (status = 'new')
export function useNewReceivedInvoicesCount() {
    const { user } = useAuth();
    const { data: count = 0 } = useQuery({
        queryKey: ['newReceivedInvoices', user?.id],
        queryFn: async () => {
            if (!user) return 0;
            const { count, error } = await supabase
                .from('received_invoices')
                .select('*', { count: 'exact', head: true })
                .eq('user_id', user.id)
                .eq('status', 'new');
            return error ? 0 : (count ?? 0);
        },
        enabled: !!user,
        staleTime: 60 * 1000, // 1 minute
    });
    return count;
}

// Nombre de retours artisans « nouveaux » (pour pastille nav, admin uniquement)
export function useNewFeedbackCount() {
    const { user } = useAuth();
    const allowed = isAdmin(user);

    const { data: count = 0 } = useQuery({
        queryKey: ['newFeedbackCount', user?.id],
        queryFn: async () => {
            const { data, error } = await supabase.rpc('get_new_feedback_count');
            return error ? 0 : (data ?? 0);
        },
        enabled: !!user && allowed,
        staleTime: 60 * 1000, // 1 minute
    });

    return count;
}

// Nombre de messages non lus dans les portails clients (pour badge nav)
export function useUnreadPortalMessagesCount() {
    const { user } = useAuth();
    const queryClient = useQueryClient();

    useEffect(() => {
        if (!user) return;
        const channel = supabase
            .channel(`portal_msg_count_${user.id}`)
            .on('postgres_changes', {
                event:  'INSERT',
                schema: 'public',
                table:  'portal_messages',
                filter: `user_id=eq.${user.id}`,
            }, () => {
                queryClient.invalidateQueries({ queryKey: ['portalMessagesCount', user.id] });
            })
            .subscribe();
        return () => supabase.removeChannel(channel);
    }, [user?.id, queryClient]);

    const { data: count = 0 } = useQuery({
        queryKey: ['portalMessagesCount', user?.id],
        queryFn: async () => {
            if (!user) return 0;
            const { count, error } = await supabase
                .from('portal_messages')
                .select('*', { count: 'exact', head: true })
                .eq('user_id', user.id)
                .eq('sender_type', 'client')
                .is('read_at', null);
            return error ? 0 : (count ?? 0);
        },
        enabled: !!user,
        staleTime: 30 * 1000,
    });

    return count;
}

// Hook pour invalider le cache après une modification
export function useInvalidateCache() {
    const queryClient = useQueryClient();

    // Fonctions stables d'un rendu à l'autre : elles servent de dépendances
    // d'effets (ex. OfflineSync). Recréées à chaque rendu, elles relançaient
    // l'effet en boucle (agenda rechargé ~15 fois par seconde, réseau saturé).
    return useMemo(() => ({
        invalidateClients: () => queryClient.invalidateQueries({ queryKey: ['clients'] }),
        invalidateQuotes: () => {
            queryClient.invalidateQueries({ queryKey: ['quotes'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard'] });
        },
        invalidateQuote: (id) => queryClient.invalidateQueries({ queryKey: ['quote', id] }),
        invalidatePriceLibrary: () => queryClient.invalidateQueries({ queryKey: ['priceLibrary'] }),
        invalidateProfile: () => queryClient.invalidateQueries({ queryKey: ['profile'] }),
        invalidateInventory: () => queryClient.invalidateQueries({ queryKey: ['inventory'] }),
        invalidateProcurement: () => queryClient.invalidateQueries({ queryKey: ['procurementItems'] }),
        invalidateTimeTracking: () => queryClient.invalidateQueries({ queryKey: ['taskTracking'] }),
        invalidateAgenda: () => queryClient.invalidateQueries({ queryKey: ['agenda'] }),
        invalidateAll: () => queryClient.invalidateQueries(),
        invalidateInterventionReports: () => queryClient.invalidateQueries({ queryKey: ['interventionReports'] }),
        invalidateInterventionReport: (id) => queryClient.invalidateQueries({ queryKey: ['interventionReport', id] }),
    }), [queryClient]);
}

// Mutation pour sauvegarder un devis
export function useSaveQuote() {
    const queryClient = useQueryClient();
    const { user } = useAuth();

    return useMutation({
        mutationFn: async ({ id, data, isEditing }) => {
            if (isEditing) {
                const { data: result, error } = await supabase
                    .from('quotes')
                    .update({ ...data, updated_at: new Date() })
                    .eq('id', id)
                    .select()
                    .single();
                if (error) throw error;
                return result;
            } else {
                const { data: result, error } = await supabase
                    .from('quotes')
                    .insert([{ ...data, user_id: user.id }])
                    .select()
                    .single();
                if (error) throw error;
                return result;
            }
        },
        onSuccess: (data) => {
            queryClient.invalidateQueries({ queryKey: ['quotes'] });
            queryClient.invalidateQueries({ queryKey: ['quote', data.id] });
        },
        onError: (error) => toastError(error, 'Impossible d\'enregistrer le devis.'),
    });
}

// Cache des données du Dashboard (statistiques)
export function useDashboardData() {
    const { user } = useAuth();

    return useQuery({
        queryKey: ['dashboard', user?.id],
        queryFn: withOfflineCache(`dashboard_${user?.id}`, async () => {
            // Récupérer les devis avec les données clients
            const quotesRequest = supabase
                .from('quotes')
                .select('total_ht, total_ttc, date, created_at, paid_at, status, id, client_id, clients(name), type, parent_id, signed_at, items, title, valid_until, quote_number, invoice_number, last_followup_at, follow_up_count, archived_at, relance_snoozed_until, last_viewed_at, work_stage, has_material_deposit, deposit_percentage');

            // Compter les clients (hors client test)
            const clientCountRequest = supabase
                .from('clients')
                .select('*', { count: 'exact', head: true })
                .not('name', 'like', '⚗️%');

            // Compter les devis en attente (hors client test)
            const pendingCountRequest = supabase
                .from('quotes')
                .select('*, clients!inner(name)', { count: 'exact', head: true })
                .in('status', ['draft', 'sent'])
                .not('clients.name', 'like', '⚗️%');

            // Activité récente (hors client test)
            const recentQuotesRequest = supabase
                .from('quotes')
                .select('*, clients!inner(name)')
                .not('clients.name', 'like', '⚗️%')
                .order('created_at', { ascending: false })
                .limit(5);

            const recentSignaturesRequest = supabase
                .from('quotes')
                .select('*, clients!inner(name)')
                .not('clients.name', 'like', '⚗️%')
                .not('signed_at', 'is', null)
                .order('signed_at', { ascending: false })
                .limit(5);

            const recentClientsRequest = supabase
                .from('clients')
                .select('*')
                .not('name', 'like', '⚗️%')
                .order('created_at', { ascending: false })
                .limit(5);

            // Ensemble et non l'une après l'autre : sur un réseau lent, chaque
            // aller-retour compte.
            const [
                { data: quotes, error: quotesError },
                { count: clientCount },
                { count: pendingQuotesCount },
                { data: rQuotes },
                { data: rSignatures },
                { data: rClients },
            ] = await Promise.all([
                quotesRequest, clientCountRequest, pendingCountRequest,
                recentQuotesRequest, recentSignaturesRequest, recentClientsRequest,
            ]);
            if (quotesError) throw quotesError;

            const activities = [
                ...(rQuotes || []).map(q => ({ type: 'quote', date: q.created_at, description: `Devis créé pour ${q.clients?.name || 'Client inconnu'}`, amount: q.total_ttc })),
                ...(rSignatures || []).map(q => ({ type: 'signature', date: q.signed_at, description: `Devis signé par ${q.clients?.name || 'Client inconnu'}`, amount: q.total_ttc })),
                ...(rClients || []).map(c => ({ type: 'client', date: c.created_at, description: `Nouveau client : ${c.name}`, amount: null }))
            ].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 10);

            return {
                allQuotes: quotes || [],
                clientCount: clientCount || 0,
                pendingQuotesCount: pendingQuotesCount || 0,
                recentActivity: activities
            };
        }),
        enabled: !!user,
        ...savedCopy(`dashboard_${user?.id}`, !!user),
        staleTime: 2 * 60 * 1000,
        gcTime: 10 * 60 * 1000,
    });
}

// Cache des rapports d'intervention
export function useInterventionReports() {
    const { user } = useAuth();

    return useQuery({
        queryKey: ['interventionReports', user?.id],
        queryFn: withOfflineCache(`interventionReports_${user?.id}`, async () => {
            const { data, error } = await supabase
                .from('intervention_reports')
                .select('*')
                .order('date', { ascending: false });
            if (error) throw error;
            return data || [];
        }),
        enabled: !!user,
        staleTime: 2 * 60 * 1000,
        gcTime: 15 * 60 * 1000,
    });
}

// Cache d'un rapport d'intervention spécifique
export function useInterventionReport(id) {
    const { user } = useAuth();

    return useQuery({
        queryKey: ['interventionReport', id],
        queryFn: withOfflineCache(`interventionReport_${id}`, async () => {
            const { data, error } = await supabase
                .from('intervention_reports')
                .select('*')
                .eq('id', id)
                .single();
            if (error) throw error;
            return data;
        }),
        enabled: !!user && !!id && id !== 'new',
        staleTime: 1 * 60 * 1000,
    });
}

// Mutation pour sauvegarder un client
export function useSaveClient() {
    const queryClient = useQueryClient();
    const { user } = useAuth();

    return useMutation({
        mutationFn: async ({ id, data, isEditing }) => {
            if (isEditing) {
                const { data: result, error } = await supabase
                    .from('clients')
                    .update({ ...data, updated_at: new Date() })
                    .eq('id', id)
                    .select()
                    .single();
                if (error) throw error;
                return result;
            } else {
                const { data: result, error } = await supabase
                    .from('clients')
                    .insert([{ ...data, user_id: user.id }])
                    .select()
                    .single();
                if (error) throw error;
                return result;
            }
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['clients'] });
        },
        onError: (error) => toastError(error, 'Impossible d\'enregistrer le client.'),
    });
}
