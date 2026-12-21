// Appels de l'appli vers les fonctions SUPER PDP (connexion OAuth de
// l'entreprise de l'artisan, synchronisation à la demande).
import { supabase } from './supabase';

async function callFunction(name, body) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Session expirée, veuillez vous reconnecter');
    const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(body ?? {}),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload?.error || `Erreur HTTP ${response.status}`);
    return payload;
}

export const superpdpConnect = (action, body = {}) => callFunction('superpdp-connect', { action, ...body });
export const superpdpSyncNow = () => callFunction('superpdp-sync', {});

/** Régimes de TVA proposés à l'artisan (rythme du e-reporting chez SUPER PDP). */
export const VAT_REGIME_OPTIONS = [
    { value: 'vat_exemption', label: 'Franchise en base (micro-entreprise sans TVA)' },
    { value: 'simplified', label: 'Réel simplifié' },
    { value: 'quarterly', label: 'Réel normal, déclaration trimestrielle' },
    { value: 'monthly', label: 'Réel normal, déclaration mensuelle' },
];
