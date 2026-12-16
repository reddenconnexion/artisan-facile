import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { HERO_QUOTES, quoteTotals } from '../content/heroQuotes';

// Devis d'exemple de la page d'accueil : un devis par métier, un seul visible.
// Le défilement est natif (scroll-snap) : on balaie au doigt sur mobile, et on
// change aussi de métier avec les pastilles ou les flèches.

const STORAGE_KEY = 'af_landing_metier';

const euro = (n) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const qtyLabel = (line) => `${line.qty.toLocaleString('fr-FR')}${line.unit ? ` ${line.unit}` : ''}`;

const storedIndex = () => {
    try {
        const i = HERO_QUOTES.findIndex((q) => q.id === localStorage.getItem(STORAGE_KEY));
        return i >= 0 ? i : 0;
    } catch {
        return 0;
    }
};

const QuoteSheet = ({ quote }) => {
    const totals = quoteTotals(quote);
    const sections = [
        { title: "A — Main d'œuvre", lines: quote.labor },
        { title: 'B — Fournitures', lines: quote.supplies },
    ];

    return (
        <div className="p-6">
            <div className="flex justify-between items-start mb-5">
                <div>
                    <div className="w-9 h-9 bg-blue-600 rounded-lg flex items-center justify-center mb-2">
                        <span className="text-white font-bold">{quote.company[0]}</span>
                    </div>
                    <p className="font-bold text-gray-900 text-sm">{quote.company}</p>
                    <p className="text-xs text-gray-400">14 av. Berthelot, 69007 Lyon</p>
                    <p className="text-xs text-gray-400">SIRET : 812 345 678 00019</p>
                </div>
                <div className="text-right">
                    <p className="text-xl font-extrabold text-blue-600">DEVIS</p>
                    <p className="text-xs text-gray-400 mt-0.5">N° DEV-2026-0012</p>
                    <p className="text-xs text-gray-400">02/04/2026</p>
                    <span className="inline-block mt-1.5 px-2 py-0.5 bg-amber-100 text-amber-700 text-xs font-semibold rounded-full">En attente</span>
                </div>
            </div>

            <div className="bg-gray-50 rounded-lg p-3 mb-4 text-xs">
                <p className="font-semibold text-gray-800 mb-0.5">Client</p>
                <p className="text-gray-600">M. Dupont Bernard — 8 allée des Roses, 69006 Lyon</p>
                <p className="text-gray-400">bernard.dupont@email.fr</p>
            </div>

            {/* Titre et objet des travaux, comme sur le PDF réel */}
            <p className="text-sm font-bold text-gray-900 mb-1">Objet : {quote.objet}</p>
            <p className="text-xs text-gray-500 leading-relaxed mb-4">{quote.description}</p>

            <table className="w-full text-xs mb-4">
                <thead>
                    <tr className="border-b border-gray-200 text-gray-400">
                        <th className="text-left pb-2 font-medium">Description</th>
                        <th className="text-right pb-2 font-medium">Qté</th>
                        <th className="text-right pb-2 font-medium">P.U.</th>
                        <th className="text-right pb-2 font-medium">Total</th>
                    </tr>
                </thead>
                {sections.map(({ title, lines }) => (
                    <tbody key={title} className="text-gray-700">
                        <tr>
                            <td colSpan={4} className="pt-2.5 pb-1">
                                <span className="block bg-blue-50 text-blue-700 font-semibold text-[11px] uppercase tracking-wide px-2 py-1 rounded">
                                    {title}
                                </span>
                            </td>
                        </tr>
                        {lines.map((line) => (
                            <tr key={line.label} className="border-b border-gray-100 align-top">
                                <td className="py-1.5 pr-2">
                                    <p className="font-medium text-gray-800">{line.label}</p>
                                    <p className="text-[11px] text-gray-400 leading-snug">{line.detail}</p>
                                </td>
                                <td className="text-right py-1.5 whitespace-nowrap">{qtyLabel(line)}</td>
                                <td className="text-right py-1.5 whitespace-nowrap pl-2">{euro(line.pu)}</td>
                                <td className="text-right py-1.5 whitespace-nowrap pl-2 font-medium">{euro(line.qty * line.pu)}</td>
                            </tr>
                        ))}
                    </tbody>
                ))}
            </table>

            <div className="flex justify-end mb-4">
                <div className="w-52 text-xs space-y-1">
                    <div className="flex justify-between text-gray-500">
                        <span>Main d'œuvre</span>
                        <span>{euro(totals.labor)}</span>
                    </div>
                    <div className="flex justify-between text-gray-500">
                        <span>Fournitures</span>
                        <span>{euro(totals.supplies)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-gray-900 text-sm border-t border-gray-200 pt-1">
                        <span>Total à payer</span>
                        <span className="text-blue-600">{euro(totals.total)}</span>
                    </div>
                    <p className="text-[11px] text-gray-400 text-right">TVA non applicable, art. 293 B du CGI</p>
                    <div className="flex justify-between text-gray-500 pt-1">
                        <span>Acompte à la signature</span>
                        <span>{euro(totals.deposit)}</span>
                    </div>
                </div>
            </div>

            {/* Réserves : ce qui protège l'artisan, comme sur un vrai devis */}
            <div className="bg-gray-50 rounded-lg p-3 mb-4 text-xs">
                <p className="font-semibold text-gray-800 mb-1">Réserves</p>
                <ul className="list-disc pl-4 space-y-0.5 text-gray-500 leading-snug">
                    {quote.reserves.map((reserve) => (
                        <li key={reserve}>{reserve}</li>
                    ))}
                </ul>
            </div>

            <div className="flex items-center justify-between border-t border-gray-100 pt-3">
                <p className="text-xs text-gray-400">Valable 30 jours · Solde à la fin des travaux</p>
                <div className="flex items-center gap-2">
                    <div className="w-20 h-6 border border-dashed border-gray-300 rounded flex items-center justify-center">
                        <span className="text-xs text-gray-400">Signature</span>
                    </div>
                    <div className="w-6 h-6 bg-green-500 rounded-full flex items-center justify-center">
                        <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                    </div>
                </div>
            </div>
        </div>
    );
};

const HIDE_SCROLLBAR = '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

const HeroQuoteCarousel = () => {
    const [active, setActive] = useState(storedIndex);
    const [height, setHeight] = useState(null);
    const trackRef = useRef(null);
    const chipsRef = useRef(null);
    const last = HERO_QUOTES.length - 1;

    // Au chargement : se placer sans animation sur le métier choisi la dernière fois.
    useLayoutEffect(() => {
        const track = trackRef.current;
        if (track && active > 0) track.scrollLeft = active * track.clientWidth;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // La carte prend la hauteur du devis affiché, pas celle du plus long.
    useLayoutEffect(() => {
        const slide = trackRef.current?.children[active];
        if (!slide) return undefined;
        const measure = () => setHeight(slide.offsetHeight);
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(slide);
        return () => observer.disconnect();
    }, [active]);

    // Garder la pastille du métier affiché visible, et retenir le choix.
    useEffect(() => {
        const chips = chipsRef.current;
        const chip = chips?.children[active];
        if (chip) {
            chips.scrollTo({
                left: chip.offsetLeft - (chips.clientWidth - chip.offsetWidth) / 2,
                behavior: 'smooth',
            });
        }
        try {
            localStorage.setItem(STORAGE_KEY, HERO_QUOTES[active].id);
        } catch {
            // Stockage indisponible (navigation privée) : on n'en a pas besoin.
        }
    }, [active]);

    const goTo = (index) => {
        const track = trackRef.current;
        if (!track) return;
        const target = Math.max(0, Math.min(last, index));
        track.scrollTo({ left: target * track.clientWidth, behavior: 'smooth' });
    };

    const handleScroll = () => {
        const track = trackRef.current;
        if (!track || !track.clientWidth) return;
        const index = Math.round(track.scrollLeft / track.clientWidth);
        if (index !== active) setActive(Math.max(0, Math.min(last, index)));
    };

    const arrowClass =
        'w-8 h-8 flex items-center justify-center rounded-full text-white hover:bg-white/20 transition-colors disabled:opacity-30 disabled:hover:bg-transparent flex-shrink-0';

    return (
        <div className="min-w-0">
            {/* Choix du métier */}
            <div
                ref={chipsRef}
                role="tablist"
                aria-label="Métier du devis d'exemple"
                className={`relative flex gap-2 overflow-x-auto pb-3 mb-1 ${HIDE_SCROLLBAR}`}
            >
                {HERO_QUOTES.map((quote, index) => (
                    <button
                        key={quote.id}
                        type="button"
                        role="tab"
                        aria-selected={index === active}
                        onClick={() => goTo(index)}
                        className={`flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
                            index === active
                                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                : 'bg-white text-gray-600 border-gray-200 hover:border-blue-300 hover:text-blue-600'
                        }`}
                    >
                        <span aria-hidden="true">{quote.emoji}</span>
                        {quote.label}
                    </button>
                ))}
            </div>

            <div className="relative">
                <div className="absolute -inset-4 bg-blue-100 rounded-3xl opacity-30 blur-2xl" />
                <div className="relative bg-white rounded-2xl shadow-2xl overflow-hidden border border-gray-100">
                    <div
                        ref={trackRef}
                        onScroll={handleScroll}
                        style={height ? { height } : undefined}
                        className={`flex items-start overflow-x-auto overflow-y-hidden snap-x snap-mandatory overscroll-x-contain transition-[height] duration-300 ${HIDE_SCROLLBAR}`}
                    >
                        {HERO_QUOTES.map((quote, index) => (
                            <div
                                key={quote.id}
                                role="tabpanel"
                                aria-label={`Devis d'exemple ${quote.label}`}
                                aria-hidden={index !== active}
                                className="w-full flex-shrink-0 snap-center snap-always"
                            >
                                <QuoteSheet quote={quote} />
                            </div>
                        ))}
                    </div>

                    <div className="bg-blue-600 px-2 py-1.5 flex items-center justify-between gap-2">
                        <button
                            type="button"
                            onClick={() => goTo(active - 1)}
                            disabled={active === 0}
                            aria-label="Métier précédent"
                            className={arrowClass}
                        >
                            <ChevronLeft className="w-5 h-5" />
                        </button>
                        <div className="text-center min-w-0">
                            <p className="text-white text-xs font-medium">
                                Voici ce que reçoit votre client — en 2 minutes chrono
                            </p>
                            <p className="text-blue-200 text-[11px]">
                                <span className="sm:hidden">Balayez pour voir un devis de votre métier</span>
                                <span className="hidden sm:inline">Choisissez votre métier pour voir un devis qui vous ressemble</span>
                                {' · '}{active + 1}/{HERO_QUOTES.length}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => goTo(active + 1)}
                            disabled={active === last}
                            aria-label="Métier suivant"
                            className={arrowClass}
                        >
                            <ChevronRight className="w-5 h-5" />
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default HeroQuoteCarousel;
