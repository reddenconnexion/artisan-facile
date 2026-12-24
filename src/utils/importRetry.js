const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Charge un module à la demande, avec deux nouveaux essais : sur un réseau
 * faible, le premier téléchargement échoue souvent.
 */
export const importRetry = async (importFn, delays = [800, 2500]) => {
    for (const delay of delays) {
        try {
            return await importFn();
        } catch {
            await wait(delay);
        }
    }
    return importFn();
};
