/**
 * Looks at the list of tenants the way tm8 will at its start, and at the machine besides, and changes nothing. A person
 * runs it before the restart, so that a wrong list shows while tm8 still runs, and not as a tm8 that does not start:
 *
 *     node /opt/tm8/prod/packages/execution/dist/tenants/check.js /etc/tm8/tenants.json [http://127.0.0.1:17777]
 *
 * One line for each thing it looked at. It ends with 0 when every line says `ok`, and with 1 otherwise.
 */
import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { dirname } from 'node:path';

import { loadTenantUsers, TENANT_ROOTS, TenantListError, type Tenant } from './index.js';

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
function groupsOf(user: string): number[] {
  try { return groups(user); } catch { return []; }
}

/** A group by its number: its name and its members. */
function groupEntry(gid: number): { name: string; members: string[] } | null {
  try {
    const [name, , , members = ''] = execFileSync('getent', ['group', String(gid)], { encoding: 'utf8' }).trim().split(':');
    return { name: name!, members: members.split(',').filter(Boolean) };
  } catch {
    return null;
  }
}

/** The other users whose own group has this number. */
function sharing(gid: number, user: string): string[] {
  return execFileSync('getent', ['passwd'], { encoding: 'utf8' }).trim().split('\n')
    .map((line) => line.split(':')).filter((fields) => Number(fields[3]) === gid && fields[0] !== user).map((fields) => fields[0]!);
}

/** The group that alone may reach the customers' hosts (tm8-tenant@.socket). Only tm8's own service gets it. */
export const CONTROL_GROUP = 'tm8-tenant-ctl';

const mode = (bits: number) => (bits & 0o7777).toString(8).padStart(4, '0');
function stat(path: string) {
  try { return lstatSync(path); } catch { return null; }
}

export function checkTenant(tenant: Tenant): Line[] {
  const lines: Line[] = [], { user, uid, root, home, socket } = tenant;
  const entry = passwd(user);
  if (!entry) return [[false, `${user}: there is no such user (useradd, step 2 of the rollout)`]];
  lines.push([entry.uid === uid, `${user}: uid ${String(entry.uid)}${entry.uid === uid ? '' : `, the list says ${String(uid)}`}`]);
  lines.push([entry.home === home, `${user}: home ${entry.home}${entry.home === home ? '' : `, it must be ${home}`}`]);
  const theirs = groups(user);
  lines.push([theirs.length === 1 && theirs[0] === entry.gid, `${user}: ${theirs.length === 1 ? 'in its own group only' : `in ${String(theirs.length)} groups (${theirs.join(' ')}): it may be in its own only`}`]);
  // Its group opens the outer folder. Nobody else may be in it, by name or by sharing its number.
  const group = groupEntry(entry.gid);
  const others = sharing(entry.gid, user), tm8In = groupsOf('tm8').includes(entry.gid);
  const groupRight = !!group && group.name === user && group.members.length === 0 && others.length === 0 && !tm8In;
  lines.push([groupRight, `${user}: ${groupRight ? 'its group is its own, with nobody else in it' : `its group must be named ${user}, have no members, and be the group of no other user (it is ${group ? `${group.name}, members [${group.members.join(',')}]` : 'missing'}${others.length > 0 ? `, also the group of ${others.join(',')}` : ''}${tm8In ? ', and tm8 is in it' : ''})`}`]);
  // The outer folder is root's: the customer cannot open it to tm8, whatever it does inside.
  const outer = stat(root);
  const outerRight = !!outer && outer.isDirectory() && outer.uid === 0 && outer.gid === entry.gid && (outer.mode & 0o7777) === 0o750;
  lines.push([outerRight, `${root}: ${outerRight ? `root's, of ${user}'s group, 0750` : `must be a folder of root, of the group ${user}, mode 0750 (it is ${outer ? `${String(outer.uid)}:${String(outer.gid)} ${mode(outer.mode)}` : 'not there'})`}`]);
  // Its home inside is its own (root sees it; tm8 cannot, which is the point).
  const inner = stat(home);
  const innerRight = !!inner && inner.isDirectory() && inner.uid === uid && (inner.mode & 0o7777) === 0o700;
  lines.push([innerRight, `${home}: ${innerRight ? 'its own, 0700' : `must be a folder of ${user} with mode 0700 (it is ${inner ? `${String(inner.uid)} ${mode(inner.mode)}` : 'not there, or this did not run as root'})`}`]);
  const sock = stat(socket);
  let control: number | null = null;
  try { control = Number(execFileSync('getent', ['group', CONTROL_GROUP], { encoding: 'utf8' }).split(':')[2]); } catch { /* no such group */ }
  const sockRight = !!sock && sock.isSocket() && sock.uid === 0 && control !== null && sock.gid === control && (sock.mode & 0o777) === 0o660;
  lines.push([sockRight, `${socket}: ${sockRight ? `root's, ${CONTROL_GROUP}, 0660` : sock ? `must be a socket of root, of the group ${CONTROL_GROUP}, mode 0660 (it is ${String(sock.uid)}:${String(sock.gid)} ${mode(sock.mode)})` : `not there (systemctl enable --now tm8-tenant@${user}.socket)`}`]);
  return lines;
}

/** What all customers share: where their folders lie, who may reach their hosts, and the firewall. */
export function checkMachine(): Line[] {
  const lines: Line[] = [];
  const base = stat(TENANT_ROOTS), parent = stat(dirname(TENANT_ROOTS));
  const baseRight = !!base && base.isDirectory() && base.uid === 0 && (base.mode & 0o022) === 0;
  lines.push([baseRight, `${TENANT_ROOTS}: ${baseRight ? "root's, written by root only" : 'must be a folder of root that nobody else may write'}`]);
  // Whoever may rename in the folder above could put another folder in its place, unless it is sticky.
  const parentRight = !!parent && parent.uid === 0 && ((parent.mode & 0o022) === 0 || (parent.mode & 0o1000) !== 0);
  lines.push([parentRight, `${dirname(TENANT_ROOTS)}: ${parentRight ? "root's, and nobody else may rename in it" : "must belong to root, and be written by root only or be sticky (chmod +t)"}`]);
  let members: string[] = [];
  try { members = execFileSync('getent', ['group', CONTROL_GROUP], { encoding: 'utf8' }).trim().split(':')[3]?.split(',').filter(Boolean) ?? []; } catch {
    lines.push([false, `the group ${CONTROL_GROUP} is missing (groupadd --system ${CONTROL_GROUP})`]);
  }
  let tm8Groups: string[] = [];
  try { tm8Groups = execFileSync('id', ['-Gn', 'tm8'], { encoding: 'utf8' }).trim().split(/\s+/); } catch { /* no user tm8 */ }
  const outside = !members.includes('tm8') && !tm8Groups.includes(CONTROL_GROUP);
  lines.push([outside, `the user tm8 ${outside ? `is not in ${CONTROL_GROUP}: its programs cannot reach a customer's host` : `is in ${CONTROL_GROUP}, so every program that runs as tm8 can command every customer's host: gpasswd -d tm8 ${CONTROL_GROUP}`}`]);
  const watcher = (() => { try { return execFileSync('systemctl', ['is-active', 'tm8-tenants-firewall.service'], { encoding: 'utf8' }).trim(); } catch (error) { return String((error as { stdout?: string }).stdout ?? '').trim() || 'unknown'; } })();
  lines.push([watcher === 'active', `tm8-tenants-firewall.service is ${watcher}${watcher === 'active' ? '' : ': no customer host runs without it (systemctl start tm8-tenants-firewall)'}`]);
  // tm8's own hosts run the agents of every other Space. They may never reach a customer's host.
  const hostUnits = (() => { try { return execFileSync('systemctl', ['list-units', '--all', '--plain', '--no-legend', 'tm8-host@*.service'], { encoding: 'utf8' }).trim().split('\n').map((line) => line.split(/\s+/)[0]!).filter(Boolean); } catch { return []; } })();
  for (const unit of hostUnits) {
    const extra = (() => { try { return execFileSync('systemctl', ['show', '-p', 'SupplementaryGroups', '--value', unit], { encoding: 'utf8' }).trim(); } catch { return '?'; } })();
    lines.push([extra === '', `${unit}: ${extra === '' ? 'no groups besides its own' : `has SupplementaryGroups=${extra}: it may have none`}`]);
  }
  let table = false;
  try { execFileSync('nft', ['list', 'table', 'inet', 'tm8_tenants'], { stdio: 'ignore' }); table = true; } catch { /* not loaded, or not root */ }
  lines.push([table, `the firewall table inet tm8_tenants ${table ? 'is loaded' : 'is not loaded (systemctl status tm8-tenants-firewall), or this did not run as root'}`]);
  return lines;
}

/** tm8's port is open to the customers: a call from this machine without a login must not be anybody. */
export async function checkNoOwnerWithoutLogin(url: string): Promise<Line> {
  try {
    const answer = await fetch(new URL('/v2/identity', url), { signal: AbortSignal.timeout(5_000) });
    return [answer.status === 401, `${url}/v2/identity without a login answers ${String(answer.status)}${answer.status === 401 ? '' : ': it must be 401 (TM8_NODE_MODE=multi or TM8_DISABLE_AUTO_OWNER=1)'}`];
  } catch (error) {
    return [false, `${url} does not answer (${(error as Error).message}): start tm8 and look again`];
  }
}

export async function checkTenants(path: string, url = 'http://127.0.0.1:17777'): Promise<Line[]> {
  try {
    const tenants = loadTenantUsers(path);
    return [[true, `${path}: root's, ${String(tenants.all.length)} tenant${tenants.all.length === 1 ? '' : 's'}`], ...checkMachine(), await checkNoOwnerWithoutLogin(url), ...tenants.all.flatMap(checkTenant)];
  } catch (error) {
    if (error instanceof TenantListError) return [[false, error.message]];
    throw error;
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const path = process.argv[2] ?? '/etc/tm8/tenants.json';
  const lines = await checkTenants(path, process.argv[3] ?? 'http://127.0.0.1:17777');
  for (const [ok, what] of lines) console.log(`${ok ? 'ok  ' : 'BAD '} ${what}`);
  process.exit(lines.every(([ok]) => ok) ? 0 : 1);
}
