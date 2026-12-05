import { SLOT_KEYS, isEnabled, type ActionPreview, type Approval, type BrowserPort, type FakeProfile, type HandoffReason, type MessagePlan, type Mismatch, type Option, type Receipt, type Requirement, type SlotKey, type TakeoverGrant, type Turn, type Understanding } from './schema.js';
import { neededQuestions, secretShaped, requirements, interpret } from './understand.js';
import * as render from './render.js';
export type FlowState = 'collecting' | 'choosing' | 'reviewing' | 'awaiting_approval' | 'awaiting_handoff' | 'executing' | 'completed' | 'unknown' | 'cancelled';
export interface UserEnvelope { actorId: string; senderId: string; conversationId: string; channel: 'dm' | 'group' }
export interface FlowConfig {
  env?: Readonly<Record<string, string | undefined>>;
  ownerId: string; ownerDm: { senderId: string; conversationId: string }; now: () => number; taskId: string; browserSessionId: string; fakeProfile: FakeProfile; browser: BrowserPort;
  /** Trusted server-generated unique identifier, not model output. */
  newId: () => string;
  /** Trusted model adapter returns only the validated understanding, no execution tools. */
  interpret?: (transcript: readonly Turn[]) => Understanding;
  /** Called before long awaits. The adapter must persist/enqueue before returning. */
  emit?: (plan: MessagePlan) => void;
}
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  return JSON.stringify(value);
}
/** Canonical binding, not a bearer token or cryptographic signature. Stored in trusted state only. */
export function fingerprint(p: ActionPreview): string { return stable(p); }
function copy<T>(v: T): T { return structuredClone(v); }
export function mismatchFlags(p: ActionPreview, r: Requirement, option: Option): Mismatch[] {
  const flags = new Set<Mismatch>();
  if (p.optionId !== option.id) flags.add('option');
  if (p.total.minor !== option.price.minor || p.total.currency !== option.price.currency) flags.add('total');
  if (r.slots.currency !== undefined && p.total.currency !== r.slots.currency) flags.add('currency');
  if (typeof r.slots.budgetMinor === 'number' && p.total.minor > r.slots.budgetMinor) flags.add('budgetMinor');
  for (const key of SLOT_KEYS) {
    if (key === 'budgetMinor' || key === 'currency') continue;
    // All requested details must survive in the exact preview, including seat/size/date.
    if (r.slots[key] !== undefined && p.details[key] !== r.slots[key]) flags.add(key);
    if (option.details[key] !== undefined && p.details[key] !== option.details[key]) flags.add(key);
  }
  try {
    const url = new URL(p.origin);
    if (url.origin !== p.origin || url.protocol !== 'https:' || url.username || url.password || !url.hostname.endsWith('.invalid')) flags.add('origin');
  } catch { flags.add('origin'); }
  if (!p.lineItems.length || p.lineItems.some(i => !Number.isSafeInteger(i.minor) || i.minor < 0) || p.lineItems.reduce((n, i) => n + i.minor, 0) !== p.total.minor) flags.add('lineItems');
  return [...flags];
}
export function parseSelection(word: string, options: readonly Option[]): number | null {
  const value = word.trim().toLowerCase();
  if (/^#?\d+$/.test(value)) {
    const n = Number(value.replace('#', '')) - 1;
    return Number.isSafeInteger(n) && n >= 0 && n < options.length ? n : null;
  }
  if (!value || /\s/.test(value)) return null;
  const matches = options.flatMap((o, i) => [o.label, ...o.aliases].some(a => a.toLowerCase() === value) ? [i] : []);
  return matches.length === 1 ? matches[0]! : null;
}
export class BrowseChatFlow {
  private _state: FlowState = 'collecting';
  private transcript: Turn[] = [];
  private requirement?: Requirement;
  private options: Option[] = [];
  private selected?: Option;
  private pending?: { preview: ActionPreview; approval: Approval };
  private takeover?: TakeoverGrant;
  private paymentPreview?: ActionPreview;
  private busy = false;
  private revoked = false;
  private usedIds = new Set<string>();
  private usedGrantIds = new Set<string>();
  private _flags: Mismatch[] = [];
  constructor(private readonly config: FlowConfig) {
    if (!isEnabled(config.env)) throw new Error('Browse chat is disabled');
    if (!config.ownerDm.senderId || !config.ownerDm.conversationId || !config.ownerId || !config.taskId || !config.browserSessionId || config.fakeProfile.fake !== true) throw new Error('Missing fake owner/task context');
  }
  get state(): FlowState { return this._state; }
  get requirements(): Requirement | undefined { return this.requirement ? copy(this.requirement) : undefined; }
  get mismatches(): Mismatch[] { return [...this._flags]; }
  get approval(): Approval | undefined { return this.pending ? copy(this.pending.approval) : undefined; }
  private uid(): string {
    const id = this.config.newId();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || this.usedIds.has(id)) throw new Error('Unique approval id required');
    this.usedIds.add(id); return id;
  }
  private owner(author: UserEnvelope): void {
    if (author.channel !== 'dm' || author.actorId !== this.config.ownerId || author.senderId !== this.config.ownerDm.senderId || author.conversationId !== this.config.ownerDm.conversationId) throw new Error('Only the bound owner DM can act');
  }
  /** Page text has no entry into control or approval. Called once for an initial transcript. */
  async start(turns: readonly Turn[], author: UserEnvelope): Promise<MessagePlan> {
    this.owner(author);
    if (this.transcript.length || this.busy) throw new Error('Already started');
    if (turns.some(t => t.role === 'user' && secretShaped(t.text))) return this.secretWarning();
    this.transcript = turns.filter(t => t.role === 'user').map(copy);
    return this.refresh();
  }
  private secretWarning(): MessagePlan {
    return render.plan(render.text('secret-warning', 'Do not send passwords or verification codes here. Your message already reached chat history and the provider; rotate any exposed secret. Use the secure browser instead.'));
  }
  async handleUser(text: string, author: UserEnvelope): Promise<MessagePlan> {
    this.owner(author);
    if (secretShaped(text)) return this.secretWarning();
    if (this._state === 'unknown') return render.plan(render.text('status', 'The result is uncertain. Please check the secure browser before doing this again.'));
    if (this._state === 'completed' || this._state === 'cancelled') return render.plan(render.text('status', 'This task is closed. Start a new request when you are ready.'));
    if (/^(?:cancel|stop|no)$/i.test(text.trim())) {
      this.revoked = true; this.pending = undefined; this.takeover = undefined; this.paymentPreview = undefined; this._state = 'cancelled';
      return render.plan(render.text('status', this.busy ? 'Cancellation requested. An action may already be in progress; I’ll report its result.' : 'Cancelled. Nothing else will be submitted.'));
    }
    if (this.busy) return render.plan(render.text('status', 'I’m still checking that action. Please wait for the result.'));
    if (this._state === 'awaiting_handoff') return render.plan(render.text('status', 'Please finish in your private browser. I’ll resume when it confirms completion.'));
    if (this._state === 'awaiting_approval') {
      const pending = this.pending!;
      if (text.trim() === `approve ${pending.approval.id}`) return this.commit(author);
      if (/^(yes|ok|okay|approve|do it)$/i.test(text.trim())) return render.plan(render.text('approval', `Please reply “approve ${pending.approval.id}” to approve only the details shown, or “cancel”.`));
    }
    if (this._state === 'choosing') {
      const index = parseSelection(text, this.options);
      if (index !== null) {
        this.selected = copy(this.options[index]!); this._state = 'reviewing';
        return this.makePreview();
      }
      if (/^#?\d+$/.test(text.trim()) || text.trim().split(/\s+/).length === 1) return render.plan(render.text('choice', 'Please choose one of the listed numbers or names.'));
    }
    // Correcting requirements always invalidates an earlier choice/approval.
    const lastQuestion = this.requirement ? neededQuestions(this.requirement)[0] : undefined;
    let normalized = text;
    if (this._state === 'collecting' && lastQuestion && lastQuestion.slot !== 'domain' && !/[;\n:]/.test(text) && text.trim().split(/\s+/).length <= 3) {
      const key = lastQuestion.slot;
      normalized = `${key}: ${text.trim()}`;
    }
    this.transcript.push({ role: 'user', text: normalized });
    return this.refresh();
  }
  private async refresh(): Promise<MessagePlan> {
    this.pending = undefined; this.selected = undefined; this.options = []; this._flags = [];
    this.requirement = requirements((this.config.interpret ?? interpret)(this.transcript), this.config.fakeProfile);
    const qs = neededQuestions(this.requirement);
    if (qs.length) { this._state = 'collecting'; return render.question(qs[0]!); }
    this.busy = true;
    try {
      this.config.emit?.(render.progress());
      const options = await this.config.browser.search(copy(this.requirement));
      if (this.revoked) return render.plan(render.text('status', 'Cancelled before any submission.'));
      this.options = copy(options.slice(0, 3));
      if (!this.options.length) { this._state = 'collecting'; return render.plan(render.text('status', 'I couldn’t find a match. Would you like to change your requirements?')); }
      if (new Set(this.options.map(o => o.id)).size !== this.options.length) throw new Error('Duplicate option ids');
      // A single advisory pick, no silent selection.
      const pick = this.options.reduce((best, o, i, all) => o.price.minor < all[best]!.price.minor ? i : best, 0);
      const result = render.shortlist(this.options, pick);
      this._state = 'choosing'; return result;
    } finally { this.busy = false; }
  }
  private async makePreview(): Promise<MessagePlan> {
    this.busy = true;
    try {
      const p = copy(await this.config.browser.preview(copy(this.selected!), copy(this.requirement!)));
      if (this.revoked) return render.plan(render.text('status', 'Cancelled before any submission.'));
      render.money(p.total);
      this._flags = mismatchFlags(p, this.requirement!, this.selected!);
      if (this._flags.length) { this._state = 'reviewing'; this.pending = undefined; return render.preview(p, this._flags); }
      const approval: Approval = { id: this.uid(), ownerId: this.config.ownerId, taskId: this.config.taskId, fingerprint: fingerprint(p), expiresAt: this.config.now() + 300_000 };
      const result = render.preview(p, [], approval.id);
      this.pending = { preview: p, approval }; this._state = 'awaiting_approval'; return result;
    } finally { this.busy = false; }
  }
  private async commit(author: UserEnvelope): Promise<MessagePlan> {
    const pending = this.pending;
    if (!pending || this.config.now() >= pending.approval.expiresAt) {
      this.pending = undefined; this._state = 'reviewing';
      return render.plan(render.text('status', 'That approval has expired. Please ask for a fresh preview.'));
    }
    this.owner(author);
    this.busy = true; this._state = 'executing'; this.pending = undefined; // consume before first await
    try {
      const current = copy(await this.config.browser.preview(copy(this.selected!), copy(this.requirement!)));
      if (this.revoked) return render.plan(render.text('status', 'Cancelled before any submission.'));
      if (this.config.now() >= pending.approval.expiresAt) {
        this._state = 'reviewing'; return render.plan(render.text('status', 'That approval has expired. Please ask for a fresh preview.'));
      }
      if (fingerprint(current) !== pending.approval.fingerprint) {
        this._flags = mismatchFlags(current, this.requirement!, this.selected!);
        if (!this._flags.length) this._flags = ['option']; // any changed action requires a new review
        this._state = 'reviewing';
        return render.preview(current, this._flags);
      }
      if (pending.approval.ownerId !== author.actorId || pending.approval.taskId !== this.config.taskId) throw new Error('Approval binding changed');
      if (current.kind === 'pay') {
        this.paymentPreview = current; this._state = 'awaiting_handoff';
        return render.plan(render.text('handoff', 'Please complete payment approval in the secure browser. Do not send passwords or verification codes here.'));
      }
      const result = await this.config.browser.commit(current, copy(pending.approval));
      const message = render.receipt(result);
      this._state = 'completed'; return message;
    } catch {
      this._state = 'unknown';
      return render.plan(render.text('status', 'The result is uncertain. Please check the secure browser before doing this again.'));
    } finally { this.busy = false; }
  }
  pauseForHandoff(grant: TakeoverGrant, author: UserEnvelope): MessagePlan {
    this.owner(author);
    if (this.busy || ['completed','cancelled','unknown'].includes(this._state)) throw new Error('Cannot pause this task');
    const now = this.config.now();
    const url = new URL(grant.url);
    if (this.usedGrantIds.has(grant.id) || (this.paymentPreview && grant.reason !== 'payment') || grant.ownerId !== author.actorId || grant.taskId !== this.config.taskId || grant.browserSessionId !== this.config.browserSessionId || grant.ownerAuthenticated !== true || grant.singleUse !== true || grant.expiresAt <= now || grant.expiresAt > now + 300_000 || url.protocol !== 'https:' || !url.hostname.endsWith('.invalid') || url.username || url.password || grant.url.length > 240 || !['otp','password','captcha','payment'].includes(grant.reason)) throw new Error('Invalid owner-bound takeover grant');
    this.usedGrantIds.add(grant.id);
    this.pending = undefined; this.takeover = copy(grant); this._state = 'awaiting_handoff';
    return render.handoff(grant);
  }
  /** Trusted authenticated callback, never derived from a WhatsApp/chat message. */
  async resumeAfterHandoff(completion: Pick<TakeoverGrant, 'id' | 'ownerId' | 'taskId' | 'browserSessionId' | 'reason'> & { success: boolean }): Promise<MessagePlan> {
    const now = this.config.now();
    const g = this.takeover;
    if (this.busy || this._state !== 'awaiting_handoff' || !g || !completion.success || g.expiresAt <= now || g.id !== completion.id || g.ownerId !== completion.ownerId || g.taskId !== completion.taskId || g.browserSessionId !== completion.browserSessionId || g.reason !== completion.reason) throw new Error('Invalid takeover completion');
    this.takeover = undefined;
    if (this.paymentPreview) {
      this.busy = true;
      try {
        const result = await this.config.browser.readReceipt(copy(this.paymentPreview));
        this.paymentPreview = undefined;
        if (!result) { this._state = 'unknown'; return render.plan(render.text('status', 'The result is uncertain. Please check the secure browser before doing this again.')); }
        const message = render.receipt(result); this._state = 'completed'; return message;
      } catch { this._state = 'unknown'; return render.plan(render.text('status', 'The result is uncertain. Please check the secure browser before doing this again.')); }
      finally { this.busy = false; }
    }
    if (this.selected) { this._state = 'reviewing'; return this.makePreview(); }
    return this.refresh();
  }
}
