import ClientSelector from '../../components/ClientSelector';
import { Input, Field } from '../../components/ui';
import QuoteStatusField from './QuoteStatusField';
import { PAYMENT_METHODS } from '../../constants/paymentMethods';
import { ChantierTypeField, InterventionAddressFields, QuoteDateFields, SignatureVatOptions, WorkObjectField } from './QuoteSecondaryFields';

/**
 * En-tête du devis : client, titre, objet des travaux, dates, statut,
 * règlement, options avancées et adresse d'intervention.
 *
 * `compact` (devis encore en brouillon) : client et titre seulement, le reste
 * est rangé dans « Plus d'options » (QuoteMoreOptions).
 */
const QuoteHeaderFields = ({
    canHaveWorkObject,
    clients,
    clientsLoaded = false,
    compact = false,
    diffAddress,
    followUpSteps,
    formData,
    handleClientChange,
    handleMarkAsFollowedUp,
    id,
    isCreditNote,
    isLocked,
    markingFollowUp,
    navigate,
    onCreateClient,
    onMarkPaid,
    otpTouchedRef,
    setDiffAddress,
    setFormData,
    setShowAdvancedQuoteOptions,
    setShowSpecialStatuses,
    setShowViewHistory,
    setWorkObjectOpen,
    showAdvancedQuoteOptions,
    showSpecialStatuses,
    showWorkObject,
    total,
    viewCount,
}) => {
    return (
        <div id="devis-step-client" className={`grid grid-cols-1 md:grid-cols-2 ${compact ? 'gap-x-8 gap-y-4' : 'gap-8'}`}>
            {/* Allégé : client et titre côte à côte sur grand écran. */}
            <div className={compact ? 'contents' : ''}>
                <div>
                    <div className="flex justify-between items-center mb-1">
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Client</label>
                        {formData.client_id && (
                            <button
                                type="button"
                                onClick={() => navigate(`/app/clients/${formData.client_id}`)}
                                className="text-xs text-blue-600 hover:text-blue-800 hover:underline"
                            >
                                Voir la fiche client
                            </button>
                        )}
                    </div>
                    <div className={compact ? '' : 'mb-4'}>
                        <ClientSelector
                            clients={clients}
                            selectedClientId={formData.client_id}
                            onChange={handleClientChange}
                            onCreateNew={onCreateClient}
                            noClientsYet={clientsLoaded && clients.length === 0}
                            disabled={isLocked}
                        />
                    </div>
                </div>

                <Field
                    className="mb-1"
                    label="Titre du devis"
                    hint={compact
                        ? (formData.title ? undefined : 'Laissez vide : la première ligne servira de titre.')
                        : "Nom court du projet : il sert aussi de nom de dossier et d'intitulé dans les emails au client."}
                >
                    <Input
                        id="devis-title"
                        type="text"
                        className="disabled:bg-gray-100 disabled:text-gray-500"
                        placeholder="Ex: Rénovation Salle de Bain"
                        value={formData.title}
                        onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                        disabled={isLocked}
                    />
                </Field>

                {showWorkObject && (
                    <div className={compact ? 'md:col-span-2' : 'mt-3'}>
                        <WorkObjectField formData={formData} isLocked={isLocked} setFormData={setFormData} />
                    </div>
                )}

                {!compact && canHaveWorkObject && !showWorkObject && !isLocked && (
                    <button
                        type="button"
                        onClick={() => setWorkObjectOpen(true)}
                        className="mt-2 text-xs text-blue-600 hover:text-blue-800 hover:underline"
                    >
                        + Décrire l'objet des travaux
                    </button>
                )}


            </div>
            {!compact && (
                <QuoteDateFields
                    formData={formData}
                    isCreditNote={isCreditNote}
                    isLocked={isLocked}
                    setFormData={setFormData}
                />
            )}
            {!compact && formData.type === 'quote' && (
                <ChantierTypeField formData={formData} setFormData={setFormData} />
            )}
            {!compact && (
                <QuoteStatusField
                    followUpSteps={followUpSteps}
                    formData={formData}
                    handleMarkAsFollowedUp={handleMarkAsFollowedUp}
                    id={id}
                    isCreditNote={isCreditNote}
                    markingFollowUp={markingFollowUp}
                    onMarkPaid={isCreditNote ? undefined : onMarkPaid}
                    setFormData={setFormData}
                    setShowSpecialStatuses={setShowSpecialStatuses}
                    setShowViewHistory={setShowViewHistory}
                    showSpecialStatuses={showSpecialStatuses}
                    viewCount={viewCount}
                />
            )}
            {/* Mode de règlement - visible quand statut = Payé */}
            {formData.status === 'paid' && (
                <>
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Mode de règlement</label>
                        <select
                            className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-ios focus:border-ios dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500"
                            value={formData.payment_method}
                            onChange={(e) => setFormData({ ...formData, payment_method: e.target.value })}
                        >
                            <option value="">-- Sélectionner --</option>
                            {PAYMENT_METHODS.map(({ id: methodId, label }) => (
                                <option key={methodId} value={methodId}>{label}</option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Date d'encaissement</label>
                        <input
                            type="date"
                            className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-ios focus:border-ios dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500"
                            value={formData.paid_at}
                            onChange={(e) => setFormData({ ...formData, paid_at: e.target.value })}
                        />
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Obligatoire pour le livre de recettes</p>
                    </div>
                </>
            )}
            {/* Options avancées (Factur-X, TVA, OTP) */}
            {!compact && (
                <div className="border-t border-gray-100 dark:border-gray-800 pt-3 mt-1">
                    <button
                        type="button"
                        onClick={() => setShowAdvancedQuoteOptions(v => !v)}
                        className="flex items-center gap-1.5 text-xs font-medium text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                    >
                        <svg className={`w-3.5 h-3.5 transition-transform ${showAdvancedQuoteOptions ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                        Options avancées
                    </button>
                    {showAdvancedQuoteOptions && (
                        <div className="mt-3">
                            <SignatureVatOptions
                                formData={formData}
                                isLocked={isLocked}
                                otpTouchedRef={otpTouchedRef}
                                setFormData={setFormData}
                                total={total}
                            />
                        </div>
                    )}
                </div>
            )}

            {!compact && (
                <div className="md:col-span-2 border-t border-gray-100 dark:border-gray-800 pt-4 mt-2">
                    <InterventionAddressFields
                        diffAddress={diffAddress}
                        formData={formData}
                        isLocked={isLocked}
                        setDiffAddress={setDiffAddress}
                        setFormData={setFormData}
                    />
                </div>
            )}
        </div>
    );
};

export default QuoteHeaderFields;
