# Rapport UX de suivi : trois semaines après les correctifs

Date : 19 décembre 2026
Période observée : du 5 au 19 décembre 2026 (14 jours).
Rapports précédents : `rapport-ux-frictions-2026-11.md` (28 novembre, référence) et `rapport-ux-frictions-2026-12.md` (5 décembre, J+7).
Source : base Supabase de production (lecture seule), table de suivi `product_events` (navigation, événements produit, échecs serveur), tâches planifiées, logs des fonctions (24 dernières heures).
Périmètre : les artisans **autres que le propriétaire**. Exclus : comptes administrateur, comptes anonymes (démo), comptes de test (dont le compte Pro marqué le 5 décembre). Aucune donnée nominative.

---

## 1. Résumé en cinq lignes

1. **Changement d'échelle** : 29 inscriptions en 14 jours, autant qu'en onze mois. 34 artisans actifs, 17 ont créé 35 vrais documents. Les chiffres deviennent lisibles.
2. **L'activation a basculé** : 24 nouveaux inscrits sur 29 ouvrent le formulaire de devis, 14 enregistrent un document, et le premier document arrive en **7 minutes** (médiane) au lieu de un à quatre jours.
3. **Le devis sort enfin par l'application** : 12 envois par 7 artisans en deux semaines (8 par e-mail, 3 par partage, 1 facture), contre 1 envoi en onze mois ; 9 e-mails, 9 ouvertures, 2 signatures en ligne. La dictée vocale ne produit plus aucune erreur (3 sur 3 réussies).
4. **Le formulaire reste le point dur, surtout sur téléphone** : 83 ouvertures, 41 sorties sans enregistrement (49 %), 65 secondes et 7 modifications en médiane avant de partir. Un artisan mobile l'a ouvert 19 fois, abandonné 17 fois, n'a rien enregistré. L'enregistrement automatique des brouillons, livré le 17 décembre, répond précisément à ce cas et n'a pas encore pu être mesuré.
5. **Ce qui ne marche pas** : la relance d'accueil (13 envois, aucun devis derrière), les questions posées dans l'application (sondage, QCM, aide : 0 réponse sur 11 affichages), et le profil légal incomplet au moment du PDF (11 alertes, 5 artisans, aucun ne complète sur le moment).

---

## 2. Évolution depuis le 5 décembre

| Indicateur | 28 nov. (11 mois) | 28 nov. → 5 déc. (7 j) | 5 → 19 déc. (14 j) |
|---|---|---|---|
| Artisans inscrits (cumul) | 31 | 34 | 62 |
| Inscriptions sur la période | — | 3 | **29** |
| Artisans actifs sur la période | — | 5 | **34** |
| Revenus au moins deux jours distincts | 5 | 2 | **14** |
| Documents réels créés | 58 | 0 | **35** (17 artisans) |
| Délai inscription → premier document (médiane) | 1 à 4 jours | — | **7 min** (14 sur 15 en moins d'une heure) |
| Envois depuis l'application | 1 | 0 | **12** (7 artisans) |
| Dictées : tentées / en erreur | 7 / 7 | 2 / 2 | **3 / 0** |
| Générations IA (compte gratuit) | 0 effectives | 1 | **18** (11 artisans) |
| Signatures en ligne | 1 | 0 | 2 |
| Profils complétés (raison sociale et SIRET) | 14 / 31 | 15 / 34 | 21 / 62 (6 sur la période) |
| Relances d'accueil envoyées / devis derrière | — | 3 / 0 | 13 / 0 |
| Retours utilisateurs | 2 | 0 | 0 |

Hypothèse sur la hausse des inscriptions : les pages métier et le travail de référencement des 28 novembre et 12 décembre, plus les annonces autour de l'assistant IA. Non vérifiable depuis la base (pas de source d'acquisition enregistrée à l'inscription).

---

## 3. Chiffres clés de la période

### Parcours des 29 nouveaux inscrits

| Étape | Artisans | Part |
|---|---|---|
| Ont ouvert l'application | 29 | 100 % |
| Ont ouvert « Nouveau devis » | 24 | 83 % |
| Ont enregistré un document | 14 | 48 % |
| Ont généré un PDF ou envoyé un document | 10 | 34 % |
| Ont envoyé un document au client | 6 | 21 % |
| Sont revenus au moins un autre jour | 10 | 34 % |

Métiers des nouveaux : électriciens 7, maçons 5, plombiers 5, « autre » 5, paysagistes 2, peintres 2, menuisier, carreleur, plaquiste 1 chacun.

### Documents créés (35)

| Statut | Nombre |
|---|---|
| Devis brouillon | 12 |
| Devis envoyé | 12 |
| Devis accepté | 4 |
| Devis payé | 3 |
| Devis refusé | 1 |
| Factures (acceptée, envoyée) | 3 |

4 lignes par document en médiane, 5 minutes de rédaction (médiane), 4 documents générés avec l'IA, aucun sans titre, aucun sans ligne. Transitions : 14 brouillon → envoyé, 3 brouillon → accepté à la main.

### Formulaire « Nouveau devis » (nouveaux événements)

| Mesure | Valeur |
|---|---|
| Ouvertures | 83 (26 artisans) |
| Sorties sans enregistrement | 41 (16 artisans), soit 49 % |
| Dont sans aucune modification | 5 |
| Dont avec un client déjà choisi | 29 |
| Temps avant de partir (médiane) | 65 s |
| Modifications avant de partir (médiane) | 7 |
| Nouveaux documents enregistrés | 19 |
| Brouillons enregistrés automatiquement (depuis le 17 déc.) | 9 |

Lecture : l'artisan ne fuit pas un formulaire vide. Il choisit un client, saisit des lignes, puis part sans enregistrer. Quatre artisans concentrent 30 des 41 abandons, dont un sur téléphone avec 19 ouvertures, 17 abandons, 4 PDF et zéro enregistrement.

### Navigation (1 184 événements, 34 artisans, 121 sessions)

| Page | Vues | Artisans | Temps moyen avant de quitter la page |
|---|---|---|---|
| Accueil | 180 | 32 | 4 min 40 |
| Liste des devis | 129 | 28 | 1 min 34 |
| Devis ouvert | 97 | 18 | 2 min 30 |
| Nouveau devis | 94 | 26 | 10 s avant de passer à la page suivante (le formulaire se poursuit sur l'URL du devis créé) |
| Clients | 88 | 18 | 1 min |
| Réglages | 40 | 17 | 1 min 20 |
| Agenda | 38 | 11 | 1 min 10 |
| Bibliothèque | 31 | 8 | 44 s |

Dernière page des sessions : accueil 38, devis ouvert 20, nouveau devis 19, bibliothèque 9, agenda 9.

Appareils : téléphone 531 événements (20 artisans, dont 5 avec l'application installée), ordinateur 527 (15 artisans). **Les artisans sont désormais majoritairement sur téléphone.**

### Mécanismes et correctifs

| Mécanisme | Constat |
|---|---|
| Dictée vocale gratuite (F1) | 3 dictées, 3 réussies, 0 erreur serveur consignée. Corrigé en conditions réelles. |
| Envoi et partage (F3) | 12 envois : 8 e-mails de devis, 3 partages natifs, 1 e-mail de facture. 9 e-mails ouverts sur 9. 14 consultations du portail client. 2 signatures en ligne. |
| « Envoyé » automatique après PDF (F3) | 3 déclenchements (2 artisans), aucune annulation. |
| Signature proposée après « accepté » à la main (F3) | 1 cas, proposition affichée, non suivie. |
| Bandeau « Reprendre le brouillon » (F4) | 3 reprises depuis la liste. |
| Alerte de doublon (F4) | 7 détections (6 artisans). |
| Alerte profil incomplet au PDF (F2) | 11 alertes, 5 artisans ; aucun n'a complété le profil dans la foulée. 6 profils complétés sur la période par d'autres voies. |
| Préremplissage SIRET depuis l'annuaire (F2) | **0 utilisation** en 14 jours. |
| Relance d'accueil J+2 (F2) | 13 envois, 14 exécutions du cron réussies ; 0 document créé après réception ; 2 destinataires sont revenus sans rien créer. |
| Nettoyage de la démo (F7) | 1 nettoyage (6 devis, 3 clients). 9 clients fictifs subsistent dans d'autres comptes convertis depuis la démo (18 essais anonymes sur la période). |
| Mini-sondage après le premier PDF (F8) | 2 affichages, 2 fermetures, 0 réponse. |
| Signaux faibles → aide (F8) | 5 propositions (4 artisans), 0 acceptée. |
| QCM « artisan actif » (nouveau, 11 déc.) | 4 affichages, 4 fermetures à la première étape. |
| Premiers pas (nouveau, 7 déc.) | 33 clics « premier devis » (15 artisans), 16 parcours terminés (12 artisans). |
| Annuaire DGFIP (F9) | 22 artisans inscrits, 0 erreur. |
| Serveur | 345 exécutions du pilote automatique, 14 de la relance, aucune erreur consignée ; logs des 24 h propres, hormis 7 appels non authentifiés sur l'assistant IA (sondes). |

---

## 4. Points de friction, par ordre d'impact

### H1. Le formulaire de devis se quitte sans enregistrer, surtout sur téléphone

**Constat.** 41 sorties sans enregistrement sur 83 ouvertures. Dans 29 cas le client était choisi, en médiane 7 modifications avaient été faites. L'artisan le plus touché, sur téléphone : 19 ouvertures, 17 abandons, 4 PDF générés, aucun enregistrement, deux alertes « profil incomplet », deux propositions d'aide ignorées. Il produit des PDF sans jamais sauvegarder.

**Interprétation.** Sur téléphone, le bouton Enregistrer n'était pas toujours accessible (corrigé le 16 décembre, « barre Enregistrer / Envoyer réellement fixe ») et le brouillon se perdait au retour arrière. L'enregistrement automatique des brouillons (17 décembre) a déjà produit 9 brouillons en deux jours : c'est la bonne réponse, à confirmer.

**Pistes.**
- Mesurer d'ici au prochain rapport la part d'abandons sans brouillon automatique ; elle devrait tendre vers zéro.
- Dire clairement « Brouillon enregistré automatiquement à 17 h 42 » dans le formulaire, pour que l'artisan ne ressente plus le besoin de générer un PDF pour « garder » son travail.
- Sur téléphone, le PDF ne devrait pas être le premier geste : proposer « Enregistrer et envoyer » avant « PDF ».

### H2. Le profil légal reste incomplet et personne ne le complète au moment du PDF

**Constat.** 21 profils complets sur 62. 11 alertes « il manque votre SIRET » au moment du PDF, 5 artisans, aucun passage par le profil dans la foulée. Le bouton de préremplissage depuis l'annuaire des entreprises, placé dans les réglages, n'a été utilisé par personne.

**Interprétation.** L'alerte arrive au mauvais moment (l'artisan veut son PDF) et renvoie vers une page de réglages. Le bouton SIRET n'est visible que si l'artisan va dans les réglages et saisit un SIRET complet.

**Pistes.**
- Dans l'alerte PDF, demander le SIRET **sur place** (un champ, le préremplissage de l'annuaire, un bouton « Compléter et générer ») au lieu de renvoyer vers les réglages.
- Faire du SIRET la deuxième étape des « Premiers pas », juste après le premier devis, avec le même préremplissage.

### H3. Les questions posées dans l'application sont systématiquement fermées

**Constat.** Mini-sondage après PDF : 0 réponse sur 2. QCM « artisan actif » : 0 réponse sur 4, fermé dès la première étape. Propositions d'aide après signaux faibles : 0 acceptée sur 5. Retours spontanés : 0. Au total 0 sur 11 sollicitations.

**Interprétation.** L'artisan est en train de faire quelque chose quand la question tombe. Trois mécanismes différents se superposent désormais sur les mêmes moments.

**Pistes.**
- Garder un seul mécanisme d'interruption, le plus discret (une ligne en bas du PDF généré : « Un souci ? Dites-le nous »), et supprimer les deux autres.
- Déplacer la collecte hors de l'application : e-mail à J+7 avec une seule question et réponse en un clic, ou un appel téléphonique aux 10 artisans revenus plusieurs jours, qui vaudra plus que tous les formulaires.

### H4. La relance d'accueil n'active personne

**Constat.** 13 e-mails envoyés en deux semaines, 0 document créé ensuite, 2 destinataires revenus sans rien faire. Dans le même temps, 14 des 29 inscrits ont créé un document **sans** relance, en 7 minutes en médiane.

**Interprétation.** Ceux qui vont créer un devis le font tout de suite. Ceux qui ne l'ont pas fait à J+2 ne sont pas retenus par un e-mail générique. Les e-mails de documents sont ouverts à 100 % ; la relance n'a pas de suivi d'ouverture, on ne sait pas si elle est lue.

**Pistes.**
- Ajouter le pixel d'ouverture déjà utilisé sur les e-mails de documents.
- Changer le contenu : une question ouverte et personnelle (« Qu'est-ce qui vous a arrêté ? Répondez en une ligne ») plutôt qu'un exemple de devis.
- Arrêter la relance si l'artisan n'a jamais confirmé son e-mail ou n'a ouvert l'application qu'une fois moins de 2 minutes : la cible n'existe pas.

### H5. Les exemples de la démo s'accumulent à nouveau

**Constat.** 9 clients fictifs dans des comptes réels (6 le 5 décembre). 18 essais anonymes de la démo sur la période, donc davantage de conversions qui héritent des exemples. Un seul artisan a utilisé le bandeau de nettoyage.

**Piste.** Supprimer les exemples automatiquement à la conversion démo → compte, sans bandeau, sauf si un vrai document s'y rattache. Le profil fictif n'est déjà plus injecté depuis le 17 décembre.

### H6. L'accueil retient longtemps sans mener quelque part

**Constat.** Accueil : 180 vues, 4 min 40 en moyenne avant de passer à la page suivante, dernière page de 38 sessions sur 121. C'est la page la plus « collante » et la plus quittée.

**Interprétation.** L'accueil accumule : premiers pas, exemples balayables, pilote, QCM, bandeaux. Un artisan qui a un devis à faire y perd du temps ; un artisan qui n'en a pas y regarde puis s'en va.

**Piste.** Mesurer sur quoi les artisans cliquent dans l'accueil (un événement par bloc) avant de réorganiser ; viser un accueil à deux gestes : « Nouveau devis » et « Mes devis en cours ».

### F9. Régime de TVA B2BRouter (reste du plan initial)

22 artisans inscrits à l'annuaire, aucune erreur sur la période. Le prestataire n'a plus demandé le régime de TVA depuis la correction de la date de début. Le point reste ouvert mais n'est plus bloquant.

---

## 5. Ce qui fonctionne

- **L'activation.** Premier document en 7 minutes en médiane, 48 % des nouveaux inscrits enregistrent un document, 34 % reviennent. Le rapport initial comptait 23 % de créateurs en onze mois.
- **L'envoi par l'application** a décollé : 12 envois, 100 % d'ouverture des e-mails, 14 consultations du portail, 2 signatures en ligne. Le partage natif sur téléphone est utilisé (3 fois).
- **La dictée vocale** fonctionne pour tous (3 sur 3), **l'IA** est utilisée par 11 artisans gratuits (18 générations).
- **Les bandeaux de brouillon** servent : 3 reprises, 7 doublons évités.
- **La chaîne technique** : 345 exécutions du pilote, 14 relances, 22 inscriptions DGFIP, zéro échec consigné.
- **Le suivi** fait son travail : les frictions de ce rapport sont décrites à partir de mesures, plus d'intuitions.

---

## 6. Plan d'action proposé

| Priorité | Action | Effort | Friction |
|---|---|---|---|
| 1 | Confirmer l'effet de l'enregistrement automatique ; message « brouillon enregistré à … » visible ; « Enregistrer et envoyer » avant « PDF » sur téléphone | Faible | H1 |
| 2 | SIRET demandé sur place dans l'alerte PDF, avec préremplissage de l'annuaire ; SIRET en deuxième étape des premiers pas | Moyen | H2 |
| 3 | Un seul mécanisme de sollicitation dans l'application ; collecte des retours par e-mail J+7 ou par téléphone | Faible | H3 |
| 4 | Relance d'accueil : pixel d'ouverture, question ouverte, cible restreinte | Faible | H4 |
| 5 | Nettoyage automatique des exemples à la conversion depuis la démo | Faible | H5 |
| 6 | Événements de clic par bloc de l'accueil, puis simplification | Moyen | H6 |
| 7 | Enregistrer la source d'acquisition à l'inscription (page d'entrée, référent) pour comprendre la hausse | Faible | mesure |

---

## 7. Limites de l'analyse

- **Correctifs tout frais** : enregistrement automatique (17 déc.), barre fixe mobile (16 déc.), démo sans faux profil (17 déc.) n'ont que deux jours de recul.
- **Comptes convertis depuis la démo** : ils ne sont pas distingués des inscriptions directes dans les chiffres de cohorte ; une partie des 29 inscrits a d'abord essayé la démo.
- **Logs serveur limités à 24 heures** ; les échecs sont désormais consignés en base, et il n'y en a eu aucun sur la période.
- **Source d'acquisition inconnue** : la hausse des inscriptions ne peut pas être attribuée.
- **Ouverture des relances d'accueil non mesurée** (pas de pixel sur ces e-mails).
