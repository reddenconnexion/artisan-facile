// Dossiers photos des chantiers (table `projects`) : un dossier par devis,
// à son titre. La fiche Affaire retrouve ses photos par ce nom.

import { supabase } from './supabase';
import { folderKey } from './affaireSite';

const listFolders = async (clientId) => {
    const { data, error } = await supabase
        .from('projects')
        .select('id, name')
        .eq('client_id', clientId)
        .order('created_at', { ascending: true });
    if (error) throw error;
    return data || [];
};

/** Dossier du client portant ce nom, créé au besoin. Renvoie son id, ou null sans nom. */
export const ensurePhotoFolder = async ({ userId, clientId, name }) => {
    const label = String(name || '').trim();
    if (!userId || clientId == null || !label) return null;
    const existing = (await listFolders(clientId)).find((f) => folderKey(f.name) === folderKey(label));
    if (existing) return existing.id;
    const { data, error } = await supabase
        .from('projects')
        .insert([{ name: label, client_id: clientId, user_id: userId }])
        .select('id')
        .single();
    if (error) throw error;
    return data.id;
};

/**
 * Dossier photos du devis auquel un RDV est rattaché. Une facture renvoie au
 * dossier de son devis. Null si le devis n'existe plus ou est d'un autre client.
 */
export const photoFolderForQuote = async ({ userId, clientId, quoteId }) => {
    if (quoteId == null) return null;
    const fetchDoc = async (id) => {
        const { data, error } = await supabase
            .from('quotes')
            .select('id, title, type, client_id, parent_id')
            .eq('id', id)
            .maybeSingle();
        if (error) throw error;
        return data;
    };
    let doc = await fetchDoc(quoteId);
    if (doc?.parent_id != null && doc.type !== 'amendment') doc = await fetchDoc(doc.parent_id);
    if (!doc || String(doc.client_id) !== String(clientId)) return null;
    return ensurePhotoFolder({ userId, clientId, name: doc.title });
};

/**
 * Range des photos dans un dossier. `targetOf(photo)` donne l'id du dossier
 * (null = sans dossier). La table n'a pas de politique RLS UPDATE : on recrée
 * les lignes puis on supprime les anciennes, comme dans ProjectPhotos. Si la
 * suppression échoue, les copies sont retirées pour ne rien laisser en double.
 * @returns {Promise<object[]>} nouvelles lignes, avec `previousProjectId`
 */
export const movePhotosToFolder = async ({ userId, photos, targetOf }) => {
    const list = photos || [];
    if (!userId || list.length === 0) return [];
    const { data: inserted, error: insertError } = await supabase
        .from('project_photos')
        .insert(list.map((p) => ({
            user_id: userId,
            client_id: p.client_id,
            photo_url: p.photo_url,
            category: p.category,
            description: p.description,
            created_at: p.created_at,
            project_id: targetOf(p),
        })))
        .select();
    if (insertError) throw insertError;
    const rows = inserted || [];
    if (rows.length !== list.length) throw new Error('Copie des photos incomplète');

    const { error: deleteError } = await supabase
        .from('project_photos')
        .delete()
        .in('id', list.map((p) => p.id));
    if (deleteError) {
        await supabase.from('project_photos').delete().in('id', rows.map((r) => r.id));
        throw deleteError;
    }
    const previous = new Map(list.map((p) => [p.photo_url, p.project_id ?? null]));
    return rows.map((r) => ({ ...r, previousProjectId: previous.get(r.photo_url) ?? null }));
};

/**
 * Le titre du devis a changé : son dossier photos prend le nouveau nom, pour
 * que la fiche Affaire continue de le trouver. On n'y touche pas si un dossier
 * porte déjà ce nom, ou si un autre document du client garde l'ancien titre.
 * @returns {Promise<boolean>} true si un dossier a été renommé
 */
export const renamePhotoFolder = async ({ clientId, quoteId, from, to }) => {
    const oldKey = folderKey(from);
    const newKey = folderKey(to);
    if (clientId == null || !oldKey || !newKey || oldKey === newKey) return false;
    const folders = await listFolders(clientId);
    const folder = folders.find((f) => folderKey(f.name) === oldKey);
    if (!folder || folders.some((f) => folderKey(f.name) === newKey)) return false;
    const { data: docs, error: docsError } = await supabase
        .from('quotes')
        .select('id, title, status')
        .eq('client_id', clientId);
    if (docsError) throw docsError;
    const shared = (docs || []).some((d) =>
        String(d.id) !== String(quoteId) && d.status !== 'cancelled' && folderKey(d.title) === oldKey);
    if (shared) return false;
    const { error } = await supabase.from('projects').update({ name: String(to).trim() }).eq('id', folder.id);
    if (error) throw error;
    return true;
};
