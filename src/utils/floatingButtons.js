// Pages dont le bas d'écran porte déjà une barre d'action sur téléphone
// (« Enregistrer / Envoyer » du devis, « Enregistrer » de la fiche client).
// Le micro flottant y est masqué sur téléphone : où qu'on le place, il finit
// par recouvrir un de ces boutons pendant le défilement. Le devis garde son
// « Dicter une ligne », et le micro reste disponible sur ordinateur.
export const hasBottomActionBar = (pathname = '') =>
    /^\/app\/(devis|clients)\/[^/]+\/?$/.test(pathname);

// Éditeur de devis : sa barre Enregistrer / Envoyer est fixée juste au-dessus de
// la barre d'onglets sur téléphone ; les boutons flottants restants doivent
// passer au-dessus d'elle.
export const hasFixedActionBar = (pathname = '') => /^\/app\/devis\/[^/]+\/?$/.test(pathname);
