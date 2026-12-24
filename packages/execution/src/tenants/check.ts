/**
 * Looks at the list of tenants the way tm8 will at its start, and at the machine besides, and changes nothing. A person
 * runs it before the restart, so that a wrong list shows while tm8 still runs, and not as a tm8 that does not start:
 *
 *     node /opt/tm8/prod/packages/execution/dist/tenants/check.js /etc/tm8/tenants.json
 *
 * One line for each thing it looked at. It ends with 0 when every line says `ok`, and with 1 otherwise.
 */
import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';

import { loadTenantUsers, TenantListError, type Tenant } from './index.js';

type Line = [ok: boolean, what: string];

/** The passwd line of a user, or null. */
function passwd(user: string): { uid: number; gid: number; home: string } | null {
  try {
    const [, , uid, gid, , home] = execFileSync('getent', ['passwd', user], { encoding: 'utf8' }).trim().split(':');
    return { uid: Number(uid), gid: Number(gid), home: home! };
  } catch {
    return null;
  }
}

/** The groups a user is in, by number. */
function groups(user: string): number[] {
  return execFileSync('id', ['-G', user], { encoding: 'utf8' }).trim().split(/\s+/).map(Number);
}

export function checkTenant(tenant: Tenant): Line[] {
  const lines: Line[] = [], { user, uid, root, socket } = tenant;
  const entry = passwd(user);
  if (!entry) return [[false, `${user}: there is no such user (useradd, step 2 of the rollout)`]];
  lines.push([entry.uid === uid, `${user}: uid ${String(entry.uid)}${entry.uid === uid ? '' : `, the list says ${String(uid)}`}`]);
  lines.push([entry.home === root, `${user}: home ${entry.home}${entry.home === root ? '' : `, the list says ${root}`}`]);
  const theirs = groups(user);
  lines.push([theirs.length === 1 && theirs[0] === entry.gid, `${user}: ${theirs.length === 1 ? 'in its own group only' : `in ${String(theirs.length)} groups (${theirs.join(' ')}): it may be in its own only`}`]);
  try {
    const stat = lstatSync(root);
    const right = stat.isDirectory() && stat.uid === uid && (stat.mode & 0o777) === 0o700;
    lines.push([right, `${root}: ${right ? 'its own, 0700' : `must be a folder of ${user} with mode 0700 (it is ${stat.isDirectory() ? `${String(stat.uid)}, ${(stat.mode & 0o777).toString(8)}` : 'no folder'})`}`]);
  } catch (error) {
    lines.push([false, `${root}: ${(error as NodeJS.ErrnoException).code ?? String(error)}`]);
  }
  let here = false;
  try { here = lstatSync(socket).isSocket(); } catch { /* not there */ }
  lines.push([here, `${socket}: ${here ? 'there' : 'not there (systemctl enable --now tm8-tenant@' + user + '.socket)'}`]);
  return lines;
}

export function checkTenants(path: string): Line[] {
  try {
    const tenants = loadTenantUsers(path);
    return [[true, `${path}: root's, ${String(tenants.all.length)} tenant${tenants.all.length === 1 ? '' : 's'}`], ...tenants.all.flatMap(checkTenant)];
  } catch (error) {
    if (error instanceof TenantListError) return [[false, error.message]];
    throw error;
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const path = process.argv[2] ?? '/etc/tm8/tenants.json';
  const lines = checkTenants(path);
  for (const [ok, what] of lines) console.log(`${ok ? 'ok  ' : 'BAD '} ${what}`);
  process.exit(lines.every(([ok]) => ok) ? 0 : 1);
}
