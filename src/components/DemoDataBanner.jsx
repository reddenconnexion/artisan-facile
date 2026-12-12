import { useState } from 'react';
import { FlaskConical, Trash2, X, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext';
import { useClients, useUserProfile, useInvalidateCache } from '../hooks/useDataCache';
import { detectDemoData, removeDemoData } from '../utils/demoCleanup';
import { importTradeLibraryIfEmpty, TRADE_LIBRARY_LABELS } from '../utils/tradeLibrary';
import { trackEvent } from '../utils/analytics';

/**
 * Bandeau « exemples de la démo » : un compte créé après avoir essayé la
 * démo hérite des clients, devis et coordonnées fictifs. Un geste pour
 * tout retirer, au lieu de supprimer ligne par ligne (ou de laisser le
 * SIRET fictif partir sur un vrai devis).
 */
const DemoDataBanner = () => {
    const { user } = useAuth();
    const { data: clients = [] } = useClients();
    const { data: profile } = useUserProfile();
    const { invalidateClients, invalidateQuotes, invalidatePriceLibrary, invalidateProfile } = useInvalidateCache();
    const [busy, setBusy] = useState(false);
    const [dismissed, setDismissed] = useState(false);

    if (!user || user.is_anonymous || dismissed) return null;

    const detected = detectDemoData({ clients, profile });
    if (!detected.hasAny) return null;

    const parts = [];
    if (detected.clients.length > 0) parts.push(`${detected.clients.length} client${detected.clients.length > 1 ? 's' : ''} fictif${detected.clients.length > 1 ? 's' : ''} et leurs devis`);
    if (detected.profileFields.length > 0) parts.push('les coordonnées fictives du profil (Électricité Moreau, SIRET et IBAN de la démo)');

    const handleRemove = async () => {
        setBusy(true);
        try {
            const result = await removeDemoData(user.id);
            // Les références fictives de la démo retirées, la bibliothèque est
            // souvent vide : on charge celle du métier, comme à une inscription
            // directe.
            const trade = profile?.trade || user.user_metadata?.job_type;
            let library = { status: 'no_library', count: 0 };
            try {
                library = await importTradeLibraryIfEmpty(user.id, trade);
            } catch (libraryError) {
                console.error('Trade library import failed:', libraryError);
            }
            trackEvent('demo_nettoyee', {
                clients: result.clientsDeleted,
                quotes: result.quotesDeleted,
                profile_fields: result.profileFieldsReset.length,
                bibliotheque: library.count,
            });
            invalidateClients();
            invalidateQuotes();
            invalidatePriceLibrary();
            invalidateProfile();
            toast.success('Exemples de la démo supprimés', {
                description: library.status === 'imported'
                    ? `Vous repartez de zéro, avec la bibliothèque ${TRADE_LIBRARY_LABELS[trade] || trade} : ${library.count} prix prêts à l'emploi.`
                    : 'Vous repartez de zéro, avec vos vraies données.',
            });
            setDismissed(true);
        } catch (err) {
            console.error('Demo cleanup failed:', err);
            toast.error("La suppression n'a pas abouti. Réessayez dans un instant.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="bg-violet-50 dark:bg-violet-900/20 border border-violet-200 dark:border-violet-800 rounded-2xl p-4 flex items-start gap-3">
            <div className="p-1.5 bg-violet-100 dark:bg-violet-900/40 rounded-full text-violet-600 shrink-0">
                <FlaskConical className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
                <h3 className="text-sm font-semibold text-violet-900 dark:text-violet-200">
                    Des exemples de la démo sont encore dans votre compte
                </h3>
                <p className="text-sm text-violet-800 dark:text-violet-300 mt-1">
                    Il reste {parts.join(' ainsi que ')}. Ces données ne sont pas les vôtres :
                    retirez-les avant d'envoyer un vrai devis.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                    <button
                        type="button"
                        onClick={handleRemove}
                        disabled={busy}
                        className="inline-flex items-center gap-2 px-3 py-1.5 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-60 rounded-lg transition-colors"
                    >
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                        {busy ? 'Suppression…' : 'Supprimer les exemples de la démo'}
                    </button>
                    <button
                        type="button"
                        onClick={() => { trackEvent('demo_nettoyage_ignore'); setDismissed(true); }}
                        className="px-3 py-1.5 text-sm font-semibold text-violet-800 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-900/30 rounded-lg transition-colors"
                    >
                        Plus tard
                    </button>
                </div>
            </div>
            <button type="button" onClick={() => setDismissed(true)} aria-label="Fermer" className="text-violet-400 hover:text-violet-700 shrink-0">
                <X className="w-4 h-4" />
            </button>
        </div>
    );
};

export default DemoDataBanner;
