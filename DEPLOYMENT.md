# Guide de Déploiement - Artisan Facile

Ce guide vous explique comment mettre en ligne votre application "Artisan Facile" de manière sécurisée et gratuite.

## 1. Prérequis

- Un compte [GitHub](https://github.com/) (pour héberger votre code).
- Un compte [Vercel](https://vercel.com/) (recommandé pour le déploiement) ou Netlify.
- Vos identifiants Supabase (URL et Clé Anonyme).

## 2. Sécurité avant déploiement

Assurez-vous que :
- [x] Le fichier `.env` est bien ignoré par git (vérifiez qu'il est dans `.gitignore`).
- [x] Vos règles de sécurité (RLS) sont actives sur Supabase (c'est le cas par défaut dans votre projet).

## 3. Déployer sur Vercel (Recommandé)

1.  **Poussez votre code sur GitHub** :
    - Créez un nouveau dépôt sur GitHub.
    - Poussez votre code local vers ce dépôt.

2.  **Connectez Vercel à GitHub** :
    - Allez sur [Vercel Dashboard](https://vercel.com/dashboard).
    - Cliquez sur "Add New..." > "Project".
    - Importez votre dépôt GitHub "artisan-facile".

3.  **Configuration du projet** :
    - Framework Preset : Vite (devrait être détecté automatiquement).
    - Root Directory : `./` (par défaut).

4.  **Variables d'environnement (Environment Variables)** :
    - C'est l'étape la plus importante pour la sécurité !
    - Ajoutez les variables suivantes (copiez les valeurs depuis votre fichier `.env` local) :
        - `VITE_SUPABASE_URL` : Votre URL Supabase.
        - `VITE_SUPABASE_ANON_KEY` : Votre clé publique (anon) Supabase.

5.  **Déployer** :
    - Cliquez sur "Deploy".
    - Attendez quelques secondes... Votre site est en ligne !

### CORS des Edge Functions

Pour n'autoriser que votre app à appeler les Edge Functions depuis un navigateur, définissez le secret :

```
supabase secrets set ALLOWED_ORIGIN=https://artisanfacile.fr
```

Sans valeur, les fonctions acceptent toutes les origines (`*`). Une seule origine est supportée.

## 4. Vérification

- Accédez à l'URL fournie par Vercel (ex: `https://artisan-facile.vercel.app`).
- Testez la connexion et la création d'un devis pour vérifier que la liaison avec Supabase fonctionne.

## Note sur la sécurité

- **Clés API** : La clé `ANON_KEY` est publique par design, elle peut être exposée dans le navigateur. La sécurité est assurée par les règles RLS (Row Level Security) de Supabase que nous avons configurées.
- **Service Role Key** : Ne jamais utiliser la `SERVICE_ROLE_KEY` dans votre application frontend ou dans les variables d'environnement Vercel (sauf pour des Edge Functions spécifiques côté serveur).

## 5. Pilote automatique (plan Pro)

L'Edge Function `autopilot-run` relance seule les devis non signés (J+7, J+14,
J+21, clôture à J+34) et rappelle les factures en retard (du lundi au vendredi,
9 h – 18 h, heure de Paris), et envoie le résumé du soir à 18 h. La demande
d'avis Google part quand l'artisan termine le chantier et quitte les lieux
(l'appli appelle la fonction avec son JWT, après « Je repars » s'il pointait) ;
l'envoi horaire la rattrape de 3 h à 7 jours après la fin du chantier. Elle se
déploie avec les autres fonctions ; il reste à la planifier une fois.

1. Secrets d'Edge Function : `APP_URL` est facultatif (par défaut
   `https://artisanfacile.fr`, le domaine de production). `RESEND_API_KEY` sert
   de repli pour les artisans sans SMTP : le mail part au nom de leur entreprise
   depuis `AUTOPILOT_EMAIL_FROM` (par défaut l'adresse de `EMAIL_FROM`, sinon
   `relances@artisanfacile.fr` ; domaine vérifié chez Resend), et les réponses
   arrivent dans leur boîte. `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` servent au
   résumé du soir.

2. Planification, dans l'éditeur SQL de Supabase (une seule fois). Le secret de
   l'appel est généré dans le Vault et n'apparaît nulle part en clair ; la
   fonction le vérifie par la RPC `autopilot_cron_secret_matches` (migration
   20261108110000). `CRON_SECRET`, s'il est défini, reste accepté.

```sql
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'autopilot_cron_secret');
select cron.schedule('autopilot-hourly', '5 * * * *', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/autopilot-run',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'autopilot_cron_secret')
    ),
    body := '{}'::jsonb
  );
$$);
```

3. Vérifier sans rien envoyer (ce qui partirait pour chaque artisan), depuis
   l'éditeur SQL, puis lire la réponse dans `net._http_response` :

```sql
select net.http_post(
  url := 'https://<project-ref>.supabase.co/functions/v1/autopilot-run',
  headers := jsonb_build_object('Content-Type', 'application/json',
    'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'autopilot_cron_secret')),
  body := '{"dry_run": true}'::jsonb
);
```

Garde-fous : rien ne part tant que l'artisan n'a pas activé le pilote ; un mail
par client et par jour, 15 au plus par artisan et par jour ; pas de relance d'un
devis expiré ou de plus de 60 jours ; la mise en demeure et les retards de plus
de 90 jours restent à l'artisan ; un client peut être exclu depuis sa fiche.

## 6. Relance d'accueil à J+2 (`onboarding-nudge`)

Deux e-mails aux artisans inscrits qui n'ont encore créé aucun devis :
à J+2 (2 à 7 jours après l'inscription, s'ils ont ouvert l'application au
moins une fois) une question courte « qu'est-ce qui vous a arrêté ? » avec un
lien vers le premier devis ; à J+7 (7 à 14 jours, relancés une fois) une seule
question ouverte, sans lien. Les deux se répondent par simple réponse au mail
et portent le pixel d'ouverture des mails de documents. Migrations
`20261128120000_onboarding_nudge.sql` et `20261219100000_onboarding_followup.sql`
(`profiles.onboarding_nudge_sent_at`, `profiles.onboarding_followup_sent_at`,
sélections `onboarding_nudge_candidates()` et `onboarding_followup_candidates()`).

1. Secrets d'Edge Function : `RESEND_API_KEY` (déjà en place pour le pilote
   automatique). **`ONBOARDING_REPLY_TO` doit être renseigné** avec l'adresse
   qui lit les réponses des artisans : les deux mails sont des questions, leur
   intérêt est dans les réponses. Sans lui, les réponses partent vers
   l'adresse de la plateforme.

2. Planification, dans l'éditeur SQL de Supabase (une seule fois), avec le même
   secret que le pilote automatique :

```sql
select cron.schedule('onboarding-nudge-daily', '40 9 * * *', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/onboarding-nudge',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'autopilot_cron_secret')
    ),
    body := '{}'::jsonb
  );
$$);
```

3. Vérifier sans rien envoyer : même appel avec `body := '{"dry_run": true}'::jsonb`,
   puis lire la réponse dans `net._http_response` (liste des comptes qui
   recevraient le mail, identifiants tronqués).

## 7. Paiement par carte des factures (Stripe Connect, plan Pro)

Le client règle sa facture par carte depuis le lien public `/q/:token`.
L'argent va sur le compte Stripe **de l'artisan** (compte « Standard » : Stripe
lui facture ses frais, la plateforme ne paie rien et ne prélève rien).

1. **Activer Connect** sur le compte Stripe de la plateforme :
   Stripe › Connect › « Commencer ». Choisir les comptes **Standard**
   (« Stripe gère la tarification pour vos utilisateurs »), remplir le profil
   de la plateforme. À faire en mode test puis en mode réel.
2. **Appliquer la migration** `20261220100000_stripe_connect_card_payment.sql`
   (table `stripe_connect_accounts`, colonne `quotes.stripe_payment_ref`).
3. **Fonctions** : `stripe-connect`, `invoice-card-payment` et
   `stripe-connect-webhook` sont déployées automatiquement à la fusion sur
   `main` (workflow `deploy-functions.yml`). Tant que la migration n'est pas
   appliquée, le bouton reste simplement masqué.
4. **Créer le webhook Connect** : Stripe › Développeurs › Webhooks › Ajouter
   un endpoint, URL `https://<projet>.supabase.co/functions/v1/stripe-connect-webhook`,
   cocher **« Événements sur les comptes connectés »**, événements :
   `account.updated`, `checkout.session.completed`,
   `checkout.session.async_payment_succeeded`.
5. **Secret** : copier la clé de signature de ce webhook dans le secret
   Supabase `STRIPE_CONNECT_WEBHOOK_SECRET` (distinct de `STRIPE_WEBHOOK_SECRET`).

Côté artisan : Réglages › Mon entreprise › « Paiement par carte » ›
« Activer le paiement par carte » (SIRET, pièce d'identité, IBAN chez Stripe).
Le bouton « Payer par carte » apparaît ensuite sur ses factures non payées
(hors factures avec échéancier). La facture passe en « Payée », mode
« Carte bancaire », à la réception du webhook ; l'artisan reçoit une
notification push.

## 8. Plateforme Agréée SUPER PDP (facture électronique + e-reporting B2C)

Chaque artisan connecte **son** entreprise à SUPER PDP (OAuth) depuis
Réglages → « Facturation électronique et e-reporting ». Ses factures partent
ensuite sous son SIREN : facture électronique vers un pro (SIREN connu),
e-reporting B2C pour un particulier, encaissements (statut `fr:212`) quand la
facture est marquée payée. Les factures fournisseurs arrivent dans « Factures
reçues ». Tant qu'un artisan n'est pas connecté, l'ancien circuit B2BRouter
reste utilisé pour lui.

1. **Base** : appliquer `supabase/migrations/20261221100000_superpdp_connections.sql`.
2. **Application OAuth chez SUPER PDP** (une seule, pour Artisan Facile) :
   type « Confidentielle », URL de redirection
   `https://artisanfacile.fr/app/superpdp/callback` (doit correspondre à `APP_URL`).
3. **Secrets des Edge Functions** :
   - `SUPERPDP_CLIENT_ID`, `SUPERPDP_CLIENT_SECRET` : l'application ci-dessus.
   - `SUPERPDP_SANDBOX=true` uniquement pour tester avec une application de bac à sable.
   Sans `SUPERPDP_CLIENT_ID`, tout reste inactif (les fonctions répondent
   « non configuré ») : le déploiement du code ne change rien en production.
4. **Fonctions** : `superpdp-connect` et `superpdp-sync` sont déployées par
   l'action GitHub avec les autres.
5. **Planification** (une fois, dans l'éditeur SQL) : créer le secret
   `superpdp_cron_secret` et la tâche `superpdp-sync` toutes les 15 minutes
   (requêtes en commentaire à la fin de la migration).
6. **Annuaire** : à la connexion, l'artisan est inscrit à l'annuaire PPF sous
   son SIREN. S'il y était déjà inscrit par B2BRouter, SUPER PDP le signale :
   il faut d'abord retirer la ligne B2BRouter (`tax_report_settings`).

Points vérifiés au bac à sable (20/12/2026) : facture B2C en franchise, facture
avec TVA 10 % + 20 % et IBAN, avoir 381 ; mentions PMD/PMT/AAB obligatoires
(BR-FR-05) ; `fr:212` ventilé par taux (montant TTC + `value_percent`), refusé
tant que la facture est « en cours de traitement » (le cron réessaie).
