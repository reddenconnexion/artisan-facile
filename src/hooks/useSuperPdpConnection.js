// État de la connexion SUPER PDP de l'artisan (sans aucun secret), partagé
// entre les écrans pour ne pas relire la base à chaque facture affichée.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';

let cache = null;
let loaded = false;
let inflight = null;
const listeners = new Set();

async function load() {
    if (!inflight) {
        inflight = supabase.rpc('get_my_superpdp_connection')
            .then(({ data, error }) => {
                cache = error ? null : (data ?? null);
                loaded = true;
                return cache;
            })
            .catch(() => null)
            .finally(() => { inflight = null; });
    }
    const value = await inflight;
    listeners.forEach((fn) => fn(value));
    return value;
}

export function useSuperPdpConnection() {
    const [connection, setConnection] = useState(cache);
    const [loading, setLoading] = useState(!loaded);

    useEffect(() => {
        const fn = (v) => { setConnection(v); setLoading(false); };
        listeners.add(fn);
        if (!loaded) load();
        return () => listeners.delete(fn);
    }, []);

    const refresh = useCallback(() => load(), []);
    const connected = connection?.status === 'active';
    return { connection, connected, loading, refresh };
}
