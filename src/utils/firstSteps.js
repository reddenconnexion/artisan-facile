/**
 * « Premiers pas » : tant qu'un nouvel inscrit n'a pas enregistré son premier
 * vrai devis, l'application se limite à l'essentiel (Devis, Clients,
 * Réglages) et l'accueil ne propose qu'une chose : faire ce premier devis.
 *
 * Constat de décembre 2026 sur les inscrits depuis septembre : 27 comptes,
 * 3 seulement ont fait un devis, 23 ne sont jamais revenus après le premier
 * jour. Les parcours enregistrés montrent des visites d'une quinzaine de pages
 * (Pilote automatique, Comptabilité, Commandes fournisseurs…) sans rien créer,
 * et des formulaires « Nouveau devis » ouverts puis abandonnés.
 *
 * Le devis d'exemple sert à ceux qui n'ont pas de vrai chantier sous la main
 * au moment de s'inscrire : un devis déjà rempli pour leur métier, adressé à
 * un client fictif, pour voir le PDF sans rien saisir.
 */

/**
 * Seuls les comptes créés à partir de cette date passent par les premiers pas :
 * un compte plus ancien qui se sert de l'agenda sans faire de devis ne doit
 * pas voir son menu disparaître du jour au lendemain.
 */
export const FIRST_STEPS_SINCE = '2026-12-07T00:00:00Z';

export const EXAMPLE_CLIENT_NAME = 'Client exemple (à supprimer)';
export const EXAMPLE_CLIENT_NOTES =
    "Client fictif créé pour essayer un devis. Rien ne lui est envoyé : supprimez-le quand vous voulez.";
export const EXAMPLE_TITLE_PREFIX = 'Exemple — ';

import { DEMO_QUOTE_TITLES } from './demoCleanup';

const norm = (s) => (s || '').trim().toLowerCase();
const DEMO_TITLES = new Set(DEMO_QUOTE_TITLES.map(norm));

/** Le client fictif du devis d'exemple. */
export const isExampleClient = (client) =>
    !!client && norm(client.name) === norm(EXAMPLE_CLIENT_NAME);

/** Un devis d'exemple porte le préfixe « Exemple — » dans son titre. */
export const isExampleQuote = (quote) =>
    !!quote && norm(quote.title).startsWith(norm(EXAMPLE_TITLE_PREFIX));

/**
 * Devis fictif de la démo (« Électricité Moreau »), resté dans le compte d'un
 * visiteur qui s'est inscrit depuis la démo.
 */
export const isDemoQuote = (quote) => !!quote && DEMO_TITLES.has(norm(quote.title));

/**
 * Devis et factures de l'artisan, hors devis d'exemple et hors devis fictifs
 * de la démo : un visiteur de la démo qui crée son compte n'a pas encore fait
 * son premier devis.
 */
export const countRealDocuments = (quotes = []) =>
    (quotes || []).filter((q) => !isExampleQuote(q) && !isDemoQuote(q)).length;

/** Le compte peut-il passer par les premiers pas (avant de connaître ses devis) ? */
export const isFirstStepsCandidate = (user, since = FIRST_STEPS_SINCE) => {
    if (!user || user.is_anonymous || !user.created_at) return false;
    const created = new Date(user.created_at).getTime();
    return Number.isFinite(created) && created >= new Date(since).getTime();
};

const material = (description, quantity, unit, price) =>
    ({ description, quantity, unit, price, buying_price: 0, type: 'material' });
const service = (description, quantity, unit, price) =>
    ({ description, quantity, unit, price, buying_price: 0, type: 'service' });

const deplacement = service('Déplacement', 1, 'forfait', 35);

/**
 * Un petit chantier courant par métier, aux prix HT ordinaires : assez
 * réaliste pour que l'artisan reconnaisse son travail, assez court pour qu'il
 * ait envie de changer une ligne.
 */
const EXAMPLES = {
    electricien: {
        title: 'Ajout de prises et d\'un point lumineux en cuisine',
        work_object: 'Création de trois prises de courant sur le plan de travail et d\'un point lumineux au plafond.',
        items: [
            service('Fourniture et pose prise 2P+T 16 A encastrée', 3, 'u', 65),
            service('Création point lumineux plafond avec interrupteur va-et-vient', 1, 'u', 140),
            material('Disjoncteur divisionnaire 20 A', 1, 'u', 18),
            deplacement,
        ],
    },
    plombier: {
        title: 'Remplacement d\'un chauffe-eau 200 L',
        work_object: 'Dépose de l\'ancien chauffe-eau, fourniture et pose d\'un chauffe-eau électrique 200 L vertical.',
        items: [
            material('Chauffe-eau électrique 200 L vertical', 1, 'u', 420),
            material('Groupe de sécurité 3/4"', 1, 'u', 25),
            service('Dépose et évacuation de l\'ancien chauffe-eau', 1, 'forfait', 80),
            service('Pose et raccordement eau et électricité', 1, 'forfait', 250),
        ],
    },
    chauffagiste: {
        title: 'Entretien de chaudière et thermostat programmable',
        work_object: 'Entretien annuel de la chaudière gaz et remplacement du thermostat d\'ambiance.',
        items: [
            service('Entretien annuel chaudière gaz avec attestation', 1, 'forfait', 120),
            material('Thermostat d\'ambiance programmable', 1, 'u', 95),
            service('Pose et paramétrage du thermostat', 1, 'forfait', 60),
        ],
    },
    peintre: {
        title: 'Peinture d\'une chambre de 12 m²',
        work_object: 'Préparation et mise en peinture des murs et du plafond, deux couches.',
        items: [
            service('Protection du chantier (sols, mobilier)', 1, 'forfait', 50),
            service('Préparation des murs : rebouchage, ponçage', 35, 'm²', 8),
            service('Peinture acrylique murs, deux couches', 35, 'm²', 22),
            service('Peinture plafond, deux couches', 12, 'm²', 25),
        ],
    },
    carreleur: {
        title: 'Pose de faïence dans une salle de bain',
        work_object: 'Dépose de l\'ancienne faïence et pose d\'une nouvelle faïence murale.',
        items: [
            service('Dépose de l\'ancienne faïence', 8, 'm²', 15),
            service('Fourniture et pose faïence murale', 8, 'm²', 65),
            service('Joints et finitions', 1, 'forfait', 80),
        ],
    },
    plaquiste: {
        title: 'Création d\'une cloison en plaques de plâtre',
        work_object: 'Cloison 72/48 isolée, bandes et enduit, prête à peindre.',
        items: [
            service('Cloison plaques de plâtre sur ossature 72/48', 10, 'm²', 45),
            material('Isolant laine minérale 45 mm', 10, 'm²', 9),
            service('Bandes et enduit, finition prête à peindre', 10, 'm²', 12),
        ],
    },
    macon: {
        title: 'Construction d\'un muret de clôture',
        work_object: 'Muret en parpaings sur fondation béton, enduit deux faces.',
        items: [
            service('Terrassement de la tranchée', 8, 'ml', 25),
            service('Fondation béton armé', 8, 'ml', 45),
            service('Muret parpaings enduit deux faces', 6, 'm²', 85),
        ],
    },
    menuisier: {
        title: 'Pose d\'une porte intérieure',
        work_object: 'Fourniture et pose d\'un bloc-porte intérieur avec sa poignée.',
        items: [
            material('Bloc-porte intérieur 83 cm', 1, 'u', 180),
            material('Ensemble de poignées sur rosace', 1, 'u', 35),
            service('Dépose de l\'ancienne porte et pose du bloc-porte', 1, 'forfait', 150),
        ],
    },
    charpentier: {
        title: 'Traitement de charpente et remplacement de chevrons',
        work_object: 'Traitement insecticide et fongicide de la charpente, remplacement des chevrons abîmés.',
        items: [
            service('Traitement de charpente par pulvérisation', 60, 'm²', 18),
            service('Remplacement de chevrons', 6, 'ml', 45),
            deplacement,
        ],
    },
    paysagiste: {
        title: 'Taille de haie et tonte',
        work_object: 'Taille de la haie sur deux faces, tonte de la pelouse, évacuation des déchets verts.',
        items: [
            service('Taille de haie deux faces', 30, 'ml', 6),
            service('Tonte de pelouse', 400, 'm²', 0.25),
            service('Évacuation des déchets verts', 1, 'forfait', 60),
        ],
    },
};

const DEFAULT_EXAMPLE = {
    title: 'Petits travaux chez un particulier',
    work_object: 'Interventions de petits travaux et fournitures associées.',
    items: [
        service('Main-d\'œuvre', 3, 'h', 45),
        material('Petites fournitures', 1, 'forfait', 25),
        deplacement,
    ],
};

/**
 * Le devis d'exemple du métier (ou un devis de petits travaux pour « Autre »,
 * « Multi-services »…), titre préfixé « Exemple — ».
 */
export const buildExampleQuote = (trade) => {
    const base = EXAMPLES[trade] || DEFAULT_EXAMPLE;
    return {
        title: `${EXAMPLE_TITLE_PREFIX}${base.title}`,
        work_object: base.work_object,
        items: base.items.map((item) => ({ ...item })),
    };
};
