import { getFromOfflineCache } from './offlineCache';

/**
 * Options React Query pour afficher tout de suite la dernière copie gardée sur
 * le téléphone. Datée de 0, elle est toujours considérée périmée : les données
 * à jour sont demandées dans la foulée et la remplacent.
 */
export const savedCopy = (cacheKey, enabled) => ({
    initialData: () => (enabled ? getFromOfflineCache(cacheKey)?.data ?? undefined : undefined),
    initialDataUpdatedAt: 0,
});

/** La requête affiche-t-elle encore cette copie, en attendant le serveur ? */
export const isShowingSavedCopy = (query) =>
    query.state.data !== undefined && query.state.dataUpdatedAt === 0;
