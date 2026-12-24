/**
 * "BEFORE YOU RUN" AND THE RUN SAY THE SAME. The table before the start shows which tasks start together (`runGroups`). Later
 * the run decides one agent at a time (`decideRun`). Two pieces of code, so here they are held against each other: when all
 * goes well, for any plan and any number of agents, the turns of the run are the groups of the table.
 */
import { expect, it } from 'vitest';

import { decideRun, readRunPlan, runGroups, type RunPlan } from '../src/index.js';
import { edge, part, planOf, task } from './fixtures/build-plan.js';
import { dice, type Dice } from './fixtures/dice.js';
import { at, facts, now, oneTry, pull, task as taskFacts } from './fixtures/run-facts.js';

/** What a run does when every agent is done with its task after one turn, and a person merges at once. */
function turnsOf(plan: RunPlan, agents: number): { starts: string[]; waits: string[] }[] {
  const f = facts(plan.tasks.map((one) => ({ ...taskFacts(one.key), plan: one })), [], { run: { limits: { agents, tries: 3, hours: 3 } } });
  const turns: { starts: string[]; waits: string[] }[] = [];
  for (let turn = 1; turn <= plan.tasks.length; turn += 1) {
    const decide = () => decideRun(f, { now: now(turn), room: 100, noRoom: null });
    const starts: string[] = [];
    let d = decide();
    for (; d.start; d = decide()) {
      starts.push(d.start.runTaskId);
      f.tries.push(oneTry(d.start.runTaskId, { commit: d.start.commit, startedAt: at(turn), session: null }));
    }
    if (starts.length === 0) break;
    turns.push({ starts, waits: d.waiting.filter((w) => w.for === 'slot').map((w) => w.runTaskId) });
    for (const one of f.tries) if (one.outcome === null) Object.assign(one, { outcome: 'done', endedAt: at(turn + 0.5) });
    for (const one of f.tasks) if (starts.includes(one.id)) Object.assign(one, { status: 'done', statusAt: at(turn + 0.5) });
    for (const build of f.tasks.filter((t) => t.status === 'done' && t.plan.files.length > 0)) {
      const judged = f.tasks.every((t) => t.plan.of !== build.id || t.status === 'done');
      build.pulls = [pull(judged ? 'merged' : 'open', 1, { head: `of ${build.id}`, stateAt: at(turn + 0.6), readAt: at(turn + 0.6) })];
    }
  }
  return turns;
}

/**
 * Up to six parts that change files in a few folders. Each needs some of those before it, or only their test, and its own test
 * or review may wait for any other part. Some tasks only read.
 */
const anyPlan = (d: Dice): RunPlan => {
  const ids = Array.from({ length: 1 + d.below(6) }, (_, i) => `p${i}`);
  return readRunPlan(planOf(...ids.map((id, i) => {
    const needs = ids.slice(0, i).filter(() => d.chance(0.35)).map((key) => (d.chance(0.2) ? `${key}-test` : key));
    if (d.chance(0.2)) return { nodes: [task(id, id), task(`${id}-test`, `After ${id}`)], edges: [edge(`${id}-test`, 'depends_on', id), ...needs.map((need) => edge(id, 'depends_on', need))] };
    const made = part(id, id, needs, { files: [d.one(['src/', 'src/a/', 'src/b/', 'docs/', `own/${i}/`, `own/${i}/`])] });
    const more = ids.filter((other) => other !== id && d.chance(0.15)).map((other) => edge(d.one([`${id}-test`, `${id}-review`]), 'depends_on', other));
    return { ...made, edges: [...made.edges, ...more, ...(d.chance(0.3) ? [edge(`${id}-review`, 'depends_on', `${id}-test`)] : [])] };
  })));
};

it('for any plan and any number of agents', () => {
  let ran = 0;
  for (let seed = 1; seed <= 400; seed += 1) {
    const plan = anyPlan(dice(seed));
    if (plan.problems.length > 0) continue; // some wait for each other, and such a plan does not run
    ran += 1;
    for (const agents of [1, 2, 3, 12]) {
      expect(turnsOf(plan, agents), `seed ${seed}, ${agents} agents`).toEqual(runGroups(plan, agents).groups.map(({ starts, waits }) => ({ starts, waits })));
    }
  }
  expect(ran).toBeGreaterThan(100);
});
