import { CheckCircle, X } from 'lucide-react';
import { COMPARISON_DATE, COMPARISON_ROWS, COMPETITORS } from '../content/competitors';

const Cell = ({ value, highlight = false }) => (
    <span className={`inline-flex items-start gap-2 text-sm leading-snug ${highlight ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
        {value.tone === 'yes' && <CheckCircle className="w-4 h-4 text-green-500 flex-shrink-0 mt-0.5" aria-hidden="true" />}
        {value.tone === 'no' && <X className="w-4 h-4 text-gray-400 flex-shrink-0 mt-0.5" aria-hidden="true" />}
        <span>{value.text}</span>
    </span>
);

/**
 * Comparatif fonctions et tarifs de la page d'accueil.
 * @param {{ proPrice: string }} props  tarif Pro standard, ex. « 14,99 €/mois »
 */
const CompetitorComparison = ({ proPrice }) => {
    const rows = COMPARISON_ROWS.map((row) => ({ ...row, usValue: row.us({ proPrice }) }));

    return (
        <section id="comparatif" className="py-20 bg-white border-b border-gray-100 scroll-mt-16">
            <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
                <div className="text-center mb-12">
                    <h2 className="text-3xl sm:text-4xl font-extrabold text-gray-900">
                        Artisan Facile face aux <span className="text-blue-600">autres logiciels</span>
                    </h2>
                    <p className="mt-4 text-lg text-gray-500 max-w-2xl mx-auto">
                        Fonctions et tarifs publics, côte à côte, pour choisir en connaissance de cause.
                    </p>
                </div>

                {/* Ordinateur : tableau */}
                <div className="hidden md:block rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                    <table className="w-full text-left">
                        <thead>
                            <tr className="bg-gray-50 border-b border-gray-200">
                                <th scope="col" className="px-5 py-4 text-xs font-semibold text-gray-500 uppercase w-[24%]">Critère</th>
                                <th scope="col" className="px-5 py-4 text-sm font-extrabold text-blue-700 bg-blue-50 w-[22%]">Artisan Facile</th>
                                {COMPETITORS.map((c) => (
                                    <th key={c.key} scope="col" className="px-5 py-4 text-sm font-bold text-gray-900 w-[18%]">{c.name}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {rows.map((row) => (
                                <tr key={row.key}>
                                    <th scope="row" className="px-5 py-4 text-sm font-semibold text-gray-900 align-top">{row.label}</th>
                                    <td className="px-5 py-4 bg-blue-50/60 align-top"><Cell value={row.usValue} highlight /></td>
                                    {COMPETITORS.map((c) => (
                                        <td key={c.key} className="px-5 py-4 align-top"><Cell value={row[c.key]} /></td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {/* Téléphone : une carte par critère */}
                <div className="md:hidden space-y-4">
                    {rows.map((row) => (
                        <div key={row.key} className="rounded-2xl border border-gray-200 overflow-hidden">
                            <h3 className="px-4 py-3 bg-gray-50 text-sm font-bold text-gray-900 border-b border-gray-200">{row.label}</h3>
                            <dl className="divide-y divide-gray-100">
                                <div className="flex gap-3 px-4 py-3 bg-blue-50/60">
                                    <dt className="w-28 flex-shrink-0 text-sm font-extrabold text-blue-700">Artisan Facile</dt>
                                    <dd className="min-w-0"><Cell value={row.usValue} highlight /></dd>
                                </div>
                                {COMPETITORS.map((c) => (
                                    <div key={c.key} className="flex gap-3 px-4 py-3">
                                        <dt className="w-28 flex-shrink-0 text-sm font-semibold text-gray-600">{c.name}</dt>
                                        <dd className="min-w-0"><Cell value={row[c.key]} /></dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                    ))}
                </div>

                <p className="mt-6 text-xs text-gray-400 text-center max-w-3xl mx-auto leading-relaxed">
                    Tarifs publics hors promotions et fonctions annoncées par chaque éditeur, relevés en {COMPARISON_DATE}.
                    Ils peuvent avoir changé depuis : vérifiez sur le site de chaque éditeur avant de vous engager.
                    Abby, Obat et Tolteck sont des marques de leurs propriétaires respectifs, sans lien avec Artisan Facile.
                </p>
            </div>
        </section>
    );
};

export default CompetitorComparison;
