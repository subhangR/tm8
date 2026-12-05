import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { ActionLogRecord, Scope } from "./contract.js";
import { correlation } from "./canonical.js";
import { canonicalUrl, idSchema, parse, scopeSchema } from "./schema.js";
import { refuse } from "./errors.js";
export const reasonSchema = z.enum([
  "outside_task",
  "origin_not_allowed",
  "unsafe_origin",
  "private_network",
  "unsupported",
  "sensitive_field",
  "stale_preview",
  "approval_required",
  "approval_mismatch",
  "approval_expired",
  "approval_consumed",
  "user_declined",
  "revoked",
  "audit_unavailable",
  "handoff_required",
  "rate_limited",
]);
const eventSchema = z
  .object({
    actor: z.enum(["planner", "executor", "owner", "system"]),
    operationId: idSchema,
    kind: z.enum([
      "navigate",
      "read",
      "search",
      "fill",
      "select",
      "preview",
      "submit",
      "book",
      "pay",
      "approval",
      "origin",
      "handoff",
      "cleanup",
    ]),
    tier: z.union([z.literal(0), z.literal(1), z.literal(2)]).nullable(),
    decisionId: idSchema.nullable(),
    approvalId: idSchema.nullable(),
    bindingRef: idSchema.nullable(),
    intentCorrelation: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    origin: z.string().nullable(),
    fieldRefs: z.array(idSchema).max(200),
    outcome: z.enum([
      "requested",
      "allowed",
      "denied",
      "consumed",
      "succeeded",
      "failed",
      "unknown",
      "expired",
    ]),
    reason: reasonSchema.nullable(),
    evidenceRefs: z.array(idSchema).max(200),
  })
  .strict();
export type AuditEvent = z.infer<typeof eventSchema>;
export interface AuditSink {
  append(record: Readonly<ActionLogRecord>): void;
}
/** Test sink only. Live durability/retention and ACL adapter remain release blockers. */
export class MemoryAuditSink implements AuditSink {
  #records: ActionLogRecord[] = [];
  append(record: Readonly<ActionLogRecord>): void {
    this.#records.push(structuredClone(record));
  }
  records(): ReadonlyArray<ActionLogRecord> {
    return structuredClone(this.#records);
  }
}
/** Best-effort content defense in depth; live adapters must still mint/verify opaque references. */
function secretShapedReference(value: string): boolean {
  return (
    /password|passwd|secret|canary|(?:^|[_:.-])(?:otp|cvv|cvc|api[_-]?key|access[_-]?token)(?:$|[_:.-])/i.test(
      value,
    ) ||
    /(?:\d[._:-]?){12,}\d/.test(value) ||
    /^\d{4,}$/.test(value)
  );
}
export class ActionLog {
  #sequence = 0;
  #key = randomBytes(32);
  #correlations = new Set<string>();
  constructor(
    private scope: Scope,
    private sink: AuditSink,
    private approvedOrigin: (origin: string) => boolean,
    private now = Date.now,
  ) {
    parse(scopeSchema, scope);
    if (
      [
        scope.ownerId,
        scope.taskId,
        scope.sessionId,
        scope.jobId,
        String(scope.policyVersion),
      ].some(secretShapedReference)
    )
      refuse("audit_unavailable");
    this.scope = structuredClone(scope);
  }
  correlate(hash: `sha256:${string}` | string): string {
    const value = correlation(hash, this.#key);
    this.#correlations.add(value);
    return value;
  }
  #reference(value: string): string {
    return secretShapedReference(value)
      ? "ref:" +
          createHmac("sha256", this.#key)
            .update("tm8.browse.audit.reference.v1\n")
            .update(value)
            .digest("hex")
      : value;
  }
  #origin(value: string | null): string | null {
    if (!value || !this.approvedOrigin(value) || secretShapedReference(value))
      return null;
    try {
      const parsed = canonicalUrl(value, value.startsWith("http:"));
      return parsed.origin === value ? value : null;
    } catch {
      return null;
    }
  }
  append(input: AuditEvent): void {
    try {
      const event = parse(eventSchema, input);
      // Never retain attacker-controlled paths, subdomains or raw error messages.
      const origin = this.#origin(event.origin);
      const record: ActionLogRecord = {
        ...event,
        operationId: this.#reference(event.operationId),
        decisionId:
          event.decisionId === null ? null : this.#reference(event.decisionId),
        approvalId:
          event.approvalId === null ? null : this.#reference(event.approvalId),
        bindingRef:
          event.bindingRef === null ? null : this.#reference(event.bindingRef),
        fieldRefs: event.fieldRefs.map((ref) => this.#reference(ref)),
        evidenceRefs: event.evidenceRefs.map((ref) => this.#reference(ref)),
        intentCorrelation:
          event.intentCorrelation !== null &&
          this.#correlations.has(event.intentCorrelation)
            ? event.intentCorrelation
            : null,
        origin,
        schemaVersion: 1,
        eventId: randomUUID(),
        sequence: this.#sequence + 1,
        timestamp: new Date(this.now()).toISOString(),
        scope: structuredClone(this.scope),
        redaction: { version: 1, applied: true, withheld: true },
      };
      this.sink.append(Object.freeze(record));
      this.#sequence++;
    } catch {
      refuse("audit_unavailable");
    }
  }
}
export function auditEvent(
  operationId: string,
  kind: ActionLogRecord["kind"],
  outcome: ActionLogRecord["outcome"],
  reason: ActionLogRecord["reason"] = null,
): AuditEvent {
  return {
    actor: "executor",
    operationId,
    kind,
    tier: null,
    decisionId: null,
    approvalId: null,
    bindingRef: null,
    intentCorrelation: null,
    origin: null,
    fieldRefs: [],
    outcome,
    reason,
    evidenceRefs: [],
  };
}
