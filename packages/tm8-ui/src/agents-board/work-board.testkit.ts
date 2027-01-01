/** ANSWERS FOR TESTS of the agents board, the pull requests and the page of one, and for nothing else: nobody did this work. */
import {
  AgentsBoardSchema, PullRequestConversationSchema, PullRequestFilesSchema, PullRequestListSchema, PullRequestPageSchema,
  type AgentsBoard, type BoardSession, type PullRequestCheck, type PullRequestFile, type PullRequestLineThread, type PullRequestList, type PullRequestPage, type PullRequestRow, type PullRequestSession, type WorkAsk, type WorkPullRequest,
} from '@tm8/contract';
import type { Conversation } from './on-github';
import type { WorkBoardPort } from './port';

export const NOW = Date.parse('2026-12-22T14:00:00.000Z');
const MINUTE = 60_000;
/** `n` minutes before now. */
export const back = (n: number): string => new Date(NOW - n * MINUTE).toISOString();
export const SPACE = '00000000-0000-4000-8000-000000000001';
const id = (group: number, n: number): string => `00000000-0000-4000-9000-${String(group * 1_000_000 + n).padStart(12, '0')}`;
export const ME = { id: id(1, 1), title: 'Mira' };
export const OTHER = { id: id(1, 2), title: 'Noor' };
export const HEAD = '5e0b3aa1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';

export const pull = (n: number, some: Partial<WorkPullRequest> = {}): WorkPullRequest => ({
  id: id(2, n), repository: 'octo/widgets', number: n, title: `Change ${n}`, url: `https://github.com/octo/widgets/pull/${n}`, state: 'open',
  headRef: `change-${n}`, baseRef: 'main', headSha: HEAD, ciStatus: 'passing', mergeState: 'clean', heldByGitHub: null,
  fetchedAt: back(2), lastPolledAt: back(2), followed: true, problem: null, checks: { passed: 14, failed: 0, running: 0 }, openThreads: 0, firstSeenAt: back(180), ...some,
});
export const failing = { ciStatus: 'failing', checks: { passed: 13, failed: 1, running: 0 } } as const;
export const checking = { ciStatus: 'pending', checks: { passed: 9, failed: 0, running: 5 } } as const;
export const merged = { state: 'merged' } as const;
/** Linked by its address, and GitHub never showed it to tm8. */
export const neverRead = {
  fetchedAt: null, headSha: null, headRef: null, baseRef: null, ciStatus: null, mergeState: null, problem: 'not_found', checks: { passed: 0, failed: 0, running: 0 },
} as const;

export const ask = (n: number, some: Partial<WorkAsk> = {}): WorkAsk => ({
  id: id(3, n), entityId: id(4, n), entityKind: 'form', words: `Question ${n}?`, person: ME, at: back(40), toMerge: false, ...some,
});

export const session = (n: number, some: Partial<BoardSession> = {}): BoardSession => ({
  id: id(5, n), title: `Work ${n}`, teammate: { id: id(6, n), title: `Helper ${n}` }, model: 'claude-opus-5-5', agentTool: 'claude-code', project: null,
  status: 'running', statusSince: back(1), outcome: 'open', endedKind: null, startedAt: back(192), endedAt: null,
  task: null, tasks: 0, ask: null, asks: 0, pullRequests: [], pulls: 0, ...some,
});
export const withPull = (pr: WorkPullRequest): Partial<BoardSession> => ({ pullRequests: [pr], pulls: 1 });
export const finished = { status: 'exited', outcome: 'completed', endedKind: 'exited_clean', endedAt: back(120) } as const;
export const cutOff = { status: 'failed', endedKind: 'crashed', endedAt: back(30) } as const;

export const board = (sessions: BoardSession[], some: Partial<AgentsBoard> = {}): AgentsBoard => AgentsBoardSchema.parse({
  spaceId: SPACE, readAt: back(0), since: back(7 * 24 * 60), sessions, total: sessions.length, ended: sessions.filter((s) => s.endedAt !== null).length, ...some,
});

export const owner = (n: number, some: Partial<PullRequestSession> = {}): PullRequestSession => ({
  id: id(5, n), title: `Work ${n}`, teammate: { id: id(6, n), title: `Helper ${n}` }, running: false, endedAt: back(60), ...some,
});
export const row = (n: number, some: Partial<PullRequestRow> = {}): PullRequestRow => ({
  ...pull(n), session: owner(n), task: { id: id(7, n), title: `Task ${n}`, status: 'in_review' }, tasks: 1, settledAt: null, ...some,
});
export const list = (open: PullRequestRow[], settled: PullRequestRow[] = [], some: Partial<PullRequestList> = {}): PullRequestList => PullRequestListSchema.parse({
  spaceId: SPACE, readAt: back(0), since: back(14 * 24 * 60), open, openTotal: open.length, unread: [], unreadTotal: 0, settled, settledTotal: settled.length, ...some,
});

export const check = (name: string, some: Partial<PullRequestCheck> = {}): PullRequestCheck => ({
  name, result: 'passed', conclusion: 'success', url: `https://github.com/octo/widgets/runs/${name}`, startedAt: back(20), endedAt: back(16), ...some,
});
export const page = (pullRequest: PullRequestRow, some: Partial<PullRequestPage> = {}): PullRequestPage => PullRequestPageSchema.parse({
  readAt: back(0), pullRequest, commit: null, checks: [], threads: [], tasks: pullRequest.task ? [pullRequest.task] : [], sentBack: [], merge: null, ...some,
});

/** What GitHub has of one now: nothing was said about it, and it changes one file. */
export const talk = (some: Partial<Conversation> = {}): Conversation => PullRequestConversationSchema.parse({
  read: true, readAt: back(0), title: 'Change 1', url: 'https://github.com/octo/widgets/pull/1', author: 'mira', createdAt: back(180), state: 'open', text: 'Draws the map.',
  headRef: 'change-1', baseRef: 'main', headSha: HEAD, files: 1, additions: 2, deletions: 1,
  comments: { items: [], more: false }, reviews: { items: [], more: false }, threads: { items: [], more: false }, checks: { items: [], more: false }, ...some,
}) as Conversation;
export const file = (path: string, some: Partial<PullRequestFile> = {}): PullRequestFile => ({
  path, oldPath: null, status: 'modified', additions: 2, deletions: 1, noEdits: null,
  patch: '@@ -10,3 +10,4 @@ function draw() {\n   const gap = 1;\n-  line(old);\n+  line(first);\n+  line(second);\n   end();', ...some,
});
export const filesPage = (files: PullRequestFile[], page = 1, more = false) => PullRequestFilesSchema.parse({ read: true, page, files, more });
export const thread = (some: Partial<PullRequestLineThread> = {}): PullRequestLineThread => ({
  path: 'src/map.ts', side: 'new', line: 12, firstLine: 12, resolved: false, outdated: false, under: '+  line(second);',
  comments: [{ author: 'noor', text: 'Draw a **gap** as a gap.', at: back(50), url: 'https://github.com/octo/widgets/pull/1#r1' }], ...some,
});

/** A server that gives these answers. What it is not given it does not have. */
export function workPort(answers: Partial<Omit<WorkBoardPort, 'onMoved' | 'onStep' | 'onTalk'>>): WorkBoardPort & { move(): void } {
  const none = () => Promise.reject(Object.assign(new Error('no such operation'), { code: 'not_implemented' }));
  const listening = new Set<() => void>();
  return {
    board: none, pullRequests: none, pullRequest: none, conversation: none, files: none, find: none, doing: none, launched: none, inside: none, said: none, onStep: () => () => undefined, onTalk: () => () => undefined, ...answers,
    onMoved: (moved) => { listening.add(moved); return () => { listening.delete(moved); }; },
    move: () => listening.forEach((moved) => moved()),
  };
}
