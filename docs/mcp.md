# Serveur MCP — brancher Artisan Facile sur un assistant IA

Version 2 : lecture + **création de brouillons** (jamais de modification, de suppression ni d'envoi au client). L'artisan relie son compte à Claude, ChatGPT ou
tout client MCP, et l'assistant peut lire ses données pour répondre à ses
questions (« quelles factures sont impayées ? », « qu'est-ce que j'ai demain ? »).

## Pièces

| Pièce | Rôle |
|---|---|
| `supabase/functions/mcp/` | Serveur MCP (Streamable HTTP, sans session, réponses JSON). `index.ts` : HTTP, OAuth, JSON-RPC. `tools.ts` : les outils. |
| `src/pages/OAuthConsent.jsx` | Page `/oauth/consent` : l'artisan accepte ou refuse l'assistant. |
| `src/pages/profile/ConnectedAiSection.jsx` | Réglages › Application : adresse du connecteur, assistants autorisés, couper l'accès. |

Adresse du serveur : `https://vpqcmfsxrpctaiaydhsu.supabase.co/functions/v1/mcp`

## Outils

Lecture (`tools.ts`) : `rechercher_clients`, `fiche_client`, `lister_devis`,
`lister_factures_impayees`, `voir_document`, `consulter_agenda`, `chiffre_affaires`.

Bibliothèque de prix et créations (`writeTools.ts`) : `chercher_prix`,
`creer_client` (anti-doublon nom / e-mail / téléphone), `creer_brouillon_devis`
(toujours `status = draft`, TVA selon le statut micro-entreprise, totaux calculés
comme `quoteTotals.js`), `ajouter_rendez_vous` (anti-doublon date + heure + titre).

Les règles métier reprennent celles de l'appli : factures impayées
(`_shared/lib/unpaidInvoices.js`), CA encaissé (livre de recettes, `chantierMargin.js`),
client de test ⚗️ exclu.

## Authentification

OAuth 2.1 de Supabase Auth (PKCE + inscription dynamique des clients).

1. L'assistant appelle `/mcp` sans jeton → 401 + `WWW-Authenticate: Bearer resource_metadata=…`.
2. Il lit `/mcp/.well-known/oauth-protected-resource` → serveur d'autorisation `…/auth/v1`.
3. Il s'inscrit, envoie l'artisan sur `…/auth/v1/oauth/authorize`, qui redirige vers `/oauth/consent`.
4. L'artisan accepte → l'assistant reçoit un jeton au nom de l'artisan ; la RLS s'applique.

Le jeton OAuth a les mêmes droits qu'une session de l'appli (Supabase ne gère pas
encore de « scopes » sur mesure) : c'est le code du serveur MCP qui garantit qu'on ne fait
que créer des brouillons. Ne jamais ajouter d'outil qui modifie, supprime ou envoie
au client.

## Mise en service (tableau de bord Supabase, une seule fois)

Authentication › OAuth Server :
- activer le serveur OAuth 2.1 ;
- Authorization path : `/oauth/consent` (relatif à la Site URL, qui doit être l'adresse de l'appli) ;
- activer **Dynamic client registration** (Claude et ChatGPT s'inscrivent seuls).

## Déploiement

`supabase functions deploy mcp` (`verify_jwt = false` dans `config.toml` : la
fonction vérifie elle-même le jeton pour pouvoir répondre 401 + métadonnées).

## Suite prévue

- V3 : ouverture à tous les artisans, réservée à une formule payante, puis annuaire des connecteurs.
