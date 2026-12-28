/**
 * `useNeedsYou()`: what needs this person, for the whole app. The items and their count are worked out in one place
 * (`needs-you-items.ts`) from two things that are read once and shared: the requests of the attention store, and the agents
 * of the Space with their words (`agents-board/reads.ts`).
 *
 * The bar, Home, the page and the list of the agents all ask here, so they cannot disagree about a number. The answer lives
 * in a small store beside the attention one, not in it: the agents move all the time, and only whoever asks for this is
 * drawn again.
 *
 * `ready` is false until it is known who looks and what waits. Before that the count is no count, and nobody shows it. When
 * the agents cannot be read, what was asked is still there, and it is what the count is about.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { AgentsBoard } from '@tm8/contract';
import { agentActs, type ActsSeam, type AgentActs } from '../agents-board/acts';
import type { Agent } from '../agents-board/agents';
import { listsOf, type AgentLists } from '../agents-board/lists';
import { useAgents, workReads, type WorkReads } from '../agents-board/reads';
import type { Seam } from '../data/seam';
import { useNow } from '../kit/time';
import { useAttention, type AttentionApi } from './attention-store';
import { needsYouItems, type NeedsYouItem } from './needs-you-items';

/** What the pages of an agent read of it, where the shell has it all. */
export type AgentSource = Partial<Pick<Seam, 'transcript' | 'gitDiff' | 'connections' | 'credentials' | 'telemetry'>> & Pick<Seam, 'entity'> & { commands: ActsSeam['commands'] & Partial<Pick<Seam['commands'], 'workBoard' | 'spawn'>> };

export interface NeedsYou {
  count: number;
  items: readonly NeedsYouItem[];
  ready: boolean;
  /** The agents beside the items: who works, who has ended, and which of those broke. Null: not known. */
  lists: AgentLists | null;
  /** Every agent the board has, with its word. Null: not read yet, or this server has no board. */
  agents: readonly Agent[] | null;
  /** The server's clock. */
  now: number;
  /** What can be done about them. Null where the shell has no such commands. */
  acts: AgentActs | null;
  source: AgentSource | null;
  /** What somebody wrote to an agent and has not sent yet, by the agent. It stays while they look at something else. */
  unsent: Map<string, string>;
  /** Asks for all of it again, at once: this person has just changed something. */
  refresh(): void;
}

const NOTHING: NeedsYou = { count: 0, items: [], ready: false, lists: null, agents: null, now: 0, acts: null, source: null, unsent: new Map(), refresh: () => undefined };

function makeStore() {
  let value = NOTHING;
  const listening = new Set<() => void>();
  return {
    get: () => value,
    set(next: NeedsYou) { value = next; listening.forEach((heard) => heard()); },
    subscribe(heard: () => void) { listening.add(heard); return () => { listening.delete(heard); }; },
  };
}
type Store = ReturnType<typeof makeStore>;

const NeedsYouContext = createContext<Store | null>(null);
const never = () => () => undefined;
const nothing = () => NOTHING;

export function useNeedsYou(): NeedsYou {
  const store = useContext(NeedsYouContext);
  return useSyncExternalStore(store?.subscribe ?? never, store?.get ?? nothing);
}

/** Mounted once, by the attention provider. `children` keep their place whether the server has a board or not. */
export function NeedsYouProvider({ seam, spaceId, children }: { seam: AgentSource; spaceId: string | null; children?: ReactNode }) {
  const [store] = useState(makeStore);
  const board = seam.commands.workBoard;
  const reads = useMemo(() => (board && spaceId ? workReads(board, spaceId) : null), [board, spaceId]);
  return (
    <NeedsYouContext.Provider value={store}>
      {reads ? <Watch key={spaceId} store={store} seam={seam} reads={reads} /> : <Questions store={store} seam={seam} />}
      {children}
    </NeedsYouContext.Provider>
  );
}

function usePublish(store: Store, seam: AgentSource, api: AttentionApi, { agents, board, known, now, readAgain }: { agents: readonly Agent[] | null; board: AgentsBoard | null; known: boolean; now: number; readAgain: (() => void) | null }) {
  const acts = useMemo(() => agentActs(seam), [seam]);
  const unsent = useRef(new Map<string, string>()).current;
  /* The parts and not the whole of it, which is new with every event of the Space. */
  const { status, viewerId, queue, refresh } = api;
  useEffect(() => () => unsent.clear(), [unsent, viewerId]);
  const next = useMemo<NeedsYou>(() => {
    const ready = status === 'ready' && viewerId !== null && known;
    const items = ready ? needsYouItems(queue('mine'), agents, now) : [];
    return { count: items.length, items, ready, lists: ready && agents && board ? listsOf(agents, items, board) : null, agents, now, acts, source: seam, unsent, refresh: () => { refresh(); readAgain?.(); } };
  }, [status, viewerId, queue, refresh, agents, board, known, now, acts, seam, unsent, readAgain]);
  useLayoutEffect(() => store.set(next), [store, next]);
}

/** A person has no name here: a stopped agent is nobody's question. */
const noNames = () => null;

function Watch({ store, seam, reads }: { store: Store; seam: AgentSource; reads: WorkReads }) {
  const api = useAttention();
  const asks = useOpenAsks(api);
  const { data, agents, failure, now, readAgain } = useAgents(reads, { viewerId: api.viewerId, asks, memberName: noNames });
  usePublish(store, seam, api, { agents, board: data?.board ?? null, known: agents !== null || failure !== null, now, readAgain });
  return null;
}
/** A server without the board, as an older one: what is asked is all there is. */
function Questions({ store, seam }: { store: Store; seam: AgentSource }) {
  usePublish(store, seam, useAttention(), { agents: null, board: null, known: true, now: useNow(), readAgain: null });
  return null;
}

/** The requests that still wait, by their ids. Null: not known. */
export function useOpenAsks(api: AttentionApi | null): ReadonlySet<string> | null {
  const queue = api?.status === 'ready' ? api.queue : null;
  return useMemo(() => queue && new Set(queue('all', 'all').flatMap(({ requests }) => requests.map(({ id }) => id))), [queue]);
}
