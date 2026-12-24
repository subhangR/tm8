/** Made-up facts of a run, for its tests: `run-decide.test.ts` holds them against the rules, `run-walk.test.ts` lets whole runs happen. */
import type { RunFacts, RunPlanTask, RunPullFacts, RunSessionFacts, RunTaskFacts, RunTryFacts, RunTryOutcome } from '../../src/index.js';

const EIGHT = Date.parse('2026-12-23T08:00:00.000Z');
/** So many minutes after eight, when every run here was started. */
export const at = (minutes: number): string => new Date(EIGHT + minutes * 60_000).toISOString();
export const now = (minutes: number): Date => new Date(EIGHT + minutes * 60_000);

export const RUN: RunFacts['run'] = {
  id: 'run', craftId: 'craft', spaceId: 'space', name: 'Run 1', number: 1, mode: 'act', state: 'running', stateAt: at(0), stateBy: 'olive',
  limits: { agents: 4, tries: 3, hours: 3 }, projectId: 'project', baseRef: null, person: { id: 'olive', name: 'Olive' }, yours: [],
};
export const APPROVED: RunFacts['approvals'] = ([1, 2, 3] as const).map((approval) => ({ approval, state: 'approved', answeredAt: at(-10 + approval), pages: [] }));

export const task = (key: string, plan: Partial<RunPlanTask> = {}, more: Partial<RunTaskFacts> = {}): RunTaskFacts => ({
  id: key, taskId: `task-${key}`,
  plan: {
    key, title: key, hint: null, step: 'build', owner: 'tm-backend', files: [], done: [{ says: 'It works', run: 'pnpm test' }], of: null, needs: [], notes: [],
    chain: 1, model: null, effort: null, ...plan,
  },
  ownerKind: 'team_member', dropped: false, status: 'open', statusAt: at(0), takenAt: null, said: null, pulls: [], extraTries: 0, again: null, others: 0, ...more,
});
/** At work since eight, unless it says something else. */
export const session = (more: Partial<RunSessionFacts> = {}): RunSessionFacts => ({
  id: 'session', process: 'alive', began: true, outcome: 'open', outcomeAt: null, endedKind: null, endedReason: null, endedAt: null, quietSince: null, writesSince: at(0),
  comeBack: null, comeBackSays: null, backAt: null, resumedAt: null, askedAt: null, answeredAt: null, folder: null, ...more,
});
export const GONE = { process: 'ended', writesSince: null, endedAt: at(50), endedKind: 'crashed', endedReason: 'It crashed.' } as const;
/** It said that its work is done, and its process closed after that. */
export const FINISHED = { ...GONE, outcome: 'completed', outcomeAt: at(50), endedKind: 'exited_clean', endedReason: null } as const;
export const silent = (minutes: number) => ({ quietSince: at(minutes), writesSince: null });

export const oneTry = (runTaskId: string, more: Partial<RunTryFacts> = {}): RunTryFacts => {
  const n = more.n ?? 1;
  return {
    id: `${runTaskId}/${n}`, runTaskId, n, commit: null, hours: 3, startedAt: at(0), ending: null, endingAt: null, warnedAt: null, broughtBack: 0,
    outcome: null, said: null, endedAt: null, session: session({ id: `${runTaskId}-session-${n}` }), ...more,
  };
};
export const over = (runTaskId: string, outcome: RunTryOutcome, ended: number, more: Partial<RunTryFacts> = {}): RunTryFacts =>
  oneTry(runTaskId, { outcome, endedAt: at(ended), said: `It ended ${outcome}.`, ...more });

export type Made = Partial<Omit<RunFacts, 'run' | 'tasks' | 'tries'>> & { run?: Partial<RunFacts['run']> };
export const facts = (tasks: RunTaskFacts[], tries: RunTryFacts[] = [], { run, ...more }: Made = {}): RunFacts => ({
  run: { ...RUN, ...run }, approvals: APPROVED, newPlan: false, elsewhere: 0, tasks, tries, ...more,
});

export const DONE = { status: 'done', statusAt: at(40) } as const;
/** Read, and merged if it is that, after everything that ends before 55 minutes past eight. */
export const pull = (state: RunPullFacts['state'], number = 12, more: Partial<RunPullFacts> = {}): RunPullFacts =>
  ({ id: `pull-${number}`, number, state, stateAt: at(55), branch: `branch-${number}`, head: `head-${number}`, readAt: at(55), ...more });
/** A build with its test and its review, as every plan has them. `chain` as `readRunPlan` gives it. */
export const build = (key: string, plan: Partial<RunPlanTask> = {}, more: Partial<RunTaskFacts> = {}, judged: Partial<RunTaskFacts> = {}): RunTaskFacts[] => {
  const chain = plan.chain ?? 2;
  return [
    task(key, { files: [`src/${key}/`], ...plan, chain }, more),
    task(`${key}-test`, { step: 'test', of: key, owner: 'tm-tester', chain }, judged),
    task(`${key}-review`, { step: 'pr', of: key, owner: 'tm-reviewer', chain }, judged),
  ];
};
export const landed = (key: string, plan: Partial<RunPlanTask> = {}): RunTaskFacts[] => build(key, plan, { ...DONE, pulls: [pull('merged')] }, DONE);
