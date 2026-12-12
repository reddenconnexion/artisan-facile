import { supabase } from './supabase';
import { JOB_LIBRARIES } from '../constants/jobLibraries';

export const TRADE_LIBRARY_LABELS = {
    electricien: 'Électricien', plombier: 'Plombier', peintre: 'Peintre',
    macon: 'Maçon', menuisier: 'Menuisier', paysagiste: 'Paysagiste',
    chauffagiste: 'Chauffagiste', carreleur: 'Carreleur', plaquiste: 'Plaquiste',
    charpentier: 'Charpentier', multiservice: 'Multi-service',
};

/**
 * Charge la bibliothèque de prix de départ du métier, seulement si celle de
 * l'artisan est vide : on n'ajoute jamais de références à une bibliothèque
 * qu'il a déjà commencée.
 *
 * Sert à l'inscription (Layout) et après le nettoyage des exemples de la
 * démo : les 12 références fictives retirées, un visiteur inscrit depuis la
 * démo se retrouvait sans aucun prix, la vérification de l'inscription ayant
 * déjà eu lieu tant que les exemples étaient là.
 *
 * @returns {Promise<{ status: 'imported' | 'not_empty' | 'no_library' | 'error', count: number }>}
 */
export const importTradeLibraryIfEmpty = async (userId, trade) => {
    const items = JOB_LIBRARIES[trade];
    if (!userId || !items) return { status: 'no_library', count: 0 };

    const { count, error } = await supabase
        .from('price_library')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId);
    if (error) return { status: 'error', count: 0 };
    if (count > 0) return { status: 'not_empty', count: 0 };

    const { error: insertError } = await supabase
        .from('price_library')
        .insert(items.map((item) => ({ ...item, user_id: userId })));
    if (insertError) return { status: 'error', count: 0 };
    return { status: 'imported', count: items.length };
};
