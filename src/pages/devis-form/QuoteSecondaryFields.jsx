import { Info } from 'lucide-react';
import { Input, Field } from '../../components/ui';
import { WORK_OBJECT_MAX_CHARS, workObjectLength } from '../../utils/workObject';
import { autoGrow } from './quoteHelpers';
import { CHANTIER_TYPES, chantierTypeOrDefault } from '../../utils/timeTracking';

/**
 * Champs secondaires du devis. Affichés dans l'en-tête d'un document complet
 * (QuoteHeaderFields), ou rangés dans « Plus d'options » tant que le devis est
 * un brouillon (QuoteMoreOptions).
 */

/** Objet des travaux : le périmètre du devis en quelques phrases. */
export const WorkObjectField = ({ formData, isLocked, setFormData }) => {
    return (
        <Field
            className="mb-1"
            label="Objet des travaux (facultatif)"
            hint={workObjectLength(formData.work_object) <= WORK_OBJECT_MAX_CHARS
                ? `Le périmètre en quelques phrases : ce qui est compris, ce qui ne l'est pas, les constats qui fixent le prix. ${workObjectLength(formData.work_object)}/${WORK_OBJECT_MAX_CHARS} caractères.`
                : undefined}
            error={workObjectLength(formData.work_object) > WORK_OBJECT_MAX_CHARS
                ? `${workObjectLength(formData.work_object)}/${WORK_OBJECT_MAX_CHARS} caractères : le texte sera tronqué sur le devis pour ne pas repousser le tableau des prestations.`
                : undefined}
        >
            <Input
                as="textarea"
                rows={3}
                className="disabled:bg-gray-100 disabled:text-gray-500"
                placeholder="Ex : Fourniture et pose d'un interphone vidéo au portail piéton, avec report d'appel sur deux moniteurs. Comprend la liaison enterrée et le circuit d'alimentation dédié. Cheminement entre les deux postes constaté inférieur à 30 m."
                value={formData.work_object}
                onChange={(e) => {
                    setFormData({ ...formData, work_object: e.target.value });
                    // Déplie le champ au fil de la saisie pour tout afficher.
                    autoGrow(e.target);
                }}
                onFocus={(e) => autoGrow(e.target)}
                disabled={isLocked}
            />
        </Field>
    );
};

/** Date d'émission et validité. */
export const QuoteDateFields = ({ formData, isCreditNote, isLocked, setFormData }) => {
    return (
        <div className="grid grid-cols-2 gap-4">
            <Field label="Date d'émission">
                <Input
                    type="date"
                    className="disabled:bg-gray-100 disabled:text-gray-500"
                    value={formData.date}
                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                    disabled={isLocked}
                />
            </Field>
            {formData.type !== 'invoice' && !isCreditNote && (
                <Field label="Validité jusqu'au">
                    <Input
                        type="date"
                        className="disabled:bg-gray-100 disabled:text-gray-500"
                        value={formData.valid_until}
                        onChange={(e) => setFormData({ ...formData, valid_until: e.target.value })}
                        disabled={isLocked}
                    />
                </Field>
            )}
        </div>
    );
};

/**
 * Type de chantier : donnée interne (coefficients correcteurs des heures),
 * jamais affichée au client — modifiable même verrouillé. Un avenant hérite du
 * type de son devis initial.
 */
export const ChantierTypeField = ({ formData, setFormData }) => {
    return (
        <Field
            label="Type de chantier"
            htmlFor="devis-chantier-type"
            hint="Usage interne, invisible pour le client : sert à calculer vos coefficients d'heures par type de chantier."
        >
            <select
                id="devis-chantier-type"
                className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-ios focus:border-ios dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                value={chantierTypeOrDefault(formData.chantier_type)}
                onChange={(e) => setFormData({ ...formData, chantier_type: e.target.value })}
            >
                {CHANTIER_TYPES.map(t => (
                    <option key={t.id} value={t.id}>{t.label}</option>
                ))}
            </select>
        </Field>
    );
};

/** TVA sur les débits et vérification par email (OTP) à la signature. */
export const SignatureVatOptions = ({ formData, isLocked, otpTouchedRef, setFormData, total }) => {
    return (
        <div className="space-y-3">
            <div>
                <div className="flex items-center gap-2 mt-2">
                    <input
                        type="checkbox"
                        id="vat_on_debits"
                        className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-ios disabled:opacity-50 dark:border-gray-700 bg-white dark:bg-gray-800 placeholder-gray-400 dark:placeholder-gray-500"
                        checked={formData.vat_on_debits}
                        onChange={(e) => setFormData({ ...formData, vat_on_debits: e.target.checked })}
                        disabled={isLocked}
                    />
                    <label htmlFor="vat_on_debits" className="text-sm text-gray-700 dark:text-gray-300">
                        Option TVA sur les débits
                    </label>
                </div>
                <div className="mt-2">
                    <div className="flex items-center gap-2">
                        <input
                            type="checkbox"
                            id="require_otp"
                            className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-ios disabled:opacity-50 dark:border-gray-700 bg-white dark:bg-gray-800 placeholder-gray-400 dark:placeholder-gray-500"
                            checked={formData.require_otp}
                            onChange={(e) => {
                                otpTouchedRef.current = true;
                                setFormData({ ...formData, require_otp: e.target.checked });
                            }}
                            disabled={isLocked}
                        />
                        <label htmlFor="require_otp" className="text-sm text-gray-700 dark:text-gray-300">
                            Exiger la vérification par email (OTP) pour signer
                        </label>
                    </div>
                    {total >= 3000 && !formData.require_otp && (
                        <div className="mt-2 ml-6 flex items-start gap-2 p-2.5 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 rounded-lg text-xs text-amber-800 dark:text-amber-400">
                            <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                            <div>
                                <span className="font-semibold">Recommandé pour ce montant.</span>{' '}
                                Au-delà de 3 000 €, activer l'OTP renforce la valeur juridique de la signature
                                en cas de contestation (identification du signataire par email).
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

/** Adresse d'intervention différente de celle du client. */
export const InterventionAddressFields = ({ diffAddress, formData, isLocked, setDiffAddress, setFormData }) => {
    return (
        <div>
            <div className="flex items-center mb-2">
                <input
                    type="checkbox"
                    id="diffAddress"
                    checked={diffAddress}
                    onChange={(e) => setDiffAddress(e.target.checked)}
                    className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-ios disabled:opacity-50 dark:border-gray-700 bg-white dark:bg-gray-800 placeholder-gray-400 dark:placeholder-gray-500"
                    disabled={isLocked}
                />
                <label htmlFor="diffAddress" className="ml-2 text-sm text-gray-700 dark:text-gray-300 font-medium">
                    Adresse d'intervention différente (ex: locataire, chantier secondaire)
                </label>
            </div>
            {diffAddress && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-gray-50 dark:bg-gray-800 dark:bg-gray-700/50 rounded-lg border border-gray-100 dark:border-gray-800 dark:border-gray-700 mt-2">
                    <div className="md:col-span-2">
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                            Adresse du chantier
                        </label>
                        <input
                            type="text"
                            value={formData.intervention_address}
                            onChange={(e) => setFormData({ ...formData, intervention_address: e.target.value })}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-ios focus:border-ios disabled:bg-gray-100 disabled:text-gray-500 placeholder-gray-400 dark:placeholder-gray-500"
                            placeholder="12 rue des Fleurs"
                            disabled={isLocked}
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                            Code Postal
                        </label>
                        <input
                            type="text"
                            value={formData.intervention_postal_code}
                            onChange={(e) => setFormData({ ...formData, intervention_postal_code: e.target.value })}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-ios focus:border-ios disabled:bg-gray-100 disabled:text-gray-500 placeholder-gray-400 dark:placeholder-gray-500"
                            placeholder="75001"
                            disabled={isLocked}
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                            Ville
                        </label>
                        <input
                            type="text"
                            value={formData.intervention_city}
                            onChange={(e) => setFormData({ ...formData, intervention_city: e.target.value })}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-ios focus:border-ios disabled:bg-gray-100 disabled:text-gray-500 placeholder-gray-400 dark:placeholder-gray-500"
                            placeholder="Paris"
                            disabled={isLocked}
                        />
                    </div>
                </div>
            )}
        </div>
    );
};
