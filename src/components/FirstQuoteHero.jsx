import { Link, useNavigate } from 'react-router-dom';
import { FileText, Sparkles, Loader2, Building2, ChevronRight, LayoutGrid } from 'lucide-react';
import { useUserProfile } from '../hooks/useDataCache';
import { useExampleQuote } from '../hooks/useExampleQuote';
import { trackEvent } from '../utils/analytics';

/**
 * Accueil des premiers pas : une seule chose à faire, le premier devis.
 * Deux portes d'entrée : un vrai devis, ou un devis d'exemple déjà rempli
 * pour le métier de l'artisan (client fictif, rien n'est envoyé).
 */
const FirstQuoteHero = ({ onShowAll }) => {
    const navigate = useNavigate();
    const { data: profile } = useUserProfile();
    const { startExample, busy } = useExampleQuote('accueil');

    const profileMissing = [
        !profile?.company_name && 'le nom de votre entreprise',
        !profile?.siret && 'votre SIRET',
    ].filter(Boolean);

    const startRealQuote = () => {
        trackEvent('premiers_pas_devis', { mode: 'reel', source: 'accueil' });
        navigate('/app/devis/new');
    };

    return (
        <div className="space-y-4">
            <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm p-6 sm:p-8">
                <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
                    Votre premier devis, en quelques minutes
                </h2>
                <p className="mt-2 text-gray-600 dark:text-gray-400">
                    Commencez par l'essentiel. Le reste (agenda, chantiers, comptabilité…)
                    s'ajoutera au menu dès votre premier devis enregistré.
                </p>

                <div className="mt-6 grid gap-3 sm:grid-cols-2">
                    <button
                        type="button"
                        onClick={startRealQuote}
                        className="flex items-start gap-3 text-left p-4 rounded-xl bg-[#007AFF] hover:bg-[#0066d6] text-white shadow-sm transition-colors"
                    >
                        <FileText className="w-6 h-6 shrink-0 mt-0.5" />
                        <span>
                            <span className="block font-semibold">Faire un vrai devis</span>
                            <span className="block text-sm text-white/85 mt-0.5">
                                Le client se crée au passage, pas besoin de le saisir avant.
                            </span>
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={startExample}
                        disabled={busy}
                        className="flex items-start gap-3 text-left p-4 rounded-xl border-2 border-[#007AFF]/30 hover:border-[#007AFF] bg-[#007AFF]/5 text-gray-900 dark:text-white transition-colors disabled:opacity-60"
                    >
                        {busy
                            ? <Loader2 className="w-6 h-6 shrink-0 mt-0.5 text-[#007AFF] animate-spin" />
                            : <Sparkles className="w-6 h-6 shrink-0 mt-0.5 text-[#007AFF]" />}
                        <span>
                            <span className="block font-semibold">Essayer avec un exemple</span>
                            <span className="block text-sm text-gray-600 dark:text-gray-400 mt-0.5">
                                Un devis déjà rempli pour votre métier : changez un prix, regardez le PDF.
                                Rien n'est envoyé.
                            </span>
                        </span>
                    </button>
                </div>
            </div>

            {profileMissing.length > 0 && (
                <Link
                    to="/app/settings?tab=entreprise"
                    onClick={() => trackEvent('premiers_pas_profil')}
                    className="flex items-center gap-3 p-4 rounded-2xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 hover:border-amber-400 transition-colors"
                >
                    <Building2 className="w-5 h-5 text-amber-600 shrink-0" />
                    <span className="flex-1 text-sm text-amber-900 dark:text-amber-200">
                        Pour que vos devis soient en règle, ajoutez {profileMissing.join(' et ')}.
                        Vous pouvez aussi le faire après votre premier devis.
                    </span>
                    <ChevronRight className="w-4 h-4 text-amber-600 shrink-0" />
                </Link>
            )}

            <button
                type="button"
                onClick={onShowAll}
                className="inline-flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
            >
                <LayoutGrid className="w-4 h-4" />
                Afficher toutes les fonctions maintenant
            </button>
        </div>
    );
};

export default FirstQuoteHero;
