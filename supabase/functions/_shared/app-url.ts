// Adresse publique de l'appli, pour les liens des mails et les retours Stripe.
// Le secret APP_URL est facultatif. S'il est saisi sans « https:// »
// (ex. « artisanfacile.fr »), les liens des mails deviennent relatifs et ne
// s'ouvrent plus : on remet le protocole et on retire le « / » final.
const DEFAULT_APP_URL = 'https://artisanfacile.fr';

export function normalizeAppUrl(raw: string | null | undefined): string {
    const value = String(raw ?? '').trim().replace(/\/+$/, '');
    if (!value) return DEFAULT_APP_URL;
    return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

export const APP_URL = normalizeAppUrl(Deno.env.get('APP_URL'));
