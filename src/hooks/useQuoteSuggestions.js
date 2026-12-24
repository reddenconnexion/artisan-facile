import { useCallback, useMemo } from 'react';
import { useQuoteHistory } from './useDataCache';
import { buildSuggestionIndex, suggestForQuery } from '../utils/quoteSuggestions';

const NONE = { blocks: [], lines: [] };

/**
 * Suggestions de remplissage tirées des devis déjà faits. Sans historique
 * (chargement, hors ligne, premier devis), la liste reste simplement vide.
 *
 * @param {object} p
 * @param {boolean} p.enabled         Devis modifiable.
 * @param {number|string} [p.quoteId] Devis en cours, exclu des suggestions.
 * @param {object} [p.userProfile]
 * @returns {(item: object) => {blocks: Array, lines: Array}}
 */
export const useQuoteSuggestions = ({ enabled, quoteId, userProfile }) => {
    const { data } = useQuoteHistory(enabled);
    const hourlyRate = parseFloat(userProfile?.ai_hourly_rate) || 0;
    const costRate = parseFloat(userProfile?.labor_cost_rate) || 0;

    const index = useMemo(
        () => (enabled && data ? buildSuggestionIndex(data.quotes, data.tracking, { hourlyRate, costRate, excludeId: quoteId }) : null),
        [enabled, data, hourlyRate, costRate, quoteId],
    );

    return useCallback((item) => {
        // Une ligne déjà chiffrée est en cours de retouche : ne pas s'en mêler.
        if (!index || (parseFloat(item?.price) || 0) !== 0) return NONE;
        return suggestForQuery(index, item.description, {
            blocksAllowed: item.type !== 'material',
            linesAllowed: item.type !== 'section',
        });
    }, [index]);
};
