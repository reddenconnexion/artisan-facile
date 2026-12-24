import { useState } from 'react';
import { hoursToInput, parseHoursInput } from '../utils/timeTracking';

/**
 * Saisie d'heures prévues (« 6 », « 3,5 » ou « 3h30 »).
 * Remonte des heures décimales, ou null si le champ est vide ou incomplet.
 */
const PlannedHoursInput = ({ id, value, onChange, disabled }) => {
    const current = Number(value) > 0 ? Number(value) : null;
    const [text, setText] = useState('');
    // Le texte tapé reste affiché tel quel tant qu'il correspond à la valeur ;
    // sinon (chargement, article de bibliothèque) la valeur fait foi.
    const shown = parseHoursInput(text) === current ? text : hoursToInput(current);

    return (
        <input
            id={id}
            type="text"
            inputMode="text"
            placeholder="Ex : 6"
            className="w-20 px-2 py-1.5 text-sm text-right border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 disabled:bg-gray-100 dark:disabled:bg-gray-900 disabled:text-gray-500"
            value={shown}
            onChange={(e) => {
                setText(e.target.value);
                onChange(parseHoursInput(e.target.value));
            }}
            disabled={disabled}
        />
    );
};

export default PlannedHoursInput;
