/**
 * Search knobs, read once at boot (docs/features/search/DESIGN.md §15.1).
 *
 * Every knob has a default that works on a node with nothing installed: the
 * indexer runs and keyword search answers. The local models are used only where
 * somebody asked for them and their program and files are present.
 */
import { join } from 'node:path';

export interface SearchConfig {
  /** `TM8_SEARCH_INDEXER`: `off` stops indexing; queries still serve the index that exists. */
  readonly indexer: boolean;
  /**
   * The model host program, or `null` for none, which is the default: nothing is
   * downloaded or started because tm8 was updated. `TM8_SEARCH_MODELS=on` asks
   * for the local models and gives `undefined`, the bundled `tm8-embed` if it is
   * installed. `TM8_EMBED_BIN` names a program outright; set but empty it means
   * none, whatever else is set.
   */
  readonly embedBin: string | null | undefined;
  /** `TM8_SEARCH_MODELS_DIR`: where verified model files live. */
  readonly modelsDir: string;
  /** `TM8_SEARCH_EMBED_THREADS`: CPU threads the model host may use. */
  readonly embedThreads: number;
  /** `TM8_SEARCH_BUDGET_MS`: the time one search request may spend. */
  readonly budgetMs: number;
  /** `TM8_SEARCH_RERANK`: `off` skips the cross-encoder. */
  readonly rerank: boolean;
}

export const SEARCH_BUDGET_MS_DEFAULT = 800;
export const SEARCH_EMBED_THREADS_DEFAULT = 2;

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const text = value.trim().toLowerCase();
  if (['off', '0', 'false', 'no'].includes(text)) return false;
  if (['on', '1', 'true', 'yes'].includes(text)) return true;
  return fallback;
}

function integer(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function readSearchConfig(env: NodeJS.ProcessEnv, dataDir: string): SearchConfig {
  const bin = env.TM8_EMBED_BIN;
  const models = env.TM8_SEARCH_MODELS_DIR;
  return {
    indexer: flag(env.TM8_SEARCH_INDEXER, true),
    embedBin: bin !== undefined ? bin.trim() || null : flag(env.TM8_SEARCH_MODELS, false) ? undefined : null,
    modelsDir: models && models.trim() !== '' ? models.trim() : join(dataDir, 'models'),
    embedThreads: integer(env.TM8_SEARCH_EMBED_THREADS, SEARCH_EMBED_THREADS_DEFAULT, 1, 64),
    budgetMs: integer(env.TM8_SEARCH_BUDGET_MS, SEARCH_BUDGET_MS_DEFAULT, 50, 30_000),
    rerank: flag(env.TM8_SEARCH_RERANK, true),
  };
}
