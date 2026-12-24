import { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
    format,
    startOfMonth,
    endOfMonth,
    startOfWeek,
    endOfWeek,
    eachDayOfInterval,
    isSameMonth,
    isSameDay,
    addMonths,
    subMonths,
    addWeeks,
    subWeeks,
    isToday,
    parseISO
} from 'date-fns';
import { fr } from 'date-fns/locale';
import { ChevronLeft, ChevronRight, Plus, Clock, MapPin, User, Trash2, Edit2, Calendar, Route as RouteIcon, Package, Camera, Navigation, CalendarRange, WifiOff } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../context/ConfirmContext';
import { useRealtimeSubscription } from '../hooks/useRealtimeSubscription';
import RealtimeStatusBadge from '../components/RealtimeStatusBadge';
import ChantierMaterialModal from '../components/ChantierMaterialModal';
import QuickPhotoCapture from '../components/QuickPhotoCapture';
import ClientSelector from '../components/ClientSelector';
import { Button, OverflowMenu, SegmentedControl } from '../components/ui';
import { AGENDA_VIEW_KEY, weekDays, weekLabel, eventsOn } from '../utils/agendaWeek';
import { toast } from 'sonner';
import { loadAgendaEvents, savedAgendaEvents } from '../utils/agendaEvents';
import { formatDateTime } from '../utils/format';

// Titre proposé quand un client est reconnu et que le titre est encore vide.
const defaultTitleFor = (clientName) => `Intervention chez ${clientName}`;

// Fenêtre de rappel avant un RDV.
const REMINDER_MINUTES = 15;

const Agenda = () => {
    const { user } = useAuth();
    const confirm = useConfirm();
    const navigate = useNavigate();
    const [currentDate, setCurrentDate] = useState(new Date());
    const [selectedDate, setSelectedDate] = useState(new Date());
    // Vue mois (grille) ou semaine (7 colonnes avec les RDV) ; le choix est
    // gardé sur l'appareil.
    const [view, setViewState] = useState(() => {
        try { return localStorage.getItem(AGENDA_VIEW_KEY) === 'week' ? 'week' : 'month'; } catch { return 'month'; }
    });
    const setView = (next) => {
        setViewState(next);
        try { localStorage.setItem(AGENDA_VIEW_KEY, next); } catch { /* stockage indisponible */ }
    };
    const [events, setEvents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [offlineSavedAt, setOfflineSavedAt] = useState(null);
    const [showModal, setShowModal] = useState(false);
    const [editingEvent, setEditingEvent] = useState(null);
    const [newEvent, setNewEvent] = useState({ title: '', time: '', client_name: '', client_id: null, address: '', details: '', date: '', quote_id: null });
    // Clients proposés dans le sélecteur du formulaire de RDV.
    const [clients, setClients] = useState([]);
    // Devis du client sélectionné, proposés pour association au RDV/chantier.
    const [clientQuotes, setClientQuotes] = useState([]);
    // RDV dont on consulte la liste de matériel à charger.
    const [materialEvent, setMaterialEvent] = useState(null);
    // RDV pour lequel on prend des photos rapidement (client déjà connu).
    const [photoEvent, setPhotoEvent] = useState(null);

    const monthStart = startOfMonth(currentDate);
    const monthEnd = endOfMonth(monthStart);
    const startDate = startOfWeek(monthStart, { weekStartsOn: 1 });
    const endDate = endOfWeek(monthEnd, { weekStartsOn: 1 });

    const calendarDays = eachDayOfInterval({ start: startDate, end: endDate });
    const currentWeekDays = weekDays(currentDate);

    const location = useLocation();

    useEffect(() => {
        if (user) {
            fetchEvents();
        }
    }, [user, currentDate]);

    const { status: realtimeStatus } = useRealtimeSubscription(
        user ? 'events_list_subscription' : null,
        { table: 'events' },
        () => fetchEvents()
    );

    // Handle Voice Data, Direct Prefill, or Simple Date Focus
    useEffect(() => {
        if (location.state?.voiceData) {
            const { title, time, clientName, location: loc, dateISO } = location.state.voiceData;

            if (dateISO) {
                const newDate = new Date(dateISO);
                setSelectedDate(newDate);
                setCurrentDate(newDate); // Switch view to that month
            }

            setNewEvent(prev => {
                const update = { ...prev };
                if (title) update.title = title;
                if (time) update.time = time;
                if (loc) update.address = loc; // Map location to address
                if (dateISO) update.date = dateISO.split('T')[0]; // Set date for input
                return update;
            });

            // If clientName is present, try to find the client
            if (clientName) {
                supabase.from('clients').select('id, name, address, postal_code, city').ilike('name', `%${clientName}%`).limit(1)
                    .then(({ data }) => {
                        if (data && data.length > 0) {
                            const c = data[0];
                            const fullAddress = [c.address, c.postal_code, c.city].filter(Boolean).join(', ');
                            setNewEvent(prev => ({ ...prev, client_name: c.name, client_id: c.id, ...(fullAddress && !prev.address ? { address: fullAddress } : {}), ...(!(prev.title || '').trim() ? { title: defaultTitleFor(c.name) } : {}) }));
                            toast.success(`Client ${c.name} associé`);
                        } else {
                            // If not found, just use the spoken name
                            setNewEvent(prev => ({ ...prev, client_name: clientName }));
                            toast.warning(`Client "${clientName}" non trouvé dans la base, mais ajouté au RDV`);
                        }
                    });
            }

            setShowModal(true);
            // Clear state to prevent reopening on refresh
            window.history.replaceState({}, document.title);
        } else if (location.state?.prefill) {
            // Handle direct prefill (e.g. from ClientForm)
            // quote_id : transmis par « Planifier » du planning chantiers, pour
            // que le RDV soit rattaché au bon chantier (« Devis associé »).
            const { client_id, client_name, address, title, quote_id } = location.state.prefill;
            setNewEvent(prev => ({
                ...prev,
                client_id: client_id,
                client_name: client_name,
                quote_id: quote_id != null ? Number(quote_id) : null,
                address: address || '',
                title: title || prev.title || (client_name ? defaultTitleFor(client_name) : ''),
                date: format(new Date(), 'yyyy-MM-dd'), // Default to today
                time: '09:00' // Default time
            }));
            setShowModal(true);
            window.history.replaceState({}, document.title);
        } else if (location.state?.focusDate) {
            // Just jump to date (e.g. from Dashboard)
            const newDate = new Date(location.state.focusDate);
            setSelectedDate(newDate);
            setCurrentDate(newDate);
            window.history.replaceState({}, document.title);
        }
    }, [location.state]);

    // Note : la permission notification est demandée depuis Profile > Notifications Push,
    // pas silencieusement ici (Chrome bloque les sites qui demandent sans interaction).

    // Rappels de RDV. On notifie dès qu'un RDV entre dans la fenêtre des 15 minutes
    // (et pas seulement à la minute exacte), et on revérifie au retour au premier plan :
    // un téléphone verrouillé au mauvais moment ne fait plus rater le rappel.
    // Les RDV déjà notifiés sont mémorisés (clé incluant date/heure, pour re-notifier
    // un RDV déplacé).
    const notifiedReminders = useRef(new Set());
    useEffect(() => {
        const checkReminders = () => {
            const now = Date.now();
            events.forEach(event => {
                if (!event.date || !event.time) return;
                const key = `${event.id}-${event.date}-${event.time}`;
                if (notifiedReminders.current.has(key)) return;

                const eventDate = new Date(event.date);
                const [hours, minutes] = event.time.split(':');
                eventDate.setHours(parseInt(hours), parseInt(minutes), 0, 0);

                const timeDiff = eventDate.getTime() - now;
                if (timeDiff <= 0 || timeDiff > REMINDER_MINUTES * 60 * 1000) return;

                notifiedReminders.current.add(key);
                const minutesLeft = Math.max(1, Math.ceil(timeDiff / 1000 / 60));
                const label = `dans ${minutesLeft} minute${minutesLeft > 1 ? 's' : ''}`;
                if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                    new Notification('Rappel de rendez-vous', {
                        body: `${event.title} commence ${label}.`,
                        icon: '/vite.svg'
                    });
                } else {
                    toast.info(`Rappel : ${event.title} ${label}`);
                }
            });
        };

        const onVisibilityChange = () => {
            if (document.visibilityState === 'visible') checkReminders();
        };

        checkReminders();
        const interval = setInterval(checkReminders, 60000);
        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => {
            clearInterval(interval);
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, [events]);

    // Charge la liste des clients à l'ouverture du formulaire, pour une sélection
    // explicite (plus de devinette sur un nom tapé à la main).
    useEffect(() => {
        if (!showModal) return;
        let active = true;
        supabase
            .from('clients')
            .select('id, name, email, phone, address, postal_code, city')
            .order('name')
            .then(({ data }) => {
                if (active && data) setClients(data);
            });
        return () => { active = false; };
    }, [showModal]);

    // Sélection d'un client : on reprend son nom, son adresse (si le lieu est vide)
    // et on propose un titre (si vide). Le devis associé ne vaut que pour
    // l'ancien client, on le retire en cas de changement.
    const selectClient = (clientId) => {
        const c = clients.find(cl => cl.id === clientId);
        if (!c) return;
        const fullAddress = [c.address, c.postal_code, c.city].filter(Boolean).join(', ');
        setNewEvent(prev => ({
            ...prev,
            client_id: c.id,
            client_name: c.name,
            ...(prev.client_id !== c.id ? { quote_id: null } : {}),
            ...(fullAddress && !prev.address ? { address: fullAddress } : {}),
            ...(!(prev.title || '').trim() ? { title: defaultTitleFor(c.name) } : {}),
        }));
    };

    // Charge les devis du client sélectionné pour les proposer à l'association.
    // Un chantier programmé découle souvent d'un devis : le rattacher permet de
    // retrouver la liste du matériel la veille et le matin de l'intervention.
    useEffect(() => {
        if (!showModal || !newEvent.client_id) {
            setClientQuotes([]);
            return;
        }
        let active = true;
        supabase
            .from('quotes')
            .select('id, title, date, status, type')
            .eq('client_id', newEvent.client_id)
            .neq('type', 'invoice')
            .order('date', { ascending: false })
            .then(({ data }) => { if (active) setClientQuotes(data || []); });
        return () => { active = false; };
    }, [showModal, newEvent.client_id]);

    const addToGoogleCalendar = (event) => {
        const eventDate = new Date(event.date);
        const [hours, minutes] = event.time.split(':');
        eventDate.setHours(parseInt(hours), parseInt(minutes), 0, 0);

        const startTime = eventDate.toISOString().replace(/-|:|\.\d\d\d/g, "");
        const endTime = new Date(eventDate.getTime() + 60 * 60 * 1000).toISOString().replace(/-|:|\.\d\d\d/g, ""); // Assume 1 hour duration

        const url = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(event.title)}&dates=${startTime}/${endTime}&details=${encodeURIComponent('Rendez-vous client')}&location=${encodeURIComponent(event.address || '')}`;
        window.open(url, '_blank');
    };

    const fetchEvents = async () => {
        // Convert strings to Date objects for local usage
        const show = (list) => setEvents(list.map(event => ({ ...event, date: new Date(event.date) })));
        try {
            // Premier affichage : la copie du téléphone tout de suite, sans
            // attendre le réseau. Elle reste consultable en zone blanche.
            const saved = loading ? savedAgendaEvents(user.id) : null;
            if (saved) {
                show(saved);
                setLoading(false);
            }
            const { data, fromCache, savedAt } = await loadAgendaEvents(user.id);
            setOfflineSavedAt(fromCache ? savedAt : null);

            show(data);
        } catch (error) {
            toast.error('Erreur lors du chargement de l\'agenda');
            console.error('Error fetching events:', error);
        } finally {
            setLoading(false);
        }
    };

    const goPrev = () => setCurrentDate(view === 'week' ? subWeeks(currentDate, 1) : subMonths(currentDate, 1));
    const goNext = () => setCurrentDate(view === 'week' ? addWeeks(currentDate, 1) : addMonths(currentDate, 1));
    const goToday = () => {
        const now = new Date();
        setCurrentDate(now);
        setSelectedDate(now);
    };
    const openNewEventOn = (day) => {
        setSelectedDate(day);
        setEditingEvent(null);
        setNewEvent({ title: '', time: '09:00', client_name: '', client_id: null, address: '', details: '', date: format(day, 'yyyy-MM-dd'), quote_id: null });
        setShowModal(true);
    };

    const handleDateClick = (day) => {
        setSelectedDate(day);
    };

    const handleAddEvent = async (e) => {
        e.preventDefault();
        if (!newEvent.title || !newEvent.date) {
            toast.error('Veuillez remplir le titre, la date et l\'heure');
            return;
        }

        try {
            const eventData = {
                ...newEvent,
                time: newEvent.time || '09:00',
                // Use the date from the input, ensuring it's treated as the correct day
                date: new Date(newEvent.date).toISOString(),
                quote_id: newEvent.quote_id || null,
                user_id: user.id
            };
            // Remove the date string property before sending if needed, but spread handles it. 
            // Actually we need to make sure we don't send 'date' string if schema expects timestamp, 
            // but supabase handles ISO string fine for timestamp columns usually.
            // However, we are sending 'date' property which IS the column name.
            // The issue is newEvent.date is "YYYY-MM-DD", but we want ISO timestamp.
            // We just overwrote it above with `date: new Date(newEvent.date).toISOString()`.

            if (editingEvent) {
                const { error } = await supabase
                    .from('events')
                    .update(eventData)
                    .eq('id', editingEvent.id);

                if (error) throw error;

                setEvents(events.map(ev =>
                    ev.id === editingEvent.id
                        ? { ...ev, ...newEvent, time: eventData.time, date: new Date(newEvent.date) }
                        : ev
                ));
                toast.success('Rendez-vous modifié avec succès');
            } else {
                const { data, error } = await supabase
                    .from('events')
                    .insert([eventData])
                    .select();

                if (error) throw error;

                if (data) {
                    const createdEvent = { ...data[0], date: new Date(data[0].date) };
                    setEvents([...events, createdEvent]);
                }
                toast.success('Rendez-vous ajouté avec succès');
            }

            setShowModal(false);
            setEditingEvent(null);

            setNewEvent({ title: '', time: '', client_name: '', client_id: null, address: '', details: '', date: '', quote_id: null });
        } catch (error) {
            toast.error('Erreur lors de la sauvegarde du rendez-vous');
            console.error('Error saving event:', error);
        }
    };

    const handleEditClick = (event) => {
        setEditingEvent(event);
        setNewEvent({
            title: event.title,
            time: event.time,
            client_name: event.client_name || '',
            client_id: event.client_id || null,
            address: event.address || '',
            details: event.details || '',
            quote_id: event.quote_id || null,
            date: format(event.date, 'yyyy-MM-dd')
        });
        setShowModal(true);
    };

    const handleDeleteClick = async (eventId) => {
        const ok = await confirm({ title: 'Supprimer ce rendez-vous', message: 'Cette action est irréversible.', confirmLabel: 'Supprimer', danger: true });
        if (!ok) return;
        try {
            const { error } = await supabase
                .from('events')
                .delete()
                .eq('id', eventId);

            if (error) throw error;

            setEvents(events.filter(ev => ev.id !== eventId));
            toast.success('Rendez-vous supprimé');
        } catch (error) {
            toast.error('Erreur lors de la suppression');
            console.error('Error deleting event:', error);
        }
    };

    const openNewEventModal = () => {
        setEditingEvent(null);
        setNewEvent({
            title: '',
            time: '',
            client_name: '',
            client_id: null,
            address: '',
            details: '',
            quote_id: null,
            date: format(selectedDate, 'yyyy-MM-dd')
        });
        setShowModal(true);
    };

    // Bouton flottant mobile : /app/agenda?new=1 ouvre directement le formulaire de RDV
    useEffect(() => {
        if (new URLSearchParams(location.search).get('new') === '1') {
            openNewEventModal();
            navigate('/app/agenda', { replace: true });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [location.search]);

    const selectedDateEvents = events.filter(event => isSameDay(event.date, selectedDate));

    if (loading) {
        return <div className="flex justify-center items-center h-64">Chargement...</div>;
    }

    return (
        <div className="flex flex-col h-full space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="ios-title flex items-center gap-2">
                    Agenda
                    <RealtimeStatusBadge status={realtimeStatus} className="ml-1" />
                </h1>
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => navigate('/app/chantiers', { state: { view: 'planning' } })}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-900/40 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/30 transition-colors"
                        title="Voir le planning des chantiers"
                    >
                        <CalendarRange className="w-4 h-4" />
                        <span className="hidden sm:inline">Planning chantiers</span>
                    </button>
                    {/* Téléphone : la bulle « Nouveau RDV » du bas d'écran fait déjà ce travail. */}
                    <Button className="hidden! nav:inline-flex!" onClick={openNewEventModal}>
                        <Plus className="w-5 h-5" />
                        Nouveau RDV
                    </Button>
                </div>
            </div>

            {offlineSavedAt && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-800/40 dark:bg-amber-900/10 dark:text-amber-200">
                    <WifiOff className="w-4 h-4 flex-shrink-0" />
                    <span>
                        Hors connexion — agenda tel qu'enregistré sur ce téléphone le {formatDateTime(offlineSavedAt, { dateStyle: 'short', timeStyle: 'short' })}. Consultation seule.
                    </span>
                </div>
            )}

            <div className={`flex flex-col gap-6 h-full ${view === 'week' ? '' : 'lg:flex-row'}`}>
                {/* Calendrier */}
                <div className="flex-1 bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 p-4 sm:p-6">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-3 mb-6">
                        <h3 className={`flex-1 min-w-0 text-lg font-semibold text-gray-900 dark:text-white ${view === 'week' ? '' : 'capitalize'}`}>
                            {view === 'week' ? weekLabel(currentDate) : format(currentDate, 'MMMM yyyy', { locale: fr })}
                        </h3>
                        {/* Téléphone : les flèches restent sur la ligne du titre, la
                            bascule Mois/Semaine passe dessous — sur une seule ligne,
                            la flèche « suivant » sortait de l'écran. */}
                        <div className="order-3 sm:order-2 w-full sm:w-auto flex items-center gap-2">
                            <SegmentedControl
                                options={[{ id: 'month', label: 'Mois' }, { id: 'week', label: 'Semaine' }]}
                                value={view}
                                onChange={setView}
                            />
                            <button
                                type="button"
                                onClick={goToday}
                                className="px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800"
                            >
                                Aujourd'hui
                            </button>
                        </div>
                        <div className="order-2 sm:order-3 flex items-center gap-1 shrink-0">
                            <button onClick={goPrev} className="p-2.5 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full" aria-label={view === 'week' ? 'Semaine précédente' : 'Mois précédent'}>
                                <ChevronLeft className="w-5 h-5 text-gray-600 dark:text-gray-400" />
                            </button>
                            <button onClick={goNext} className="p-2.5 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full" aria-label={view === 'week' ? 'Semaine suivante' : 'Mois suivant'}>
                                <ChevronRight className="w-5 h-5 text-gray-600 dark:text-gray-400" />
                            </button>
                        </div>
                    </div>

                    {view === 'week' ? (
                    <div className="grid grid-cols-1 md:grid-cols-7 gap-2">
                        {currentWeekDays.map((day) => {
                            const dayEvents = eventsOn(events, day);
                            const isSelected = isSameDay(day, selectedDate);
                            const isTodayDate = isToday(day);
                            return (
                                <div
                                    key={day.toString()}
                                    className={`rounded-xl border flex flex-col min-h-[7rem] md:min-h-[14rem] ${isSelected ? 'border-blue-400 ring-1 ring-blue-300' : 'border-gray-100 dark:border-gray-800'} ${isTodayDate ? 'bg-blue-50/60 dark:bg-blue-900/10' : 'bg-white dark:bg-gray-900'}`}
                                >
                                    <button
                                        type="button"
                                        onClick={() => handleDateClick(day)}
                                        className="flex md:flex-col items-center md:items-start justify-between md:justify-start gap-1 px-3 py-2 border-b border-gray-100 dark:border-gray-800 text-left"
                                    >
                                        <span className={`text-xs font-medium uppercase ${isTodayDate ? 'text-blue-600' : 'text-gray-500 dark:text-gray-400'}`}>
                                            {format(day, 'EEE', { locale: fr })}
                                        </span>
                                        <span className={`text-lg font-semibold ${isTodayDate ? 'text-blue-600' : 'text-gray-900 dark:text-white'}`}>
                                            {format(day, 'd')}
                                        </span>
                                    </button>
                                    <div className="flex-1 p-1.5 space-y-1.5">
                                        {dayEvents.map(event => (
                                            <button
                                                key={event.id}
                                                type="button"
                                                onClick={() => { setSelectedDate(day); handleEditClick(event); }}
                                                className="w-full text-left rounded-lg bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/40 border border-blue-100 dark:border-blue-900/40 px-2 py-1.5"
                                                title={event.title}
                                            >
                                                <span className="block text-xs font-semibold text-blue-700 dark:text-blue-300">{event.time}</span>
                                                <span className="block text-sm text-gray-900 dark:text-white truncate">{event.title}</span>
                                                {event.client_name && (
                                                    <span className="block text-xs text-gray-500 dark:text-gray-400 truncate">{event.client_name}</span>
                                                )}
                                            </button>
                                        ))}
                                        <button
                                            type="button"
                                            onClick={() => openNewEventOn(day)}
                                            className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-dashed border-gray-200 dark:border-gray-700 px-2 py-1 text-xs text-gray-500 dark:text-gray-400 hover:text-blue-600 hover:border-blue-300"
                                            aria-label={`Ajouter un rendez-vous le ${format(day, 'EEEE d MMMM', { locale: fr })}`}
                                        >
                                            <Plus className="w-3.5 h-3.5" />
                                            {dayEvents.length === 0 ? 'Ajouter' : ''}
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    ) : (
                    <>
                    <div className="grid grid-cols-7 gap-1 mb-2">
                        {['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map(day => (
                            <div key={day} className="text-center text-sm font-medium text-gray-500 dark:text-gray-400 py-2">
                                {day}
                            </div>
                        ))}
                    </div>

                    <div className="grid grid-cols-7 gap-1">
                        {calendarDays.map((day) => {
                            const isSelected = isSameDay(day, selectedDate);
                            const isCurrentMonth = isSameMonth(day, monthStart);
                            const hasEvents = events.some(event => isSameDay(event.date, day));
                            const isTodayDate = isToday(day);

                            return (
                                <button
                                    key={day.toString()}
                                    onClick={() => handleDateClick(day)}
                                    className={`
                                        h-14 flex flex-col items-center justify-center rounded-lg relative transition-colors
                                        ${!isCurrentMonth ? 'text-gray-300' : 'text-gray-900 dark:text-white'}
                                        ${isSelected ? 'bg-ios text-white' : 'hover:bg-gray-50 dark:hover:bg-gray-800'}
                                        ${isTodayDate && !isSelected ? 'bg-blue-50 dark:bg-blue-900/20 text-blue-600 font-bold' : ''}
                                    `}
                                >
                                    <span className="text-sm">{format(day, 'd')}</span>
                                    {hasEvents && (
                                        <div className={`w-1.5 h-1.5 rounded-full mt-1 ${isSelected ? 'bg-white' : 'bg-blue-500'}`} />
                                    )}
                                </button>
                            );
                        })}
                    </div>
                    </>
                    )}
                </div>

                {/* Liste des RDV du jour */}
                <div className={`w-full ${view === 'week' ? '' : 'lg:w-96'} bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 p-6 flex flex-col`}>
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="text-lg font-semibold text-gray-900 dark:text-white capitalize">
                            {format(selectedDate, 'EEEE d MMMM', { locale: fr })}
                        </h3>
                        {selectedDateEvents.some(e => e.address) && (
                            <button
                                onClick={async () => {
                                    let startAddress = '';
                                    try {
                                        const { data } = await supabase
                                            .from('profiles')
                                            .select('address, postal_code, city')
                                            .eq('id', user.id)
                                            .single();
                                        if (data) {
                                            startAddress = [data.address, data.postal_code, data.city].filter(Boolean).join(', ');
                                        }
                                    } catch {
                                        // pas d'adresse de départ par défaut, l'utilisateur saisira
                                    }
                                    const stops = [
                                        startAddress,
                                        ...selectedDateEvents.filter(e => e.address).map(e => e.address),
                                    ];
                                    navigate('/app/route-planner', { state: { stops } });
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 rounded-lg hover:bg-blue-100"
                                title="Planifier l'itinéraire de la journée"
                            >
                                <RouteIcon className="w-3.5 h-3.5" />
                                Planifier la tournée
                            </button>
                        )}
                    </div>

                    <div className="flex-1 overflow-y-auto space-y-4">
                        {selectedDateEvents.length > 0 ? (
                            selectedDateEvents.map(event => (
                                <div key={event.id} className="p-4 rounded-lg border border-gray-100 dark:border-gray-800 hover:border-blue-200 hover:bg-blue-50 transition-colors group relative">
                                    <div className="flex justify-between items-start mb-2">
                                        <h4 className="font-medium text-gray-900 dark:text-white">{event.title}</h4>
                                        <span className="text-sm font-medium text-blue-600 bg-blue-50 dark:bg-blue-900/20 px-2 py-1 rounded group-hover:bg-white">
                                            {event.time}
                                        </span>
                                    </div>
                                    <div className="space-y-2 mt-2">
                                        {event.client_name && (
                                            <div className="flex items-start text-sm text-gray-600 dark:text-gray-400">
                                                <User className="w-4 h-4 mr-2 mt-0.5 shrink-0" />
                                                <span className="font-medium">{event.client_name}</span>
                                            </div>
                                        )}
                                        {event.address && (
                                            <div className="flex items-start text-sm text-gray-500 dark:text-gray-400">
                                                <MapPin className="w-4 h-4 mr-2 mt-0.5 shrink-0" />
                                                <span>{event.address}</span>
                                            </div>
                                        )}
                                        {event.details && (
                                            <div className="bg-gray-50 dark:bg-gray-800 p-2 rounded text-sm text-gray-600 dark:text-gray-400 italic whitespace-pre-wrap border border-gray-100 dark:border-gray-800 mt-2">
                                                {event.details}
                                            </div>
                                        )}
                                    </div>

                                    {/* En vue : y aller et modifier. Le reste (photos, matériel,
                                        Google Agenda, suppression) passe dans le menu « ⋯ ». */}
                                    <div className="flex justify-end items-center gap-1 mt-3 pt-3 border-t border-gray-100 dark:border-gray-800">
                                        {event.address && (
                                            <a
                                                href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(event.address)}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="tap-target inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 rounded-lg"
                                                title="Naviguer vers l'adresse"
                                            >
                                                <Navigation className="w-4 h-4" />
                                                Y aller
                                            </a>
                                        )}
                                        <button
                                            onClick={() => handleEditClick(event)}
                                            className="tap-target inline-flex items-center justify-center p-2 text-gray-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg"
                                            title="Modifier"
                                            aria-label="Modifier le rendez-vous"
                                        >
                                            <Edit2 className="w-4 h-4" />
                                        </button>
                                        <OverflowMenu
                                            variant="ghost"
                                            width="w-60"
                                            iconClassName="w-4 h-4"
                                            label="Plus d'actions sur ce rendez-vous"
                                            items={[
                                                event.client_id && {
                                                    label: 'Ajouter des photos',
                                                    icon: Camera,
                                                    onClick: () => setPhotoEvent(event),
                                                },
                                                (event.quote_id || event.client_id) && {
                                                    label: 'Matériel à charger',
                                                    icon: Package,
                                                    onClick: () => setMaterialEvent(event),
                                                },
                                                {
                                                    label: 'Ajouter à Google Agenda',
                                                    icon: Calendar,
                                                    onClick: () => addToGoogleCalendar(event),
                                                },
                                                { divider: true },
                                                {
                                                    label: 'Supprimer',
                                                    icon: Trash2,
                                                    danger: true,
                                                    onClick: () => handleDeleteClick(event.id),
                                                },
                                            ]}
                                        />
                                    </div>
                                </div>
                            ))
                        ) : events.length === 0 ? (
                            /* Aucun événement en base — premier usage */
                            <div className="text-center py-8 px-2">
                                <div className="bg-violet-50 rounded-full h-14 w-14 flex items-center justify-center mx-auto mb-4">
                                    <Calendar className="w-7 h-7 text-violet-400" />
                                </div>
                                <p className="font-semibold text-gray-800 dark:text-gray-200 mb-1">Planifiez vos interventions</p>
                                <p className="text-sm text-gray-500 dark:text-gray-400 mb-5">
                                    Cliquez sur un jour du calendrier ou ajoutez directement votre premier rendez-vous.
                                </p>
                                <button
                                    onClick={() => {
                                        setNewEvent(prev => ({ ...prev, date: format(selectedDate, 'yyyy-MM-dd') }));
                                        setShowModal(true);
                                    }}
                                    className="inline-flex items-center gap-2 px-4 py-2 bg-violet-600 text-white text-sm font-semibold rounded-lg hover:bg-violet-700 transition-colors"
                                >
                                    <Plus className="w-4 h-4" />
                                    Ajouter un rendez-vous
                                </button>
                            </div>
                        ) : (
                            /* Jour sélectionné sans événement */
                            <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                                <Clock className="w-10 h-10 mx-auto mb-3 text-gray-200" />
                                <p className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-3">Aucun rendez-vous ce jour</p>
                                <button
                                    onClick={() => {
                                        setNewEvent(prev => ({ ...prev, date: format(selectedDate, 'yyyy-MM-dd') }));
                                        setShowModal(true);
                                    }}
                                    className="text-sm text-violet-600 hover:text-violet-700 font-medium hover:underline"
                                >
                                    + Ajouter un rendez-vous
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Modal Ajout/Edit RDV */}
            {showModal && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-end sm:items-center justify-center z-[80] sm:p-4">
                    <div className="bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl shadow-xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden">
                        <h3 className="text-xl font-bold text-gray-900 dark:text-white px-6 pt-6 pb-4 shrink-0">
                            {editingEvent ? 'Modifier le Rendez-vous' : 'Nouveau Rendez-vous'}
                        </h3>
                        <form onSubmit={handleAddEvent} className="flex flex-col min-h-0 flex-1">
                            <div className="flex-1 overflow-y-auto px-6 pb-2 space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Client (Optionnel)</label>
                                <ClientSelector
                                    clients={clients}
                                    selectedClientId={newEvent.client_id}
                                    onChange={selectClient}
                                    freeTextName={newEvent.client_name}
                                    onUseFreeText={name => setNewEvent(prev => ({ ...prev, client_id: null, client_name: name, quote_id: null }))}
                                    onClear={() => setNewEvent(prev => ({ ...prev, client_id: null, client_name: '', quote_id: null }))}
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Titre</label>
                                <input
                                    type="text"
                                    required
                                    className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                    value={newEvent.title}
                                    onChange={e => setNewEvent({ ...newEvent, title: e.target.value })}
                                    placeholder="Ex: Chantier M. Dupont"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Date</label>
                                <input
                                    type="date"
                                    required
                                    className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                    value={newEvent.date}
                                    onChange={e => setNewEvent({ ...newEvent, date: e.target.value })}
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Heure</label>
                                {/* Deux listes au lieu d'un <input type="time"> : le sélecteur natif
                                    d'Android (horloge + bouton « Définir ») déborde de l'écran sur mobile. */}
                                {(() => {
                                    const [hh = '09', mm = '00'] = (newEvent.time || '09:00').split(':');
                                    const minutes = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));
                                    if (!minutes.includes(mm)) minutes.push(mm);
                                    minutes.sort();
                                    const selectClass = "block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100";
                                    return (
                                        <div className="flex items-center gap-2">
                                            <select
                                                aria-label="Heures"
                                                className={selectClass}
                                                value={hh}
                                                onChange={e => setNewEvent({ ...newEvent, time: `${e.target.value}:${mm}` })}
                                            >
                                                {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')).map(h => (
                                                    <option key={h} value={h}>{h} h</option>
                                                ))}
                                            </select>
                                            <span className="text-gray-500 dark:text-gray-400 font-semibold">:</span>
                                            <select
                                                aria-label="Minutes"
                                                className={selectClass}
                                                value={mm}
                                                onChange={e => setNewEvent({ ...newEvent, time: `${hh}:${e.target.value}` })}
                                            >
                                                {minutes.map(m => (
                                                    <option key={m} value={m}>{m}</option>
                                                ))}
                                            </select>
                                        </div>
                                    );
                                })()}
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Lieu (Optionnel)</label>
                                <input
                                    type="text"
                                    className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                    value={newEvent.address}
                                    onChange={e => setNewEvent({ ...newEvent, address: e.target.value })}
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Détails (Optionnel)</label>
                                <textarea
                                    className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                    rows="3"
                                    value={newEvent.details}
                                    onChange={e => setNewEvent({ ...newEvent, details: e.target.value })}
                                    placeholder="Notes sur l'intervention..."
                                />
                            </div>
                            {newEvent.client_id && clientQuotes.length > 0 && (
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                                        Devis associé (Optionnel)
                                    </label>
                                    <select
                                        className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                        value={newEvent.quote_id || ''}
                                        onChange={e => setNewEvent({ ...newEvent, quote_id: e.target.value ? Number(e.target.value) : null })}
                                    >
                                        <option value="">Aucun devis</option>
                                        {clientQuotes.map(q => (
                                            <option key={q.id} value={q.id}>
                                                {(q.title || `Devis #${q.id}`)}{q.date ? ` · ${format(parseISO(q.date), 'dd/MM/yyyy')}` : ''}
                                            </option>
                                        ))}
                                    </select>
                                    <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                                        La liste du matériel sera accessible depuis le tableau de bord, la veille et le matin du chantier.
                                    </p>
                                </div>
                            )}
                            </div>
                            <div className="flex justify-end space-x-3 px-6 py-4 border-t border-gray-200 dark:border-gray-800 shrink-0 pb-[max(1rem,env(safe-area-inset-bottom))]">
                                <button
                                    type="button"
                                    onClick={() => { setShowModal(false); setEditingEvent(null); }}
                                    className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-900 border border-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 dark:border-gray-700"
                                >
                                    Annuler
                                </button>
                                <Button type="submit">
                                    {editingEvent ? 'Enregistrer' : 'Ajouter'}
                                </Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {materialEvent && (
                <ChantierMaterialModal event={materialEvent} onClose={() => setMaterialEvent(null)} />
            )}

            {photoEvent && (
                <QuickPhotoCapture
                    clientId={photoEvent.client_id}
                    clientName={photoEvent.client_name}
                    contextLabel={photoEvent.title}
                    quoteId={photoEvent.quote_id ?? null}
                    onClose={() => setPhotoEvent(null)}
                />
            )}
        </div>
    );
};

export default Agenda;
