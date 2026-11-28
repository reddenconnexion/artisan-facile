import { Link } from 'react-router-dom';
import { ChevronDown, RotateCcw, Crown, Check, ChevronRight, Euro, Sparkles, KeyRound } from 'lucide-react';
import { usePlanLimits } from '../../hooks/usePlanLimits';
import { DEFAULT_QUOTE_PROMPT } from '../../utils/aiService';
import { coefficientFromCatalog } from '../../utils/priceLibraryCsv';
import { PLAN_LIMITS } from '../../utils/planLimits';
import { getTradeAiExample } from '../../constants/aiExamples';

/**
 * Réglages avancés du profil, en deux cartes bien séparées :
 *
 * 1. « Mes tarifs et zones de déplacement » : taux horaire, coefficient de
 *    marge, zones. Utile à tous les artisans, aucune notion technique.
 * 2. « Intelligence artificielle » : ce que l'IA fait, ce qui est inclus
 *    dans le plan, les instructions personnelles et le prompt. La clé API
 *    personnelle est repliée tout en bas, dans un volet « avancé ».
 *
 * Avant, tout était dans un seul bloc violet qui s'ouvrait sur « Fournisseur
 * d'IA » et « Clé API » : 14 artisans l'ont enregistré entièrement vide puis
 * sont partis, aucun n'a renseigné de clé (rapport UX de novembre 2026).
 */

const inputClass = 'w-full px-3 py-2 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-blue-500 focus:border-blue-500 text-sm';
const purpleInputClass = 'w-full px-3 py-2 border border-purple-200 dark:border-purple-800/40 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-purple-500 focus:border-purple-500 text-sm';

const AdvancedSettingsSection = ({
    formData,
    setFormData,
    showAdvanced,
    setShowAdvanced,
    apiKeyConfigured,
    apiKeyInput,
    setApiKeyInput,
    savingApiKey,
    handleSaveApiKey,
    handleDeleteApiKey,
    calcCatalog,
    setCalcCatalog,
    calcDiscount,
    setCalcDiscount,
    updateProfile,
    loading,
}) => {
    const { isPro, loading: planLoading } = usePlanLimits();
    const isOpenAi = !formData.ai_provider || formData.ai_provider === 'openai';
    const suggestedCoef = coefficientFromCatalog(calcCatalog, calcDiscount);
    const freeLimits = PLAN_LIMITS.free;
    const aiExample = getTradeAiExample(formData.trade);

    const saveButton = (
        <div className="px-6 sm:px-8 pb-6 sm:pb-8 flex justify-end">
            <button
                type="button"
                onClick={() => updateProfile?.({ preventDefault: () => {} })}
                disabled={loading}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg disabled:opacity-50"
            >
                {loading ? 'Enregistrement...' : 'Enregistrer'}
            </button>
        </div>
    );

    return (
        <>
            <div className="mt-8">
                <button
                    type="button"
                    onClick={() => setShowAdvanced(v => !v)}
                    className="flex items-center gap-2 text-sm font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors mb-3"
                >
                    <ChevronDown className={`w-4 h-4 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
                    Mes tarifs, zones de déplacement et IA
                </button>
            </div>

            {showAdvanced && (
            <div className="space-y-6">
                {/* ── 1. Tarifs et zones ───────────────────────────────────── */}
                <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 overflow-hidden">
                    <div className="p-6 sm:p-8">
                        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1 flex items-center gap-2">
                            <Euro className="w-5 h-5 text-blue-600" />
                            Mes tarifs et zones de déplacement
                        </h3>
                        <p className="text-sm text-gray-600 dark:text-gray-400 mb-6">
                            Ces valeurs servent à chiffrer vos devis : propositions de l'IA, prix de vente
                            de la bibliothèque, forfait déplacement selon l'adresse du client.
                        </p>

                        <div className="max-w-md space-y-5">
                            <div>
                                <label className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-1">Taux horaire moyen (€/h)</label>
                                <input
                                    type="number"
                                    placeholder="ex: 50"
                                    className={inputClass}
                                    value={formData.ai_hourly_rate || ''}
                                    onChange={(e) => setFormData({ ...formData, ai_hourly_rate: e.target.value })}
                                />
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-1">Coefficient de marge par défaut</label>
                                <input
                                    type="number"
                                    step="0.05"
                                    min="0"
                                    placeholder="ex: 1.9"
                                    className={inputClass}
                                    value={formData.default_margin_coefficient || ''}
                                    onChange={(e) => setFormData({ ...formData, default_margin_coefficient: e.target.value })}
                                />
                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                    Dans la Bibliothèque de Prix, le prix de vente est pré-calculé : <strong>prix d'achat réel × coefficient</strong>.
                                    Ce coefficient s'applique à votre coût fournisseur (ex. Sonepar), <strong>pas</strong> au prix catalogue public.
                                    N'y reportez pas votre marge catalogue (ex. 1,25) : sur un coût déjà remisé, elle brade vos prix. Utilisez le calculateur.
                                </p>

                                {/* Calculateur : marge catalogue + remise fournisseur → coefficient */}
                                <div className="mt-3 p-3 rounded-lg bg-gray-50 dark:bg-gray-800/60 border border-gray-100 dark:border-gray-700">
                                    <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 mb-2">Trouver mon coefficient</p>
                                    <div className="grid grid-cols-2 gap-2">
                                        <div>
                                            <label className="block text-xs text-gray-600 dark:text-gray-300 mb-1">Marge sur catalogue</label>
                                            <input
                                                type="number"
                                                step="0.05"
                                                min="0"
                                                placeholder="1.25"
                                                className={inputClass}
                                                value={calcCatalog}
                                                onChange={(e) => setCalcCatalog(e.target.value)}
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs text-gray-600 dark:text-gray-300 mb-1">Remise fournisseur (%)</label>
                                            <input
                                                type="number"
                                                step="1"
                                                min="0"
                                                max="99"
                                                placeholder="ex: 35"
                                                className={inputClass}
                                                value={calcDiscount}
                                                onChange={(e) => setCalcDiscount(e.target.value)}
                                            />
                                        </div>
                                    </div>
                                    <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5">= marge catalogue ÷ (1 − remise fournisseur)</p>
                                    <div className="flex items-center justify-between gap-2 mt-2">
                                        <p className="text-sm text-gray-800 dark:text-gray-200">
                                            Coefficient conseillé : <strong>{suggestedCoef !== null ? suggestedCoef : '—'}</strong>
                                        </p>
                                        <button
                                            type="button"
                                            disabled={suggestedCoef === null}
                                            onClick={() => setFormData({ ...formData, default_margin_coefficient: String(suggestedCoef) })}
                                            className="px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                            Utiliser ce coefficient
                                        </button>
                                    </div>
                                </div>
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-2">Zones de déplacement</label>
                                <div className="space-y-2">
                                    {[1, 2, 3].map((zoneIndex) => {
                                        const radiusKey = `zone${zoneIndex}_radius`;
                                        const priceKey = `zone${zoneIndex}_price`;
                                        return (
                                            <div key={zoneIndex} className="flex gap-2 items-center">
                                                <span className="text-xs text-gray-600 dark:text-gray-300 w-12 font-medium">Zone {zoneIndex}</span>
                                                <div className="relative flex-1">
                                                    <input
                                                        type="number"
                                                        placeholder="km"
                                                        className={`${inputClass} pr-8`}
                                                        value={formData[radiusKey] || ''}
                                                        onChange={(e) => {
                                                            const val = e.target.value;
                                                            setFormData(prev => ({ ...prev, [radiusKey]: val }));
                                                        }}
                                                    />
                                                    <span className="absolute right-2 top-2 text-xs text-gray-400 dark:text-gray-500">km</span>
                                                </div>
                                                <span className="text-gray-400 dark:text-gray-500 text-xs">→</span>
                                                <div className="relative flex-1">
                                                    <input
                                                        type="number"
                                                        placeholder="€"
                                                        className={`${inputClass} pr-6`}
                                                        value={formData[priceKey] || ''}
                                                        onChange={(e) => {
                                                            const val = e.target.value;
                                                            setFormData(prev => ({ ...prev, [priceKey]: val }));
                                                        }}
                                                    />
                                                    <span className="absolute right-2 top-2 text-xs text-gray-400 dark:text-gray-500">€</span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                    Laissez vide pour désactiver une zone. Le forfait est calculé automatiquement selon l'adresse du client.
                                </p>
                            </div>
                        </div>
                    </div>
                    {saveButton}
                </div>

                {/* ── 2. Intelligence artificielle ─────────────────────────── */}
                <div className="bg-purple-50 dark:bg-purple-900/20 rounded-2xl shadow-sm border border-purple-100 dark:border-purple-800/40 overflow-hidden">
                    <div className="p-6 sm:p-8">
                        <h3 className="text-lg font-semibold text-purple-900 dark:text-purple-200 mb-1 flex items-center gap-2">
                            <Sparkles className="w-5 h-5" />
                            Intelligence artificielle
                        </h3>
                        <p className="text-sm text-purple-800 dark:text-purple-300 mb-6">
                            L'assistant rédige vos devis, transcrit vos dictées et mémos vocaux et vous fait gagner du temps sur la paperasse.
                            <strong> Rien à installer ni à configurer : l'IA fonctionne dès maintenant.</strong>
                        </p>

                        {/* Exemple concret pour le métier de l'artisan : ce que
                            l'IA produit, avant tout réglage. */}
                        <div className="max-w-md mb-6 p-4 rounded-xl bg-white dark:bg-gray-900 border border-purple-200 dark:border-purple-800/50">
                            <p className="text-xs font-semibold uppercase tracking-wide text-purple-700 dark:text-purple-300 mb-2">Exemple pour votre métier</p>
                            <p className="text-sm text-gray-700 dark:text-gray-300 italic">« {aiExample.prompt} »</p>
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2 mb-1">L'IA propose, vous ajustez :</p>
                            <ul className="text-sm text-gray-800 dark:text-gray-200 space-y-0.5">
                                {aiExample.items.map((line) => (
                                    <li key={line} className="flex items-start gap-2">
                                        <Check className="w-3.5 h-3.5 text-green-600 dark:text-green-400 mt-1 shrink-0" />
                                        <span>{line}</span>
                                    </li>
                                ))}
                            </ul>
                            <p className="text-sm font-semibold text-gray-900 dark:text-white mt-2">Total indicatif : {aiExample.total}</p>
                        </div>

                        {!planLoading && (isPro ? (
                            <div className="max-w-md mb-6 flex items-start gap-3 p-4 rounded-xl bg-white dark:bg-gray-900 border border-green-200 dark:border-green-800/50">
                                <Check className="w-5 h-5 text-green-600 dark:text-green-400 shrink-0 mt-0.5" />
                                <div>
                                    <p className="text-sm font-semibold text-gray-900 dark:text-white">IA illimitée incluse dans votre abonnement Pro</p>
                                    <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
                                        Devis, dictées et mémos sans limite. Aucune clé à créer.
                                    </p>
                                </div>
                            </div>
                        ) : (
                            <div className="max-w-md mb-6 space-y-3">
                                <div className="flex items-start gap-3 p-4 rounded-xl bg-white dark:bg-gray-900 border border-purple-200 dark:border-purple-800/50">
                                    <Check className="w-5 h-5 text-green-600 dark:text-green-400 shrink-0 mt-0.5" />
                                    <div>
                                        <p className="text-sm font-semibold text-gray-900 dark:text-white">Inclus dans votre plan gratuit, chaque mois</p>
                                        <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
                                            {freeLimits.ai_generations} textes rédigés par l'IA et {freeLimits.voice_memos} dictées vocales, sans rien configurer.
                                        </p>
                                    </div>
                                </div>
                                <Link
                                    to="/app/subscription"
                                    className="flex items-center justify-between gap-3 p-4 rounded-xl bg-gradient-to-br from-violet-600 to-purple-700 text-white shadow-md hover:from-violet-700 hover:to-purple-800 transition-colors"
                                >
                                    <span className="flex items-center gap-2 text-sm font-semibold">
                                        <Crown className="w-4 h-4 text-yellow-300" />
                                        Besoin de plus ? L'IA en illimité avec le Pro, 14,99 € / mois
                                    </span>
                                    <ChevronRight className="w-4 h-4 shrink-0" />
                                </Link>
                            </div>
                        ))}

                        <div className="max-w-md space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-purple-900 dark:text-purple-200 mb-1">Mes consignes pour l'IA</label>
                                <textarea
                                    rows={3}
                                    placeholder="Ex: Ne touche jamais à l'électricité. Ajoute toujours 10% de marge sur les matériaux. Je suis plombier spécialisé..."
                                    className={`${purpleInputClass} resize-none`}
                                    value={formData.ai_instructions || ''}
                                    onChange={(e) => setFormData({ ...formData, ai_instructions: e.target.value })}
                                />
                                <p className="text-xs text-purple-600/80 dark:text-purple-300/70 mt-1">
                                    Vos habitudes de métier, en français : l'IA en tient compte à chaque devis.
                                </p>
                            </div>

                            {/* Prompt de génération de devis */}
                            <details className="group border-t border-purple-100 dark:border-purple-800/40 pt-4">
                                <summary className="flex items-center justify-between cursor-pointer list-none text-xs font-medium text-purple-800 dark:text-purple-300">
                                    <span className="flex items-center gap-2">
                                        <ChevronRight className="w-3.5 h-3.5 transition-transform group-open:rotate-90" />
                                        Prompt de génération de devis (avancé)
                                    </span>
                                    {formData.quote_system_prompt && (
                                        <button
                                            type="button"
                                            onClick={(e) => { e.preventDefault(); setFormData(prev => ({ ...prev, quote_system_prompt: '' })); }}
                                            className="flex items-center gap-1 text-xs text-purple-600 hover:text-purple-800 transition-colors"
                                            title="Restaurer le prompt par défaut"
                                        >
                                            <RotateCcw className="w-3 h-3" />
                                            Restaurer défaut
                                        </button>
                                    )}
                                </summary>
                                <p className="text-[11px] text-purple-600 mt-2 mb-2">
                                    Ce prompt est envoyé à l'IA à chaque génération de devis (vocal, IA, visite chantier).
                                    Modifiez-le pour adapter les règles de tarification, les unités, ou le style.
                                    {!formData.quote_system_prompt && ' Le prompt par défaut est actuellement utilisé.'}
                                </p>
                                <textarea
                                    rows={10}
                                    placeholder={DEFAULT_QUOTE_PROMPT}
                                    className={`${purpleInputClass} text-xs font-mono resize-y`}
                                    value={formData.quote_system_prompt || ''}
                                    onChange={(e) => setFormData(prev => ({ ...prev, quote_system_prompt: e.target.value }))}
                                />
                                {!formData.quote_system_prompt && (
                                    <p className="text-[10px] text-purple-500 mt-1 italic">
                                        Laissez vide pour utiliser le prompt par défaut (visible en transparence ci-dessus).
                                    </p>
                                )}
                            </details>

                            {/* Clé API personnelle : repliée, réservée aux utilisateurs avancés. */}
                            <details className="group border-t border-purple-100 dark:border-purple-800/40 pt-4" open={apiKeyConfigured}>
                                <summary className="flex items-center gap-2 cursor-pointer list-none text-xs font-medium text-purple-800 dark:text-purple-300">
                                    <ChevronRight className="w-3.5 h-3.5 transition-transform group-open:rotate-90" />
                                    <KeyRound className="w-3.5 h-3.5" />
                                    Utiliser ma propre clé API (avancé)
                                    {apiKeyConfigured && <span className="ml-1 text-green-700 dark:text-green-400">· clé configurée</span>}
                                </summary>
                                <p className="text-[11px] text-purple-600 mt-2 mb-3">
                                    Facultatif. Si vous avez déjà un compte OpenAI ou Google Gemini, votre clé remplace celle de l'appli :
                                    plus de limite mensuelle, les appels sont facturés sur votre compte.
                                </p>
                                <div className="space-y-3">
                                    <div>
                                        <label className="block text-xs font-medium text-purple-900 dark:text-purple-200 mb-1">Fournisseur</label>
                                        <div className="flex gap-2 p-1 bg-purple-100 dark:bg-purple-900/30 rounded-lg">
                                            <button
                                                type="button"
                                                onClick={() => setFormData({ ...formData, ai_provider: 'openai' })}
                                                className={`flex-1 py-1.5 text-sm font-medium rounded-md transition-all ${isOpenAi
                                                    ? 'bg-white dark:bg-gray-900 text-purple-700 shadow-sm'
                                                    : 'text-purple-600 hover:text-purple-800'}`}
                                            >
                                                OpenAI (GPT)
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setFormData({ ...formData, ai_provider: 'gemini' })}
                                                className={`flex-1 py-1.5 text-sm font-medium rounded-md transition-all ${!isOpenAi
                                                    ? 'bg-white dark:bg-gray-900 text-blue-700 shadow-sm'
                                                    : 'text-purple-600 hover:text-purple-800'}`}
                                            >
                                                Google Gemini
                                            </button>
                                        </div>
                                    </div>
                                    <div>
                                        <label className="block text-xs font-medium text-purple-900 dark:text-purple-200 mb-1">
                                            Clé API ({isOpenAi ? 'OpenAI' : 'Gemini'})
                                        </label>
                                        {apiKeyConfigured && !apiKeyInput ? (
                                            <div className="flex items-center gap-2">
                                                <span className="flex-1 px-3 py-2 border border-purple-200 dark:border-purple-800/40 rounded-lg bg-purple-50 dark:bg-purple-900/20 text-purple-700 text-sm">
                                                    ✓ Clé configurée
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => setApiKeyInput(' ')}
                                                    className="px-4 py-2 bg-purple-100 dark:bg-purple-900/30 text-purple-700 rounded-lg hover:bg-purple-200 transition-colors text-sm"
                                                >
                                                    Modifier
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={handleDeleteApiKey}
                                                    disabled={savingApiKey}
                                                    className="px-4 py-2 bg-red-50 dark:bg-red-900/20 text-red-600 rounded-lg hover:bg-red-100 transition-colors text-sm disabled:opacity-50"
                                                >
                                                    Supprimer
                                                </button>
                                            </div>
                                        ) : (
                                            <div className="flex items-center gap-2">
                                                <input
                                                    type="password"
                                                    placeholder={isOpenAi ? 'sk-...' : 'AIza...'}
                                                    className={purpleInputClass}
                                                    value={apiKeyInput.trim() === '' ? '' : apiKeyInput}
                                                    onChange={(e) => setApiKeyInput(e.target.value)}
                                                    autoFocus={apiKeyConfigured}
                                                />
                                                <button
                                                    type="button"
                                                    onClick={handleSaveApiKey}
                                                    disabled={savingApiKey || !apiKeyInput.trim()}
                                                    className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors text-sm disabled:opacity-50 whitespace-nowrap"
                                                >
                                                    {savingApiKey ? 'Sauvegarde…' : 'Sauvegarder'}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </details>
                        </div>
                    </div>
                    {/* Consignes, prompt et fournisseur sont enregistrés avec la
                        fiche entreprise : bouton propre à cette carte pour ne pas
                        perdre la saisie. */}
                    {saveButton}
                </div>
            </div>
            )}
        </>
    );
};

export default AdvancedSettingsSection;
