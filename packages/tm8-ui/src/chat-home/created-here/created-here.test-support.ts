import type { DurableWorkspaceEvent, EntityId, EntitySummary } from '@tm8/contract';
import type { ChatTag, CreatedHereReader } from './reader';

const SPACE = '019f0000-0000-7000-8000-000000000090';

/** A full-enough summary for the strip: kind, title, status and dates. */
export function madeSummary(partial: Partial<EntitySummary> & { id: string; kind: string }): EntitySummary {
  const { id, kind } = partial;
  const state = partial.state ?? (kind === 'task'
    ? { kind: 'task', status: 'open', priority: 'medium', axes: {}, assignees: [], acceptance: { total: 0, completed: 0 } }
    : kind === 'work_session'
      ? { kind: 'work_session', status: 'running', agentTool: 'claude-code', model: 'claude-opus-5', shareMode: 'space', startedAt: null, exitedAt: null }
      : { kind });
  return {
    spaceId: SPACE,
    title: `${kind} ${id.slice(-4)}`,
    parentId: null,
    position: 0,
    visibility: 'space',
    version: 1,
    activityAt: '2026-10-17T10:00:00.000Z',
    createdAt: '2026-10-17T10:00:00.000Z',
    updatedAt: '2026-10-17T10:00:00.000Z',
    deletedAt: null,
    createdBy: { id: '019f0000-0000-7000-8000-0000000000aa', kind: 'team_member', displayName: 'Dreamer', isAgent: true },
    counters: { likes: 0, dislikes: 0, stars: 0, points: 0, messages: 0, viewerReaction: null },
    badges: {},
    ...partial,
    state,
  } as unknown as EntitySummary;
}

export interface FakeReader extends CreatedHereReader {
  emit(event: DurableWorkspaceEvent): void;
  calls: { roots: number; children: string[]; stop: string[]; message: [string, string][]; tag: string[]; untag: string[]; search: string[] };
}

/** An in-memory reader: `roots` and `children` answer from the given maps. */
export function fakeCreatedHereReader(input: {
  roots?: readonly EntitySummary[];
  children?: Record<string, readonly EntitySummary[]>;
  reads?: readonly EntitySummary[];
  /** What each session made (`outputs`). */
  outputs?: Record<string, readonly EntitySummary[]>;
  /** Tags already on the chat; `tag`/`untag` edit this list. */
  tags?: ChatTag[];
  /** What the attach search finds, for any text. */
  searchable?: readonly EntitySummary[];
  /** Make `tag` refuse with this message. */
  refuseTag?: string;
}): FakeReader {
  const listeners = new Set<(event: DurableWorkspaceEvent) => void>();
  const calls: FakeReader['calls'] = { roots: 0, children: [], stop: [], message: [], tag: [], untag: [], search: [] };
  const tags: ChatTag[] = input.tags ?? [];
  const reads = new Map((input.reads ?? []).map((item) => [item.id, item]));
  return {
    calls,
    async roots() {
      calls.roots += 1;
      return [...(input.roots ?? [])];
    },
    async children(id: EntityId) {
      calls.children.push(id);
      return input.children?.[id] ?? [];
    },
    async read(id: EntityId) {
      const item = reads.get(id);
      if (!item) throw new Error(`no read for ${id}`);
      return item;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async stop(id) {
      calls.stop.push(id);
    },
    async message(id, body) {
      calls.message.push([id, body]);
    },
    peek(_id, _live, show) {
      show([{ source: 'assistant', text: 'Running the focused tests now.', key: 'a' }]);
      return () => undefined;
    },
    async outputs(id: EntityId) {
      return [...(input.outputs?.[id] ?? [])];
    },
    async tags() {
      return [...tags];
    },
    async tag(_chatId, entityId) {
      calls.tag.push(entityId);
      if (input.refuseTag) throw new Error(input.refuseTag);
      const entity = (input.searchable ?? []).find((item) => item.id === entityId);
      if (!entity) return null;
      const tag = { edgeId: `edge-${entityId}`, entity };
      tags.push(tag);
      return tag;
    },
    async untag(edgeId) {
      calls.untag.push(edgeId);
      const at = tags.findIndex((tag) => tag.edgeId === edgeId);
      if (at >= 0) tags.splice(at, 1);
    },
    async search({ text }) {
      calls.search.push(text);
      return input.searchable ?? [];
    },
    emit(event) {
      for (const listener of listeners) listener(event);
    },
  };
}
