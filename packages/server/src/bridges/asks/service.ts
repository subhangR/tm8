/**
 * L4 bridge asks (task 01a2451f-387e; migration 448; contract
 * packages/contract/src/bridge-asks.ts). Off by default: main.ts builds this
 * only when TM8_BRIDGE_ASKS is on.
 *
 *   open     an agent asks one linked member of a bridged conversation to
 *            choose, approve one exact gated action, or give a one-time value.
 *            The notice is rendered here; for an approval it is rendered ONLY
 *            from the GatedActionFields, whose digest must equal the one the
 *            asker passed (else `digest_mismatch`).
 *   intercept  the inbound door asks, inside its transaction and before the
 *            message is stored, whether a message answers an ask. A one-time
 *            value goes to the OneTimeValueSink at once and the stored (and
 *            never routed) copy says only HIDDEN_BODY.
 *   get      the asker reads the outcome: the chosen option, the token (an
 *            approval; held in memory until it is spent or expires, only its
 *            sha256 is in the database), or the one-time value's handle.
 *   consume  L3's ApprovalTokenVerifier: single-use, action-bound, expiring.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import {
  APPROVAL_TOKEN_PATTERN,
  CollabError,
  gatedActionDigest,
  validateGatedActionFields,
  ONE_TIME_INPUT_FORMATS,
  type ApprovalConsumeResult,
  type ApprovalTokenVerifier,
  type GatedActionFields,
  type OneTimeInputFormat,
  type OneTimeValueSink,
} from '@tm8/contract';

import type { Db, Querier } from '../../db/types.js';
import { bridgesWorkerClaims, postBridgeNotice } from '../outbox.js';
import {
  HIDDEN_BODY,
  HIDDEN_LATE_BODY,
  UNQUOTED_FORMATS,
  formatLabel,
  parseAnswer,
  renderAsk,
  type AskOption,
  type AskRow,
} from './answer.js';

export const DEFAULT_ASK_TTL_SECONDS = 900;
export const DEFAULT_TOKEN_TTL_SECONDS = 900;
/** How long a one-time value waits in the sink for the task to use it. */
export const ONE_TIME_VALUE_TTL_MS = 10 * 60_000;

export interface OpenAskInput {
  bridgeId: string;
  approverMemberId: string;
  taskId?: string | null;
  ttlSeconds?: number;
  ask:
    | { kind: 'choice'; prompt: string; options: AskOption[] }
    | { kind: 'approval'; action: GatedActionFields; actionDigest: string }
    | { kind: 'one_time_input'; prompt: string; format: OneTimeInputFormat };
}

/** What the asker sees. Never a one-time value; the token only for an approved, unspent ask. */
export interface AskView {
  id: string;
  kind: AskRow['kind'];
  status: AskRow['status'];
  bridgeId: string;
  taskId: string | null;
  expiresAt: string;
  noticeMessageId: string | null;
  delivery: 'pending' | 'refused' | null;
  optionId?: string;
  grant?: { id: string; token: string; actionDigest: string; expiresAt: string };
  tokenSpent?: boolean;
  secretRef?: { kind: 'secret-ref'; handle: string };
}

/** The inbound door's seam (routes.ts). Called inside the inbound transaction. */
export interface BridgeInboundInterceptor {
  intercept(text: string, ctx: {
    q: Querier;
    bridgeId: string;
    senderExternalId: string;
    replyToExternalMessageId: string | null;
    hasMedia: boolean;
  }): Promise<BridgeInterception | null>;
}

export interface BridgeInterception {
  /** What is stored instead of the person's words. */
  body: string;
  /** Media are never fetched for a hidden reply (a photo of a passport). */
  dropMedia: boolean;
  /** Runs after the inbound transaction commits: the acknowledgement notice. */
  afterCommit(storedMessageId: string | null): Promise<void>;
}

export interface BridgeAsks extends BridgeInboundInterceptor, ApprovalTokenVerifier {
  open(identityId: string, input: OpenAskInput): Promise<AskView>;
  get(identityId: string, askId: string): Promise<AskView>;
  cancel(identityId: string, askId: string): Promise<AskView>;
  expire(): Promise<number>;
}

export interface BridgeAsksDeps {
  db: Db;
  sink: OneTimeValueSink;
  /** Posts a bridge notice; postBridgeNotice in production. */
  notice?: typeof postBridgeNotice;
  now?: () => number;
  log?: (line: string) => void;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function mintToken(): string {
  return `tm8a_${randomBytes(32).toString('base64url')}`;
}

function invalid(message: string, reason: string): CollabError {
  return new CollabError('invalid_input', message, { details: { reason } });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validates and normalises an open request; throws invalid_input. Pure, exported for the unit test. */
export function validateOpenAsk(input: OpenAskInput): OpenAskInput {
  if (!UUID.test(input.bridgeId)) throw invalid('bridgeId must be a uuid', 'bad_bridge');
  if (!UUID.test(input.approverMemberId)) throw invalid('approverMemberId must be a member id', 'bad_approver');
  if (input.taskId != null && !UUID.test(input.taskId)) throw invalid('taskId must be a task id', 'bad_task');
  const ttl = input.ttlSeconds ?? DEFAULT_ASK_TTL_SECONDS;
  if (!Number.isInteger(ttl) || ttl < 60 || ttl > 3600) throw invalid('ttlSeconds must be 60..3600', 'bad_ttl');
  const a = input.ask;
  if (a.kind === 'choice') {
    if (!a.prompt?.trim() || a.prompt.length > 1000) throw invalid('prompt must be 1..1000 characters', 'bad_prompt');
    if (!Array.isArray(a.options) || a.options.length < 2 || a.options.length > 9) throw invalid('a choice has 2..9 options', 'bad_options');
    const ids = new Set<string>();
    const options = a.options.map((o, i) => {
      const id = String(o.id ?? i + 1).trim();
      const label = String(o.label ?? '').trim();
      if (!id || id.length > 64 || !label || label.length > 120 || (o.detail != null && String(o.detail).length > 200)) {
        throw invalid('each option needs an id (≤64) and a label (≤120), detail ≤200', 'bad_options');
      }
      if (ids.has(id.toLowerCase())) throw invalid('option ids must be unique', 'bad_options');
      ids.add(id.toLowerCase());
      return { id, label, ...(o.detail ? { detail: String(o.detail).trim() } : {}) };
    });
    return { ...input, ttlSeconds: ttl, ask: { kind: 'choice', prompt: a.prompt.trim(), options } };
  }
  if (a.kind === 'approval') {
    const raw = a.action;
    const problems = raw && typeof raw === 'object' ? validateGatedActionFields(raw) : ['action is required'];
    if (problems.length > 0) throw invalid(`action: ${problems.join('; ')}`, 'bad_action');
    // The digest hashes the fields AS GIVEN, so nothing is normalised here.
    // What cannot be shown faithfully in one WhatsApp line is refused, never rewritten.
    if (raw.label.length > 200 || /[\r\n\t\u0000-\u001f]/.test(raw.label)) throw invalid('action.label must be one line of at most 200 characters', 'bad_action');
    if (raw.summaryLines.length > 8 || raw.summaryLines.some((l) => l.length > 300 || /[\r\n\t\u0000-\u001f]/.test(l))) {
      throw invalid('action.summaryLines must be at most 8 single lines of at most 300 characters', 'bad_action');
    }
    // Coordinator rule: a step that charges money (paid seat, baggage) is a
    // `pay` with its amount, never a check_in/submit, so the price rule holds.
    if ((raw.kind === 'check_in' || raw.kind === 'submit') && (raw.amountMinor ?? 0) > 0) {
      throw invalid(`a ${raw.kind} that charges money must be asked as pay`, 'bad_action');
    }
    const action: GatedActionFields = {
      taskId: raw.taskId, kind: raw.kind, origin: raw.origin, label: raw.label, summaryLines: [...raw.summaryLines],
      ...(raw.amountMinor !== undefined ? { amountMinor: raw.amountMinor, currency: raw.currency } : {}),
    };
    if (!input.taskId || action.taskId !== input.taskId) {
      throw invalid('an approval names its task, and action.taskId must be that task', 'wrong_task');
    }
    // Ruling (a): what the person reads is rendered from these fields, so
    // their digest must be the one the asker will spend.
    const digest = gatedActionDigest(action);
    if (String(a.actionDigest ?? '').toLowerCase() !== digest) {
      throw invalid('actionDigest does not match the action fields', 'digest_mismatch');
    }
    return { ...input, ttlSeconds: ttl, ask: { kind: 'approval', action, actionDigest: digest } };
  }
  if (a.kind === 'one_time_input') {
    if (!a.prompt?.trim() || a.prompt.length > 500) throw invalid('prompt must be 1..500 characters', 'bad_prompt');
    if (!ONE_TIME_INPUT_FORMATS.includes(a.format)) throw invalid('unknown one-time format', 'bad_format');
    if (!input.taskId) throw invalid('a one-time input names the task that will use it', 'wrong_task');
    return { ...input, ttlSeconds: ttl, ask: { kind: 'one_time_input', prompt: a.prompt.trim(), format: a.format } };
  }
  throw invalid('ask.kind must be choice, approval or one_time_input', 'bad_kind');
}

interface Candidates { quoted: (AskRow & { mayAnswer: boolean }) | null; open: AskRow[] }

export function createBridgeAsks(deps: BridgeAsksDeps): BridgeAsks {
  const notice = deps.notice ?? postBridgeNotice;
  const now = deps.now ?? Date.now;
  /** Plain tokens of approved, unspent asks, for their asker only. Memory: a restart means ask again. */
  const tokens = new Map<string, { token: string; expiresAt: number }>();
  const deliveries = new Map<string, 'pending' | 'refused'>();

  const worker = <T>(fn: string, args: unknown[]) => deps.db.rpc<T>(bridgesWorkerClaims(), fn, args);

  function view(row: AskRow): AskView {
    const out: AskView = {
      id: row.id, kind: row.kind, status: row.status, bridgeId: row.bridgeId, taskId: row.taskId ?? null,
      expiresAt: row.expiresAt, noticeMessageId: row.noticeMessageId ?? null, delivery: deliveries.get(row.id) ?? null,
    };
    if (row.kind === 'choice' && row.status === 'answered' && row.answer?.optionId) out.optionId = row.answer.optionId;
    if (row.kind === 'one_time_input' && row.status === 'answered' && row.answer?.handle) {
      out.secretRef = { kind: 'secret-ref', handle: row.answer.handle };
    }
    if (row.kind === 'approval' && row.status === 'answered') {
      out.tokenSpent = row.tokenSpent === true;
      const held = tokens.get(row.id);
      if (held && held.expiresAt > now() && !row.tokenSpent) {
        out.grant = { id: row.id, token: held.token, actionDigest: row.actionDigest!, expiresAt: new Date(held.expiresAt).toISOString() };
      } else if (held) {
        tokens.delete(row.id);
      }
    }
    return out;
  }

  async function load(identityId: string, askId: string): Promise<AskRow> {
    if (!UUID.test(askId)) throw new CollabError('not_found', 'ask not found');
    const row = await worker<AskRow | null>('bridge_ask_get', [askId]);
    // Another identity's ask is not found, not forbidden: its existence is not theirs to learn.
    if (!row || row.requestedByIdentityId !== identityId) throw new CollabError('not_found', 'ask not found');
    return row;
  }

  async function acknowledge(row: AskRow, replyTo: string | null, text: string, key: string): Promise<void> {
    try {
      await notice(deps.db, { bridgeId: row.bridgeId, text, replyToMessageId: replyTo, idempotencyKey: `ask:${row.id}:${key}` });
    } catch (error) {
      deps.log?.(`[bridge asks] ${row.id}: acknowledgement failed: ${(error as Error).message}`);
    }
  }

  function settleText(row: AskRow): string {
    if (row.kind === 'choice') {
      const o = row.options?.find((x) => x.id === row.answer?.optionId);
      return `✓ got it: ${o ? o.label : row.answer?.optionId ?? ''}`;
    }
    if (row.kind === 'approval') {
      return row.status === 'answered'
        ? `✓ approved once. The agent may now do exactly this, within ${Math.round(DEFAULT_TOKEN_TTL_SECONDS / 60)} min.`
        : '✗ declined. Nothing was done.';
    }
    return `🔒 ${formatLabel(row.inputFormat ?? 'text')} received and passed to the task. It is hidden in tm8 and not saved.`;
  }

  return {
    async open(identityId, raw) {
      const input = validateOpenAsk(raw);
      const id = randomUUID();
      const a = input.ask;
      const row = await worker<AskRow>('bridge_ask_open', [JSON.stringify({
        id, bridgeId: input.bridgeId, taskId: input.taskId ?? null, requestedByIdentityId: identityId,
        approverMemberId: input.approverMemberId, kind: a.kind, ttlSeconds: input.ttlSeconds,
        prompt: a.kind === 'approval' ? 'approval' : a.prompt,
        options: a.kind === 'choice' ? a.options : null,
        inputFormat: a.kind === 'one_time_input' ? a.format : null,
        action: a.kind === 'approval' ? a.action : null,
        actionDigest: a.kind === 'approval' ? a.actionDigest : null,
      })]);
      const posted = await notice(deps.db, {
        bridgeId: row.bridgeId, text: renderAsk(row, now()), replyToMessageId: null, idempotencyKey: `ask:${id}:open`,
      });
      await worker('bridge_ask_set_notice', [id, posted.messageId]);
      deliveries.set(id, posted.delivery.status);
      return view({ ...row, noticeMessageId: posted.messageId });
    },

    async get(identityId, askId) {
      return view(await load(identityId, askId));
    },

    async cancel(identityId, askId) {
      await load(identityId, askId);
      const row = await worker<AskRow>('bridge_ask_cancel', [askId]);
      tokens.delete(askId);
      return view(row);
    },

    async expire() {
      const t = now();
      for (const [k, v] of tokens) if (v.expiresAt <= t) tokens.delete(k);
      return worker<number>('bridge_asks_expire', []);
    },

    async consume(token, action): Promise<ApprovalConsumeResult> {
      if (!token) return { ok: false, reason: 'missing' };
      if (!APPROVAL_TOKEN_PATTERN.test(token)) return { ok: false, reason: 'unknown' };
      const r = await worker<{ ok: boolean; reason?: string; tokenId?: string }>('bridge_ask_consume', [
        sha256(token), action.taskId, action.digest,
      ]);
      if (r.ok && r.tokenId) {
        tokens.delete(r.tokenId);
        return { ok: true, tokenId: r.tokenId };
      }
      const reason = r.reason as Extract<ApprovalConsumeResult, { ok: false }>['reason'];
      return { ok: false, reason: reason ?? 'unknown' };
    },

    async intercept(text, ctx) {
      const c = await ctx.q.rpc<Candidates>('bridge_ask_candidates', [ctx.bridgeId, ctx.senderExternalId, ctx.replyToExternalMessageId]);
      let ask: AskRow | null = null;
      let quoted = false;
      if (c.quoted) {
        quoted = true;
        if (!c.quoted.mayAnswer) {
          // A reply to a one-time ask from the wrong person, or after it
          // closed, is still hidden: it may hold the value. Others route as text.
          if (c.quoted.kind !== 'one_time_input') return null;
          return { body: HIDDEN_LATE_BODY, dropMedia: true, afterCommit: async () => undefined };
        }
        ask = c.quoted;
      } else if (c.open.length === 1) {
        ask = c.open[0]!;
      } else {
        return null;
      }
      const parsed = parseAnswer(ask, text);
      if (!quoted) {
        // Unquoted: only a well-formed answer to the sender's ONE open ask,
        // and for a one-time value only a distinctive format.
        if (parsed.kind === 'invalid') return null;
        if (ask.kind === 'one_time_input' && !UNQUOTED_FORMATS.includes(ask.inputFormat ?? 'text')) return null;
      }
      const row = ask;
      if (parsed.kind === 'invalid') {
        if (row.kind !== 'one_time_input') return null;
        // A quoted reply to a one-time ask that does not fit: hide it, ask again.
        return {
          body: HIDDEN_LATE_BODY,
          dropMedia: true,
          afterCommit: (mid) => acknowledge(row, mid, `That did not look like a ${formatLabel(row.inputFormat ?? 'text')}. Reply to the request again.`, `retry:${mid ?? randomUUID()}`),
        };
      }

      let settled: AskRow | null = null;
      let token: string | null = null;
      if (parsed.kind === 'value') {
        const { handle } = await deps.sink.put(parsed.value, {
          askId: row.id, taskId: row.taskId!, format: row.inputFormat ?? 'text', ttlMs: ONE_TIME_VALUE_TTL_MS,
        });
        settled = await ctx.q.rpc<AskRow | null>('bridge_ask_settle', [row.id, 'answered', JSON.stringify({ handle }), null, null]);
        if (!settled) (deps.sink as { discard?: (h: string) => void }).discard?.(handle);
      } else if (parsed.kind === 'choice' && row.kind === 'choice') {
        settled = await ctx.q.rpc<AskRow | null>('bridge_ask_settle', [row.id, 'answered', JSON.stringify({ optionId: parsed.optionId }), null, null]);
      } else if (parsed.kind === 'approve' && row.kind === 'approval') {
        token = mintToken();
        settled = await ctx.q.rpc<AskRow | null>('bridge_ask_settle', [row.id, 'answered', null, sha256(token), DEFAULT_TOKEN_TTL_SECONDS]);
      } else if (parsed.kind === 'decline' && row.kind === 'approval') {
        settled = await ctx.q.rpc<AskRow | null>('bridge_ask_settle', [row.id, 'declined', null, null, null]);
      }
      if (!settled) {
        return row.kind === 'one_time_input' ? { body: HIDDEN_LATE_BODY, dropMedia: true, afterCommit: async () => undefined } : null;
      }
      const final = settled;
      const plain = token;
      return {
        // A choice or a yes/no is not sensitive: the person's words are kept.
        body: final.kind === 'one_time_input' ? HIDDEN_BODY : text,
        dropMedia: final.kind === 'one_time_input',
        afterCommit: async (mid) => {
          if (plain && final.tokenExpiresAt) tokens.set(final.id, { token: plain, expiresAt: Date.parse(final.tokenExpiresAt) });
          await acknowledge(final, mid, settleText(final), 'settled');
        },
      };
    },
  };
}
