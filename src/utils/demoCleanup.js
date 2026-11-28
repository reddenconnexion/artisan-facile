import { supabase } from './supabase';

/**
 * Nettoyage des données d'exemple de la démo.
 *
 * Un visiteur essaie la démo (session anonyme, jeu de données fictif injecté
 * par demoData.js) puis crée son compte : Supabase convertit la session
 * anonyme en compte réel, et les exemples le suivent. Deux comptes réels
 * portaient encore les clients « Dupont », les devis « thermostat connecté »…
 * et surtout le PROFIL fictif (raison sociale, SIRET et IBAN de la démo), qui
 * finirait sur de vrais devis.
 *
 * Ce module reconnaît ces enregistrements par leurs valeurs fixes (celles de
 * demoData.js) et ne touche à rien d'autre.
 */

export const DEMO_PROFILE = {
    company_name: 'Électricité Moreau',
    full_name: 'Thomas Moreau',
    phone: '04 78 45 12 36',
    professional_email: 'contact@electricite-moreau.fr',
    address: '24 Rue Ampère',
    city: 'Lyon',
    postal_code: '69003',
    siret: '812 345 678 00019',
    iban: 'FR76 1234 5678 9012 3456 7890 123',
};

export const DEMO_CLIENT_EMAILS = [
    'b.dupont@example.com',
    's.aubert@example.com',
    'contact@tartineco.fr',
];

export const DEMO_CLIENT_NAMES = ['Bernard Dupont', 'Sylvie Aubert', 'Boulangerie Tartine & Co'];

export const DEMO_QUOTE_TITLES = [
    'Mise en conformité tableau électrique',
    'Éclairage LED vitrine + enseigne',
    'Remise aux normes installation électrique',
    'Mise aux normes cuisine professionnelle',
    'Installation domotique — thermostat connecté',
    'Installation pompe à chaleur air/air',
];

export const DEMO_LIBRARY_DESCRIPTIONS = [
    'Heure de main d\'œuvre Électricité',
    'Forfait Déplacement (< 20km)',
    'Forfait Installation Prise de courant',
    'Forfait Installation Point Lumineux',
    'Forfait Remplacement Tableau Complet',
    'Câble RO2V 3G1.5mm² (Couronne 100m)',
    'Câble RO2V 3G2.5mm² (Couronne 100m)',
    'Disjoncteur 16A Phase+Neutre (Prises)',
    'Interrupteur Différentiel 40A 30mA Type AC',
    'Prise de courant 2P+T (Complète)',
    'Spot Encastrable LED 7W 4000K',
    'Détecteur de Fumée (DAAF — Obligatoire)',
];

const norm = (s) => (s || '').trim().toLowerCase();

/** Un client est un exemple de la démo s'il porte l'e-mail OU le nom fictif. */
export const isDemoClient = (client) =>
    !!client && (
        DEMO_CLIENT_EMAILS.includes(norm(client.email))
        || DEMO_CLIENT_NAMES.map(norm).includes(norm(client.name))
    );

/** Champs du profil encore égaux aux valeurs fictives de la démo. */
export const demoProfileFields = (profile) => {
    if (!profile) return [];
    return Object.entries(DEMO_PROFILE)
        .filter(([key, value]) => norm(profile[key]) === norm(value))
        .map(([key]) => key);
};

/**
 * Détecte la présence d'exemples de démo dans les données de l'artisan.
 * @returns {{ clients: object[], profileFields: string[], hasAny: boolean }}
 */
export const detectDemoData = ({ clients = [], profile = null } = {}) => {
    const demoClients = clients.filter(isDemoClient);
    const profileFields = demoProfileFields(profile);
    return { clients: demoClients, profileFields, hasAny: demoClients.length > 0 || profileFields.length > 0 };
};

/**
 * Remet à vide les champs du profil encore égaux aux valeurs de la démo.
 * Ne touche pas à un champ que l'artisan a déjà remplacé par ses vraies
 * coordonnées.
 */
export const resetDemoProfile = async (userId) => {
    if (!userId) return { reset: [] };
    const { data: profile, error } = await supabase
        .from('profiles')
        .select(Object.keys(DEMO_PROFILE).join(','))
        .eq('id', userId)
        .maybeSingle();
    if (error || !profile) return { reset: [] };
    const fields = demoProfileFields(profile);
    if (fields.length === 0) return { reset: [] };
    const patch = Object.fromEntries(fields.map((f) => [f, null]));
    const { error: updateError } = await supabase.from('profiles').update(patch).eq('id', userId);
    if (updateError) throw updateError;
    return { reset: fields };
};

/**
 * Supprime les clients, devis et références de bibliothèque de la démo, puis
 * remet le profil au propre. Ne supprime que ce qui correspond exactement au
 * jeu de données fictif.
 */
export const removeDemoData = async (userId) => {
    if (!userId) throw new Error('Utilisateur inconnu');

    const { data: clients, error: clientsError } = await supabase
        .from('clients')
        .select('id, name, email')
        .eq('user_id', userId);
    if (clientsError) throw clientsError;
    const demoClientIds = (clients || []).filter(isDemoClient).map((c) => c.id);

    let quotesDeleted = 0;
    if (demoClientIds.length > 0) {
        // Devis fictifs : ceux des clients fictifs qui portent un titre de la démo.
        const { data: quotes, error: quotesError } = await supabase
            .from('quotes')
            .select('id, title, client_id')
            .eq('user_id', userId)
            .in('client_id', demoClientIds);
        if (quotesError) throw quotesError;
        const demoQuoteIds = (quotes || [])
            .filter((q) => DEMO_QUOTE_TITLES.map(norm).includes(norm(q.title)))
            .map((q) => q.id);
        if (demoQuoteIds.length > 0) {
            const { error } = await supabase.from('quotes').delete().in('id', demoQuoteIds);
            if (error) throw error;
            quotesDeleted = demoQuoteIds.length;
        }

        // Un client fictif qui aurait reçu un vrai devis entre-temps est conservé.
        const { data: remaining } = await supabase
            .from('quotes')
            .select('client_id')
            .eq('user_id', userId)
            .in('client_id', demoClientIds);
        const stillUsed = new Set((remaining || []).map((q) => q.client_id));
        const deletableClients = demoClientIds.filter((id) => !stillUsed.has(id));
        if (deletableClients.length > 0) {
            const { error } = await supabase.from('clients').delete().in('id', deletableClients);
            if (error) throw error;
        }
    }

    // Bibliothèque : uniquement les 12 références fictives, au prix de la démo.
    const { data: library } = await supabase
        .from('price_library')
        .select('id, description')
        .eq('user_id', userId)
        .in('description', DEMO_LIBRARY_DESCRIPTIONS);
    const libraryIds = (library || []).map((i) => i.id);
    if (libraryIds.length > 0) {
        const { error } = await supabase.from('price_library').delete().in('id', libraryIds);
        if (error) throw error;
    }

    const { reset } = await resetDemoProfile(userId);

    return {
        clientsDeleted: demoClientIds.length,
        quotesDeleted,
        libraryDeleted: libraryIds.length,
        profileFieldsReset: reset,
    };
};
