// Comparateur de prix web : mêmes règles côté appli et côté serveur
// (source : supabase/functions/_shared/priceCompare.ts).
export {
    compareBlocker, BLOCKER_MESSAGES, savingPercent, isFresh, MIN_SOURCES,
} from '../../supabase/functions/_shared/priceCompare.ts';
