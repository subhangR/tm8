/**
 * The machine reading behind the samples: swap and waiting for a core, which `node.metrics.get` does not give.
 */
import { describe, expect, it } from 'vitest';

import type { HostMetricsSampler } from '../../src/node-metrics/host-metrics.js';
import { MachineReader, parseCpuWaiting, parseSwap } from '../../src/telemetry/machine.js';

const MEMINFO = 'MemTotal:       32865604 kB\nMemAvailable:    2160000 kB\nSwapCached:       104 kB\nSwapTotal:       8388604 kB\nSwapFree:          20 kB\n';
const PRESSURE = 'some avg10=1.53 avg60=21.07 avg300=14.40 total=5120391\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n';

const view = {
  sampledAt: '2026-12-22T11:21:00.000Z', cpu: { percent: 61.2, cores: 8 }, memory: { totalBytes: 100, usedBytes: 52 },
  loadAverage: [8.9, 7, 6] as [number, number, number], disk: { path: '/data', totalBytes: 10, usedBytes: 9 },
  process: { rssBytes: 1, heapUsedBytes: 1, uptimeSeconds: 1 }, hostUptimeSeconds: 1,
};
const reader = (files: Record<string, string>, over: Partial<typeof view> | { loadAverage: null; disk: null } = {}) => new MachineReader({
  sampler: { read: async () => ({ ...view, ...over }) } as unknown as HostMetricsSampler,
  readFile: async (path) => {
    if (files[path] === undefined) throw new Error('ENOENT');
    return files[path];
  },
});

describe('swap and waiting', () => {
  it('reads how much swap is used, and that a machine without swap has none', () => {
    expect(parseSwap(MEMINFO)).toEqual({ totalBytes: 8388604 * 1024, usedBytes: 8388584 * 1024 });
    expect(parseSwap('SwapTotal:  0 kB\nSwapFree:  0 kB\n')).toEqual({ totalBytes: 0, usedBytes: 0 });
    expect(parseSwap('MemTotal: 1 kB\n')).toBeNull();
  });

  it('reads the share of the last minute in which some work waited for a core', () => {
    expect(parseCpuWaiting(PRESSURE)).toBe(21.07);
    expect(parseCpuWaiting('nothing here')).toBeNull();
  });
});

describe('one reading', () => {
  it('puts both beside what the machine already told', async () => {
    expect(await reader({ '/proc/meminfo': MEMINFO, '/proc/pressure/cpu': PRESSURE }).read()).toEqual({
      at: new Date(view.sampledAt), cores: 8, cpuPercent: 61.2, load: 8.9, memoryUsed: 52, memoryTotal: 100,
      swapUsed: 8388584 * 1024, swapTotal: 8388604 * 1024, waitingPercent: 21.07, diskUsed: 9, diskTotal: 10,
    });
  });

  it('is null, and not 0, for what this machine does not give', async () => {
    expect(await reader({}, { loadAverage: null, disk: null }).read()).toMatchObject({
      load: null, swapUsed: null, swapTotal: null, waitingPercent: null, diskUsed: null, diskTotal: null,
    });
  });
});
