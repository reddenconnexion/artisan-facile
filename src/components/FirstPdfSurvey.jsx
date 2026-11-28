/* eslint-disable react-refresh/only-export-components -- la carte est rendue
   dans un toast via maybeShowFirstPdfSurvey(), pas montée comme un composant
   de page : rien à recharger à chaud. */
import { useState } from 'react';
import { toast } from 'sonner';
import { ThumbsUp, ThumbsDown, X, Loader2 } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { trackEvent } from '../utils/analytics';

/**
 * Mini-sondage après le premier PDF : un pouce, puis un champ libre si ça
 * s'est mal passé. En onze mois, le formulaire de retour n'a reçu que deux
 * messages : la question doit venir au moment où l'artisan vient de vivre
 * le parcours, pas dans un menu.
 *
 * Posé une seule fois par compte (clé localStorage), uniquement sur les
 * premiers documents.
 */

const storageKey = (userId) => `first_pdf_survey_${userId}`;

export const hasAnsweredFirstPdfSurvey = (userId) => {
    try { return localStorage.getItem(storageKey(userId)) === '1'; } catch { return false; }
};

const markAnswered = (userId) => {
    try { localStorage.setItem(storageKey(userId), '1'); } catch { /* stockage indisponible */ }
};

const saveSurvey = async ({ userId, rating, message, context }) => {
    const { error } = await supabase.from('feedback').insert({
        user_id: userId,
        category: 'ux',
        rating,
        message: message || (rating >= 4 ? 'Premier PDF : ça s\'est bien passé 👍' : 'Premier PDF : difficile 👎'),
        page: typeof window !== 'undefined' ? window.location.pathname : null,
        user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    });
    if (error) throw error;
    trackEvent('sondage_premier_pdf', { rating, with_message: !!message, ...context });
};

const SurveyCard = ({ toastId, userId, context }) => {
    const [step, setStep] = useState('ask'); // 'ask' | 'detail' | 'sending'
    const [rating, setRating] = useState(null);
    const [message, setMessage] = useState('');

    const close = () => toast.dismiss(toastId);

    const finish = async (finalRating, finalMessage) => {
        setStep('sending');
        try {
            await saveSurvey({ userId, rating: finalRating, message: finalMessage.trim(), context });
            markAnswered(userId);
            close();
            toast.success('Merci ! Votre avis compte pour améliorer l\'appli.', { duration: 3000 });
        } catch (err) {
            console.error('Survey save failed:', err);
            markAnswered(userId); // on ne redemande pas
            close();
        }
    };

    const choose = (value) => {
        setRating(value);
        if (value >= 4) {
            finish(value, '');
        } else {
            setStep('detail');
        }
    };

    return (
        <div className="w-[min(92vw,360px)] bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl shadow-lg p-4">
            <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-semibold text-gray-900 dark:text-white">
                    {step === 'detail' ? 'Qu\'est-ce qui a coincé ?' : 'Votre PDF est prêt. Ça s\'est bien passé ?'}
                </p>
                <button
                    type="button"
                    onClick={() => { markAnswered(userId); trackEvent('sondage_premier_pdf_ignore'); close(); }}
                    aria-label="Fermer"
                    className="text-gray-400 hover:text-gray-600 shrink-0"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>

            {step === 'ask' && (
                <div className="mt-3 flex gap-2">
                    <button
                        type="button"
                        onClick={() => choose(5)}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 hover:bg-green-100 text-sm font-semibold"
                    >
                        <ThumbsUp className="w-4 h-4" /> Oui, nickel
                    </button>
                    <button
                        type="button"
                        onClick={() => choose(2)}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-orange-50 dark:bg-orange-900/20 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-800 hover:bg-orange-100 text-sm font-semibold"
                    >
                        <ThumbsDown className="w-4 h-4" /> Pas vraiment
                    </button>
                </div>
            )}

            {step === 'detail' && (
                <div className="mt-3 space-y-2">
                    <textarea
                        rows={3}
                        autoFocus
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        placeholder="En deux mots : ce qui vous a gêné ou ce qui manquait…"
                        className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg resize-none focus:ring-blue-500 focus:border-blue-500"
                    />
                    <div className="flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => finish(rating, '')}
                            className="px-3 py-1.5 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg"
                        >
                            Passer
                        </button>
                        <button
                            type="button"
                            onClick={() => finish(rating, message)}
                            className="px-3 py-1.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                        >
                            Envoyer
                        </button>
                    </div>
                </div>
            )}

            {step === 'sending' && (
                <div className="mt-3 flex items-center gap-2 text-sm text-gray-500">
                    <Loader2 className="w-4 h-4 animate-spin" /> Envoi…
                </div>
            )}
        </div>
    );
};

/**
 * Affiche le sondage si l'artisan n'y a pas encore répondu et qu'il en est
 * à ses premiers documents.
 * @param {{ userId: string, documentsCount: number, context?: object }} params
 */
export const maybeShowFirstPdfSurvey = ({ userId, documentsCount = 0, context = {} }) => {
    if (!userId || hasAnsweredFirstPdfSurvey(userId)) return false;
    if (documentsCount > 3) { markAnswered(userId); return false; } // trop tard pour un « premier » PDF
    // Après le toast « PDF généré », pour ne pas se superposer à lui.
    setTimeout(() => {
        toast.custom((toastId) => <SurveyCard toastId={toastId} userId={userId} context={context} />, {
            duration: 30000,
            position: 'bottom-center',
        });
    }, 2500);
    return true;
};
