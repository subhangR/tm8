/**
 * THE WORK BOARD PORT: the reads behind the agents, the list of pull requests and the page of one (contract
 * `work-board.ts`), what those that work do (contract `talk.ts`), a search for agents of any age, and word that something on
 * them has moved. Nothing here writes. A merge goes through the door every panel has (`views/mergePrPort.ts`).
 */
import {
  TALK_MODEL_NOT_KNOWN, parseTalkParty,
  type AgentFacts, type AgentsBoard, type CollectionResult, type DurableWorkspaceEvent, type PullRequestConversation, type PullRequestFiles, type PullRequestList, type PullRequestPage, type TalkMap, type TalkParty, type TalkPartyKey, type TalkThread,
} from '@tm8/contract';
import type { HttpClient } from '../data/real/http';

/** What a list of sessions says of an agent: its name, and what became of it. */
export interface FoundAgent extends AgentFacts { id: string; title: string }
/** The most that one search brings. */
export const FOUND_MAX = 40;
/**
 * So far back it asks who talked to whom. Everybody at work is in the answer whatever the period is, and a whole day of a
 * busy Space takes the server longer than it gives itself.
 */
export const DOING_HOURS = 2;
/** So many of those that run are asked who started them, the last one active first. */
export const LAUNCHED_MAX = 100;

/** The last step of an agent in plain words, and when it took it. Null: nothing records it, or this person may not read it. */
export type Step = TalkParty['step'];
/** What an agent does, and how many helpers it has at work inside its session. */
export interface Doing { step: Step; helpers: number; /** When its helpers and it last wrote to each other. */ saidAt?: string | null }
/** The agent of a chat while it answers. */
export interface ChatAtWork { id: string; title: string | null; teammate: { id: string; title: string | null } | null; model: string | null }
/** Two agents that wrote to each other today, by the id of their session or chat, and what about: the senders' own words, the newest first. */
export interface Exchange { a: string; b: string; /** The same two, as `talk.thread` asks for them. */ keys: readonly [TalkPartyKey, TalkPartyKey]; aName: string | null; bName: string | null; at: string; count: number; about: string | null }
/** What each session does, with the chats that answer and who talked to whom: one answer of the server has all three. */
export type DoingNow = ReadonlyMap<string, Doing> & { readonly chats?: readonly ChatAtWork[]; readonly talked?: readonly Exchange[] };
/** A message between two agents. `waiting`: it was sent, and the other one has not taken it yet. */
export interface Said { id: string; at: string; from: TalkPartyKey; words: string; asks: boolean; waiting: boolean }
/** The end of what two of them wrote to each other, the oldest first, and how many messages there are in all. */
export interface SaidBetween { items: readonly Said[]; total: number }
/** So many of them are asked for. */
export const SAID_MAX = 30;
export type Helper = Pick<TalkParty, 'key' | 'name' | 'model' | 'step'>;

export interface WorkBoardPort {
  board(spaceId: string): Promise<AgentsBoard>;
  pullRequests(spaceId: string): Promise<PullRequestList>;
  pullRequest(id: string): Promise<PullRequestPage>;
  /** What GitHub has of it now, with this person's own login: what was said, and its files with their edits, a page at a time. */
  conversation(id: string): Promise<PullRequestConversation>;
  files(id: string, page: number): Promise<PullRequestFiles>;
  /** Agents of any age with these words in their name, the last one active first. */
  find(spaceId: string, words: string): Promise<FoundAgent[]>;
  /** What every agent does that works, by its session. */
  doing(spaceId: string): Promise<DoingNow>;
  /** Who started each session that runs now: the session or the chat behind it. One that a person started is not in it. */
  launched(spaceId: string): Promise<ReadonlyMap<string, string>>;
  /** What one of them does, and each of its helpers. */
  inside(spaceId: string, sessionId: string): Promise<{ step: Step; helpers: Helper[] }>;
  /** What two agents wrote to each other, word for word. */
  said(spaceId: string, keys: readonly [TalkPartyKey, TalkPartyKey]): Promise<SaidBetween>;
  /** Calls back when something happened that can move a card. The answer stops it. */
  onMoved(moved: () => void): () => void;
  /** The same when an agent took a step or said something. */
  onStep(stepped: () => void): () => void;
  /** The same, and when anything is written in a chat: its agent starts on it. */
  onTalk(said: () => void): () => void;
}

/** A session starts, goes quiet or ends, a pull request is read, and a question is asked or answered on any of them. */
const MOVING_KINDS: ReadonlySet<string> = new Set(['work_session', 'pull_request', 'form']);
const MOVING_EDGES: ReadonlySet<string> = new Set(['working_on', 'tracks']);

export function movesWork(event: DurableWorkspaceEvent): boolean {
  switch (event.type) {
    case 'git.pr_state_changed': return true;
    // A question can stand on anything, on a task for one. What was asked and what was answered is told as an activity.
    case 'activity.created': return String(event.activity.summary.change).startsWith('attention_');
    case 'entity.upsert':
    case 'entity.deleted': return MOVING_KINDS.has(event.entity.kind);
    case 'edge.upsert':
    case 'edge.deleted': return MOVING_EDGES.has(event.edge.type);
    default: return false;
  }
}

/** Shells, sign-ins and tool runs are sessions too, and no agents. */
const agentsOf = ({ page }: CollectionResult): FoundAgent[] => page.items.flatMap(({ id, title, createdAt, updatedAt, state }) => (
  state.kind !== 'work_session' || (state.sessionKind ?? 'agent') !== 'agent' ? [] : [{
    id, title, status: state.status, outcome: state.outcome ?? 'open', endedKind: state.endedKind ?? null, startedAt: state.startedAt ?? createdAt,
    endedAt: state.status === 'exited' || state.status === 'failed' ? state.exitedAt ?? updatedAt : null,
  }]));

const inChatOrSession = (key: string): string | null => { const who = parseTalkParty(key); return who && (who.kind === 'session' || who.kind === 'chat') ? who.id : null; };
function doingNow({ parties, lines = [] }: Pick<TalkMap, 'parties'> & Partial<Pick<TalkMap, 'lines'>>): DoingNow {
  const atWork = parties.filter((p) => p.state === 'at_work');
  const steps = atWork.filter((p) => p.kind === 'session').map((p) => [parseTalkParty(p.key)!.id, { step: p.step, helpers: p.inside?.atWork ?? 0, ...(p.inside?.lastAt ? { saidAt: p.inside.lastAt } : {}) }] as const);
  return Object.assign(new Map<string, Doing>(steps), {
    chats: atWork.filter((p) => p.kind === 'chat').map((p): ChatAtWork => ({ id: parseTalkParty(p.key)!.id, title: p.title, teammate: p.teammate, model: p.model === TALK_MODEL_NOT_KNOWN ? null : p.model })),
    talked: lines.flatMap((line): Exchange[] => {
      const a = inChatOrSession(line.a.key), b = inChatOrSession(line.b.key);
      return a && b && a !== b ? [{ a, b, keys: [line.a.key, line.b.key], aName: line.a.name, bName: line.b.name, at: line.lastAt, count: line.fromA + line.fromB, about: line.about[0] ?? null }] : [];
    }),
  });
}

export function createWorkBoardPort(http: Pick<HttpClient, 'call'>, onEvent: (cb: (event: DurableWorkspaceEvent) => void) => () => void): WorkBoardPort {
  const atWork = async (spaceId: string, query: { session: string }): Promise<TalkParty[]> =>
    (await http.call<TalkMap>('talk.map', { params: { spaceId }, query })).parties.filter((p) => p.state === 'at_work');
  return {
    board: (spaceId) => http.call('execution.board.get', { params: { spaceId } }),
    pullRequests: (spaceId) => http.call('tracking.pr.list', { params: { spaceId } }),
    pullRequest: (id) => http.call('tracking.pr.get', { params: { id } }),
    conversation: (id) => http.call('tracking.pr.conversation', { params: { id } }),
    files: (id, page) => http.call('tracking.pr.files', { params: { id }, query: { page } }),
    find: async (spaceId, words) => agentsOf(await http.call<CollectionResult>('collections.query', { body: { spaceId, kinds: ['work_session'], filters: { words }, sort: 'activityAt_desc', limit: FOUND_MAX } })),
    doing: async (spaceId) => doingNow(await http.call<TalkMap>('talk.map', { params: { spaceId }, query: { from: new Date(Date.now() - DOING_HOURS * 3_600_000).toISOString() } })),
    launched: async (spaceId) => {
      const { page } = await http.call<CollectionResult>('collections.query', { body: { spaceId, kinds: ['work_session'], filters: { sessionStatus: ['spawning', 'running', 'idle'] }, sort: 'activityAt_desc', limit: LAUNCHED_MAX } });
      return new Map(page.items.flatMap(({ id, state }) => (state.kind === 'work_session' && state.launchedBy ? [[id, state.launchedBy] as const] : [])));
    },
    inside: async (spaceId, session) => {
      const parties = await atWork(spaceId, { session });
      return { step: parties.find((p) => p.kind === 'session')?.step ?? null, helpers: parties.filter((p) => p.kind === 'helper') };
    },
    said: async (spaceId, [a, b]) => {
      const { items, total } = await http.call<TalkThread>('talk.thread', { params: { spaceId }, query: { a, b, limit: SAID_MAX } });
      return { total, items: items.map(({ id, at, from, text, summary, asks, arrived }) => ({ id, at, from: from.key, words: text.trim() || summary || '', asks, waiting: arrived === 'waiting' })) };
    },
    onMoved: (moved) => onEvent((event) => { if (movesWork(event)) moved(); }),
    onStep: (stepped) => onEvent((event) => { if (event.type === 'session.talk_changed') stepped(); }),
    onTalk: (said) => onEvent((event) => { if (event.type === 'session.talk_changed' || event.type === 'message.created') said(); }),
  };
}
