import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Building2, Search, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../utils/supabase';
import { isCompleteSiret, lookupSiret, normalizeSiret } from '../utils/sireneLookup';
import { useInvalidateCache } from '../hooks/useDataCache';
import { trackEvent } from '../utils/analytics';

/**
 * Mentions légales demandées sur place.
 *
 * Rapport du 19 décembre : 11 alertes « il manque votre SIRET » au moment du
 * PDF, 5 artisans, aucun n'est allé dans les réglages ; le bouton de
 * préremplissage depuis l'annuaire, rangé dans les réglages, n'a jamais
 * servi. Ici tout tient en deux champs, à l'endroit où l'artisan en a
 * besoin : il tape son SIRET, l'annuaire remplit le reste, il enregistre et
 * reprend ce qu'il faisait.
 *
 * Props : open, onClose, profile (company_name, siret, address, city,
 * postal_code), onSaved(fields) appelé après enregistrement, context
 * (« pdf » ou « accueil », pour le suivi).
 */
const LegalMentionsModal = ({ open, onClose, profile, onSaved, context = 'pdf' }) => {
    const { invalidateProfile } = useInvalidateCache();
    const [siret, setSiret] = useState('');
    const [company, setCompany] = useState('');
    const [address, setAddress] = useState({});
    const [lookingUp, setLookingUp] = useState(false);
    const [saving, setSaving] = useState(false);
    const [lookedUp, setLookedUp] = useState(false);

    useEffect(() => {
        if (!open) return;
        setSiret(profile?.siret || '');
        setCompany(profile?.company_name || '');
        setAddress({});
        setLookedUp(false);
        trackEvent('mentions_legales_demandees', { context, company: !!profile?.company_name, siret: !!profile?.siret });
    }, [open, profile?.siret, profile?.company_name, context]);

    if (!open) return null;

    const canLookup = isCompleteSiret(siret);

    const handleLookup = async () => {
        setLookingUp(true);
        try {
            const fields = await lookupSiret(siret);
            if (!fields) {
                toast.info('Aucune entreprise trouvée pour ce SIRET. Saisissez le nom à la main.');
                trackEvent('siret_annuaire_vide', { context });
                return;
            }
            if (fields.company_name && !company.trim()) setCompany(fields.company_name);
            const addr = {};
            if (fields.address && !profile?.address) addr.address = fields.address;
            if (fields.postal_code && !profile?.postal_code) addr.postal_code = fields.postal_code;
            if (fields.city && !profile?.city) addr.city = fields.city;
            setAddress(addr);
            setLookedUp(true);
            trackEvent('siret_annuaire_rempli', { context, fields: Object.keys(fields).length });
        } catch (err) {
            console.error('SIRET lookup failed:', err);
            toast.error("L'annuaire ne répond pas. Saisissez le nom de l'entreprise à la main.");
        } finally {
            setLookingUp(false);
        }
    };

    const handleSave = async () => {
        const cleanSiret = normalizeSiret(siret);
        const cleanCompany = company.trim();
        if (cleanSiret.length !== 14) { toast.error('Le SIRET fait 14 chiffres.'); return; }
        if (!cleanCompany) { toast.error('Indiquez le nom de votre entreprise (ou votre nom pour une micro-entreprise).'); return; }
        setSaving(true);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('Session expirée');
            const fields = { company_name: cleanCompany, siret: cleanSiret, ...address };
            const { error } = await supabase.from('profiles').update(fields).eq('id', user.id);
            if (error) throw error;
            invalidateProfile();
            trackEvent('mentions_legales_enregistrees', { context, from_annuaire: lookedUp });
            toast.success('Mentions légales enregistrées');
            onSaved?.(fields);
            onClose?.();
        } catch (err) {
            console.error('Legal mentions save failed:', err);
            toast.error("Impossible d'enregistrer. Réessayez.");
        } finally {
            setSaving(false);
        }
    };

    return createPortal(
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onClose}>
            <div
                className="w-full sm:max-w-md bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl shadow-xl p-5 sm:p-6"
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-labelledby="legal-mentions-title"
            >
                <div className="flex items-start gap-3">
                    <div className="p-2 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 shrink-0">
                        <Building2 className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                        <h2 id="legal-mentions-title" className="text-base font-semibold text-gray-900 dark:text-white">
                            Vos mentions légales, en trente secondes
                        </h2>
                        <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                            Nom de l'entreprise et SIRET sont obligatoires sur un devis. Tapez votre SIRET, l'annuaire des entreprises remplit le reste.
                        </p>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Fermer" className="text-gray-400 hover:text-gray-600 shrink-0">
                        <X className="w-5 h-5" />
                    </button>
                </div>

                <div className="mt-4 space-y-3">
                    <div>
                        <label htmlFor="legal-siret" className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-1">Numéro SIRET</label>
                        <div className="flex gap-2">
                            <input
                                id="legal-siret"
                                type="text"
                                inputMode="numeric"
                                autoComplete="off"
                                autoFocus
                                placeholder="14 chiffres"
                                value={siret}
                                onChange={(e) => setSiret(e.target.value)}
                                className="flex-1 px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-blue-500 focus:border-blue-500"
                            />
                            <button
                                type="button"
                                onClick={handleLookup}
                                disabled={!canLookup || lookingUp}
                                title="Remplir depuis l'annuaire des entreprises"
                                className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg hover:bg-blue-100 disabled:opacity-50"
                            >
                                {lookingUp ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                                <span className="hidden sm:inline">Annuaire</span>
                            </button>
                        </div>
                    </div>
                    <div>
                        <label htmlFor="legal-company" className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-1">Nom de l'entreprise</label>
                        <input
                            id="legal-company"
                            type="text"
                            placeholder="Ou votre nom, en micro-entreprise"
                            value={company}
                            onChange={(e) => setCompany(e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-blue-500 focus:border-blue-500"
                        />
                    </div>
                    {(address.address || address.city) && (
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                            Adresse trouvée : {[address.address, address.postal_code, address.city].filter(Boolean).join(', ')}. Elle sera enregistrée aussi, modifiable dans votre profil.
                        </p>
                    )}
                </div>

                <div className="mt-5 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                    <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg">
                        Plus tard
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={saving}
                        className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60 inline-flex items-center justify-center gap-2"
                    >
                        {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                        {context === 'pdf' ? 'Enregistrer et continuer' : 'Enregistrer'}
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default LegalMentionsModal;
