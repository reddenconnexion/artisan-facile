// Comparatif affiché sur la page d'accueil.
//
// Publicité comparative (art. L122-1 du Code de la consommation) : chaque
// case doit être exacte, vérifiable et objective. Avant de modifier une
// valeur, la relire sur le site de l'éditeur, puis mettre COMPARISON_DATE à
// jour. Dans le doute, écrire « Selon la formule » ou retirer la ligne
// plutôt qu'affirmer qu'une fonction manque.
//
// tone : 'yes' (coche verte), 'no' (croix grise), 'neutral' (texte seul).

/** Mois du dernier relevé des tarifs et fonctions des autres logiciels. */
export const COMPARISON_DATE = 'décembre 2026';

export const COMPETITORS = [
    { key: 'abby', name: 'Abby' },
    { key: 'obat', name: 'Obat' },
    { key: 'tolteck', name: 'Tolteck' },
];

/**
 * Lignes du comparatif. `us` reçoit { proPrice } (tarif Pro standard affiché
 * ailleurs sur la page) pour ne pas recopier nos propres prix ici.
 */
export const COMPARISON_ROWS = [
    {
        key: 'audience',
        label: 'Conçu pour',
        us: () => ({ tone: 'neutral', text: 'Artisans du bâtiment qui se lancent' }),
        abby: { tone: 'neutral', text: 'Indépendants, tous métiers' },
        obat: { tone: 'neutral', text: 'Entreprises du bâtiment' },
        tolteck: { tone: 'neutral', text: 'Artisans du bâtiment' },
    },
    {
        key: 'free',
        label: 'Formule gratuite sans limite de durée',
        us: () => ({ tone: 'yes', text: 'Oui, devis et factures illimités' }),
        abby: { tone: 'yes', text: 'Oui, formule Basique' },
        obat: { tone: 'no', text: 'Non, essai de 14 jours' },
        tolteck: { tone: 'no', text: 'Non, essai d\'un mois' },
    },
    {
        key: 'price',
        label: 'Premier prix payant, sans engagement',
        us: ({ proPrice }) => ({ tone: 'neutral', text: proPrice }),
        abby: { tone: 'neutral', text: '11 € HT/mois' },
        obat: { tone: 'neutral', text: '32 € HT/mois (micro-entreprise)' },
        tolteck: { tone: 'neutral', text: '25 € HT/mois' },
    },
    {
        key: 'library',
        label: 'Base de prix bâtiment déjà remplie',
        us: () => ({ tone: 'yes', text: 'Oui, 11 métiers, dès la formule gratuite' }),
        abby: { tone: 'no', text: 'Catalogue à remplir soi-même' },
        obat: { tone: 'yes', text: 'Oui, bibliothèque d\'ouvrages' },
        tolteck: { tone: 'yes', text: 'Oui, bibliothèque d\'ouvrages' },
    },
    {
        key: 'signature',
        label: 'Signature en ligne du devis par le client',
        us: () => ({ tone: 'yes', text: 'Oui, dès la formule gratuite' }),
        abby: { tone: 'neutral', text: 'Selon la formule' },
        obat: { tone: 'yes', text: 'Oui' },
        tolteck: { tone: 'neutral', text: 'Non annoncée dans l\'offre' },
    },
];
