import { useCallback, useEffect, useRef, useState } from 'react';
import { OUTBOX_EVENT, pendingPhotos } from '../utils/photoOutbox';
import { storagePathFromUrl } from '../utils/storagePhoto';

/**
 * Photos encore sur le téléphone, en attente d'envoi. Leur adresse publique ne
 * répond pas encore : `srcOf(url)` donne la copie locale tant qu'elles ne sont
 * pas parties, puis l'adresse publique. `isQueued(path)` : encore en attente ?
 */
export function useQueuedPhotos() {
    // null = file pas encore lue
    const [urls, setUrls] = useState(null);
    const urlsRef = useRef(new Map());

    useEffect(() => {
        let cancelled = false;
        const refresh = async () => {
            let items = [];
            try {
                items = await pendingPhotos();
            } catch {
                // Pas d'IndexedDB (navigation privée) : rien n'est en attente.
            }
            if (cancelled) return;
            const previous = urlsRef.current;
            const next = new Map(items.map((i) => [i.path, previous.get(i.path) || URL.createObjectURL(i.blob)]));
            urlsRef.current = next;
            setUrls(next);
            previous.forEach((url, path) => { if (!next.has(path)) URL.revokeObjectURL(url); });
        };
        window.addEventListener(OUTBOX_EVENT, refresh);
        refresh();
        return () => {
            cancelled = true;
            window.removeEventListener(OUTBOX_EVENT, refresh);
            urlsRef.current.forEach((url) => URL.revokeObjectURL(url));
            urlsRef.current = new Map();
        };
    }, []);

    const srcOf = useCallback((url) => {
        const path = storagePathFromUrl(url);
        if (!path) return url;
        return urls ? urls.get(path) || url : undefined;
    }, [urls]);
    const isQueued = useCallback((path) => !!path && !!urls?.has(path), [urls]);

    return { srcOf, isQueued };
}
