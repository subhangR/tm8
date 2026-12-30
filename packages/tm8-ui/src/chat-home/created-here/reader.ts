/**
 * The strip's reads and verbs, bound to the seam by the host
 * (`ChatHomeSurface`). The screen never sees the seam; a host without one
 * passes nothing and the strip renders nothing.
 */
import type { DurableWorkspaceEvent, EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import type { Seam } from '../../data/seam';
import { subscribeTail } from '../../transcript/tail-resource';
import { TRANSCRIPT_POLL_MS } from '../../transcript/transcript-model';

/** The last few messages of a session, oldest first. */
export type PeekLines = readonly { source: 'user' | 'assistant'; text: string; key: string }[];
const PEEK_LINES = 6;

export interface CreatedHereReader {
  /** The roots made in `chatId` (any kind). Children come from `children`. */
  roots(input: { spaceId: SpaceId | string; chatId: EntityId }): Promise<readonly EntitySummary[]>;
  children(id: EntityId): Promise<readonly EntitySummary[]>;
  /** One summary, for ids the transcript says this chat created. */
  read?(id: EntityId): Promise<EntitySummary>;
  /** Durable entity events, for live rows. */
  subscribe?(listener: (event: DurableWorkspaceEvent) => void): () => void;
  /** Session verbs, hover-only. Absent ⇒ the action is not drawn. */
  stop?(sessionId: EntityId): Promise<void>;
  message?(sessionId: EntityId, body: string): Promise<void>;
  /** Shows what a session said last, and goes on while it is `live`. The answer ends it. */
  peek?(sessionId: EntityId, live: boolean, show: (lines: PeekLines | 'failed') => void): () => void;
  /** What a session made (`authored_from` into it), so its outputs hang under
   *  it and a rolled-up root can say which session it came from. */
  outputs?(sessionId: EntityId): Promise<readonly EntitySummary[]>;
  /** Entities tagged to the chat: `<entity> attached_to <chat>`, with the edge
   *  id that removes the tag. */
  tags?(chatId: EntityId): Promise<readonly ChatTag[]>;
  tag?(chatId: EntityId, entityId: EntityId): Promise<ChatTag | null>;
  untag?(edgeId: string): Promise<void>;
  /** The attach picker's search: every word in the title. */
  search?(input: { spaceId: SpaceId | string; text: string }): Promise<readonly EntitySummary[]>;
}

/** One manual tag on a chat. */
export interface ChatTag {
  edgeId: string;
  entity: EntitySummary;
}

/** The tag edge (task 01a14a91): reuses the canonical "context or input"
 *  meaning, entity -> chat. Its registry row takes any destination. */
export const CHAT_TAG_EDGE = 'attached_to';

const SEARCH_LIMIT = 12;

const PAGE = 200;

function mutationId(verb: string, id: string): string {
  return `created-here:${verb}:${id}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * `filters.createdIn` (327) is the one read. A node that predates it refuses
 * the unknown filter (`invalid_input`, the schema is strict); there the strip
 * falls back to the sessions parented on the chat, and the screen unions the
 * transcript's own creates on top.
 */
export function createdHereReaderFromSeam(seam: Seam): CreatedHereReader {
  let legacy = false;
  return {
    async roots({ spaceId, chatId }) {
      const space = spaceId as SpaceId;
      if (!legacy) {
        try {
          const result = await seam.query({ spaceId: space, filters: { createdIn: chatId }, limit: PAGE });
          return result.page.items;
        } catch (error) {
          if (!isRefusedFilter(error)) throw error;
          legacy = true;
        }
      }
      /* Sessions only. The `authored_from` edge to a chat on such a node is
         every chat POST (hundreds of messages a page cannot see past), and the
         tasks and docs it made carry none — the strip adds those from the
         transcript's own creates instead. */
      const sessions = await seam.query({ spaceId: space, parentId: chatId, kinds: ['work_session'], limit: PAGE });
      return sessions.page.items;
    },
    async children(id) {
      const page = await seam.children(id, { limit: PAGE });
      return page.items;
    },
    read: (id) => seam.entity(id),
    subscribe: (listener) => seam.onEvent(listener),
    async stop(sessionId) {
      await seam.commands.terminate(sessionId, { clientMutationId: mutationId('stop', sessionId) });
    },
    async message(sessionId, body) {
      await seam.commands.postMessage({ clientMutationId: mutationId('message', sessionId), anchorIds: [sessionId], body });
    },
    async outputs(sessionId) {
      const page = await seam.connections(sessionId, { types: ['authored_from'], direction: 'incoming', limit: PAGE });
      return page.items.map((edge) => edge.source).filter((item) => item.kind !== 'message' && item.kind !== 'form');
    },
    async tags(chatId) {
      const page = await seam.connections(chatId, { types: [CHAT_TAG_EDGE], direction: 'incoming', limit: PAGE });
      return page.items.map((edge) => ({ edgeId: edge.id, entity: edge.source }));
    },
    async tag(chatId, entityId) {
      const result = await seam.commands.createEdge({
        clientMutationId: mutationId('tag', entityId), srcId: entityId, dstId: chatId, type: CHAT_TAG_EDGE,
      });
      return result.edge ? { edgeId: result.edge.id, entity: result.edge.source } : null;
    },
    async untag(edgeId) {
      await seam.commands.deleteEdge(edgeId, { clientMutationId: mutationId('untag', edgeId) });
    },
    async search({ spaceId, text }) {
      const result = await seam.query({ spaceId: spaceId as SpaceId, filters: { words: text }, limit: SEARCH_LIMIT });
      return result.page.items;
    },
    peek(sessionId, live, show) {
      const sub = subscribeTail(seam, sessionId, ({ page, entries, error, older }) => {
        if (page && older.phase !== 'loading') show(entries.slice(-PEEK_LINES).map(({ source, text, key }) => ({ source, text, key })));
        else if (!page && error !== null) show('failed');
      }, live ? TRANSCRIPT_POLL_MS : null);
      return () => sub.close();
    },
  };
}

function isRefusedFilter(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  const status = (error as { status?: unknown } | null)?.status;
  return code === 'invalid_input' || status === 400;
}
