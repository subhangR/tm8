/**
 * A group of the kernel (cgroup v2) for each program, so that one that takes too much memory, or starts processes without
 * end, meets its own limit and nobody else notices.
 *
 * The service of the host gives it a part of the tree (`Delegate=yes`) and puts it into a group of its own there
 * (`DelegateSubgroup=host`), because the kernel sets limits only below a group that holds no process itself:
 *
 *   tm8-host@prod-1.service    the limits for everybody
 *     host                     this process
 *     agents                   all the others, with a little less than everybody may have
 *       <id>.1                 one program and what it starts, with its own limits
 */
import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const TREE = '/sys/fs/cgroup';
const OWN = 'host', OTHERS = 'agents', LIMITS = '+memory +pids';
/**
 * So many processes and threads are left to the host, whatever all the others do. node-pty needs a thread for each
 * terminal, and ends the whole process when it gets none.
 */
const LEFT_TO_US = 500;
/** Whoever starts finds room for this many. */
const ROOM = 50;

const read = (...file: string[]) => readFileSync(join(...file), 'utf8').trim();

export class Group {
  constructor(readonly folder: string) {}

  /** How often the kernel has ended a process in it for memory, whoever set the limit. Null: the group cannot be read, its program may have taken it away. */
  memoryKills(): number | null {
    try { return Number(/^oom_kill (\d+)$/m.exec(read(this.folder, 'memory.events'))?.[1] ?? 0); } catch { return null; }
  }

  /** Who is in it and how much memory they hold, for the log. */
  inside(): string {
    try {
      const names = read(this.folder, 'cgroup.procs').split('\n').map((pid) => { try { return read('/proc', pid, 'comm'); } catch { return '?'; } });
      return `${names.join(', ')} (${String(Math.round(Number(read(this.folder, 'memory.current')) / 1024 / 1024))} MB)`;
    } catch {
      return 'nobody knows what';
    }
  }

  /** Ends every process in it. */
  kill(): void {
    try { writeFileSync(join(this.folder, 'cgroup.kill'), '1'); } catch { /* It is gone. */ }
  }

  /** Takes the group away. False while somebody is left in it: the kernel does not take such a group. */
  remove(): boolean {
    try {
      rmdirSync(this.folder);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT';
    }
  }
}

export class Groups {
  private made = 0;
  private constructor(private readonly folder: string) {}

  /** The groups this process may make. Null where nobody has given it a part of the tree. */
  static open(): Groups | null {
    try {
      const own = /^0::(\/.+)$/m.exec(read('/proc/self/cgroup'))?.[1];
      if (own === undefined || basename(own) !== OWN) return null;
      const all = join(TREE, dirname(own)), folder = join(all, OTHERS);
      writeFileSync(join(all, 'cgroup.subtree_control'), LIMITS);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'cgroup.subtree_control'), LIMITS);
      const most = Number(read(all, 'pids.max')); // Not a number: there is no limit.
      if (most > 2 * LEFT_TO_US) writeFileSync(join(folder, 'pids.max'), String(most - LEFT_TO_US));
      return new Groups(folder);
    } catch {
      return null;
    }
  }

  /** Whether all programs together have as many processes as they may. */
  isFull(): boolean {
    try { return Number(read(this.folder, 'pids.current')) + ROOM > Number(read(this.folder, 'pids.max')); } catch { return false; }
  }

  /** A new group. Its name says whose it is, for whoever looks with `systemd-cgls`. */
  make(id: string, { memory, processes }: { memory?: number; processes?: number }): Group {
    const group = new Group(join(this.folder, `${id.replace(/[^\w-]/g, '_').slice(0, 100)}.${String(this.made += 1)}`));
    mkdirSync(group.folder, { recursive: true });
    try {
      if (memory !== undefined) writeFileSync(join(group.folder, 'memory.max'), String(memory));
      if (processes !== undefined) writeFileSync(join(group.folder, 'pids.max'), String(processes));
    } catch (error) {
      group.remove();
      throw error;
    }
    return group;
  }
}
