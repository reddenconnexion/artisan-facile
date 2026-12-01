import React, { createContext, useContext } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'

// Contexte PWA partagé : un SEUL enregistrement du service worker, dont l'état
// (needRefresh / offlineReady) et l'action de mise à jour sont exposés à toute
// l'app. Permet d'afficher le bandeau ET le bouton « Mettre à jour » du profil
// uniquement quand une nouvelle version est réellement en attente.
//
// Sans vérification périodique, le service worker ne cherche une nouvelle version
// qu'au chargement initial : les utilisateurs qui gardent l'app ouverte (PWA
// installée, onglet épinglé) restent bloqués sur une version en cache. On vérifie
// donc au retour au premier plan (throttlé) et toutes les heures.
const SW_CHECK_INTERVAL_MS = 60 * 60 * 1000
const SW_CHECK_MIN_GAP_MS = 5 * 60 * 1000

// Si une nouvelle version attend déjà au démarrage de l'app (déployée pendant
// que l'app était fermée), on l'applique tout de suite au lieu d'afficher le
// bandeau : l'utilisateur n'a encore rien saisi, un rechargement immédiat est
// sans risque. Le site étant mis en ligne plusieurs fois par jour, le bandeau
// réapparaissait sinon à presque chaque ouverture. Garde-fou anti-boucle : une
// seule tentative automatique par fenêtre de AUTO_APPLY_GUARD_MS.
const AUTO_APPLY_KEY = 'pwa-auto-update-at'
const AUTO_APPLY_GUARD_MS = 60 * 1000
// Bandeau fermé par l'utilisateur : on ne le réaffiche plus pendant la session
// (la mise à jour s'appliquera seule à la prochaine ouverture).
const DISMISSED_KEY = 'pwa-update-dismissed'

const readSession = (key) => {
    try { return sessionStorage.getItem(key) } catch { return null }
}
const writeSession = (key, value) => {
    try { sessionStorage.setItem(key, value) } catch { /* stockage indisponible */ }
}

const canAutoApply = () => {
    const last = Number(readSession(AUTO_APPLY_KEY) || 0)
    return Date.now() - last > AUTO_APPLY_GUARD_MS
}

// Active le worker en attente et recharge quand il prend le contrôle (avec un
// filet de sécurité si l'événement controllerchange n'arrive pas, ex. Safari).
const activateWaitingWorker = (registration) => {
    const waiting = registration?.waiting
    if (!waiting) {
        window.location.reload()
        return
    }
    let reloaded = false
    const reload = () => {
        if (reloaded) return
        reloaded = true
        window.location.reload()
    }
    navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true })
    waiting.postMessage({ type: 'SKIP_WAITING' })
    setTimeout(reload, 1500)
}

const PwaUpdateContext = createContext(null)

export function PwaUpdateProvider({ children }) {
    const registrationRef = React.useRef(null)
    const [autoApplying, setAutoApplying] = React.useState(false)
    const [dismissed, setDismissed] = React.useState(() => readSession(DISMISSED_KEY) === '1')

    const {
        offlineReady: [offlineReady, setOfflineReady],
        needRefresh: [rawNeedRefresh, setRawNeedRefresh],
    } = useRegisterSW({
        onRegisteredSW(swUrl, r) {
            if (!r) return
            registrationRef.current = r
            // Version en attente dès l'ouverture : application immédiate.
            if (r.waiting && navigator.serviceWorker.controller && canAutoApply()) {
                writeSession(AUTO_APPLY_KEY, String(Date.now()))
                setAutoApplying(true)
                activateWaitingWorker(r)
                return
            }
            let lastCheck = Date.now()
            const checkForUpdate = async () => {
                if (r.installing || !navigator.onLine) return
                lastCheck = Date.now()
                try {
                    // Vérifie que le sw.js est joignable avant de demander la mise
                    // à jour (réseau captif, serveur down…), comme recommandé par
                    // la doc vite-plugin-pwa.
                    const resp = await fetch(swUrl, {
                        cache: 'no-store',
                        headers: { 'cache-control': 'no-cache' },
                    })
                    if (resp.status === 200) await r.update()
                } catch {
                    // Hors ligne ou réseau instable : on réessaiera au prochain cycle
                }
            }
            setInterval(checkForUpdate, SW_CHECK_INTERVAL_MS)
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible' && Date.now() - lastCheck > SW_CHECK_MIN_GAP_MS) {
                    checkForUpdate()
                }
            })
        },
        onRegisterError(error) {
            console.log('SW registration error', error)
        },
    })

    // Clic sur « Recharger » / « Mettre à jour » : on masque aussitôt le
    // bandeau, on active le worker en attente puis on recharge. S'il n'y a
    // (plus) de worker en attente, un simple rechargement suffit.
    const applyUpdate = React.useCallback(async () => {
        setRawNeedRefresh(false)
        let registration = registrationRef.current
        if (!registration && 'serviceWorker' in navigator) {
            registration = await navigator.serviceWorker.getRegistration().catch(() => null)
        }
        activateWaitingWorker(registration)
    }, [setRawNeedRefresh])

    // Fermeture du bandeau : mémorisée pour la session, sinon il réapparaissait
    // à chaque rechargement tant que la nouvelle version restait en attente.
    const setNeedRefresh = React.useCallback((v) => {
        setRawNeedRefresh(v)
        if (!v) {
            setDismissed(true)
            writeSession(DISMISSED_KEY, '1')
        }
    }, [setRawNeedRefresh])

    const needRefresh = rawNeedRefresh && !autoApplying
    const showBanner = needRefresh && !dismissed

    const value = { offlineReady, setOfflineReady, needRefresh, showBanner, setNeedRefresh, applyUpdate }
    return <PwaUpdateContext.Provider value={value}>{children}</PwaUpdateContext.Provider>
}

// Retourne un fallback inoffensif si le provider n'est pas monté (ex. rendu hors
// de l'app principale), pour ne jamais casser un composant consommateur.
export function usePwaUpdate() {
    return useContext(PwaUpdateContext) || {
        offlineReady: false,
        needRefresh: false,
        showBanner: false,
        setOfflineReady: () => {},
        setNeedRefresh: () => {},
        applyUpdate: () => window.location.reload(),
    }
}
