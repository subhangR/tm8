import { vi } from 'vitest';
import { ApprovalGate } from '../../src/approval.js';
import { ActionLog, MemoryAuditSink } from '../../src/audit.js';
import { EgressPolicy, type OutboundRequest } from '../../src/egress.js';
import { digest } from '../../src/canonical.js';
import { action, origin, scope } from '../helpers.js';

/** Real gate + real egress policy; only trusted observation/owner/clock ports are synthetic. */
export function gateHarness() {
  let time = 1_000_000;
  const currentScope = structuredClone(scope);
  const outbound: OutboundRequest = { url: origin + '/commit', method: 'POST', body: 'recipient=FAKE&amount=1200', contentType: 'application/x-www-form-urlencoded' };
  const actual = action();
  actual.form.semanticPayloadDigest = digest(outbound.body);
  actual.form.requestTemplateDigest = digest(outbound);
  const frozen = structuredClone(actual);
  const sink = new MemoryAuditSink();
  const log = new ActionLog(scope, sink, o => o === origin, () => time);
  const policy = new EgressPolicy([{ origin, path: '/commit', method: 'POST', effect: 'commit', validateQuery: q => [...q].length === 0, validateBody: () => true }], true, () => time);
  policy.addOrigin({ origin, role: 'api', purpose: 'synthetic fixture', approvedBy: scope.ownerId, approvalId: 'origin-approval', addedAt: 'fixture' });
  const snapshot = (a = actual) => ({ action: structuredClone(a), observedAt: time, previewExpiresAt: time + 300_000, currentDocument: true });
  const executor = { intent: vi.fn(() => snapshot(frozen)), actual: vi.fn(() => snapshot()), reserve: vi.fn((a, id, expiry) => policy.reserveAction(a, outbound, id, expiry)), allowOrigin: vi.fn(), policyAllows: vi.fn(() => true) };
  const gate = new ApprovalGate(currentScope, { current: () => currentScope }, { verify: c => c === 'fixture-owner', questionDelivered: () => true }, executor, log, () => time, true);
  const view = gate.request({ operationId: 'op-1', purpose: 'action', intentId: 'intent-1', proposedOrigin: null });
  const answer = { approvalId: view.approvalId, intentHash: view.intentHash, questionId: view.questionId };
  const consume = { approvalId: view.approvalId, operationId: 'op-1', intentHash: view.intentHash, decisionId: 'decision-1' };
  return { actual, frozen, outbound, policy, gate, executor, view, answer, consume, sink, currentScope,
    approve: () => gate.approve('fixture-owner', answer), advance: (ms: number) => { time += ms; } };
}
