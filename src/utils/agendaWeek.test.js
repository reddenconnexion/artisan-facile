import { describe, it, expect } from 'vitest';
import { weekDays, weekLabel, eventsOn, weekEventCount } from './agendaWeek';

describe('agendaWeek', () => {
    const wed = new Date(2026, 10, 25, 12); // mercredi 25 nov. 2026

    it('découpe la semaine du lundi au dimanche', () => {
        const days = weekDays(wed);
        expect(days).toHaveLength(7);
        expect(days[0].getDay()).toBe(1);
        expect(days[0].getDate()).toBe(23);
        expect(days[6].getDay()).toBe(0);
        expect(days[6].getDate()).toBe(29);
    });

    it('libelle une semaine dans un seul mois', () => {
        expect(weekLabel(wed)).toBe('Semaine du 23 au 29 novembre 2026');
    });

    it('libelle une semaine à cheval sur deux mois', () => {
        expect(weekLabel(new Date(2026, 11, 2))).toBe('Semaine du 30 novembre au 6 décembre 2026');
    });

    it('trie les rendez-vous du jour par heure, les sans-heure en dernier', () => {
        const events = [
            { id: 1, date: new Date(2026, 10, 25), time: '14:00' },
            { id: 2, date: new Date(2026, 10, 25), time: '' },
            { id: 3, date: new Date(2026, 10, 25), time: '08:30' },
            { id: 4, date: new Date(2026, 10, 26), time: '07:00' },
        ];
        expect(eventsOn(events, wed).map(e => e.id)).toEqual([3, 1, 2]);
    });

    it('compte les rendez-vous de la semaine', () => {
        const events = [
            { id: 1, date: new Date(2026, 10, 23), time: '09:00' },
            { id: 2, date: new Date(2026, 10, 29), time: '09:00' },
            { id: 3, date: new Date(2026, 10, 30), time: '09:00' }, // lundi suivant
        ];
        expect(weekEventCount(events, wed)).toBe(2);
    });
});
