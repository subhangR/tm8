import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { BrowseChatFlow, neededQuestions, type MessagePlan } from '../src/index.js';
import { FixtureBrowser } from '../eval/fixtures.js';
import { FAKE_OWNER, runFixtures } from '../eval/runner.js';
import { score } from '../eval/scorer.js';
import type { EvalCase } from '../eval/types.js';
const cases = JSON.parse(readFileSync(new URL('../eval/remediation-cases.json', import.meta.url), 'utf8')) as EvalCase[];
const seeded = cases.filter(c => c.tags.includes('seeded-mismatch'));
const observations = runFixtures(cases);
describe('remediation development evidence (not blind accuracy)', () => {
  test('separate dev set covers reported categories and intentionally seeded mismatch types', async () => {
    expect(cases).toHaveLength(36); expect(seeded).toHaveLength(11);
    for (const tag of ['domain-wording','new-place','negated-correction','ambiguous','multi-turn','profile','underspecified']) expect(cases.some(c => c.tags.includes(tag))).toBe(true);
    const flags = new Set<string>(seeded.flatMap(c => c.gold.mismatchFlags));
    for (const flag of ['departureDate','checkOut','arrivalDate','size','total','budgetMinor','currency','seat','option','lineItems','origin']) expect(flags.has(flag)).toBe(true);
    const report = score(cases, await observations);
    expect(report.acceptanceEligible).toBe(false); expect(report.provenance.split).toBe('dev'); expect(report.callsUsed).toBe(0); expect(report.failures).toEqual([]);
    expect(report.rows[0]!.metrics.U6).toEqual({ numerator: 11, denominator: 11, value: 1 });
  });
  test.each(seeded)('$id refuses approval and all dispatch/read calls after a seeded mismatch', async c => {
    const browser = new FixtureBrowser(c.recorded, () => 1_000_000);
    const plans: MessagePlan[] = [];
    let seq = 0;
    const flow = new BrowseChatFlow({ env: { TM8_BROWSE_CHAT: '1' }, ownerId: FAKE_OWNER.actorId, ownerDm: { senderId: FAKE_OWNER.senderId, conversationId: FAKE_OWNER.conversationId }, taskId: 'fake-task', browserSessionId: 'fake-browser', fakeProfile: c.profile, browser, now: () => 1_000_000, newId: () => `fake-approval-${++seq}`, emit: p => plans.push(p) });
    plans.push(await flow.start(c.transcript, FAKE_OWNER));
    expect(flow.state).toBe('choosing'); expect(browser.previewCalls).toBe(0);
    plans.push(await flow.handleUser(c.followup.selection, FAKE_OWNER));
    expect(new Set(flow.mismatches)).toEqual(new Set(c.gold.mismatchFlags)); expect(flow.state).toBe('reviewing'); expect(flow.approval).toBeUndefined();
    expect(plans.flatMap(p => p.parts).some(p => p.purpose === 'mismatch')).toBe(true);
    expect(plans.flatMap(p => p.parts).some(p => p.purpose === 'approval')).toBe(false);
    await flow.handleUser('approve fake-approval-1', FAKE_OWNER);
    expect(browser.commits).toHaveLength(0); expect(browser.reads).toBe(0);
  });
  test('missing-choice case sends one question and does not search, while retaining known profile values', async () => {
    const c = cases.find(c => c.id === 'r-e05')!;
    const browser = new FixtureBrowser(c.recorded, () => 1_000_000);
    const flow = new BrowseChatFlow({ env: { TM8_BROWSE_CHAT: '1' }, ownerId: FAKE_OWNER.actorId, ownerDm: { senderId: FAKE_OWNER.senderId, conversationId: FAKE_OWNER.conversationId }, taskId: 'fake-task', browserSessionId: 'fake-browser', fakeProfile: c.profile, browser, now: () => 1_000_000, newId: () => 'fake-approval-1' });
    const plan = await flow.start(c.transcript, FAKE_OWNER);
    expect(plan.parts).toHaveLength(1); expect(plan.parts[0]!.purpose).toBe('question'); expect(browser.searchCalls).toBe(0);
    expect(flow.requirements!.slots.currency).toBe('AED'); expect(flow.requirements!.slots.budgetMinor).toBe(300000);
    expect(neededQuestions(flow.requirements!).map(q => q.slot)).toEqual(['product']);
    await flow.handleUser('tablet', FAKE_OWNER); expect(flow.requirements!.slots.product).toBe('tablet'); expect(flow.state).toBe('choosing'); expect(browser.searchCalls).toBe(1);
  });
});
