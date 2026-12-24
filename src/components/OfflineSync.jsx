import { useCallback, useEffect, useRef, useState } from 'react';
import { CloudOff, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { OUTBOX_EVENT, PHOTOS_SYNCED_EVENT, flushPhotoOutbox, pendingPhotos } from '../utils/photoOutbox';
import { isNetworkError } from '../utils/offlineSave';
import { flushQuoteOutbox } from '../utils/quoteOutbox';
import { useQuoteOutbox } from '../hooks/useQuoteOutbox';
import { useInvalidateCache } from '../hooks/useDataCache';
import { loadAgendaEvents } from '../utils/agendaEvents';

const RETRY_MS = 60 * 1000;

/**
 * Travail en zone blanche, côté synchronisation :
 * - enregistre en base les devis saisis sans réseau, puis envoie les photos
 *   qui n'ont pas pu partir, dès que le réseau revient (et à l'ouverture de l'app,
 *   et toutes les minutes tant qu'il en reste) ;
 * - garde une copie fraîche de l'agenda sur le téléphone à chaque ouverture en
 *   ligne, pour que l'agenda du jour reste consultable sur le chantier ;
 * - affiche combien de photos attendent l'envoi.
 */
const OfflineSync = () => {
    const { user } = useAuth();
    const isOnline = useNetworkStatus();
    const [pending, setPending] = useState(0);
    const [syncing, setSyncing] = useState(false);
    const { count: pendingQuoteCount } = useQuoteOutbox();
    const { invalidateQuotes } = useInvalidateCache();

    const refreshCount = useCallback(async () => {
        try {
            setPending((await pendingPhotos()).length);
        } catch {
            setPending(0);
        }
    }, []);

    const sync = useCallback(async () => {
        if (!user || !navigator.onLine) return;
        setSyncing(true);
        try {
            // Devis d'abord : une photo peut se rattacher à un devis tout
            // juste créé.
            try {
                const quotes = await flushQuoteOutbox();
                if (quotes.sent.length > 0) {
                    const n = quotes.sent.length;
                    toast.success(n > 1
                        ? `${n} devis saisis hors connexion viennent d'être enregistrés`
                        : `Le devis « ${quotes.sent[0].item.title || 'sans titre'} » saisi hors connexion vient d'être enregistré`);
                    invalidateQuotes();
                }
                if (quotes.error && quotes.remaining > 0) {
                    console.error('Quote outbox flush:', quotes.error);
                    toast.error(`${quotes.remaining} devis en attente n'${quotes.remaining > 1 ? 'ont' : 'a'} pas pu être enregistré${quotes.remaining > 1 ? 's' : ''} : ${quotes.error.message}`, { id: 'quote-outbox-error' });
                }
            } catch (err) {
                console.error('Quote outbox unavailable:', err);
            }

            const { sent, remaining, error } = await flushPhotoOutbox();
            if (sent > 0) {
                toast.success(`${sent} photo${sent > 1 ? 's' : ''} en attente envoyée${sent > 1 ? 's' : ''}`);
            }
            // Réseau encore trop faible : la pastille suffit, on réessaie seul.
            if (error && remaining > 0 && !isNetworkError(error)) {
                console.error('Photo outbox flush:', error);
                toast.error(`${remaining} photo${remaining > 1 ? 's' : ''} en attente n'${remaining > 1 ? 'ont' : 'a'} pas pu être envoyée${remaining > 1 ? 's' : ''} : ${error.message}`, { id: 'photo-outbox-error' });
            }
        } catch (err) {
            console.error('Photo outbox unavailable:', err);
        } finally {
            setSyncing(false);
            refreshCount();
        }
    }, [user, refreshCount, invalidateQuotes]);

    useEffect(() => {
        const onChange = () => refreshCount();
        window.addEventListener(OUTBOX_EVENT, onChange);
        window.addEventListener(PHOTOS_SYNCED_EVENT, onChange);
        refreshCount();
        return () => {
            window.removeEventListener(OUTBOX_EVENT, onChange);
            window.removeEventListener(PHOTOS_SYNCED_EVENT, onChange);
        };
    }, [refreshCount]);

    // Ouverture de l'app et retour du réseau — et seulement là : l'effet ne
    // dépend pas de `sync` (lue via une ref), sinon une fonction recréée à
    // chaque rendu le relançait en boucle et saturait le réseau.
    const syncRef = useRef(sync);
    syncRef.current = sync;
    const userId = user?.id;
    useEffect(() => {
        if (!userId || !isOnline) return;
        syncRef.current();
        loadAgendaEvents(userId).catch(() => {});
    }, [userId, isOnline]);

    // Nouvel essai régulier tant que des photos attendent (ex. réseau revenu
    // sans que le navigateur ne le signale).
    useEffect(() => {
        if (!user || !isOnline || (pending === 0 && pendingQuoteCount === 0)) return;
        const t = setInterval(sync, RETRY_MS);
        // Téléphone ressorti de la poche : on n'attend pas la minute suivante.
        const onVisible = () => { if (document.visibilityState === 'visible') sync(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            clearInterval(t);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [user, isOnline, pending, pendingQuoteCount, sync]);

    if (pending === 0 && pendingQuoteCount === 0) return null;

    const parts = [
        pendingQuoteCount > 0 && `${pendingQuoteCount} devis à enregistrer`,
        pending > 0 && `${pending} photo${pending > 1 ? 's' : ''} à envoyer`,
    ].filter(Boolean);

    return (
        <div
            role="status"
            className="fixed bottom-24 phone-rail:bottom-[4.5rem] left-4 phone-rail:left-[calc(var(--phone-rail)+1rem)] z-50 flex items-center gap-2 rounded-full bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white shadow-lg nav:bottom-4"
        >
            {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudOff className="h-3.5 w-3.5" />}
            {parts.join(' · ')}{isOnline ? '' : ' — en attente du réseau'}
        </div>
    );
};

export default OfflineSync;
