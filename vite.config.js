import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { prerenderPublicPages } from './src/content/prerender.js'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Pages publiques de contenu pré-rendues en dist/<slug>.html (avant le
    // service worker, pour qu'elles entrent dans son précache).
    prerenderPublicPages(),
    VitePWA({
      // Mode « prompt » : la nouvelle version ne s'active PAS silencieusement.
      // Le service worker reste en attente et déclenche needRefresh, ce qui
      // affiche un bandeau « Nouvelle version disponible — Recharger » (cf.
      // ReloadPrompt). Sans cela (autoUpdate + skipWaiting), les onglets/apps
      // gardés ouverts (desktop, PWA macOS) restaient bloqués sur l'ancien
      // cache sans aucune invite.
      registerType: 'prompt',
      devOptions: {
        enabled: true
      },
      includeAssets: ['favicon.ico', 'offline.html', 'pwa-192x192.svg', 'pwa-512x512.svg', 'push-handler.js'],
      manifest: {
        name: 'Artisan Facile',
        short_name: 'ArtisanFacile',
        description: 'Logiciel de gestion gratuit pour artisans : devis, facturation, agenda, CRM et comptabilité.',
        theme_color: '#2563eb',
        background_color: '#ffffff',
        start_url: '/?source=pwa',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        lang: 'fr-FR',
        categories: ['business', 'productivity', 'finance'],
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        importScripts: ['push-handler.js'],
        // Pas de skipWaiting : en mode « prompt », le nouveau service worker
        // attend le clic de l'utilisateur (updateServiceWorker) avant de
        // s'activer. clientsClaim prend alors effet à ce moment-là.
        clientsClaim: true,
        maximumFileSizeToCacheInBytes: 5000000,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // Images réservées aux moteurs de recherche et aux partages : inutile de
        // les télécharger sur le téléphone.
        globIgnores: ['images/quote_mockup.png', 'images/og-preview.png', 'logo-transparent.*'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api/, /^\/auth/, /supabase/],
        runtimeCaching: [
          // Assets statiques Supabase (Storage public : logos, PDF, images).
          // On peut les mettre en cache longtemps sans risquer d'afficher de
          // données métier obsolètes.
          // Requête en mode CORS et statut 200 exigé : une balise <img> donne
          // sinon une réponse « opaque », et une photo pas encore arrivée sur
          // le serveur restait en cache, cassée, pendant une semaine.
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/storage\/v1\/object\/public\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'supabase-storage-cache',
              fetchOptions: { mode: 'cors', credentials: 'omit' },
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24 * 7 // 7 days
              },
              cacheableResponse: {
                statuses: [200]
              }
            }
          },
          // API métier Supabase (REST, RPC, Auth, Realtime, Functions) :
          // toujours réseau pour éviter d'afficher des chiffres périmés sur
          // les devis/factures. Le fallback hors-ligne est géré côté React
          // Query via `withOfflineCache` (localStorage) dans useDataCache.js.
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/(rest|auth|realtime|functions)\/.*/i,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365 // <== 365 days
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'gstatic-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365 // <== 365 days
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      }
    })
  ],
  server: {
    host: true,
    headers: {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'X-XSS-Protection': '1; mode=block',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      // camera/microphone=(self) : la visite technique enregistre le client
      // et photographie depuis la page — aligné sur vercel.json (production).
      'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(self)',
      'Content-Security-Policy': [
        "default-src 'self'",
        // Scripts : self + wasm pour pdf.js
        "script-src 'self' 'wasm-unsafe-eval'",
        // Styles : unsafe-inline requis par Tailwind CSS
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        // Fonts
        "font-src 'self' https://fonts.gstatic.com",
        // Images : data: pour les aperçus base64, blob: pour les PDF, https: pour Supabase Storage
        "img-src 'self' data: blob: https:",
        // Workers : blob: pour pdf.js worker
        "worker-src 'self' blob:",
        // Connexions API : Supabase + OpenStreetMap (géocodage + routage OSRM) + OpenProductsFacts (EAN)
        // blob: pour relire une photo encore locale (copier, partager, enregistrer)
        "connect-src 'self' blob: https://*.supabase.co wss://*.supabase.co https://nominatim.openstreetmap.org https://router.project-osrm.org https://world.openproductsfacts.org https://ntfy.sh",
        // Frames : autorise l'ouverture des PDFs Supabase Storage dans iframe
        "frame-src 'self' blob: https://*.supabase.co",
        // Médias : blob: pour les aperçus audio (notes vocales)
        "media-src 'self' blob:",
        // Objets PDF embarqués
        "object-src 'none'",
        // Upgrade HTTP → HTTPS
        "upgrade-insecure-requests"
      ].join('; ')
    }
  },
  define: {
    'import.meta.env.PACKAGE_VERSION': JSON.stringify(process.env.npm_package_version),
    // Horodatage du build, affiché dans Paramètres : permet de vérifier en un
    // coup d'œil quelle version tourne sur un appareil (diagnostic PWA/cache).
    'import.meta.env.BUILD_DATE': JSON.stringify(new Date().toISOString())
  },
  optimizeDeps: {
    include: ['pdfjs-dist']
  },
  build: {
    target: ['es2020', 'safari14'],
    rollupOptions: {
      output: {
        manualChunks: {
          // Ne pas forcer ici les bibliothèques lourdes (PDF, graphiques) :
          // Rollup range alors du code commun dans leur fichier, et toute
          // l'appli se met à les charger dès l'ouverture. Importées à la
          // demande, elles ont déjà leur propre fichier.
          // Utilitaires
          dateFns: ['date-fns'],
          // React Query
          query: ['@tanstack/react-query']
        }
      }
    }
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{js,jsx}'],
    globals: false,
    coverage: {
      reporter: ['text', 'html'],
      include: ['src/utils/**/*.{js,jsx}', 'src/hooks/**/*.{js,jsx}']
    }
  }
})
// Forced Update: Mon Feb  9 08:51:43 PM CET 2026
