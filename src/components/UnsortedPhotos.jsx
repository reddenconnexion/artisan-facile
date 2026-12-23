import { useState } from 'react';
import { Check, FolderInput, Loader2, Maximize2 } from 'lucide-react';
import { formatDate } from '../utils/format';
import PhotoLightbox from './PhotoLightbox';

const PREVIEW = 8;

/**
 * Photos du client rangées dans aucune affaire, à classer depuis la fiche
 * Affaire : on touche celles du chantier, puis « Ranger ».
 *
 * @param {object} props
 * @param {object[]} props.photos
 * @param {(photos: object[]) => Promise<boolean>} props.onSort
 */
const UnsortedPhotos = ({ photos, onSort }) => {
    const [selected, setSelected] = useState(() => new Set());
    const [showAll, setShowAll] = useState(false);
    const [saving, setSaving] = useState(false);
    const [lightboxIndex, setLightboxIndex] = useState(null);

    const chosen = photos.filter(p => selected.has(p.id));
    const allChosen = chosen.length === photos.length;
    const visible = showAll ? photos : photos.slice(0, PREVIEW);

    const toggle = (id) => setSelected(prev => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
    });

    const toggleAll = () => {
        setShowAll(true);
        setSelected(allChosen ? new Set() : new Set(photos.map(p => p.id)));
    };

    const sort = async () => {
        if (saving || chosen.length === 0) return;
        setSaving(true);
        const ok = await onSort(chosen);
        if (ok) setSelected(new Set());
        setSaving(false);
    };

    return (
        <div className="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800">
            <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-gray-900 dark:text-white">À classer ({photos.length})</p>
                <button type="button" onClick={toggleAll} className="tap-target text-sm text-ios hover:underline">
                    {allChosen ? 'Tout désélectionner' : 'Tout sélectionner'}
                </button>
            </div>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-2">
                Photos de ce client qui ne sont rangées dans aucune affaire. Touchez celles de ce chantier.
            </p>
            <div className="grid grid-cols-4 gap-2">
                {visible.map((p, i) => {
                    const isSelected = selected.has(p.id);
                    const date = formatDate(p.created_at);
                    return (
                        <div key={p.id} className="relative aspect-square">
                            <button
                                type="button"
                                onClick={() => toggle(p.id)}
                                aria-pressed={isSelected}
                                aria-label={`Photo à classer du ${date}`}
                                title={[date, p.description].filter(Boolean).join(' · ')}
                                className={`w-full h-full rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-800 ${isSelected ? 'ring-2 ring-blue-600' : ''}`}
                            >
                                <img src={p.photo_url} alt="" loading="lazy" className={`w-full h-full object-cover ${isSelected ? 'opacity-70' : ''}`} />
                            </button>
                            {isSelected && (
                                <span className="absolute top-1 left-1 bg-blue-600 text-white rounded-full p-0.5 pointer-events-none">
                                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                </span>
                            )}
                            <button
                                type="button"
                                onClick={() => setLightboxIndex(i)}
                                aria-label={`Agrandir la photo du ${date}`}
                                className="absolute bottom-0 right-0 p-1.5"
                            >
                                <span className="block bg-black/50 text-white rounded-md p-1">
                                    <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </span>
                            </button>
                        </div>
                    );
                })}
            </div>
            {!showAll && photos.length > PREVIEW && (
                <button type="button" onClick={() => setShowAll(true)} className="mt-2 text-sm text-ios hover:underline">
                    Voir les {photos.length} photos à classer
                </button>
            )}
            {chosen.length > 0 && (
                <button
                    type="button"
                    onClick={sort}
                    disabled={saving}
                    className="tap-target mt-3 w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50"
                >
                    {saving
                        ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        : <FolderInput className="w-4 h-4" aria-hidden="true" />}
                    Ranger {chosen.length} photo{chosen.length > 1 ? 's' : ''} dans cette affaire
                </button>
            )}
            <PhotoLightbox
                photos={photos.map(p => ({ src: p.photo_url, name: p.description || '', caption: p.description || '' }))}
                index={lightboxIndex}
                onIndexChange={setLightboxIndex}
            />
        </div>
    );
};

export default UnsortedPhotos;
