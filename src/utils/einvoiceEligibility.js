/**
 * Éligibilité d'un document à la transmission e-facture (réforme 2026-2027).
 *
 * La facture électronique ne s'échange qu'entre professionnels établis en
 * France, identifiés par leur SIREN. Une vente à un particulier n'est pas
 * transmise : elle relèvera du e-reporting. Un document non émis (brouillon
 * sans numéro légal) ou importé d'un autre outil ne se transmet pas non plus.
 *
 * Miroir exact de getEInvoiceEligibility dans
 * supabase/functions/_shared/b2brouter.ts : la fonction de transmission
 * applique la même règle côté serveur, celle-ci sert à l'afficher avant.
 */

export const normalizeSiren = (v) => String(v ?? '').replace(/\D/g, '');
export const isValidSiren = (v) => /^\d{9}$/.test(normalizeSiren(v));

export const EINVOICE_MESSAGES = {
    not_document: 'Seules les factures et les avoirs se transmettent.',
    external: "Document importé d'un autre outil : transmettez-le depuis cet outil.",
    not_issued: "Émettez d'abord le document (attribution du numéro légal) avant de le transmettre.",
    no_client: 'Aucun client rattaché à ce document.',
    individual: "Client particulier : la facture électronique ne s'échange qu'entre professionnels. Cette vente relèvera du e-reporting, pas de la transmission.",
    no_siren: 'Renseignez le SIREN (9 chiffres) de ce client professionnel dans sa fiche pour pouvoir transmettre.',
    b2c_not_yet: "L'e-reporting des ventes aux particuliers démarre le 1er septembre 2027 : cette vente n'a pas à être déclarée.",
};

/** Début de l'e-reporting B2C (même valeur que B2C_REPORTING_START côté serveur). */
export const B2C_REPORTING_START = '2027-09-01';

export function getEInvoiceEligibility(doc, client) {
    const fail = (reason) => ({ eligible: false, reason, message: EINVOICE_MESSAGES[reason] });

    if (!doc || !['invoice', 'credit_note'].includes(doc.type)) return fail('not_document');
    if (doc.is_external) return fail('external');
    if (!doc.invoice_number) return fail('not_issued');
    if (!client) return fail('no_client');
    if (client.type === 'individual') return fail('individual');
    if (!isValidSiren(client.siren)) return fail('no_siren');
    return { eligible: true, reason: null, message: null };
}

// ── Mode SUPER PDP ──────────────────────────────────────────────────────────
//
// Une fois l'entreprise de l'artisan connectée à SUPER PDP, toute facture
// émise part : en facture électronique vers un pro identifié par son SIREN,
// sinon en e-reporting B2C (particulier). Miroir de getSuperPdpEligibility
// dans supabase/functions/_shared/superpdp.ts.

export const SUPERPDP_MESSAGES = {
    ...EINVOICE_MESSAGES,
    no_siren: 'Renseignez le SIREN (9 chiffres) de ce client professionnel dans sa fiche pour pouvoir transmettre.',
};

export function getSuperPdpEligibility(doc, client) {
    const fail = (reason) => ({ eligible: false, reason, message: SUPERPDP_MESSAGES[reason] });

    if (!doc || !['invoice', 'credit_note'].includes(doc.type)) return fail('not_document');
    if (doc.is_external) return fail('external');
    if (!doc.invoice_number) return fail('not_issued');
    if (!client) return fail('no_client');
    if (client.type && client.type !== 'individual' && !isValidSiren(String(client.siren ?? '').replace(/\D/g, '').slice(0, 9))) return fail('no_siren');
    if (transmissionRule(client) === 'B2C' && String(doc.date ?? new Date().toISOString()).slice(0, 10) < B2C_REPORTING_START) return fail('b2c_not_yet');
    return { eligible: true, reason: null, message: null };
}

/** Facture électronique (B2B) ou e-reporting (B2C) : même règle que le serveur. */
export function transmissionRule(client) {
    if (!client || client.type === 'individual') return 'B2C';
    return isValidSiren(String(client.siren ?? '').replace(/\D/g, '').slice(0, 9)) ? 'B2B' : 'B2C';
}
