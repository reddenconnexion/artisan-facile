// Renders the artisan logo onto a square canvas with rounded corners and
// returns the resulting PNG data URL. Falls back to a centered "contain"
// fit so non-square logos aren't deformed.
// Hauteur du logo sur les devis et factures (mm). « compact » est le carré
// d'origine ; les autres tailles suivent les proportions du logo, sinon un logo
// en largeur reste minuscule dans un carré, même agrandi.
export const LOGO_SIZES = {
    compact: { height: 16, maxWidth: 16 },
    medium: { height: 22, maxWidth: 48 },
    large: { height: 30, maxWidth: 65 },
};

export const logoSizeOf = (profile) => (LOGO_SIZES[profile?.logo_size] ? profile.logo_size : 'compact');

/** Dimensions imprimées (mm) d'un logo de proportions données. */
export const logoBox = (size, ratio = 1) => {
    const { height, maxWidth } = LOGO_SIZES[size] || LOGO_SIZES.compact;
    if (size === 'compact' || !LOGO_SIZES[size]) return { width: 16, height: 16 };
    const safeRatio = ratio > 0 && Number.isFinite(ratio) ? ratio : 1;
    const width = Math.min(height * safeRatio, maxWidth);
    return { width, height: width / safeRatio };
};

const loadLogo = (url) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    return new Promise((resolve, reject) => {
        // Garde-fou anti-blocage : sur mobile (réseau instable), un <img> dont
        // le chargement stagne ne déclenche parfois ni onload ni onerror, ce qui
        // ferait tourner indéfiniment le spinner de la page publique du devis.
        // On borne l'attente et on bascule alors sur le repli (logo brut / sans
        // logo) au lieu de figer toute la génération du PDF.
        const timer = setTimeout(() => reject(new Error('logo load timeout')), 6000);
        img.onload = () => { clearTimeout(timer); resolve(img); };
        img.onerror = () => { clearTimeout(timer); reject(new Error('logo load error')); };
        img.src = url;
    });
};

/** Logo prêt à imprimer aux tailles « medium » et « large », sans marge ajoutée. */
export const buildSizedLogo = async (url, size) => {
    const img = await loadLogo(url);
    const box = logoBox(size, img.width / img.height);
    // 300 points par pouce environ, sans agrandir une petite image.
    const scale = Math.min(1, (box.width * 12) / img.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return { dataUrl: canvas.toDataURL('image/png'), ...box };
};

export const buildRoundedLogoDataUrl = async (url, sizePx = 256, radiusRatio = 0.18) => {
    const img = await loadLogo(url);
    const canvas = document.createElement('canvas');
    canvas.width = sizePx;
    canvas.height = sizePx;
    const ctx = canvas.getContext('2d');
    const r = sizePx * radiusRatio;
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(sizePx - r, 0);
    ctx.quadraticCurveTo(sizePx, 0, sizePx, r);
    ctx.lineTo(sizePx, sizePx - r);
    ctx.quadraticCurveTo(sizePx, sizePx, sizePx - r, sizePx);
    ctx.lineTo(r, sizePx);
    ctx.quadraticCurveTo(0, sizePx, 0, sizePx - r);
    ctx.lineTo(0, r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
    ctx.clip();
    const scale = Math.min(sizePx / img.width, sizePx / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    ctx.drawImage(img, (sizePx - w) / 2, (sizePx - h) / 2, w, h);
    return canvas.toDataURL('image/png');
};
