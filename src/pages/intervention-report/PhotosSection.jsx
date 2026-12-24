import { useState } from 'react';
import { Plus, Camera, X, Images, ClipboardPaste, CloudOff } from 'lucide-react';
import { useQueuedPhotos } from '../../hooks/useQueuedPhotos';
import { imagesFromClipboard, canReadClipboard } from '../../utils/clipboardImages';

// Le glisser-déposer ne concerne que des fichiers (pas un texte sélectionné).
const isFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');

export const PhotosSection = ({
    formData, uploadingPhotos, openCamera,
    handlePhotoUpload, pasteFromClipboard, removePhoto, setPhotoViewer,
}) => {
    const { srcOf, isQueued } = useQueuedPhotos();
    // Bouton « Coller » seulement si le navigateur sait lire le presse-papiers.
    const showPaste = !!pasteFromClipboard && canReadClipboard();
    const [dragOver, setDragOver] = useState(false);

    const onDragOver = (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!dragOver) setDragOver(true);
    };
    const onDragLeave = (e) => {
        // Ignore les sorties vers un élément enfant de la zone.
        if (e.currentTarget.contains(e.relatedTarget)) return;
        setDragOver(false);
    };
    const onDrop = (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        setDragOver(false);
        const images = imagesFromClipboard(e.dataTransfer);
        if (images.length) handlePhotoUpload({ target: { files: images, value: '' } });
    };

    return (
    <div
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={`bg-white dark:bg-gray-800 rounded-2xl border p-6 space-y-4 transition-colors ${dragOver ? 'border-blue-400 ring-2 ring-blue-400/40 dark:border-blue-500' : 'border-gray-200 dark:border-gray-700'}`}
    >
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                <Camera className="w-5 h-5 text-blue-500" />
                Photos de l'intervention
            </h2>
            {uploadingPhotos ? (
                <span className="flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg font-medium bg-gray-100 dark:bg-gray-700 text-gray-400">
                    <div className="w-4 h-4 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" /> Upload...
                </span>
            ) : (
                // Appareil photo et galerie séparés : un seul input ne
                // permet pas les deux de façon fiable sur mobile.
                <div className="flex items-center gap-2">
                    <button type="button" onClick={openCamera} className="flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg cursor-pointer transition-colors font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/40">
                        <Camera className="w-4 h-4" /> Photos
                    </button>
                    <label className="flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg cursor-pointer transition-colors font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/40">
                        <Images className="w-4 h-4" /> Galerie
                        <input type="file" accept="image/*" multiple className="hidden" onChange={handlePhotoUpload} />
                    </label>
                    {showPaste && (
                        <button
                            type="button"
                            onClick={pasteFromClipboard}
                            title="Coller une image copiée ou une capture d'écran"
                            className="flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg cursor-pointer transition-colors font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/40"
                        >
                            <ClipboardPaste className="w-4 h-4" /> Coller
                        </button>
                    )}
                </div>
            )}
        </div>

        {(formData.photos || []).length === 0 ? (
            <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={openCamera} className="flex flex-col items-center justify-center h-32 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg cursor-pointer hover:border-blue-400 dark:hover:border-blue-500 transition-colors bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100">
                    <Camera className="w-8 h-8 text-gray-300 dark:text-gray-600 mb-2" />
                    <span className="text-sm text-gray-400 dark:text-gray-500">Prendre des photos</span>
                </button>
                <label className="flex flex-col items-center justify-center h-32 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg cursor-pointer hover:border-blue-400 dark:hover:border-blue-500 transition-colors bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100">
                    <Images className="w-8 h-8 text-gray-300 dark:text-gray-600 mb-2" />
                    <span className="text-sm text-gray-400 dark:text-gray-500">Choisir dans la galerie</span>
                    <input type="file" accept="image/*" multiple className="hidden" onChange={handlePhotoUpload} />
                </label>
            </div>
        ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {(formData.photos || []).map((photo, idx) => (
                    <div key={photo.url} className="relative group rounded-lg overflow-hidden border border-gray-200 dark:border-gray-600 bg-gray-100 dark:bg-gray-700 flex items-center justify-center" style={{ minHeight: '100px', aspectRatio: '4/3' }}>
                        {/* Un tap ouvre la photo en grand : zoom, copie, partage, suppression. */}
                        <button
                            type="button"
                            onClick={() => setPhotoViewer(idx)}
                            className="w-full h-full"
                            aria-label={`Agrandir la photo ${idx + 1}`}
                        >
                            <img
                                src={srcOf(photo.url)}
                                alt={photo.name || `Photo ${idx + 1}`}
                                className="w-full h-full object-contain"
                            />
                        </button>
                        {isQueued(photo.path) && (
                            <span className="absolute inset-x-0 bottom-0 bg-amber-500/90 text-white text-xs font-semibold py-0.5 flex items-center justify-center gap-1 pointer-events-none">
                                <CloudOff className="w-3 h-3" /> En attente d'envoi
                            </span>
                        )}
                        <button
                            type="button"
                            onClick={() => removePhoto(photo)}
                            className="absolute top-1 right-1 p-2.5 bg-black/60 hover:bg-red-500 text-white rounded-full transition-colors shadow-md"
                            title="Supprimer"
                            aria-label="Supprimer la photo"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    </div>
                ))}
                <label className="flex flex-col items-center justify-center border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg cursor-pointer hover:border-blue-400 dark:hover:border-blue-500 transition-colors bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100" style={{ aspectRatio: '4/3' }}>
                    <Plus className="w-6 h-6 text-gray-400 dark:text-gray-500" />
                    <span className="text-xs text-gray-400 dark:text-gray-500 mt-1">Ajouter</span>
                    <input type="file" accept="image/*" multiple className="hidden" onChange={handlePhotoUpload} />
                </label>
            </div>
        )}

        {/* Sur PC (souris) : rappel du collage et du glisser-déposer. */}
        <p className="hidden pointer-fine:flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
            <ClipboardPaste className="w-3.5 h-3.5 flex-shrink-0" />
            {dragOver
                ? 'Relâchez pour ajouter les images au rapport'
                : 'Astuce : collez une image ou une capture d’écran avec Ctrl+V, ou glissez-la ici.'}
        </p>
    </div>
    );
};
