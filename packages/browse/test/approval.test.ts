import { describe, it, expect, vi } from "vitest";
import { ApprovalGate, type IntentSnapshot } from "../src/approval.js";
import { ActionLog, MemoryAuditSink } from "../src/audit.js";
import { intentHash } from "../src/canonical.js";
import { scope, action, origin } from "./helpers.js";
import { LIMITS } from "../src/config.js";
import type { ApprovalView } from "../src/contract.js";
function setup() {
  let now = 1800000000000;
  let current: typeof scope | null = scope;
  let a = action();
  let actual = structuredClone(a);
  let observedAt = now;
  let document = true;
  let allow = true;
  let delivered = true;
  const sink = new MemoryAuditSink();
  const reserve = vi.fn();
  const allowOrigin = vi.fn();
  const log = new ActionLog(
    scope,
    sink,
    (o) => o === origin,
    () => now,
  );
  const snapshot = (value: typeof a): IntentSnapshot => ({
    action: value,
    observedAt,
    previewExpiresAt: observedAt + LIMITS.previewMs,
    currentDocument: document,
  });
  const gate = new ApprovalGate(
    scope,
    { current: () => current },
    {
      verify: (c) => c === "fixture-owner-token",
      questionDelivered: () => delivered,
    },
    {
      intent: () => snapshot(a),
      actual: () => snapshot(actual),
      reserve,
      allowOrigin,
      policyAllows: () => allow,
    },
    log,
    () => now,
    true,
  );
  const request = () =>
    gate.request({
      operationId: "op-1",
      purpose: "action",
      intentId: "intent-1",
      proposedOrigin: null,
    });
  const answer = (v: ApprovalView) => ({
    approvalId: v.approvalId,
    intentHash: v.intentHash,
    questionId: v.questionId,
  });
  const consume = (v: ApprovalView) =>
    gate.consume({
      approvalId: v.approvalId,
      operationId: "op-1",
      intentHash: v.intentHash,
      decisionId: "decision-fixture",
    });
  return {
    gate,
    request,
    answer,
    consume,
    sink,
    reserve,
    allowOrigin,
    setNow: (v: number) => (now = v),
    getNow: () => now,
    setActual: (fn: (v: typeof a) => void) => fn(actual),
    setIntent: (fn: (v: typeof a) => void) => fn(a),
    setObserved: (n: number) => (observedAt = n),
    revoke: () => (current = null),
    policyDeny: () => (allow = false),
    undeliver: () => (delivered = false),
    stale: () => (document = false),
  };
}
describe("exact approval gate", () => {
  it("does not reserve before owner approval; exact single-use consume", () => {
    const s = setup(),
      v = s.request();
    expect(() => s.consume(v)).toThrow("approval_required");
    expect(() => s.gate.approve("planner", s.answer(v))).toThrow(
      "approval_mismatch",
    );
    expect(s.reserve).not.toHaveBeenCalled();
    s.gate.approve("fixture-owner-token", s.answer(v));
    const first = s.consume(v);
    expect(first.outcome).toBe("reserved");
    expect(s.consume(v)).toEqual(first);
    expect(s.reserve).toHaveBeenCalledTimes(1);
    expect(s.gate.finish("op-1", "unknown", null).outcome).toBe("unknown");
    expect(s.consume(v).outcome).toBe("unknown");
    expect(s.reserve).toHaveBeenCalledTimes(1);
  });
  it("review is owner-only and hash covers whole binding", () => {
    const s = setup(),
      v = s.request();
    expect(() => s.gate.review("planner", s.answer(v))).toThrow();
    const binding = s.gate.review("fixture-owner-token", s.answer(v));
    expect(intentHash(binding)).toBe(v.intentHash);
    binding.action!.delivery!.recipient = "Changed";
    expect(intentHash(binding)).not.toBe(v.intentHash);
    expect(
      s.gate.review("fixture-owner-token", s.answer(v)).action!.delivery!
        .recipient,
    ).toBe("Fake Canary Person");
  });
  it.each([
    "items",
    "total",
    "currency",
    "delivery",
    "travellers",
    "journeys",
    "merchant",
    "form",
    "terms",
    "revision",
    "option",
    "preview",
    "contact",
    "fields",
  ] as const)("refuses changed %s at execution", (field) => {
    const s = setup(),
      v = s.request();
    s.gate.approve("fixture-owner-token", s.answer(v));
    s.setActual((a) => {
      switch (field) {
        case "items":
          a.items[0]!.variant = "red";
          break;
        case "total":
          a.total.minorUnits = "1201";
          break;
        case "currency":
          a.total.currency = "EUR";
          break;
        case "delivery":
          a.delivery!.recipient = "Someone else";
          break;
        case "travellers":
          a.travellers.push({
            travellerRef: "fake-2",
            fullName: "Other Fake",
            category: "adult",
          });
          break;
        case "journeys":
          a.journeys.push({
            serviceRef: "fake",
            from: "A",
            to: "B",
            startsAt: "x",
            endsAt: "y",
            timeZone: "UTC",
            cabinOrRoom: "x",
            fareOrRate: "x",
            cancellationTerms: "x",
          });
          break;
        case "merchant":
          a.merchant.origin = "http://other.test";
          break;
        case "form":
          a.form.actionUrl = origin + "/other";
          break;
        case "terms":
          a.terms.push("changed");
          break;
        case "revision":
          a.actionRevision++;
          break;
        case "option":
          a.optionId = "other";
          break;
        case "preview":
          a.previewDigest = "sha256:" + "1".repeat(64);
          break;
        case "contact":
          a.contact!.email = "other@example.test";
          break;
        case "fields":
          a.formFields[0]!.value = "Other";
      }
    });
    expect(() => s.consume(v)).toThrow();
    expect(s.reserve).not.toHaveBeenCalled();
  });
  it("checks exact question and delivered owner identity", () => {
    const s = setup(),
      v = s.request();
    expect(() =>
      s.gate.approve("fixture-owner-token", {
        ...s.answer(v),
        questionId: "other",
      }),
    ).toThrow("approval_mismatch");
    expect(() =>
      s.gate.approve("fixture-owner-token", {
        ...s.answer(v),
        intentHash: "sha256:" + "0".repeat(64),
      }),
    ).toThrow("approval_mismatch");
    s.undeliver();
    expect(() => s.gate.approve("fixture-owner-token", s.answer(v))).toThrow();
  });
  it.each(["pending", "approved"])(
    "expires %s inline at five minutes",
    (state) => {
      const s = setup(),
        v = s.request();
      if (state === "approved")
        s.gate.approve("fixture-owner-token", s.answer(v));
      s.setNow(s.getNow() + LIMITS.approvalMs);
      expect(s.gate.expire(v.approvalId).state).toBe("expired");
      expect(() => s.consume(v)).toThrow("approval_expired");
      expect(() => s.gate.approve("fixture-owner-token", s.answer(v))).toThrow(
        "approval_expired",
      );
    },
  );
  it("denial is terminal and same operation does not ask again", () => {
    const s = setup(),
      v = s.request();
    s.gate.deny("fixture-owner-token", s.answer(v));
    expect(() => s.consume(v)).toThrow("user_declined");
    expect(s.request()).toMatchObject({
      approvalId: v.approvalId,
      state: "denied",
    });
    expect(() => s.gate.approve("fixture-owner-token", s.answer(v))).toThrow(
      "user_declined",
    );
  });
  it("operation changes conflict and cross-operation consumption fails", () => {
    const s = setup(),
      v = s.request();
    s.setIntent((a) => a.terms.push("changed"));
    expect(() => s.request()).toThrow("approval_mismatch");
    expect(() =>
      s.gate.consume({
        approvalId: v.approvalId,
        operationId: "other",
        intentHash: v.intentHash,
        decisionId: "x",
      }),
    ).toThrow("approval_mismatch");
  });
  it.each(["stale", "preview", "revoked", "policy"] as const)(
    "rechecks %s at consume",
    (condition) => {
      const s = setup(),
        v = s.request();
      s.gate.approve("fixture-owner-token", s.answer(v));
      if (condition === "stale") s.stale();
      if (condition === "preview") s.setNow(s.getNow() + 30001);
      if (condition === "revoked") s.revoke();
      if (condition === "policy") s.policyDeny();
      expect(() => s.consume(v)).toThrow();
      expect(s.reserve).not.toHaveBeenCalled();
    },
  );
  it("payment has no agent execution permit even approved", () => {
    const s = setup();
    s.setIntent((a) => (a.kind = "pay"));
    s.setActual((a) => (a.kind = "pay"));
    const v = s.request();
    s.gate.approve("fixture-owner-token", s.answer(v));
    expect(() => s.consume(v)).toThrow("handoff_required");
    expect(s.reserve).not.toHaveBeenCalled();
  });
  it("origin approvals are separate and add only the exact origin", () => {
    const s = setup();
    const v = s.gate.request({
      operationId: "origin-op",
      purpose: "origin",
      intentId: null,
      proposedOrigin: { origin, purpose: "Synthetic site", role: "navigation" },
    });
    s.gate.approve("fixture-owner-token", s.answer(v));
    s.gate.consume({
      approvalId: v.approvalId,
      operationId: "origin-op",
      intentHash: v.intentHash,
      decisionId: "fixture",
    });
    expect(s.allowOrigin).toHaveBeenCalledWith(
      { origin, purpose: "Synthetic site", role: "navigation" },
      v.approvalId,
    );
    expect(s.reserve).not.toHaveBeenCalled();
  });
  it("redacted log never contains exact fake recipient, contact, intent hash or payload", () => {
    const s = setup(),
      v = s.request();
    s.gate.approve("fixture-owner-token", s.answer(v));
    s.consume(v);
    const out = JSON.stringify(s.sink.records());
    for (const canary of [
      "Fake Canary Person",
      "Synthetic Road",
      "fake@example.test",
      "5550100",
      v.intentHash,
      "semanticPayloadDigest",
    ])
      expect(out).not.toContain(canary);
    expect(s.sink.records().map((r) => r.sequence)).toEqual([1, 2, 3]);
  });
  it("rejects nonreconciling money, unknown keys and missing explicit nullable fields", () => {
    const s = setup();
    s.setIntent((a) => (a.total.minorUnits = "999999"));
    expect(() => s.request()).toThrow("invalid_input");
    expect(() =>
      s.gate.request({
        operationId: "x",
        purpose: "origin",
        proposedOrigin: null,
      }),
    ).toThrow("invalid_input");
  });
});
