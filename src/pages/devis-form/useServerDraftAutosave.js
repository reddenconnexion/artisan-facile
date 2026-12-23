import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../utils/supabase';
import { DRAFT_AUTOSAVE_DELAY_MS } from './draftAutosave';

/**
 * Enregistre le brouillon de devis dans la base quelques secondes après la
 * dernière modification (voir draftAutosave.js pour les règles).
 *
 * - Premier enregistrement : le devis est créé, `onCreated(row, { mounted })`
 *   prévient le formulaire (qui prend alors l'URL du devis).
 * - Ensuite : mise à jour, uniquement tant que le devis est encore un
 *   brouillon en base (jamais un devis envoyé depuis un autre appareil).
 * - Quitter le formulaire avec une modification en attente l'enregistre.
 * - Les enregistrements passent l'un après l'autre : jamais deux créations.
 *
 * @param {object} p
 * @param {boolean} p.eligible          voir canAutoSaveDraft
 * @param {object} p.formData           état du formulaire (déclencheur)
 * @param {boolean} p.isEditing
 * @param {string|number} p.id          identifiant du devis en base
 * @param {() => object} p.buildPayload  colonnes à écrire (avec user_id)
 * @param {(row: object, ctx: { mounted: boolean }) => void} [p.onCreated]
 * @param {(payload: object, id: string|number) => Promise<void>} [p.onUpdated]  après une mise à jour
 * @param {(error: Error) => void} [p.onError]
 */
export function useServerDraftAutosave({
    eligible,
    formData,
    isEditing,
    id,
    buildPayload,
    onCreated,
    onUpdated,
    onError,
    delay = DRAFT_AUTOSAVE_DELAY_MS,
}) {
    const savedIdRef = useRef(isEditing ? id : null);
    const lastPayloadRef = useRef(null);
    const inFlightRef = useRef(null);
    const timerRef = useRef(null);
    const pendingRef = useRef(false);
    const mountedRef = useRef(true);
    // L'état initial (formulaire vide ou devis tout juste chargé) n'est pas
    // une modification : rien à enregistrer.
    const initialDataRef = useRef(formData);
    const latest = useRef({ eligible, buildPayload, onCreated, onUpdated, onError });
    latest.current = { eligible, buildPayload, onCreated, onUpdated, onError };
    const [savedAt, setSavedAt] = useState(null);

    useEffect(() => {
        if (isEditing && id) savedIdRef.current = id;
    }, [isEditing, id]);

    const run = useCallback(async () => {
        pendingRef.current = false;
        if (!latest.current.eligible) return null;
        const payload = latest.current.buildPayload();
        const fingerprint = JSON.stringify(payload);
        const existingId = savedIdRef.current;
        if (existingId && fingerprint === lastPayloadRef.current) {
            return { id: existingId, row: null };
        }

        let row;
        if (existingId) {
            const { user_id: _userId, ...changes } = payload;
            const { data, error } = await supabase
                .from('quotes')
                .update({ ...changes, updated_at: new Date().toISOString() })
                .eq('id', existingId)
                .eq('status', 'draft')
                .select('id, quote_number, updated_at')
                .maybeSingle();
            if (error) throw error;
            // Plus un brouillon en base (envoyé ailleurs) : on n'y touche pas.
            if (!data) return null;
            row = data;
            await latest.current.onUpdated?.(payload, existingId);
        } else {
            const { data, error } = await supabase
                .from('quotes')
                .insert([payload])
                .select('id, quote_number, updated_at')
                .single();
            if (error) throw error;
            row = data;
            savedIdRef.current = data.id;
            latest.current.onCreated?.(data, { mounted: mountedRef.current });
        }
        lastPayloadRef.current = fingerprint;
        if (mountedRef.current) setSavedAt(new Date());
        return { id: row.id, row };
    }, []);

    /** Enregistre tout de suite (après l'enregistrement en cours, s'il y en a un). */
    const saveNow = useCallback(async () => {
        clearTimeout(timerRef.current);
        const previous = inFlightRef.current;
        const current = (async () => {
            if (previous) {
                try { await previous; } catch { /* déjà signalé */ }
            }
            return run();
        })();
        inFlightRef.current = current;
        try {
            return await current;
        } catch (error) {
            latest.current.onError?.(error);
            return null;
        } finally {
            if (inFlightRef.current === current) inFlightRef.current = null;
        }
    }, [run]);

    /**
     * Annule l'enregistrement programmé et attend celui en cours : à appeler
     * avant l'enregistrement manuel, qui reprend alors le même devis.
     * @returns {Promise<string|number|null>} identifiant du devis s'il existe
     */
    const settle = useCallback(async () => {
        clearTimeout(timerRef.current);
        pendingRef.current = false;
        if (inFlightRef.current) {
            try { await inFlightRef.current; } catch { /* déjà signalé */ }
        }
        return savedIdRef.current;
    }, []);

    useEffect(() => {
        if (formData === initialDataRef.current || !eligible) return undefined;
        pendingRef.current = true;
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => { saveNow(); }, delay);
        return () => clearTimeout(timerRef.current);
    }, [formData, eligible, delay, saveNow]);

    // Sortie du formulaire avec une modification pas encore enregistrée.
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (pendingRef.current) saveNow();
        };
    }, [saveNow]);

    return { saveNow, settle, savedAt, getSavedId: () => savedIdRef.current };
}
