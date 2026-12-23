/**
 * The machine at one moment: what `node.metrics.get` reads, and two things it does not, swap and waiting for a core.
 * What this machine does not give is null, never 0 (macOS has neither file; an old kernel has no pressure file).
 */
import { readFile } from 'node:fs/promises';

import { HostMetricsSampler } from '../node-metrics/host-metrics.js';

export interface MachineReading {
  readonly at: Date;
  readonly cores: number;
  readonly cpuPercent: number | null;
  readonly load: number | null;
  readonly memoryUsed: number;
  readonly memoryTotal: number;
  readonly swapUsed: number | null;
  readonly swapTotal: number | null;
  /** Per cent of the last minute in which some work waited for a free core. */
  readonly waitingPercent: number | null;
  readonly diskUsed: number | null;
  readonly diskTotal: number | null;
}

/** Linux `/proc/meminfo` → swap in bytes. */
export function parseSwap(meminfo: string): { usedBytes: number; totalBytes: number } | null {
  const bytes = (label: string): number | null => {
    const match = new RegExp(`^${label}:\\s+(\\d+) kB`, 'm').exec(meminfo);
    return match ? Number(match[1]) * 1024 : null;
  };
  const total = bytes('SwapTotal');
  const free = bytes('SwapFree');
  return total === null || free === null ? null : { totalBytes: total, usedBytes: Math.max(0, total - free) };
}

/** Linux `/proc/pressure/cpu`: the `some` line's average over 60 seconds. */
export function parseCpuWaiting(pressure: string): number | null {
  const match = /^some .*\bavg60=(\d+(?:\.\d+)?)/m.exec(pressure);
  return match ? Number(match[1]) : null;
}

export interface MachineReaderOptions {
  /** Its own, because "busy since the last read" is only true for one reader. */
  readonly sampler: HostMetricsSampler;
  readonly readFile?: (path: string) => Promise<string>;
}

export class MachineReader {
  private readonly text: (path: string) => Promise<string | null>;

  constructor(private readonly options: MachineReaderOptions) {
    const read = options.readFile ?? ((path) => readFile(path, 'utf8'));
    this.text = (path) => read(path).catch(() => null);
  }

  async read(): Promise<MachineReading> {
    const [view, meminfo, pressure] = await Promise.all([
      this.options.sampler.read(), this.text('/proc/meminfo'), this.text('/proc/pressure/cpu'),
    ]);
    const swap = meminfo === null ? null : parseSwap(meminfo);
    return {
      at: new Date(view.sampledAt),
      cores: view.cpu.cores,
      cpuPercent: view.cpu.percent,
      load: view.loadAverage?.[0] ?? null,
      memoryUsed: view.memory.usedBytes,
      memoryTotal: view.memory.totalBytes,
      swapUsed: swap?.usedBytes ?? null,
      swapTotal: swap?.totalBytes ?? null,
      waitingPercent: pressure === null ? null : parseCpuWaiting(pressure),
      diskUsed: view.disk?.usedBytes ?? null,
      diskTotal: view.disk?.totalBytes ?? null,
    };
  }
}
