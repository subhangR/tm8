import { describe, expect, it } from 'vitest';

import { createRunPort, lackOfRoom } from '../../src/runs/port.js';
import type { MachineReading } from '../../src/telemetry/machine.js';

const GB = 1024 ** 3;
const calm = { at: new Date('2026-12-23T08:00:00.000Z'), cores: 8, load: 2, memoryUsed: 10 * GB, memoryTotal: 32 * GB, diskUsed: 20 * GB, diskTotal: 80 * GB } as MachineReading;
const free = (gb: number, total = 80) => ({ ...calm, diskUsed: (total - gb) * GB, diskTotal: total * GB });

describe('whether there is room for one more agent', () => {
  it.each<[string, MachineReading, ReturnType<typeof lackOfRoom>]>([
    ['a calm server has', calm, null],
    ['a full disk does not empty itself', free(2.9), { says: 'This server has less than 3 GB of free disk space, and needs 5.', lasting: true }],
    ['5 GB are enough', free(5), null],
    ['on a big disk 5% has to be free', free(7, 160), { says: 'This server has less than 8 GB of free disk space, and needs 8.', lasting: true }],
    ['memory comes back by itself', { ...calm, memoryUsed: 30 * GB }, { says: 'This server is short of memory: 94% is in use.', lasting: false }],
    ['and so does the load', { ...calm, load: 12 }, { says: 'This server is busy: the load is 12.0 on 8 cores.', lasting: false }],
    ['of two reasons, the one that a person has to act on', { ...free(1), load: 12 }, { says: 'This server has less than 2 GB of free disk space, and needs 5.', lasting: true }],
    ['a disk that this machine does not give is no reason', { ...calm, diskUsed: null, diskTotal: null }, null],
  ])('%s', (_name, machine, lack) => expect(lackOfRoom(machine)).toEqual(lack));

  it('keeps the first moment of a lack, until there is room again or it is another one', async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 23, 8, minute));
    const readings = [free(2.9), free(2.4), { ...calm, load: 12 }, calm, free(2.4)].map((reading, i) => ({ ...reading, at: at(i) }));
    const port = createRunPort({ nodeId: 'node', pty: { liveSessionIds: () => [] }, machine: { read: async () => readings.shift()! } });
    const seen = [];
    for (let i = 0; i < 5; i += 1) seen.push((await port.noRoom())?.since ?? null);
    expect(seen).toEqual([at(0), at(0), at(2), null, at(4)].map((x) => x && x.toISOString()));
  });
});

it('starts, ends, closes and tells nobody yet', async () => {
  const port = createRunPort({ nodeId: 'node', pty: { liveSessionIds: () => ['a'] }, machine: { read: async () => calm } });
  expect([port.nodeId, port.liveSessionIds()]).toEqual(['node', ['a']]);
  for (const touch of [port.start, port.end, port.close, port.tell, port.beginAt] as (() => Promise<unknown>)[]) await expect(touch()).rejects.toThrow('only watches');
});
