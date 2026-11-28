/**
 * Traduit le message renvoyé par le prestataire d'annuaire DGFIP (B2BRouter)
 * en consigne lisible pour l'artisan. Le message brut est en anglais et
 * technique (« VAT Regime can't be blank, Start date must be greater than… ») :
 * affiché tel quel, il inquiète sans rien indiquer à faire.
 */
export const explainReceiverError = (raw) => {
    const msg = (raw || '').toLowerCase();
    if (msg.includes('siren') || msg.includes('siret')) {
        return 'Le numéro SIRET n\'a pas été reconnu. Vérifiez-le dans « Mon entreprise » (14 chiffres, sans espace), enregistrez, puis réessayez.';
    }
    if (msg.includes('vat regime') || msg.includes('start date')) {
        return 'Le prestataire demande une information complémentaire sur votre régime de TVA. Ce n\'est pas de votre côté : nous complétons l\'inscription pour vous.';
    }
    if (msg.includes('non configuré') || msg.includes('not configured')) {
        return 'Le service d\'annuaire n\'est pas encore activé sur l\'application.';
    }
    if (msg.includes('network') || msg.includes('fetch') || msg.includes('timeout')) {
        return 'La connexion au prestataire a échoué. Réessayez dans quelques minutes.';
    }
    return 'Le prestataire a renvoyé une erreur. Vérifiez votre SIRET et votre raison sociale, puis réessayez.';
};
