/**
 * "BEFORE YOU RUN" AND THE RUN SAY THE SAME. The table before the start shows which tasks start together (`runGroups`). Later
 * the run decides one agent at a time (`decideRun`). Two pieces of code, so here they are held against each other: when all
 * goes well, for any plan and any number of agents, the turns of the run are the groups of the table.
 */
import { expect, it } from 'vitest';

import { decideRun, readRunPlan, runGroups, type RunFacts, type RunPlan } from '../src/index.js';
import { edge, part, planOf, task } from './fixtures/build-plan.js';
import { dice, type Dice } from './fixtures/dice.js';

const at = (minutes: number): string => new Date(Date.parse('2026-12-23T08:00:00.000Z') + minutes * 60_000).toISOString();

/** What a run does when every agent is done with its task after one turn, and a person merges at once. */
function turnsOf(plan: RunPlan, agents: number): { starts: string[]; waits: string[] }[] {
  const facts: RunFacts = {
    run: {
      id: 'run', craftId: 'craft', spaceId: 'space', name: 'Run 1', number: 1, mode: 'act', state: 'running', stateAt: at(0), stateBy: null,
      limits: { agents, tries: 3, hours: 3 }, projectId: 'project', baseRef: null, person: { id: 'olive', name: 'Olive' }, yours: [],
    },
    approvals: ([1, 2, 3] as const).map((approval) => ({ approval, state: 'approved', answeredAt: at(-1), pages: [] })),
    newPlan: false, elsewhere: 0, tries: [],
    tasks: plan.tasks.map((one) => ({
      id: one.key, taskId: one.key, plan: one, ownerKind: 'team_member', dropped: false, status: 'open', statusAt: at(0), said: null, pulls: [], extraTries: 0, again: null, others: 0,
    })),
  };
  const turns: { starts: string[]; waits: string[] }[] = [];
  for (let turn = 1; turn <= plan.tasks.length; turn += 1) {
    const decide = () => decideRun(facts, { now: new Date(at(turn)), room: 100, noRoom: null });
    const starts: string[] = [];
    let now = decide();
    for (; now.start; now = decide()) {
      starts.push(now.start.runTaskId);
      facts.tries.push({
        id: now.start.runTaskId, runTaskId: now.start.runTaskId, n: 1, hours: 3, startedAt: at(turn), ending: null, endingAt: null, warnedAt: null, broughtBack: 0,
        outcome: null, said: null, endedAt: null, session: null,
      });
    }
    if (starts.length === 0) break;
    turns.push({ starts, waits: now.waiting.filter((w) => w.for === 'slot').map((w) => w.runTaskId) });
    for (const one of facts.tries) if (one.outcome === null) Object.assign(one, { outcome: 'done', endedAt: at(turn + 0.5) });
    for (const one of facts.tasks) if (starts.includes(one.id)) Object.assign(one, { status: 'done', statusAt: at(turn + 0.5) });
    for (const build of facts.tasks.filter((t) => t.status === 'done' && t.plan.files.length > 0)) {
      const judged = facts.tasks.every((t) => t.plan.of !== build.id || t.status === 'done');
      build.pulls = [{ id: build.id, number: 1, state: judged ? 'merged' : 'open', branch: null, head: null }];
    }
  }
  return turns;
}

/** Up to six parts. Each needs some of those before it, or only their test, and they change files in a few folders. Some tasks only read. */
const anyPlan = (d: Dice): RunPlan => readRunPlan(planOf(...Array.from({ length: 1 + d.below(6) }, (_, i) => {
  const needs = Array.from({ length: i }, (_, j) => `p${j}`).filter(() => d.chance(0.35)).map((key) => (d.chance(0.2) ? `${key}-test` : key));
  if (d.chance(0.2)) return { nodes: [task(`p${i}`, `Part ${i}`), task(`p${i}-test`, `After part ${i}`)], edges: [edge(`p${i}-test`, 'depends_on', `p${i}`), ...needs.map((need) => edge(`p${i}`, 'depends_on', need))] };
  const made = part(`p${i}`, `Part ${i}`, needs, { files: [d.one(['src/', 'src/a/', 'src/b/', 'docs/', `own/${i}/`, `own/${i}/`])] });
  return d.chance(0.3) ? { ...made, edges: [...made.edges, edge(`p${i}-review`, 'depends_on', `p${i}-test`)] } : made;
})));

it('for any plan and any number of agents', () => {
  for (let seed = 1; seed <= 150; seed += 1) {
    const d = dice(seed);
    const plan = anyPlan(d);
    for (const agents of [1, 2, 3, 12]) {
      expect(turnsOf(plan, agents), `seed ${seed}, ${agents} agents`).toEqual(runGroups(plan, agents).map(({ starts, waits }) => ({ starts, waits })));
    }
  }
});
