/**
 * THE WORK BOARD PORT: the reads behind the agents board, the list of pull requests and the page of one (contract
 * `work-board.ts`), and word that something on them has moved. Nothing here writes. A merge goes through the door every
 * panel has (`views/mergePrPort.ts`).
 */
import type { AgentsBoard, DurableWorkspaceEvent, PullRequestList, PullRequestPage } from '@tm8/contract';
import type { HttpClient } from '../data/real/http';

export interface WorkBoardPort {
  board(spaceId: string): Promise<AgentsBoard>;
  pullRequests(spaceId: string): Promise<PullRequestList>;
  pullRequest(id: string): Promise<PullRequestPage>;
  /** Calls back when something happened that can move a card. The answer stops it. */
  onMoved(moved: () => void): () => void;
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

export function createWorkBoardPort(http: Pick<HttpClient, 'call'>, onEvent: (cb: (event: DurableWorkspaceEvent) => void) => () => void): WorkBoardPort {
  return {
    board: (spaceId) => http.call('execution.board.get', { params: { spaceId } }),
    pullRequests: (spaceId) => http.call('tracking.pr.list', { params: { spaceId } }),
    pullRequest: (id) => http.call('tracking.pr.get', { params: { id } }),
    onMoved: (moved) => onEvent((event) => { if (movesWork(event)) moved(); }),
  };
}
