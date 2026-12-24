/**
 * WORK V2: FROM tm8'S ROWS TO THE PAGE'S FACTS.
 *
 * The model works on plain facts. This file is the one place that reads tm8's
 * own shapes: a task's status and criteria, a session's word, the edge between
 * them, and what waits on the person. Nothing here decides how the page looks.
 */
import type { AttentionRequest, EdgeView, EntitySummary } from '@tm8/contract';
import type { AttentionQueueRow } from '../attention';
import {
  claimsFromEdges,
  sessionLineTwo,
  sessionRowWord,
  type SessionCase,
  type SessionWordContext,
} from '../domain';
import type { SessionLiveness } from '../data/seam';
import {
  PULL_REQUEST_KIND,
  TASK_STATUS,
  WORKING_ON_EDGE,
  type AskFact,
  type LinkFact,
  type SessionFact,
  type TaskFact,
  type WorkState,
} from './model';

/** A session's own case, in the page's terms. Total, so a new case cannot be forgotten. */
const STATE_OF_CASE: Readonly<Record<SessionCase, WorkState>> = {
  starting: 'starting',
  working: 'working',
  waiting: 'needs_input',
  ready: 'idle',
  idle_no_tasks: 'idle',
  idle: 'idle',
  /* Never shown as live: a session whose process cannot be vouched for is quiet. */
  stale: 'idle',
  unverified: 'idle',
  finished_open: 'idle',
  finished_not_closed: 'idle',
  credential: 'idle',
  completed: 'resolved',
  stopped: 'resolved',
  stopped_closing: 'resolved',
  ended: 'resolved',
  crashed: 'interrupted',
  lost: 'interrupted',
  failed_start: 'interrupted',
  failed_resume: 'interrupted',
};

/** Runs that are not an agent at work: their rows would read as sessions on the task. */
const NOT_AGENT_WORK: ReadonlySet<string> = new Set(['credential', 'shell', 'container_exec', 'tool']);

/** The request asks for a look at finished work. */
const REVIEW_ACTIONS: ReadonlySet<string> = new Set(['review', 'approve']);

interface TaskStateLike {
  status?: unknown;
  acceptance?: { total?: unknown; completed?: unknown } | null;
}

interface SessionStateLike {
  sessionKind?: unknown;
  offeredTaskIds?: unknown;
  checkoutBranch?: unknown;
  teammate?: { displayName?: unknown } | null;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

export function taskStatusOf(row: Pick<EntitySummary, 'state'>): string {
  return text((row.state as TaskStateLike | null)?.status) ?? TASK_STATUS.open;
}

export function acceptanceOf(row: Pick<EntitySummary, 'state'>): { total: number; completed: number } {
  const acceptance = (row.state as TaskStateLike | null)?.acceptance;
  return { total: count(acceptance?.total), completed: count(acceptance?.completed) };
}

export function taskFactOf(row: EntitySummary): TaskFact {
  return {
    id: row.id,
    title: row.title,
    parentId: row.parentId,
    status: taskStatusOf(row),
    blocked: (row.badges?.blocked?.unresolvedHardDependencyCount ?? 0) > 0,
    acceptance: acceptanceOf(row),
  };
}

export function isAgentSession(row: Pick<EntitySummary, 'state'>): boolean {
  const kind = text((row.state as SessionStateLike | null)?.sessionKind);
  return kind === null || !NOT_AGENT_WORK.has(kind);
}

export interface SessionReading {
  livenessOf(id: string): SessionLiveness;
  /** Bytes are streaming. Never proof of life, only of noise. */
  streaming(id: string): boolean;
  /** The session raised something that waits on the person. */
  waiting(id: string): boolean;
  /** Tasks a session was started on from this page, known before the server links them. */
  startedOn?: ReadonlyMap<string, readonly string[]>;
  now?: number;
}

/**
 * Each session with the tasks it works on. The edges come from the graph's
 * page, which is bounded, so a session is also tied to the tasks it was
 * offered and to the task whose live badge names it.
 */
export function sessionFactsOf(
  sessions: readonly EntitySummary[],
  tasks: readonly EntitySummary[],
  edges: readonly EdgeView[],
  reading: SessionReading,
): SessionFact[] {
  const working = edges.filter((edge) => edge.type === WORKING_ON_EDGE);
  const byBadge = new Map<string, string[]>();
  for (const task of tasks) {
    const sessionId = task.badges?.liveSession?.sessionId;
    if (!sessionId) continue;
    byBadge.set(sessionId, [...(byBadge.get(sessionId) ?? []), task.id]);
  }

  const out: SessionFact[] = [];
  for (const row of sessions) {
    if (!isAgentSession(row)) continue;
    const state = row.state as SessionStateLike | null;
    const mine = working.filter((edge) => edge.source.id === row.id);
    const ctx: SessionWordContext = {
      claims: claimsFromEdges(row.id, mine),
      waiting: reading.waiting(row.id),
      streaming: reading.streaming(row.id),
      ...(reading.now !== undefined ? { now: reading.now } : {}),
    };
    const liveness = reading.livenessOf(row.id);
    const word = sessionRowWord(row.state, liveness, ctx);
    if (!word) continue;
    const taskIds = new Set<string>();
    /* A claim that ended keeps its edge. It still says which task the session was on. */
    for (const edge of mine) taskIds.add(edge.target.id);
    if (Array.isArray(state?.offeredTaskIds)) {
      for (const id of state.offeredTaskIds) if (typeof id === 'string') taskIds.add(id);
    }
    for (const id of byBadge.get(row.id) ?? []) taskIds.add(id);
    for (const id of reading.startedOn?.get(row.id) ?? []) taskIds.add(id);
    out.push({
      id: row.id,
      title: row.title,
      taskIds: [...taskIds],
      state: STATE_OF_CASE[word.case],
      word: word.word,
      line: lineBeside(word.word, word.reason ?? sessionLineTwo(row.state, liveness, ctx)),
      teammate: text(state?.teammate?.displayName),
      branch: text(state?.checkoutBranch),
    });
  }
  return out;
}

/** The second line, without the status word the row already says beside the title. */
export function lineBeside(word: string, line: string | null | undefined): string | null {
  if (!line) return null;
  const rest = line.startsWith(word) ? line.slice(word.length).trim() : line;
  return rest.length > 0 ? rest : null;
}

export function isReviewRequest(request: Pick<AttentionRequest, 'actionType'>): boolean {
  return request.actionType !== undefined && REVIEW_ACTIONS.has(request.actionType);
}

/** What waits on the person, one fact per request, tied to the task it rolls up to. */
export function askFactsOf(queue: readonly AttentionQueueRow[]): AskFact[] {
  const out: AskFact[] = [];
  for (const row of queue) {
    for (const request of row.requests) {
      out.push({
        id: request.id,
        taskId: row.rootId,
        reason: request.reason,
        review: isReviewRequest(request),
        sessionId: request.sourceWorkSessionId ?? null,
      });
    }
  }
  return out;
}

/** The pull requests a task tracks, read from its row with no extra read. */
export function linkFactsOf(tasks: readonly EntitySummary[]): LinkFact[] {
  const out: LinkFact[] = [];
  for (const task of tasks) {
    for (const pr of task.badges?.pullRequests ?? []) {
      out.push({
        id: pr.entityId,
        taskId: task.id,
        kind: PULL_REQUEST_KIND,
        title: pr.title,
        note: pr.ciStatus === 'failing' ? 'Checks failing' : pr.state,
      });
    }
  }
  return out;
}
