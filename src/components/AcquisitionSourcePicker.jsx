import { ACQUISITION_SOURCES } from '../utils/acquisitionSource';

/**
 * Origine du client : par quel canal il a connu l'artisan (Google, site,
 * réseaux sociaux, bouche-à-oreille…). Un appui choisit, un second appui
 * sur le même choix l'efface. Alimente le tableau « D'où viennent vos
 * clients » de la page Clients.
 */
const AcquisitionSourcePicker = ({ value, onChange, id = 'acquisition-source', disabled = false, size = 'md' }) => {
    const padding = size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-sm';
    return (
        <div role="radiogroup" aria-labelledby={`${id}-label`} className="flex flex-wrap gap-2">
            {ACQUISITION_SOURCES.map(option => {
                const selected = value === option.value;
                return (
                    <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={disabled}
                        title={option.hint || undefined}
                        onClick={() => onChange(selected ? null : option.value)}
                        className={`${padding} rounded-lg border font-medium transition-colors disabled:opacity-60 ${
                            selected
                                ? 'border-ios bg-ios/10 text-ios'
                                : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800'
                        }`}
                    >
                        {option.label}
                    </button>
                );
            })}
        </div>
    );
};

export default AcquisitionSourcePicker;
