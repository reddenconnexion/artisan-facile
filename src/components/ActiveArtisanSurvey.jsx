/* eslint-disable react-refresh/only-export-components -- la carte est rendue
   dans un toast via useActiveArtisanSurvey(), pas montée comme un composant
   de page : rien à recharger à chaud. */
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { X, Loader2 } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { trackEvent } from '../utils/analytics';
import { isAdmin } from '../constants/admin';
import {
    ACTIVE_SURVEY_FREE_QUESTION,
    ACTIVE_SURVEY_PREFIX,
    ACTIVE_SURVEY_QUESTIONS,
    answeredCount,
    buildSurveyMessage,
    parseSurveyState,
    shouldOfferActiveSurvey,
    surveySteps,
} from '../utils/activeArtisanSurvey';

/**
 * QCM « artisan actif » : quatre questions à un tap et une question libre,
 * proposées sur le tableau de bord et les listes aux comptes qui ont au moins 10 documents,
 * pour trouver précisément où l'appli fait perdre du temps. Même principe que le
 * sondage du premier PDF (FirstPdfSurvey) : une carte en bas d'écran, et la
 * réponse part dans la table `feedback`.
 *
 * Une réponse, même partielle, clôt le QCM pour ce compte. Fermé sans
 * réponse, il revient au plus tôt trois jours après, trois fois au plus.
 */

const storageKey = (userId) => `active_artisan_survey_${userId}`;

const readState = (userId) => {
    try { return parseSurveyState(localStorage.getItem(storageKey(userId))); } catch { return parseSurveyState(null); }
};

const writeState = (userId, state) => {
    try { localStorage.setItem(storageKey(userId), JSON.stringify(state)); } catch { /* stockage indisponible */ }
};

const markDone = (userId) => writeState(userId, { ...readState(userId), done: true });

const saveSurvey = async ({ userId, answers, comment }) => {
    const { error } = await supabase.from('feedback').insert({
        user_id: userId,
        category: 'ux',
        rating: null,
        message: buildSurveyMessage(answers, comment),
        page: typeof window !== 'undefined' ? window.location.pathname : null,
        user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    });
    if (error) throw error;
};

export const SurveyCard = ({ toastId, userId }) => {
    const [index, setIndex] = useState(0); // après la dernière question à choix : la question libre
    const [answers, setAnswers] = useState({});
    const [comment, setComment] = useState('');
    const [sending, setSending] = useState(false);

    const close = () => toast.dismiss(toastId);

    const finish = async (finalAnswers, finalComment, { thank = true } = {}) => {
        setSending(true);
        try {
            await saveSurvey({ userId, answers: finalAnswers, comment: finalComment });
            trackEvent('qcm_artisan_actif', {
                answered: answeredCount(finalAnswers),
                with_comment: !!finalComment.trim(),
                ...finalAnswers,
            });
            markDone(userId);
            close();
            if (thank) toast.success('Merci ! On s\'occupe de corriger ça rapidement.', { duration: 4000 });
        } catch (err) {
            // Pas de markDone : le QCM reviendra, la réponse n'est pas perdue pour toujours.
            console.error('Survey save failed:', err);
            close();
        }
    };

    const dismiss = () => {
        // Des réponses déjà données valent mieux que rien : on les enregistre.
        if (answeredCount(answers) > 0) {
            finish(answers, comment, { thank: false });
            return;
        }
        trackEvent('qcm_artisan_actif_ferme', { step: index + 1 });
        close();
    };

    const choose = (questionId, value) => {
        setAnswers((prev) => ({ ...prev, [questionId]: value }));
        setIndex((i) => i + 1);
    };

    const steps = surveySteps(answers);
    const question = steps[index];
    // Tant que la question 1 n'a pas de réponse, on annonce le parcours complet.
    const total = (index === 0 ? ACTIVE_SURVEY_QUESTIONS.length : steps.length) + 1;

    return (
        <div className="w-[min(92vw,380px)] bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl shadow-lg p-4">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                        Aidez-nous à corriger ce qui vous gêne · {Math.min(index + 1, total)}/{total}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-gray-900 dark:text-white">
                        {question ? question.question : ACTIVE_SURVEY_FREE_QUESTION.question}
                    </p>
                </div>
                <button
                    type="button"
                    onClick={dismiss}
                    disabled={sending}
                    aria-label="Fermer"
                    className="text-gray-400 hover:text-gray-600 shrink-0"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>

            {sending && (
                <div className="mt-3 flex items-center gap-2 text-sm text-gray-500">
                    <Loader2 className="w-4 h-4 animate-spin" /> Envoi…
                </div>
            )}

            {!sending && question && (
                <div className="mt-3 space-y-2">
                    {question.options.map((option) => (
                        <button
                            key={option.value}
                            type="button"
                            onClick={() => choose(question.id, option.value)}
                            className="w-full text-left px-3 py-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm font-medium text-gray-800 dark:text-gray-100 hover:bg-blue-50 hover:border-blue-300 dark:hover:bg-blue-900/20"
                        >
                            {option.label}
                        </button>
                    ))}
                </div>
            )}

            {!sending && !question && (
                <div className="mt-3 space-y-2">
                    <textarea
                        rows={3}
                        autoFocus
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                        maxLength={1000}
                        placeholder={ACTIVE_SURVEY_FREE_QUESTION.placeholder}
                        className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg resize-none focus:ring-blue-500 focus:border-blue-500"
                    />
                    <div className="flex justify-end">
                        <button
                            type="button"
                            onClick={() => finish(answers, comment)}
                            className="px-3 py-1.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                        >
                            Envoyer
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

/**
 * Propose le QCM une fois par chargement de l'appli, quand l'artisan est sur
 * le tableau de bord ou une liste (jamais par-dessus un devis en cours de saisie).
 * @param {object|null} user     utilisateur connecté
 * @param {boolean} onDashboard  vrai sur un écran où la carte peut s'afficher
 */
export const useActiveArtisanSurvey = (user, onDashboard) => {
    const checkedRef = useRef(false);

    useEffect(() => {
        const userId = user?.id;
        if (!userId || !onDashboard || checkedRef.current) return undefined;

        const admin = isAdmin(user);
        const anonymous = user.is_anonymous === true;
        // Premier tri sans réseau (10 documents supposés atteints).
        if (!shouldOfferActiveSurvey({ isAdmin: admin, isAnonymous: anonymous, documentsCount: Infinity, state: readState(userId) })) {
            checkedRef.current = true;
            return undefined;
        }

        let cancelled = false;
        // Laisse le tableau de bord s'afficher avant de poser une question.
        const timer = setTimeout(async () => {
            checkedRef.current = true;
            try {
                const [docs, previous] = await Promise.all([
                    supabase.from('quotes').select('id', { count: 'exact', head: true }).eq('user_id', userId),
                    // Déjà répondu depuis un autre appareil ?
                    supabase.from('feedback').select('id', { count: 'exact', head: true })
                        .eq('user_id', userId).like('message', `${ACTIVE_SURVEY_PREFIX}%`),
                ]);
                if (cancelled || docs.error || previous.error) return;
                if ((previous.count || 0) > 0) { markDone(userId); return; }

                const state = readState(userId);
                if (!shouldOfferActiveSurvey({ isAdmin: admin, isAnonymous: anonymous, documentsCount: docs.count || 0, state })) return;

                writeState(userId, { ...state, shows: state.shows + 1, lastShownAt: Date.now() });
                trackEvent('qcm_artisan_actif_affiche', { shows: state.shows + 1 });
                toast.custom((toastId) => <SurveyCard toastId={toastId} userId={userId} />, {
                    duration: Infinity,
                    position: 'bottom-center',
                });
            } catch (err) {
                console.error('Survey check failed:', err);
            }
        }, 4000);

        return () => { cancelled = true; clearTimeout(timer); };
    }, [user, onDashboard]);
};
