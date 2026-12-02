// Connecteur « Assistant IA » (serveur MCP, Edge Function `mcp`).

/** Adresse à coller dans l'assistant IA (Claude, ChatGPT…). */
export const MCP_URL = `${(import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '')}/functions/v1/mcp`;

/** Page d'aide dans l'appli. */
export const MCP_GUIDE_PATH = '/app/guide/assistant-ia';

/** Réglages › Application, où se trouvent l'adresse et les accès accordés. */
export const MCP_SETTINGS_PATH = '/app/settings?tab=application#assistant-ia';
