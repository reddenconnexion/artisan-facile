// Photos de chantier : chacune est d'abord gardée sur le téléphone, dans
// IndexedDB, qui conserve les fichiers même si l'app est fermée, puis envoyée.
// Sans réseau, ou avec un réseau trop faible, l'envoi reprend tout seul
// (cf. OfflineSync).

import { supabase } from './supabase';
import { assertWithinQuota } from './storageQuota';
import { createPhotoOutbox } from './photoOutboxCore';
import { createIndexedDbStore, PHOTO_STORE } from './outboxDb';
import { photoFolderForQuote } from './photoFolders';
import { isNetworkError, isOffline } from './offlineSave';
import { withNetworkDeadline } from './networkDeadline';

export const OUTBOX_EVENT = 'photo-outbox-change';
// Émis quand des photos en attente viennent d'arriver dans la galerie.
export const PHOTOS_SYNCED_EVENT = 'photo-outbox-synced';

const BUCKET = 'project-photos';

const indexedDbStore = createIndexedDbStore(PHOTO_STORE);

// Sur un réseau saturé, une requête peut rester suspendue sans jamais échouer :
// passé ce délai, on la considère coupée et on réessaiera.
const UPLOAD_DEADLINE_MS = 3 * 60 * 1000;
const DB_DEADLINE_MS = 30 * 1000;
const QUOTA_DEADLINE_MS = 6 * 1000;

/** Adresse publique d'une photo : connue dès la prise, avant même l'envoi. */
export const photoPublicUrl = (path) =>
    supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

// Dossiers de chantier déjà cherchés pendant l'envoi en cours : une série de
// photos du même RDV ne refait pas la recherche à chaque cliché.
const folderByQuote = new Map();
const folderFor = (item) => {
    const key = `${item.row.client_id}:${item.quoteId}`;
    if (!folderByQuote.has(key)) {
        folderByQuote.set(key, photoFolderForQuote({
            userId: item.row.user_id, clientId: item.row.client_id, quoteId: item.quoteId,
        }));
    }
    return folderByQuote.get(key);
};

// Envoi d'une photo : upload puis ligne `project_photos` (sauf photo de
// rapport, sans `row` : c'est le rapport qui la référence). Rejouable sans
// doublon : une coupure après l'upload (fichier déjà présent) ou après
// l'insertion (ligne déjà là) ne crée rien en double.
const sendToSupabase = async (item) => {
    const { error: uploadError } = await withNetworkDeadline(supabase.storage
        .from(BUCKET)
        .upload(item.path, item.blob, { contentType: item.blob.type || 'image/jpeg' }), UPLOAD_DEADLINE_MS);
    const alreadyUploaded = uploadError && (
        String(uploadError.statusCode) === '409' || /exists|duplicate/i.test(uploadError.message || '')
    );
    if (uploadError && !alreadyUploaded) throw uploadError;

    if (!item.row) return null;
    const publicUrl = photoPublicUrl(item.path);

    // La ligne ne peut exister que si un essai précédent avait déjà envoyé le fichier.
    if (alreadyUploaded) {
        const { data: existing, error: lookupError } = await withNetworkDeadline(supabase
            .from('project_photos')
            .select('*')
            .eq('photo_url', publicUrl)
            .limit(1), DB_DEADLINE_MS);
        if (lookupError) throw lookupError;
        if (existing?.length) return existing[0];
    }

    // Photo prise depuis un RDV rattaché à un devis : on cherche le dossier du
    // chantier. S'il est introuvable, la photo reste « à classer ».
    let projectId = item.row.project_id ?? null;
    if (projectId == null && item.quoteId != null) {
        try {
            projectId = await withNetworkDeadline(folderFor(item), DB_DEADLINE_MS);
        } catch (err) {
            if (isNetworkError(err)) throw err;
            console.error('Dossier photos du chantier introuvable :', err);
        }
    }

    const { data, error: insertError } = await withNetworkDeadline(supabase
        .from('project_photos')
        .insert([{ ...item.row, ...(projectId != null ? { project_id: projectId } : {}), photo_url: publicUrl }])
        .select()
        .single(), DB_DEADLINE_MS);
    if (insertError) throw insertError;
    return data;
};

const outbox = createPhotoOutbox({
    store: indexedDbStore,
    send: sendToSupabase,
    onChange: () => window.dispatchEvent(new Event(OUTBOX_EVENT)),
});

export const pendingPhotos = () => outbox.pending();

/** Oublie une photo pas encore envoyée. Sans effet si elle est déjà partie. */
export const removeQueuedPhoto = async (path) => {
    try {
        await outbox.remove(path);
    } catch (err) {
        console.warn("Photo non retirée de la file d'attente :", err);
    }
};

// Quota, sans rester bloqué sur un réseau lent : si la réponse tarde, on
// continue, il sera revérifié à l'envoi suivant.
const checkQuota = async (bytes) => {
    try {
        await withNetworkDeadline(assertWithinQuota(bytes), QUOTA_DEADLINE_MS);
    } catch (err) {
        if (!isNetworkError(err)) throw err;
    }
};

const totalSize = (items) => items.reduce((sum, i) => sum + (i.blob?.size || 0), 0);

/**
 * Envoie les photos en attente. Si le quota de stockage est dépassé, rien
 * n'est envoyé et les photos restent sur le téléphone.
 */
export const flushPhotoOutbox = async () => {
    const items = await outbox.pending();
    if (items.length === 0) return { sent: 0, remaining: 0, error: null };
    if (isOffline()) return { sent: 0, remaining: items.length, error: new TypeError('Failed to fetch') };
    try {
        await checkQuota(totalSize(items));
    } catch (error) {
        return { sent: 0, remaining: items.length, error };
    }
    const result = await outbox.flush();
    folderByQuote.clear();
    if (result.sent > 0) window.dispatchEvent(new Event(PHOTOS_SYNCED_EVENT));
    return result;
};

/**
 * Enregistre des photos : gardées sur le téléphone d'abord, envoyées ensuite.
 * Rend la main au plus tard après `waitMs` ; l'envoi continue sans l'écran.
 * @param {Array<{ path: string, blob: Blob, row?: object, quoteId?: any }>} photos
 *   `row` : ligne `project_photos` à créer (sans, seul le fichier est envoyé) ;
 *   `quoteId` : devis du RDV, pour ranger la photo dans le dossier du chantier.
 * @returns {Promise<Array<{ status: 'sent'|'pending'|'failed', data?: object, error?: Error }>>}
 */
export const savePhotos = (photos, { waitMs } = {}) => outbox.deliver(photos, {
    waitMs,
    runFlush: flushPhotoOutbox,
    beforeDirect: (items) => checkQuota(totalSize(items)),
});

/** Message pour les photos d'un envoi restées en attente (null s'il n'y en a pas). */
export const queuedPhotosMessage = (results) => {
    const waiting = results.filter((r) => r.status === 'pending');
    const n = waiting.length;
    if (n === 0) return null;
    const kept = n > 1 ? `${n} photos gardées sur le téléphone` : 'Photo gardée sur le téléphone';
    // Espace plein ou refus du serveur : ce n'est pas le réseau, on le dit.
    const blocked = waiting.find((r) => r.error && !isNetworkError(r.error));
    if (blocked) return `${kept}, pas encore envoyée${n > 1 ? 's' : ''} : ${blocked.error.message}`;
    return `Réseau trop faible : ${n > 1 ? kept : 'photo gardée sur le téléphone'}. Envoi automatique dès que ça passe.`;
};
