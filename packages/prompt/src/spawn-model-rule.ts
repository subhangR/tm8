/**
 * Provider, model and effort are per-spawn flags (`execution.spawn` request
 * outranks the persona in `resolveLaunchConfig`). Without this sentence agents
 * read "run it on Gemini Neon" as "create a Neon teammate" or stop to ask the
 * user for one. Coordinator and dispatcher layers, v1 and v2, carry it.
 */
export const SPAWN_MODEL_OVERRIDE_RULE =
  'Provider, model and effort are per-spawn flags, not teammates: add `--model <model-id> ' +
  '[--reasoning-effort <e>]` to `tm8 session spawn` (e.g. `--model gemini-4-neon-medium` runs ' +
  'on Antigravity; the model picks its tool). When asked for a model or provider, spawn the ' +
  'best-fit existing teammate with these flags; never create, edit or ask for a teammate to get one.';
