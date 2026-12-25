import { X, Info, HelpCircle } from 'lucide-react';
import { TVA_RATES, computeVat, distinctTvaRates, formatTvaRate, showsTvaPerLine, vatMode } from '../../utils/vat';
import { amendmentProjectTotals } from '../../utils/amendmentBilling';
import QuoteMarginSummary from './QuoteMarginSummary';

const RATE_HINTS = {
    20: ' (taux normal)',
    10: ' (rénovation)',
    5.5: ' (rénovation énergétique)',
};

/**
 * Totaux du devis : TVA, acomptes, marges, total TTC et récapitulatif
 * « nouveau total projet » d'un avenant.
 */
const QuoteTotalsPanel = ({
    client,
    dismissHelp,
    dismissedHelps,
    formData,
    isLocked,
    navigate,
    quoteMargins,
    setFormData,
    setShowMaterialDepositHelp,
    showMaterialDepositHelp,
    subtotal,
    total,
    tva,
    userProfile,
}) => {
    const mode = vatMode(formData);
    const perLine = mode === 'standard' && showsTvaPerLine(formData);
    const currentRate = distinctTvaRates(formData.items)[0] ?? formData.default_tva_rate ?? 20;
    // Document importé : sa TVA est saisie à la main, aucun taux à choisir.
    const isExternal = !!formData.is_external;
    const standardChoice = isExternal ? 'manual' : (perLine ? 'multi' : String(currentRate));
    const vatChoice = mode !== 'standard' ? mode : standardChoice;
    // Taux hors liste (document importé d'un autre outil) : on le garde visible.
    const rates = TVA_RATES.includes(currentRate) ? TVA_RATES : [...TVA_RATES, currentRate];
    const vatGroups = formData.is_external ? [] : computeVat(formData).groups;

    const handleVatChange = (choice) => setFormData(prev => {
        if (choice === 'franchise') return { ...prev, include_tva: false, reverse_charge: false, tva_per_line: false };
        if (choice === 'reverse') return { ...prev, include_tva: true, reverse_charge: true, tva_per_line: false };
        if (choice === 'multi') return { ...prev, include_tva: true, reverse_charge: false, tva_per_line: true };
        if (choice === 'manual') return { ...prev, include_tva: true, reverse_charge: false, tva_per_line: false };
        const rate = Number(choice);
        return {
            ...prev,
            include_tva: true,
            reverse_charge: false,
            tva_per_line: false,
            default_tva_rate: rate,
            items: prev.items.map(item => (item.type === 'section' ? item : { ...item, tva_rate: rate })),
        };
    });
    return (
        <div className="flex justify-end pt-6 border-t border-gray-100 dark:border-gray-800">
            <div className="w-72 space-y-4">

                <div className="space-y-3">
                    <div className="mb-4">
                        <label htmlFor="vat_choice" className="block text-sm text-gray-900 dark:text-white mb-1">
                            TVA
                        </label>
                        <select
                            id="vat_choice"
                            className="w-full h-10 px-2 text-sm rounded-md border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-ios focus:border-ios disabled:bg-gray-100 disabled:text-gray-500"
                            value={vatChoice}
                            onChange={(e) => handleVatChange(e.target.value)}
                            disabled={isLocked}
                        >
                            {isExternal ? (
                                <option value="manual">Avec TVA (montants saisis)</option>
                            ) : (
                                <>
                                    {rates.map(rate => (
                                        <option key={rate} value={String(rate)}>{formatTvaRate(rate)}{RATE_HINTS[rate] || ''}</option>
                                    ))}
                                    <option value="multi">Plusieurs taux (ligne par ligne)</option>
                                </>
                            )}
                            <option value="reverse">Autoliquidation (sous-traitance BTP)</option>
                            <option value="franchise">Sans TVA (franchise, art. 293 B)</option>
                        </select>
                        {perLine && !isExternal && (
                            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                                Choisissez le taux sur chaque ligne du devis.
                            </p>
                        )}
                        {mode === 'reverse' && (
                            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                                Réservé aux travaux réalisés pour une autre entreprise du bâtiment assujettie à la TVA.
                            </p>
                        )}
                        {mode === 'reverse' && userProfile && !userProfile.vat_number && (
                            <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                                Ajoutez votre n° de TVA dans « Mon entreprise » : il doit figurer sur la facture.
                            </p>
                        )}
                        {mode === 'reverse' && client && !client.tva_intracom && (
                            <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                                Ajoutez le n° de TVA de {client.name || 'ce client'} dans sa fiche : il doit figurer sur la facture.
                            </p>
                        )}
                    </div>
                    <div className="flex items-center justify-end mb-4">
                        <input
                            type="checkbox"
                            id="has_material_deposit"
                            className="h-4 w-4 text-orange-600 focus:ring-orange-500 border-gray-300 rounded dark:border-gray-700 bg-white dark:bg-gray-800 placeholder-gray-400 dark:placeholder-gray-500"
                            checked={formData.has_material_deposit}
                            onChange={(e) => setFormData({ ...formData, has_material_deposit: e.target.checked })}
                            disabled={isLocked}
                        />
                        <label htmlFor="has_material_deposit" className="ml-2 block text-sm text-gray-900 dark:text-white">
                            Demander un acompte matériel
                        </label>
                        {!dismissedHelps.material_deposit && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => setShowMaterialDepositHelp(prev => !prev)}
                                    aria-expanded={showMaterialDepositHelp}
                                    aria-label="Aide sur l'acompte matériel"
                                    title="À quoi sert l'acompte matériel ?"
                                    className={`ml-1.5 p-0.5 rounded-full transition-colors ${showMaterialDepositHelp ? 'text-ios' : 'text-gray-400 hover:text-gray-600 dark:hover:text-gray-300'}`}
                                >
                                    <HelpCircle className="w-4 h-4" />
                                </button>
                                {showMaterialDepositHelp && (
                                    <button
                                        type="button"
                                        onClick={() => dismissHelp('material_deposit')}
                                        aria-label="Ne plus afficher cette aide"
                                        title="J'ai compris — ne plus afficher cette aide"
                                        className="p-0.5 rounded-full text-gray-300 hover:text-red-500 transition-colors"
                                    >
                                        <X className="w-3 h-3" />
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                    {showMaterialDepositHelp && !dismissedHelps.material_deposit && (
                        <p className="text-xs text-gray-400 -mt-3 mb-4 text-right">
                            Ajoute au PDF une mention demandant, à la signature, un acompte couvrant la totalité du matériel du devis.
                            Le client finance les fournitures avant la commande : vous n'avancez pas leur coût.
                        </p>
                    )}
                    <div className="flex items-center justify-end gap-2 mb-4">
                        <label htmlFor="deposit_percentage" className="block text-sm text-gray-900 dark:text-white">
                            Acompte à la signature
                        </label>
                        <div className="relative w-20">
                            <input
                                type="number"
                                id="deposit_percentage"
                                min="0"
                                max="100"
                                step="1"
                                className="h-8 w-full text-right pr-6 text-sm rounded-md border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100 disabled:text-gray-500"
                                value={formData.deposit_percentage || ''}
                                placeholder="0"
                                onChange={(e) => {
                                    const v = e.target.value === '' ? 0 : Math.min(100, Math.max(0, parseFloat(e.target.value) || 0));
                                    setFormData({ ...formData, deposit_percentage: v });
                                }}
                                disabled={isLocked}
                            />
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-sm text-gray-400 pointer-events-none">%</span>
                        </div>
                    </div>
                    <div className="flex justify-between text-gray-600 dark:text-gray-400">
                        <span>Total HT</span>
                        <span>{subtotal.toFixed(2)} €</span>
                    </div>
                    {mode === 'standard' && (vatGroups.length > 0 ? vatGroups.map(({ rate, base, tax }) => (
                        <div key={rate} className="flex justify-between text-gray-600 dark:text-gray-400">
                            <span>TVA {formatTvaRate(rate)}{vatGroups.length > 1 ? ` sur ${base.toFixed(2)} €` : ''}</span>
                            <span>{tax.toFixed(2)} €</span>
                        </div>
                    )) : (
                        <div className="flex justify-between text-gray-600 dark:text-gray-400">
                            <span>TVA</span>
                            <span>{tva.toFixed(2)} €</span>
                        </div>
                    ))}
                    {mode === 'reverse' && (
                        <div className="text-xs text-gray-500 dark:text-gray-400 text-right italic">
                            Autoliquidation : TVA due par votre client, art. 283-2 nonies du CGI
                        </div>
                    )}
                    {mode === 'franchise' && (
                        <div className="text-xs text-gray-500 dark:text-gray-400 text-right italic">
                            TVA non applicable, art. 293 B du CGI
                        </div>
                    )}
                    {/* Marge — nette (main d'œuvre incluse) si le coût horaire
                        est renseigné, sinon marge matière. Invite contextuelle
                        pour renseigner le coût horaire quand il manque. */}
                    <QuoteMarginSummary
                        formData={formData}
                        navigate={navigate}
                        quoteMargins={quoteMargins}
                    />
                    <div className="flex justify-between text-lg font-bold text-gray-900 dark:text-white pt-3 border-t border-gray-200 dark:border-gray-700">
                        <span>{formData.type === 'amendment'
                            ? `Montant de l'avenant${mode === 'reverse' ? '' : ' TTC'}`
                            : (mode === 'reverse' ? 'Net à payer' : 'Total TTC')}</span>
                        <span>{total.toFixed(2)} €</span>
                    </div>
                    {/* Avenant : le total ci-dessus n'est QUE le delta (+/− travaux).
                        Le nouveau total projet est calculé automatiquement (identique au
                        PDF : devis initial — ou situations déjà facturées — + montant de
                        l'avenant). On invite donc à ne PAS saisir de ligne « nouveau total »
                        ni « moins-value totale », qui feraient double emploi. */}
                    {formData.type === 'amendment' && (() => {
                        // total = montant de l'avenant (delta, peut être négatif).
                        const { progressTotal, depositTotal, previousAmendmentsTTC, previousAmendmentsBilledTTC, previousAmendmentsCount, baseline, amendmentTTC, newTotal, showDeposit, showPreviousBilled, showRemaining, remaining } =
                            amendmentProjectTotals(formData.parent_quote_data, total);
                        return (
                            <div className="mt-3 space-y-2">
                                <div className="flex items-start gap-2 text-xs text-gray-500 dark:text-gray-400">
                                    <Info className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-orange-500" />
                                    <span>
                                        Ne saisissez que les lignes <strong>ajoutées ou retirées</strong> (le delta).
                                        Inutile d'ajouter une ligne « Nouveau total » ou « Moins-value totale » :
                                        le nouveau total du projet est calculé automatiquement ci-dessous.
                                    </span>
                                </div>
                                <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-lg p-3 space-y-1.5 text-sm">
                                    <div className="flex justify-between text-gray-600 dark:text-gray-400">
                                        <span>{progressTotal > 0 ? 'Déjà facturé (situations)' : 'Devis initial TTC'}</span>
                                        <span>{baseline.toFixed(2)} €</span>
                                    </div>
                                    {previousAmendmentsCount > 0 && (
                                        <div className="flex justify-between text-gray-600 dark:text-gray-400">
                                            <span>{previousAmendmentsCount > 1 ? `Avenants précédents signés (${previousAmendmentsCount})` : 'Avenant précédent signé'}</span>
                                            <span>{previousAmendmentsTTC >= 0 ? '+' : ''}{previousAmendmentsTTC.toFixed(2)} €</span>
                                        </div>
                                    )}
                                    <div className="flex justify-between text-gray-600 dark:text-gray-400">
                                        <span>Montant de l'avenant TTC</span>
                                        <span className={amendmentTTC < 0 ? 'text-red-600 dark:text-red-400 font-medium' : 'text-blue-600 dark:text-blue-400 font-medium'}>
                                            {amendmentTTC >= 0 ? '+' : ''}{amendmentTTC.toFixed(2)} €
                                        </span>
                                    </div>
                                    <div className={`flex justify-between font-bold text-gray-900 dark:text-white pt-1.5 border-t border-orange-200 dark:border-orange-800`}>
                                        <span>Nouveau Total Projet</span>
                                        <span>{newTotal.toFixed(2)} €</span>
                                    </div>
                                    {showRemaining && (
                                        <>
                                            {showDeposit && (
                                                <div className="flex justify-between text-gray-600 dark:text-gray-400">
                                                    <span>Acompte déjà versé</span>
                                                    <span className="text-red-600 dark:text-red-400 font-medium">−{depositTotal.toFixed(2)} €</span>
                                                </div>
                                            )}
                                            {showPreviousBilled && (
                                                <div className="flex justify-between text-gray-600 dark:text-gray-400">
                                                    <span>Avenants précédents déjà facturés</span>
                                                    <span className="text-red-600 dark:text-red-400 font-medium">−{previousAmendmentsBilledTTC.toFixed(2)} €</span>
                                                </div>
                                            )}
                                            <div className="flex justify-between font-bold text-gray-900 dark:text-white pt-1.5 border-t border-orange-200 dark:border-orange-800">
                                                <span>Reste à régler</span>
                                                <span>{remaining.toFixed(2)} €</span>
                                            </div>
                                        </>
                                    )}
                                </div>
                            </div>
                        );
                    })()}
                </div>
            </div>
        </div>
    );
};

export default QuoteTotalsPanel;
