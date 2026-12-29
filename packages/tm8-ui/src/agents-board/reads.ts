/**
 * THE AGENTS' READS, SHARED AND KEPT FRESH. As Observe's (`observability/reads.ts`): one set for a Space, the last answer
 * on screen while the next one is on its way, a new one every minute, and none while the tab is hidden. Besides that they
 * are asked again soon after something moved, so a row does not wait for the minute.
 *
 * In a busy Space something moves all the time, and every open page hears it. So for what moved nobody asks twice within
 * fifteen seconds, whoever asked last, and nobody asks while an answer is on its way.
 *
 * One set for a Space also means one for the whole app: the bar's number, Needs you and the page of the agents read the
 * same answer (`workReads` gives back the set it made). So whichever of them asks again asks for all: it is one request, and
 * its answer is on every one of them. A press on the page changes the list under it and the number on the bar together.
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { BoardSession, EntitySummary } from '@tm8/contract';
import { sharedRead, type SharedRead } from '../data/shared-read';
import { sessionRecordOf } from '../domain/session-outcome';
import { useNow } from '../kit/time';
import { useLive, type Live } from '../observability/reads';
import { createCoalescedTrigger } from '../views/event-refresh';
import { agentsOf, hasMoreToSay, wasStopped, type Agent, type AgentsRead, type Known } from './agents';
import { MORE_MAX, type WorkBoardPort } from './port';

/** Asked again this long after something moved, together with what else moves meanwhile. */
export const AFTER_MOVE_MS = 1_500;
/** The least time between two reads. For as long an answer is as good as a new one. */
export const AT_MOST_EVERY_MS = 15_000;

/** A read that knows when the server was asked last, when that one is answered, and who on the screen shows it. */
interface WorkRead<I, T> extends SharedRead<I, T> { readonly last: { at: number; answered: Promise<unknown> }; readonly shown: Set<(input: I) => void> }
function workRead<I, T>(ask: (input: I) => Promise<T>, keyOf: (input: I) => string): WorkRead<I, T> {
  const last: WorkRead<I, T>['last'] = { at: -Infinity, answered: Promise.resolve() };
  const read = sharedRead((input: I) => { last.at = Date.now(); return ask(input); }, keyOf, { freshForMs: AT_MOST_EVERY_MS });
  const call = (input: I): Promise<T> => { const answer = read(input); last.answered = answer.catch(() => undefined); return answer; };
  return Object.assign(call, read, { last, shown: new Set<(input: I) => void>() });
}

/* ---------------------------------------------------- what the board leaves out */

/** The part of a record that a page draws and the board does not have. When only the rest of it changes, nobody has to look. */
const drawn = (agent: EntitySummary): string => {
  const r = sessionRecordOf(agent.state);
  return JSON.stringify(r && [r.stoppedBy, r.stoppedSaid, r.limitEndsAt, r.cameBackAt, r.bootPhaseAt, r.endedReason, r.outcomeBy, r.outcomeNote]);
};
type Standing = Pick<BoardSession, 'id' | 'status' | 'outcome'>;

/**
 * The agents' own records, kept by id: asked for once, in one call for all that are missing, and kept current by the
 * events of the Space, which carry the whole record. A record that says something else than the board about how its agent
 * stands is an old one. When the call fails nothing is kept, the board's words stand, and its next read asks again.
 */
function agentRecords(port: WorkBoardPort, spaceId: string) {
  const kept = new Map<string, EntitySummary>();
  /** Not there, or not for this reader, while the board said this of them. */
  const without = new Map<string, string>();
  const asked = new Set<string>();
  const listening = new Set<() => void>();
  let changes = 0;
  let stop: (() => void) | null = null;
  const tell = () => { changes += 1; listening.forEach((heard) => heard()); };
  const standing = (s: Standing): string => `${s.status} ${s.outcome}`;
  const of = (s: Standing): EntitySummary | undefined => {
    const agent = kept.get(s.id);
    const record = agent && sessionRecordOf(agent.state);
    return record && record.status === s.status && record.outcome === s.outcome ? agent : undefined;
  };
  return {
    of,
    ask(agents: readonly BoardSession[]): void {
      const missing = agents.filter((s) => !of(s) && !asked.has(s.id) && without.get(s.id) !== standing(s)).slice(0, MORE_MAX);
      if (missing.length === 0) return;
      missing.forEach(({ id }) => asked.add(id));
      port.more(spaceId, missing.map(({ id }) => id)).then((found) => {
        found.forEach((agent) => kept.set(agent.id, agent));
        missing.forEach((s) => { if (!of(s)) without.set(s.id, standing(s)); });
        tell();
      }, () => undefined).finally(() => missing.forEach(({ id }) => asked.delete(id)));
    },
    subscribe(heard: () => void): () => void {
      listening.add(heard);
      stop ??= port.onAgent((agent) => {
        const before = kept.get(agent.id);
        kept.set(agent.id, agent);
        if (before && drawn(before) !== drawn(agent)) tell();
      });
      return () => { listening.delete(heard); if (listening.size === 0) { stop?.(); stop = null; } };
    },
    changes: () => changes,
  };
}

/* ----------------------------------------------------------------- the reads */

function makeReads(port: WorkBoardPort, spaceId: string) {
  const one = <T>(ask: () => Promise<T>) => workRead<null, T>(ask, () => '');
  return {
    /** The board, and then whose process the server has: asked second, an agent that has just started is among them. */
    agents: one(async (): Promise<AgentsRead> => {
      const board = await port.board(spaceId);
      const at = Date.now();
      return { board, at, live: await port.live(spaceId).catch(() => null) };
    }),
    records: agentRecords(port, spaceId),
    pullRequests: one(() => port.pullRequests(spaceId)), onMoved: port.onMoved,
    doing: one(() => port.doing(spaceId)), inside: workRead((sessionId: string) => port.inside(spaceId, sessionId), (id) => id), onStep: port.onStep,
    find: (words: string) => port.find(spaceId, words),
  };
}
export type WorkReads = ReturnType<typeof makeReads>;

const made = new WeakMap<WorkBoardPort, Map<string, WorkReads>>();
export function workReads(port: WorkBoardPort, spaceId: string): WorkReads {
  const spaces = made.get(port) ?? made.set(port, new Map()).get(port)!;
  return spaces.get(spaceId) ?? spaces.set(spaceId, makeReads(port, spaceId)).get(spaceId)!;
}

export const pullRequestRead = (port: WorkBoardPort) => workRead((id: string) => port.pullRequest(id), (id) => id);

export interface WorkLive<T> extends Live<T> {
  /** Asks at once, whatever was asked last: this person has just changed something. */
  readAgain(): void;
}
export function useWork<I, T>(read: WorkRead<I, T>, input: I, onMoved: WorkBoardPort['onMoved']): WorkLive<T> {
  const live = useLive(read, input);
  const { retry } = live;
  useEffect(() => {
    const again = (about: I) => { if (about === input) retry(); };
    read.shown.add(again);
    return () => { read.shown.delete(again); };
  }, [read, input, retry]);
  const readAgain = useCallback(() => {
    read.forget(input);
    read.last.at = Date.now();
    read.shown.forEach((again) => again(input));
  }, [read, input]);
  useEffect(() => {
    let closed = false;
    const early = () => read.last.at + AT_MOST_EVERY_MS - Date.now();
    const again = createCoalescedTrigger({ quietMs: AFTER_MOVE_MS, maxWaitMs: AFTER_MOVE_MS, run: async () => {
      const heard = Date.now();
      /** Nobody has asked since the move. Whoever does asks for this page too. */
      const open = () => !closed && read.last.at < heard;
      // What is on its way may be from before the move, so it is shown first and then asked for anew.
      do {
        await read.last.answered;
        if (open() && early() > 0) await new Promise((done) => setTimeout(done, early()));
      } while (open() && early() > 0);
      if (open()) readAgain();
    } });
    const stop = onMoved(again.note);
    return () => { closed = true; stop(); again.dispose(); };
  }, [read, onMoved, readAgain]);
  return { ...live, readAgain };
}

export interface AgentsLive extends Omit<WorkLive<AgentsRead>, 'data'> {
  /** Null until the first answer, and after a refusal. */
  agents: readonly Agent[] | null;
  data: AgentsRead | null;
  /** The server's clock: a limit ends by it, and not by this device's. */
  now: number;
}
/** The agents with their words, kept current. `whoStopped`: also asks by whom, for a page that says it. */
export function useAgents(reads: WorkReads, { viewerId, asks, memberName }: Pick<Known, 'viewerId' | 'asks' | 'memberName'>, whoStopped = false): AgentsLive {
  const { data, ...live } = useWork(reads.agents, null, reads.onMoved);
  const { records } = reads;
  const changes = useSyncExternalStore(records.subscribe, records.changes);
  const here = useNow();
  const now = data ? here + Date.parse(data.board.readAt) - data.at : here;
  useEffect(() => { if (data) records.ask(data.board.sessions.filter((s) => hasMoreToSay(s) || (whoStopped && wasStopped(s)))); }, [data, records, whoStopped]);
  const agents = useMemo(
    () => (data ? agentsOf(data, { recordOf: records.of, viewerId, asks, memberName, now }) : null),
    // `changes`: a record came, or says something else.
    [data, records, changes, viewerId, asks, memberName, now], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return { ...live, data, agents, now };
}
