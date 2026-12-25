/** The list of customers (TM8_TENANT_USERS): what tm8 accepts, and what makes it refuse to start. */
import type { Stats } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { loadTenantUsers, parseTenantUsers, refuseForTenant, tenantRefusal, TenantListError } from '../src/tenants/index.js';

const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222';
const one = (over: Record<string, unknown> = {}) => ({ user: 'tm8-t-a1b2c3', uid: 41001, root: '/data/tm8-tenants/tm8-t-a1b2c3', spaces: [S1], ...over });
const list = (...tenants: unknown[]) => JSON.stringify({ version: 1, tenants });
const wrong = (text: string, places = {}) => { try { parseTenantUsers(text, places); return null; } catch (error) { expect(error).toBeInstanceOf(TenantListError); return (error as Error).message; } };

describe('the list of tenants', () => {
  it('reads a right one, and says whose a Space and a path are', () => {
    const tenants = parseTenantUsers(list(one(), one({ user: 'tm8-t-d4e5f6', uid: 41002, root: '/data/tm8-tenants/tm8-t-d4e5f6', spaces: [S2] })));
    expect(tenants.all.map(({ user, socket }) => [user, socket])).toEqual([['tm8-t-a1b2c3', '/run/tm8-tenant/tm8-t-a1b2c3.sock'], ['tm8-t-d4e5f6', '/run/tm8-tenant/tm8-t-d4e5f6.sock']]);
    expect(tenants.forSpace(S2)?.user).toBe('tm8-t-d4e5f6');
    expect(tenants.forSpace('33333333-3333-4333-8333-333333333333')).toBeNull();
    expect(tenants.whose('/data/tm8-tenants/tm8-t-a1b2c3/scratch/x')?.user).toBe('tm8-t-a1b2c3');
    expect(tenants.whose('/data/tm8-tenants/tm8-t-a1b2c3')?.user).toBe('tm8-t-a1b2c3');
    // Not walked: a path is taken as written, and one that is not plain is nobody's.
    expect(tenants.whose('/data/tm8-tenants/tm8-t-a1b2c3/../tm8-t-d4e5f6/x')).toBeNull();
    expect(tenants.whose('/data/tm8-tenants/tm8-t-a1b2c3f/x')).toBeNull();
  });

  it.each([
    ['no JSON', '{', /no JSON/],
    ['another version', JSON.stringify({ version: 2, tenants: [] }), /version/],
    ['a user that is no tenant', list(one({ user: 'tm8' })), /user must be tm8-t- and 6 hex digits/],
    ['a name that says whose it is', list(one({ user: 'tm8-t-acme' })), /says nothing of the customer/],
    ['a uid of a person', list(one({ uid: 1000 })), /uid must lie/],
    ['a root elsewhere', list(one({ root: '/home/tm8/acme' })), /root must be a folder right in/],
    ['a root with ..', list(one({ root: '/data/tm8-tenants/../etc' })), /root must be/],
    ['no Space', list(one({ spaces: [] })), /at least one Space/],
    ['a Space that is no id', list(one({ spaces: ['x'] })), /no Space id/],
    ['one Space for two tenants', list(one(), one({ user: 'tm8-t-d4e5f6', uid: 41002, root: '/data/tm8-tenants/tm8-t-d4e5f6' })), /belongs to tm8-t-a1b2c3 and to tm8-t-d4e5f6/],
    ['one uid for two tenants', list(one(), one({ user: 'tm8-t-d4e5f6', root: '/data/tm8-tenants/tm8-t-d4e5f6', spaces: [S2] })), /user or uid that another/],
  ])('refuses %s', (_name, text, why) => {
    expect(wrong(text)).toMatch(why);
  });

  it('refuses a root inside tm8\'s own folder', () => {
    expect(wrong(list(one()), { dataDir: '/data' })).toMatch(/tm8's own folder/);
  });

  it('reads only a file that root alone may have written', () => {
    const stat = (uid: number, mode: number, file = true) => ({ uid, mode, isFile: () => file }) as unknown as Stats;
    const at = (files: Record<string, Stats>) => ({ lstat: ((path: string) => files[path]!) as never, readFile: () => list(one()) });
    const right = { '/etc/tm8/tenants.json': stat(0, 0o100644), '/etc/tm8': stat(0, 0o40755, false) };
    expect(loadTenantUsers('/etc/tm8/tenants.json', {}, at(right)).all).toHaveLength(1);
    expect(() => loadTenantUsers('/etc/tm8/tenants.json', {}, at({ ...right, '/etc/tm8/tenants.json': stat(110, 0o100644) }))).toThrow(/must belong to root/);
    expect(() => loadTenantUsers('/etc/tm8/tenants.json', {}, at({ ...right, '/etc/tm8/tenants.json': stat(0, 0o100666) }))).toThrow(/Nobody but root may write/);
    expect(() => loadTenantUsers('/etc/tm8/tenants.json', {}, at({ ...right, '/etc/tm8': stat(110, 0o40755, false) }))).toThrow(/folder \/etc\/tm8 must belong to root/);
    expect(() => loadTenantUsers('/etc/tm8/tenants.json', {}, at({ ...right, '/etc/tm8/tenants.json': stat(0, 0o120777, false) }))).toThrow(/plain file/);
    expect(() => loadTenantUsers('tenants.json')).toThrow(/absolute path/);
  });

  it('the door refuses a path among the tenants\' folders that is not written plainly or is nobody\'s, and lets others pass', () => {
    const tenants = parseTenantUsers(list(one()));
    expect(tenants.all[0]!.home).toBe('/data/tm8-tenants/tm8-t-a1b2c3/home');
    expect(tenants.claim('/data/tm8-tenants/tm8-t-a1b2c3/home/x')?.user).toBe('tm8-t-a1b2c3');
    expect(tenants.claim('/home/tm8/prod-data/x')).toBeNull();
    expect(() => tenants.claim('data/tm8-tenants/tm8-t-a1b2c3/home/x')).toThrow(/no absolute path/);
    for (const odd of ['/data/tm8-tenants/tm8-t-a1b2c3//x', '/data/tm8-tenants/x/../tm8-t-a1b2c3/x', '/data/tm8-tenants/tm8-t-ffffff/x', '/data/tm8-tenants', '/tmp/../data/tm8-tenants/tm8-t-a1b2c3/x']) {
      expect(() => tenants.claim(odd), odd).toThrow(/does not open it/);
    }
  });

  it('refuses the folders of a tenant Space, and the tenants\' folders for any other Space', () => {
    const tenants = parseTenantUsers(list(one()));
    expect(tenants.folderRefusal([S1], '/srv/projects/app', 'Project files')).toMatch(/runs as its own system user \(tm8-t-a1b2c3\)/);
    expect(tenants.folderRefusal([S2, S1], '/srv/projects/app', 'Project files')).not.toBeNull();
    expect(tenants.folderRefusal([S2], '/data/tm8-tenants/tm8-t-a1b2c3/home/app', 'Project files')).toMatch(/among the folders of tm8's customers/);
    expect(tenants.folderRefusal([S2], '/srv/projects/app', 'Project files')).toBeNull();
  });

  it('refuses by name what does not run in a tenant Space yet, and nothing elsewhere', () => {
    const tenants = parseTenantUsers(list(one()));
    expect(() => { refuseForTenant(tenants, S1, 'Agents'); }).toThrow(expect.objectContaining({ code: 'not_implemented', detail: expect.objectContaining({ reason: 'tenant_not_ready' }) }));
    expect(() => { refuseForTenant(tenants, S2, 'Agents'); }).not.toThrow();
    expect(() => { refuseForTenant(null, S1, 'Agents'); }).not.toThrow();
    expect(tenantRefusal(tenants, S1, 'Chats')).toMatch(/Chats cannot run in this Space yet: it runs as its own system user \(tm8-t-a1b2c3\)/);
  });
});
