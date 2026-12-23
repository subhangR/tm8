/**
 * MADE-UP RUNS. In each of them agents crash, finish, ask and fall silent, people press buttons, push commits and open
 * sessions at any time, and the plan, the approvals, the limits and the machine change. After every step nothing may be
 * broken that a run promises. Then a good day begins: agents finish, people do what they are asked for, and nothing else. On
 * such a day every run has to come to its end, or it waited for something that nobody was told.
 */
import { expect, it } from 'vitest';

import { decideRun, type RunDecision, type RunFacts, type RunMoment, type RunPullFacts, type RunStart, type RunTaskFacts, type RunTryFacts } from '../src/index.js';
import { dice, type Dice } from './fixtures/dice.js';
import { APPROVED, RUN, at, build, now, oneTry, pull, session, task } from './fixtures/run-facts.js';

const isOpen = (p: RunPullFacts): boolean => p.state === 'open' || p.state === 'draft';

/**
 * Some builds with their tests and reviews, and tasks that only read. Each needs some of those before it, some share files, and
 * some are a person's. The test of one may need another part too, also a later one, as long as they do not wait for each other
 * in a ring.
 */
function anyPlan(d: Dice): RunTaskFacts[] {
  const parts = Array.from({ length: 1 + d.below(5) }, (_, i) => i);
  const needs = parts.map((i) => parts.filter((j) => j < i && d.chance(0.4)));
  const testNeeds = parts.map((): number[] => []);
  const waitsFor = (i: number, j: number): boolean => [...needs[i]!, ...testNeeds[i]!].some((k) => k === j || waitsFor(k, j));
  for (const i of parts) for (const j of parts) if (i !== j && d.chance(0.15) && !waitsFor(j, i)) testNeeds[i]!.push(j);
  const chain = (i: number): number => 1 + Math.max(0, ...parts.filter((j) => [...needs[j]!, ...testNeeds[j]!].includes(i)).map(chain));
  return parts.flatMap((i) => {
    const [one, test, review] = build(`p${i}`, { needs: needs[i]!.map((j) => `p${j}`), files: [`src/${d.below(3)}/`], chain: chain(i), title: 'A very long title 🚀'.repeat(20) },
      { ownerKind: d.chance(0.2) ? 'member' : 'team_member' }) as [RunTaskFacts, RunTaskFacts, RunTaskFacts];
    if (d.chance(0.2)) return [{ ...one, plan: { ...one.plan, files: [] } }];
    return [one, { ...test, plan: { ...test.plan, needs: testNeeds[i]!.map((j) => `p${j}`) } }, ...(d.chance(0.8) ? [review] : [])];
  });
}

/** A made-up run that does what is decided, the way the doors of the database do it. */
class World {
  minutes = 0;
  readonly tasks: RunTaskFacts[];
  tries: RunTryFacts[] = [];
  run: RunFacts['run'];
  approvals = APPROVED;
  elsewhere = 0;
  noRoom: RunMoment['noRoom'] = null;
  private commits = 0;

  constructor(readonly d: Dice) {
    this.tasks = anyPlan(d);
    this.run = { ...RUN, limits: { agents: 1 + d.below(4), tries: 1 + d.below(3), hours: 1 + d.below(3) } };
  }

  readonly facts = (): RunFacts => structuredClone({ run: this.run, approvals: this.approvals, newPlan: false, elsewhere: this.elsewhere, tasks: this.tasks, tries: this.tries });
  readonly moment = (): RunMoment => ({ now: now(this.minutes), room: 6, noRoom: this.noRoom });

  /** Minutes. */
  private readonly ago = (then: string): number => (Date.parse(at(this.minutes)) - Date.parse(then)) / 60_000;
  private readonly open = (): RunTryFacts[] => this.tries.filter((t) => t.outcome === null);
  private readonly task = (id: string): RunTaskFacts => this.tasks.find((t) => t.id === id)!;
  private readonly triesOn = (id: string): RunTryFacts[] => this.tries.filter((t) => t.runTaskId === id);
  private readonly lastDone = (id: string): RunTryFacts | undefined => this.triesOn(id).reverse().find((t) => t.outcome === 'done' || t.outcome === 'handed_over');
  /** What the plan has now under this key: the task itself, its test and its review. */
  private readonly part = (key: string): RunTaskFacts[] => this.tasks.filter((t) => !t.dropped && (t.plan.key === key || t.plan.of === key));
  /** The keys of all that this build, its test or its review waits for, however far back. */
  private readonly behind = (key: string): string[] => this.part(key).flatMap((t) => t.plan.needs).flatMap((need) => [need, ...this.behind(need)]);
  private readonly move = (t: RunTaskFacts, status: RunTaskFacts['status'], byHand = false): void => { Object.assign(t, { status, statusAt: at(this.minutes), takenAt: byHand ? at(this.minutes) : null }); };
  private readonly gone = (t: RunTryFacts, kind = 'crashed'): void => {
    if (t.session?.process === 'alive') Object.assign(t.session, { process: 'ended', endedAt: at(this.minutes), endedKind: kind, endedReason: `It ended: ${kind}.`, quietSince: null, writesSince: null, comeBack: null });
  };
  private readonly closed = (t: RunTryFacts, outcome: 'completed' | 'stopped'): void => { if (t.session!.outcome === 'open') Object.assign(t.session!, { outcome, outcomeAt: at(this.minutes) }); };
  /** One more commit. */
  private readonly push = (p: RunPullFacts, readAt: string | null = at(this.minutes)): void => { Object.assign(p, { head: `c0mm1t${(this.commits += 1)}`, readAt }); };

  /** One tick of the controller. What it decided, after it was done. */
  tick(): RunDecision {
    const d = decideRun(this.facts(), this.moment());
    const tryOf = (id: string | null) => this.tries.find((t) => t.id === id)!;
    for (const s of d.settle) {
      const t = tryOf(s.tryId);
      if (s.close) { t.ending = s.close; this.closed(t, 'stopped'); }
      expect(t.session?.process).not.toBe('alive'); // nobody forgets an agent that lives
      Object.assign(t, { outcome: s.outcome, said: s.said, endedAt: at(this.minutes) });
    }
    for (const e of d.end) {
      const t = tryOf(e.tryId);
      const { answeredAt, resumedAt, outcome } = t.session!;
      // Nobody is ended for their time or their task right after a person gave an answer, or resumed them.
      if (t.ending === null && outcome === 'open' && (e.ending === 'time' || e.ending === 'done')) expect([answeredAt, resumedAt].filter((x) => x !== null && this.ago(x) < 1)).toEqual([]);
      Object.assign(t, { ending: e.ending, endingAt: at(this.minutes) });
      if (e.ending !== 'stop') this.closed(t, 'stopped');
      this.gone(t, 'stopped_by_operator');
    }
    for (const w of d.tell) {
      const t = tryOf(w.tryId);
      expect(this.ago(t.session!.writesSince!)).not.toBeLessThan(1); // never into a terminal that may be asking
      if (w.about === 'time') t.warnedAt = at(this.minutes);
    }
    for (const b of d.bringBack) {
      const t = tryOf(b.tryId);
      Object.assign(t, { broughtBack: t.broughtBack + (t.ending === 'stop' ? 0 : 1), ending: null });
      t.session!.comeBack = 'waiting';
    }
    for (const a of d.asks) if (a.about === 'merge') this.mayBeMerged(a.runTaskId!, a.commit);
    if (d.start) this.claim(d.start);
    return d;
  }

  /** What `claim_run_try` holds, whoever asks, and more that a run promises. */
  private claim({ runTaskId, n, commit }: RunStart): void {
    const on = this.task(runTaskId);
    const own = this.triesOn(runTaskId);
    const allowed = this.run.limits.tries + on.extraTries;
    const count = (...outcomes: RunTryFacts['outcome'][]): number => own.filter((t) => outcomes.includes(t.outcome)).length;
    expect(this.run.state).toBe('running');
    expect(n).toBe(own.length + 1);
    expect(own.filter((t) => t.outcome === null || t.session?.process === 'alive')).toEqual([]); // never two on a task
    expect(this.open().length).toBeLessThan(this.run.limits.agents);
    expect(this.open().length + this.elsewhere).toBeLessThan(6);
    expect([on.takenAt, on.others]).toEqual([null, 0]);
    // "Try again" is good for one more, also when somebody lowers the limit after it. What is done is done once more only when a
    // commit followed, whatever it took to get there, and as often as a task may be tried.
    const again = on.again !== null && on.again.at > own.at(-1)!.endedAt!;
    if (!again) expect(on.status === 'done' ? count('done') : count('gave_back', 'lost')).toBeLessThan(allowed);

    const { files: [folder], needs, of } = on.plan;
    // Two that change the same files never run together, whoever is on the other one, and what is behind it has landed.
    const agents = new Set(this.open().map((t) => t.runTaskId));
    const people = (t: RunTaskFacts): boolean => (t.others > 0 || t.takenAt !== null) && (t.dropped || t.plan.of !== null || !this.landed(t.plan.key));
    if (folder) expect(this.tasks.filter((t) => t !== on && (agents.has(t.id) || people(t))).map((t) => t.plan.files[0])).not.toContain(folder);
    const before = of ? [...needs, ...this.part(of)[0]!.plan.needs] : needs;
    expect(before.flatMap((key) => [key, ...this.behind(key)]).filter((key) => !this.landed(key))).toEqual([]);
    if (of) {
      const [build] = this.part(of) as [RunTaskFacts];
      expect([build.status, build.others, this.triesOn(build.id).some((t) => t.outcome === null)]).toEqual(['done', 0, false]);
      expect(commit).toBe(this.pullOf(build)!.head);
    }
    if (on.status === 'done') expect(this.lastDone(runTaskId)!.commit).not.toBe(commit);
    this.move(on, 'working');
    const agent = session({ id: `${runTaskId}-session-${n}`, writesSince: at(this.minutes) });
    this.tries.push(oneTry(runTaskId, { n, commit, hours: this.run.limits.hours, startedAt: at(this.minutes), session: this.d.chance(0.9) ? agent : null })); // null: tm8 went down
  }

  /** The newest one that is open, or else that was merged with the last work in it. */
  private readonly pullOf = (t: RunTaskFacts): RunPullFacts | undefined => {
    const began = this.lastDone(t.id)?.startedAt ?? '';
    return t.pulls.filter(isOpen).at(-1) ?? t.pulls.filter((p) => p.state === 'merged' && p.stateAt! > began).at(-1);
  };
  /** Every agent that had the last word on it judged this commit. What people judged themselves counts for any. */
  private readonly judged = (key: string, commit: string | null): boolean => this.part(key).every((t) => {
    const last = this.triesOn(t.id).at(-1);
    return t.status === 'done' && (t.plan.of !== key || last === undefined || last !== this.lastDone(t.id) || last.commit === commit);
  });
  private mayBeMerged(id: string, commit: string | null): void {
    const { plan: { key }, others } = this.task(id);
    expect([this.judged(key, commit), others, this.pullOf(this.task(id))]).toMatchObject([true, 0, { state: 'open', head: commit }]);
  }
  private landed(key: string): boolean {
    const [on] = this.part(key) as [RunTaskFacts];
    return (on.plan.files.length === 0 || this.pullOf(on)?.state === 'merged') && this.judged(key, this.pullOf(on)?.head ?? null);
  }

  /** The agents work well, the people do what they are asked for, and the server lives. */
  goodDay(d: RunDecision): void {
    if (this.run.state !== 'running' || d.hold) Object.assign(this.run, { state: 'running', stateAt: at(this.minutes), person: RUN.person });
    this.approvals = APPROVED;
    this.elsewhere = 0;
    this.noRoom = null;
    for (const t of this.tasks) {
      // Whoever works on something by hand finishes it. One that is left open on a part that has landed stays: nobody waits for it.
      if (t.takenAt !== null) this.done(t);
      if (t.others > 0 && !(t.plan.of === null && !t.dropped && t.status === 'done' && this.landed(t.plan.key))) t.others = 0;
    }
    for (const t of this.open()) this.finish(t);
    this.answer(d, 1);
  }

  private finish(t: RunTryFacts): void {
    if (t.session?.comeBack === 'waiting') Object.assign(t.session, { process: 'alive', comeBack: null, backAt: at(this.minutes), writesSince: at(this.minutes) });
    if (t.session?.process === 'unknown') t.session.process = 'alive';
    if (t.session?.process !== 'alive') return;
    if (t.session.outcome === 'open') this.done(this.task(t.runTaskId));
    this.closed(t, 'completed');
    this.gone(t, 'exited_clean');
  }

  /** Done, with its last commit in a pull request. tm8 has read that already, or only what was there before it, or nothing. */
  private done(on: RunTaskFacts, raised = true): void {
    this.move(on, 'done');
    if (on.plan.files.length === 0) return;
    if (raised && !on.pulls.some(isOpen)) on.pulls.push(pull(this.d.one(['open', 'open', 'draft']), 100 + on.pulls.length, { stateAt: at(this.minutes) }));
    for (const p of on.pulls) if (isOpen(p)) this.push(p, this.d.one([at(this.minutes + 0.1), at(this.minutes - 1), null]));
  }
  private readonly change = (p: RunPullFacts, state: RunPullFacts['state']): void => { Object.assign(p, { state, stateAt: at(this.minutes) }); };

  /** People do what they are asked for, all of it or a part. */
  private answer(d: RunDecision, share: number): void {
    for (const { about, runTaskId, pullId, commit } of d.asks.filter(() => this.d.chance(share))) {
      const on = runTaskId === null ? null : this.task(runTaskId);
      const asked = on?.pulls.find((p) => p.id === pullId);
      if (about === 'merge' && asked!.head === commit) this.change(asked!, 'merged'); // 474 refuses another commit
      if (about === 'draft') for (const p of on!.pulls) if (p.state === 'draft') this.change(p, 'open');
      if (about === 'no_pull') { if (this.d.chance(0.5)) this.done(on!); else this.again(on!.id); }
      if (about === 'tries' && on!.status === 'done') this.again(on!.id);
      if (about === 'stuck') for (const t of this.tasks) if (t.status === 'cancelled') this.move(t, 'open');
    }
    for (const w of d.waiting.filter((x) => x.for === 'you' && this.d.chance(share))) {
      if (this.task(w.runTaskId).ownerKind === 'member') this.done(this.task(w.runTaskId));
      else this.again(w.runTaskId);
    }
  }

  /** `run_task_again`: the task, its test and its review. */
  private again(runTaskId: string): void {
    // Somebody blocked it by hand before an agent was on it. That is undone by hand too.
    if (this.triesOn(runTaskId).length === 0) this.move(this.task(runTaskId), 'open');
    const all = this.part(this.task(runTaskId).plan.key);
    if (this.open().some((t) => all.some((x) => x.id === t.runTaskId))) return;
    for (const t of all) {
      const own = this.triesOn(t.id);
      if (own.length === 0) continue;
      this.move(t, 'open');
      t.again = { at: at(this.minutes + 0.1), note: 'Again.' };
      if (own.filter((x) => x.outcome === 'gave_back' || x.outcome === 'lost').length >= this.run.limits.tries + t.extraTries) t.extraTries += 1;
    }
  }

  /** The plan was approved in other words: one build is dropped with its test and its review, and made anew. */
  private inOtherWords(): void {
    for (const old of this.part(this.d.one(this.tasks.filter((t) => !t.dropped && t.plan.of === null)).plan.key)) {
      old.dropped = true;
      if (old.status !== 'done') this.move(old, 'cancelled');
      this.tasks.push(task(old.plan.key, old.plan, { id: `${old.id}'`, ownerKind: old.ownerKind, statusAt: at(this.minutes) }));
    }
  }

  /** Anything at all. */
  badDay(d: RunDecision): void {
    const { d: dice } = this;
    for (const t of this.open()) {
      const s = t.session;
      if (s === null) continue;
      const on = this.task(t.runTaskId);
      if (s.comeBack === 'waiting' && dice.chance(0.5)) {
        if (dice.chance(0.7)) Object.assign(s, { process: 'alive', comeBack: null, backAt: at(this.minutes), writesSince: at(this.minutes) });
        else Object.assign(s, { comeBack: 'not_back', comeBackSays: 'Its folder is gone.' });
      }
      if (s.process === 'unknown') s.process = 'alive';
      if (s.process === 'ended' && s.outcome === 'open' && dice.chance(0.1)) Object.assign(s, { process: 'alive', comeBack: null, resumedAt: at(this.minutes), writesSince: at(this.minutes) });
      if (s.process !== 'alive') continue;
      switch (dice.below(15)) {
        case 0: this.finish(t); break;
        case 1: this.gone(t, dice.one(['crashed', 'out_of_memory', 'credential_revoked', 'exited_clean'])); break;
        case 2: this.move(on, 'blocked'); on.said = 'I need a key. 🔑'.repeat(20); this.closed(t, 'completed'); break;
        case 3: this.closed(t, 'completed'); break;
        case 4: this.move(on, 'in_review'); if (dice.chance(0.5)) this.closed(t, 'completed'); break;
        case 5: this.closed(t, 'stopped'); this.gone(t, 'stopped_by_operator'); break;
        case 6: Object.assign(s, { quietSince: at(this.minutes), writesSince: null, askedAt: dice.chance(0.5) ? at(this.minutes) : null }); break;
        case 7: Object.assign(s, { quietSince: null, writesSince: at(this.minutes) }); break;
        case 8: s.answeredAt = s.askedAt && at(this.minutes); s.askedAt = null; break;
        case 9: this.gone(t); s.began = dice.chance(0.5); break;
        case 10: s.process = 'unknown'; break;
        case 11: this.done(on, dice.chance(0.5)); this.closed(t, 'completed'); break;
        case 12: this.move(on, 'blocked'); on.said = 'I need a key.'; Object.assign(s, { quietSince: at(this.minutes), writesSince: null, askedAt: dice.chance(0.5) ? at(this.minutes) : s.askedAt }); break;
        default: break;
      }
    }
    this.answer(d, 0.3);
    const any = dice.one(this.tasks);
    switch (dice.below(14)) {
      case 0: Object.assign(this.run, { state: dice.one(['paused', 'stopped', 'running', 'running', 'running', 'running']), stateAt: at(this.minutes) }); break;
      case 1: this.run.person = dice.chance(0.9) ? RUN.person : null; break;
      case 2: this.approvals = APPROVED.map((a) => (dice.chance(0.05) ? { ...a, state: 'changed' } : a)); break;
      case 3: this.elsewhere = dice.below(7); break;
      case 4: this.noRoom = dice.chance(0.3) ? { says: 'This server is busy.', lasting: dice.chance(0.5), since: at(this.minutes) } : null; break;
      case 5: this.run.limits = { agents: 1 + dice.below(4), tries: 1 + dice.below(4), hours: 1 + dice.below(4) }; break;
      case 6: this.move(any, dice.one(['cancelled', 'open', 'blocked'])); break;
      case 7: any.others = dice.below(2); break;
      case 8: this.inOtherWords(); break;
      case 9: if (this.triesOn(any.id).every((t) => t.outcome !== null) && !any.dropped) this.move(any, 'working', true); break;
      case 10: for (const p of this.tasks.flatMap((t) => t.pulls)) if (isOpen(p) && dice.chance(0.5)) this.push(p, at(this.minutes - 3)); break;
      case 11: for (const p of any.pulls) if (isOpen(p)) this.change(p, dice.one(['merged', 'closed'])); break;
      default: break;
    }
  }
}

it('never breaks a promise, and comes to its end when things go well', { timeout: 60_000 }, () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const d = dice(seed);
    const w = new World(d);
    const calm = d.one([0, 0.3, 0.6, 0.9]); // with good moments in between it gets further
    for (let step = 0; step < 60; step += 1) {
      w.minutes += d.one([0.2, 1, 5, 20, 90]);
      const [f, moment] = [w.facts(), w.moment()];
      const decision = w.tick(); // holds what the doors hold
      if (decision.hold || moment.noRoom) expect(decision.start).toBeNull();
      const { asks, settle, end, waiting, hold, start } = decision;
      const words = [...asks.map((a) => a.says), ...settle.map((s) => s.said), ...end.map((e) => e.says), ...waiting.map((x) => x.says), hold?.says, start?.why];
      expect(words.filter((x) => x === '' || (x && x.length > 500))).toEqual([]); // what a request takes
      // One question for each task. And nobody waits in silence: whoever has no reason yet starts now or in the next ticks.
      const about = asks.flatMap((a) => a.runTaskId ?? []);
      expect(new Set(about).size).toBe(about.length);
      const working = new Set(f.tries.filter((t) => t.outcome === null).map((t) => t.runTaskId));
      const silent = f.tasks.filter((t) => !t.dropped && t.status !== 'done' && t.status !== 'cancelled' && !working.has(t.id) && !waiting.some((x) => x.runTaskId === t.id));
      if (silent.length > 0) expect(start).not.toBeNull();
      // The same facts in another order are the same facts.
      expect(decideRun({ ...f, approvals: d.shuffled(f.approvals), tasks: d.shuffled(f.tasks), tries: d.shuffled(f.tries) }, moment)).toEqual(decision);
      // Nobody is asked about what passes by itself. A silent agent is the exception: its time runs out.
      const later = decideRun(f, { ...moment, now: now(w.minutes + 10) });
      expect(asks.filter((a) => a.about !== 'quiet' && !later.asks.some((b) => b.about === a.about && b.runTaskId === a.runTaskId))).toEqual([]);
      if (d.chance(calm)) w.goodDay(decision); else w.badDay(decision);
    }
    let last = w.tick();
    const ended = () => last.asks.map((a) => a.about).includes('accept');
    for (let step = 0; step < 400 && !ended(); step += 1) {
      w.goodDay(last);
      w.minutes += 2;
      last = w.tick();
    }
    expect(last.asks.map((a) => a.about), `seed ${seed}`).toEqual(['accept']);
  }
});
