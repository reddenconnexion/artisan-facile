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
