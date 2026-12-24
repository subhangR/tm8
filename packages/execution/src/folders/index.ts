/**
 * THE DOOR: how tm8 opens a tenant's files and runs git there. Only through that tenant's host, with its rights, never
 * with tm8's own (HOST.md 2.3). tm8 has no right in a tenant's folder, and that is the point:
 *
 * - git runs programs that a repository names (filters, `textconv`). Run by tm8, they would run as tm8.
 * - A link leads anywhere. A tenant who puts a link to another tenant's files in place of its own is refused by the
 *   kernel, because the host that follows it is that tenant.
 *
 * The path decides who is asked: a path in a tenant's folder goes to its host, any other path is done here, as before.
 * A tenant whose host is not here is refused with a sentence. Nothing is ever done here instead.
 *
 * Only what the converted callers use is here. Who uses it: `SpawnService.startShell` (a terminal's scratch folder and
 * its branch). Every other place that opens a session's files does it itself, and for a tenant's folder the kernel
 * refuses it, because tm8 may not enter there.
 */
import * as fs from 'node:fs/promises';

import { HostError, type FILE_CALLS, type FileStat, type HostConnection } from '@tm8/host';

import type { Tenant, TenantUsers } from '../tenants/index.js';

/** What the door needs of a host: `HostConnection.work`, nothing else. */
export type Hands = Pick<HostConnection, 'work' | 'isHere'>;

export interface RunResult { code: number | null; signal: number | null; stdout: string; stderr: string; stopped: 'time' | 'size' | 'cancel' | null }

const RUN_MS = 30_000, RUN_BYTES = 4 * 1024 * 1024;
/** What git sees around it in a tenant's host. It reads no settings of tm8, and runs no hook and no monitor. */
const GIT_ENV = { GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', LANG: 'C.UTF-8', PATH: '/usr/local/bin:/usr/bin:/bin' } as const;

export class Folders {
  constructor(
    private readonly tenants: TenantUsers | null,
    /** The hands of a tenant's host, while it is here. */
    private readonly hands: (tenant: Tenant) => Hands | null,
  ) {}

  /** Who is asked for this path: a tenant, or null for tm8 itself. */
  whose(path: string): Tenant | null {
    // A path among the tenants' folders that no tenant holds as it is written is refused, and never done here.
    return this.tenants?.claim(path) ?? null;
  }

  async mkdir(path: string, options: { recursive?: boolean; mode?: number } = {}): Promise<void> {
    const tenant = this.whose(path);
    if (!tenant) return void await fs.mkdir(path, options);
    await this.ask(tenant, 'mkdir', [path, options]);
  }

  async chmod(path: string, mode: number): Promise<void> {
    const tenant = this.whose(path);
    if (!tenant) return fs.chmod(path, mode);
    await this.ask(tenant, 'chmod', [path, mode]);
  }

  /** Of the path itself, not of where a link leads. */
  async lstat(path: string): Promise<FileStat> {
    const tenant = this.whose(path);
    if (tenant) return await this.ask(tenant, 'lstat', [path]) as FileStat;
    const stat = await fs.lstat(path);
    return {
      kind: stat.isFile() ? 'file' : stat.isDirectory() ? 'folder' : stat.isSymbolicLink() ? 'link' : 'other',
      size: stat.size, mode: stat.mode, uid: stat.uid, gid: stat.gid, dev: stat.dev, ino: stat.ino, nlink: stat.nlink,
      atimeMs: stat.atimeMs, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, birthtimeMs: stat.birthtimeMs,
    };
  }

  async readdir(path: string): Promise<string[]> {
    const tenant = this.whose(path);
    if (!tenant) return fs.readdir(path);
    return await this.ask(tenant, 'readdir', [path]) as string[];
  }

  async readFile(path: string): Promise<Buffer> {
    const tenant = this.whose(path);
    if (!tenant) return fs.readFile(path);
    const parts: Buffer[] = [];
    const hands = this.handsOf(tenant);
    let { answer, out } = await this.work(tenant, () => hands.work<'read'>({ t: 'read', file: path }));
    parts.push(out);
    while (answer.file !== null) {
      const file = answer.file;
      ({ answer, out } = await this.work(tenant, () => hands.work<'read'>({ t: 'read', file, from: answer.to })));
      parts.push(out);
    }
    return Buffer.concat(parts);
  }

  async writeFile(path: string, data: string | Buffer, options: { mode?: number } = {}): Promise<void> {
    const tenant = this.whose(path);
    if (!tenant) return fs.writeFile(path, data, options);
    const bytes = typeof data === 'string' ? Buffer.from(data) : data, hands = this.handsOf(tenant);
    await this.work(tenant, () => hands.work<'wrote'>({ t: 'write', file: path, bytes: bytes.length, ...(options.mode === undefined ? {} : { mode: options.mode }) }, { input: bytes }));
  }

  async rm(path: string, options: { recursive?: boolean; force?: boolean } = {}): Promise<void> {
    const tenant = this.whose(path);
    if (!tenant) return fs.rm(path, options);
    await this.ask(tenant, 'rm', [path, options]);
  }

  /**
   * Runs a program to its end, without a shell, with the rights of whoever owns `cwd`. In a tenant's folder that is its
   * host. Elsewhere this door runs nothing: tm8's own callers have their own ways, and none of them is moved here yet.
   */
  async run(cwd: string, file: string, args: string[], env: Record<string, string> = {}, timeoutMs = RUN_MS): Promise<RunResult> {
    const tenant = this.whose(cwd);
    if (!tenant) throw new HostError('outside', `tm8 runs ${file} in ${cwd} itself, not through a door.`);
    const hands = this.handsOf(tenant);
    const { answer, out, err } = await this.work(tenant, () => hands.work<'ran'>({ t: 'run', file, args, cwd, env, timeoutMs, maxBytes: RUN_BYTES }));
    return { code: answer.code, signal: answer.signal, stdout: out.toString('utf8'), stderr: err.toString('utf8'), stopped: answer.stopped };
  }

  /** git in a tenant's folder, with no settings of the system, no hooks, and no monitor of files. */
  git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<RunResult> {
    return this.run(cwd, 'git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], { ...GIT_ENV, ...env });
  }

  private async ask(tenant: Tenant, name: (typeof FILE_CALLS)[number], args: unknown[]): Promise<unknown> {
    const hands = this.handsOf(tenant);
    const { answer } = await this.work(tenant, () => hands.work<'file'>({ t: 'file', name, args }));
    return answer.result;
  }

  private handsOf(tenant: Tenant): Hands {
    const hands = this.hands(tenant);
    if (!hands?.isHere) throw new HostError('away', `tm8 cannot reach the host of ${tenant.user}, which holds the files of this Space. It does not open them itself.`);
    return hands;
  }

  /** The host's own errors carry Node's codes, so a caller can tell ENOENT from EACCES as it would here. */
  private async work<T>(tenant: Tenant, does: () => Promise<T>): Promise<T> {
    try {
      return await does();
    } catch (error) {
      if (error instanceof HostError) throw Object.assign(new Error(`${tenant.user}: ${error.message}`), { code: error.code });
      throw error;
    }
  }
}
