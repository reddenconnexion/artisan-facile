import { Suspense, lazy, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider, QueryCache } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AuthProvider, useAuth } from './context/AuthContext';
import MfaChallenge from './components/MfaChallenge';
import { TestModeProvider } from './context/TestModeContext';
import { ConfirmProvider } from './context/ConfirmContext';
import Layout from './layouts/Layout';
import ReloadPrompt from './components/ReloadPrompt';
import OfflineBanner from './components/OfflineBanner';
import OfflineSync from './components/OfflineSync';
import StaleDataNotice from './components/StaleDataNotice';
import { PwaUpdateProvider } from './context/PwaUpdateContext';
import ErrorBoundary from './components/ErrorBoundary';
import ContentPage from './pages/ContentPage';
import { PUBLIC_PAGES, pagePath } from './content/publicPages';

// Skip noisy errors that the rest of the app already surfaces (auth flows
// that show their own toast, not-found from a single-row .single() query…).
// Surfacing those again would create duplicate toasts.
const isQuiet = (error) => {
  if (!error) return true;
  const msg = String(error.message || '');
  if (msg.includes('JWT') || msg.includes('not authenticated')) return true;
  // PGRST116 = "Results contain 0 rows" from .single(). Used for "does X exist?"
  // checks where the empty result is expected.
  if (error.code === 'PGRST116') return true;
  return false;
};

let lastErrorToastAt = 0;
const queryClient = new QueryClient({
  // Single global handler: any background fetch error that isn't expected
  // gets a discreet toast instead of being silently logged. Throttled so a
  // burst of failures doesn't flood the UI.
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (!navigator.onLine) return; // OfflineBanner already handles this
      if (isQuiet(error)) return;
      // Skip if data is already in cache (the user can still see something);
      // the next refetch will retry on its own.
      if (query.state.data !== undefined) return;
      const now = Date.now();
      if (now - lastErrorToastAt < 5000) return;
      lastErrorToastAt = now;
      console.error('[query]', query.queryKey, error);
      toast.error('Impossible de charger ces données.', {
        description: 'Vérifiez votre connexion ou réessayez dans un instant.',
        duration: 4000,
      });
    },
  }),
  defaultOptions: {
    queries: {
      // Ne pas refetch automatiquement quand la fenêtre reprend le focus
      refetchOnWindowFocus: false,
      // Réessayer 1 fois, sauf si hors-ligne
      retry: (failureCount) => {
        if (!navigator.onLine) return false;
        return failureCount < 1;
      },
      // Garder les données en cache 5 minutes par défaut
      staleTime: 5 * 60 * 1000,
    },
  },
});

// Composant de chargement pour les pages en lazy loading
const PageLoader = () => (
  <div className="flex items-center justify-center h-screen">
    <div className="flex flex-col items-center gap-3">
      <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
      <span className="text-gray-500 text-sm">Chargement...</span>
    </div>
  </div>
);

// Pages chargées immédiatement (critiques pour le premier affichage)
import LandingPage from './pages/LandingPage';
import Login from './pages/Login';
import Register from './pages/Register';
import MentionsLegales from './pages/MentionsLegales';
import PolitiqueConfidentialite from './pages/PolitiqueConfidentialite';
import ResetPassword from './pages/ResetPassword';

// Pages publiques chargées immédiatement (liens clients /q/:token et /p/:token)
// Pas de lazy loading = pas de chunk séparé = affichage direct sur Safari/iPhone
import PublicQuote from './pages/PublicQuote';
import ClientPortal from './pages/portal/ClientPortal';

// Lazy loading avec retry automatique (fix Safari/iOS + Chrome Android).
// Trois protections :
//   1. timeout : un chunk qui pend (SW coincé) doit échouer pour qu'on retente,
//      sinon Suspense reste figé sur le PageLoader indéfiniment.
//   2. purge ciblée des caches Workbox / vite-plugin-pwa avant retry, sans
//      toucher aux caches métier (offline data) que l'utilisateur consulte.
//   3. en dernier recours, désinscription du SW + reload one-shot pour casser
//      un état de SW bloqué — guardé par sessionStorage pour éviter une boucle.
const isWorkerOrAssetCache = (name) =>
  name.startsWith('workbox-') ||
  name.startsWith('pwa-') ||
  name.startsWith('vite-') ||
  name.includes('precache') ||
  name.includes('runtime');

const CHUNK_IMPORT_TIMEOUT_MS = 10000;
// Réseau faible : on laisse à la page le temps d'arriver.
const SLOW_CHUNK_IMPORT_TIMEOUT_MS = 60000;
const RECOVERY_FLAG = 'lazy_retry_recovery_attempted';

const importWithTimeout = (importFn, timeoutMs = CHUNK_IMPORT_TIMEOUT_MS) =>
  Promise.race([
    importFn(),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('chunk import timed out')), timeoutMs)
    ),
  ]);

// Le réseau répond-il vite ? L'adresse, unique, n'est jamais servie par le
// service worker. Sans réponse rapide, c'est la réception qui est en cause, pas
// le cache : le vider obligerait à tout retélécharger, au pire moment.
const isNetworkFast = async () => {
  if (!navigator.onLine) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`/robots.txt?probe=${Date.now()}`, { cache: 'no-store', signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

const purgeServiceWorkerAssets = async () => {
  if ('caches' in window) {
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter(isWorkerOrAssetCache).map((key) => caches.delete(key))
      );
    } catch (cacheErr) {
      console.warn('[lazyWithRetry] cache purge failed:', cacheErr);
    }
  }
};

const hardRecovery = async () => {
  if (sessionStorage.getItem(RECOVERY_FLAG)) return false;
  sessionStorage.setItem(RECOVERY_FLAG, '1');
  if ('serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    } catch (swErr) {
      console.warn('[lazyWithRetry] SW unregister failed:', swErr);
    }
  }
  await purgeServiceWorkerAssets();
  window.location.reload();
  return true;
};

const lazyWithRetry = (importFn) => {
  return lazy(() =>
    importWithTimeout(importFn).catch(async (err) => {
      if (!(await isNetworkFast())) {
        console.warn('[lazyWithRetry] réseau faible, nouvel essai sans vider le cache :', err);
        return importWithTimeout(importFn, SLOW_CHUNK_IMPORT_TIMEOUT_MS);
      }
      console.warn('[lazyWithRetry] chunk import failed, purging SW caches:', err);
      await purgeServiceWorkerAssets();
      try {
        return await importWithTimeout(importFn);
      } catch (err2) {
        console.error('[lazyWithRetry] retry failed, attempting hard recovery:', err2);
        const reloading = await hardRecovery();
        if (reloading) {
          // Suspend forever so React doesn't fall through to ErrorBoundary
          // before the page has a chance to reload.
          return new Promise(() => {});
        }
        throw err2;
      }
    })
  );
};

// Successful navigation = recovery worked, clear the guard so a future
// stuck state can trigger the hard recovery again.
if (typeof window !== 'undefined') {
  window.addEventListener('load', () => {
    setTimeout(() => sessionStorage.removeItem(RECOVERY_FLAG), 5000);
  });

  // Suppression unique de l'ancien cache `supabase-api-cache` (qui mettait
  // toutes les requêtes REST/Auth en cache 7 jours et servait des chiffres
  // périmés sur mobile dès que le réseau dépassait 3 s). Le nouveau SW
  // n'écrit plus dans ce cache ; on l'efface pour libérer le stockage.
  if ('caches' in window) {
    caches.delete('supabase-api-cache').catch(() => {});
  }
}

// Pages chargées à la demande (lazy loading avec retry)
// Cela réduit le temps de chargement initial de ~50%
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard'));
const OAuthConsent = lazyWithRetry(() => import('./pages/OAuthConsent'));
const ClientsHub = lazyWithRetry(() => import('./pages/ClientsHub'));
const WorksitePilot = lazyWithRetry(() => import('./pages/CRM'));
const ClientForm = lazyWithRetry(() => import('./pages/ClientForm'));
const DevisList = lazyWithRetry(() => import('./pages/DevisList'));
const DevisForm = lazyWithRetry(() => import('./pages/DevisForm'));
const Affaire = lazyWithRetry(() => import('./pages/Affaire'));

// Une seule route sert tous les devis : sans remontage, passer d'une facture
// à « Nouveau devis » gardait la facture à l'écran (et l'enregistrait en
// double). On repart d'un formulaire neuf à chaque changement de document,
// sauf /new → /:id, quand le devis tout juste créé prend son URL.
function DevisFormRoute() {
  const { id } = useParams();
  const [mount, setMount] = useState({ id, key: 0 });
  if (mount.id !== id) {
    setMount({ id, key: mount.id === 'new' ? mount.key : mount.key + 1 });
  }
  return <DevisForm key={mount.key} />;
}
const Agenda = lazyWithRetry(() => import('./pages/Agenda'));
const PriceLibrary = lazyWithRetry(() => import('./pages/PriceLibrary'));
const Profile = lazyWithRetry(() => import('./pages/Profile'));
const Inventory = lazyWithRetry(() => import('./pages/Inventory'));
const Accounting = lazyWithRetry(() => import('./pages/Accounting'));
const InterventionReports = lazyWithRetry(() => import('./pages/InterventionReports'));
const InterventionReportForm = lazyWithRetry(() => import('./pages/InterventionReportForm'));
const ReceivedInvoices = lazyWithRetry(() => import('./pages/ReceivedInvoices'));
const SuperPdpCallback = lazyWithRetry(() => import('./pages/SuperPdpCallback'));
const VoiceMemos = lazyWithRetry(() => import('./pages/VoiceMemos'));
const Subscription = lazyWithRetry(() => import('./pages/Subscription'));
const Autopilot = lazyWithRetry(() => import('./pages/Autopilot'));
const Outils = lazyWithRetry(() => import('./pages/Outils'));
const Ressources = lazyWithRetry(() => import('./pages/Ressources'));
const EtiquettesTableau = lazyWithRetry(() => import('./pages/EtiquettesTableau'));
const GuidePage = lazyWithRetry(() => import('./pages/GuidePage'));
const UseCasesGuide = lazyWithRetry(() => import('./pages/UseCasesGuide'));
const AssistantIaGuide = lazyWithRetry(() => import('./pages/AssistantIaGuide'));
const TerrainMode = lazyWithRetry(() => import('./pages/TerrainMode'));
const Procurement = lazyWithRetry(() => import('./pages/Procurement'));
const SupplierOrders = lazyWithRetry(() => import('./pages/SupplierOrders'));
const PortalMessages = lazyWithRetry(() => import('./pages/PortalMessages'));
const AuditLog = lazyWithRetry(() => import('./pages/AuditLog'));
const RoutePlanner = lazyWithRetry(() => import('./pages/RoutePlanner'));
const TimeTracking = lazyWithRetry(() => import('./pages/TimeTracking'));
const AdminStats = lazyWithRetry(() => import('./pages/AdminStats'));
const MyFeedback = lazyWithRetry(() => import('./pages/MyFeedback'));
const AdminFeedback = lazyWithRetry(() => import('./pages/AdminFeedback'));
const AdminFeedbackReports = lazyWithRetry(() => import('./pages/AdminFeedbackReports'));


const ProtectedRoute = ({ children }) => {
  const { user, loading, mfaChecking, mfaRequired } = useAuth();
  const location = useLocation();

  if (loading || mfaChecking) return <PageLoader />;
  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  // Double authentification activée : le code doit être saisi avant tout accès.
  if (mfaRequired) return <MfaChallenge />;
  return children;
};

function App() {
  return (
    <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TestModeProvider>
        <PwaUpdateProvider>
        <ReloadPrompt />
        <OfflineBanner />
        <OfflineSync />
        <StaleDataNotice />
        <BrowserRouter>
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/assistant-ia" element={<AssistantIaGuide publicView />} />
              <Route path="/mentions-legales" element={<MentionsLegales />} />
              <Route path="/politique-confidentialite" element={<PolitiqueConfidentialite />} />
              {/* Pages publiques de contenu (référencement), pré-rendues en HTML à la construction */}
              {PUBLIC_PAGES.map((page) => (
                <Route key={page.slug} path={pagePath(page)} element={<ContentPage slug={page.slug} />} />
              ))}
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route path="/reset-password" element={<ResetPassword />} />

              {/* Autorisation d'un assistant IA (serveur MCP, OAuth Supabase) */}
              <Route path="/oauth/consent" element={
                <ProtectedRoute>
                  <OAuthConsent />
                </ProtectedRoute>
              } />

              <Route path="/p/:token" element={<ClientPortal />} />
              <Route path="/q/:token" element={<PublicQuote />} />

              {/* Mode terrain — page standalone sans sidebar, protégée.
                  Hors du Layout, donc il porte son propre ConfirmProvider
                  (la visite technique s'en sert avant de quitter). */}
              <Route path="/terrain" element={
                <ProtectedRoute>
                  <ConfirmProvider>
                    <TerrainMode />
                  </ConfirmProvider>
                </ProtectedRoute>
              } />

              <Route path="/app" element={
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              }>
                <Route index element={<Dashboard />} />
                <Route path="agenda" element={<Agenda />} />
                <Route path="clients" element={<ClientsHub />} />
                <Route path="clients/new" element={<ClientForm />} />
                <Route path="clients/:id" element={<ClientForm />} />
                <Route path="chantiers" element={<WorksitePilot />} />
                <Route path="crm" element={<Navigate to="/app/chantiers" replace />} />
                <Route path="devis" element={<DevisList />} />
                <Route path="devis/:id" element={<DevisFormRoute />} />
                <Route path="affaires/:id" element={<Affaire />} />
                <Route path="library" element={<PriceLibrary />} />
                <Route path="inventory" element={<Inventory />} />
                <Route path="procurement" element={<Procurement />} />
                <Route path="commandes" element={<SupplierOrders />} />
                <Route path="follow-ups" element={<Navigate to="/app/devis" state={{ filter: 'followups' }} replace />} />
                <Route path="settings" element={<Profile />} />
                <Route path="settings/activity" element={<Navigate to="/app/settings?tab=modules" replace />} />
                <Route path="accounting" element={<Accounting />} />
                <Route path="received-invoices" element={<ReceivedInvoices />} />
                <Route path="superpdp/callback" element={<SuperPdpCallback />} />
                <Route path="interventions" element={<InterventionReports />} />
                <Route path="interventions/:id" element={<InterventionReportForm />} />
                <Route path="voice-memos" element={<VoiceMemos />} />
                <Route path="subscription" element={<Subscription />} />
                <Route path="pilote" element={<Autopilot />} />
                <Route path="outils" element={<Outils />} />
                <Route path="ressources" element={<Ressources />} />
                <Route path="etiquettes-tableau" element={<EtiquettesTableau />} />
                <Route path="guide" element={<GuidePage />} />
                <Route path="guide/cas-usage" element={<UseCasesGuide />} />
                <Route path="guide/assistant-ia" element={<AssistantIaGuide />} />
                <Route path="portal-messages" element={<PortalMessages />} />
                <Route path="audit-log" element={<AuditLog />} />
                <Route path="route-planner" element={<RoutePlanner />} />
                <Route path="heures" element={<TimeTracking />} />
                <Route path="mes-retours" element={<MyFeedback />} />
                <Route path="admin" element={<AdminStats />} />
                <Route path="admin/feedback" element={<AdminFeedback />} />
                <Route path="admin/reports" element={<AdminFeedbackReports />} />
                {/* Anciennes pages retirées (locations, maintenance, marketing…) ou lien
                    périmé : retour à l'accueil plutôt qu'un écran vide. */}
                <Route path="*" element={<Navigate to="/app" replace />} />
              </Route>
            </Routes >
          </Suspense >
        </BrowserRouter >
        </PwaUpdateProvider>
        </TestModeProvider>
      </AuthProvider >
    </QueryClientProvider >
    </ErrorBoundary>
  );
}

export default App;
