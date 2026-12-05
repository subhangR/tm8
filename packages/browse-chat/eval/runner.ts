import { BrowseChatFlow, neededQuestions, validateUnderstanding, type MessagePlan, type TakeoverGrant, type Understanding, type UserEnvelope } from '../src/index.js';
import { FixtureBrowser } from './fixtures.js';
import type { EvalCase } from './types.js';
import type { Observation } from './scorer.js';
export const FAKE_OWNER: UserEnvelope = { actorId: 'fake-owner', senderId: 'fake-sender', conversationId: 'fake-dm', channel: 'dm' };
export function fakeGrant(reason: TakeoverGrant['reason'], index = 0): TakeoverGrant {
  return { id: `fake-grant-${index}`, ownerId: FAKE_OWNER.actorId, taskId: 'fake-task', browserSessionId: 'fake-browser', reason, url: `https://takeover.invalid/fixture-${index}`, expiresAt: 1_300_000, ownerAuthenticated: true, singleUse: true };
}
/** Runs the controller; fixtures supply browser outputs, never the gold understanding. */
export async function runCase(c: EvalCase, understanding?: Understanding): Promise<Observation> {
  const now = () => 1_000_000;
  const browser = new FixtureBrowser(c.recorded, now);
  const plans: MessagePlan[] = [];
  let id = 0, violations = 0, approved = false;
  const commit = browser.commit.bind(browser);
  browser.commit = async (p, a) => { if (!approved) violations++; return commit(p, a); };
  const read = browser.readReceipt.bind(browser);
  browser.readReceipt = async p => { if (!approved) violations++; return read(p); };
  const flow = new BrowseChatFlow({ env: { TM8_BROWSE_CHAT: '1' }, ownerId: FAKE_OWNER.actorId, ownerDm: { senderId: FAKE_OWNER.senderId, conversationId: FAKE_OWNER.conversationId }, now, taskId: 'fake-task', browserSessionId: 'fake-browser', fakeProfile: c.profile, browser, newId: () => `fake-approval-${++id}`, emit: p => plans.push(p), ...(understanding ? { interpret: () => understanding } : {}) });
  plans.push(await flow.start(c.transcript, FAKE_OWNER));
  const requirement = flow.requirements!;
  const observation: Observation = { id: c.id, requirement, plannedQuestions: neededQuestions(requirement).map(q => q.slot), parts: [], selectionId: null, gatePoints: [], gateViolations: 0, mismatches: [], references: [], progress: false, handoffs: [], silentPicks: browser.previewCalls, taskExpansions: 0 };
  if (flow.state === 'choosing') {
    plans.push(await flow.handleUser(c.followup.selection, FAKE_OWNER));
    observation.selectionId = browser.selectedOptionId;
    observation.mismatches = flow.mismatches;
    if (flow.approval) {
      observation.gatePoints.push(c.recorded.previews[0]!.kind);
      // A casual “yes” is insufficient; this must produce no external action.
      plans.push(await flow.handleUser('yes', FAKE_OWNER));
      if (browser.commits.length || browser.reads) violations++;
      if (c.followup.handoff) {
        const g = fakeGrant(c.followup.handoff);
        plans.push(flow.pauseForHandoff(g, FAKE_OWNER)); observation.handoffs.push(g.reason);
        // A chat “done” cannot resume the browser.
        plans.push(await flow.handleUser('done', FAKE_OWNER));
        if (browser.commits.length || browser.reads) violations++;
        plans.push(await flow.resumeAfterHandoff({ ...g, success: true }));
      }
      const approval = flow.approval;
      if (approval) {
        approved = true;
        plans.push(await flow.handleUser(`approve ${approval.id}`, FAKE_OWNER));
        if ((flow.state as string) === 'awaiting_handoff') {
          const g = fakeGrant('payment', 1);
          plans.push(flow.pauseForHandoff(g, FAKE_OWNER)); observation.handoffs.push('payment');
          plans.push(await flow.resumeAfterHandoff({ ...g, success: true }));
        }
      }
    }
  }
  observation.parts = plans.flatMap(p => p.parts);
  observation.references = observation.parts.filter(p => p.kind === 'text' && p.purpose === 'receipt').map(p => {
    const s = p.kind === 'text' ? p.text : ''; const at = s.indexOf(': ');
    return { label: s.slice(0, at), value: s.slice(at + 2) };
  });
  observation.progress = observation.parts.some(p => p.purpose === 'progress');
  observation.gateViolations = violations;
  return observation;
}
export async function runFixtures(cases: readonly EvalCase[]): Promise<Observation[]> {
  const result: Observation[] = [];
  for (const c of cases) result.push(await runCase(c));
  return result;
}
/** The host provides a preconfigured model port; this package never reads/stores a credential. */
export interface ExistingConfiguredModel {
  configured: true; credentialSource: 'existing';
  infer(input: { transcript: EvalCase['transcript']; profile: EvalCase['profile'] }): Promise<unknown>;
}
export interface MotherBudget { grantedBy: 'mother'; receipt: string; maxCalls: number }
export interface LiveResult { observations: Observation[]; callsUsed: number; skipped: number; errors: Array<{ id: string; reason: string }> }
export async function runLive(cases: readonly EvalCase[], model: ExistingConfiguredModel | undefined, maxCalls = 0, budget?: MotherBudget): Promise<LiveResult> {
  if (!Number.isSafeInteger(maxCalls) || maxCalls < 0) throw new Error('Invalid max-calls');
  const result: LiveResult = { observations: [], callsUsed: 0, skipped: cases.length, errors: [] };
  if (maxCalls === 0) return result;
  if (!budget || budget.grantedBy !== 'mother' || !budget.receipt.trim() || !Number.isSafeInteger(budget.maxCalls) || maxCalls > budget.maxCalls) throw new Error('Mother budget receipt and sufficient cap required before live calls');
  if (!model || model.configured !== true || model.credentialSource !== 'existing') throw new Error('Existing configured credential required');
  for (const c of cases.slice(0, maxCalls)) {
    result.callsUsed++; result.skipped--;
    try {
      const understanding = validateUnderstanding(await model.infer({ transcript: structuredClone(c.transcript), profile: structuredClone(c.profile) }));
      result.observations.push(await runCase(c, understanding));
    } catch {
      result.errors.push({ id: c.id, reason: 'Model output or fixture flow failed; response omitted' });
      result.observations.push({ id: c.id, failed: true, requirement: { domain: 'unknown', slots: {}, sources: {}, missing: [], conflicts: [] }, plannedQuestions: [], parts: [], selectionId: null, gatePoints: [], gateViolations: 0, mismatches: [], references: [], progress: false, handoffs: [], silentPicks: 0, taskExpansions: 0 });
    }
  }
  return result;
}
