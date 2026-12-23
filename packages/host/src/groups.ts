/**
 * A group of the kernel (cgroup v2) for each program, so that one that runs out of memory ends alone.
 *
 * The service of the host gives it a part of the tree (`Delegate=yes`) and puts it into a group of its
 * own there (`DelegateSubgroup=host`), because the kernel sets limits only below a group that holds no
 * process itself. The groups of the programs stand beside that one.
 */
import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const TREE = '/sys/fs/cgroup';
const OWN = 'host';

export class Group {
  constructor(readonly folder: string) {}

  /** How often the kernel has ended a process in it for memory, whoever set the limit. */
  memoryKills(): number {
    return Number(/^oom_kill (\d+)$/m.exec(readFileSync(join(this.folder, 'memory.events'), 'utf8'))?.[1] ?? 0);
  }

  /** Who is in it and how much memory they hold, for the log. */
  inside(): string {
    const read = (file: string) => readFileSync(file, 'utf8').trim();
    const names = read(join(this.folder, 'cgroup.procs')).split('\n').map((pid) => {
      try { return read(`/proc/${pid}/comm`); } catch { return '?'; }
    });
    return `${names.join(', ')} (${String(Math.round(Number(read(join(this.folder, 'memory.current'))) / 1024 / 1024))} MB)`;
  }

  /** Ends every process in it. */
  kill(): void {
    writeFileSync(join(this.folder, 'cgroup.kill'), '1');
  }

  /** Takes the group away. False while somebody is left in it: the kernel does not take such a group. */
  remove(): boolean {
    try {
      rmdirSync(this.folder);
      return true;
    } catch {
      return false;
    }
  }
}

export class Groups {
  private made = 0;
  private constructor(private readonly folder: string) {}

  /** The groups this process may make. Null where nobody has given it a part of the tree. */
  static open(): Groups | null {
    try {
      const own = /^0::(\/.+)$/m.exec(readFileSync('/proc/self/cgroup', 'utf8'))?.[1];
      if (own === undefined || basename(own) !== OWN) return null;
      const folder = join(TREE, dirname(own));
      writeFileSync(join(folder, 'cgroup.subtree_control'), '+memory');
      return new Groups(folder);
    } catch {
      return null;
    }
  }

  /** A new group. Its name says whose it is, for whoever looks with `systemd-cgls`. */
  make(id: string, memory: number | undefined): Group {
    const group = new Group(join(this.folder, `${id.replace(/[^\w-]/g, '_').slice(0, 100)}.${String(this.made += 1)}`));
    mkdirSync(group.folder, { recursive: true });
    if (memory !== undefined) writeFileSync(join(group.folder, 'memory.max'), String(memory));
    return group;
  }
}
