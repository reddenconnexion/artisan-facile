// Photos prises sans réseau (zone blanche) : elles sont gardées sur le
// téléphone, dans IndexedDB, qui conserve les fichiers même si l'app est
// fermée, puis envoyées dans la galerie du client au retour du réseau
// (cf. OfflineSync).

import { supabase } from './supabase';
import { assertWithinQuota } from './storageQuota';
import { createPhotoOutbox } from './photoOutboxCore';
import { createIndexedDbStore, PHOTO_STORE } from './outboxDb';
import { photoFolderForQuote } from './photoFolders';
import { isNetworkError } from './offlineSave';

export const OUTBOX_EVENT = 'photo-outbox-change';
// Émis quand des photos en attente viennent d'arriver dans la galerie.
export const PHOTOS_SYNCED_EVENT = 'photo-outbox-synced';

const BUCKET = 'project-photos';

const indexedDbStore = createIndexedDbStore(PHOTO_STORE);

// Envoi d'une photo : upload puis ligne `project_photos`, comme un ajout en
// ligne. Rejouable sans doublon : une coupure après l'upload (fichier déjà
// présent) ou après l'insertion (ligne déjà là) ne crée rien en double.
const sendToSupabase = async (item) => {
    const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(item.path, item.blob, { contentType: item.blob.type || 'image/jpeg' });
    const alreadyUploaded = uploadError && (
        String(uploadError.statusCode) === '409' || /exists|duplicate/i.test(uploadError.message || '')
    );
    if (uploadError && !alreadyUploaded) throw uploadError;

    const { data: { publicUrl } } = supabase.storage.from(BUCKET).getPublicUrl(item.path);

    const { data: existing, error: lookupError } = await supabase
        .from('project_photos')
        .select('id')
        .eq('photo_url', publicUrl)
        .maybeSingle();
    if (lookupError) throw lookupError;
    if (existing) return;

    // Photo prise depuis un RDV rattaché à un devis : le dossier du chantier
    // n'a pas pu être cherché sans réseau, on le fait maintenant.
    let projectId = item.row.project_id ?? null;
    if (projectId == null && item.quoteId != null) {
        try {
            projectId = await photoFolderForQuote({
                userId: item.row.user_id, clientId: item.row.client_id, quoteId: item.quoteId,
            });
        } catch (err) {
            if (isNetworkError(err)) throw err;
            console.error('Dossier photos du chantier introuvable :', err);
        }
    }

    const { error: insertError } = await supabase
        .from('project_photos')
        .insert([{ ...item.row, ...(projectId != null ? { project_id: projectId } : {}), photo_url: publicUrl }]);
    if (insertError) throw insertError;
};

const outbox = createPhotoOutbox({
    store: indexedDbStore,
    send: sendToSupabase,
    onChange: () => window.dispatchEvent(new Event(OUTBOX_EVENT)),
});

/**
 * Garde une photo sur le téléphone en attendant le réseau. `quoteId` : devis
 * du RDV, pour ranger la photo dans le dossier du chantier à l'envoi.
 */
export const queuePhoto = ({ path, blob, row, quoteId }) => outbox.enqueue({ path, blob, row, quoteId });

export const pendingPhotos = () => outbox.pending();

/**
 * Envoie les photos en attente. Le quota de stockage, qu'on ne peut pas
 * vérifier hors-ligne, est contrôlé ici : s'il est dépassé, rien n'est
 * envoyé et les photos restent sur le téléphone.
 */
export const flushPhotoOutbox = async () => {
    const items = await outbox.pending();
    if (items.length === 0) return { sent: 0, remaining: 0, error: null };
    try {
        await assertWithinQuota(items.reduce((sum, i) => sum + (i.blob?.size || 0), 0));
    } catch (error) {
        return { sent: 0, remaining: items.length, error };
    }
    const result = await outbox.flush();
    if (result.sent > 0) window.dispatchEvent(new Event(PHOTOS_SYNCED_EVENT));
    return result;
};
