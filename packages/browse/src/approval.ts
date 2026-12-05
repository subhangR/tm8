import { randomUUID } from "node:crypto";
import type {
  ActionPayload,
  ApprovalAnswer,
  ApprovalBinding,
  ApprovalConsume,
  ApprovalRecord,
  ApprovalRequest,
  ApprovalView,
  ExecutionResult,
  OriginPayload,
  Scope,
} from "./contract.js";
import type { OwnerAuthority, ScopeAuthority } from "./authority.js";
import { assertCurrent } from "./authority.js";
import { ActionLog, auditEvent } from "./audit.js";
import { equal, intentHash } from "./canonical.js";
import { LIMITS } from "./config.js";
import {
  parse,
  actionPayloadSchema,
  approvalAnswerSchema,
  approvalConsumeSchema,
  approvalRequestSchema,
  canonicalUrl,
} from "./schema.js";
import { refuse } from "./errors.js";
export interface IntentSnapshot {
  action: ActionPayload;
  observedAt: number;
  previewExpiresAt: number;
  currentDocument: boolean;
}
export interface ApprovalExecutor {
  /** Trusted immutable intent/preview store, no planner payload replacements. */
  intent(intentId: string): IntentSnapshot;
  /** Re-read actual form AND build exact request independently. No generic click permit. */
  actual(actionId: string): IntentSnapshot;
  /** Atomically reserve one request at the external policy boundary; throws before effect if unavailable. */
  reserve(action: ActionPayload, executionId: string, expiresAt: number): void;
  allowOrigin(origin: OriginPayload, approvalId: string): void;
  policyAllows(action: ActionPayload): boolean;
}
interface Entry {
  record: ApprovalRecord;
  questionId: string;
  intentId: string | null;
  result: ExecutionResult | null;
}
/** In-memory fixture gate. One synchronous reservation wins; no public route creates this capability. */
export class ApprovalGate {
  #entries = new Map<string, Entry>();
  #operations = new Map<string, string>();
  constructor(
    private scope: Scope,
    private authority: ScopeAuthority,
    private owner: OwnerAuthority,
    private executor: ApprovalExecutor,
    private log: ActionLog,
    private now = Date.now,
    private fixture = false,
  ) {}
  #current() {
    assertCurrent(this.authority, this.scope);
  }
  #view(e: Entry): ApprovalView {
    return {
      approvalId: e.record.binding.approvalId,
      intentHash: e.record.intentHash,
      state: e.record.state,
      expiresAt: e.record.binding.expiresAt,
      questionId: e.questionId,
    };
  }
  #get(id: string): Entry {
    const e = this.#entries.get(id);
    if (!e) refuse("approval_mismatch");
    return e;
  }
  #fresh(snapshot: IntentSnapshot): ActionPayload {
    const action = parse(actionPayloadSchema, snapshot.action);
    const now = this.now();
    if (
      !snapshot.currentDocument ||
      !Number.isFinite(snapshot.observedAt) ||
      snapshot.observedAt > now ||
      now - snapshot.observedAt > LIMITS.observationMs ||
      snapshot.previewExpiresAt <= now ||
      snapshot.previewExpiresAt - snapshot.observedAt > LIMITS.previewMs
    )
      refuse("stale_preview");
    const merchant = canonicalUrl(action.merchant.origin, this.fixture);
    const destination = canonicalUrl(action.form.actionUrl, this.fixture);
    if (
      merchant.origin !== action.merchant.origin ||
      destination.origin !== merchant.origin ||
      action.form.target.frameOrigin !== merchant.origin
    )
      refuse("approval_mismatch");
    return action;
  }
  request(input: unknown): ApprovalView {
    this.#current();
    const req: ApprovalRequest = parse(approvalRequestSchema, input);
    const priorId = this.#operations.get(req.operationId);
    if (priorId) {
      const prior = this.#get(priorId);
      if (["denied", "expired", "consumed"].includes(prior.record.state)) {
        if (
          prior.intentId !== req.intentId ||
          prior.record.binding.purpose !== req.purpose ||
          !equal(prior.record.binding.origin, req.proposedOrigin)
        )
          refuse("approval_mismatch");
        return this.#view(prior);
      }
    }
    let action: ActionPayload | null = null;
    let origin: OriginPayload | null = null;
    if (req.purpose === "action") {
      if (!req.intentId || req.proposedOrigin !== null) refuse("invalid_input");
      action = this.#fresh(this.executor.intent(req.intentId));
    } else {
      if (req.intentId !== null || !req.proposedOrigin) refuse("invalid_input");
      origin = req.proposedOrigin;
      if (canonicalUrl(origin.origin, this.fixture).origin !== origin.origin)
        refuse("unsafe_origin");
    }
    const previous = this.#operations.get(req.operationId);
    if (previous) {
      const e = this.#get(previous);
      if (
        !equal(e.record.binding.action, action) ||
        !equal(e.record.binding.origin, origin) ||
        e.intentId !== req.intentId
      )
        refuse("approval_mismatch");
      this.expire(previous);
      return this.#view(e);
    }
    const createdAt = this.now();
    const binding: ApprovalBinding = {
      schemaVersion: 1,
      scope: structuredClone(this.scope),
      approvalId: randomUUID(),
      operationId: req.operationId,
      requestedBy: this.scope.jobId,
      createdAt: new Date(createdAt).toISOString(),
      expiresAt: new Date(createdAt + LIMITS.approvalMs).toISOString(),
      purpose: req.purpose,
      action: structuredClone(action),
      origin: structuredClone(origin),
    };
    const record: ApprovalRecord = {
      binding,
      intentHash: intentHash(binding),
      state: "pending",
      decidedBy: null,
      decidedAt: null,
      consumedAt: null,
      executionId: null,
    };
    const e: Entry = {
      record,
      questionId: randomUUID(),
      intentId: req.intentId,
      result: null,
    };
    this.log.append({
      ...auditEvent(req.operationId, "approval", "requested"),
      approvalId: binding.approvalId,
      intentCorrelation: this.log.correlate(record.intentHash),
    });
    this.#entries.set(binding.approvalId, e);
    this.#operations.set(req.operationId, binding.approvalId);
    return this.#view(e);
  }
  /** Exact binding for authenticated owner renderer only. Planner gets only ApprovalView. */
  review(credential: unknown, answer: ApprovalAnswer): ApprovalBinding {
    this.#current();
    const e = this.#answer(credential, answer);
    return structuredClone(e.record.binding);
  }
  #answer(credential: unknown, input: unknown): Entry {
    const answer = parse(approvalAnswerSchema, input);
    const e = this.#get(answer.approvalId);
    if (
      answer.intentHash !== e.record.intentHash ||
      answer.questionId !== e.questionId ||
      !this.owner.questionDelivered(e.questionId) ||
      !this.owner.verify(credential, this.scope, e.questionId)
    )
      refuse("approval_mismatch");
    this.expire(answer.approvalId);
    return e;
  }
  approve(credential: unknown, input: unknown): ApprovalView {
    return this.#decide(credential, input, "approved");
  }
  deny(credential: unknown, input: unknown): ApprovalView {
    return this.#decide(credential, input, "denied");
  }
  #decide(
    credential: unknown,
    input: unknown,
    state: "approved" | "denied",
  ): ApprovalView {
    this.#current();
    const e = this.#answer(credential, input);
    if (e.record.state === "expired") refuse("approval_expired");
    if (e.record.state !== "pending")
      refuse(
        e.record.state === "denied" ? "user_declined" : "approval_consumed",
      );
    this.log.append({
      ...auditEvent(
        e.record.binding.operationId,
        "approval",
        state === "denied" ? "denied" : "allowed",
        state === "denied" ? "user_declined" : null,
      ),
      actor: "owner",
      approvalId: e.record.binding.approvalId,
      intentCorrelation: this.log.correlate(e.record.intentHash),
    });
    e.record.state = state;
    e.record.decidedBy = this.scope.ownerId;
    e.record.decidedAt = new Date(this.now()).toISOString();
    return this.#view(e);
  }
  expire(id: string): ApprovalView {
    const e = this.#get(id);
    if (
      ["pending", "approved"].includes(e.record.state) &&
      this.now() >= Date.parse(e.record.binding.expiresAt)
    ) {
      this.log.append({
        ...auditEvent(
          e.record.binding.operationId,
          "approval",
          "expired",
          "approval_expired",
        ),
        approvalId: id,
      });
      e.record.state = "expired";
    }
    return this.#view(e);
  }
  /** Executor-only; no HTTP endpoint or planner bearer token. Decision is re-derived via policyAllows. */
  consume(input: unknown): ExecutionResult {
    this.#current();
    const req: ApprovalConsume = parse(approvalConsumeSchema, input);
    const e = this.#get(req.approvalId);
    const b = e.record.binding;
    if (
      req.operationId !== b.operationId ||
      req.intentHash !== e.record.intentHash ||
      !equal(b.scope, this.scope)
    )
      refuse("approval_mismatch");
    this.expire(req.approvalId);
    if (e.result) return structuredClone(e.result); // Tombstone: retry returns prior reservation, never another permit.
    if (e.record.state !== "approved")
      refuse(
        e.record.state === "expired"
          ? "approval_expired"
          : e.record.state === "denied"
            ? "user_declined"
            : "approval_required",
      );
    let actual: ActionPayload | null = null;
    if (b.action) {
      actual = this.#fresh(this.executor.actual(b.action.actionId));
      if (!equal(actual, b.action)) refuse("approval_mismatch");
      if (actual.kind === "pay") refuse("handoff_required");
      if (!this.executor.policyAllows(actual)) refuse("revoked");
    }
    const executionId = randomUUID();
    const result: ExecutionResult = {
      executionId,
      operationId: req.operationId,
      outcome: "reserved",
      resultRef: null,
      reason: null,
    };
    this.log.append({
      ...auditEvent(req.operationId, b.action?.kind ?? "origin", "consumed"),
      tier: b.action ? 2 : null,
      decisionId: req.decisionId,
      approvalId: req.approvalId,
      intentCorrelation: this.log.correlate(req.intentHash),
    });
    // Reserve and consume synchronously before allowing network. No await/CAS race in this fixture store.
    e.record.state = "consumed";
    e.record.executionId = executionId;
    e.record.consumedAt = new Date(this.now()).toISOString();
    e.result = result;
    try {
      if (actual)
        this.executor.reserve(
          structuredClone(actual),
          executionId,
          this.now() + LIMITS.permitMs,
        );
      else if (b.origin) {
        this.executor.allowOrigin(structuredClone(b.origin), req.approvalId);
        this.revoke();
      }
    } catch {
      e.result = { ...result, outcome: "unknown", reason: "unsupported" };
      refuse("unsupported");
    }
    return structuredClone(e.result);
  }
  finish(
    operationId: string,
    outcome: "succeeded" | "failed" | "unknown",
    resultRef: string | null,
  ): ExecutionResult {
    this.#current();
    const id = this.#operations.get(operationId);
    if (!id) refuse("approval_mismatch");
    const e = this.#get(id);
    if (!e.result) refuse("approval_required");
    if (e.result.outcome !== "reserved") return structuredClone(e.result);
    this.log.append({
      ...auditEvent(operationId, "approval", outcome),
      approvalId: id,
    });
    e.result = { ...e.result, outcome, resultRef };
    return structuredClone(e.result);
  }
  revoke(): void {
    for (const e of this.#entries.values())
      if (["pending", "approved"].includes(e.record.state)) {
        this.log.append({
          ...auditEvent(
            e.record.binding.operationId,
            "approval",
            "expired",
            "revoked",
          ),
          approvalId: e.record.binding.approvalId,
        });
        e.record.state = "expired";
      }
  }
}
