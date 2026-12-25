import { ChevronDown } from 'lucide-react';

/**
 * « Plus d'options » d'un devis en brouillon : tout ce qui a déjà une bonne
 * valeur par défaut. Replié, il dit en une ligne ce qui est réglé.
 */
const QuoteMoreOptions = ({ children, onToggle, open, summary }) => {
    return (
        <section className="border-t border-gray-100 dark:border-gray-800 pt-4">
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={open}
                aria-controls="devis-more-options"
                className="w-full flex items-center justify-between gap-3 py-2 text-left"
            >
                <span className="min-w-0">
                    <span className="block text-sm font-semibold text-gray-900 dark:text-white">Plus d'options</span>
                    {!open && (
                        <span className="block mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                            {summary.length > 0
                                ? summary.join(' · ')
                                : 'Dates, acompte, notes, adresse du chantier…'}
                        </span>
                    )}
                </span>
                <ChevronDown className={`w-5 h-5 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {open && (
                <div id="devis-more-options" className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-8">
                    {children}
                </div>
            )}
        </section>
    );
};

export default QuoteMoreOptions;
