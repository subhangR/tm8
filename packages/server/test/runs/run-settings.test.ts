import { describe, expect, it } from 'vitest';

import { ConfigError } from '../../src/http/config.js';
import { runSettingsFromEnv } from '../../src/runs/settings.js';

describe('the settings of runs', () => {
  it('are off with four places, until somebody says otherwise', () => {
    expect(runSettingsFromEnv({})).toEqual({ mode: 'off', slots: 4 });
    expect(runSettingsFromEnv({ TM8_RUNS: ' ', TM8_RUN_SLOTS: '' })).toEqual({ mode: 'off', slots: 4 });
  });

  it('take a mode and a number of places', () => {
    expect(runSettingsFromEnv({ TM8_RUNS: ' Watch ', TM8_RUN_SLOTS: ' 6 ' })).toEqual({ mode: 'watch', slots: 6 });
    expect(runSettingsFromEnv({ TM8_RUNS: 'off' }).mode).toBe('off');
    expect(runSettingsFromEnv({ TM8_RUNS: 'act', TM8_RUN_SLOTS: '1' }, null)).toEqual({ mode: 'act', slots: 1 });
  });

  it('refuse to act while something is missing for it, and say what', () => {
    expect(() => runSettingsFromEnv({ TM8_RUNS: 'act' })).toThrow(ConfigError);
    expect(() => runSettingsFromEnv({ TM8_RUNS: 'ACT' })).toThrow(/^TM8_RUNS=act is not possible yet: .+ Use "watch" until then\.$/);
  });

  it('refuse anything else: a slip must not start agents, nor more of them', () => {
    for (const mode of ['on', '1', 'true', 'watching']) expect(() => runSettingsFromEnv({ TM8_RUNS: mode }, null), mode).toThrow(ConfigError);
    for (const slots of ['0', '-1', '2.5', '4x', 'unlimited']) expect(() => runSettingsFromEnv({ TM8_RUN_SLOTS: slots }), slots).toThrow(ConfigError);
  });
});
