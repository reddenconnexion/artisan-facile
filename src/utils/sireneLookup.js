/**
 * Préremplissage du profil depuis le SIRET, via l'API publique « Recherche
 * d'entreprises » de l'État (recherche-entreprises.api.gouv.fr, sans clé).
 *
 * Un artisan qui s'inscrit le soir sur son téléphone n'a pas envie de
 * retaper raison sociale, adresse et code postal : avec son seul SIRET on
 * retrouve tout, il n'a plus qu'à vérifier.
 */

const API_URL = 'https://recherche-entreprises.api.gouv.fr/search';

export const normalizeSiret = (value) => String(value || '').replace(/\D/g, '');

export const isCompleteSiret = (value) => normalizeSiret(value).length === 14;

const titleCase = (s) => (s || '')
    .toLowerCase()
    .replace(/(^|[\s\-'’])([a-zà-ÿ])/g, (m, sep, c) => sep + c.toUpperCase());

/**
 * Transforme une réponse de l'API en champs du profil. Exporté pour les tests.
 * @param {object} payload réponse JSON de /search
 * @param {string} siret   SIRET recherché (pour choisir le bon établissement)
 * @returns {{company_name?: string, address?: string, postal_code?: string, city?: string} | null}
 */
export const extractProfileFields = (payload, siret) => {
    const result = payload?.results?.[0];
    if (!result) return null;
    const wanted = normalizeSiret(siret);
    const etab = (result.matching_etablissements || []).find((e) => normalizeSiret(e.siret) === wanted)
        || (normalizeSiret(result.siege?.siret) === wanted ? result.siege : null)
        || result.matching_etablissements?.[0]
        || result.siege
        || {};

    // Personne physique (micro-entreprise) : nom_complet vaut « PRENOM NOM »,
    // nom_raison_sociale est souvent vide. On garde ce que l'API donne.
    const companyName = result.nom_raison_sociale || result.nom_complet || '';
    const street = [etab.numero_voie, etab.indice_repetition, etab.type_voie, etab.libelle_voie]
        .filter(Boolean).join(' ').trim();
    const fields = {};
    if (companyName) fields.company_name = titleCase(companyName);
    if (street) fields.address = titleCase(street);
    else if (etab.adresse && etab.code_postal) {
        // Repli : l'adresse complète moins « CP VILLE ».
        const idx = etab.adresse.indexOf(etab.code_postal);
        const streetOnly = idx > 0 ? etab.adresse.slice(0, idx).trim() : etab.adresse;
        if (streetOnly) fields.address = titleCase(streetOnly);
    }
    if (etab.code_postal) fields.postal_code = String(etab.code_postal);
    if (etab.libelle_commune) fields.city = titleCase(etab.libelle_commune);
    return Object.keys(fields).length > 0 ? fields : null;
};

/**
 * Interroge l'annuaire pour un SIRET complet.
 * @returns {Promise<object|null>} champs à appliquer, ou null si rien trouvé
 * @throws {Error} si l'API est injoignable
 */
export const lookupSiret = async (siret, { fetchImpl = fetch } = {}) => {
    const clean = normalizeSiret(siret);
    if (clean.length !== 14) return null;
    const url = `${API_URL}?q=${clean}&page=1&per_page=1&etat_administratif=A`;
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Annuaire indisponible (${res.status})`);
    const payload = await res.json();
    return extractProfileFields(payload, clean);
};
