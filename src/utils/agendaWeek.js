// Vue semaine de l'agenda : découpage lundi → dimanche et regroupement des
// rendez-vous par jour, triés par heure. Logique pure, testée à part.

import { startOfWeek, endOfWeek, eachDayOfInterval, isSameDay, isSameMonth, format } from 'date-fns';
import { fr } from 'date-fns/locale';

const WEEK = { weekStartsOn: 1 };

/** Les 7 jours (lundi → dimanche) de la semaine contenant `date`. */
export const weekDays = (date) =>
    eachDayOfInterval({ start: startOfWeek(date, WEEK), end: endOfWeek(date, WEEK) });

/** Clé de localStorage mémorisant la vue choisie (mois ou semaine). */
export const AGENDA_VIEW_KEY = 'agenda_view';

/**
 * « Semaine du 24 au 30 novembre 2026 », ou « du 30 novembre au 6 décembre
 * 2026 » quand la semaine est à cheval sur deux mois.
 */
export const weekLabel = (date) => {
    const days = weekDays(date);
    const first = days[0];
    const last = days[6];
    if (isSameMonth(first, last)) {
        return `Semaine du ${format(first, 'd', { locale: fr })} au ${format(last, 'd MMMM yyyy', { locale: fr })}`;
    }
    return `Semaine du ${format(first, 'd MMMM', { locale: fr })} au ${format(last, 'd MMMM yyyy', { locale: fr })}`;
};

const timeKey = (t) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : 24 * 60;
};

/** Rendez-vous d'un jour, du plus tôt au plus tard (sans heure : en dernier). */
export const eventsOn = (events, day) =>
    events
        .filter(e => isSameDay(e.date, day))
        .sort((a, b) => timeKey(a.time) - timeKey(b.time));

/** Nombre de rendez-vous sur la semaine contenant `date`. */
export const weekEventCount = (events, date) =>
    weekDays(date).reduce((n, day) => n + eventsOn(events, day).length, 0);
