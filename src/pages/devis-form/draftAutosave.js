/**
 * Enregistrement automatique des brouillons de devis (dans la base, pas
 * seulement sur le téléphone).
 *
 * Analyse du 17/12 : un maçon a monté un devis de 23 lignes sur son
 * téléphone, téléchargé le PDF quatre fois… et n'a jamais appuyé sur
 * « Enregistrer ». Le devis n'existait que dans la mémoire du téléphone :
 * absent de sa liste, perdu pour lui. Désormais, dès qu'un brouillon a un
 * contenu, il est enregistré tout seul.
 *
 * Le client n'est pas exigé : le 19/12, un artisan a saisi des lignes pendant
 * douze minutes sans choisir de client, et rien n'a été enregistré. Le client
 * reste obligatoire pour envoyer, faire signer ou facturer.
 */

/** Délai après la dernière modification avant l'enregistrement automatique. */
export const DRAFT_AUTOSAVE_DELAY_MS = 3000;

/** Le brouillon a-t-il de quoi mériter une place dans la liste des devis ? */
export const hasDraftContent = (formData) => {
    if (!formData) return false;
    if (String(formData.title || '').trim().length >= 3) return true;
    return (formData.items || []).some(
        (item) => item && item.type !== 'section' && String(item.description || '').trim().length > 0,
    );
};

/**
 * Peut-on enregistrer ce document automatiquement ? Seulement un devis au
 * statut brouillon : une facture reçoit son numéro légal à l'émission, et un
 * devis envoyé ou signé ne doit pas changer sans que l'artisan le décide.
 *
 * @param {object} p
 * @param {object} p.formData        état du formulaire
 * @param {boolean} p.isEditing      document déjà en base
 * @param {string} p.initialStatus   statut chargé depuis la base
 * @param {boolean} p.online         réseau disponible
 * @param {boolean} p.closed         document clos (signé, payé…)
 * @param {boolean} p.duplicate      un brouillon identique existe déjà (nouveau devis)
 */
export const canAutoSaveDraft = ({ formData, isEditing, initialStatus, online, closed, duplicate }) => {
    if (!formData || !online || closed) return false;
    if ((formData.type || 'quote') !== 'quote') return false;
    if (formData.status !== 'draft') return false;
    if (isEditing && initialStatus !== 'draft') return false;
    if (!isEditing && duplicate) return false;
    if (formData.is_external) return false;
    return hasDraftContent(formData);
};

/**
 * Titre proposé quand l'artisan n'en a pas mis : la première ligne. Un
 * brouillon sans titre est introuvable dans la liste.
 */
export const proposedTitle = (formData) => {
    if (String(formData?.title || '').trim()) return null;
    const first = (formData?.items || []).find(
        (item) => item && item.type !== 'section' && String(item.description || '').trim(),
    );
    return first ? String(first.description).trim().slice(0, 60) : null;
};
