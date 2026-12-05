// In-memory stand-ins for L4 (approvals over WhatsApp) and L2 (vault + one-time
// values), used by the CI tests and the real-browser proof rig. They hold synthetic
// test data only.

import { randomBytes, randomUUID } from 'node:crypto';
import { actionDigest } from '../core.js';
import type { ActionDescriptor, ApprovalPort, ApprovalToken, ChoiceOption, OneTimeKind, SecretPort, SecretRef } from '../ports.js';

export type ChoosePolicy = (question: string, options: readonly ChoiceOption[]) => string | null;
export type ApprovePolicy = (action: ActionDescriptor, lines: readonly string[]) => boolean | Promise<boolean>;

/** What the user would have seen and answered over WhatsApp, for the evidence log. */
export interface AskRecord {
  readonly type: 'choose' | 'approve' | 'one_time';
  readonly text: string;
  readonly answer: string;
}

export class FakeApprovals implements ApprovalPort {
  readonly asks: AskRecord[] = [];
  private readonly grants = new Map<string, { digest: string; expiresAt: number; used: boolean }>();

  constructor(
    private readonly policy: { choose: ChoosePolicy; approve: ApprovePolicy },
    private readonly ttlMs = 15 * 60_000,
    private readonly clock: () => number = Date.now,
  ) {}

  async choose(req: { taskId: string; question: string; options: readonly ChoiceOption[] }): Promise<string | null> {
    const answer = this.policy.choose(req.question, req.options);
    const text = [req.question, ...req.options.map((o, i) => `${i + 1}. ${o.label}${o.detail ? ` (${o.detail})` : ''}`)].join('\n');
    this.asks.push({ type: 'choose', text, answer: answer ?? 'cancel' });
    return answer;
  }

  async approve(req: { taskId: string; action: ActionDescriptor; digest: string }): Promise<ApprovalToken | null> {
    // L4's rule: the digest must be reproducible from exactly what the user is shown.
    const digest = actionDigest(req.action);
    if (digest !== req.digest) throw new Error('approve refused: digest does not match the fields shown to the user');
    const shown = [...req.action.summaryLines, `Confirm: "${req.action.label}" on ${req.action.origin}`];
    const yes = await this.policy.approve(req.action, shown);
    this.asks.push({ type: 'approve', text: shown.join('\n'), answer: yes ? 'YES' : 'NO' });
    if (!yes) return null;
    const token = `tm8a_${randomBytes(32).toString('base64url')}`;
    const expiresAt = this.clock() + this.ttlMs;
    this.grants.set(token, { digest, expiresAt, used: false });
    return { id: randomUUID(), token, actionDigest: digest, expiresAt: new Date(expiresAt).toISOString() };
  }

  /** L4's redeem(): atomic single use, expiry, and binding to the exact action. */
  redeem(token: ApprovalToken, action: ActionDescriptor): { ok: true } | { ok: false; reason: string } {
    const g = this.grants.get(token.token);
    if (!g) return { ok: false, reason: 'unknown' };
    if (g.used) return { ok: false, reason: 'already_used' };
    if (this.clock() > g.expiresAt) return { ok: false, reason: 'expired' };
    if (g.digest !== actionDigest(action)) return { ok: false, reason: 'action_mismatch' };
    g.used = true;
    return { ok: true };
  }
}

export class FakeVault implements SecretPort {
  private readonly values = new Map<string, string>();
  readonly oneTimeAsks: Array<{ kind: OneTimeKind; prompt: string }> = [];

  constructor(
    private readonly saved: Record<string, { username: string; password: string }>,
    /** Plays the user typing a one-time value into WhatsApp. */
    private readonly answer: (kind: OneTimeKind, prompt: string) => string | Promise<string>,
    private readonly approvals?: FakeApprovals,
  ) {}

  private put(value: string): SecretRef {
    const handle = `h_${randomUUID()}`;
    this.values.set(handle, value);
    return { kind: 'secret-ref', handle };
  }

  async credential(req: { taskId: string; origin: string }): Promise<{ username: SecretRef; password: SecretRef } | null> {
    const c = this.saved[req.origin];
    return c ? { username: this.put(c.username), password: this.put(c.password) } : null;
  }

  async oneTime(req: { taskId: string; kind: OneTimeKind; prompt: string }): Promise<SecretRef> {
    this.oneTimeAsks.push({ kind: req.kind, prompt: req.prompt });
    this.approvals?.asks.push({ type: 'one_time', text: req.prompt, answer: '🔒 one-time value received (hidden)' });
    return this.put(await this.answer(req.kind, req.prompt));
  }

  /** The runtime side (L3) resolving a handle inside the sandbox. */
  resolve(ref: SecretRef): string {
    const v = this.values.get(ref.handle);
    if (v === undefined) throw new Error(`unknown secret handle ${ref.handle}`);
    return v;
  }

  /** Every plaintext value handed out, so tests can assert none leaked into logs. */
  plaintexts(): string[] {
    return [...this.values.values()];
  }
}
