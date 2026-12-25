import { formatDate } from '../../utils/format';
import { materialDepositAmounts } from '../../utils/materialDeposit';
import { CHANTIER_TYPES, DEFAULT_CHANTIER_TYPE, chantierTypeOrDefault } from '../../utils/timeTracking';

// « Plus d'options » du devis : ouvert ou replié, mémorisé par navigateur.
// L'artisan qui règle ces champs à chaque devis ne l'ouvre qu'une fois.
const MORE_OPTIONS_KEY = 'devis_more_options_open';
export const readMoreOptionsOpen = () => {
    try { return localStorage.getItem(MORE_OPTIONS_KEY) === '1'; } catch { return false; }
};
export const saveMoreOptionsOpen = (open) => {
    try { localStorage.setItem(MORE_OPTIONS_KEY, open ? '1' : '0'); } catch { /* stockage indisponible */ }
};

/**
 * Formulaire allégé : un devis encore en brouillon, qu'il soit neuf ou rouvert.
 * On se fie au statut ENREGISTRÉ : cliquer sur « Accepté » dans les options ne
 * doit pas réorganiser la page sous le doigt avant l'enregistrement.
 */
export const isCompactQuoteForm = (formData, savedStatus) =>
    formData.type === 'quote' && !formData.is_external && (savedStatus || 'draft') === 'draft';

const STATUS_LABELS = {
    sent: 'Envoyé', accepted: 'Accepté', billed: 'Facturé', paid: 'Payé',
    refused: 'Refusé', postponed: 'Reporté', cancelled: 'Annulé',
};

/**
 * Ce que contient « Plus d'options » replié : tout réglage qui change ce que
 * le client reçoit, ou qui s'écarte de l'habitude, reste écrit en clair. Rien
 * ne doit partir sur le devis à l'insu de l'artisan.
 *
 * @returns {string[]}
 */
export const quoteOptionsSummary = ({ formData, diffAddress, subtotal, tva, total, today }) => {
    const parts = [];
    if (formData.status && formData.status !== 'draft') {
        parts.push(`Statut : ${STATUS_LABELS[formData.status] || formData.status}`);
    }
    if (formData.date && formData.date !== today) parts.push(`Daté du ${formatDate(formData.date)}`);
    if (formData.valid_until) parts.push(`Valable jusqu'au ${formatDate(formData.valid_until)}`);

    // Même règle d'exclusivité que le PDF : le pourcentage ne s'imprime que si
    // l'acompte matériel ne s'applique pas.
    const deposit = formData.has_material_deposit
        ? materialDepositAmounts({ ...formData, total_ht: subtotal, total_tva: tva, total_ttc: total })
        : null;
    const percentage = Number(formData.deposit_percentage) || 0;
    if (deposit) parts.push(`Acompte matériel ${deposit.materialTTC.toFixed(2)} €`);
    else if (percentage > 0) parts.push(`Acompte ${percentage} %`);

    if (formData.client_display_mode === 'grouped') parts.push('Présentation groupée');
    if (formData.client_display_mode === 'poste_global') parts.push('Présentation en poste global');
    if (String(formData.work_object || '').trim()) parts.push('Objet des travaux');
    if (diffAddress) parts.push('Autre adresse de chantier');
    if (String(formData.notes || '').trim()) parts.push('Notes');
    if (formData.require_otp) parts.push('Signature vérifiée par email');
    if (formData.vat_on_debits) parts.push('TVA sur les débits');

    const chantier = chantierTypeOrDefault(formData.chantier_type);
    if (chantier !== DEFAULT_CHANTIER_TYPE) {
        parts.push(CHANTIER_TYPES.find(t => t.id === chantier)?.label);
    }
    return parts.filter(Boolean);
};
