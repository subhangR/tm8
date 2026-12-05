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
