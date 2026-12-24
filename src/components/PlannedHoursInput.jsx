import { useState } from 'react';
import { toast } from 'sonner';
import { hoursToInput, parseHoursInput } from '../utils/timeTracking';

/**
 * Saisie d'heures prévues (« 6 », « 3,5 » ou « 3h30 »), enregistrée en quittant
 * le champ ou avec Entrée. Champ vidé : onSave(null).
 */
const PlannedHoursInput = ({ id, value, onSave }) => {
    const initial = hoursToInput(value);
    const [text, setText] = useState(initial);

    const commit = () => {
        const hours = parseHoursInput(text);
        if (text.trim() && hours === null) {
            toast.error('Indiquez un nombre d\'heures valide (ex : 6 ou 3h30).');
            setText(initial);
            return;
        }
        if (hoursToInput(hours) !== initial) onSave(hours);
    };

    return (
        <input
            id={id}
            type="text"
            placeholder="Ex : 6"
            className="w-24 min-h-[44px] px-3 text-base text-right border border-gray-200 dark:border-gray-700 rounded-xl bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-white placeholder-gray-400"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        />
    );
};

export default PlannedHoursInput;
