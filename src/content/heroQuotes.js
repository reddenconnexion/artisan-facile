// Devis d'exemple de la page d'accueil : un par métier, un seul affiché à la
// fois (carrousel balayable, voir components/HeroQuoteCarousel.jsx).
// Les montants sont saisis en chiffres : les totaux sont calculés à l'affichage,
// ils ne peuvent donc pas se désaccorder des lignes.
// Chaque devis garde la même forme (3 lignes de main d'œuvre, 4 de fournitures,
// 4 réserves) pour que la carte ne change presque pas de hauteur d'un métier à l'autre.

const AVENANT = "Tout travail supplémentaire fera l'objet d'un avenant signé avant exécution.";

export const HERO_QUOTES = [
    {
        id: 'electricien',
        label: 'Électricien',
        emoji: '⚡',
        company: 'Électricité Moreau',
        objet: 'Remplacement du tableau électrique et création de prises en cuisine',
        description:
            "Remplacement du tableau existant par un tableau neuf avec protections différentielles 30 mA, et création de 6 prises sur plan de travail. Les circuits créés ou remplacés sont réalisés selon la norme NF C 15-100 ; le reste de l'installation reste en l'état.",
        labor: [
            { label: "Dépose de l'ancien tableau, pose et raccordement du nouveau", detail: 'Repérage et étiquetage de chaque circuit, contrôle des serrages', qty: 6, unit: 'h', pu: 55 },
            { label: 'Création de 6 prises sur plan de travail', detail: 'Saignées, câble 2,5 mm² sous gaine, rebouchage au plâtre', qty: 4, unit: 'h', pu: 55 },
            { label: 'Essais, mesures et mise en service', detail: 'Test des différentiels, mesure de la terre, schéma remis au client', qty: 1, unit: 'h', pu: 55 },
        ],
        supplies: [
            { label: 'Tableau électrique 3 rangées 39 modules', detail: 'Coffret avec porte, bornier de terre et peignes de raccordement', qty: 1, pu: 189 },
            { label: 'Interrupteur différentiel 40 A 30 mA type A', detail: 'Un par rangée, protège cuisson et lave-linge', qty: 2, pu: 72 },
            { label: 'Disjoncteur divisionnaire courbe C 10 à 32 A', detail: 'Un par circuit, calibré selon la section du câble', qty: 10, pu: 12.5 },
            { label: 'Prise 2P+T 16 A encastrée', detail: "Boîte d'encastrement et plaque de finition comprises", qty: 6, pu: 16 },
        ],
        reserves: [
            "Devis établi sous réserve de l'état des supports et des réseaux existants, non visibles avant démontage.",
            'Seuls les circuits créés ou remplacés sont mis en conformité.',
            'Peinture et finitions après saignées non comprises.',
            AVENANT,
        ],
    },
    {
        id: 'plombier',
        label: 'Plombier',
        emoji: '🔧',
        company: 'Plomberie Garnier',
        objet: "Remplacement du chauffe-eau et création d'une alimentation lave-linge",
        description:
            "Remplacement du chauffe-eau électrique existant par un modèle 200 L neuf, avec groupe de sécurité, et création d'une arrivée d'eau et d'une évacuation pour lave-linge dans le cellier. Le reste de l'installation reste en l'état.",
        labor: [
            { label: "Vidange et dépose de l'ancien chauffe-eau, pose du nouveau", detail: 'Fixation murale, raccordement eau froide, eau chaude et évacuation', qty: 3, unit: 'h', pu: 52 },
            { label: "Création de l'alimentation et de l'évacuation lave-linge", detail: 'Piquage sur réseau existant, robinet dédié, siphon et évacuation PVC', qty: 2, unit: 'h', pu: 52 },
            { label: "Mise en eau, essais d'étanchéité et mise en service", detail: 'Contrôle des raccords sous pression, réglage de la température', qty: 1, unit: 'h', pu: 52 },
        ],
        supplies: [
            { label: 'Chauffe-eau électrique vertical 200 L', detail: 'Résistance stéatite, protection anticorrosion, garantie cuve 5 ans', qty: 1, pu: 489 },
            { label: 'Groupe de sécurité et siphon', detail: 'Remplacés systématiquement avec le chauffe-eau', qty: 1, pu: 48 },
            { label: 'Réducteur de pression, flexibles et raccords', detail: 'Raccords diélectriques compris', qty: 1, pu: 85 },
            { label: 'Robinet lave-linge, tube multicouche et évacuation PVC', detail: 'Colliers et fixations compris', qty: 1, pu: 42 },
        ],
        reserves: [
            "Devis établi sous réserve de l'état des canalisations existantes, non visibles avant démontage.",
            "Raccordement électrique du chauffe-eau sur la ligne existante, supposée conforme.",
            "Reprise de faïence, de peinture ou d'habillage non comprise.",
            AVENANT,
        ],
    },
    {
        id: 'macon',
        label: 'Maçon',
        emoji: '🧱',
        company: 'Maçonnerie Lefèvre',
        objet: "Création d'une dalle béton pour terrasse de 20 m²",
        description:
            "Réalisation d'une dalle béton armé de 12 cm d'épaisseur sur hérisson compacté, avec pente d'écoulement de 1,5 % vers le jardin, finition talochée prête à recevoir un carrelage.",
        labor: [
            { label: 'Décaissement, hérisson et mise en place du coffrage', detail: 'Compactage du fond de forme, réglage des niveaux et de la pente', qty: 8, unit: 'h', pu: 48 },
            { label: 'Pose du film, du treillis soudé et coulage du béton', detail: 'Treillis calé à mi-épaisseur, tirage à la règle', qty: 6, unit: 'h', pu: 48 },
            { label: 'Talochage, joints de dilatation et décoffrage', detail: 'Joint de désolidarisation contre la façade, nettoyage du chantier', qty: 3, unit: 'h', pu: 48 },
        ],
        supplies: [
            { label: 'Béton prêt à l’emploi C25/30 livré par toupie', detail: '20 m² sur 12 cm, marge de coulage comprise', qty: 2.5, unit: 'm³', pu: 135 },
            { label: 'Treillis soudé ST25C', detail: 'Panneaux 2,40 × 6 m, recouvrement compris', qty: 2, pu: 32 },
            { label: 'Grave 0/31,5 pour hérisson', detail: 'Livrée sur chantier', qty: 3, unit: 't', pu: 38 },
            { label: 'Coffrage, film polyane et joints de dilatation', detail: 'Planches, piquets et cales de treillis compris', qty: 1, pu: 95 },
        ],
        reserves: [
            'Devis établi sous réserve de la nature du sol et de l’absence de réseaux enterrés non signalés.',
            'Accès de la toupie au chantier à la charge du client ; pompe à béton non comprise.',
            'Évacuation des terres au-delà de 3 m³ et revêtement de finition non compris.',
            AVENANT,
        ],
    },
    {
        id: 'peintre',
        label: 'Peintre',
        emoji: '🖌️',
        company: 'Peinture Blanchard',
        objet: "Remise en peinture du séjour et de l'entrée, murs et plafonds",
        description:
            "Préparation des supports puis mise en peinture des murs et plafonds du séjour et de l'entrée (environ 95 m² de surfaces) : une couche d'impression et deux couches de finition, teintes au choix du client.",
        labor: [
            { label: 'Protection des sols et du mobilier, lessivage des supports', detail: 'Bâchage, masquage des menuiseries et des prises', qty: 3, unit: 'h', pu: 42 },
            { label: 'Rebouchage des fissures, enduit et ponçage', detail: 'Reprise des trous de chevilles, ratissage localisé', qty: 6, unit: 'h', pu: 42 },
            { label: 'Impression et deux couches de finition', detail: 'Plafonds en mat, murs en velours lessivable', qty: 12, unit: 'h', pu: 42 },
        ],
        supplies: [
            { label: 'Peinture acrylique velours murs, 10 L', detail: 'Lessivable, teinte au choix du client', qty: 2, pu: 96 },
            { label: 'Peinture acrylique mate plafonds, 10 L', detail: 'Blanc, sans reprise', qty: 1, pu: 78 },
            { label: "Sous-couche d'impression, 10 L", detail: 'Bloque le fond et unifie les supports', qty: 1, pu: 54 },
            { label: 'Enduits, bâches, adhésifs et abrasifs', detail: 'Consommables de préparation', qty: 1, pu: 62 },
        ],
        reserves: [
            "Devis établi sous réserve de l'état des supports, non visible sous les revêtements en place.",
            'Reprise de plâtre, traitement de fissures actives ou de taches d’humidité non compris.',
            'Boiseries, portes et radiateurs non compris.',
            AVENANT,
        ],
    },
    {
        id: 'menuisier',
        label: 'Menuisier',
        emoji: '🪚',
        company: 'Menuiserie Roussel',
        objet: 'Remplacement de 3 fenêtres par des fenêtres PVC double vitrage',
        description:
            "Remplacement de 3 fenêtres bois par des fenêtres PVC blanc à double vitrage, posées en rénovation sur les dormants existants conservés, avec habillages intérieurs et étanchéité périphérique.",
        labor: [
            { label: 'Dépose des anciens ouvrants et préparation des dormants', detail: 'Contrôle de l’état des dormants conservés, dépoussiérage', qty: 3, unit: 'h', pu: 50 },
            { label: 'Pose, calage et fixation des 3 fenêtres', detail: 'Mise à niveau et aplomb, fixation mécanique', qty: 6, unit: 'h', pu: 50 },
            { label: 'Étanchéité, habillages et réglages', detail: 'Joint périphérique, cornières de finition, réglage des ouvrants', qty: 3, unit: 'h', pu: 50 },
        ],
        supplies: [
            { label: 'Fenêtre PVC 2 vantaux oscillo-battant 125 × 135 cm', detail: 'Double vitrage 4/20/4 argon, Uw 1,3, fabriquée sur mesure', qty: 3, pu: 420 },
            { label: 'Habillages et cornières de finition PVC', detail: 'Intérieur et extérieur, par fenêtre', qty: 3, pu: 38 },
            { label: 'Bavette aluminium sur appui', detail: 'Protège l’ancien appui bois, par fenêtre', qty: 3, pu: 29 },
            { label: 'Mousse expansive, compribande et mastic', detail: 'Étanchéité à l’air et à l’eau', qty: 1, pu: 54 },
        ],
        reserves: [
            "Devis établi sous réserve de l'état des dormants existants, non visible avant dépose.",
            'Cotes définitives prises avant commande ; délai de fabrication de 4 à 6 semaines.',
            'Reprise de peinture, de plâtre et volets non compris.',
            AVENANT,
        ],
    },
    {
        id: 'carreleur',
        label: 'Carreleur',
        emoji: '🟫',
        company: 'Carrelage Marchand',
        objet: 'Pose de carrelage au sol dans la cuisine, 15 m²',
        description:
            'Préparation du support puis pose collée, à joints droits, d’un carrelage en grès cérame 60 × 60 cm sur les 15 m² de la cuisine, avec plinthes assorties et profilé de seuil.',
        labor: [
            { label: 'Préparation du support et ragréage', detail: 'Nettoyage, primaire d’accrochage, ragréage autolissant', qty: 4, unit: 'h', pu: 45 },
            { label: 'Pose collée du carrelage 60 × 60 cm', detail: 'Double encollage, calepinage centré sur la pièce', qty: 10, unit: 'h', pu: 45 },
            { label: 'Joints, plinthes et nettoyage de fin de chantier', detail: 'Joint teinté, joint souple en périphérie', qty: 4, unit: 'h', pu: 45 },
        ],
        supplies: [
            { label: 'Carrelage grès cérame 60 × 60 cm', detail: '15 m² + 10 % de chutes et de réserve', qty: 16.5, unit: 'm²', pu: 34 },
            { label: 'Plinthes assorties', detail: 'Coupes d’angle comprises', qty: 16, unit: 'ml', pu: 7.5 },
            { label: 'Mortier-colle C2, primaire et ragréage', detail: 'Adaptés au grand format', qty: 1, pu: 128 },
            { label: 'Joint, croisillons et profilé de seuil', detail: 'Consommables de pose', qty: 1, pu: 46 },
        ],
        reserves: [
            "Devis établi sous réserve de l'état du support, non visible sous le revêtement en place.",
            'Dépose de l’ancien revêtement et rattrapage de niveau au-delà de 5 mm non compris.',
            'Dépose et repose des meubles et de l’électroménager à la charge du client.',
            AVENANT,
        ],
    },
    {
        id: 'couvreur',
        label: 'Couvreur',
        emoji: '🏠',
        company: 'Couverture Fontaine',
        objet: 'Remplacement des gouttières zinc et des tuiles cassées',
        description:
            'Remplacement de 18 m de gouttières et de 2 descentes en zinc sur la façade côté rue, et remplacement des tuiles cassées repérées lors de la visite. Travail réalisé depuis un échafaudage roulant.',
        labor: [
            { label: 'Mise en sécurité et dépose des anciennes gouttières', detail: 'Échafaudage roulant, tri et évacuation du vieux zinc', qty: 3, unit: 'h', pu: 52 },
            { label: 'Pose des gouttières et des descentes zinc', detail: 'Réglage de la pente, soudures à l’étain, colliers scellés', qty: 6, unit: 'h', pu: 52 },
            { label: 'Remplacement des tuiles cassées et contrôle du faîtage', detail: 'Essai d’écoulement à l’eau en fin de chantier', qty: 2, unit: 'h', pu: 52 },
        ],
        supplies: [
            { label: 'Gouttière zinc demi-ronde, développé 25', detail: 'Zinc naturel 0,65 mm', qty: 18, unit: 'ml', pu: 24 },
            { label: 'Descente zinc Ø 80 mm', detail: 'Coudes et colliers compris', qty: 6, unit: 'ml', pu: 28 },
            { label: 'Crochets, naissances, fonds et jonctions', detail: 'Un crochet tous les 50 cm', qty: 1, pu: 115 },
            { label: 'Tuiles de remplacement', detail: 'Modèle assorti à la couverture existante', qty: 20, pu: 2.8 },
        ],
        reserves: [
            "Devis établi sous réserve de l'état de la charpente et des planches de rive, non visible avant dépose.",
            'Intervention reportée en cas de pluie, de gel ou de vent fort.',
            'Remplacement des planches de rive et raccordement au réseau enterré non compris.',
            AVENANT,
        ],
    },
    {
        id: 'chauffagiste',
        label: 'Chauffagiste',
        emoji: '🔥',
        company: 'Chauffage Perrin',
        objet: 'Remplacement de la chaudière gaz par une chaudière à condensation',
        description:
            'Dépose de la chaudière gaz existante et pose, au même emplacement, d’une chaudière murale à condensation 25 kW avec production d’eau chaude, évacuation par ventouse et thermostat d’ambiance programmable.',
        labor: [
            { label: 'Vidange du circuit et dépose de l’ancienne chaudière', detail: 'Isolement gaz et eau, évacuation en centre agréé', qty: 3, unit: 'h', pu: 58 },
            { label: 'Pose et raccordements eau, gaz et fumées', detail: 'Évacuation des condensats, pose de la ventouse', qty: 7, unit: 'h', pu: 58 },
            { label: 'Mise en service, réglages et prise en main', detail: 'Contrôle d’étanchéité gaz, analyse de combustion, certificat remis', qty: 2, unit: 'h', pu: 58 },
        ],
        supplies: [
            { label: 'Chaudière gaz murale à condensation 25 kW', detail: 'Chauffage et eau chaude, garantie constructeur 2 ans', qty: 1, pu: 2190 },
            { label: 'Kit ventouse horizontale', detail: 'Terminal, coude et rosaces', qty: 1, pu: 145 },
            { label: "Thermostat d'ambiance programmable", detail: 'Sans fil, programmation hebdomadaire', qty: 1, pu: 129 },
            { label: 'Vannes, filtre, pot à boues et raccords', detail: 'Protège le corps de chauffe neuf', qty: 1, pu: 210 },
        ],
        reserves: [
            "Devis établi sous réserve de l'état du réseau de chauffage et des radiateurs existants.",
            'Désembouage du circuit et remplacement de radiateurs non compris.',
            'Percement supplémentaire ou modification du conduit de fumée non compris.',
            AVENANT,
        ],
    },
    {
        id: 'paysagiste',
        label: 'Paysagiste',
        emoji: '🌿',
        company: 'Jardins Chevalier',
        objet: "Création d'une pelouse en gazon de placage et plantation d'une haie",
        description:
            'Préparation du terrain puis pose de 80 m² de gazon en rouleaux, et plantation d’une haie de 20 arbustes persistants le long de la clôture, avec paillage au pied.',
        labor: [
            { label: 'Préparation du sol et nivellement', detail: 'Désherbage, travail du sol, apport de terre végétale, réglage', qty: 6, unit: 'h', pu: 40 },
            { label: 'Pose du gazon en rouleaux', detail: 'Pose à joints décalés, roulage et premier arrosage', qty: 5, unit: 'h', pu: 40 },
            { label: 'Plantation de la haie et paillage', detail: 'Tranchée de plantation, engrais de fond, arrosage copieux', qty: 4, unit: 'h', pu: 40 },
        ],
        supplies: [
            { label: 'Gazon de placage en rouleaux', detail: 'Mélange rustique, livré le jour de la pose', qty: 80, unit: 'm²', pu: 4.5 },
            { label: 'Terre végétale amendée', detail: 'Livrée en vrac sur chantier', qty: 3, unit: 'm³', pu: 45 },
            { label: 'Arbustes de haie persistants en conteneur', detail: 'Hauteur 60 à 80 cm, un tous les 80 cm', qty: 20, pu: 12.5 },
            { label: 'Paillage, engrais de fond et tuteurs', detail: 'Paillage sur 5 cm au pied de la haie', qty: 1, pu: 85 },
        ],
        reserves: [
            'Devis établi sous réserve de la nature du sol et de l’absence de réseaux enterrés non signalés.',
            'Arrosage après la pose à la charge du client ; la reprise des végétaux en dépend.',
            'Évacuation de gravats, dessouchage et arrosage automatique non compris.',
            AVENANT,
        ],
    },
];

const sum = (lines) => Math.round(lines.reduce((t, l) => t + l.qty * l.pu, 0) * 100) / 100;

export const quoteTotals = (quote) => {
    const labor = sum(quote.labor);
    const supplies = sum(quote.supplies);
    // L'acompte à la signature couvre l'achat des fournitures.
    return { labor, supplies, total: labor + supplies, deposit: supplies };
};
