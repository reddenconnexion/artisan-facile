import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext';
import { useUserProfile, useInvalidateCache } from './useDataCache';
import { supabase } from '../utils/supabase';
import { trackEvent } from '../utils/analytics';
import {
    EXAMPLE_CLIENT_NAME,
    EXAMPLE_CLIENT_NOTES,
    buildExampleQuote,
    isExampleQuote,
} from '../utils/firstSteps';

/**
 * « Essayer avec un exemple » (voir utils/firstSteps.js) : crée au besoin le
 * client fictif, puis ouvre un devis déjà rempli pour le métier de l'artisan
 * — ou rouvre le brouillon d'exemple déjà commencé.
 *
 * @param {string} source  où le bouton a été cliqué (accueil, liste des devis)
 */
export function useExampleQuote(source) {
    const navigate = useNavigate();
    const { user } = useAuth();
    const { data: profile } = useUserProfile();
    const { invalidateClients } = useInvalidateCache();
    const [busy, setBusy] = useState(false);

    const startExample = useCallback(async () => {
        if (busy || !user) return;
        setBusy(true);
        trackEvent('premiers_pas_devis', { mode: 'exemple', source, trade: profile?.trade || 'inconnu' });
        try {
            // Un seul client d'exemple par compte, et on rouvre le devis
            // d'exemple déjà commencé plutôt que d'en créer un deuxième.
            const { data: existing, error: findError } = await supabase
                .from('clients')
                .select('id')
                .eq('user_id', user.id)
                .eq('name', EXAMPLE_CLIENT_NAME)
                .limit(1);
            if (findError) throw findError;

            let clientId = existing?.[0]?.id;
            if (clientId) {
                const { data: drafts } = await supabase
                    .from('quotes')
                    .select('id, title')
                    .eq('user_id', user.id)
                    .eq('client_id', clientId)
                    .eq('status', 'draft')
                    .order('created_at', { ascending: false })
                    .limit(5);
                const draft = (drafts || []).find(isExampleQuote);
                if (draft) {
                    navigate(`/app/devis/${draft.id}`);
                    return;
                }
            } else {
                const { data: created, error: createError } = await supabase
                    .from('clients')
                    .insert([{ user_id: user.id, name: EXAMPLE_CLIENT_NAME, notes: EXAMPLE_CLIENT_NOTES }])
                    .select('id')
                    .single();
                if (createError) throw createError;
                clientId = created.id;
                invalidateClients();
            }

            navigate('/app/devis/new', {
                state: { client_id: clientId, exampleQuote: buildExampleQuote(profile?.trade) },
            });
        } catch (err) {
            console.error('Example quote failed:', err);
            toast.error("L'exemple n'a pas pu être préparé. Vous pouvez faire un vrai devis directement.");
        } finally {
            setBusy(false);
        }
    }, [busy, user, profile?.trade, source, navigate, invalidateClients]);

    return { startExample, busy };
}
