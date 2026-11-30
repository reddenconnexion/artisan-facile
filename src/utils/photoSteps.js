// Étapes de classement des photos de chantier (Avant / Pendant / Après) et
// petits calculs purs utilisés par la galerie de la fiche client.

export const PHOTO_STEPS = ['before', 'during', 'after'];
export const PHOTO_STEP_LABELS = { before: 'Avant', during: 'Pendant', after: 'Après' };

/** Nombre de photos par étape : { before, during, after }. */
export const countPhotosByStep = (photos = []) => {
    const counts = { before: 0, during: 0, after: 0 };
    for (const p of photos) {
        if (p && Object.prototype.hasOwnProperty.call(counts, p.category)) counts[p.category] += 1;
    }
    return counts;
};

/**
 * Étape à ouvrir par défaut : la dernière qui contient des photos.
 * Un chantier en cours de travaux s'ouvre sur « Pendant », un chantier
 * terminé sur « Après » ; sans photo, on commence par « Avant ».
 */
export const pickDefaultStep = (photos = []) => {
    const counts = countPhotosByStep(photos);
    for (let i = PHOTO_STEPS.length - 1; i >= 0; i -= 1) {
        if (counts[PHOTO_STEPS[i]] > 0) return PHOTO_STEPS[i];
    }
    return PHOTO_STEPS[0];
};

/**
 * Sens d'un glissé du doigt : +1 = photo suivante (glissé vers la gauche),
 * -1 = photo précédente (vers la droite), 0 = pas un glissé horizontal
 * (trop court, ou surtout vertical).
 */
export const swipeDirection = (start, end, minDistance = 50) => {
    if (!start || !end) return 0;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (Math.abs(dx) < minDistance || Math.abs(dx) <= Math.abs(dy)) return 0;
    return dx < 0 ? 1 : -1;
};
