/**
 * THE WORK BOARD PORT: the reads behind the agents, the list of pull requests and the page of one (contract
 * `work-board.ts`), whose process the server has, what the board leaves out of an agent, what those that work do (contract
 * `talk.ts`), a search for agents of any age, and word that something on them has moved. Nothing here writes. A merge goes
 * through the door every panel has (`views/mergePrPort.ts`).
 */
import {
  parseTalkParty,
  type AgentFacts, type AgentsBoard, type CollectionResult, type DurableWorkspaceEvent, type EntitySummary, type ExecutionLiveness, type PullRequestList, type PullRequestPage,
  type TalkMap, type TalkParty,
} from '@tm8/contract';
import type { HttpClient } from '../data/real/http';

/** What a list of sessions says of an agent: its name, and what became of it. */
export interface FoundAgent extends AgentFacts { id: string; title: string }
/** The most that one search brings. */
export const FOUND_MAX = 40;

/** The last step of an agent in plain words, and when it took it. Null: nothing records it, or this person may not read it. */
export type Step = TalkParty['step'];
/** What an agent does, and how many helpers it has at work inside its session. */
export interface Doing { step: Step; helpers: number }
export type Helper = Pick<TalkParty, 'key' | 'name' | 'model' | 'step'>;

/** The most agents that one call of `more` answers for. */
export const MORE_MAX = 200;

export interface WorkBoardPort {
  board(spaceId: string): Promise<AgentsBoard>;
  /** The agents whose process this server has at this moment. */
  live(spaceId: string): Promise<ReadonlySet<string>>;
  /** What the board leaves out of these agents, in one call: who started them, what the server wrote down of their end, what stopped them. */
  more(spaceId: string, ids: readonly string[]): Promise<EntitySummary[]>;
  /** The same of one agent, whenever it changes. */
  onAgent(changed: (agent: EntitySummary) => void): () => void;
  pullRequests(spaceId: string): Promise<PullRequestList>;
  pullRequest(id: string): Promise<PullRequestPage>;
  /** Agents of any age with these words in their name, the last one active first. */
  find(spaceId: string, words: string): Promise<FoundAgent[]>;
  /** What every agent does that works, by its session. */
  doing(spaceId: string): Promise<ReadonlyMap<string, Doing>>;
  /** What one of them does, and each of its helpers. */
  inside(spaceId: string, sessionId: string): Promise<{ step: Step; helpers: Helper[] }>;
  /** Calls back when something happened that can move a card. The answer stops it. */
  onMoved(moved: () => void): () => void;
  /** The same when an agent took a step or said something. */
  onStep(stepped: () => void): () => void;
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

export function createWorkBoardPort(http: Pick<HttpClient, 'call'>, onEvent: (cb: (event: DurableWorkspaceEvent) => void) => () => void): WorkBoardPort {
  const atWork = async (spaceId: string, query?: { session: string }): Promise<TalkParty[]> =>
    (await http.call<TalkMap>('talk.map', { params: { spaceId }, ...(query ? { query } : {}) })).parties.filter((p) => p.state === 'at_work');
  return {
    board: (spaceId) => http.call('execution.board.get', { params: { spaceId } }),
    live: async (spaceId) => new Set((await http.call<ExecutionLiveness>('execution.liveness', { params: { spaceId } })).liveEntityIds),
    more: async (spaceId, ids) => (await http.call<CollectionResult>('collections.query', {
      body: { spaceId, kinds: ['work_session'], filters: { idIn: ids.slice(0, MORE_MAX) }, sort: 'activityAt_desc', limit: MORE_MAX },
    })).page.items,
    onAgent: (changed) => onEvent((event) => { if (event.type === 'entity.upsert' && event.entity.state.kind === 'work_session') changed(event.entity); }),
    pullRequests: (spaceId) => http.call('tracking.pr.list', { params: { spaceId } }),
    pullRequest: (id) => http.call('tracking.pr.get', { params: { id } }),
    find: async (spaceId, words) => agentsOf(await http.call<CollectionResult>('collections.query', { body: { spaceId, kinds: ['work_session'], filters: { words }, sort: 'activityAt_desc', limit: FOUND_MAX } })),
    doing: async (spaceId) => new Map((await atWork(spaceId)).filter((p) => p.kind === 'session').map((p) => [parseTalkParty(p.key)!.id, { step: p.step, helpers: p.inside?.atWork ?? 0 }])),
    inside: async (spaceId, session) => {
      const parties = await atWork(spaceId, { session });
      return { step: parties.find((p) => p.kind === 'session')?.step ?? null, helpers: parties.filter((p) => p.kind === 'helper') };
    },
    onMoved: (moved) => onEvent((event) => { if (movesWork(event)) moved(); }),
    onStep: (stepped) => onEvent((event) => { if (event.type === 'session.talk_changed') stepped(); }),
  };
}
