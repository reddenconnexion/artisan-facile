// Connecteur « Assistant IA » (serveur MCP, Edge Function `mcp`).

/** Adresse à coller dans l'assistant IA (Claude, ChatGPT…). Vercel la réécrit
 *  vers la fonction Supabase (voir vercel.json). */
export const MCP_URL = 'https://mcp.artisanfacile.fr/mcp';

/** Page d'aide publique (lisible sans compte, sert de documentation). */
export const MCP_PUBLIC_GUIDE_PATH = '/assistant-ia';

/** Page d'aide dans l'appli. */
export const MCP_GUIDE_PATH = '/app/guide/assistant-ia';

/** Réglages › Application, où se trouvent l'adresse et les accès accordés. */
export const MCP_SETTINGS_PATH = '/app/settings?tab=application#assistant-ia';
