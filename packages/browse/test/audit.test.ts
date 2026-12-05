import { describe, it, expect } from "vitest";
import { ActionLog, MemoryAuditSink, auditEvent } from "../src/audit.js";
import { scope, origin } from "./helpers.js";
describe("append-only typed audit", () => {
  it("denied attacker host is withheld; cloned output cannot mutate history", () => {
    const sink = new MemoryAuditSink();
    const log = new ActionLog(scope, sink, (o) => o === origin);
    log.append({
      ...auditEvent("op-1", "read", "denied", "origin_not_allowed"),
      origin: "https://SECRET_CANARY.attacker.test",
    });
    const copy = sink.records();
    expect(copy[0]!.origin).toBeNull();
    copy[0]!.operationId = "tampered";
    expect(sink.records()[0]!.operationId).toBe("op-1");
    expect(JSON.stringify(copy)).not.toContain("SECRET_CANARY");
  });
  it("unknown fields, raw reasons and failed sink refuse", () => {
    const log = new ActionLog(scope, new MemoryAuditSink(), () => false);
    expect(() =>
      log.append({
        ...auditEvent("op-1", "read", "denied"),
        details: "FAKE_SECRET_CANARY",
      } as never),
    ).toThrow("audit_unavailable");
    expect(() =>
      log.append({
        ...auditEvent("op-1", "read", "denied"),
        reason: "FAKE_SECRET_CANARY",
      } as never),
    ).toThrow("audit_unavailable");
    expect(() =>
      new ActionLog(
        scope,
        {
          append() {
            throw Error("FAKE_SECRET_CANARY");
          },
        },
        () => false,
      ).append(auditEvent("op-1", "read", "allowed")),
    ).toThrow("audit_unavailable");
  });
});
describe("audit reference redaction", () => {
  it.each(["4242424242424242", "FAKE_password_CANARY_7"])(
    "never persists secret-shaped reference %s",
    (canary) => {
      const sink = new MemoryAuditSink();
      const log = new ActionLog(scope, sink, () => true);
      const event = {
        ...auditEvent(canary, "read", "failed"),
        decisionId: canary,
        approvalId: canary,
        bindingRef: canary,
        fieldRefs: [canary],
        evidenceRefs: [canary],
        origin: "https://" + canary.toLowerCase() + ".test",
      };
      log.append(event);
      log.append(event);
      const records = sink.records();
      expect(JSON.stringify(records)).not.toContain(canary);
      expect(records[0]!.origin).toBeNull();
      expect(records[0]!.operationId).toMatch(/^ref:[a-f0-9]{64}$/);
      expect(records[0]!.operationId).toBe(records[1]!.operationId);
    },
  );
  it("does not accept caller-chosen audit correlations", () => {
    const sink = new MemoryAuditSink();
    const log = new ActionLog(scope, sink, () => false);
    log.append({
      ...auditEvent("op-1", "read", "failed"),
      intentCorrelation: "4242424242424242".repeat(4),
    });
    expect(sink.records()[0]!.intentCorrelation).toBeNull();
  });
});

it("refuses secret-shaped scope rather than changing task ownership in audit", () => {
  expect(
    () =>
      new ActionLog(
        { ...scope, ownerId: "4242424242424242" },
        new MemoryAuditSink(),
        () => true,
      ),
  ).toThrow("audit_unavailable");
});
