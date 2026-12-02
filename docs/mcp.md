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

Adresse publique : `https://mcp.artisanfacile.fr/mcp`. Vercel la réécrit vers la
fonction avec le suffixe `/pub` (`vercel.json`, règles limitées à l'hôte
`mcp.artisanfacile.fr`) ; la fonction annonce alors cette adresse comme ressource
OAuth. L'adresse Supabase directe
(`https://vpqcmfsxrpctaiaydhsu.supabase.co/functions/v1/mcp`) reste valable pour
les connexions déjà en place.

Mise en service du sous-domaine : ajouter `mcp.artisanfacile.fr` au projet Vercel,
puis créer chez OVH l'enregistrement CNAME indiqué par Vercel.

## Formules

- Gratuit : tous les outils de lecture, dont `chercher_prix`.
- Pro (`profiles.plan` = `pro` ou `owner`) : les outils de création
  (`readOnly: false`). Vérifié côté serveur dans `index.ts` ; un compte gratuit
  reçoit un message clair avec le lien d'abonnement.

Documentation publique : `/assistant-ia` (même composant que l'aide de l'appli).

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

- Annuaire des connecteurs de Claude : soumission sur claude.ai/directory/manage (compte de test rempli, documentation `/assistant-ia`, politique de confidentialité).
