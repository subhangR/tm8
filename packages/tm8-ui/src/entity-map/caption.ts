import { LAUNCH_MODEL_CATALOG, type EntitySummary } from '@tm8/contract';

/** What a node runs on, in the catalog's words; nothing when it has no model of its own. */
export function modelCaption(row: EntitySummary): string | null {
  const model = (row.state as { model?: unknown }).model;
  if (typeof model !== 'string' || model === '') return null;
  return LAUNCH_MODEL_CATALOG.find((entry) => entry.model === model)?.label ?? model;
}
