import { useState } from 'react';
import { Calculator, X, Save, Plus, Trash2 } from 'lucide-react';
import {
    computeCable, computePaint, computeTiling, computeVoltageDrop, computeConduit,
    computeDrywall, computeConcrete, PLATE_LENGTHS, CONCRETE_MIXES, CEMENT_BAGS,
    toolsForTrade, CALCULATOR_TOOLS, COIL_SIZES, POT_SIZES, CONDUCTOR_AREAS,
} from '../utils/materialsCalc';

const TOOL_LABELS = {
    cable: 'Câble / gaine',
    voltage: 'Chute de tension',
    conduit: 'Conduit',
    paint: 'Peinture',
    tiling: 'Carrelage / sol',
    drywall: 'Placo',
    concrete: 'Béton',
};

const CONDUCTOR_SECTIONS = Object.keys(CONDUCTOR_AREAS).map(Number).sort((a, b) => a - b);
const frNum = (value, digits = 1) => value.toFixed(digits).replace('.', ',');
const sectionLabel = (section) => `${String(section).replace('.', ',')} mm²`;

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

/** Liste de fournitures : chaque ligne se reporte séparément dans le devis. */
const SupplyList = ({ result, emptyText, note, warning, onApply }) => (
    <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg bg-gray-50 dark:bg-gray-800">
        {!result.ready && <p className="text-sm text-gray-500 dark:text-gray-400">{emptyText}</p>}
        {result.ready && (
            <>
                <p className="text-sm font-medium text-gray-700 dark:text-gray-300">À prévoir :</p>
                <ul className="divide-y divide-gray-200 dark:divide-gray-700 my-1">
                    {result.rows.map((row) => {
                        const amount = `${String(row.quantity).replace('.', ',')} ${row.unit}`;
                        return (
                            <li key={row.key} className="flex items-center gap-2 py-1.5">
                                <span className="flex-1 min-w-0 text-sm text-gray-700 dark:text-gray-300">
                                    {row.label}
                                    {row.hint && <span className="block text-xs text-gray-500 dark:text-gray-400">{row.hint}</span>}
                                </span>
                                <span className="font-bold whitespace-nowrap text-gray-900 dark:text-white">{amount}</span>
                                <button
                                    type="button"
                                    onClick={() => onApply(row.quantity, row.lineUnit)}
                                    aria-label={`Appliquer ${amount} : ${row.label}`}
                                    className="px-2 py-1 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
                                >
                                    Appliquer
                                </button>
                            </li>
                        );
                    })}
                </ul>
                <p className="text-xs text-gray-500 dark:text-gray-400">{result.details}</p>
            </>
        )}
        {warning && <p className="text-xs font-semibold text-red-600 mt-1">{warning}</p>}
        <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 mt-1">{note}</p>
    </div>
);

/**
 * Calculatrice du devis. Les onglets suivent le métier du profil (`trade`) ;
 * « Tous les outils » ouvre le reste. Les calculs de quantité se reportent
 * dans la ligne avec leur unité — `onApply(quantité, unité)` ; chute de
 * tension et conduit sont des aides au dimensionnement, sans report.
 */
const MaterialsCalculator = ({ isOpen, onClose, onApply, trade }) => {
    const tradeTools = toolsForTrade(trade);
    const [showAll, setShowAll] = useState(false);
    const [pickedMode, setMode] = useState(null);
    const [voltage, setVoltage] = useState({ length: '', current: '', phases: 'mono', metal: 'cuivre', cosPhi: 0.8, limit: 3 });
    const [conductors, setConductors] = useState([{ id: 1, count: '3', section: 2.5 }]);
    const [cable, setCable] = useState({ length: '', runs: '1', margin: 10, coilSize: 100 });
    const [surface, setSurface] = useState({ length: '', width: '' });
    const [paint, setPaint] = useState({ coats: 2, coverage: '10', containerSize: 10 });
    const [drywall, setDrywall] = useState({ kind: 'cloison', layers: 1, spacing: 60, doubleStuds: 0, plateLength: 2.5, margin: 10 });
    const [walls, setWalls] = useState([{ id: 1, length: '', height: '2,5', openings: '' }]);
    const [concrete, setConcrete] = useState({ shape: 'dalle', diameter: '30', height: '', length: '', width: '', thickness: '12', count: '1', margin: 10, cement: 350, bagSize: 25 });
    const [tilingMargin, setTilingMargin] = useState(10);

    if (!isOpen) return null;

    const tools = showAll ? CALCULATOR_TOOLS : tradeTools;
    // Le profil arrive après le montage : l'onglet ouvert se déduit des outils
    // du moment, il n'est pas figé au premier rendu.
    const mode = tools.includes(pickedMode) ? pickedMode : tools[0];
    const hasMore = tradeTools.length < CALCULATOR_TOOLS.length;
    const isQuantity = ['cable', 'paint', 'tiling'].includes(mode);

    const area = toNumber(surface.length) * toNumber(surface.width);
    const result = mode === 'cable'
        ? computeCable({ ...cable, length: toNumber(cable.length), runs: toNumber(cable.runs) })
        : mode === 'paint'
            ? computePaint({ ...paint, area, coverage: toNumber(paint.coverage) })
            : mode === 'tiling'
                ? computeTiling({ area, margin: tilingMargin })
                : { quantity: 0 };
    const ready = result.quantity > 0;
    const quantityLabel = String(result.quantity).replace('.', ',');
    const apply = (quantity, unit) => { if (quantity > 0) onApply?.(quantity, unit); };

    const drop = mode === 'voltage'
        ? computeVoltageDrop({ ...voltage, length: toNumber(voltage.length), current: toNumber(voltage.current) })
        : null;
    const fill = mode === 'conduit'
        ? computeConduit(conductors.map((c) => ({ count: toNumber(c.count), section: c.section })))
        : null;
    const partition = mode === 'drywall'
        ? computeDrywall({
            ...drywall,
            walls: walls.map((w) => ({ length: toNumber(w.length), height: toNumber(w.height), openings: toNumber(w.openings) })),
            doubleStuds: drywall.doubleStuds === 1,
        })
        : null;
    const pour = mode === 'concrete'
        ? computeConcrete({
            ...concrete,
            length: toNumber(concrete.length),
            width: toNumber(concrete.width),
            thickness: toNumber(concrete.thickness),
            diameter: toNumber(concrete.diameter),
            height: toNumber(concrete.height),
            count: toNumber(concrete.count),
        })
        : null;
    const canApply = ready || partition?.ready || pour?.ready;
    const setWall = (id, patch) => setWalls((list) => list.map((w) => (w.id === id ? { ...w, ...patch } : w)));
    const setConductor = (id, patch) => setConductors((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));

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
                    {tools.length > 1 && (
                        <div className="flex flex-wrap gap-1 bg-gray-100 dark:bg-gray-800 p-1 rounded-lg">
                            {tools.map((key) => (
                                <button
                                    key={key}
                                    type="button"
                                    onClick={() => setMode(key)}
                                    className={`flex-1 whitespace-nowrap px-1.5 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors ${mode === key ? 'bg-white dark:bg-gray-900 text-blue-600 shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'}`}
                                >
                                    {TOOL_LABELS[key]}
                                </button>
                            ))}
                        </div>
                    )}

                    {mode === 'voltage' && (
                        <>
                            <div className="grid grid-cols-2 gap-4">
                                <NumberField
                                    label="Longueur de la liaison (m)"
                                    autoFocus
                                    value={voltage.length}
                                    onChange={(length) => setVoltage({ ...voltage, length })}
                                />
                                <NumberField
                                    label="Intensité (A)"
                                    value={voltage.current}
                                    onChange={(current) => setVoltage({ ...voltage, current })}
                                />
                                <label className="block">
                                    <span className={labelClass}>Réseau</span>
                                    <select className={inputClass} value={voltage.phases} onChange={(e) => setVoltage({ ...voltage, phases: e.target.value })}>
                                        <option value="mono">Mono 230 V</option>
                                        <option value="tri">Tri 400 V</option>
                                    </select>
                                </label>
                                <label className="block">
                                    <span className={labelClass}>Âme</span>
                                    <select className={inputClass} value={voltage.metal} onChange={(e) => setVoltage({ ...voltage, metal: e.target.value })}>
                                        <option value="cuivre">Cuivre</option>
                                        <option value="alu">Aluminium</option>
                                    </select>
                                </label>
                                <SelectField
                                    label="Chute admise"
                                    value={voltage.limit}
                                    onChange={(limit) => setVoltage({ ...voltage, limit })}
                                    options={[[3, '3 % éclairage'], [5, '5 % autres'], [6, '6 % (poste privé)'], [8, '8 % (poste privé)'], [1, '1 %'], [2, '2 %']]}
                                />
                                <SelectField
                                    label="cos φ"
                                    value={voltage.cosPhi}
                                    onChange={(cosPhi) => setVoltage({ ...voltage, cosPhi })}
                                    options={[[0.8, '0,8 (défaut)'], [1, '1 (résistif)'], [0.9, '0,9'], [0.85, '0,85']]}
                                />
                            </div>
                            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg bg-gray-50 dark:bg-gray-800">
                                {!drop.ready && (
                                    <p className="text-sm text-gray-500 dark:text-gray-400">Saisissez la longueur de la liaison (aller simple) et l'intensité.</p>
                                )}
                                {drop.ready && (
                                    <>
                                        <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Section mini :</p>
                                        <p className="text-2xl font-bold text-gray-900 dark:text-white my-1">
                                            {drop.best ? sectionLabel(drop.best.section) : 'Au-delà de 240 mm²'}
                                        </p>
                                        {drop.best && drop.ratingSection > drop.dropSection && (
                                            <p className="text-sm text-gray-700 dark:text-gray-300">
                                                Imposée par le calibre : la chute de tension tiendrait dès {sectionLabel(drop.dropSection)}.
                                            </p>
                                        )}
                                        {!drop.best && (
                                            <p className="text-sm text-red-600">Aucune section normalisée ne tient {voltage.limit} % sur cette liaison.</p>
                                        )}
                                        <table className="w-full mt-2 text-sm">
                                            <tbody>
                                                {drop.rows.map((row) => {
                                                    const ok = row.percent <= voltage.limit + 1e-9;
                                                    const kept = row.section === drop.best?.section;
                                                    return (
                                                        <tr key={row.section} className={kept ? 'font-bold text-gray-900 dark:text-white' : 'text-gray-600 dark:text-gray-400'}>
                                                            <td className="py-0.5">{sectionLabel(row.section)}</td>
                                                            <td className="py-0.5 text-right">{frNum(row.volts)} V</td>
                                                            <td className={`py-0.5 text-right ${ok ? '' : 'text-red-600'}`}>{frNum(row.percent, 2)} %</td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </>
                                )}
                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                                    ΔU = {voltage.phases === 'tri' ? '' : '2 × '}I × L × (ρ/S × cos φ + λ × sin φ), ρ = {voltage.metal === 'alu' ? '0,036' : '0,0225'} Ω·mm²/m, λ = 0,08 mΩ/m, rapportée à 230 V.
                                </p>
                                <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 mt-1">
                                    {drop.ratingSection
                                        ? 'Tient compte de la section mini selon le calibre en logement (NF C 15-100, tableau 10-1F). Mode de pose et conditions particulières restent à vérifier.'
                                        : 'Chute de tension seule : au-delà de 32 A ou en aluminium, l\'intensité admissible et la protection restent à vérifier.'}
                                </p>
                            </div>
                        </>
                    )}

                    {mode === 'conduit' && (
                        <>
                            <div className="space-y-2">
                                <span className={labelClass}>Conducteurs H07V dans la gaine</span>
                                {conductors.map((c) => (
                                    <div key={c.id} className="flex items-center gap-2">
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            aria-label="Nombre de conducteurs"
                                            className={`${inputClass} w-20`}
                                            value={c.count}
                                            onChange={(e) => setConductor(c.id, { count: e.target.value.replace(/[^0-9]/g, '') })}
                                        />
                                        <span className="text-gray-500">×</span>
                                        <select
                                            aria-label="Section"
                                            className={inputClass}
                                            value={c.section}
                                            onChange={(e) => setConductor(c.id, { section: Number(e.target.value) })}
                                        >
                                            {CONDUCTOR_SECTIONS.map((section) => (
                                                <option key={section} value={section}>{sectionLabel(section)}</option>
                                            ))}
                                        </select>
                                        <button
                                            type="button"
                                            disabled={conductors.length === 1}
                                            onClick={() => setConductors((list) => list.filter((x) => x.id !== c.id))}
                                            className="p-2 text-gray-400 hover:text-red-600 disabled:opacity-30"
                                            aria-label="Retirer cette section"
                                        >
                                            <Trash2 className="w-4 h-4" />
                                        </button>
                                    </div>
                                ))}
                                <button
                                    type="button"
                                    onClick={() => setConductors((list) => [...list, { id: Date.now(), count: '1', section: 1.5 }])}
                                    className="flex items-center text-sm font-medium text-blue-600 hover:text-blue-700"
                                >
                                    <Plus className="w-4 h-4 mr-1" />
                                    Autre section
                                </button>
                            </div>
                            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg bg-gray-50 dark:bg-gray-800">
                                {!fill.ready && (
                                    <p className="text-sm text-gray-500 dark:text-gray-400">Indiquez le nombre de conducteurs.</p>
                                )}
                                {fill.ready && (
                                    <>
                                        <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Gaine ICTA mini :</p>
                                        <p className="text-2xl font-bold text-gray-900 dark:text-white my-1">
                                            {fill.conduit ? `Ø ${fill.conduit.diameter} mm` : 'Au-delà du Ø 50'}
                                        </p>
                                        <p className="text-xs text-gray-500 dark:text-gray-400">
                                            {fill.conduit
                                                ? `${frNum(fill.total)} mm² de conducteurs pour ${fill.conduit.usable} mm² utiles (le tiers de la gaine) : ${Math.round(fill.fill)} % occupés.`
                                                : `${frNum(fill.total)} mm² de conducteurs : répartissez sur plusieurs gaines.`}
                                        </p>
                                    </>
                                )}
                                <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 mt-1">
                                    Règle du tiers, conducteurs isolés en gaine ICTA. Pour du câble ou de la goulotte, voir la fiche du fabricant.
                                </p>
                            </div>
                        </>
                    )}

                    {mode === 'drywall' && (
                        <>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                                <label className="block">
                                    <span className={labelClass}>Ouvrage</span>
                                    <select
                                        className={inputClass}
                                        value={drywall.kind}
                                        onChange={(e) => setDrywall({ ...drywall, kind: e.target.value, spacing: e.target.value === 'doublage' ? 40 : 60 })}
                                    >
                                        <option value="cloison">Cloison</option>
                                        <option value="doublage">Doublage</option>
                                    </select>
                                </label>
                                <SelectField
                                    label="Plaques par face"
                                    value={drywall.layers}
                                    onChange={(layers) => setDrywall({ ...drywall, layers })}
                                    options={[[1, '1 (simple)'], [2, '2 (double)']]}
                                />
                                <SelectField
                                    label="Hauteur de plaque"
                                    value={drywall.plateLength}
                                    onChange={(plateLength) => setDrywall({ ...drywall, plateLength })}
                                    options={PLATE_LENGTHS.map((size) => [size, `${frNum(size, 2)} m`])}
                                />
                                <SelectField
                                    label="Entraxe"
                                    value={drywall.spacing}
                                    onChange={(spacing) => setDrywall({ ...drywall, spacing })}
                                    options={[[60, '60 cm'], [40, '40 cm']]}
                                />
                                <SelectField
                                    label="Montants"
                                    value={drywall.doubleStuds}
                                    onChange={(doubleStuds) => setDrywall({ ...drywall, doubleStuds })}
                                    options={[[0, 'Simples'], [1, 'Doublés']]}
                                />
                                <SelectField
                                    label="Chutes"
                                    value={drywall.margin}
                                    onChange={(margin) => setDrywall({ ...drywall, margin })}
                                    options={[[5, '5 %'], [10, '10 %'], [15, '15 %']]}
                                />
                            </div>
                            <div className="space-y-2">
                                {walls.map((wall, index) => (
                                    <div key={wall.id} role="group" aria-label={`Mur ${index + 1}`} className="flex items-end gap-2">
                                        <div className="grid grid-cols-3 gap-2 flex-1">
                                            <NumberField label="Longueur (m)" autoFocus={index === walls.length - 1} value={wall.length} onChange={(length) => setWall(wall.id, { length })} />
                                            <NumberField label="Hauteur (m)" value={wall.height} onChange={(height) => setWall(wall.id, { height })} />
                                            <NumberField label="Ouvert. (m²)" value={wall.openings} onChange={(openings) => setWall(wall.id, { openings })} />
                                        </div>
                                        {walls.length > 1 && (
                                            <button
                                                type="button"
                                                onClick={() => setWalls((list) => list.filter((w) => w.id !== wall.id))}
                                                className="p-2 mb-1 text-gray-400 hover:text-red-600"
                                                aria-label={`Retirer le mur ${index + 1}`}
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        )}
                                    </div>
                                ))}
                                <button
                                    type="button"
                                    onClick={() => setWalls((list) => [...list, { id: Date.now(), length: '', height: list[list.length - 1].height, openings: '' }])}
                                    className="flex items-center text-sm font-medium text-blue-600 hover:text-blue-700"
                                >
                                    <Plus className="w-4 h-4 mr-1" />
                                    Autre mur
                                </button>
                            </div>
                            <SupplyList
                                result={partition}
                                onApply={apply}
                                emptyText={partition.openingsTooLarge
                                    ? "Les ouvertures dépassent la surface d'un mur."
                                    : 'Saisissez la longueur et la hauteur.'}
                                warning={partition.spacingWarning && 'En doublage à simple peau de BA13, Placo limite l\'entraxe à 40 cm.'}
                                note="Ouvertures non déduites des rails et montants. Hauteur limite de l'ossature et appuis : voir la fiche du fabricant."
                            />
                        </>
                    )}

                    {mode === 'concrete' && (
                        <>
                            <div className="grid grid-cols-2 gap-3">
                                <label className="block">
                                    <span className={labelClass}>Ouvrage</span>
                                    <select className={inputClass} value={concrete.shape} onChange={(e) => setConcrete({ ...concrete, shape: e.target.value })}>
                                        <option value="dalle">Dalle / semelle</option>
                                        <option value="poteau">Poteau rond</option>
                                    </select>
                                </label>
                                {concrete.shape === 'poteau' ? (
                                    <>
                                        <NumberField label="Diamètre (cm)" value={concrete.diameter} onChange={(diameter) => setConcrete({ ...concrete, diameter })} />
                                        <NumberField label="Hauteur (m)" autoFocus value={concrete.height} onChange={(height) => setConcrete({ ...concrete, height })} />
                                    </>
                                ) : (
                                    <>
                                        <NumberField label="Longueur (m)" autoFocus value={concrete.length} onChange={(length) => setConcrete({ ...concrete, length })} />
                                        <NumberField label="Largeur (m)" value={concrete.width} onChange={(width) => setConcrete({ ...concrete, width })} />
                                        <NumberField label="Épaisseur (cm)" value={concrete.thickness} onChange={(thickness) => setConcrete({ ...concrete, thickness })} />
                                    </>
                                )}
                                <NumberField label={concrete.shape === 'poteau' ? 'Nombre de poteaux' : "Nombre d'ouvrages"} value={concrete.count} onChange={(count) => setConcrete({ ...concrete, count })} />
                                <div className="col-span-2">
                                    <SelectField
                                        label="Dosage en ciment"
                                        value={concrete.cement}
                                        onChange={(cement) => setConcrete({ ...concrete, cement })}
                                        options={CONCRETE_MIXES.map((mix) => [mix.cement, mix.label])}
                                    />
                                </div>
                                <SelectField
                                    label="Sac de ciment"
                                    value={concrete.bagSize}
                                    onChange={(bagSize) => setConcrete({ ...concrete, bagSize })}
                                    options={CEMENT_BAGS.map((size) => [size, `${size} kg`])}
                                />
                                <SelectField
                                    label="Pertes"
                                    value={concrete.margin}
                                    onChange={(margin) => setConcrete({ ...concrete, margin })}
                                    options={[[0, '0 %'], [5, '5 %'], [10, '10 %'], [15, '15 %']]}
                                />
                            </div>
                            <SupplyList
                                result={pour}
                                onApply={apply}
                                emptyText={concrete.shape === 'poteau'
                                    ? 'Saisissez le diamètre, la hauteur et le nombre de poteaux.'
                                    : "Saisissez la longueur, la largeur et l'épaisseur."}
                                note="Dosages indicatifs, hors ferraillage. Pour un ouvrage porteur, suivre l'étude ou la norme applicable."
                            />
                        </>
                    )}

                    {isQuantity && (mode === 'cable' ? (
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
                    ))}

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

                    {isQuantity && (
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
                    )}

                    {isQuantity && (
                    <button
                        type="button"
                        disabled={!ready}
                        onClick={() => apply(result.quantity, result.lineUnit)}
                        className="w-full flex items-center justify-center px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-blue-600"
                    >
                        <Save className="w-4 h-4 mr-2" />
                        {ready ? `Appliquer ${quantityLabel} ${result.unit}` : 'Appliquer cette quantité'}
                    </button>
                    )}
                    {ready && mode === 'cable' && (
                        <button
                            type="button"
                            onClick={() => apply(result.coils, 'couronne')}
                            className="w-full px-4 py-2 border border-gray-300 dark:border-gray-700 text-gray-800 dark:text-gray-200 rounded-lg text-sm font-medium hover:bg-gray-50 dark:hover:bg-gray-800"
                        >
                            Ou appliquer {result.coils} couronne{result.coils > 1 ? 's' : ''} de {result.coilSize} m
                        </button>
                    )}
                    {canApply && (
                        <p className="text-xs text-center text-gray-500 dark:text-gray-400">La quantité et l'unité de la ligne seront remplacées.</p>
                    )}

                    {hasMore && (
                        <button
                            type="button"
                            onClick={() => setShowAll(!showAll)}
                            className="w-full text-sm font-medium text-blue-600 hover:text-blue-700"
                        >
                            {showAll ? 'Seulement les outils de mon métier' : 'Tous les outils'}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

export default MaterialsCalculator;
