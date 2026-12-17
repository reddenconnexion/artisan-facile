import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../utils/supabase';
import { trackEvent } from '../utils/analytics';
import { countRealDocuments, isFirstStepsCandidate } from '../utils/firstSteps';

const STORAGE_PREFIX = 'first_steps_done_';
const CHANGE_EVENT = 'first-steps-change';

const readDone = (key) => {
    try { return !!localStorage.getItem(key); }
    catch { return false; }
};

/**
 * Mode « premiers pas » (voir utils/firstSteps.js) : actif pour un compte créé
 * depuis FIRST_STEPS_SINCE, tant qu'il n'a aucun vrai devis ni facture et
 * qu'il n'a pas demandé à tout voir. Le menu (Layout) et l'accueil
 * (Dashboard) lisent le même état ; « Afficher toutes les fonctions » dans
 * l'un met l'autre à jour.
 */
export function useFirstSteps() {
    const { user } = useAuth();
    const { pathname } = useLocation();
    // Le brouillon s'enregistre tout seul pendant la saisie : on ne quitte
    // pas les premiers pas (menu et boutons qui changent) au milieu du
    // premier devis, seulement en sortant du formulaire.
    const onQuoteForm = /^\/app\/devis\/[^/]+/.test(pathname);
    const storageKey = `${STORAGE_PREFIX}${user?.id || 'anon'}`;
    const subscribe = useCallback((onChange) => {
        window.addEventListener(CHANGE_EVENT, onChange);
        window.addEventListener('storage', onChange);
        return () => {
            window.removeEventListener(CHANGE_EVENT, onChange);
            window.removeEventListener('storage', onChange);
        };
    }, []);
    const done = useSyncExternalStore(subscribe, () => readDone(storageKey), () => false);

    const candidate = isFirstStepsCandidate(user) && !done;

    // Rangée sous ['quotes', user.id] : les invalidations existantes (temps
    // réel, enregistrement d'un devis) la rafraîchissent aussi.
    const { data: documents, isError } = useQuery({
        queryKey: ['quotes', user?.id, 'first-steps'],
        enabled: candidate,
        queryFn: async () => {
            const { data, error } = await supabase
                .from('quotes')
                .select('id, title')
                .eq('user_id', user.id)
                .limit(20);
            if (error) throw error;
            return data || [];
        },
    });

    const markDone = useCallback((reason) => {
        try { localStorage.setItem(storageKey, reason); }
        catch { /* stockage indisponible : le mode se recalcule à chaque visite */ }
        window.dispatchEvent(new Event(CHANGE_EVENT));
    }, [storageKey]);

    const hasRealDocument = documents ? countRealDocuments(documents) > 0 : false;

    // Premier vrai devis enregistré : on quitte les premiers pas pour de bon.
    useEffect(() => {
        if (candidate && hasRealDocument && !onQuoteForm) {
            trackEvent('premiers_pas_termines');
            markDone('first_document');
        }
    }, [candidate, hasRealDocument, onQuoteForm, markDone]);

    const showAll = useCallback(() => {
        trackEvent('premiers_pas_tout_afficher');
        markDone('show_all');
    }, [markDone]);

    // Pendant le chargement, on reste en mode simple (cas le plus probable
    // pour un compte récent) ; en cas d'erreur, on n'enlève rien.
    const active = candidate && !isError && (!hasRealDocument || onQuoteForm);

    return { active, showAll };
}
