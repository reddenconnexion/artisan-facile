import { useState } from 'react';
import { Calculator, X, Save } from 'lucide-react';
import { computeCable, computePaint, computeTiling, COIL_SIZES, POT_SIZES } from '../utils/materialsCalc';

const TABS = [
    { key: 'cable', label: 'Câble / gaine' },
    { key: 'paint', label: 'Peinture' },
    { key: 'tiling', label: 'Carrelage / sol' },
];

const inputClass = 'w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white';
const labelClass = 'block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1';

// Champ numérique : la saisie reste une chaîne (« 12, » en cours de frappe),
// le calcul la lit avec la virgule comme séparateur décimal.
const toNumber = (text) => parseFloat(String(text).replace(',', '.')) || 0;

const NumberField = ({ label, value, onChange, autoFocus = false }) => (
    <label className="block">
        <span className={labelClass}>{label}</span>
        <input
            type="text"
            inputMode="decimal"
            autoFocus={autoFocus}
            className={inputClass}
            value={value}
            onChange={(e) => onChange(e.target.value.replace(/[^0-9.,]/g, ''))}
        />
    </label>
);

const SelectField = ({ label, value, onChange, options }) => (
    <label className="block">
        <span className={labelClass}>{label}</span>
        <select className={inputClass} value={value} onChange={(e) => onChange(Number(e.target.value))}>
            {options.map(([optionValue, optionLabel]) => (
                <option key={optionValue} value={optionValue}>{optionLabel}</option>
            ))}
        </select>
    </label>
);

const MaterialsCalculator = ({ isOpen, onClose, onApply }) => {
    const [mode, setMode] = useState('cable');
    const [cable, setCable] = useState({ length: '', runs: '1', margin: 10, coilSize: 100 });
    const [surface, setSurface] = useState({ length: '', width: '' });
    const [paint, setPaint] = useState({ coats: 2, coverage: '10', containerSize: 10 });
    const [tilingMargin, setTilingMargin] = useState(10);

    if (!isOpen) return null;

    const area = toNumber(surface.length) * toNumber(surface.width);
    const result = mode === 'cable'
        ? computeCable({ ...cable, length: toNumber(cable.length), runs: toNumber(cable.runs) })
        : mode === 'paint'
            ? computePaint({ ...paint, area, coverage: toNumber(paint.coverage) })
            : computeTiling({ area, margin: tilingMargin });
    const ready = result.quantity > 0;
    const quantityLabel = String(result.quantity).replace('.', ',');
    const apply = (quantity) => { if (quantity > 0) onApply?.(quantity); };

    return (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-md w-full p-6 max-h-[92vh] overflow-y-auto">
                <div className="flex justify-between items-center mb-4">
                    <h3 className="text-lg font-bold text-gray-900 dark:text-white flex items-center">
                        <Calculator className="w-5 h-5 mr-2 text-blue-600" />
                        Calculatrice matériaux
                    </h3>
                    <button onClick={onClose} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300" aria-label="Fermer">
                        <X className="w-5 h-5" />
                    </button>
                </div>

                <div className="space-y-4">
                    <div className="flex bg-gray-100 dark:bg-gray-800 p-1 rounded-lg">
                        {TABS.map((tab) => (
                            <button
                                key={tab.key}
                                type="button"
                                onClick={() => setMode(tab.key)}
                                className={`flex-1 py-1.5 text-sm font-medium rounded-md transition-colors ${mode === tab.key ? 'bg-white dark:bg-gray-900 text-blue-600 shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'}`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {mode === 'cable' ? (
                        <div className="grid grid-cols-2 gap-4">
                            <NumberField
                                label="Longueur d'un tirage (m)"
                                autoFocus
                                value={cable.length}
                                onChange={(length) => setCable({ ...cable, length })}
                            />
                            <NumberField
                                label="Nombre de tirages"
                                value={cable.runs}
                                onChange={(runs) => setCable({ ...cable, runs })}
                            />
                            <SelectField
                                label="Chutes"
                                value={cable.margin}
                                onChange={(margin) => setCable({ ...cable, margin })}
                                options={[[0, '0 %'], [5, '5 %'], [10, '10 %'], [15, '15 %'], [20, '20 %']]}
                            />
                            <SelectField
                                label="Couronne"
                                value={cable.coilSize}
                                onChange={(coilSize) => setCable({ ...cable, coilSize })}
                                options={COIL_SIZES.map((size) => [size, `${size} m`])}
                            />
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 gap-4">
                            <NumberField
                                label="Longueur (m)"
                                value={surface.length}
                                onChange={(length) => setSurface({ ...surface, length })}
                            />
                            <NumberField
                                label="Largeur (m)"
                                value={surface.width}
                                onChange={(width) => setSurface({ ...surface, width })}
                            />
                        </div>
                    )}

                    {mode === 'paint' && (
                        <div className="grid grid-cols-3 gap-3">
                            <SelectField
                                label="Couches"
                                value={paint.coats}
                                onChange={(coats) => setPaint({ ...paint, coats })}
                                options={[[1, '1'], [2, '2'], [3, '3']]}
                            />
                            <NumberField
                                label="Rendement (m²/L)"
                                value={paint.coverage}
                                onChange={(coverage) => setPaint({ ...paint, coverage })}
                            />
                            <SelectField
                                label="Pot"
                                value={paint.containerSize}
                                onChange={(containerSize) => setPaint({ ...paint, containerSize })}
                                options={POT_SIZES.map((size) => [size, `${String(size).replace('.', ',')} L`])}
                            />
                        </div>
                    )}

                    {mode === 'tiling' && (
                        <SelectField
                            label="Chutes"
                            value={tilingMargin}
                            onChange={setTilingMargin}
                            options={[[0, '0 %'], [5, '5 % (simple)'], [10, '10 % (pose droite)'], [15, '15 % (diagonale)']]}
                        />
                    )}

                    <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg bg-gray-50 dark:bg-gray-800">
                        {ready ? (
                            <>
                                <p className="text-sm font-medium text-gray-700 dark:text-gray-300">À prévoir :</p>
                                <p className="text-2xl font-bold text-gray-900 dark:text-white my-1">
                                    {quantityLabel} {result.unit}
                                </p>
                                {mode === 'cable' && (
                                    <p className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                                        soit {result.coils} couronne{result.coils > 1 ? 's' : ''} de {result.coilSize} m
                                    </p>
                                )}
                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{result.details}</p>
                            </>
                        ) : (
                            <p className="text-sm text-gray-500 dark:text-gray-400">
                                {mode === 'cable'
                                    ? 'Saisissez la longueur d\'un tirage et le nombre de tirages.'
                                    : 'Saisissez la longueur et la largeur.'}
                            </p>
                        )}
                    </div>

                    <button
                        type="button"
                        disabled={!ready}
                        onClick={() => apply(result.quantity)}
                        className="w-full flex items-center justify-center px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-blue-600"
                    >
                        <Save className="w-4 h-4 mr-2" />
                        {ready ? `Appliquer ${quantityLabel} ${result.unit}` : 'Appliquer cette quantité'}
                    </button>
                    {ready && mode === 'cable' && (
                        <button
                            type="button"
                            onClick={() => apply(result.coils)}
                            className="w-full px-4 py-2 border border-gray-300 dark:border-gray-700 text-gray-800 dark:text-gray-200 rounded-lg text-sm font-medium hover:bg-gray-50 dark:hover:bg-gray-800"
                        >
                            Ou appliquer {result.coils} couronne{result.coils > 1 ? 's' : ''} de {result.coilSize} m
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

export default MaterialsCalculator;
