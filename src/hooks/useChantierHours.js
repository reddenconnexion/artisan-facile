import { useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';
import { chantierHours, chantierRootId } from '../utils/timeTracking';

const FIELDS = 'id, type, status, items, parent_quote_id, amendment_details, planned_hours';

/**
 * Heures prévues et déjà pointées du chantier d'un devis (ou d'un avenant),
 * avenants compris. Null tant qu'elles sont inconnues (chargement, hors ligne).
 * @returns {{ estimated:number, spent:number }|null}
 */
export const useChantierHours = (quoteId, refreshKey, running) => {
    const [state, setState] = useState({ quoteId: null, hours: null });

    useEffect(() => {
        if (!quoteId) return;
        let active = true;
        (async () => {
            const { data: doc } = await supabase.from('quotes').select(FIELDS).eq('id', quoteId).maybeSingle();
            if (!active || !doc) return;
            const rootId = chantierRootId(doc);
            const { data: docs } = await supabase.from('quotes').select(FIELDS)
                .or(`id.eq.${rootId},parent_quote_id.eq.${rootId}`);
            if (!active || !docs?.length) return;
            const { data: tracking } = await supabase.from('task_tracking')
                .select('quote_id, hours_spent')
                .in('quote_id', docs.map(d => d.id));
            if (!active || !tracking) return;
            const spentByQuote = {};
            for (const t of tracking) {
                spentByQuote[t.quote_id] = (spentByQuote[t.quote_id] || 0) + (Number(t.hours_spent) || 0);
            }
            setState({ quoteId, hours: chantierHours(docs, spentByQuote).get(Number(rootId)) || null });
        })();
        return () => { active = false; };
    }, [quoteId, refreshKey, running]);

    return state.quoteId === quoteId ? state.hours : null;
};
