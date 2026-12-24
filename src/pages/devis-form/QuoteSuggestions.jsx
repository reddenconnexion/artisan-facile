import { formatDate, formatCurrencyRounded } from '../../utils/format';
import { formatHours } from '../../utils/timeTracking';
import { formatQuantity } from '../../utils/quoteInternalDetail';

const sourceLabel = (entry) => [
    `Devis ${entry.number}`,
    entry.date ? formatDate(entry.date, { month: 'short', year: 'numeric' }) : null,
].filter(Boolean).join(', ');

const priceLabel = (line) => {
    const unit = line.unit && line.unit !== 'u' ? ` ${line.unit}` : '';
    return `${formatQuantity(line.quantity)}${unit} × ${formatQuantity(line.price)} €`;
};

const BlockSuggestion = ({ block, onPick, itemClass }) => {
    const { advice } = block;
    const summary = (
        <>
            <span className="flex justify-between gap-3">
                <span className="font-medium text-gray-900 dark:text-white line-clamp-2">{block.title}</span>
                <span className="shrink-0 font-medium text-gray-900 dark:text-white">{formatCurrencyRounded(block.total)}</span>
            </span>
            {block.detail && <span className="block truncate text-xs text-gray-500 dark:text-gray-400">{block.detail}</span>}
            <span className="block text-xs text-gray-500 dark:text-gray-400">
                {sourceLabel(block)} · {block.lineCount} lignes
                {!advice && block.actualHours !== null && ` · ${formatHours(block.plannedHours)} chiffrées, ${formatHours(block.actualHours)} pointées`}
            </span>
        </>
    );
    if (!advice) {
        return (
            <button type="button" className={`${itemClass} block text-left hover:bg-blue-50 dark:hover:bg-blue-900/20`} onClick={() => onPick(block, false)}>
                {summary}
            </button>
        );
    }
    return (
        <div className={itemClass}>
            {summary}
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                {advice.ratio
                    ? `${formatHours(block.plannedHours)} chiffrées, ${formatHours(block.actualHours)} pointées. `
                    : `${formatHours(advice.hours)} en moyenne sur ce forfait. `}
                Main d'œuvre conseillée : {formatCurrencyRounded(advice.newLaborTotal)} au lieu de {formatCurrencyRounded(advice.laborTotal)}
                {advice.floorPrice !== null && `, à perte sous ${formatCurrencyRounded(advice.floorPrice)}`}.
            </p>
            <div className="mt-1.5 flex flex-wrap gap-2">
                <button type="button" onClick={() => onPick(block, true)} className="px-2.5 py-1.5 rounded-lg bg-ios text-white text-xs font-medium">
                    {advice.ratio ? `Insérer avec ${formatHours(advice.hours)}` : `Insérer à ${formatCurrencyRounded(advice.forfaitPrice)}`}
                </button>
                <button type="button" onClick={() => onPick(block, false)} className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 text-xs font-medium">
                    Comme au devis {block.number}
                </button>
            </div>
        </div>
    );
};

/**
 * Propositions tirées des devis déjà faits, sous l'intitulé en cours de
 * frappe. Visibles par l'artisan seul ; rien n'est rempli sans un clic.
 *
 * @param {object} props
 * @param {{blocks:Array, lines:Array}} props.suggestions
 * @param {(block:object, adjusted:boolean) => void} props.onPickBlock
 * @param {(line:object) => void} props.onPickLine
 * @param {string} props.itemClass Mise en forme d'une proposition (liste ou cartes).
 */
const QuoteSuggestions = ({ suggestions, onPickBlock, onPickLine, itemClass }) => (
    <>
        {suggestions.blocks.map(block => (
            <BlockSuggestion key={block.key} block={block} onPick={onPickBlock} itemClass={itemClass} />
        ))}
        {suggestions.lines.map(entry => {
            const line = entry.raised ? { ...entry.line, price: entry.raised.price } : entry.line;
            return (
                <button
                    key={entry.key}
                    type="button"
                    className={`${itemClass} block text-left hover:bg-blue-50 dark:hover:bg-blue-900/20`}
                    onClick={() => onPickLine(line)}
                >
                    <span className="flex justify-between gap-3">
                        <span className="text-gray-900 dark:text-white line-clamp-2">{line.description}</span>
                        <span className="shrink-0 text-gray-700 dark:text-gray-300">{priceLabel(line)}</span>
                    </span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                        {sourceLabel(entry)}
                        {entry.raised && ` · ${formatHours(entry.raised.hours)} en moyenne : ${formatCurrencyRounded(line.price)} au lieu de ${formatCurrencyRounded(entry.line.price)}`}
                    </span>
                </button>
            );
        })}
    </>
);

export default QuoteSuggestions;
