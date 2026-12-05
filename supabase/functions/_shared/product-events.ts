// Événements produit écrits côté serveur.
//
// Les logs des fonctions ne sont conservés que 24 heures : un échec de
// transcription, d'IA ou d'inscription à l'annuaire devenait indiagnosticable
// dès le lendemain (rapport UX du 5 décembre 2026). On consigne donc chaque
// échec significatif dans product_events, la même table que le suivi de
// navigation : durable, interrogeable par l'administrateur, sans donnée
// nominative (identifiant du compte, nom de l'événement, code et raison
// tronquée).
//
// Le client passé peut être celui de l'utilisateur (la politique RLS autorise
// l'insertion de ses propres lignes) ou le client service_role.

// deno-lint-ignore no-explicit-any
type AnyClient = { from: (table: string) => any };

export async function recordServerEvent(
  client: AnyClient | null | undefined,
  userId: string | null | undefined,
  event: string,
  props: Record<string, unknown> = {},
  fn = 'server',
): Promise<void> {
  if (!client || !userId) return;
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'boolean' || typeof value === 'number') clean[key] = value;
    else clean[key] = String(value).slice(0, 160);
  }
  try {
    await client.from('product_events').insert({
      user_id: userId,
      session_id: null,
      event: event.slice(0, 60),
      path: `/server/${fn}`.slice(0, 200),
      props: clean,
      device: 'server',
    });
  } catch (err) {
    // Le suivi ne doit jamais faire échouer la fonction qu'il observe.
    console.warn(`[product-events] ${event} non consigné : ${(err as Error)?.message ?? err}`);
  }
}
