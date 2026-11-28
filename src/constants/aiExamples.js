/**
 * Exemples concrets de ce que l'IA produit, par métier : montrés dans les
 * réglages pour que l'artisan comprenne l'intérêt avant de configurer quoi
 * que ce soit (14 artisans avaient quitté la page IA sans rien renseigner).
 * Montants indicatifs, hors taxes.
 */
export const TRADE_AI_EXAMPLES = {
    electricien: {
        prompt: 'Remplacement du tableau électrique, 12 circuits, maison des années 80, mise à la terre à reprendre.',
        items: ['Dépose de l\'ancien tableau et repérage des circuits', 'Tableau 3 rangées, 2 interrupteurs différentiels 30 mA', '12 disjoncteurs divisionnaires', 'Reprise de la liaison de terre et barrette de coupure', 'Mise en service et attestation Consuel'],
        total: '1 480 € HT',
    },
    plombier: {
        prompt: 'Remplacement d\'un chauffe-eau 200 L, groupe de sécurité HS, évacuation à refaire.',
        items: ['Dépose et évacuation de l\'ancien ballon', 'Chauffe-eau 200 L vertical, classe B', 'Groupe de sécurité et siphon', 'Raccordement eau et électricité', 'Mise en eau et contrôle'],
        total: '1 120 € HT',
    },
    chauffagiste: {
        prompt: 'Entretien annuel chaudière gaz à condensation et remplacement du vase d\'expansion.',
        items: ['Entretien complet et contrôle de combustion', 'Vase d\'expansion 12 L', 'Purge et remise en pression', 'Attestation d\'entretien'],
        total: '320 € HT',
    },
    peintre: {
        prompt: 'Peinture d\'un salon de 24 m², murs et plafond, reprise des fissures, deux couches.',
        items: ['Protection des sols et du mobilier', 'Rebouchage et ponçage des fissures', 'Sous-couche murs et plafond', 'Deux couches de finition velours', 'Nettoyage de fin de chantier'],
        total: '1 650 € HT',
    },
    carreleur: {
        prompt: 'Pose de carrelage 60×60 dans une cuisine de 15 m², ragréage nécessaire.',
        items: ['Ragréage autolissant', 'Fourniture carrelage 60×60 grès cérame', 'Pose droite et colle flex', 'Joints et plinthes assorties'],
        total: '1 890 € HT',
    },
    macon: {
        prompt: 'Ouverture d\'une porte dans un mur porteur en parpaing, linteau béton.',
        items: ['Étaiement et protection', 'Ouverture 1,00 × 2,10 m', 'Linteau béton armé coulé en place', 'Reprise des enduits et évacuation des gravats'],
        total: '2 400 € HT',
    },
    plaquiste: {
        prompt: 'Doublage d\'un mur de 18 m² avec isolant 100 mm et création d\'une cloison 3 m.',
        items: ['Ossature métallique et isolant 100 mm', 'Plaques BA13 sur 18 m²', 'Cloison 72/48 longueur 3 m', 'Bandes, enduit et ponçage'],
        total: '1 560 € HT',
    },
    menuisier: {
        prompt: 'Remplacement de 3 fenêtres PVC double vitrage, dépose totale.',
        items: ['Dépose totale des anciennes menuiseries', '3 fenêtres PVC 2 vantaux double vitrage 4/16/4', 'Pose, calfeutrement et habillages', 'Réglage et évacuation'],
        total: '3 150 € HT',
    },
    charpentier: {
        prompt: 'Remplacement de 6 chevrons abîmés et reprise de la couverture sur 8 m².',
        items: ['Dépose des tuiles sur la zone', 'Remplacement de 6 chevrons', 'Écran sous-toiture et liteaux', 'Repose des tuiles et faîtage'],
        total: '1 980 € HT',
    },
    paysagiste: {
        prompt: 'Pose de gazon synthétique sur 40 m² avec préparation du sol et bordures.',
        items: ['Décaissement et évacuation', 'Géotextile et sable compacté', 'Gazon synthétique 40 m²', 'Bordures et finitions'],
        total: '2 200 € HT',
    },
    multiservice: {
        prompt: 'Montage d\'une cuisine en kit, 8 éléments, raccordement évier et plaque.',
        items: ['Montage et pose des 8 meubles', 'Découpe et pose du plan de travail', 'Raccordement évier et plaque', 'Réglage des façades'],
        total: '890 € HT',
    },
    general: {
        prompt: 'Remplacement de 3 prises de courant dans un salon, maison ancienne, 25 km de déplacement.',
        items: ['Déplacement et protection du chantier', 'Dépose des anciennes prises', '3 prises 2P+T et boîtes de rénovation', 'Raccordement et essais'],
        total: '245 € HT',
    },
};

export const getTradeAiExample = (trade) => TRADE_AI_EXAMPLES[trade] || TRADE_AI_EXAMPLES.general;
