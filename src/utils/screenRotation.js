// L'appli installée (Android) garde l'orientation inscrite dans le manifeste
// au moment de l'installation : celles installées avant le passage de
// « portrait » à « any » restent bloquées en portrait tant que le téléphone
// n'a pas régénéré l'appli (plusieurs jours, ou réinstallation).
// On redemande donc la rotation libre au démarrage. Chrome ne l'accepte que
// pour une appli installée (hors plein écran) ; ailleurs — onglet de
// navigateur, iPhone — l'appel est refusé ou absent, sans conséquence.
export function allowScreenRotation(win = window) {
    try {
        const standalone = win.matchMedia?.('(display-mode: standalone)')?.matches
            || win.navigator?.standalone === true;
        const lock = win.screen?.orientation?.lock;
        if (!standalone || typeof lock !== 'function') return Promise.resolve(false);
        return Promise.resolve(lock.call(win.screen.orientation, 'any')).then(() => true, () => false);
    } catch {
        return Promise.resolve(false);
    }
}
