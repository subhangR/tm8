/**
 * Whether this server runs approved plans, and how many agents of all runs together it takes. Read once at boot.
 *
 * `off`: there is no controller, and no run can be started. `watch`: every run is only watched, whatever its own row says:
 * tm8 writes down what it would do and does nothing. `act`: it starts and ends agents, for each run that a person started
 * to act.
 *
 * Refused rather than defaulted, as TM8_SPACE_SESSIONS is: a slip must not start agents, nor more of them.
 */
import { ConfigError } from '../http/config.js';

const RUN_MODES = ['off', 'watch', 'act'] as const;
const DEFAULT_RUN_SLOTS = 4;

/**
 * What has to be there before a run may start agents by itself. While this is a sentence, no server starts with
 * TM8_RUNS=act. Null allows it, for every server: that is a decision of the owner, and a pull request of its own.
 */
const MISSING_FOR_ACT: string | null = 'agents first need a service and a user of their own, a run the rules for what agents may do in it, and all of it a security review.';

export interface RunSettings {
  readonly mode: (typeof RUN_MODES)[number];
  readonly slots: number;
}

export function runSettingsFromEnv(env: NodeJS.ProcessEnv, missing: string | null = MISSING_FOR_ACT): RunSettings {
  const asked = env.TM8_RUNS?.trim().toLowerCase() || 'off';
  const mode = RUN_MODES.find((m) => m === asked);
  if (!mode) throw new ConfigError(`TM8_RUNS must be "off", "watch" or "act", got ${JSON.stringify(env.TM8_RUNS)}`);
  if (mode === 'act' && missing !== null) throw new ConfigError(`TM8_RUNS=act is not possible yet: ${missing} Use "watch" until then.`);
  const slots = env.TM8_RUN_SLOTS?.trim() || String(DEFAULT_RUN_SLOTS);
  if (!/^[1-9]\d{0,3}$/.test(slots)) throw new ConfigError(`TM8_RUN_SLOTS must be a whole number of at least 1, got ${JSON.stringify(env.TM8_RUN_SLOTS)}`);
  return { mode, slots: Number(slots) };
}
