# Rapport UX de suivi : sept jours après les correctifs

Date : 5 décembre 2026
Période observée : du 28 novembre (déploiement des correctifs) au 5 décembre 2026, 8 h 30.
Rapport de référence : `rapport-ux-frictions-2026-11.md` (28 novembre 2026).
Source : base Supabase de production (lecture seule), table de suivi `product_events` créée le 28 novembre, réponses des tâches planifiées, logs des fonctions (24 dernières heures seulement, voir les limites).
Périmètre : les artisans **autres que le propriétaire** de l'application. Exclus : les deux comptes administrateur, les comptes anonymes (démo), les comptes de test. Aucune donnée nominative.

---

## 1. Résumé en cinq lignes

1. **Semaine calme** : 3 inscriptions, 5 artisans ont ouvert l'application, 2 sont revenus plusieurs jours. Trop peu de volume pour mesurer statistiquement l'effet des correctifs ; ce rapport décrit des parcours individuels.
2. **Aucun devis réel créé par un artisan cette semaine.** Les 10 documents de la semaine viennent d'un seul compte Pro et ont tous été créés à la même seconde avec des clients fictifs : c'est un jeu de données de test, pas de l'activité.
3. **Le suivi de navigation fonctionne** (342 événements, dont 79 pour les autres artisans) et révèle déjà un point précis : **deux ouvertures du formulaire de devis, zéro enregistrement**, en moins d'une minute à chaque fois.
4. **Les mécanismes déployés tournent** : relance d'accueil envoyée à 3 inscrits, 16 artisans inscrits à l'annuaire DGFIP sans erreur, cron et fonctions sans échec sur les 24 dernières heures. Mais aucun artisan n'a encore déclenché les correctifs visibles (dictée, partage, doublon, sondage) : ils restent à valider en conditions réelles.
5. **Deux nouvelles frictions structurelles** : la rétention des logs serveur est tombée à 24 heures (impossible de diagnostiquer après coup), et les comptes de test se mêlent aux vrais artisans dans toutes les statistiques.

---

## 2. Évolution depuis le 28 novembre

| Indicateur | 28 novembre (11 mois) | Semaine du 28 nov. au 5 déc. |
|---|---|---|
| Artisans inscrits (hors propriétaire, démo, test) | 31 | 34 (+3) |
| Inscriptions sur la période | — | 3 |
| Artisans actifs sur la période | — | 7 (dont 5 avec navigation tracée) |
| Revenus au moins deux jours distincts | 5 sur 11 mois | 2 sur 7 jours |
| Documents créés par de vrais artisans | 58 | 0 (10 documents de test) |
| Dictées vocales tentées / en erreur | 7 / 7 | 2 / 2 (le 28 nov. à 15 h 46, **avant** le déploiement du correctif) |
| Envois d'e-mail depuis l'application | 1 | 0 |
| Profils complétés (raison sociale et SIRET) | 14 / 31 | 15 / 34 (+1, le jour de l'inscription) |
| Profils encore au métier « general » | 23 | 3 (rattrapage du 28 nov.) |
| Profils fictifs de démo | 2 | 0 |
| Retours utilisateurs | 2 | 0 |
| Essais de la démo anonyme | — | 4 |

Lecture : les correctifs de données (métier, profil fictif) ont produit leur effet immédiatement. Les correctifs de parcours n'ont pas encore rencontré d'artisan au bon moment.

---

## 3. Chiffres clés de la semaine

### Cohorte

| Nouveaux inscrits | Métier | Profil complété | Devis | Revenu | Relance J+2 reçue |
|---|---|---|---|---|---|
| 28 nov. | peintre | non | 0 | non | oui (1er déc.) |
| 1er déc. | autre | non | 0 | non | oui (4 déc.) |
| 4 déc. | autre | **oui, le jour même** | 0 | pas encore | pas encore |

Artisans déjà inscrits et actifs cette semaine : un carreleur (inscrit le 24 nov., 6 jours d'activité sur 7, téléphone, application installée), un artisan « autre » (inscrit le 20 nov., 2 jours), un plaquiste (le fidèle du rapport initial, une connexion), et le compte Pro de test.

### Navigation (autres artisans, 79 pages vues, 18 sessions)

| Page | Vues | Artisans | Temps moyen avant de quitter la page |
|---|---|---|---|
| Accueil | 24 | 5 | 16 s |
| Agenda | 19 | 3 | **≈ 11 min** |
| Liste des devis | 7 | 3 | 10 s |
| Clients | 6 | 5 | 34 s |
| Réglages | 3 | 3 | ≈ 5 min 30 |
| Nouveau client | 3 | 3 | 31 s |
| **Nouveau devis** | **2** | **2** | **42 s, aucun enregistrement** |
| Ressources, chantiers, bibliothèque, abonnement… | 1 à 4 | 1 à 2 | < 40 s |

Dernière page des sessions : agenda (8 sessions), accueil (4), ressources (3).

Appareils : un artisan utilise l'application installée sur téléphone (32 événements), trois sont sur ordinateur (38 événements), un sur téléphone sans installation.

### Fonctionnement des mécanismes

| Mécanisme | Constat |
|---|---|
| Relance d'accueil J+2 | 6 exécutions du cron réussies, 3 e-mails envoyés. Aucun devis créé après réception. Le carreleur était déjà actif chaque jour ; les deux autres n'ont pas rouvert l'application. |
| Annuaire DGFIP | 16 artisans inscrits, aucune erreur en base ; un appel réussi dans les 24 dernières heures. |
| IA pour un compte gratuit | 1 génération réussie en décembre par un artisan gratuit (compteur incrémenté). |
| Dictée vocale gratuite | Aucune tentative depuis le déploiement. Les 2 erreurs de la semaine datent d'avant. |
| Partage natif, bandeau doublon, reprise de brouillon, sondage après PDF, nettoyage de la démo | Aucun déclenchement : aucun artisan n'a créé de devis ni généré de PDF. |
| Pilote automatique | 176 exécutions horaires réussies. |

---

## 4. Points de friction, par ordre d'impact

### G1. Le formulaire de devis est ouvert puis abandonné en moins d'une minute

**Constat.** Deux artisans différents ont ouvert « Nouveau devis » cette semaine, y sont restés 42 secondes en moyenne, et sont repartis sans rien enregistrer. Trois autres ont ouvert « Nouveau client » et sont partis en 31 secondes. Sur l'ensemble des 34 artisans, aucun devis réel n'a été créé en sept jours.

**Interprétation.** Le premier contact avec le formulaire décourage : il arrive sur une page dense alors que l'artisan veut juste « taper trois lignes ». Les correctifs du 28 novembre (titre proposé, client créé au passage) interviennent plus tard dans le parcours, à l'enregistrement : ils ne sont jamais atteints.

**Pistes.**
- Mode « devis express » à l'ouverture : trois champs visibles (client, intitulé, première ligne), le reste replié, avec un bouton « Enregistrer le brouillon » immédiat.
- Instrumenter l'abandon : événement à l'ouverture du formulaire et à sa fermeture avec le nombre de champs touchés, pour savoir où le regard s'arrête.
- Reprendre le fil : si un artisan quitte le formulaire sans enregistrer, le lui proposer à sa prochaine visite (« Vous commenciez un devis »).

### G2. L'agenda est la vraie page d'accueil des artisans mobiles

**Constat.** L'artisan le plus assidu ouvre l'application installée sur son téléphone presque chaque jour, va dans l'agenda, y reste longtemps, et c'est là qu'il quitte l'application. Huit sessions sur dix-huit se terminent sur l'agenda.

**Nuance.** Une boucle de rechargement de l'agenda a été corrigée le 1er décembre ; une partie du temps mesuré avant cette date peut être artificielle.

**Pistes.**
- Sur téléphone, proposer l'agenda du jour comme premier écran, avec un bouton « Devis pour ce rendez-vous » qui préremplit client et adresse.
- Mesurer après le correctif du 1er décembre si le temps passé reste élevé (usage réel) ou retombe (ancien bogue).

### G3. La relance d'accueil ne ramène pas les inscrits qui n'ont rien fait

**Constat.** Trois e-mails envoyés, aucun retour dans l'application pour les deux inscrits inactifs. Le troisième était déjà actif.

**Interprétation.** Un e-mail générique à J+2 ne suffit pas quand l'artisan n'a rien vu de concret au premier passage. La délivrabilité n'a pas pu être vérifiée (pas d'accès aux statuts d'envoi ici).

**Pistes.**
- Vérifier chez Resend que les trois e-mails ont été remis et ouverts.
- Rendre la relance plus personnelle : première ligne reprenant le métier et le secteur déclarés, objet en forme de question.
- Ajouter une relance à J+7 différente : non plus « faites un devis » mais « dites-nous ce qui vous a manqué », avec un lien de réponse en un clic.

### G4. Les comptes de test polluent toutes les mesures

**Constat.** Le seul compte Pro parmi les « autres artisans » a reçu dix documents, six clients et quatre factures numérotées **à la même seconde**, avec des adresses `example.com`. C'est un jeu de données de test, vraisemblablement lié aux essais de l'assistant IA déployé cette semaine. Il compte pourtant comme un artisan actif, un Pro, et dix documents dans toutes les statistiques.

**Pistes.**
- Marquer explicitement les comptes de test (par exemple une colonne `is_test` sur le profil, ou une convention d'e-mail déjà prévue avec `+test`), et les exclure des statistiques administrateur et des rapports.
- Ne pas attribuer de numéros de facture légaux (`FAC-2026-0001` à `0004` ici) à un compte de test : la numérotation est séquentielle et opposable.

### G5. Les logs serveur ne couvrent plus que 24 heures

**Constat.** Le 28 novembre, les logs des fonctions remontaient à plusieurs semaines. Aujourd'hui, toute requête au-delà de 24 heures revient vide. Les deux dictées en erreur du 28 novembre ne peuvent plus être diagnostiquées, et le rapport hebdomadaire ne peut plus s'appuyer sur les logs.

**Pistes.**
- Écrire côté serveur, dans `product_events`, un événement pour chaque échec significatif d'une fonction (transcription, IA, envoi d'e-mail, annuaire), avec le code et la raison : durable, interrogeable, sans donnée nominative.
- Vérifier le plan Supabase et la rétention des logs ; activer un export si nécessaire.

### G6. Exemples de démo encore présents dans deux comptes dormants

**Constat.** Six clients fictifs subsistent dans les deux comptes convertis depuis la démo avant le 28 novembre. Le bandeau de suppression ne s'affiche qu'à l'ouverture de l'accueil, et ces deux artisans ne sont pas revenus. Les profils fictifs, eux, ont bien été nettoyés.

**Piste.** Nettoyage côté base pour ces deux comptes précis, après vérification qu'aucun vrai document ne s'y rattache (aucun ne s'y rattache aujourd'hui).

---

## 5. Ce qui fonctionne

- **Le suivi de navigation** est en place et exploitable dès la première semaine : il a suffi pour repérer l'abandon du formulaire de devis, invisible jusqu'ici.
- **Les correctifs de données** ont agi tout de suite : métier correct sur 31 profils sur 34, plus aucun profil fictif.
- **Un nouvel inscrit a complété son profil le jour même** (raison sociale et SIRET), ce qui n'arrivait qu'à un inscrit sur deux auparavant.
- **La chaîne technique tient** : 176 exécutions du pilote automatique, 6 relances d'accueil, 16 inscriptions DGFIP, zéro erreur serveur sur les 24 dernières heures. La génération IA fonctionne pour un compte gratuit sans clé.
- **Le fidèle du rapport initial** (plaquiste) est toujours là.

---

## 6. Plan d'action proposé

| Priorité | Action | Effort | Friction |
|---|---|---|---|
| 1 | Mode « devis express » à l'ouverture du formulaire, et événements d'ouverture / abandon | Moyen | G1 |
| 2 | Marquer et exclure les comptes de test ; ne pas numéroter leurs factures | Faible | G4 |
| 3 | Événements serveur durables pour les échecs des fonctions | Faible | G5 |
| 4 | Vérifier la délivrabilité des relances ; relance J+7 « qu'est-ce qui vous a manqué ? » | Faible | G3 |
| 5 | Agenda du jour comme premier écran sur téléphone, avec « Devis pour ce rendez-vous » | Moyen | G2 |
| 6 | Nettoyer les six clients fictifs des deux comptes dormants | Très faible | G6 |
| 7 | Régime de TVA à envoyer à B2BRouter (reste du plan initial, documentation du prestataire à obtenir) | Faible | F9 |

---

## 7. Limites de l'analyse

- **Sept jours et cinq artisans actifs** : les pourcentages n'ont pas de sens, le rapport décrit des parcours individuels. Il faudra quatre à six semaines de suivi pour mesurer l'effet des correctifs de parcours.
- **Les correctifs visibles n'ont pas été exercés** : aucun devis créé, aucun PDF généré, aucune dictée tentée depuis le 28 novembre. Leur fonctionnement a été vérifié techniquement (tests, appel direct des fonctions), pas en usage réel.
- **Logs serveur limités à 24 heures** (voir G5).
- **Délivrabilité des e-mails non vérifiée** depuis cette analyse.
- **Nouveautés de la semaine** (assistant IA connecté, agenda en vue semaine, photos de chantier) : elles modifient le produit observé et ne font pas partie des correctifs mesurés.
- Le prochain rapport gagnera à inclure : taux d'ouverture des relances, événements d'ouverture et d'abandon du formulaire, et une vue par artisan réel une fois les comptes de test marqués.
