/** When tm8 warns whoever runs the server, what it says, and that it does not say it again and again. */
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { ServerWatch, copyStatusFile, type ServerState } from '../../src/telemetry/warnings.js';

const GB = 1024 ** 3;
const T0 = Date.parse('2026-12-23T20:00:00Z');
let folder: string;
let status: string;
beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'tm8-warnings-')); status = join(folder, 'STATUS'); });
afterEach(() => rm(folder, { recursive: true, force: true }));

/** A server with 200 GB for its data and a system disk of its own. `known`: what the database has from the run before. */
function server({ known = [] as ServerState[], total = 200, system = { total: 300, free: 150 } } = {}) {
  let [states, now, free] = [known, T0, total];
  const watch = new ServerWatch({
    db: { rpc: async (_claims: unknown, _door: string, [, seen]: [string, string | null]) => (seen === null ? states : (states = JSON.parse(seen))) } as never,
    claims: { backgroundJob: 'telemetry' }, nodeId: 'node', dataDir: '/data', copyStatus: status, now: () => now,
    disk: async (path) => {
      const [size, left] = path === '/' ? [system.total, system.free] : [total, free];
      return { totalBytes: size * GB, usedBytes: (size - left) * GB };
    },
  });
  const state = (kind: ServerState['kind']) => states.find((one) => one.kind === kind);
  /** So many minutes later, with so much free on the disk with the data. */
  const look = async (minutes: number, left: number) => { now += minutes * 60_000; free = left; await watch.look(); return state('data_disk')!; };
  return { look, state };
}

it('tells of a disk under 10%, is urgent under 5%, and does not come and go at the border', async () => {
  const { look } = server();
  const levels: string[] = [];
  for (const left of [20.1, 19.9, 23.9, 24.1, 21, 9.9, 13.9, 14.1, 23.9, 24.1]) levels.push(`${left} ${(await look(1, left)).level}`);
  expect(levels).toEqual(['20.1 fine', '19.9 high', '23.9 high', '24.1 fine', '21 fine', '9.9 urgent', '13.9 urgent', '14.1 high', '23.9 high', '24.1 fine']);
  expect((await server({ total: 20 }).look(0, 2.9)).level, 'under 3 GB, whatever part that is').toBe('urgent');
});

it('says how much is left, how much that was an hour ago, what stops working and what fills it', async () => {
  const { look } = server({ total: 196 });
  await look(0, 50);
  await look(30, 30);
  const rest = 'Under 5% or 3 GB, agents do not come back by themselves after a restart. Agents’ work folders, stored files and old conversations usually fill it.';
  expect((await look(20, 19)).words).toBe(`The disk with tm8’s data is filling up: 19.0 GB of 196 GB (9.7%) is free, 31.0 GB less than 50 minutes ago. ${rest}`);
  const full = await look(40, 9.3);
  expect(full.words).toBe(`The disk with tm8’s data is nearly full: 9.3 GB of 196 GB (4.7%) is free, 20.7 GB less than an hour ago. ${rest}`);
  expect(await look(60, 12), 'a little more room is not good news yet').toEqual(full);
});

it('keeps its words until half of what they name is gone, and through a restart of tm8', async () => {
  const { look, state } = server();
  const said = (await look(0, 9)).words;
  expect((await look(1, 4.6)).words).toBe(said);
  const after = server({ known: [state('data_disk')!] });
  expect((await after.look(1, 4.6)).words).toBe(said);
  expect((await after.look(2, 4.4)).words).toContain('nearly full: 4.4 GB of 200 GB (2.2%) is free, 0.2 GB less than 2 minutes ago.');
});

it('tells of the system disk by itself, and not when it is the same disk under another name', async () => {
  const two = server({ system: { total: 300, free: 8 } });
  expect((await two.look(0, 100)).level).toBe('fine');
  expect(two.state('system_disk')).toMatchObject({ level: 'urgent', words: expect.stringMatching(/^The system disk is nearly full: 8\.0 GB of 300 GB \(2\.7%\) is free\. .*database/) });
  const one = server({ system: { total: 200, free: 8.1 } });
  expect([(await one.look(0, 8)).level, one.state('system_disk')]).toEqual(['urgent', undefined]);
});

it('tells of the nightly copy of the database in its own words when it failed and when it did not come, and not where there is none', async () => {
  const [ok, failed] = ['OK 2026-12-22T22:15:40Z: tm8.dump, 812 MB', 'FAILED 2026-12-22T22:15:40Z: the copy could not be read back.'];
  const copy = async (line?: string, hoursAgo = 0) => {
    if (line) await writeFile(status, `${line}\n`).then(() => utimes(status, new Date(), new Date(T0 - hoursAgo * 3_600_000)));
    const { look, state } = server();
    await look(0, 100);
    return state('nightly_copy');
  };
  expect(await copy()).toBeUndefined();
  expect(await copy(ok, 25.9)).toMatchObject({ level: 'fine', words: null });
  expect(await copy(ok, 26.1)).toMatchObject({ level: 'high', words: `The nightly copy of the database is late. The last word of it is more than 26 hours old: “${ok}”` });
  expect(await copy(failed, 1)).toMatchObject({ level: 'high', words: `The nightly copy of the database failed. It says: “${failed}”` });
  expect([copyStatusFile({}), copyStatusFile({ TM8_BACKUP_STATUS_FILE: ' /backups/STATUS ' })]).toEqual(['/data/backups/tm8-nightly/STATUS', '/backups/STATUS']);
});
