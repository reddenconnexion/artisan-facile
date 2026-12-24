import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { validateFiles, UPLOAD_PRESETS } from '../../utils/uploadValidation';
import { compressImageFile } from '../../utils/mediaConverters';
import { photoPublicUrl, queuedPhotosMessage, removeQueuedPhoto, savePhotos } from '../../utils/photoOutbox';
import { supabase } from '../../utils/supabase';
import { useBurstCamera } from '../../hooks/useBurstCamera';
import { rotateSavedPhoto, rotationErrorMessage } from '../../utils/rotateSavedPhoto';
import { blockIfOffline } from './reportFormUtils';
import { imagesFromClipboard, readClipboardImages } from '../../utils/clipboardImages';

/**
 * Photos de l'intervention : envoi (galerie, appareil photo en rafale ou
 * appareil natif) et suppression.
 */
export const useReportPhotos = ({
    user, id, isEditing,
    formData, setFormData,
    setUploadingPhotos,
    confirm, savedSnapshotRef, invalidateInterventionReport,
}) => {
    // Appareil photo en rafale : la série arrive comme une sélection de galerie.
    const nativePhotoRef = useRef(null);
    const { openCamera, camera } = useBurstCamera({
        onFiles: (files) => handlePhotoUpload({ target: { files, value: '' } }),
        onFallback: () => nativePhotoRef.current?.click(),
    });

    const handlePhotoUpload = async (e) => {
        const files = Array.from(e.target.files);
        if (!files.length) return;

        // Validation stricte : magic bytes, taille max, type MIME réel
        const { valid, errors } = await validateFiles(files, UPLOAD_PRESETS.image);
        if (errors.length > 0) {
            toast.error(`${errors.length} fichier(s) refusé(s)`, {
                description: errors.slice(0, 3).join(' · '),
                duration: 6000,
            });
        }
        if (valid.length === 0) {
            e.target.value = '';
            return;
        }

        setUploadingPhotos(true);
        try {
            // Compresse d'abord (max 1600 px, JPEG q0.8) pour ne pas stocker de
            // photos brutes de plusieurs Mo. La photo est gardée sur le
            // téléphone avant l'envoi : le rapport la référence tout de suite,
            // même si le réseau ne permet pas encore de l'envoyer.
            const compressedFiles = await Promise.all(
                valid.map(f => compressImageFile(f, { maxDim: 1600, quality: 0.8 })),
            );
            const items = compressedFiles.map(blob => ({
                path: `interventions/${user.id}/${crypto.randomUUID()}.jpg`, blob,
            }));
            const results = await savePhotos(items);
            const added = items
                .map(({ path }, i) => ({ url: photoPublicUrl(path), path, name: valid[i].name }))
                .filter((_, i) => results[i].status !== 'failed');
            const queued = results.filter(r => r.status === 'pending').length;
            const failed = items.length - added.length;

            if (added.length > 0) {
                setFormData(prev => ({ ...prev, photos: [...(prev.photos || []), ...added] }));
            }
            if (added.length > queued) toast.success(`${added.length - queued} photo(s) ajoutée(s)`);
            if (queued > 0) toast.warning(queuedPhotosMessage(results), { duration: 6000 });
            if (failed > 0) toast.error(`${failed} photo(s) non enregistrée(s) : à reprendre`, { duration: 8000 });
        } catch {
            toast.error('Erreur lors de l\'upload des photos');
        } finally {
            setUploadingPhotos(false);
            e.target.value = '';
        }
    };

    // Suppression d'une photo : fichier, formulaire et — pour un rapport déjà
    // enregistré — la ligne en base tout de suite, sans attendre « Enregistrer »,
    // sinon le rapport garderait la référence d'un fichier qui n'existe plus.
    const removePhoto = async (photo) => {
        const ok = await confirm({
            title: 'Supprimer cette photo ?',
            message: 'Elle sera retirée du rapport et du stockage. Cette action est irréversible.',
            confirmLabel: 'Supprimer',
            danger: true,
        });
        if (!ok) return false;
        try {
            if (photo.path) {
                await removeQueuedPhoto(photo.path);
                await supabase.storage.from('project-photos').remove([photo.path]);
            }
            // La photo versée au dossier du client pointe sur ce fichier :
            // sans ce nettoyage, sa fiche garderait une vignette cassée.
            if (photo.url && user) {
                await supabase
                    .from('project_photos')
                    .delete()
                    .eq('user_id', user.id)
                    .eq('photo_url', photo.url);
            }
            const remaining = (formData.photos || []).filter(p => p.url !== photo.url);
            setFormData(prev => ({ ...prev, photos: (prev.photos || []).filter(p => p.url !== photo.url) }));
            if (isEditing) {
                const { error } = await supabase
                    .from('intervention_reports')
                    .update({ photos: remaining })
                    .eq('id', id);
                if (error) throw error;
                invalidateInterventionReport(id);
                if (savedSnapshotRef.current) {
                    savedSnapshotRef.current = {
                        ...savedSnapshotRef.current,
                        photos: savedSnapshotRef.current.photos.filter(u => u !== photo.url),
                    };
                }
            }
            toast.success('Photo supprimée');
            return true;
        } catch {
            toast.error('Erreur lors de la suppression');
            return false;
        }
    };

    // Redresse une photo : la version tournée remplace l'ancienne dans le
    // formulaire, et — via rotateSavedPhoto — dans le rapport enregistré et
    // le dossier du client.
    const rotatePhoto = async (photo, rotation) => {
        if (!photo?.url || !user) return false;
        if (blockIfOffline('la rotation de la photo')) return false;
        const toastId = toast.loading('Rotation de la photo…');
        try {
            const next = await rotateSavedPhoto({ userId: user.id, url: photo.url, rotation });
            setFormData(prev => ({
                ...prev,
                photos: (prev.photos || []).map(p => (p.url === photo.url ? { ...p, url: next.url, path: next.path } : p)),
            }));
            if (isEditing) {
                invalidateInterventionReport(id);
                if (savedSnapshotRef.current) {
                    savedSnapshotRef.current = {
                        ...savedSnapshotRef.current,
                        photos: savedSnapshotRef.current.photos.map(u => (u === photo.url ? next.url : u)),
                    };
                }
            }
            toast.success('Photo redressée', { id: toastId });
            return true;
        } catch (err) {
            toast.error(rotationErrorMessage(err), { id: toastId, duration: 8000 });
            return false;
        }
    };

    // Collage (Ctrl/⌘+V) d'une capture d'écran ou d'une image copiée, n'importe
    // où sur le rapport. On n'intercepte QUE si le presse-papiers contient une
    // image : le collage de texte dans un champ reste intact. Le dernier
    // handlePhotoUpload est lu via une ref (écouteur posé une seule fois).
    const uploadRef = useRef(handlePhotoUpload);
    uploadRef.current = handlePhotoUpload;
    useEffect(() => {
        const onPaste = (e) => {
            const images = imagesFromClipboard(e.clipboardData);
            if (images.length === 0) return;
            e.preventDefault();
            uploadRef.current({ target: { files: images, value: '' } });
        };
        window.addEventListener('paste', onPaste);
        return () => window.removeEventListener('paste', onPaste);
    }, []);

    // Bouton « Coller » : sur téléphone, pas de Ctrl+V. La lecture du
    // presse-papiers doit partir directement du clic (exigence du navigateur).
    const pasteFromClipboard = async () => {
        let images;
        try {
            images = await readClipboardImages();
        } catch (err) {
            toast.error(err?.name === 'NotAllowedError'
                ? "Accès au presse-papiers refusé : autorisez-le dans le navigateur, puis réessayez."
                : 'Impossible de lire le presse-papiers.');
            return;
        }
        if (images.length === 0) {
            toast.error("Pas d'image dans le presse-papiers. Copiez d'abord une image ou une capture d'écran.");
            return;
        }
        await handlePhotoUpload({ target: { files: images, value: '' } });
    };

    return { nativePhotoRef, openCamera, camera, handlePhotoUpload, pasteFromClipboard, removePhoto, rotatePhoto };
};

