/**
 * Images d'un presse-papiers (ou d'un glisser-déposer). Une capture d'écran
 * collée s'appelle toujours « image.png » : on lui donne un nom daté pour
 * distinguer les photos du rapport.
 */
export const imagesFromClipboard = (data) => {
    if (!data) return [];
    // DataTransferItemList est « array-like » (pas garanti itérable).
    const fromItems = Array.from(data.items || [])
        .filter(it => it.kind === 'file' && it.type.startsWith('image/'))
        .map(it => it.getAsFile())
        .filter(Boolean);
    const files = fromItems.length
        ? fromItems
        : Array.from(data.files || []).filter(f => f.type?.startsWith('image/'));
    return nameClipboardImages(files);
};

/** Donne un nom daté aux images sans nom (ou nommées « image.png »). */
export const nameClipboardImages = (files) => {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    return files.map((f, i) => {
        if (f.name && f.name !== 'image.png') return f;
        const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        const name = `capture-${stamp}${files.length > 1 ? `-${i + 1}` : ''}.${ext}`;
        try {
            return new File([f], name, { type: f.type });
        } catch {
            return f;
        }
    });
};

/** Le navigateur sait-il lire une image du presse-papiers sur un bouton ? */
export const canReadClipboard = () =>
    typeof navigator !== 'undefined' && typeof navigator.clipboard?.read === 'function';

/**
 * Lit les images du presse-papiers (bouton « Coller », indispensable sur
 * téléphone où il n'y a pas de Ctrl+V). Le navigateur peut demander
 * l'autorisation (Chrome) ou afficher une bulle « Coller » (iPhone).
 * Renvoie [] si le presse-papiers ne contient pas d'image ; lève une
 * erreur `NotAllowedError` si l'accès est refusé.
 */
export const readClipboardImages = async () => {
    const items = await navigator.clipboard.read();
    const files = [];
    for (const item of items) {
        const type = item.types.find(t => t.startsWith('image/'));
        if (!type) continue;
        const blob = await item.getType(type);
        files.push(new File([blob], '', { type: blob.type || type }));
    }
    return nameClipboardImages(files);
};
