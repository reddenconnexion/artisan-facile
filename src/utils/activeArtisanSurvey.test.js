import { describe, it, expect } from 'vitest';
import {
    ACTIVE_SURVEY_QUESTIONS,
    ACTIVE_SURVEY_PREFIX,
    ACTIVE_SURVEY_SNOOZE_MS,
    answeredCount,
    buildSurveyMessage,
    isSurveyFriendlyPath,
    parseSurveyState,
    shouldOfferActiveSurvey,
    surveySteps,
} from './activeArtisanSurvey';

describe('QCM artisan actif', () => {
    it('reste à cinq questions au plus, question libre comprise', () => {
        expect(ACTIVE_SURVEY_QUESTIONS.length + 1).toBeLessThanOrEqual(5);
        surveySteps({ ou: 'devis' }).forEach((q) => {
            expect(q.options.length).toBeGreaterThanOrEqual(2);
            expect(q.options.length).toBeLessThanOrEqual(5);
        });
    });

    it('creuse l\'endroit désigné à la question 1', () => {
        const first = ACTIVE_SURVEY_QUESTIONS[0];
        const detail = ACTIVE_SURVEY_QUESTIONS[1];
        // Chaque réponse 1 a sa question 2, sauf « ça roule ».
        first.options.filter((o) => o.value !== 'rien').forEach((o) => {
            expect(detail.variants[o.value]?.options.length).toBe(4);
        });
        expect(surveySteps({}).map((q) => q.id)).toEqual(['ou', 'apres', 'blocage']);
        expect(surveySteps({ ou: 'prix' }).map((q) => q.id)).toEqual(['ou', 'detail', 'apres', 'blocage']);
        expect(surveySteps({ ou: 'prix' })[1].question).toMatch(/prix/);
        expect(surveySteps({ ou: 'rien' }).map((q) => q.id)).toEqual(['ou', 'apres', 'blocage']);
    });

    it('écrit une ligne par question répondue, puis la réponse libre', () => {
        const answers = { ou: 'envoi', detail: 'sms_whatsapp', blocage: 'inconnu' };
        expect(buildSurveyMessage(answers, '  Le bouton Envoyer est caché  ').split('\n')).toEqual([
            ACTIVE_SURVEY_PREFIX,
            '1. Où ça coince : Envoyer le document au client',
            '2. Précisément : Je préfère envoyer par SMS ou WhatsApp',
            '5. À corriger en premier : Le bouton Envoyer est caché',
        ]);
        expect(answeredCount(answers)).toBe(2);
        // Une réponse 2 d'une autre branche ne compte pas.
        expect(buildSurveyMessage({ ou: 'devis', detail: 'sms_whatsapp' })).toBe(
            `${ACTIVE_SURVEY_PREFIX}\n1. Où ça coince : Faire le devis`,
        );
    });

    it('s\'affiche sur le tableau de bord et les listes, pas sur une fiche', () => {
        ['/app', '/app/', '/app/devis', '/app/clients/'].forEach((path) => expect(isSurveyFriendlyPath(path)).toBe(true));
        ['/app/devis/123', '/app/devis/new', '/app/clients/42', '/terrain', '/'].forEach((path) => expect(isSurveyFriendlyPath(path)).toBe(false));
    });

    it('lit un état local absent ou abîmé sans planter', () => {
        expect(parseSurveyState(null)).toEqual({ done: false, shows: 0, lastShownAt: 0 });
        expect(parseSurveyState('{pas du json')).toEqual({ done: false, shows: 0, lastShownAt: 0 });
        expect(parseSurveyState('{"done":true,"shows":2,"lastShownAt":5}')).toEqual({ done: true, shows: 2, lastShownAt: 5 });
    });

    describe('éligibilité', () => {
        const base = { documentsCount: 13, state: parseSurveyState(null), now: 1_000_000_000_000 };

        it('propose le QCM à partir de 10 documents', () => {
            expect(shouldOfferActiveSurvey(base)).toBe(true);
            expect(shouldOfferActiveSurvey({ ...base, documentsCount: 10 })).toBe(true);
            expect(shouldOfferActiveSurvey({ ...base, documentsCount: 9 })).toBe(false);
        });

        it('écarte les administrateurs et les comptes de démonstration', () => {
            expect(shouldOfferActiveSurvey({ ...base, isAdmin: true })).toBe(false);
            expect(shouldOfferActiveSurvey({ ...base, isAnonymous: true })).toBe(false);
        });

        it('ne redemande pas après une réponse', () => {
            expect(shouldOfferActiveSurvey({ ...base, alreadyAnswered: true })).toBe(false);
            expect(shouldOfferActiveSurvey({ ...base, state: { done: true, shows: 1, lastShownAt: 0 } })).toBe(false);
        });

        it('attend trois jours après une fermeture, et s\'arrête à trois affichages', () => {
            const justShown = { done: false, shows: 1, lastShownAt: base.now - 1000 };
            expect(shouldOfferActiveSurvey({ ...base, state: justShown })).toBe(false);
            const longAgo = { done: false, shows: 2, lastShownAt: base.now - ACTIVE_SURVEY_SNOOZE_MS - 1 };
            expect(shouldOfferActiveSurvey({ ...base, state: longAgo })).toBe(true);
            expect(shouldOfferActiveSurvey({ ...base, state: { ...longAgo, shows: 3 } })).toBe(false);
        });
    });
});
