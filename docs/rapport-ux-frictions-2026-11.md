# Rapport UX : comportement des artisans utilisateurs et points de friction

Date : 28 novembre 2026
Source : base Supabase de production (lecture seule), code de l'application, logs des fonctions.
Périmètre : les artisans **autres que le propriétaire** de l'application. Les comptes de démonstration anonymes, les comptes de test et les deux comptes administrateur sont exclus. Aucune donnée nominative n'apparaît dans ce rapport.

---

## 1. Résumé en cinq lignes

1. **31 artisans** se sont inscrits depuis décembre 2025. **22 d'entre eux (71 %) n'ont utilisé l'application qu'un seul jour** et ne sont jamais revenus.
2. Seuls **7 artisans ont créé un vrai devis ou une vraie facture**, et seulement **3 utilisent encore l'application** régulièrement.
3. **La dictée vocale échoue à 100 % chez les autres artisans** (7 mémos sur 7 en erreur). Cause : le plan gratuit exige une clé API OpenAI personnelle, qu'**aucun des 31 artisans** n'a renseignée.
4. **Le devis n'est presque jamais envoyé depuis l'application** : 1 seul envoi d'e-mail en 11 mois. Les artisans passent le devis directement de « brouillon » à « accepté » (10 fois) plus souvent qu'ils ne l'envoient (8 fois).
5. **43 % des documents restent en brouillon**, et on observe des brouillons créés en doublon à répétition, signe que l'artisan ne retrouve pas son travail ou doute que l'enregistrement a réussi.

---

## 2. Chiffres clés

### Cohorte

| Indicateur | Valeur |
|---|---|
| Artisans inscrits (hors propriétaire, démo, test) | 31 |
| Actifs un seul jour puis plus jamais | 22 (71 %) |
| Revenus au moins une semaine après l'inscription | 5 (16 %) |
| Ont créé au moins un devis ou une facture réel | 7 (23 %) |
| Encore actifs en novembre 2026 | 3 |
| Plan gratuit / Pro | 30 / 1 |
| Clients Stripe créés | 2 |

### Inscription et premier pas

| Indicateur | Valeur |
|---|---|
| Profil complété (raison sociale **et** SIRET) | 14 / 31 |
| Téléphone renseigné | 11 / 31 |
| Logo ajouté | 7 / 31 |
| IBAN renseigné | 7 / 31 |
| Métier dans le profil laissé à « general » | 23 / 31 |
| Clé API IA (OpenAI ou Gemini) renseignée | 0 / 31 |
| Configuration SMTP (envoi d'e-mails) | 0 / 31 |
| Pilote automatique activé | 0 / 31 |

Horaires : 21 inscriptions sur 37 ont lieu **entre 18 h et 23 h**. Les devis sont créés surtout **entre 16 h et 20 h**. Les retours reçus proviennent d'un **téléphone Android**. L'usage réel est donc le soir, sur mobile, après la journée de chantier.

### Documents (devis, factures, avoirs des autres artisans)

| Indicateur | Valeur |
|---|---|
| Documents créés | 58 |
| Encore en brouillon | 25 (43 %) |
| Devis signés électroniquement par un client | 1 |
| Devis consultés via le lien client (portail) | 6 |
| E-mails envoyés depuis l'application | 1 (par 1 artisan) |
| Relances enregistrées | 3 |
| Temps médian de rédaction d'un document | ≈ 4 min |
| Lignes par document (moyenne) | 3,8 |

Transitions de statut observées :

| De → vers | Nombre |
|---|---|
| brouillon → **accepté** (sans passer par « envoyé ») | 10 |
| brouillon → envoyé | 8 |
| envoyé → accepté | 1 |
| autres | 3 |

### Fonctions « intelligentes »

| Indicateur | Valeur |
|---|---|
| Mémos vocaux tentés par les autres artisans | 7 |
| Mémos vocaux en erreur | 7 (100 %) |
| Artisans ayant ouvert et enregistré la page « IA » du profil | 14 |
| Artisans ayant ensuite renseigné une clé | 0 |
| Retours utilisateurs reçus via le formulaire en 11 mois | 2 (dont un « ? ») |

---

## 3. Points de friction, par ordre d'impact

### F1. La dictée vocale est proposée mais ne fonctionne pas pour le plan gratuit

**Constat.** Le bouton « Mémo vocal (10/10) » est affiché à tout artisan gratuit. Chaque enregistrement crée une entrée en base, puis la fonction de transcription répond `400` « Clé API OpenAI non configurée » parce que le plan gratuit n'a accès qu'à une clé personnelle. Résultat : 7 tentatives, 7 échecs, 0 artisan n'a jamais renseigné de clé. Les logs du 24 novembre montrent deux échecs `400` sur la fonction de transcription le même jour pour un artisan inscrit depuis quatre jours.

**Pourquoi c'est grave.** C'est la fonction la plus « magique » de l'application et la première qu'on essaie sur le terrain. Un échec ici fait décrocher immédiatement. Demander à un artisan de créer un compte OpenAI et de coller une clé API n'est pas réaliste.

**Pistes.**
- Offrir un petit quota de dictées avec la clé serveur pour le plan gratuit (par exemple 3 par mois), comme une vraie démonstration, puis proposer le Pro.
- Sinon, ne pas afficher « 10/10 » : afficher le bouton grisé avec « Disponible avec le Pro » et un lien direct.
- Ne pas compter un mémo en erreur dans le quota, et le supprimer de la liste des mémos.
- Même logique pour la génération IA de devis, qui a la même contrainte de clé.

### F2. Aucun « moment déclic » dans la première session

**Constat.** 71 % des artisans ne reviennent jamais après le premier jour. La plupart s'arrêtent avec la bibliothèque de prix auto-importée (7 à 15 références) et rien d'autre : pas de client, pas de devis. Parmi les 7 qui ont créé un document, 3 l'ont fait dans l'heure, les 4 autres sont revenus 1 à 4 jours plus tard.

**Pourquoi.** Après l'inscription, l'artisan arrive sur un tableau de bord vide avec une liste de 5 étapes. Pour obtenir un vrai devis il doit : compléter le profil (SIRET), créer un client, puis le devis. Trois écrans avant la première récompense, le soir, sur téléphone.

**Pistes.**
- Mener directement vers « Créer mon premier devis » dès la première connexion, avec création du client en ligne dans le formulaire et un profil complété **après**, juste avant le PDF (« Il manque votre SIRET pour générer le devis »).
- Préremplir raison sociale, adresse et SIRET depuis l'annuaire des entreprises à partir du seul numéro de SIRET.
- Envoyer un e-mail de rappel à J+2 aux inscrits sans devis, avec un exemple concret de leur métier.

### F3. Le devis sort de l'application pour être envoyé

**Constat.** Un seul e-mail envoyé depuis l'application en 11 mois. Dix devis passés de « brouillon » directement à « accepté ». Zéro configuration SMTP. 6 devis seulement ouverts via le lien client. Une seule signature électronique obtenue.

**Interprétation.** Les artisans téléchargent le PDF et l'envoient par WhatsApp ou depuis leur messagerie habituelle, puis reviennent cocher le statut à la main. Les fonctions de suivi (lecture du devis, relance, signature en ligne, pilote automatique) ne se déclenchent donc jamais.

**Pistes.**
- Faire du bouton « Partager » le geste principal du devis (partage natif du téléphone : WhatsApp, SMS, mail), en partageant **le lien client** et pas seulement le PDF, pour conserver le suivi de lecture et la signature.
- Passer automatiquement le devis en « envoyé » dès qu'il a été partagé ou téléchargé, avec une question discrète « Envoyé au client ? ».
- Quand l'artisan passe un brouillon en « accepté », proposer « Faire signer le client » en un geste.

### F4. Brouillons abandonnés et créés en doublon

**Constat.** 25 documents sur 58 n'ont jamais quitté le brouillon. Un artisan a créé **cinq factures brouillon identiques** (même intitulé, même montant de 80 €) en deux jours, plus deux factures « compteur » en double. Un autre a deux devis « Gazon synthétique » (dont un à 0 € avec une seule ligne) et deux « Entretien jardin » le même jour. Plusieurs brouillons portent un titre vide.

**Interprétation.** L'artisan ne retrouve pas son brouillon, ou n'a pas la certitude qu'il est enregistré, et recommence. Sur mobile, un retour arrière ou une mise en veille suffit à perdre le fil.

**Pistes.**
- Bannière « Reprendre le brouillon de 17 h 42 : Entretien jardin » en haut de la liste des devis et du tableau de bord.
- Alerte à la création : « Un brouillon porte déjà ce titre pour ce client. Le reprendre ? ».
- Message d'enregistrement explicite et visible (« Enregistré à 17 h 42 ») et titre proposé automatiquement à partir de la première ligne.
- Nettoyage : proposer de supprimer les brouillons vides ou à 0 € de plus de 30 jours.

### F5. Le métier choisi à l'inscription n'arrive pas dans le profil

**Constat.** Le formulaire d'inscription demande le métier et le stocke dans les métadonnées du compte. Il sert à importer la bonne bibliothèque de prix, mais le champ « métier » du profil reste à « general » pour 23 artisans sur 31. Or ce champ nourrit la génération IA et les textes personnalisés.

**Piste.** Copier le métier dans le profil à la création du compte (déclencheur côté base ou première connexion). Correction simple, effet immédiat sur la pertinence des devis IA.

### F6. La page IA du profil est visitée puis abandonnée

**Constat.** 14 artisans ont enregistré la page des réglages IA avec **tous les champs vides** (taux horaire, zones de déplacement, instructions). Aucun n'a renseigné de clé. Ils ont donc cherché l'IA, vu une page de configuration technique, et quitté.

**Pistes.**
- Séparer « Mes tarifs » (taux horaire, zones, marge : utile à tous) de « Fournisseur IA » (technique, réservé à qui veut sa propre clé).
- Afficher en tête de page ce que l'IA fait concrètement, avec un exemple de devis généré pour le métier de l'artisan.

### F7. Les données de démonstration suivent l'artisan dans son vrai compte

**Constat.** Deux comptes réels contiennent encore les 3 clients et 6 devis fictifs de la démo (clients « Dupont », devis « thermostat connecté »). L'artisan qui passe de la démo à l'inscription hérite de ce faux jeu de données et doit le supprimer ligne par ligne. Aucun de ces deux comptes n'a ensuite créé de contenu réel.

**Piste.** À la première connexion d'un compte converti depuis la démo : « Supprimer les exemples de la démo ? » en un bouton. Marquer les enregistrements de démo pour les reconnaître.

### F8. Le canal de retour utilisateur ne remonte presque rien

**Constat.** 2 retours en 11 mois, tous deux depuis la page Abonnement. Le premier demandait comment retirer le logo (corrigé depuis). Le rapport hebdomadaire automatique n'a donc qu'un seul vrai retour à analyser.

**Pistes.**
- Mini-sondage contextuel après le premier devis généré en PDF : « Ça s'est bien passé ? » avec un pouce et un champ libre.
- Détecter automatiquement les signaux faibles ci-dessus (mémo en erreur, 3 brouillons identiques) et proposer de l'aide à ce moment-là.

### F9. Inscription à la facturation électronique : erreur technique renvoyée telle quelle

**Constat.** Le 24 novembre, la fonction d'inscription au récepteur de factures électroniques a renvoyé une erreur `422` du prestataire (« VAT Regime can't be blank, Start date must be greater than… »). Il faut vérifier ce que l'écran a affiché à l'utilisateur : si c'est ce message brut en anglais, c'est un point de friction pour une fonction déjà anxiogène.

**Piste.** Vérifier le régime de TVA avant l'appel et afficher une consigne en français (« Indiquez votre régime de TVA dans le profil »).

---

## 4. Ce qui fonctionne

- **Le temps de rédaction** d'un devis est court : 4 minutes en médiane, ce qui est très bon pour un usage mobile.
- **La bibliothèque métier** s'importe automatiquement et toutes les personnes inscrites la reçoivent.
- **Les trois artisans fidèles** (un plaquiste, un plombier, un paysagiste) utilisent l'application sur plusieurs mois, avec factures, rapports d'intervention et relances : le cœur du produit tient.
- **Aucune erreur serveur** sur les 24 dernières heures en dehors des cas décrits ci-dessus.

---

## 5. Plan d'action proposé

| Priorité | Action | Effort estimé | Friction visée |
|---|---|---|---|
| 1 | Quota gratuit de dictées avec la clé serveur, ou bouton grisé « Disponible avec le Pro » | Faible | F1 |
| 2 | Première connexion : aller droit au premier devis, client créé dans le formulaire, SIRET demandé au moment du PDF | Moyen | F2 |
| 3 | Bouton « Partager » natif avec le lien client, statut « envoyé » automatique | Moyen | F3 |
| 4 | Bannière « Reprendre le brouillon » et alerte de doublon | Faible | F4 |
| 5 | Copier le métier d'inscription dans le profil | Très faible | F5 |
| 6 | Séparer « Mes tarifs » de « Fournisseur IA » | Faible | F6 |
| 7 | Bouton « Supprimer les exemples de la démo » | Faible | F7 |
| 8 | Mini-sondage après le premier PDF | Faible | F8 |
| 9 | Message en français sur l'échec d'inscription à la facturation électronique | Faible | F9 |

---

## 6. Limites de l'analyse

- L'échantillon est petit (31 artisans, 7 créateurs de documents). Les pourcentages donnent une tendance, pas une mesure fine.
- L'application n'enregistre pas la navigation (pages vues, clics, abandons de formulaire). Les conclusions reposent sur les traces laissées en base : documents, journaux d'audit, mémos, réglages, et quelques logs serveur limités à 24 heures par requête.
- Le « temps de rédaction » mesure la durée d'ouverture du formulaire ; quelques valeurs extrêmes (formulaire resté ouvert plusieurs heures) ont été écartées par l'usage de la médiane.
- Pour aller plus loin sans alourdir l'application, une simple table d'événements produit (« devis_pdf_téléchargé », « devis_partagé », « brouillon_repris », « memo_erreur ») suffirait à confirmer ou infirmer les hypothèses F2 à F4 dans les trois mois.
