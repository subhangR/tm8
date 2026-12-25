/**
 * CUSTOMERS WITH A SYSTEM USER OF THEIR OWN. A root-owned list (`TM8_TENANT_USERS`) names tenants: one system user
 * each, a folder only that user can open, and the Spaces whose terminals run there. Each tenant has a session host of
 * its own that systemd runs as that user (`deploy/host/tm8-tenant@.service`). tm8 never becomes that user: it asks the
 * host, and the kernel decides.
 *
 * A Space that is not on the list runs as it always has. Without the setting nothing here is read at all.
 *
 * The list is read once, when tm8 starts, and tm8 does not start when it is not right: a list that the server could
 * write itself would let an agent of the server move a customer's Space into a folder of its choosing.
 */
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, sep } from 'node:path';

import { SpawnError } from '../spawn/types.js';

export const TENANT_USERS_KNOB = 'TM8_TENANT_USERS';
/** Where every tenant's folder lies. */
export const TENANT_ROOTS = '/data/tm8-tenants';
/** Where systemd puts the socket of each tenant's host: `<user>.sock`. Not `/run/tm8-host`, whose names are numbers. */
export const TENANT_SOCKETS = '/run/tm8-tenant';
/** The uids a tenant may have. None of them is a person, a service of the machine, or tm8. */
export const TENANT_UIDS = { first: 41_000, last: 41_999 } as const;
/** A code, made when a customer is let in, that says nothing of whose it is: names are seen by every user of the machine. */
const USER = /^tm8-t-[0-9a-f]{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface Tenant {
  /** The system user, `tm8-t-<6 hex digits>`. Which customer that is, only this list and tm8 know. */
  readonly user: string;
  readonly uid: number;
  /**
   * Its folder: root's, of its group, 0750. The customer cannot change who may enter it, and tm8 is not in its group,
   * so tm8 never enters it, whatever the customer does inside.
   */
  readonly root: string;
  /** `<root>/home`: the customer's own, 0700, its HOME. Its scratch folders and projects lie in here. */
  readonly home: string;
  readonly spaces: readonly string[];
  /** Where its host listens. */
  readonly socket: string;
}

export class TenantListError extends Error {}

export interface TenantListPlaces {
  /** Where every root must lie. */
  readonly roots?: string;
  readonly sockets?: string;
  /** tm8's own folder: no root may lie in it, nor it in a root. */
  readonly dataDir?: string | null;
}

/** The list, from its text. Every mistake is a sentence that names the field. */
export function parseTenantUsers(text: string, places: TenantListPlaces = {}): TenantUsers {
  const roots = places.roots ?? TENANT_ROOTS, sockets = places.sockets ?? TENANT_SOCKETS;
  const wrong = (why: string): never => { throw new TenantListError(`The list of tenants is wrong: ${why}.`); };
  let data: unknown;
  try { data = JSON.parse(text); } catch { wrong('it is no JSON'); }
  const top = data as { version?: unknown; tenants?: unknown };
  if (typeof top !== 'object' || top === null || top.version !== 1) wrong('"version" must be 1');
  if (!Array.isArray(top.tenants)) wrong('"tenants" must be a list');
  const users = new Set<string>(), uids = new Set<number>(), spaces = new Map<string, string>(), all: Tenant[] = [];
  for (const [i, one] of (top.tenants as unknown[]).entries()) {
    const at = `tenants[${String(i)}]`;
    const { user, uid, root, spaces: theirs } = (one ?? {}) as Record<string, unknown>;
    if (typeof user !== 'string' || !USER.test(user)) wrong(`${at}.user must be tm8-t- and 6 hex digits, a code that says nothing of the customer (openssl rand -hex 3)`);
    if (!Number.isSafeInteger(uid) || (uid as number) < TENANT_UIDS.first || (uid as number) > TENANT_UIDS.last) {
      wrong(`${at}.uid must lie from ${String(TENANT_UIDS.first)} to ${String(TENANT_UIDS.last)}`);
    }
    if (typeof root !== 'string' || !isAbsolute(root) || normalize(root) !== root || root.endsWith(sep) || dirname(root) !== roots) {
      wrong(`${at}.root must be a folder right in ${roots}`);
    }
    const dataDir = places.dataDir ? normalize(places.dataDir) : null;
    if (dataDir && (within(dataDir, root as string) || within(root as string, dataDir))) wrong(`${at}.root may not lie in tm8's own folder, nor that in it`);
    if (!Array.isArray(theirs) || theirs.length === 0) wrong(`${at}.spaces must name at least one Space`);
    for (const space of theirs as unknown[]) {
      if (typeof space !== 'string' || !UUID.test(space)) wrong(`${at}.spaces holds something that is no Space id`);
      const other = spaces.get(space as string);
      if (other !== undefined) wrong(`the Space ${space as string} belongs to ${other} and to ${user as string}`);
      spaces.set(space as string, user as string);
    }
    if (users.has(user as string) || uids.has(uid as number)) wrong(`${at} has a user or uid that another tenant has`);
    users.add(user as string);
    uids.add(uid as number);
    all.push(Object.freeze({
      user: user as string, uid: uid as number, root: root as string, home: join(root as string, 'home'),
      spaces: Object.freeze([...theirs as string[]]), socket: join(sockets, `${user as string}.sock`),
    }));
  }
  return new TenantUsers(all, roots);
}

/**
 * The list, from its file. Only root may have written it: the file and its folder belong to root, and nobody else may
 * write either. A link is refused, because whoever may change the link may change the list.
 */
export function loadTenantUsers(path: string, places: TenantListPlaces = {}, read: { lstat: typeof lstatSync; readFile: (path: string) => string } = {
  lstat: lstatSync, readFile: (file) => readFileSync(file, 'utf8'),
}): TenantUsers {
  if (!isAbsolute(path)) throw new TenantListError(`${TENANT_USERS_KNOB} must be an absolute path, not "${path}".`);
  for (const [what, file] of [['file', path], ['folder', dirname(path)]] as const) {
    let stat;
    try { stat = read.lstat(file); } catch (error) {
      throw new TenantListError(`The list of tenants cannot be read (${TENANT_USERS_KNOB}=${path}): ${(error as NodeJS.ErrnoException).code ?? String(error)}.`);
    }
    if (what === 'file' && !stat.isFile()) throw new TenantListError(`The list of tenants (${path}) must be a plain file, not a link or a folder.`);
    if (stat.uid !== 0) throw new TenantListError(`The ${what} ${file} must belong to root: only root may say which user a Space runs as.`);
    if ((stat.mode & 0o022) !== 0) throw new TenantListError(`Nobody but root may write the ${what} ${file} (chmod go-w ${file}).`);
  }
  return parseTenantUsers(read.readFile(path), places);
}

/** Whether `inner` is `outer` or lies in it. */
function within(outer: string, inner: string): boolean {
  return inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);
}

export class TenantUsers {
  private readonly bySpace = new Map<string, Tenant>();
  /** `roots`: where every tenant's folder lies (`TENANT_ROOTS`). */
  constructor(readonly all: readonly Tenant[], readonly roots: string = TENANT_ROOTS) {
    for (const tenant of all) for (const space of tenant.spaces) this.bySpace.set(space, tenant);
  }

  /** The tenant whose Space this is, or null: then it runs as it always has. */
  forSpace(spaceId: string): Tenant | null {
    return this.bySpace.get(spaceId) ?? null;
  }

  byUser(user: string): Tenant | null {
    return this.all.find((tenant) => tenant.user === user) ?? null;
  }

  /** The tenant whose folder this path lies in, or null. The path is taken as written: `..` is not walked. */
  whose(path: string): Tenant | null {
    if (!isAbsolute(path) || normalize(path) !== path) return null;
    return this.all.find((tenant) => within(tenant.root, path)) ?? null;
  }

  /** Whether a path is, or may be meant as, a place among the tenants' folders, however it is written. */
  touches(path: string): boolean {
    if (!isAbsolute(path)) return false;
    const plain = normalize(path);
    return [this.roots, ...this.all.map(({ root }) => root)].some((outer) => within(outer, plain) || within(outer, path));
  }

  /**
   * For the door: the tenant whose folder this is, null for a path that is no tenant's at all, and a refusal for a path
   * among the tenants' folders that is not written plainly or that no tenant holds. Such a path is never opened as tm8.
   */
  claim(path: string): Tenant | null {
    if (!isAbsolute(path)) throw Object.assign(new Error(`${path} is no absolute path. tm8 does not open it.`), { code: 'EACCES' });
    if (!this.touches(path)) return null;
    const tenant = this.whose(path);
    if (!tenant) throw Object.assign(new Error(`${path} lies among the folders of tm8's customers, but in none of theirs as it is written. tm8 does not open it.`), { code: 'EACCES' });
    return tenant;
  }

  /**
   * Why tm8 may not open or record this folder for these Spaces itself, or null. A tenant's Space: tm8 opens nothing of
   * it itself yet. A folder among the tenants' folders: never for a Space that is not that tenant's.
   */
  folderRefusal(spaceIds: readonly string[], path: string, what: string): string | null {
    const tenant = spaceIds.map((space) => this.forSpace(space)).find((one) => one !== null);
    if (tenant) return `${what} cannot run in this Space yet: it runs as its own system user (${tenant.user}), and tm8 does not open its folders itself.`;
    if (this.touches(path)) return `${path} lies among the folders of tm8's customers. ${what} cannot use it for this Space.`;
    return null;
  }

  /** Whether this path lies in the folder of this tenant. */
  holds(tenant: Tenant, path: string): boolean {
    return isAbsolute(path) && normalize(path) === path && within(tenant.root, path);
  }
}

/**
 * What tm8 does not do yet for a tenant's Space, refused before any file is touched or any program starts. It never
 * falls back to doing it as tm8's own user: that would give the customer's work the rights of every other Space.
 */
export function refuseForTenant(tenants: TenantUsers | null | undefined, spaceId: string, what: string): void {
  const why = tenantRefusal(tenants, spaceId, what);
  if (why !== null) throw new SpawnError(why, 'not_implemented', { spaceId, reason: 'tenant_not_ready', tenant: tenants!.forSpace(spaceId)!.user });
}

/** For callers with errors of their own: why tm8 may not open this folder for these Spaces itself, or null. */
export function tenantFolderRefusal(tenants: TenantUsers | null | undefined, spaceIds: readonly string[], path: string, what: string): string | null {
  return tenants ? tenants.folderRefusal(spaceIds, path, what) : null;
}

/** The same, as a sentence, for callers with errors of their own. Null: this Space is no tenant's. */
export function tenantRefusal(tenants: TenantUsers | null | undefined, spaceId: string, what: string): string | null {
  const tenant = tenants?.forSpace(spaceId);
  if (!tenant) return null;
  return `${what} cannot run in this Space yet: it runs as its own system user (${tenant.user}), and tm8 does not start ${what.toLowerCase()} there yet. It never starts them as itself. A terminal works.`;
}

/**
 * The list this process runs with, set once when tm8 starts, for the few places that start a program and are built far
 * from where the list is read (logins, connectors, chats). Null: there are no tenants, and nothing changes.
 */
let inUse: TenantUsers | null = null;
export function useTenantUsers(tenants: TenantUsers | null): void {
  inUse = tenants;
}
export function tenantUsersInUse(): TenantUsers | null {
  return inUse;
}

/**
 * While any Space runs as a system user of its own, what tm8 would run itself, with its own rights, for ANY Space is
 * refused: chats, connectors, bridge workers, the transcriber. tm8's service holds the group that reaches the
 * customers' hosts, and a program it starts inherits it. Until these run in a host (F4, F5), they do not run at all.
 * Null: there are no tenants, and nothing changes.
 */
export function tenantModeRefusal(tenants: TenantUsers | null | undefined, what: string): string | null {
  if (!tenants) return null;
  return `${what} do not run on this server while some Spaces run as a system user of their own (TM8_TENANT_USERS): tm8 would run them itself, and it does not until they run in a session host.`;
}
