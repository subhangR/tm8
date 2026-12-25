import {
  ActionDiscoveryPageSchema,
  EntityContextViewSchema,
  expandActionRows,
  type ActionDiscoveryPage,
  type ActionDiscoveryResult,
  type ActionRows,
} from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  errorCode,
  startW3PublicServer,
  successData,
  type W3PublicServer,
} from './public-harness.js';

describe.sequential('W3.G09 saved views and actions through the production Server', () => {
  let harness: W3PublicServer;
  let spaceId = '';
  let taskId = '';
  let taskVersion = 0;
  let privateViewId = '';
  let sharedViewId = '';

  beforeAll(async () => {
    harness = await startW3PublicServer('g09');
    const space = successData<{ space: { id: string } }>(
      await harness.request('POST', '/v2/spaces', {
        clientMutationId: 'w3-g09-space',
        name: 'W3 G09 public gate',
      }),
    );
    spaceId = space.space.id;
    const task = successData<{ entity: { id: string; version: number } }>(
      await harness.request('POST', '/v2/entities', {
        clientMutationId: 'w3-g09-task',
        spaceId,
        kind: 'task',
        title: 'Saved view target',
        content: { priority: 'high' },
      }),
    );
    taskId = task.entity.id;
    taskVersion = task.entity.version;
  }, 120_000);

  // 30s -> 120s. `harness.close()` ends with `database.destroy()`, which DROPS a
  // scratch database, and a drop is exactly the operation that slows down under
  // the parallel load this suite runs in — w2-execution.pg.test.ts measured the
  // same thing and raised its own teardown budget for it. All twenty w3 suites
  // shared this 30s, so whichever one lost the race reported `Hook timed out in
  // 30000ms` and the identity of the loser rotated between runs. A larger budget
  // costs nothing when teardown is fast.
  afterAll(async () => {
    await harness?.close();
  }, 120_000);

  it('creates private and Space-shared views and replays one mutation without duplication', async () => {
    const query = { spaceId, kinds: ['task'], sort: 'activityAt_desc', limit: 20 };
    const created = successData<{
      id: string;
      spaceId: string;
      name: string;
      shareMode: string;
      query: Record<string, unknown>;
    }>(await harness.request('POST', '/v2/saved-views', {
      clientMutationId: 'w3-g09-private-create',
      name: 'My active tasks',
      shareMode: 'private',
      query,
    }));
    privateViewId = created.id;
    expect(created).toMatchObject({ spaceId, name: 'My active tasks', shareMode: 'private', query });

    const replay = successData<typeof created>(await harness.request('POST', '/v2/saved-views', {
      clientMutationId: 'w3-g09-private-create',
      name: 'ignored replay',
      shareMode: 'space',
      query,
    }));
    expect(replay).toEqual(created);

    const shared = successData<typeof created>(await harness.request('POST', '/v2/saved-views', {
      clientMutationId: 'w3-g09-shared-create',
      name: 'Team graph',
      shareMode: 'space',
      query: { spaceId, kinds: ['task'], layout: 'graph' },
      graphLayout: { [taskId]: { x: 12, y: 34 } },
    }));
    sharedViewId = shared.id;
    expect(shared).toMatchObject({ spaceId, name: 'Team graph', shareMode: 'space' });

    const rows = await harness.rows<{ views: number; ledger_rows: number }>(
      `select
         (select count(*)::integer from public.saved_views where space_id = $1) views,
         (select count(*)::integer from public.command_ledger
           where client_mutation_id in ('w3-g09-private-create', 'w3-g09-shared-create')) ledger_rows`,
      [spaceId],
    );
    expect(rows[0]).toEqual({ views: 2, ledger_rows: 2 });
  });

  it('lists, updates, and deletes authorized views without mutating selected entities', async () => {
    const listed = successData<Array<{ id: string; shareMode: string }>>(
      await harness.request('GET', `/v2/spaces/${spaceId}/saved-views`),
    );
    expect(listed.map((view) => view.id)).toEqual(expect.arrayContaining([privateViewId, sharedViewId]));

    const updated = successData<{ id: string; name: string; shareMode: string }>(
      await harness.request('PATCH', `/v2/saved-views/${privateViewId}`, {
        clientMutationId: 'w3-g09-private-update',
        name: 'My focused tasks',
        shareMode: 'private',
        query: { spaceId, kinds: ['task'], filters: { status: ['open'] } },
      }),
    );
    expect(updated).toMatchObject({ id: privateViewId, name: 'My focused tasks', shareMode: 'private' });

    const deleted = successData<{ viewId?: string; id?: string }>(
      await harness.request('DELETE', `/v2/saved-views/${sharedViewId}`, {
        clientMutationId: 'w3-g09-shared-delete',
      }),
    );
    expect(deleted.viewId ?? deleted.id).toBe(sharedViewId);

    const rows = await harness.rows<{
      private_name: string;
      shared_count: number;
      task_version: number;
      ledger_rows: number;
    }>(
      `select
         (select name from public.saved_views where id = $1) private_name,
         (select count(*)::integer from public.saved_views where id = $2) shared_count,
         (select version from public.entities where id = $3) task_version,
         (select count(*)::integer from public.command_ledger
           where client_mutation_id in ('w3-g09-private-update', 'w3-g09-shared-delete')) ledger_rows`,
      [privateViewId, sharedViewId, taskId],
    );
    expect(rows[0]).toEqual({
      private_name: 'My focused tasks',
      shared_count: 0,
      task_version: taskVersion,
      ledger_rows: 2,
    });
  });

  it('discovers only live registered and target-applicable actions', async () => {
    const global = successData<{
      actorId: string;
      capabilityEpoch: string;
      actions: Array<{ operation: string; helpRef: string; exposure: string }>;
    }>(await harness.request('GET', '/v2/actions'));
    expect(global.capabilityEpoch).toMatch(/^cap:/);
    expect(global.actions.length).toBeGreaterThan(0);
    // `search.query` left the reserved set and takes no path parameter, so the
    // global palette offers it like any other built operation.
    expect(global.actions).toEqual(expect.arrayContaining([
      expect.objectContaining({ operation: 'search.query', exposure: 'public' }),
    ]));
    expect(global.actions.map((action) => action.operation)).not.toContain('bridge.fetchBlob');

    const contextual = successData<{
      targetEntityId: string;
      targetVersion: number;
      capabilityEpoch: string;
      actions: Array<{
        operation: string;
        targetEntityId?: string;
        targetVersion?: number;
        helpRef: string;
        exposure: string;
      }>;
    }>(await harness.request('GET', `/v2/actions?contextEntityId=${taskId}`));
    expect(contextual).toMatchObject({ targetEntityId: taskId, targetVersion: taskVersion });
    expect(contextual.capabilityEpoch).toMatch(/^cap:/);

    const operations = contextual.actions.map((action) => action.operation);
    expect(operations).toContain('entities.get');
    for (const withheld of ['execution.prompt', 'events.subscribe', 'bridge.fetchBlob']) {
      expect(operations, withheld).not.toContain(withheld);
    }
    for (const action of contextual.actions) {
      expect(action.helpRef).toBe(`tm8://help/operation/${action.operation}`);
      expect(action.exposure).not.toBe('reserved');
      expect(action.targetEntityId).toBe(taskId);
      expect(action.targetVersion).toBe(taskVersion);
    }
  });

  it('leads a working task\'s palette with its own operations and keeps them under the context cap', async () => {
    const worked = await harness.request('POST', `/v2/entities/${taskId}/commands/work`, {
      clientMutationId: 'w3-g09-work',
      status: 'working',
    });
    expect(worked.status, JSON.stringify(worked.body)).toBe(200);

    type Discovery = { capabilityEpoch: string; actions: Array<{ operation: string }> };
    const contextual = successData<Discovery>(
      await harness.request('GET', `/v2/actions?contextEntityId=${taskId}`),
    );
    const operations = contextual.actions.map((action) => action.operation);
    expect(operations.slice(0, 2)).toEqual(['entities.commands.complete', 'messages.post']);
    expect(operations.filter((operation) => operation.startsWith('auth.'))).toEqual([]);
    expect(operations).not.toContain('spaces.create');

    // The complete authorized inventory is still one parameter away, with the
    // task's own operations ahead of every global one and the same epoch.
    const all = successData<Discovery>(
      await harness.request('GET', `/v2/actions?contextEntityId=${taskId}&scope=all`),
    );
    const allOps = all.actions.map((action) => action.operation);
    expect(allOps.slice(0, operations.length)).toEqual(operations);
    expect(allOps).toEqual(expect.arrayContaining(['auth.logout', 'spaces.create']));
    expect(all.capabilityEpoch).toBe(contextual.capabilityEpoch);

    // Global discovery is unchanged: parameter-free composers, no target.
    const global = successData<Discovery>(await harness.request('GET', '/v2/actions'));
    expect(global.actions.map((action) => action.operation)).toEqual(
      expect.arrayContaining(['auth.logout', 'spaces.create', 'messages.post']),
    );

    // `entities.context` trims its actions section from the END; ranking is
    // what keeps the operations that matter inside the default byte cap.
    const context = successData<{ actions: Array<{ operation: string }> }>(
      await harness.request('GET', `/v2/entities/${taskId}/context`),
    );
    const kept = context.actions.map((action) => action.operation);
    expect(kept).toEqual(expect.arrayContaining(['entities.commands.complete', 'messages.post']));
    expect(kept.filter((operation) => operation.startsWith('auth.'))).toEqual([]);
  });

  it('serves tm8.actions.v2: a bounded first page, lossless against v1, continued by the context cursor', async () => {
    type Page = ActionDiscoveryPage;
    const legacy = successData<ActionDiscoveryResult>(
      await harness.request('GET', `/v2/actions?contextEntityId=${taskId}`),
    );
    const first = ActionDiscoveryPageSchema.parse(successData<Page>(
      await harness.request('GET', `/v2/actions?contextEntityId=${taskId}&schema=v2`),
    ));
    expect(first.rows.length).toBe(Math.min(20, legacy.actions.length));
    expect(first.total).toBe(legacy.actions.length);
    expect(Buffer.byteLength(JSON.stringify(first), 'utf8')).toBeLessThanOrEqual(1500);

    const rows = [...first.rows];
    let cursor = first.nextCursor;
    while (cursor) {
      const next = successData<Page>(await harness.request(
        'GET', `/v2/actions?contextEntityId=${taskId}&schema=v2&cursor=${encodeURIComponent(cursor)}`,
      ));
      rows.push(...next.rows);
      cursor = next.nextCursor;
    }
    expect(JSON.stringify(expandActionRows({ ...first, rows }))).toBe(JSON.stringify(legacy));

    // The context's actions section is the same rows, and the cursor it emits
    // is one `actions.list` accepts (never a cursor its consumer rejects).
    const context = EntityContextViewSchema.parse(successData<unknown>(await harness.request(
      'GET', `/v2/entities/${taskId}/context?sections=summary,actions&sectionBytes=512&actionsSchema=v2`,
    )));
    const section = context.actions as ActionRows;
    expect(section.schema).toBe('tm8.actions.v2');
    expect(section.rows).toEqual(first.rows.slice(0, section.rows.length));
    expect(section.rows.length).toBeLessThan(section.total);
    const continued = successData<Page>(await harness.request(
      'GET',
      `/v2/actions?contextEntityId=${taskId}&schema=v2&cursor=${encodeURIComponent(context.cursors['actions']!)}`,
    ));
    expect(continued.rows[0]).toEqual(rows[section.rows.length]);
  });

  it('rejects strict unknown saved-view input without a row or ledger effect', async () => {
    const response = await harness.request('POST', '/v2/saved-views', {
      clientMutationId: 'w3-g09-invalid',
      name: 'Invalid',
      shareMode: 'private',
      query: { spaceId },
      unknownField: true,
    });
    expect(response.status).toBe(400);
    expect(errorCode(response)).toBe('invalid_input');

    const rows = await harness.rows<{ views: number; ledger_rows: number }>(
      `select
         (select count(*)::integer from public.saved_views where space_id = $1 and name = 'Invalid') views,
         (select count(*)::integer from public.command_ledger
           where client_mutation_id = 'w3-g09-invalid') ledger_rows`,
      [spaceId],
    );
    expect(rows[0]).toEqual({ views: 0, ledger_rows: 0 });
  });
});
