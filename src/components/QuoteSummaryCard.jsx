import { lineAmount } from '../utils/clientView';

const LABELS = {
    fr: {
        title: 'En résumé',
        hint: 'Le document complet est juste en dessous — écartez deux doigts pour zoomer.',
        option: 'Option',
        total: 'Total',
        subtotal: 'Total HT',
        vat: 'TVA',
    },
    en: {
        title: 'Summary',
        hint: 'The full document is just below — pinch to zoom.',
        option: 'Option',
        total: 'Total',
        subtotal: 'Subtotal excl. VAT',
        vat: 'VAT',
    },
};

const money = (n) => `${(Number(n) || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const num = (n) => (Number(n) || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 });

/**
 * Résumé lisible d'un devis sur téléphone : objet, lignes, total.
 *
 * Le PDF reste la pièce qui fait foi, mais une page A4 ramenée à la largeur
 * d'un téléphone donne un texte d'environ 4 px : le client devait zoomer
 * avant de savoir ce qu'il signait. Les lignes et le total viennent des mêmes
 * données que le PDF (lignes fermes + options retenues).
 */
const QuoteSummaryCard = ({ title, items = [], selectedOptionals, vatNote, totalHT, totalTTC, amountSuffix = '', lang = 'fr' }) => {
    const L = LABELS[lang] || LABELS.fr;
    const rows = items.filter((item) =>
        item.type === 'section' || !item.is_optional || selectedOptionals?.has(String(item.id)));
    // Une section sans ligne visible (toutes ses options écartées) n'est pas affichée.
    const visible = rows.filter((item, i) =>
        item.type !== 'section' || (rows[i + 1] && rows[i + 1].type !== 'section'));
    if (visible.every((item) => item.type === 'section')) return null;

    return (
        <section className="bg-white rounded-xl shadow p-4 text-gray-900" aria-label={L.title}>
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-600">{L.title}</p>
            {title && <h2 className="mt-1 text-lg font-bold leading-snug">{title}</h2>}

            <ul className="mt-3 divide-y divide-gray-100">
                {visible.map((item, i) => item.type === 'section' ? (
                    <li key={item.id ?? `s${i}`} className="pt-3 pb-1 text-xs font-bold uppercase tracking-wide text-gray-500">
                        {item.description}
                    </li>
                ) : (
                    <li key={item.id ?? i} className="py-2.5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                            <p className="text-[15px] leading-snug whitespace-pre-line break-words">
                                {item.description}
                                {item.is_optional && (
                                    <span className="ml-2 align-middle inline-block px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 text-[11px] font-semibold">{L.option}</span>
                                )}
                            </p>
                            {(item.line_total == null || item.line_total === '') && (parseFloat(item.quantity) || 0) !== 1 && (
                                <p className="mt-0.5 text-sm text-gray-500">
                                    {num(item.quantity)}{item.unit ? ` ${item.unit}` : ''} × {money(item.price)}
                                </p>
                            )}
                        </div>
                        <p className="shrink-0 text-[15px] font-semibold whitespace-nowrap">{money(lineAmount(item))}</p>
                    </li>
                ))}
            </ul>

            {/* Avec TVA, les lignes sont hors taxes : on montre le passage au TTC
                pour que l'addition tombe juste sous les yeux du client. */}
            {totalHT != null && totalTTC - totalHT > 0.005 && (
                <div className="mt-2 pt-2 border-t border-gray-200 space-y-1 text-sm text-gray-600">
                    <div className="flex justify-between gap-3"><span>{L.subtotal}</span><span className="whitespace-nowrap">{money(totalHT)}</span></div>
                    <div className="flex justify-between gap-3"><span>{L.vat}</span><span className="whitespace-nowrap">{money(totalTTC - totalHT)}</span></div>
                </div>
            )}
            <div className="mt-2 pt-3 border-t-2 border-gray-900 flex items-baseline justify-between gap-3">
                <span className="text-base font-bold">{L.total}{amountSuffix}</span>
                <span className="text-2xl font-extrabold whitespace-nowrap">{money(totalTTC)}</span>
            </div>
            {vatNote && <p className="mt-1 text-xs text-gray-500 italic">{vatNote}</p>}
            <p className="mt-3 text-xs text-gray-500">{L.hint}</p>
        </section>
    );
};

export default QuoteSummaryCard;
