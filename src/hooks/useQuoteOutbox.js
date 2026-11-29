import { useCallback, useEffect, useState } from 'react';
import { QUOTE_OUTBOX_EVENT, QUOTES_SYNCED_EVENT, pendingQuotes } from '../utils/quoteOutbox';

/** Devis en attente d'enregistrement (saisis sans réseau), tenus à jour. */
export function useQuoteOutbox() {
    const [items, setItems] = useState([]);

    const refresh = useCallback(async () => {
        try {
            setItems(await pendingQuotes());
        } catch {
            setItems([]);
        }
    }, []);

    useEffect(() => {
        window.addEventListener(QUOTE_OUTBOX_EVENT, refresh);
        window.addEventListener(QUOTES_SYNCED_EVENT, refresh);
        const first = setTimeout(refresh, 0);
        return () => {
            clearTimeout(first);
            window.removeEventListener(QUOTE_OUTBOX_EVENT, refresh);
            window.removeEventListener(QUOTES_SYNCED_EVENT, refresh);
        };
    }, [refresh]);

    return { items, count: items.length, refresh };
}
