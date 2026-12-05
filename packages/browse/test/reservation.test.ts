import { describe, it, expect, vi } from "vitest";
import { EgressPolicy, type OutboundRequest } from "../src/egress.js";
import { ApprovalGate } from "../src/approval.js";
import { ActionLog, MemoryAuditSink } from "../src/audit.js";
import { digest } from "../src/canonical.js";
import { scope, origin, action } from "./helpers.js";
describe("gate to inspected outbound request", () => {
  it("one exact action approval reserves one exact request and rejects DOM/request drift", () => {
    let now = 1000;
    const request: OutboundRequest = {
      url: origin + "/commit",
      method: "POST",
      body: '{"item":"synthetic","amount":"1200","currency":"USD"}',
      contentType: "application/json",
    };
    const a = action();
    a.form.requestTemplateDigest = digest(request);
    a.form.semanticPayloadDigest = digest(request.body);
    const policy = new EgressPolicy(
      [
        {
          origin,
          path: "/commit",
          method: "POST",
          effect: "commit",
          validateQuery: (q) => [...q].length === 0,
          validateBody: (b) => b === request.body,
        },
      ],
      true,
      () => now,
    );
    policy.addOrigin({
      origin,
      role: "api",
      purpose: "fixture",
      approvedBy: scope.ownerId,
      approvalId: "origin-approval",
      addedAt: "fixture",
    });
    const snapshot = () => ({
      action: structuredClone(a),
      observedAt: now,
      previewExpiresAt: now + 300000,
      currentDocument: true,
    });
    const reserve = vi.fn((approved: typeof a, id: string, expiry: number) =>
      policy.reserveAction(approved, request, id, expiry),
    );
    const gate = new ApprovalGate(
      scope,
      { current: () => scope },
      { verify: (c) => c === "fixture-owner", questionDelivered: () => true },
      {
        intent: snapshot,
        actual: snapshot,
        reserve,
        allowOrigin: () => {},
        policyAllows: () => true,
      },
      new ActionLog(
        scope,
        new MemoryAuditSink(),
        (o) => o === origin,
        () => now,
      ),
      () => now,
      true,
    );
    const v = gate.request({
      operationId: "op-1",
      purpose: "action",
      intentId: "intent-1",
      proposedOrigin: null,
    });
    expect(() => policy.authorize(request)).toThrow("approval_required");
    gate.approve("fixture-owner", {
      approvalId: v.approvalId,
      intentHash: v.intentHash,
      questionId: v.questionId,
    });
    const r = gate.consume({
      approvalId: v.approvalId,
      operationId: "op-1",
      intentHash: v.intentHash,
      decisionId: "decision-fixture",
    });
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(() =>
      policy.reserveAction(
        a,
        { ...request, url: origin + "/different" },
        "fake",
        now + 1000,
      ),
    ).toThrow("approval_mismatch");
    expect(() => policy.authorize({ ...request, body: "changed" })).toThrow();
    const recheck = policy.authorize(request);
    recheck();
    expect(() => policy.authorize(request)).toThrow("approval_required");
    expect(
      gate.consume({
        approvalId: v.approvalId,
        operationId: "op-1",
        intentHash: v.intentHash,
        decisionId: "decision-fixture",
      }),
    ).toEqual(r);
    policy.revoke();
    expect(() => recheck()).toThrow("revoked");
  });
  it("expired private reservation cannot survive a delayed connection", () => {
    let now = 1000;
    const req: OutboundRequest = {
      url: origin + "/",
      method: "POST",
      body: "fake",
      contentType: null,
    };
    const p = new EgressPolicy(
      [
        {
          origin,
          path: "/",
          method: "POST",
          effect: "commit",
          validateQuery: () => true,
          validateBody: () => true,
        },
      ],
      true,
      () => now,
    );
    p.addOrigin({
      origin,
      role: "api",
      purpose: "fake",
      approvedBy: "owner",
      approvalId: "a",
      addedAt: "fake",
    });
    p.reserve(req, "once", now + 1000);
    const recheck = p.authorize(req);
    now += 1000;
    expect(() => recheck()).toThrow("approval_expired");
    expect(() => p.authorize(req)).toThrow("approval_required");
  });
});
describe("reservation lifetime and mutation races", () => {
  it("origin growth invalidates a reserved request, even after authorization", () => {
    const req: OutboundRequest = {
      url: origin + "/",
      method: "POST",
      body: "fake",
      contentType: null,
    };
    const p = new EgressPolicy(
      [
        {
          origin,
          path: "/",
          method: "POST",
          effect: "commit",
          validateQuery: () => true,
          validateBody: () => true,
        },
      ],
      true,
    );
    const add = (o: string) =>
      p.addOrigin({
        origin: o,
        role: "api",
        purpose: "fake",
        approvedBy: "owner",
        approvalId: "a",
        addedAt: "fake",
      });
    add(origin);
    p.reserve(req, "once", Date.now() + 1000);
    const recheck = p.authorize(req);
    add("http://another.test");
    expect(() => recheck()).toThrow("approval_mismatch");
    expect(() => p.reserve(req, "once", Date.now() + 1000)).toThrow(
      "approval_mismatch",
    );
  });
  it("mutation between authorize and connection cannot change the request", () => {
    const req: OutboundRequest = {
      url: origin + "/",
      method: "POST",
      body: "fake",
      contentType: null,
    };
    const p = new EgressPolicy(
      [
        {
          origin,
          path: "/",
          method: "POST",
          effect: "commit",
          validateQuery: () => true,
          validateBody: () => true,
        },
      ],
      true,
    );
    p.addOrigin({
      origin,
      role: "api",
      purpose: "fake",
      approvedBy: "owner",
      approvalId: "a",
      addedAt: "fake",
    });
    p.reserve(req, "once", Date.now() + 1000);
    const recheck = p.authorize(req);
    req.body = "changed";
    expect(() => recheck()).toThrow("approval_mismatch");
  });
});
