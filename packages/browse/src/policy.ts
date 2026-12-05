import { randomUUID } from "node:crypto";
import type {
  ActionTier,
  PolicyDecision,
  PolicyRequest,
  Scope,
} from "./contract.js";
import type { ScopeAuthority } from "./authority.js";
import { assertCurrent } from "./authority.js";
import { parse, policyRequestSchema } from "./schema.js";
import { LIMITS } from "./config.js";
import { ActionLog, auditEvent } from "./audit.js";
/** Trusted adapter reports effects from inspected transport semantics, never page labels. */
export interface SiteEffects {
  inspect(request: PolicyRequest): {
    effect: "read" | "local_fill" | "commit" | "unknown";
    origin: string;
    currentTarget: boolean;
    sensitive: boolean;
  };
}
export class PolicyEngine {
  constructor(
    private scope: Scope,
    private authority: ScopeAuthority,
    private adapter: SiteEffects,
    private originAllowed: (origin: string) => boolean,
    private log: ActionLog,
    private now = Date.now,
  ) {}
  decide(input: unknown): PolicyDecision {
    assertCurrent(this.authority, this.scope);
    const request = parse(policyRequestSchema, input);
    const effect = this.adapter.inspect(request);
    let tier: ActionTier =
      effect.effect === "commit" ? 2 : effect.effect === "local_fill" ? 1 : 0;
    if (["submit", "book", "pay"].includes(request.kind)) tier = 2;
    else if (["fill", "select", "preview"].includes(request.kind))
      tier = Math.max(1, tier) as ActionTier;
    const deny = (
      reason: Extract<
        PolicyDecision,
        {
          decision: "deny";
        }
      >["reason"],
    ): PolicyDecision => {
      this.log.append({
        ...auditEvent(request.operationId, request.kind, "denied", reason),
        tier,
      });
      return { decision: "deny", tier, reason };
    };
    if (effect.effect === "unknown") return deny("unsupported");
    if (!this.originAllowed(effect.origin)) return deny("origin_not_allowed");
    if (!effect.currentTarget) return deny("stale_preview");
    if (effect.sensitive) return deny("sensitive_field");
    if (request.kind === "pay") {
      this.log.append({
        ...auditEvent(request.operationId, "pay", "denied", "handoff_required"),
        tier: 2,
      });
      return { decision: "handoff", tier: 2, questionId: randomUUID() };
    }
    if (tier === 2) {
      this.log.append({
        ...auditEvent(
          request.operationId,
          request.kind,
          "requested",
          "approval_required",
        ),
        tier,
      });
      return {
        decision: "ask",
        tier,
        reason: "approval_required",
        questionId: randomUUID(),
      };
    }
    const decisionId = randomUUID();
    this.log.append({
      ...auditEvent(request.operationId, request.kind, "allowed"),
      tier,
      decisionId,
    });
    return {
      decision: "allow",
      tier,
      decisionId,
      expiresAt: new Date(this.now() + LIMITS.permitMs).toISOString(),
    };
  }
}
