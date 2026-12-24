import { createContext, useState, useEffect, useContext, useCallback } from 'react';
import { purgeLocalUserData, purgeExpiredDrafts } from '../utils/localData';
import { supabase } from '../utils/supabase';
import { seedDemoData } from '../utils/demoData';
import { needsMfaChallenge } from '../utils/mfa';
import { hasAuthParams, readStoredSession } from '../utils/storedSession';

const AuthContext = createContext({});

export const useAuth = () => useContext(AuthContext);

const SESSION_CACHE_KEY = 'cached_user_session';

// Helper to cache user session for offline access
// Stocke uniquement les champs nécessaires (pas les tokens ni app_metadata)
const cacheUserSession = (user) => {
    if (user) {
        // created_at et is_anonymous servent aux premiers pas, à la démo et au
        // suivi : la copie de secours doit les garder.
        const minimalUser = {
            id: user.id,
            email: user.email,
            user_metadata: user.user_metadata,
            aud: user.aud,
            role: user.role,
            created_at: user.created_at,
            is_anonymous: user.is_anonymous,
        };
        localStorage.setItem(SESSION_CACHE_KEY, JSON.stringify({
            user: minimalUser,
            cachedAt: Date.now()
        }));
    } else {
        localStorage.removeItem(SESSION_CACHE_KEY);
    }
};

// Helper to get cached session
const getCachedSession = () => {
    try {
        const cached = localStorage.getItem(SESSION_CACHE_KEY);
        if (cached) {
            const { user, cachedAt } = JSON.parse(cached);
            // Cache is valid for 7 days (reduced from 30 for security)
            const sevenDays = 7 * 24 * 60 * 60 * 1000;
            if (Date.now() - cachedAt < sevenDays) {
                return user;
            }
        }
    } catch (e) {
        console.error('Error reading cached session:', e);
    }
    return null;
};

// Artisan déjà connecté sur cet appareil : l'appli s'ouvre tout de suite, sans
// attendre que le serveur renouvelle le jeton. Si la session n'est plus
// valable, supabase-js le signale (SIGNED_OUT) et on revient à la connexion.
const getInstantSession = () => {
    const cachedUser = getCachedSession();
    const stored = readStoredSession();
    if (!cachedUser || stored?.userId !== cachedUser.id || hasAuthParams(window.location)) return null;
    return stored;
};

export const AuthProvider = ({ children }) => {
    // Initialize with cached user for immediate offline access
    const [user, setUser] = useState(() => getCachedSession());
    const [instantSession] = useState(getInstantSession);
    const [loading, setLoading] = useState(!instantSession);
    const [isOffline, setIsOffline] = useState(!navigator.onLine);
    // Double authentification : { userId, required } une fois le niveau de la session connu.
    const [mfaState, setMfaState] = useState(() => instantSession
        && { userId: instantSession.userId, required: instantSession.mfaRequired });

    useEffect(() => {
        // Track online/offline status
        const handleOnline = () => setIsOffline(false);
        const handleOffline = () => setIsOffline(true);

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
        };
    }, []);

    useEffect(() => {
        let isMounted = true;
        // Session obtenue (ou absente, mais connue) : le délai de secours ne
        // doit plus remplacer l'utilisateur complet par la copie en cache.
        // `loading` ne peut pas servir ici : la fermeture du setTimeout garde
        // sa valeur initiale (true), et le délai remplaçait l'utilisateur à
        // chaque ouverture, 5 secondes après le chargement.
        let settled = false;

        // Check active sessions and sets the user
        const initSession = async () => {
            try {
                const { data: { session }, error } = await supabase.auth.getSession();

                if (error) throw error;

                if (isMounted) {
                    settled = true;
                    const currentUser = session?.user ?? null;
                    setUser(currentUser);
                    cacheUserSession(currentUser);
                    setLoading(false);
                }
            } catch (error) {
                console.error('Error getting session:', error);
                if (isMounted) {
                    settled = true;
                    // If offline or error, use cached session
                    const cachedUser = getCachedSession();
                    if (cachedUser) {
                        setUser(cachedUser);
                    }
                    setLoading(false);
                }
            }
        };

        // Set a timeout to prevent indefinite loading
        const timeout = setTimeout(() => {
            if (isMounted && !settled) {
                console.warn('Session check timeout, using cached session');
                const cachedUser = getCachedSession();
                if (cachedUser) {
                    setUser(cachedUser);
                }
                setLoading(false);
            }
        }, 5000); // 5 second timeout

        initSession();

        // Listen for changes on auth state (sign in, sign out, etc.)
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            // Renouvellement du jeton impossible faute de réseau : supabase-js
            // annonce une session vide mais garde la vraie sur l'appareil.
            // On ne renvoie pas l'artisan à l'écran de connexion pour ça.
            if (_event === 'INITIAL_SESSION' && !session && readStoredSession() && getCachedSession()) return;
            if (isMounted) {
                settled = true;
                const currentUser = session?.user ?? null;
                setUser(currentUser);
                cacheUserSession(currentUser);
                setLoading(false);

                // Appareil partagé : le compte suivant ne doit pas retrouver
                // les copies locales de nos données.
                if (_event === 'SIGNED_OUT') purgeLocalUserData();
                if (_event === 'SIGNED_IN' || _event === 'INITIAL_SESSION') purgeExpiredDrafts();

                // Detect email confirmation redirect (hash contains type=signup)
                if (_event === 'SIGNED_IN' && currentUser) {
                    const hash = window.location.hash;
                    if (hash.includes('type=signup') || hash.includes('type=email_confirmation')) {
                        localStorage.setItem(`welcome_pending_${currentUser.id}`, '1');
                    }
                }
            }
        });

        return () => {
            isMounted = false;
            clearTimeout(timeout);
            subscription.unsubscribe();
        };
    }, []);

    // Vérifie si la session doit encore passer le code TOTP (compte avec double
    // authentification activée, session seulement en aal1). Lecture locale du
    // jeton : pas d'appel réseau. En cas d'erreur on ne bloque pas l'accès (la
    // double authentification est facultative et ne doit jamais verrouiller
    // un compte sur une panne passagère).
    const refreshMfa = useCallback(async () => {
        const userId = user?.id;
        if (!userId || user.is_anonymous) return;
        try {
            const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
            if (error) throw error;
            setMfaState({ userId, required: needsMfaChallenge(data) });
        } catch {
            // Niveau déjà connu pour ce compte : une coupure ne le change pas.
            setMfaState((prev) => (prev?.userId === userId ? prev : { userId, required: false }));
        }
    }, [user]);

    useEffect(() => {
        refreshMfa();
    }, [refreshMfa]);

    const mfaChecking = !!user && !user.is_anonymous && mfaState?.userId !== user.id;
    const mfaRequired = !mfaChecking && !!user && mfaState?.userId === user.id && mfaState.required;

    const value = {
        loading,
        mfaChecking,
        mfaRequired,
        refreshMfa,
        signUp: (data) => supabase.auth.signUp(data),
        signIn: async (data) => {
            const result = await supabase.auth.signInWithPassword(data);
            if (result.data?.user) {
                cacheUserSession(result.data.user);
            }
            return result;
        },
        signOut: async () => {
            cacheUserSession(null);
            return supabase.auth.signOut();
        },
        loginAsDemo: async () => {
            // SECURITY FIX: Use anonymous auth to give each demo user an isolated session.
            // This prevents data leakage between demo users and removes hardcoded credentials.
            try {
                const { data, error } = await supabase.auth.signInAnonymously();

                if (error) throw error;

                if (data?.user) {
                    // Seed demo data for this new isolated anonymous user
                    if (data.session) {
                        await seedDemoData(data.user.id);
                    }
                    cacheUserSession(data.user);
                    return { data };
                }

                throw new Error("Échec connexion démo anonyme");

            } catch (error) {
                // Pas de faux compte « local » en repli : sans session Supabase,
                // chaque requête échouait (identifiant non valide) et l'appli
                // n'affichait que des « Impossible de charger ces données ».
                // L'erreur remonte à la page d'accueil, qui l'explique.
                console.error("Demo login error:", error);
                throw error;
            }
        },
        user,
        isOffline,
    };

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
};
