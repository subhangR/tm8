/**
 * Spaces that run as a system user of their own (TM8_TENANT_USERS): tm8 opens, lists, writes, clones into or records
 * none of their folders itself, and a folder among the customers' folders is never another Space's. Each refusal comes
 * before any file is touched: the paths here do not even exist.
 */
import { getOperation, type OperationName } from '@tm8/contract';
import { TenantUsers, useTenantUsers } from '@tm8/execution';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Db, DbClaims, Querier } from '../../src/db/types.js';
import type { FacadeDeps } from '../../src/facade/deps.js';
import { W2ProjectFilesService } from '../../src/facade/services/w2/project-files-service.js';
import { W2ProjectFolderUploadService } from '../../src/facade/services/w2/project-folder-uploads.js';
import { ProjectCloneService } from '../../src/facade/services/w2/project-clone.js';
import { W2ProjectsAssociationsService, registerSpaceFolderRow } from '../../src/facade/services/w2/projects-associations.js';
import type { RequestContext } from '../../src/http/types.js';

const ACME = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222';
const PROJECT = '00000000-0000-7000-8000-000000000903';
const ROOTS = '/nowhere/tm8-tenants', ROOT = `${ROOTS}/tm8-t-a1b2c3`;
const OWNER = { identityId: 'owner', accountId: '00000000-0000-7000-8000-000000000999', username: 'owner', isNodeAdmin: true, isOwner: true };

/** Answers what the services ask before they would touch a file, and counts every write. */
class FakeDb implements Db {
  readonly rpcs: string[] = [];
  constructor(private readonly project: { working_dir: string; space_id: string }) {}
  tx<T>(claims: DbClaims, fn: (q: Querier) => Promise<T>): Promise<T> {
    return fn({ query: (sql, params) => this.query(claims, sql, params), rpc: (name, args) => this.rpc(claims, name, args) });
  }
  async query<R>(_claims: DbClaims, sql: string, _params?: readonly unknown[]): Promise<R[]> {
    if (sql.includes('resolve_project_ref')) return [this.project] as R[];
    if (sql.includes('internal.is_space_admin')) return [{ admin: true }] as R[];
    return [];
  }
  async rpc<T>(_claims: DbClaims, fn: string): Promise<T> {
    this.rpcs.push(fn);
    throw new Error(`nothing may be written here: ${fn}`);
  }
  async end(): Promise<void> {}
}

function request(opName: OperationName, options: { params?: Record<string, string>; query?: Record<string, string>; body?: unknown }): RequestContext {
  const op = getOperation(opName);
  return {
    op, opName, params: options.params ?? {}, query: new URLSearchParams(options.query ?? {}), body: options.body,
    requestId: `req-${opName}`, identity: { kind: 'auto-owner', identityId: OWNER.identityId }, headers: {}, method: op.method, path: op.path,
  };
}

const deps = (db: FakeDb): FacadeDeps => ({ db, config: {} as FacadeDeps['config'], owner: async () => OWNER });
const blobStore = { maxSizeBytes: 1024 ** 3 } as never;
const refused = { details: { reason: 'tenant_not_ready' } };

beforeEach(() => {
  useTenantUsers(new TenantUsers([{ user: 'tm8-t-a1b2c3', uid: 41001, root: ROOT, home: `${ROOT}/home`, spaces: [ACME], socket: '/nowhere/a.sock' }], ROOTS));
});
afterEach(() => { useTenantUsers(null); });

describe('the project files of a Space that runs as its own user', () => {
  for (const [opName, method, extra] of [
    ['projects.files.list', 'listFiles', {}],
    ['projects.files.read', 'readFile', { query: { path: 'notes.txt' } }],
    ['projects.files.archive', 'archiveFiles', {}],
    ['projects.files.attach', 'attachFile', { body: { path: 'notes.txt', spaceId: ACME } }],
  ] as const) {
    it(`${opName} is refused in that Space, before any file is opened`, async () => {
      const db = new FakeDb({ working_dir: `${ROOT}/home/projects/app`, space_id: ACME });
      const files = new W2ProjectFilesService(deps(db), { blobStore, audit: () => undefined });
      await expect(files[method](request(opName, { params: { projectId: PROJECT }, ...extra }))).rejects.toMatchObject(refused);
      expect(db.rpcs).toEqual([]);
    });
  }

  it('a folder among the customers\' folders is refused for another Space too, and an ordinary one is not refused for being so', async () => {
    const intoTenant = new FakeDb({ working_dir: `${ROOT}/home/projects/app`, space_id: OTHER });
    await expect(new W2ProjectFilesService(deps(intoTenant), { blobStore, audit: () => undefined })
      .listFiles(request('projects.files.list', { params: { projectId: PROJECT } }))).rejects.toMatchObject(refused);
    // Spelled another way, it is still among them.
    const sideways = new FakeDb({ working_dir: `/nowhere/x/../tm8-tenants/tm8-t-a1b2c3/home`, space_id: OTHER });
    await expect(new W2ProjectFilesService(deps(sideways), { blobStore, audit: () => undefined })
      .listFiles(request('projects.files.list', { params: { projectId: PROJECT } }))).rejects.toMatchObject(refused);
    const ordinary = new FakeDb({ working_dir: '/nowhere/else/app', space_id: OTHER });
    await expect(new W2ProjectFilesService(deps(ordinary), { blobStore, audit: () => undefined })
      .listFiles(request('projects.files.list', { params: { projectId: PROJECT } }))).rejects.not.toMatchObject(refused);
  });
});

describe('making or recording a folder for a Space that runs as its own user', () => {
  it('a folder upload is refused', async () => {
    const db = new FakeDb({ working_dir: '', space_id: ACME });
    const uploads = new W2ProjectFolderUploadService(deps(db), { blobStore, stateDir: '/nowhere/state' });
    await expect(uploads.init(request('projects.folderUploads.init', {
      params: { spaceId: ACME },
      body: { rootName: 'app', destinationParent: '/nowhere/else', entries: [{ kind: 'directory', relativePath: 'src' }] },
    }))).rejects.toMatchObject(refused);
    expect(db.rpcs).toEqual([]);
  });

  it('a clone is refused', async () => {
    const db = new FakeDb({ working_dir: '', space_id: ACME });
    const clones = new ProjectCloneService(deps(db), { stateDir: '/nowhere/state', git: async () => { throw new Error('git must not run'); }, resolveCredential: async () => ({ source: 'none' }) });
    await expect(clones.clone(request('spaces.projects.clone', { params: { spaceId: ACME }, body: { repo: 'https://github.com/octo/hello' } })))
      .rejects.toMatchObject(refused);
  });

  it('the folder picker is refused for that Space, and among the customers\' folders for everybody', async () => {
    const service = new W2ProjectsAssociationsService(deps(new FakeDb({ working_dir: '', space_id: ACME })));
    await expect(service.listProjectDirectories(request('projects.directories.list', { query: { spaceId: ACME } }))).rejects.toMatchObject(refused);
    await expect(service.listProjectDirectories(request('projects.directories.list', { query: { path: `${ROOT}/home` } }))).rejects.toMatchObject(refused);
  });

  it('a folder is not recorded as a project of that Space, nor one among the customers\' folders for another', async () => {
    for (const [space, dir] of [[ACME, `${ROOT}/home/projects/app`], [OTHER, `${ROOT}/home/projects/app`], [ACME, '/nowhere/else']] as const) {
      const db = new FakeDb({ working_dir: '', space_id: space });
      await expect(registerSpaceFolderRow(db, { identityId: OWNER.identityId } as DbClaims, space, { name: 'app', workingDir: dir, trust: 'untrusted', clientMutationId: null }))
        .rejects.toMatchObject(refused);
      expect(db.rpcs).toEqual([]);
    }
  });
});
