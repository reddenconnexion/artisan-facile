import { useState, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Play, Square, Loader2, Timer, ChevronDown, CalendarClock } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { toast } from 'sonner';
import {
    getRunningClock, startClock, stopClock, setClockWorkBlock,
    elapsedSeconds, secondsToHours, formatHours, normalizeWorkBlock, WORK_BLOCKS,
} from '../utils/timeTracking';
import { pickCurrentEvent, worksiteForEvent, eventLabel } from '../utils/currentAppointment';
import { useChantierHours } from '../hooks/useChantierHours';
import { useInvalidateCache } from '../hooks/useDataCache';
import { announceReviewResult, finishChantierAndAskReview, requestReviewAtWorkEnd } from '../utils/reviewAtWorkEnd';

// Au départ du chantier (« Je repars ») : chantier déjà terminé → demande
// d'avis Google tout de suite ; sinon, on propose de le terminer en un geste.
const afterLeavingChantier = async (quoteId, label) => {
    const { data } = await supabase.from('quotes').select('work_stage').eq('id', quoteId).maybeSingle();
    if (data?.work_stage === 'completed') {
        announceReviewResult(await requestReviewAtWorkEnd(quoteId));
        return;
    }
    toast(`Chantier${label ? ` « ${label} »` : ''} terminé ?`, {
        duration: 12000,
        action: { label: 'Oui, terminé', onClick: () => finishChantierAndAskReview(quoteId) },
    });
};

const pad = (n) => String(n).padStart(2, '0');
const formatChrono = (s) => `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;

/**
 * Widget de pointage ▶/⏹ : démarre un chrono associé à un chantier (devis
 * accepté) et enregistre les heures dans `task_tracking` à l'arrêt. Le chrono
 * survit aux rechargements (localStorage) et fonctionne hors ligne — seule la
 * sauvegarde finale nécessite le réseau.
 *
 * @param {boolean} compact - affichage réduit (mode Terrain)
 * @param {Function} onSaved - callback après enregistrement d'un pointage
 * @param {*} hoursKey - change pour relire les heures prévues et pointées
 */
const TimeClockWidget = ({ compact = false, onSaved, hoursKey }) => {
    const [clock, setClock] = useState(() => getRunningClock());
    const [now, setNow] = useState(Date.now());
    const [saving, setSaving] = useState(false);
    const { invalidateTimeTracking } = useInvalidateCache();

    // Chantiers pointables : devis acceptés (non archivés, non factures).
    const [worksites, setWorksites] = useState([]);
    const [selectedId, setSelectedId] = useState('');
    // Rendez-vous du moment : il donne le chantier pré-sélectionné.
    const [currentEvent, setCurrentEvent] = useState(null);
    const [rdvQuoteId, setRdvQuoteId] = useState(null);
    // Dès que l'artisan choisit lui-même un chantier, on ne le contredit plus.
    const userPicked = useRef(false);

    useEffect(() => {
        if (clock) return; // inutile de charger la liste pendant un pointage
        let active = true;

        (async () => {
            const { data } = await supabase.from('quotes')
                .select('id, title, client_name, client_id, work_stage')
                .eq('status', 'accepted')
                .neq('type', 'invoice')
                .order('created_at', { ascending: false })
                .limit(30);
            if (!active) return;

            let list = (data || []).filter(q => q.work_stage !== 'completed');
            setWorksites(list);
            if (list.length > 0) setSelectedId(prev => prev || String(list[0].id));

            // ── Chantier du rendez-vous en cours ────────────────────────────
            // Le jour est cadré côté serveur (même découpage UTC que la liste
            // « Planifié aujourd'hui » du mode terrain) pour ne ramener que
            // l'agenda du jour.
            const day = new Date().toISOString().split('T')[0];
            const { data: events } = await supabase.from('events')
                .select('id, title, date, time, start_time, client_id, client_name, quote_id')
                .gte('date', `${day}T00:00:00Z`)
                .lte('date', `${day}T23:59:59Z`);
            if (!active) return;

            const event = pickCurrentEvent(events || []);
            if (!event) return;

            let target = worksiteForEvent(list, event);

            // Le devis lié au RDV peut être hors des 30 derniers acceptés : on
            // le charge quand même pour pouvoir le proposer.
            if (!target && event.quote_id != null) {
                const { data: linked } = await supabase.from('quotes')
                    .select('id, title, client_name, client_id, work_stage')
                    .eq('id', event.quote_id)
                    .maybeSingle();
                if (!active) return;
                if (linked) {
                    target = linked;
                    list = [linked, ...list.filter(q => String(q.id) !== String(linked.id))];
                    setWorksites(list);
                }
            }

            if (!target) return;
            setCurrentEvent(event);
            setRdvQuoteId(String(target.id));
            if (!userPicked.current) setSelectedId(String(target.id));
        })();

        return () => { active = false; };
    }, [clock]);

    // Tic du chrono (1 s) uniquement quand un pointage tourne.
    useEffect(() => {
        if (!clock) return;
        const interval = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(interval);
    }, [clock]);

    // Repère de rentabilité : heures prévues du chantier face au temps passé.
    const hours = useChantierHours(clock ? clock.quoteId : Number(selectedId) || null, hoursKey, !!clock);

    const elapsed = clock ? elapsedSeconds(clock.startedAt, now) : 0;

    const worksiteLabel = (q) =>
        [q.title, q.client_name].filter(Boolean).join(' — ') || `Devis #${q.id}`;

    const selectedWorksite = useMemo(
        () => worksites.find(q => String(q.id) === selectedId),
        [worksites, selectedId]
    );

    const handleStart = () => {
        const next = startClock({
            quoteId: selectedWorksite ? selectedWorksite.id : null,
            quoteLabel: selectedWorksite ? worksiteLabel(selectedWorksite) : 'Sans chantier',
        });
        setNow(Date.now());
        setClock(next);
        toast.success('Pointage démarré');
    };

    const handleStop = async () => {
        if (!clock || saving) return;
        const seconds = elapsedSeconds(clock.startedAt);
        const hours = secondsToHours(seconds);
        setSaving(true);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('Session expirée');
            const startedDate = new Date(clock.startedAt);
            const range = `${pad(startedDate.getHours())}:${pad(startedDate.getMinutes())} → ${pad(new Date().getHours())}:${pad(new Date().getMinutes())}`;
            const { error } = await supabase.from('task_tracking').insert({
                user_id: user.id,
                quote_id: clock.quoteId,
                hours_spent: hours,
                date: new Date().toISOString().split('T')[0],
                notes: `Pointage ${range}`,
                work_block: normalizeWorkBlock(clock.workBlock),
            });
            if (error) throw error;
            invalidateTimeTracking();
            stopClock();
            setClock(null);
            toast.success(`${formatHours(hours)} enregistrées${clock.quoteLabel && clock.quoteId ? ` sur ${clock.quoteLabel}` : ''}`);
            onSaved?.();
            if (clock.quoteId) afterLeavingChantier(clock.quoteId, clock.quoteLabel);
        } catch (err) {
            console.error('Erreur enregistrement pointage:', err);
            // On ne perd pas le pointage : le chrono continue, l'artisan pourra
            // réessayer quand le réseau reviendra.
            toast.error("Impossible d'enregistrer — le chrono continue, réessayez.");
        } finally {
            setSaving(false);
        }
    };

    // ── Pointage en cours ────────────────────────────────────────────────────
    if (clock) {
        return (
            <div className={`bg-emerald-600 text-white rounded-2xl ${compact ? 'p-4' : 'p-6'} flex items-center gap-4 shadow-lg`}>
                <div className="flex-1 min-w-0">
                    <p className="text-emerald-100 text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                        Pointage en cours
                    </p>
                    <p className={`font-mono font-bold tabular-nums ${compact ? 'text-2xl' : 'text-4xl'}`}>
                        {formatChrono(elapsed)}
                    </p>
                    {clock.quoteLabel && (
                        <p className="text-emerald-100 text-sm truncate">{clock.quoteLabel}</p>
                    )}
                    {hours?.estimated > 0 && (() => {
                        const spent = hours.spent + elapsed / 3600;
                        const over = spent > hours.estimated;
                        return (
                            <p className={`text-sm font-semibold tabular-nums ${over ? 'text-amber-200' : 'text-white'}`}>
                                {formatHours(spent)} sur {formatHours(hours.estimated)} prévues
                                {over && ` (+${formatHours(spent - hours.estimated)})`}
                            </p>
                        );
                    })()}
                    {/* Bloc de travaux : tout le pointage lui est imputé à l'arrêt. */}
                    <div className="relative mt-2 max-w-xs">
                        <select
                            value={clock.workBlock || ''}
                            onChange={(e) => setClock(setClockWorkBlock(e.target.value)
                                || { ...clock, workBlock: normalizeWorkBlock(e.target.value) })}
                            className="w-full appearance-none bg-emerald-700/60 border border-emerald-400/50 rounded-lg pl-3 pr-8 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-white"
                            aria-label="Bloc de travaux du pointage"
                        >
                            <option value="" className="text-gray-900">Bloc de travaux : non précisé</option>
                            {WORK_BLOCKS.map(b => (
                                <option key={b.id} value={b.id} className="text-gray-900">{b.label}</option>
                            ))}
                        </select>
                        <ChevronDown className="w-4 h-4 text-emerald-100 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                </div>
                <button
                    onClick={handleStop}
                    disabled={saving}
                    className="flex items-center gap-2 bg-white text-emerald-700 font-bold px-5 py-3 rounded-xl hover:bg-emerald-50 transition-colors disabled:opacity-60 flex-shrink-0"
                >
                    {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Square className="w-5 h-5 fill-current" />}
                    {compact ? '' : 'Je repars'}
                </button>
            </div>
        );
    }

    // ── Prêt à pointer ───────────────────────────────────────────────────────
    return (
        <div className={`bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl ${compact ? 'p-4' : 'p-6'}`}>
            <div className="flex items-center gap-2 mb-3">
                <Timer className="w-5 h-5 text-emerald-600" />
                <h3 className="font-bold text-gray-900 dark:text-white">Pointer mes heures</h3>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1 min-w-0">
                    <select
                        value={selectedId}
                        onChange={(e) => { userPicked.current = true; setSelectedId(e.target.value); }}
                        className="w-full appearance-none bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl px-4 py-3 pr-10 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        aria-label="Chantier à pointer"
                    >
                        {worksites.length === 0 && <option value="">Sans chantier (heures libres)</option>}
                        {worksites.map(q => (
                            <option key={q.id} value={q.id}>{worksiteLabel(q)}</option>
                        ))}
                        {worksites.length > 0 && <option value="">Sans chantier (heures libres)</option>}
                    </select>
                    <ChevronDown className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
                <button
                    onClick={handleStart}
                    className="flex items-center justify-center gap-2 bg-emerald-600 text-white font-bold px-6 py-3 rounded-xl hover:bg-emerald-700 transition-colors flex-shrink-0"
                >
                    <Play className="w-5 h-5 fill-current" />
                    J'arrive au chantier
                </button>
            </div>
            {/* Pourquoi ce chantier est déjà choisi : le RDV du moment. */}
            {currentEvent && rdvQuoteId === selectedId && (
                <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400 mt-2">
                    <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Chantier du {eventLabel(currentEvent)}</span>
                </p>
            )}
            {hours?.estimated > 0 && (
                <p className="text-xs text-gray-600 dark:text-gray-300 mt-2 tabular-nums">
                    {formatHours(hours.spent)} pointées sur {formatHours(hours.estimated)} prévues
                </p>
            )}
            {!compact && worksites.length === 0 && (
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-3">
                    Aucun devis accepté en cours — les heures seront pointées sans chantier.
                    Vous pourrez les retrouver dans votre <Link to="/app/heures?tab=feuille" className="underline">feuille d'heures</Link>.
                </p>
            )}
        </div>
    );
};

export default TimeClockWidget;
