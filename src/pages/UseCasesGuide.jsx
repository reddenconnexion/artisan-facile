import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronDown, ChevronRight, Crown, FileText, HardHat, Banknote, Briefcase } from 'lucide-react';
import { USE_CASE_GROUPS } from '../content/useCases';
import { usePlanLimits } from '../hooks/usePlanLimits';
import { TRIAL_DAYS } from '../utils/founderOffer';

// Page d'aide « Que faire quand… ? » : une situation de chantier par ligne,
// repliée, pour retrouver la sienne d'un coup d'œil sur un téléphone.

const GROUP_ICONS = { devis: FileText, chantier: HardHat, argent: Banknote, gestion: Briefcase };

// Espaces insécables : un guillemet ne doit pas rester seul en bout de ligne.
const typo = (text) => text.replace(/« /g, '«\u00a0').replace(/ ([»?!:%€])/g, '\u00a0$1');

// `offer` : libellé du lien vers l'abonnement, null pour un artisan déjà en Pro.
const UseCase = ({ useCase, offer }) => (
    <details className="group border-t first:border-t-0 border-gray-100 dark:border-gray-800">
        <summary className="flex items-center gap-3 px-4 py-3.5 cursor-pointer list-none [&::-webkit-details-marker]:hidden hover:bg-gray-50 dark:hover:bg-gray-800/50">
            <span className="flex-1 min-w-0 font-medium text-gray-900 dark:text-white">{typo(useCase.title)}</span>
            {useCase.pro?.required && (
                <span className="shrink-0 text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">Pro</span>
            )}
            <ChevronDown className="w-5 h-5 text-gray-400 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="px-4 pb-5">
            <p className="text-gray-700 dark:text-gray-200">{typo(useCase.benefit)}</p>
            <ol className="mt-3 space-y-2.5">
                {useCase.steps.map((step, i) => (
                    <li key={step} className="flex items-start gap-3 text-sm text-gray-600 dark:text-gray-300">
                        <span className="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 flex items-center justify-center text-xs font-bold shrink-0" aria-hidden="true">
                            {i + 1}
                        </span>
                        <span className="pt-0.5">{typo(step)}</span>
                    </li>
                ))}
            </ol>
            {useCase.note && (
                <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">{typo(useCase.note)}</p>
            )}
            {useCase.pro && (
                <div className="mt-4 text-sm text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-3 py-2.5">
                    <p className="font-semibold flex items-center gap-1.5">
                        <Crown className="w-4 h-4" aria-hidden="true" /> Avec le Pro
                    </p>
                    <p className="mt-0.5">{typo(useCase.pro.text)}</p>
                    {offer && (
                        <Link to="/app/subscription" className="mt-1.5 inline-flex items-center gap-1 py-1 font-semibold underline">
                            {offer}
                        </Link>
                    )}
                </div>
            )}
            <Link
                to={useCase.link.to}
                className="mt-4 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-ios hover:bg-ios-dark text-white text-sm font-semibold"
            >
                {useCase.link.label} <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </Link>
        </div>
    </details>
);

const UseCasesGuide = () => {
    const { isPro, loading, trialEligible } = usePlanLimits();
    const offer = loading || isPro ? null : trialEligible ? `Essayer ${TRIAL_DAYS} jours gratuits` : "Voir l'abonnement Pro";

    return (
        <div className="max-w-2xl mx-auto pb-12">
            <Link to="/app/guide" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 mb-4">
                <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Guide de l'application
            </Link>

            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Que faire quand… ?</h1>
            <p className="text-gray-500 dark:text-gray-400 mt-1 mb-6">
                Touchez la situation qui vous concerne : l'appli vous montre quoi faire, en trois étapes.
            </p>

            {USE_CASE_GROUPS.map((group) => {
                const Icon = GROUP_ICONS[group.id];
                return (
                    <section key={group.id} aria-labelledby={`cas-${group.id}`} className="mb-6">
                        <h2 id={`cas-${group.id}`} className="flex items-center gap-2 mb-2 px-1 font-semibold text-gray-900 dark:text-white">
                            <Icon className="w-5 h-5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                            {group.label}
                        </h2>
                        <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden">
                            {group.cases.map((useCase) => <UseCase key={useCase.id} useCase={useCase} offer={offer} />)}
                        </div>
                    </section>
                );
            })}

            <p className="text-sm text-gray-500 dark:text-gray-400 text-center">
                Votre situation n'y est pas ? Écrivez à{' '}
                <a href="mailto:contact@artisanfacile.fr" className="underline">contact@artisanfacile.fr</a>.
            </p>
        </div>
    );
};

export default UseCasesGuide;
