import { X, HelpCircle } from 'lucide-react';

/**
 * Acomptes demandés sur le devis : matériel, ou pourcentage à la signature.
 */
const QuoteDepositFields = ({
    alignEnd = true,
    dismissHelp,
    dismissedHelps,
    formData,
    isLocked,
    setFormData,
    setShowMaterialDepositHelp,
    showMaterialDepositHelp,
}) => {
    return (
        <>
                <div className={`flex items-center mb-4 ${alignEnd ? 'justify-end' : ''}`}>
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
                    <p className={`text-xs text-gray-400 -mt-3 mb-4 ${alignEnd ? 'text-right' : ''}`}>
                        Ajoute au PDF une mention demandant, à la signature, un acompte couvrant la totalité du matériel du devis.
                        Le client finance les fournitures avant la commande : vous n'avancez pas leur coût.
                    </p>
                )}
                <div className={`flex items-center gap-2 ${alignEnd ? 'justify-end mb-4' : ''}`}>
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
        </>
    );
};

export default QuoteDepositFields;
