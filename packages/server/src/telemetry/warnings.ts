/**
 * What whoever runs this server should hear before it is in trouble (488): a disk that fills up, and a nightly copy of the
 * database that failed or did not come. One look a minute. What was said last comes back from the database, so a restart
 * says nothing twice.
 */
import { readFile, stat } from 'node:fs/promises';

import { noRoomOn } from '../come-back/job.js';
import type { Db, DbClaims } from '../db/types.js';
import { readDisk } from '../node-metrics/host-metrics.js';
import type { JobOutcome } from '../scheduler/types.js';

const GB = 1024 ** 3;
const HOUR = 3_600_000;
/** With less than this part free a disk fills up. The limit below that is the one under which agents stay away (480). */
const LOW = 0.1;
/** A limit is left only with this part more: a disk at the border does not come and go. */
const SPARE = 0.02;
const COPY_IS_LATE = 26 * HOUR;

/** One thing the server looks at, as `note_server_states` takes and gives it. `free`: in bytes, when the words were written. */
export interface ServerState {
  kind: 'data_disk' | 'system_disk' | 'nightly_copy';
  level: 'fine' | 'high' | 'urgent';
  words: string | null;
  free: number | null;
}
type DiskKind = Exclude<ServerState['kind'], 'nightly_copy'>;
type Disk = Pick<NonNullable<Awaited<ReturnType<typeof readDisk>>>, 'totalBytes' | 'usedBytes'>;

const STOPS = 'When it is full, what is on it stops: often the database, and tm8 with it.';
const DISKS: Readonly<Record<DiskKind, { name: string; high: string; urgent: string; fills: string }>> = {
  data_disk: {
    name: 'The disk with tm8’s data', high: 'Under 5% or 3 GB, agents do not come back by themselves after a restart.',
    urgent: 'If tm8 restarts now, its agents do not come back by themselves.', fills: 'Agents’ work folders, stored files and old conversations usually fill it.',
  },
  system_disk: { name: 'The system disk', high: STOPS, urgent: STOPS, fills: 'Logs, Docker and the database usually fill it.' },
};

/** The file in which `deploy/utho/nightly-backup.sh` says how the last night went. */
export const copyStatusFile = (env: NodeJS.ProcessEnv = process.env): string => env.TM8_BACKUP_STATUS_FILE?.trim() || '/data/backups/tm8-nightly/STATUS';

export class ServerWatch {
  private said: readonly ServerState[] | null = null;
  /** What was free at each look of the last hour. It begins anew when tm8 starts. */
  private readonly past: Record<DiskKind, { at: number; free: number }[]> = { data_disk: [], system_disk: [] };

  constructor(private readonly options: {
    readonly db: Pick<Db, 'rpc'>; readonly claims: DbClaims; readonly nodeId: string; readonly dataDir: string; readonly copyStatus: string;
    readonly disk?: (path: string) => Promise<Disk | null>; readonly now?: () => number;
  }) {}

  async look(): Promise<JobOutcome> {
    const { db, claims, nodeId, dataDir, copyStatus, disk = readDisk, now = Date.now } = this.options;
    const note = (seen: readonly ServerState[] | null) => db.rpc<ServerState[]>(claims, 'note_server_states', [nodeId, seen && JSON.stringify(seen)]);
    this.said ??= await note(null);

    const data = await disk(dataDir);
    const system = await disk('/');
    // One disk can have two names: then both are as large, with as good as the same room.
    const one = data && system && data.totalBytes === system.totalBytes && Math.abs(data.usedBytes - system.usedBytes) < data.totalBytes / 100;
    const seen = [data && this.diskState('data_disk', data, now()), !one && system && this.diskState('system_disk', system, now()), await copyState(copyStatus, now())];
    this.said = await note(seen.filter((state) => !!state));
    return { affected: this.said.filter((state) => state.level !== 'fine').length };
  }

  private diskState(kind: DiskKind, { totalBytes: total, usedBytes: used }: Disk, at: number): ServerState {
    const free = total - used;
    const past = this.past[kind];
    past.push({ at, free });
    while (past[0]!.at < at - HOUR) past.shift();

    const was = this.said!.find((state) => state.kind === kind);
    const spare = SPARE * total;
    const agentsStayAway = (left: number) => noRoomOn({ memoryUsed: 0, memoryTotal: 1, load: null, cores: 1, diskUsed: total - left, diskTotal: total }) !== null;
    const level = agentsStayAway(was?.level === 'urgent' ? free - spare : free) ? 'urgent'
      : free - (was && was.level !== 'fine' ? spare : 0) < LOW * total ? 'high' : 'fine';
    // The same words until it is worse: another level, or half of what they name is gone.
    if (was?.level === level && (level === 'fine' || free > was.free! / 2)) return was;
    if (level === 'fine') return { kind, level, words: null, free };

    const minutes = Math.round((at - past[0]!.at) / 60_000);
    const more = free - past[0]!.free;
    const change = minutes < 2 ? '' : `, ${Math.abs(more) < 0.05 * GB ? 'as much as' : `${gigabytes(Math.abs(more))} GB ${more < 0 ? 'less' : 'more'} than`} ${
      minutes > 55 ? 'an hour' : `${minutes} minutes`} ago`;
    const { name, fills, [level]: stops } = DISKS[kind];
    const words = `${name} is ${level === 'urgent' ? 'nearly full' : 'filling up'}: ${gigabytes(free)} GB of ${Math.round(total / GB)} GB is free${change}. ${stops} ${fills}`;
    return { kind, level, words, free };
  }
}

/** Null: there is no such file, and many servers make no copy this way. */
async function copyState(file: string, at: number): Promise<ServerState | null> {
  let says: string;
  let late = false;
  try {
    says = (await readFile(file, 'utf8')).trim().split('\n')[0]!.slice(0, 300);
    late = at - (await stat(file)).mtimeMs > COPY_IS_LATE;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    says = (error as Error).message;
  }
  const words = late ? `The nightly copy of the database is late. The last word of it is more than 26 hours old: “${says}”`
    : says.startsWith('OK') ? null : `The nightly copy of the database failed. It says: “${says}”`;
  return { kind: 'nightly_copy', level: words ? 'high' : 'fine', words, free: null };
}

const gigabytes = (bytes: number): string => (bytes / GB).toFixed(1);
