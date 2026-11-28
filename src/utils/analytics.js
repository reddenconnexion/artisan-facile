import { supabase } from './supabase';

/**
 * Suivi de navigation et d'usage produit.
 *
 * Objectif : comprendre où les artisans bloquent (pages vues, actions clés,
 * erreurs rencontrées) pour améliorer l'application. Aucune donnée
 * personnelle : on n'enregistre que le nom de l'événement, le chemin de la
 * page (identifiants remplacés par « :id »), quelques propriétés techniques
 * et l'appareil (téléphone ou ordinateur, application installée ou non).
 *
 * Les événements sont regroupés et envoyés par lots dans la table
 * `product_events` (RLS : chaque artisan n'écrit que ses propres lignes).
 * En cas d'échec réseau, le lot est abandonné : le suivi ne doit jamais
 * gêner l'utilisateur ni retenter indéfiniment.
 */

const FLUSH_DELAY_MS = 4000;
const MAX_BATCH = 50;
const SESSION_KEY = 'af_session_id';

let queue = [];
let flushTimer = null;
let currentUserId = null;
let listenersInstalled = false;

const newSessionId = () => {
    try {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    } catch { /* ignore */ }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

/** Identifiant de session de navigation (durée de vie : l'onglet). */
export const getSessionId = () => {
    try {
        let id = sessionStorage.getItem(SESSION_KEY);
        if (!id) {
            id = newSessionId();
            sessionStorage.setItem(SESSION_KEY, id);
        }
        return id;
    } catch {
        return 'no-storage';
    }
};

/** « mobile » ou « desktop », suffixé « -pwa » si l'application est installée. */
export const getDeviceLabel = () => {
    if (typeof window === 'undefined') return 'unknown';
    const coarse = window.matchMedia?.('(pointer: coarse)')?.matches;
    const narrow = window.innerWidth > 0 && window.innerWidth < 768;
    const standalone = window.matchMedia?.('(display-mode: standalone)')?.matches
        || window.navigator?.standalone === true;
    const base = (coarse || narrow) ? 'mobile' : 'desktop';
    return standalone ? `${base}-pwa` : base;
};

/**
 * Normalise un chemin : /app/devis/1234 → /app/devis/:id, et retire tout
 * jeton (UUID) ou numéro, pour agréger les pages sans identifier un dossier.
 */
export const normalizePath = (path) => {
    if (!path) return '/';
    return path
        .split('?')[0]
        .split('#')[0]
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
        .replace(/\/\d+(?=\/|$)/g, '/:id');
};

/**
 * Ne garde que des propriétés simples et courtes : pas d'objet imbriqué,
 * pas de texte libre long (un titre de devis ou un nom de client n'a rien
 * à faire dans le suivi).
 */
const sanitizeProps = (props) => {
    if (!props || typeof props !== 'object') return {};
    const out = {};
    for (const [key, value] of Object.entries(props)) {
        if (value === null || value === undefined) continue;
        if (typeof value === 'boolean' || typeof value === 'number') out[key] = value;
        else if (typeof value === 'string') out[key] = value.slice(0, 80);
    }
    return out;
};

const flush = async () => {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    if (queue.length === 0 || !currentUserId) return;
    const batch = queue.splice(0, MAX_BATCH);
    try {
        await supabase.from('product_events').insert(batch);
    } catch {
        // Suivi perdu : acceptable, on ne retente pas.
    }
    if (queue.length > 0) scheduleFlush();
};

const scheduleFlush = () => {
    if (flushTimer) return;
    flushTimer = setTimeout(flush, FLUSH_DELAY_MS);
};

const installListeners = () => {
    if (listenersInstalled || typeof window === 'undefined') return;
    listenersInstalled = true;
    // Au passage en arrière-plan (fermeture d'onglet, mise en veille du
    // téléphone), on envoie ce qui reste sans attendre le délai.
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flush();
    });
    window.addEventListener('pagehide', () => { flush(); });
};

/** À appeler quand l'utilisateur connecté change (connexion, déconnexion). */
export const setAnalyticsUser = (user) => {
    const anonymous = !user || user.is_anonymous;
    currentUserId = anonymous ? null : user.id;
    if (!currentUserId) queue = [];
    else installListeners();
};

/**
 * Enregistre un événement produit.
 * @param {string} event  nom court en snake_case, ex. « devis_pdf_telecharge »
 * @param {object} [props] propriétés simples (type, statut, nombre…)
 */
export const trackEvent = (event, props = {}, { path } = {}) => {
    if (!currentUserId || !event) return;
    queue.push({
        user_id: currentUserId,
        session_id: getSessionId(),
        event: String(event).slice(0, 60),
        path: normalizePath(path ?? (typeof window !== 'undefined' ? window.location.pathname : '')),
        props: sanitizeProps(props),
        device: getDeviceLabel(),
    });
    if (queue.length >= MAX_BATCH) flush();
    else scheduleFlush();
};

let lastPagePath = null;
let lastPageAt = 0;

/** Enregistre une page vue, avec le temps passé sur la page précédente. */
export const trackPageView = (pathname) => {
    const path = normalizePath(pathname);
    const now = Date.now();
    if (path === lastPagePath) return;
    const props = {};
    if (lastPagePath) {
        props.from = lastPagePath;
        props.prev_seconds = Math.min(3600, Math.round((now - lastPageAt) / 1000));
    }
    lastPagePath = path;
    lastPageAt = now;
    trackEvent('page_vue', props, { path });
};

/** Pour les tests : vide la file sans envoyer. */
export const __resetAnalyticsForTests = () => {
    queue = [];
    lastPagePath = null;
    lastPageAt = 0;
    currentUserId = null;
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
};
