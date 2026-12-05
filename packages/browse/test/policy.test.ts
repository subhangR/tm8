import { describe, it, expect } from "vitest";
import { PolicyEngine } from "../src/policy.js";
import { ActionLog, MemoryAuditSink } from "../src/audit.js";
import { scope, origin, request } from "./helpers.js";
import type { SiteEffects } from "../src/policy.js";
describe("policy derives effects", () => {
  function setup(
    effect: ReturnType<SiteEffects["inspect"]> = {
      effect: "read",
      origin,
      currentTarget: true,
      sensitive: false,
    },
  ) {
    const sink = new MemoryAuditSink();
    const log = new ActionLog(scope, sink, () => true);
    return {
      engine: new PolicyEngine(
        scope,
        { current: () => scope },
        { inspect: () => effect },
        (o) => o === origin,
        log,
      ),
      sink,
    };
  }
  it.each(["navigate", "read", "search"] as const)(
    "allows reviewed Tier0 %s",
    (kind) => {
      expect(setup().engine.decide(request(kind))).toMatchObject({
        decision: "allow",
        tier: 0,
      });
    },
  );
  it.each(["fill", "select", "preview"] as const)(
    "allows only local Tier1 %s",
    (kind) => {
      expect(
        setup({
          effect: "local_fill",
          origin,
          currentTarget: true,
          sensitive: false,
        }).engine.decide(request(kind)),
      ).toMatchObject({ decision: "allow", tier: 1 });
    },
  );
  it.each(["submit", "book"] as const)(
    "asks for exact approval for %s",
    (kind) => {
      expect(setup().engine.decide(request(kind))).toMatchObject({
        decision: "ask",
        tier: 2,
        reason: "approval_required",
      });
    },
  );
  it("state-changing GET/read is Tier2", () => {
    expect(
      setup({
        effect: "commit",
        origin,
        currentTarget: true,
        sensitive: false,
      }).engine.decide(request("read")),
    ).toMatchObject({ decision: "ask", tier: 2 });
  });
  it("payment always hands off", () => {
    expect(setup().engine.decide(request("pay"))).toMatchObject({
      decision: "handoff",
      tier: 2,
    });
  });
  it.each([
    ["unknown", "unsupported"],
    ["sensitive", "sensitive_field"],
    ["stale", "stale_preview"],
    ["foreign", "origin_not_allowed"],
  ] as const)("denies %s", (scenario, reason) => {
    expect(
      setup({
        effect: scenario === "unknown" ? "unknown" : "read",
        origin: scenario === "foreign" ? "http://evil.test" : origin,
        currentTarget: scenario !== "stale",
        sensitive: scenario === "sensitive",
      }).engine.decide(request()),
    ).toMatchObject({ decision: "deny", reason });
  });
  it("rejects planner tier injection and missing nullable fields", () => {
    expect(() => setup().engine.decide({ ...request(), tier: 0 })).toThrow(
      "invalid_input",
    );
    const { target, ...missing } = request();
    expect(() => setup().engine.decide(missing)).toThrow("invalid_input");
  });
  it("fails closed on revoked authority and audit failure", () => {
    const log = new ActionLog(
      scope,
      {
        append() {
          throw Error("secret-canary");
        },
      },
      () => true,
    );
    expect(() =>
      new PolicyEngine(
        scope,
        { current: () => null },
        {
          inspect: () => ({
            effect: "read",
            origin,
            currentTarget: true,
            sensitive: false,
          }),
        },
        () => true,
        log,
      ).decide(request()),
    ).toThrow("revoked");
    expect(() =>
      new PolicyEngine(
        scope,
        { current: () => scope },
        {
          inspect: () => ({
            effect: "read",
            origin,
            currentTarget: true,
            sensitive: false,
          }),
        },
        () => true,
        log,
      ).decide(request()),
    ).toThrow("audit_unavailable");
  });
});
