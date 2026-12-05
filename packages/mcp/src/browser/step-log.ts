/**
 * Per-step evidence: one JSON record per tool call (allowed or refused) in `actions.jsonl`, plus
 * `step-NNNN.json` and, for steps that touched the page, `step-NNNN.png`. The directory is the
 * host side of the container's /out mount, so the browser writes the screenshot and the guard
 * writes the record next to it. `publishSteps` attaches the whole directory to the tm8 task.
 *
 * Typed values are never logged: text is replaced by its length, and secret refs by their handle.
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type StepOutcome = 'allowed' | 'refused' | 'error';

export interface StepRecord {
  step: number;
  at: string;
  tool: string;
  args: Record<string, unknown>;
  outcome: StepOutcome;
  reason?: string;
  pageUrl?: string;
  approval?: { kind: string; digest: string; askId?: string; result: string };
  injectionHits?: string[];
  screenshot?: string;
}

const VALUE_KEYS = new Set(['text', 'value', 'values', 'promptText']);

/** Replace every typed value with a length marker. Labels and element names stay readable. */
export function redactArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (key === 'approval_token') out[key] = typeof value === 'string' ? `[token ${value.length} chars]` : '[token]';
    else if (key === 'secret_ref') out[key] = value;
    else if (key === 'approval' && value && typeof value === 'object' && !Array.isArray(value)) {
      const { token, ...rest } = value as Record<string, unknown>;
      out[key] = token === undefined ? rest : { ...rest, token: typeof token === 'string' ? `[token ${token.length} chars]` : '[token]' };
    }
    else if (VALUE_KEYS.has(key)) out[key] = redactValue(value);
    else if (key === 'fields' && Array.isArray(value)) {
      out[key] = value.map((f) => (f && typeof f === 'object' ? redactArgs(f as Record<string, unknown>) : f));
    } else out[key] = value;
  }
  return out;
}

function redactValue(value: unknown): unknown {
  if (typeof value === 'string') return `[redacted ${value.length} chars]`;
  if (Array.isArray(value)) return value.map(redactValue);
  return '[redacted]';
}

export class StepRecorder {
  private counter = 0;

  constructor(readonly dir: string) {
    mkdirSync(join(dir, 'steps'), { recursive: true });
  }

  /** Reserve the next step number and its screenshot names (host path, container path). */
  next(): { step: number; screenshotHost: string; screenshotContainer: string; name: string } {
    this.counter += 1;
    const name = `step-${String(this.counter).padStart(4, '0')}`;
    return {
      step: this.counter,
      name,
      screenshotHost: join(this.dir, 'steps', `${name}.png`),
      screenshotContainer: `/out/steps/${name}.png`,
    };
  }

  write(record: StepRecord): void {
    const name = `step-${String(record.step).padStart(4, '0')}`;
    const line = JSON.stringify(record);
    writeFileSync(join(this.dir, 'steps', `${name}.json`), `${JSON.stringify(record, null, 2)}\n`);
    appendFileSync(join(this.dir, 'actions.jsonl'), `${line}\n`);
  }
}
