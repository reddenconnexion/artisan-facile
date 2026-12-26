// Page d'aide « Que faire quand… ? » : les fonctions de l'appli racontées par
// situations de chantier plutôt que par menus. Écrit pour un artisan, sans
// jargon : une situation, ce que l'appli y change, trois gestes, un bouton.
//
// Les mots entre « guillemets » sont les libellés exacts de l'appli : quand un
// bouton change de nom, le corriger ici aussi. Données pures (sans React), pour
// que useCases.test.js vérifie que chaque lien mène à une vraie page.
import { MCP_GUIDE_PATH } from '../constants/mcp';

export const USE_CASES_PATH = '/app/guide/cas-usage';

/**
 * Chaque cas : { id, title, benefit, steps, link, note?, pro? }
 *   pro : { required, text } — ce que la formule Pro change (absent = tout est gratuit).
 *     required : true si le cas n'est possible qu'avec le Pro (badge sur la ligne) ;
 *     false si on peut le faire en gratuit, mais que le Pro fait gagner du temps.
 */
export const USE_CASE_GROUPS = [
    {
        id: 'devis',
        label: 'Faire un devis',
        cases: [
            {
                id: 'visite',
                title: 'Je suis chez le client pour chiffrer des travaux',
                benefit: "Plus de carnet à recopier le soir : vous dictez pièce par pièce, l'appli prépare le devis.",
                steps: [
                    "Sur l'écran « Aujourd'hui », touchez « Visite ».",
                    'Touchez « Dicter » et commencez par le lieu : « Cuisine, 4 prises à ajouter, 1 point lumineux ». Ajoutez vos photos.',
                    "Touchez « Terminer », puis « Générer le devis ». Relisez les quantités et les prix avant d'envoyer.",
                ],
                pro: {
                    required: false,
                    text: "Vous dictez sans limite et sans rien régler. En gratuit, il faut installer votre propre clé IA, et vous avez 10 dictées par mois.",
                },
                link: { to: '/terrain?mode=visite', label: 'Démarrer une visite' },
            },
            {
                id: 'deja-fait',
                title: "J'ai déjà fait ce genre de travaux",
                benefit: "L'appli retrouve vos anciens devis et vous propose leurs lignes, avec vos prix.",
                steps: [
                    "Dans un devis, ajoutez une ligne et tapez les premiers mots : « remplacement tableau ».",
                    'Vos anciens devis apparaissent dessous. Touchez une ligne, ou un bloc de travaux entier.',
                    "Si le chantier avait pris plus de temps que prévu, l'appli vous le dit et conseille un prix plus juste.",
                ],
                note: "Rien ne s'affiche tant que vous n'avez pas encore envoyé de devis ressemblant.",
                link: { to: '/app/devis/new', label: 'Nouveau devis' },
            },
            {
                id: 'assistant-ia',
                title: 'Je prépare mon devis avec mon IA (Claude, ChatGPT…)',
                benefit: "Votre assistant dépose le devis directement dans l'appli : rien à copier, rien à retaper.",
                steps: [
                    'Reliez votre assistant à Artisan Facile, une seule fois (2 minutes).',
                    "Travaillez le devis avec lui, puis dites : « Mets ce devis dans Artisan Facile pour M. Martin ».",
                    "Ouvrez le brouillon dans l'appli, relisez-le et envoyez-le vous-même.",
                ],
                note: "L'assistant crée un nouveau brouillon. Il ne modifie pas un devis déjà enregistré et n'envoie rien au client.",
                pro: {
                    required: true,
                    text: 'Votre assistant crée les clients, les rendez-vous et les devis. En gratuit, il répond seulement à vos questions (impayés, agenda, prix).',
                },
                link: { to: MCP_GUIDE_PATH, label: 'Relier mon assistant' },
            },
            {
                id: 'signature',
                title: "Le client est d'accord tout de suite",
                benefit: 'Il signe au doigt sur votre téléphone, avant que vous repartiez.',
                steps: [
                    'Ouvrez le devis et touchez le menu « ⋯ ».',
                    "Choisissez « Faire signer sur l'appareil » et tendez le téléphone au client.",
                    "Le devis passe en « Accepté ». Vous pouvez demander l'acompte aussitôt.",
                ],
                note: "S'il préfère réfléchir, envoyez-lui le devis : il pourra le signer depuis chez lui avec le lien reçu.",
                link: { to: '/app/devis', label: 'Voir mes devis' },
            },
            {
                id: 'tva',
                title: 'Je facture à 10 %, à 5,5 %, ou en sous-traitance',
                benefit: "L'appli calcule la TVA et ajoute la bonne mention sur le document.",
                steps: [
                    'En bas du devis, ouvrez le choix de la TVA.',
                    'Prenez le taux du chantier, ou « Plusieurs taux (ligne par ligne) » si le devis en mélange.',
                    "Vous travaillez pour une autre entreprise du bâtiment ? Choisissez « Autoliquidation (sous-traitance BTP) ».",
                ],
                note: "En micro-entreprise sans TVA, gardez « Sans TVA (franchise, art. 293 B) ».",
                link: { to: '/app/devis/new', label: 'Nouveau devis' },
            },
        ],
    },
    {
        id: 'chantier',
        label: 'Sur le chantier',
        cases: [
            {
                id: 'depannage',
                title: "Je pars en dépannage",
                benefit: 'Rapport, photos, signature et facture se font sur place, à la suite.',
                steps: [
                    "Sur l'écran « Aujourd'hui », touchez « Dépannage ».",
                    'Notez le problème constaté et les travaux réalisés, prenez vos photos, puis faites signer le client.',
                    'Touchez « Facturer cette intervention ».',
                ],
                link: { to: '/terrain?mode=depannage', label: 'Démarrer un dépannage' },
            },
            {
                id: 'avenant',
                title: "Le client demande des travaux en plus",
                benefit: "Vous faites signer un avenant : pas de discussion à la fin sur ce qui était prévu.",
                steps: [
                    "Ouvrez le devis d'origine, menu « ⋯ », puis « Créer un avenant ».",
                    "Ajoutez les travaux en plus. S'il retire quelque chose, touchez « Déduire du devis initial ».",
                    'Envoyez-le au client et attendez sa signature avant de commencer.',
                ],
                link: { to: '/app/devis', label: "Choisir le devis d'origine" },
            },
            {
                id: 'heures',
                title: 'Je veux savoir si mon forfait est rentable',
                benefit: 'Vous comparez le temps prévu au temps passé, et vous ajustez le prix du prochain.',
                steps: [
                    "En arrivant, touchez « J'arrive au chantier ». Si vous passez sur un autre chantier dans la journée, touchez « Changer de chantier ».",
                    "Dans « Heures & rentabilité », indiquez les « Heures prévues au forfait ». C'est un repère pour vous, le client ne le voit pas.",
                    "L'appli vous dit si le chantier est rentable, sous votre taux horaire ou à perte.",
                ],
                link: { to: '/app/heures', label: 'Voir mes heures' },
            },
            {
                id: 'materiel',
                title: 'Je dois commander le matériel du chantier',
                benefit: "La liste d'achats sort du devis : vous n'oubliez rien au comptoir.",
                steps: [
                    'Dans le devis, sous les lignes, touchez « ⋯ » puis « Commander le matériel ».',
                    "Retrouvez tout dans « À commander », classé par chantier. Passez chaque article en « Commandé », puis « Reçu ».",
                    "Pour demander un prix, « Liste fournisseur » donne le matériel sans vos prix de vente.",
                ],
                link: { to: '/app/procurement', label: 'Voir le matériel à commander' },
            },
            {
                id: 'prix-web',
                title: 'Je veux payer mon matériel moins cher',
                benefit: "L'appli cherche le prix de votre référence chez les vendeurs en ligne.",
                steps: [
                    "Dans la bibliothèque de prix, repérez l'article. Il doit avoir une référence fabricant.",
                    'Touchez le globe « Chercher moins cher sur le web ».',
                    "Comparez les vendeurs, puis mettez à jour votre prix d'achat si vous le souhaitez.",
                ],
                note: 'Pour les électriciens et les multi-services. Prix TTC, à vérifier chez le vendeur avant de commander.',
                pro: { required: true, text: 'Vous comparez les vendeurs en une minute, sans ouvrir dix sites.' },
                link: { to: '/app/library', label: 'Ouvrir ma bibliothèque de prix' },
            },
            {
                id: 'sans-reseau',
                title: "Je n'ai pas de réseau sur place",
                benefit: "Vous continuez à travailler, l'appli envoie tout quand le réseau revient.",
                steps: [
                    'Ouvrez la fiche du client et le devis avant de partir : ils restent consultables sans réseau.',
                    'Sur place, prenez vos photos et rédigez votre devis normalement.',
                    "De retour en zone couverte, ouvrez l'appli : le devis s'enregistre et les photos partent.",
                ],
                note: "L'envoi au client et les fonctions d'IA ont besoin du réseau.",
                link: { to: '/app', label: "Aller à « Aujourd'hui »" },
            },
        ],
    },
    {
        id: 'argent',
        label: 'Être payé',
        cases: [
            {
                id: 'acompte',
                title: "Je ne veux pas avancer le matériel",
                benefit: "Le client paie les fournitures avant que vous les commandiez.",
                steps: [
                    'Dans le devis, cochez « Demander un acompte matériel », ou indiquez un pourcentage dans « Acompte à la signature ».',
                    "Une fois le devis signé, menu « ⋯ », puis « Générer Acompte Matériel » ou « Générer Facture d'Acompte ».",
                    "À la fin du chantier, « Générer Facture de Clôture » déduit l'acompte tout seul.",
                ],
                link: { to: '/app/devis', label: 'Voir mes devis' },
            },
            {
                id: 'relance',
                title: 'Le client ne répond pas, ou ne paie pas',
                benefit: 'Le message de relance est déjà écrit. Vous le relisez et vous envoyez.',
                steps: [
                    'Dans la liste des devis et factures, touchez « Suivi » sur la ligne du client.',
                    'Touchez « Relancer le client » : le mail est prêt, vous pouvez le modifier.',
                    "Quand l'argent arrive, touchez « Payée ».",
                ],
                pro: { required: false, text: "L'appli relance toute seule. Vous n'avez plus à y penser." },
                link: { to: '/app/devis', label: 'Voir mes devis et factures' },
            },
            {
                id: 'pilote',
                title: "Je n'ai pas le temps de courir après mes clients",
                benefit: "L'appli relance vos devis et réclame vos factures en retard pendant que vous êtes sur le chantier.",
                steps: [
                    'Ouvrez « Pilote automatique » et activez-le.',
                    'Choisissez « Envoi automatique », ou « Après ma vérification » pour tout relire avant le départ.',
                    "À 18 h, le point du soir vous dit ce qui a été signé, payé et relancé.",
                ],
                note: "Les devis sont relancés après 7, 14 et 21 jours. Un client que vous préférez appeler vous-même ? Décochez « Relances automatiques » sur sa fiche.",
                pro: { required: true, text: "Un seul devis signé grâce à une relance peut rembourser l'abonnement." },
                link: { to: '/app/pilote', label: 'Voir le pilote automatique' },
            },
            {
                id: 'carte',
                title: 'Le client veut payer par carte',
                benefit: "Il paie depuis le lien de la facture, même devant vous. Elle passe en « Payée » toute seule.",
                steps: [
                    'Activez le paiement par carte dans vos réglages, une seule fois. Prévoyez votre SIRET, une pièce d’identité et votre IBAN.',
                    'Envoyez la facture comme d’habitude.',
                    'Le client ouvre le lien et touche « Payer par carte ».',
                ],
                note: 'Stripe, qui gère le paiement, prélève environ 1,5 % + 0,25 € par carte européenne. Artisan Facile ne prend rien.',
                pro: { required: true, text: 'Le client règle tout de suite : plus de virement ou de chèque à attendre.' },
                link: { to: '/app/settings?tab=entreprise#paiement-carte', label: 'Activer le paiement par carte' },
            },
        ],
    },
    {
        id: 'gestion',
        label: 'Gérer mon entreprise',
        cases: [
            {
                id: 'urssaf',
                title: 'Je dois faire ma déclaration URSSAF',
                benefit: "Le chiffre d'affaires à déclarer est déjà calculé d'après vos factures payées.",
                steps: [
                    'Ouvrez « Comptabilité », onglet « Charges URSSAF ».',
                    'Choisissez le mois ou le trimestre.',
                    "Touchez « Copier les montants », puis déclarez-les sur le site de l'URSSAF.",
                ],
                note: "Pensez à marquer « Payée » chaque facture réglée, sinon elle manque au calcul.",
                link: { to: '/app/accounting', label: 'Ouvrir la comptabilité' },
            },
            {
                id: 'facture-electronique',
                title: 'La facture électronique devient obligatoire',
                benefit: "Chaque facture part toute seule à la plateforme agréée, pour vos clients pros comme pour les particuliers.",
                steps: [
                    'Vérifiez que votre SIRET est rempli dans « Mon entreprise ».',
                    "Dans « Envoi & documents », touchez « Connecter mon entreprise à SUPER PDP » : l'accès est gratuit.",
                    "Envoyez vos factures comme d'habitude. Celles de vos fournisseurs arrivent dans « Factures reçues ».",
                ],
                pro: {
                    required: true,
                    text: 'Rien à déposer ni à déclarer vous-même. En gratuit, vos factures sont déjà conformes, mais vous les déposez à la main pour vos clients pros.',
                },
                link: { to: '/app/settings?tab=envoi', label: 'Relier mon entreprise' },
            },
            {
                id: 'avis',
                title: "Je veux plus d'avis Google",
                benefit: 'Le client content reçoit votre lien au bon moment, à la fin du chantier.',
                steps: [
                    "Ajoutez votre lien d'avis Google dans « Mon entreprise ».",
                    'Ouvrez le devis signé ou la facture, puis le menu « ⋯ ».',
                    'Choisissez « Demander un avis » : le message est prêt.',
                ],
                pro: { required: false, text: 'La demande part toute seule quand vous terminez le chantier.' },
                link: { to: '/app/settings?tab=entreprise', label: 'Ajouter mon lien' },
            },
        ],
    },
];
