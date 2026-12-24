import { createHash } from 'node:crypto';
import { stillWorkingWarnings } from '../../../tracking/status-nudge.js';

import {
  CollabError,
  decodeCursor,
  encodeCursor,
  isCollabError,
  type AddMessageAttachmentsInput,
  type BridgeDelivery,
  type DeleteMessageInput,
  type HandoffDeliveryStatus,
  type HandoffRecordStatus,
  type HandoffView,
  type MessageDeliveryRecord,
  type MessageChatTurnRecord,
  type MessageDeliveryStatus,
  type MessageDeliveryView,
  type MessageView,
  type Page,
  type PatchMessageInput,
  type PostMessageInput,
  type SendHandoffInput,
  type WithdrawHandoffInput,
} from '@tm8/contract';
import type { IncomingMessageFacts } from '@tm8/prompt';

import { MICROS } from '../../entity-read.js';
import type { DbClaims, Querier } from '../../../db/types.js';
import type { OperationHandler, RequestContext } from '../../../http/types.js';
import {
  claimsFor,
  commandEnvelope,
  cursorInstant,
  cursorUuid,
  limitOf,
  requireParam,
  requireUuidParam,
} from '../../context.js';
import type { FacadeDeps } from '../../deps.js';
import { loadMessageViewsByIds } from '../../handlers/messages.js';
import {
  dispatchSessionMessages,
  type DeliveryDisposition,
  type MessageDeliveryPort,
} from './message-dispatch.js';
import { stampChatTurnTeam } from '../../../chat/turn-team.js';
import { MESSAGE_BODY_MAX, type PasteGuard } from '../../../vault/paste-guard.js';

export interface ReservedMessageDelivery {
  readonly deliveryId: string;
  readonly messageId: string;
  readonly targetWorkSessionId: string;
  readonly expiresAt: string;
  readonly content: string;
  readonly mode: 'send' | 'paste';
  /** It waits in the database (491), and is typed from there. */
  readonly kept?: boolean;
}

export interface MessageDeliveryIntent {
  readonly messageId: string;
  readonly targetWorkSessionId: string;
  readonly content: string;
  readonly mode: 'send' | 'paste';
}

/**
 * A chat turn the batch RPC queued (176). It is NOT a `MessageDeliveryIntent`:
 * a chat's ledger is `chat_turns`, whose delivery is the orchestrator draining
 * a queue rather than a write to a PTY, and `session_message_deliveries` could
 * not hold it anyway — its target column FKs `work_sessions`. Discriminated on
 * `kind` because both arrive in the same `deliveryIntents` array.
 */
export interface ChatTurnIntent {
  readonly kind: 'chat_turn';
  readonly messageId: string;
  readonly chatId: string;
  readonly turnId: string;
}

export type PostedIntent = MessageDeliveryIntent | ChatTurnIntent;

export interface MessageDeliveryReservationIntent extends MessageDeliveryIntent {
  readonly requestId: string;
  /** For a caller whose content names it. */
  readonly deliveryId?: string;
  /** Reserved for its refusal alone: `content` is never typed. */
  readonly refused?: boolean;
}

export interface ReservedMessageDeliveryAttempt extends ReservedMessageDelivery {
  readonly requestId: string;
  readonly principal: unknown;
}

/**
 * A pre-reserved attempt that is settled WITHOUT touching the PTY. Used when
 * the target session's pinned prompt policy cannot admit the rendered
 * envelope. It still carries the same minted principal as a real dispatch.
 */
export interface RejectedMessageDeliveryAttempt extends ReservedMessageDeliveryAttempt {
  readonly reason: string;
}

export interface MessageDeliveryDispatchOutcome {
  readonly outcome: 'delivered' | 'refused' | 'unknown' | 'waiting';
  readonly reason?: string;
}

export interface PreReservedMessageDeliveryAdapter {
  dispatch(attempt: ReservedMessageDeliveryAttempt): Promise<MessageDeliveryDispatchOutcome>;
  reject(attempt: RejectedMessageDeliveryAttempt): Promise<MessageDeliveryDispatchOutcome>;
}

export interface HandoffDispatch {
  readonly handoffId: string;
  readonly requestId: string;
  readonly targetWorkSessionId: string;
  readonly sessionEpoch: string | null;
  readonly envelopeHash: string;
  readonly content: string;
  readonly mode: 'send' | 'paste';
}

export interface HandoffDeliveryAdapter {
  /** Resolves only after the real proc.write attempt or an explicit refusal. */
  writeAttempt(dispatch: HandoffDispatch): Promise<MessageDeliveryDispatchOutcome>;
}

export interface W2MessagesHandoffsServiceOptions {
  /**
   * Server-owned provenance resolver. It reads the validated command envelope
   * and gives a token-pinned agent session precedence; SQL authorizes the
   * resulting session against the resolved actor before writing authored_from.
   */
  readonly resolveAuthoredFromWorkSessionId?: (ctx: RequestContext) => Promise<string | null>;
  /**
   * The CHAT half of the same provenance (176), and deliberately a separate
   * seam: a message has exactly one source, so the two resolvers must not be
   * one function that picks. This one has no envelope arm at all — a chat id is
   * never accepted from request input, only from the bearer's own
   * `runtime_chat_id`, which is the fact the SQL door authorizes against.
   */
  readonly resolveAuthoredFromChatId?: (ctx: RequestContext) => Promise<string | null>;
  /** Server-owned first-attempt PTY epoch; never accepted from request input. */
  readonly resolveTargetWorkSessionEpoch?: (
    targetWorkSessionId: string,
    ctx: RequestContext,
  ) => Promise<string | null>;
  readonly messageDelivery?: {
    /** G11 owns contact authorization, B2, and the existing reserve RPC. */
    readonly reserve: (
      intent: MessageDeliveryReservationIntent,
    ) => Promise<ReservedMessageDelivery | null>;
    readonly adapter: PreReservedMessageDeliveryAdapter;
    readonly principalFor: (reservation: ReservedMessageDelivery) => unknown;
  };
  readonly handoffDelivery?: HandoffDeliveryAdapter;
  /**
   * Post-commit wake seam for TM8 Chat. It receives the already-projected
   * messages and can only schedule work; message persistence never depends on
   * the callback succeeding.
   */
  readonly onMessagesCommitted?: (
    requesterIdentityId: string,
    messages: readonly MessageView[],
  ) => void;
  /**
   * The chat paste guard (vault/paste-guard.ts), present only with TM8_VAULT_PASTE_GUARD=on. It
   * reads only a message a PERSON wrote: no session and no chat source. A post is stored with its
   * secret-shaped spans redacted and answers a `vault_paste_redacted` warning; an edit that holds
   * one is refused.
   */
  readonly pasteGuard?: PasteGuard;
}

interface BatchRpcResult {
  readonly messageBatchId: string;
  readonly messageIds: string[];
  readonly deliveryIntents?: PostedIntent[];
}

interface SessionReplyRoute {
  readonly targetMessageId: string;
  readonly targetWorkSessionId: string;
  readonly messageBatchId: string;
  readonly senderActorId: string;
  readonly senderActorKind: 'member' | 'team_member';
  readonly sourceAnchorId: string;
  readonly sourceAnchorKind: string;
  readonly sourceMessageId: string;
  readonly threadParentMessageId: string | null;
  readonly threadRootMessageId: string;
  readonly body: string;
  readonly attachments: ReadonlyArray<{
    fileEntityId: string;
    name: string;
    mime?: string | null;
  }>;
  readonly addressingKind: 'channel_mention' | 'direct_message' | 'anchored_message';
  readonly contextAnchors: ReadonlyArray<{ id: string; kind: string }>;
  readonly rollingControlMaxBytes: number;
  readonly sessionInputAllowed: boolean;
}

interface ResolvedSessionReply {
  readonly anchorId: string;
  readonly parentMessageId: string;
  readonly addressingKind: SessionReplyRoute['addressingKind'];
}

interface MessageCommandRpcResult {
  readonly messageId: string;
}

interface DeliveryRow {
  id: string;
  message_id: string;
  source_work_session_id: string | null;
  target_work_session_id: string;
  status: string;
  attempt_no: number;
  failure_reason: string | null;
  reserved_at: Date | string;
  claimed_at: Date | string | null;
  settled_at: Date | string | null;
  updated_at: Date | string;
}

interface PrepareHandoffRpcResult {
  readonly handoff: HandoffView;
  readonly dispatch: HandoffDispatch | null;
}

type ClaimHandoffRpcResult =
  | { readonly state: 'claimed' }
  | { readonly state: 'settled'; readonly handoff: HandoffView };

interface HandoffListRow {
  readonly view: HandoffView;
  /**
   * The keyset value, as microsecond TEXT straight from Postgres.
   *
   * THE TELL THIS FIELD USED TO CARRY: it was typed `Date | string` and the
   * query selected `h.created_at` RAW. A `to_char` column is TEXT and can only
   * ever be a string — admitting `Date` is the signature of a raw `timestamptz`
   * wearing the safe name, and it is exactly what let `iso()` be applied to it
   * without a type error. The name looked like the defended pattern in
   * edges-placements and entities-commands-tracking; the treatment was not.
   * That is the shape that survives review, so it is called out here rather
   * than quietly corrected: prefer `cursor_*: string`, required.
   */
  readonly cursor_created_at: string;
  readonly id?: string;
}

interface RequestAccess {
  readonly claims: DbClaims;
  readonly viewerIdentityId: string;
}

interface PendingHandoff {
  readonly fingerprint: string;
  readonly promise: Promise<HandoffView>;
}

const DELIVERY_STATUSES = new Set<MessageDeliveryStatus>([
  'pending', 'dispatching', 'delivered', 'failed_retryable',
  'failed_permanent', 'unknown', 'expired', 'cancelled',
]);
const HANDOFF_DELIVERY_STATUSES = new Set<HandoffDeliveryStatus>([
  'prepared', 'dispatching', 'delivered', 'refused', 'unknown',
]);
const HANDOFF_RECORD_STATUSES = new Set<HandoffRecordStatus>([
  'pending', 'recorded', 'failed', 'withdrawn',
]);

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : iso(value);
}

function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function normalizeG04Reason(error: unknown): never {
  if (isCollabError(error)) {
    const details = error.details as Record<string, unknown> | undefined;
    const reason = typeof details?.detail === 'string' ? details.detail : undefined;
    if (reason && ['message_batch_identity_mismatch', 'handoff_forbidden', 'handoff_target_not_live',
      'handoff_parent_session_required', 'handoff_parent_actor_mismatch', 'handoff_target_not_own_child'].includes(reason)) {
      const { detail: _detail, ...rest } = details ?? {};
      throw new CollabError(error.code, error.message, {
        details: { ...rest, reason },
        current: error.current,
      });
    }
  }
  throw error;
}

async function withG04Reasons<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    normalizeG04Reason(error);
  }
}

function uniqueIds(values: readonly string[], field: string, max = 16): string[] {
  const result = [...new Set(values)];
  if (result.length !== values.length || result.length > max) {
    throw new CollabError('invalid_input', `${field} must contain at most ${max} unique ids`);
  }
  return result;
}

function listValues(search: URLSearchParams, name: string): string[] {
  return search.getAll(name).flatMap((value) => value.split(',')).filter(Boolean);
}

function enumFilter<T extends string>(
  search: URLSearchParams,
  name: string,
  allowed: ReadonlySet<T>,
): T[] {
  const values = [...new Set(listValues(search, name))];
  if (values.some((value) => !allowed.has(value as T))) {
    throw new CollabError('invalid_input', `${name} contains an unsupported status`);
  }
  // Canonical order. The SQL matches with `= any(...)`, which is order
  // insensitive, so two spellings of one filter must not fingerprint
  // differently or a keyset cursor would be rejected across an equivalent
  // reordered request.
  return values.sort() as T[];
}

async function accessFor(
  deps: FacadeDeps,
  ctx: RequestContext,
  mutation = false,
): Promise<RequestAccess> {
  const owner = await deps.owner();
  if (ctx.identity.kind === 'anonymous') {
    throw new CollabError('unauthenticated', 'authentication is required');
  }
  const viewerIdentityId = ctx.identity.kind === 'auto-owner'
    ? owner.identityId
    : ctx.identity.identityId;
  if (!viewerIdentityId) {
    throw new CollabError('unauthenticated', 'bearer identity is unresolved');
  }
  const base = claimsFor(owner, ctx, mutation ? commandEnvelope(ctx) : {});
  return {
    viewerIdentityId,
    claims: {
      ...base,
      identityId: viewerIdentityId,
      // K6 (W3): a space-pinned session never holds node admin.
      nodeAdmin: ctx.identity?.sessionSpaceId ? false : viewerIdentityId === owner.identityId ? owner.isNodeAdmin : false,
    },
  };
}

async function loadOneMessage(
  q: Querier,
  id: string,
  viewerIdentityId: string,
): Promise<MessageView> {
  const message = (await loadMessageViewsByIds(q, [id], viewerIdentityId))[0];
  if (!message) throw new CollabError('not_found', `no readable message: ${id}`);
  return message;
}

function deliveryRecord(row: DeliveryRow): MessageDeliveryRecord {
  if (!DELIVERY_STATUSES.has(row.status as MessageDeliveryStatus)) {
    throw new CollabError('upstream_unavailable', 'stored delivery has an invalid status');
  }
  return {
    deliveryId: row.id,
    messageId: row.message_id,
    sourceWorkSessionId: row.source_work_session_id,
    targetWorkSessionId: row.target_work_session_id,
    status: row.status as MessageDeliveryStatus,
    attemptNo: Number(row.attempt_no),
    failureReason: row.failure_reason,
    reservedAt: iso(row.reserved_at),
    claimedAt: isoOrNull(row.claimed_at),
    settledAt: isoOrNull(row.settled_at),
    updatedAt: iso(row.updated_at),
  };
}

/**
 * The `attribution=` label on a delivered message's `<trusted_control>` envelope.
 *
 * THIS USED TO BE THE LITERAL `'verified'`, written inline at the call site.
 * Every PTY-delivered message therefore claimed the highest trust label this
 * protocol has, unconditionally — a fail-OPEN default, and the one shape that
 * must never survive review in a trust boundary. It is spelled as a function
 * here so the label has exactly one origin and that origin is evidence.
 *
 * WHAT `verified` MEANS. Not "the author is who they say" and not "a human sent
 * it" — it means A SESSION-BOUND CREDENTIAL AUTHORED THIS, which is precisely
 * what the `authored_from` edge (message -> work_session) records. 076:41-56
 * states the rule and its measurement: over the whole message table, members
 * (humans on a bearer token) hold 541 messages and ZERO `authored_from` edges,
 * while team members hold 129 and 127. The two exceptions are `--as`
 * impersonation from a human's token, which sharpens the rule rather than
 * weakening it: the discriminator is the CREDENTIAL, not the author's kind.
 * `edges_authored_from_source_idx` is UNIQUE on `src_id` for the session/chat
 * origin (bridge provenance edges sit outside it, 396), so the origin is
 * single-valued and cannot resolve to one of several sessions.
 *
 * WHY THE TS-SIDE VALUE IS EXACT AND NOT A GUESS. `w2_post_message_batch`
 * (019:433-443, 468-474) admits no third outcome for a non-null source session:
 * it authorizes the session against the resolved actor — same space, live, and
 * `participates_in` — and RAISES 42501 when that fails, otherwise it writes
 * `authored_from` for EVERY message in the batch. There is no path on which a
 * non-null session is silently dropped and no path on which the edge is written
 * without one. So "the server resolver produced a session id and the batch
 * committed" and "this message carries `authored_from`" are the same fact, and
 * the routes being rendered are always messages of that just-committed batch.
 *
 * FAIL CLOSED. Every other input — no resolver configured, a resolver that
 * returned null, a blank id — is `recorded_only`. The label is raised only by
 * positive evidence, never by the absence of contrary evidence.
 */
function senderAttributionFor(
  authoredFromWorkSessionId: string | null | undefined,
): IncomingMessageFacts['senderAttribution'] {
  return typeof authoredFromWorkSessionId === 'string' && authoredFromWorkSessionId.length > 0
    ? 'verified'
    : 'recorded_only';
}

interface ClosedSessionRow {
  entity_id: string;
  status: string;
  outcome: string | null;
}

/**
 * D2 (owner ruling, 6 Oct): the answer a sender gets when the session it
 * addressed has no live process. The message is stored on the anchor — durable,
 * readable when the session is resumed — but no live copy exists, and the
 * sender is told so instead of hearing nothing.
 */
export function closedRecipientDisposition(row: ClosedSessionRow, targetMessageId: string): DeliveryDisposition {
  const work = row.outcome === 'completed' ? 'completed' : row.outcome === 'stopped' ? 'stopped' : 'not completed';
  return {
    targetMessageId,
    targetWorkSessionId: row.entity_id,
    status: 'undelivered',
    reason: 'recipient_session_closed',
    detail: `session ${row.entity_id} is closed (${work}, process ${row.status}); not delivered live — the message is stored on its anchor`,
  };
}

export class W2MessagesHandoffsService {
  private readonly pendingHandoffs = new Map<string, PendingHandoff>();

  constructor(
    private readonly deps: FacadeDeps,
    private readonly options: W2MessagesHandoffsServiceOptions = {},
  ) {}

  readonly post: OperationHandler = async (ctx) => {
    const received = ctx.body as PostMessageInput;
    const { claims, viewerIdentityId } = await accessFor(this.deps, ctx, true);
    const sourceWorkSessionId = this.options.resolveAuthoredFromWorkSessionId
      ? await this.options.resolveAuthoredFromWorkSessionId(ctx)
      : null;
    const sourceChatId = this.options.resolveAuthoredFromChatId
      ? await this.options.resolveAuthoredFromChatId(ctx)
      : null;
    // MSG 6 Journey A step 3: a person's secret-shaped text is redacted before anything stores,
    // routes or bridges the body. Redaction is deterministic, so a retry with the same
    // clientMutationId replays the same body.
    const paste = this.options.pasteGuard && sourceWorkSessionId === null && sourceChatId === null
      ? this.options.pasteGuard.redact(received.body, MESSAGE_BODY_MAX)
      : null;
    if (paste && !paste.fits) throw this.options.pasteGuard!.tooLong(paste.kinds);
    const input: PostMessageInput = paste && paste.kinds.length > 0 ? { ...received, body: paste.text } : received;
    const pasteWarning = paste && paste.kinds.length > 0 ? this.options.pasteGuard!.warning(paste.kinds) : null;
    const requestedAnchorIds = uniqueIds(input.anchorIds, 'anchorIds');
    const mentionIds = uniqueIds(input.mentionIds ?? [], 'mentionIds');
    const attachmentIds = uniqueIds(input.attachmentIds ?? [], 'attachmentIds');
    // @tag pokes: sessions to WAKE without anchoring the message on them —
    // the only route to a session from a threaded reply, where a second
    // anchor is impossible (019: a reply has exactly one anchor). Validated
    // in the routes RPC (live work_session, same space), delivered through
    // the same 072/076 route rows as every other session copy.
    const pokeSessionIds = uniqueIds(input.pokeSessionIds ?? [], 'pokeSessionIds');
    if (!input.replyToMessageId && requestedAnchorIds.length === 0) {
      throw new CollabError('invalid_input', 'anchorIds must not be empty');
    }
    if (input.replyToMessageId && !sourceWorkSessionId) {
      throw new CollabError('forbidden', 'message reply requires a work-session-bound credential');
    }
    if (Math.max(1, requestedAnchorIds.length) * attachmentIds.length > 64) {
      throw new CollabError('invalid_input', 'anchor × attachment pairs must not exceed 64');
    }

    const stored = await withG04Reasons(() => this.deps.db.tx(claims, async (q) => {
      let anchorIds = requestedAnchorIds;
      let parentMessageId = input.parentMessageId ?? null;
      if (input.replyToMessageId) {
        const resolved = await q.rpc<ResolvedSessionReply>('w2_resolve_session_message_reply', [
          input.replyToMessageId,
          sourceWorkSessionId,
        ]);
        anchorIds = [resolved.anchorId];
        parentMessageId = resolved.parentMessageId;
      }
      const result = await q.rpc<BatchRpcResult>('w2_post_message_batch', [
        anchorIds,
        input.body,
        parentMessageId,
        mentionIds,
        attachmentIds,
        sourceWorkSessionId,
        input.actorId ?? null,
        input.clientMutationId,
        // Per-turn chat mode (154): rides as an explicit RPC argument, written
        // to messages.requested_chat_mode; only meaningful for a chat anchor,
        // ignored otherwise.
        input.mode ?? null,
        // 176: the chat this message was authored FROM, off the bearer's own
        // session row. It writes `authored_from(message -> chat)` and — because
        // the self-guard is keyed on it — is what stops a chat waking itself.
        sourceChatId,
      ]);
      // 328: the Coordinator's team rides the TURN, never the body.
      await stampChatTurnTeam(q, result.messageIds, input.team);
      // §4.5, D76: *Reply here only*, marked before commit, which is when the
      // deferred outbound rule (398, 419) reads it.
      if (input.hereOnly) await q.rpc('mark_bridge_here_only', [result.messageIds]);
      // FOUR target classes come back from here, not one: the anchor when it
      // IS a work_session (072), the session being answered (076), the caller's
      // explicit pokes (099), and — since 121 — every LIVE session with a
      // `working_on` edge to a TASK this batch is anchored on. That last one is
      // what makes `message send --to <task-id>` reach anybody; before it, a
      // message on a task returned zero routes and woke nobody. The class is
      // entirely inside the RPC, which is why nothing here changed for it.
      const routeResult = await q.rpc<SessionReplyRoute[]>('w2_record_session_message_routes', [
        result.messageIds,
        input.replyToMessageId ? anchorIds[0] : input.conversationAnchorId ?? null,
        pokeSessionIds.length > 0 ? pokeSessionIds : null,
      ]);
      const routes = Array.isArray(routeResult) ? routeResult : [];
      const messages = await loadMessageViewsByIds(q, result.messageIds, viewerIdentityId);
      if (messages.length !== result.messageIds.length) {
        throw new CollabError('upstream_unavailable', 'stored message batch could not be reloaded');
      }
      // D1b — the parent-message excerpt. Routes carry the thread parent as an
      // ID only; load the bodies here, in the same tx, under the SAME viewer
      // claims (RLS-safe: an unreadable parent is simply absent from the map,
      // so its delivery renders without an excerpt — never an error).
      const parentIds = [
        ...new Set(
          routes
            .map((route) => route.threadParentMessageId)
            .filter((id): id is string => id != null),
        ),
      ];
      const parentViews =
        parentIds.length > 0 ? await loadMessageViewsByIds(q, parentIds, viewerIdentityId) : [];
      const parentsById = new Map(parentViews.map((view) => [view.id, view]));
      // D2 (owner, 6 Oct): a session addressed directly — as the anchor or a
      // poke — whose PROCESS is not live gets no route, so it used to be a
      // silent non-delivery. Name those targets so the sender is told.
      const sessionTargets = [...new Set([...anchorIds, ...pokeSessionIds])]
        .filter((id) => id !== sourceWorkSessionId);
      const closed = sessionTargets.length === 0 ? [] : await q.query<ClosedSessionRow>(
        `select ws.entity_id, ws.status, ws.outcome
           from public.work_sessions ws
          where ws.entity_id = any($1::uuid[])
            and ws.status not in ('spawning', 'running', 'idle')`,
        [sessionTargets],
      );
      // P0g ac4: a session posting on a task it still holds in `working`.
      const statusNudges = sourceWorkSessionId
        ? await stillWorkingWarnings(q, anchorIds, sourceWorkSessionId)
        : [];
      return { result, messages, routes, parentsById, closed, statusNudges };
    }));

    // Per-target delivery outcomes, reported on the result below. Declared out
    // here rather than inside the branch because BOTH arms owe the caller an
    // answer: a node with a delivery runtime reports what the loop did, and a
    // node without one reports that it could not try.
    let dispositions: DeliveryDisposition[] = [];

    // The transaction above has committed. Dispatch may block on a PTY write,
    // so it must never execute while graph row locks are held.
    //
    // NOT AWAITED PAST reserve(): `adapter.dispatch()` now waits for the PTY
    // closed loop's REAL outcome (promptInternal / PromptSettlementWaiter,
    // packages/execution + facade/services/w2/execution.ts) before it settles,
    // which can legitimately take from milliseconds to tens of seconds on a
    // cold spawn. This is the messages.post HTTP response path — it must stay
    // bounded and independent of agent TUI behavior, so only the fast, durable
    // `reserve()` claim is awaited here. `dispatch()` still runs to completion
    // and still calls settle exactly once; this request's response just no
    // longer blocks on watching it do so.
    if (this.options.messageDelivery) {
      // One derivation for the whole batch, because the fact is batch-scoped:
      // 019:468-474 writes `authored_from` for every message id it minted, or
      // for none of them, and every route below targets a message of this batch
      // (`w2_record_session_message_routes` selects only from `p_message_ids`).
      //
      // The loop itself now lives in message-dispatch.ts — unchanged, but no
      // longer owned by this handler, because 084's forge watcher posts nudges
      // from a background job and a second copy of a delivery loop would drift.
      dispositions = await dispatchSessionMessages({
        routes: stored.routes,
        parentsById: stored.parentsById,
        requestId: ctx.requestId,
        sourceWorkSessionId,
        senderAttribution: senderAttributionFor(sourceWorkSessionId),
        delivery: this.options.messageDelivery as unknown as MessageDeliveryPort,
      });
    } else if (stored.routes.length > 0) {
      // NO DELIVERY RUNTIME, BUT ROUTES EXIST. This node stored a message that
      // named live sessions and has no way to reach any of them — the honest
      // degraded mode main.ts documents for the forge watcher. It used to be
      // reported as an unqualified success; it is now reported as what it is.
      dispositions = stored.routes.map((route) => ({
        targetMessageId: route.targetMessageId,
        targetWorkSessionId: route.targetWorkSessionId,
        status: 'undelivered' as const,
        reason: 'no_delivery_runtime',
      }));
    }

    // D2: every directly addressed session with no live process, said out loud.
    const routed = new Set(stored.routes.map((route) => route.targetWorkSessionId));
    for (const row of stored.closed) {
      if (routed.has(row.entity_id)) continue;
      const anchored = stored.messages.find((m) => (m.state as { anchorId?: string }).anchorId === row.entity_id) ?? stored.messages[0]!;
      dispositions.push(closedRecipientDisposition(row, anchored.id));
    }

    this.options.onMessagesCommitted?.(viewerIdentityId, stored.messages);

    // 398 (Bridges §2.7): a bridged post's provider outcome is decided at
    // commit (the outbound rule is a deferred trigger), so it is read back
    // here, after it. A refusal never fails the post; it is told to the sender
    // (`rate_limited` with its retryAfterMs), never silently queued.
    // A read only: if it fails, the post (already stored) still answers, and
    // the badge reaches the sender on the message itself (message.updated).
    let bridgeDelivery: BridgeDelivery[] = [];
    try {
      const [row] = await this.deps.db.query<{ d: BridgeDelivery[] | null }>(
        claims, 'select internal.bridge_message_delivery($1::uuid[]) as d', [stored.result.messageIds]);
      bridgeDelivery = Array.isArray(row?.d) ? row.d : [];
    } catch (err) {
      console.warn(`[bridges] delivery read-back failed for batch ${stored.result.messageBatchId}: ${(err as Error).message}`);
    }

    return {
      messageBatchId: stored.result.messageBatchId,
      messages: stored.messages,
      // THE FIELD THAT MAKES A SILENT DROP IMPOSSIBLE. Absent when the batch
      // named no session at all (a plain post on a doc or a channel owes
      // nobody a live copy, and an empty array there would read as a failure).
      // Present the moment any route existed — including when every one of them
      // failed, which is precisely the case that used to return a bare 200.
      // `execution.dispatch` has always answered this question with
      // `delivery: 'delivered' | 'undelivered'`; this is the same answer, per
      // target, because one post can name several sessions and they can
      // disagree.
      ...(dispositions.length > 0 ? { delivery: dispositions } : {}),
      ...(bridgeDelivery.length > 0 ? { bridgeDelivery } : {}),
      // Absent unless the sender holds an anchored task still `working` (P0g), or the paste guard
      // redacted the body.
      ...(pasteWarning || stored.statusNudges.length > 0
        ? { warnings: [...(pasteWarning ? [pasteWarning] : []), ...stored.statusNudges] }
        : {}),
    };
  };

  readonly edit: OperationHandler = async (ctx) => {
    const id = requireUuidParam(ctx, 'id');
    const input = ctx.body as PatchMessageInput;
    // ABSENT AND EMPTY ARE DIFFERENT INPUTS AND MUST STAY DIFFERENT.
    // `w2_edit_message` reads NULL as "the caller said nothing about mentions,
    // leave them alone" and an empty array as "the caller said: none". Writing
    // `input.mentions ?? []` here collapses the first into the second BEFORE
    // the RPC is called, which makes the preserve branch unreachable from the
    // API and silently wipes stored mentions on any edit that did not restate
    // them. The absent case is therefore threaded AROUND `uniqueIds` — which
    // needs an array — rather than through it, and validation still applies to
    // every value the caller actually sent, including an explicit `[]`.
    const mentionIds = input.mentions === undefined
      ? null
      : uniqueIds(input.mentions.map((mention) => mention.entityId), 'mentions');
    const { claims, viewerIdentityId } = await accessFor(this.deps, ctx, true);
    // MSG 6 Journey A step 3: a person's edit that holds secret-shaped text is refused, and the message
    // keeps its earlier text (an edit result has no warnings channel). The author is resolved only
    // for such an edit, the way post resolves it, so no other edit changes.
    const guard = this.options.pasteGuard;
    const paste = guard ? guard.redact(input.body) : null;
    if (guard && paste && paste.kinds.length > 0) {
      const sourceWorkSessionId = this.options.resolveAuthoredFromWorkSessionId
        ? await this.options.resolveAuthoredFromWorkSessionId(ctx)
        : null;
      const sourceChatId = this.options.resolveAuthoredFromChatId
        ? await this.options.resolveAuthoredFromChatId(ctx)
        : null;
      if (sourceWorkSessionId === null && sourceChatId === null) throw guard.editRefusal(paste.kinds);
    }
    return this.deps.db.tx(claims, async (q) => {
      const result = await q.rpc<MessageCommandRpcResult>('w2_edit_message', [
        id, input.body, mentionIds, input.expectedVersion,
        input.actorId ?? null, input.clientMutationId,
      ]);
      return loadOneMessage(q, result.messageId, viewerIdentityId);
    });
  };

  readonly delete: OperationHandler = async (ctx) => {
    const id = requireUuidParam(ctx, 'id');
    const input = ctx.body as DeleteMessageInput;
    const { claims, viewerIdentityId } = await accessFor(this.deps, ctx, true);
    return this.deps.db.tx(claims, async (q) => {
      const result = await q.rpc<MessageCommandRpcResult>('w2_tombstone_message', [
        id, input.expectedVersion, input.actorId ?? null, input.clientMutationId,
      ]);
      return loadOneMessage(q, result.messageId, viewerIdentityId);
    });
  };

  readonly attachmentsAdd: OperationHandler = async (ctx) => {
    return this.updateAttachments(ctx, 'w2_add_message_attachments');
  };

  readonly attachmentsRemove: OperationHandler = async (ctx) => {
    return this.updateAttachments(ctx, 'w2_remove_message_attachments');
  };

  private async updateAttachments(
    ctx: RequestContext,
    rpcName: 'w2_add_message_attachments' | 'w2_remove_message_attachments',
  ): Promise<MessageView> {
    const id = requireUuidParam(ctx, 'messageId');
    const input = ctx.body as AddMessageAttachmentsInput;
    const fileIds = uniqueIds(input.fileEntityIds, 'fileEntityIds');
    if (fileIds.length === 0) throw new CollabError('invalid_input', 'fileEntityIds must not be empty');
    const { claims, viewerIdentityId } = await accessFor(this.deps, ctx, true);
    return this.deps.db.tx(claims, async (q) => {
      const result = await q.rpc<MessageCommandRpcResult>(rpcName, [
        id, fileIds, input.expectedVersion, null, input.clientMutationId,
      ]);
      return loadOneMessage(q, result.messageId, viewerIdentityId);
    });
  }

  readonly deliveryGet: OperationHandler = async (ctx) => {
    const messageId = requireUuidParam(ctx, 'messageId');
    const { claims, viewerIdentityId } = await accessFor(this.deps, ctx);
    const limit = Math.min(limitOf(ctx.query.get('limit'), 50), 100);
    const fp = fingerprint({ operation: 'messages.delivery.get', messageId });
    const params: unknown[] = [messageId];
    let keyset = '';
    const cursor = ctx.query.get('cursor');
    if (cursor) {
      const { k } = decodeCursor(cursor);
      if (k.length !== 3 || k[0] !== fp) {
        throw new CollabError('invalid_cursor', 'cursor does not match this delivery list');
      }
      params.push(cursorInstant(k[1]), cursorUuid(k[2]));
      keyset = `and (reserved_at,delivery_id) > ($2::timestamptz,$3::uuid)`;
    }
    return this.deps.db.tx(claims, async (q) => {
      const message = await loadOneMessage(q, messageId, viewerIdentityId);
      const rows = await q.query<DeliveryRow>(
        `select delivery_id id,message_id,source_work_session_id,target_work_session_id,status,
                attempt_no,failure_reason,reserved_at,claimed_at,settled_at,updated_at
           from public.session_message_deliveries
          where message_id=$1 ${keyset}
          order by reserved_at asc,delivery_id asc limit ${limit}`,
        params,
      );
      // 176 — THE CHAT ARM. A chat's delivery ledger is `chat_turns`, so
      // without this a message that woke a chat reports zero deliveries and
      // `message send --wait settled` reports nothing happened. It is a
      // separate query rather than a union because the two ledgers answer
      // different questions and share no columns worth reconciling.
      //
      // RLS does the authorization: `chat_turns_select` admits a row only when
      // its chat is readable by this viewer, so a turn on a chat the caller
      // cannot see is simply absent — never an error, and never a leak.
      const turnRows = await q.query<{ chat_id: string; turn_id: string; state: string }>(
        `select chat_id, turn_id, state
           from public.chat_turns
          where user_message_id = $1
          order by queued_at asc, turn_id asc`,
        [messageId],
      );
      return {
        message,
        deliveries: rows.map(deliveryRecord),
        ...(turnRows.length > 0
          ? {
            chatTurns: turnRows.map((row) => ({
              chatId: row.chat_id,
              turnId: row.turn_id,
              state: row.state as MessageChatTurnRecord['state'],
            })),
          }
          : {}),
      } satisfies MessageDeliveryView;
    });
  };

  readonly handoffSend: OperationHandler = async (ctx) => {
    const targetWorkSessionId = requireUuidParam(ctx, 'workSessionId');
    const input = ctx.body as SendHandoffInput;
    const { claims } = await accessFor(this.deps, ctx, true);
    const sessionEpoch = this.options.resolveTargetWorkSessionEpoch
      ? await this.options.resolveTargetWorkSessionEpoch(targetWorkSessionId, ctx)
      : null;
    const prepared = await withG04Reasons(() => this.deps.db.tx(claims, (q) =>
      q.rpc<PrepareHandoffRpcResult>('w2_prepare_handoff', [
        input.clientMutationId,
        input.sourceEntityId,
        targetWorkSessionId,
        null, // expectedContentVersion-as-submitted: v1 DTO has no such field.
        null,
        sessionEpoch,
        ctx.identity.kind === 'bearer' ? ctx.identity.workSessionId ?? null : null,
      ])));
    if (!prepared.dispatch || !this.options.handoffDelivery) return prepared.handoff;
    return this.dispatchHandoff(claims, prepared.dispatch);
  };

  private dispatchHandoff(claims: DbClaims, dispatch: HandoffDispatch): Promise<HandoffView> {
    const fp = fingerprint(dispatch);
    const existing = this.pendingHandoffs.get(dispatch.handoffId);
    if (existing) {
      if (existing.fingerprint !== fp) {
        return Promise.reject(new CollabError('invalid_input', 'handoff dispatch identity mismatch'));
      }
      return existing.promise;
    }
    const promise = this.runHandoffDispatch(claims, dispatch);
    const pending = { fingerprint: fp, promise };
    this.pendingHandoffs.set(dispatch.handoffId, pending);
    const cleanup = (): void => {
      if (this.pendingHandoffs.get(dispatch.handoffId) === pending) {
        this.pendingHandoffs.delete(dispatch.handoffId);
      }
    };
    void promise.then(cleanup, cleanup);
    return promise;
  }

  private async runHandoffDispatch(
    claims: DbClaims,
    dispatch: HandoffDispatch,
  ): Promise<HandoffView> {
    const claim = await this.deps.db.rpc<ClaimHandoffRpcResult>(
      claims,
      'w2_claim_handoff_dispatch',
      [dispatch.handoffId, dispatch.envelopeHash, dispatch.sessionEpoch],
    );
    if (claim.state === 'settled') return claim.handoff;

    let outcome: MessageDeliveryDispatchOutcome;
    try {
      outcome = await this.options.handoffDelivery!.writeAttempt(dispatch);
    } catch {
      outcome = { outcome: 'unknown', reason: 'write_attempt_failed' };
    }
    return this.deps.db.rpc<HandoffView>(claims, 'w2_settle_handoff', [
      dispatch.handoffId,
      outcome.outcome,
      outcome.reason ?? null,
      dispatch.envelopeHash,
      dispatch.sessionEpoch,
    ]);
  }

  readonly handoffList: OperationHandler = async (ctx) => {
    const targetWorkSessionId = requireUuidParam(ctx, 'workSessionId');
    const { claims } = await accessFor(this.deps, ctx);
    const deliveryStatuses = enumFilter(ctx.query, 'deliveryStatus', HANDOFF_DELIVERY_STATUSES);
    const recordStatuses = enumFilter(ctx.query, 'recordStatus', HANDOFF_RECORD_STATUSES);
    const limit = Math.min(limitOf(ctx.query.get('limit'), 50), 100);
    const fp = fingerprint({
      operation: 'handoffs.list', targetWorkSessionId, deliveryStatuses, recordStatuses,
    });
    const params: unknown[] = [targetWorkSessionId, deliveryStatuses, recordStatuses];
    let keyset = '';
    const cursor = ctx.query.get('cursor');
    if (cursor) {
      const { k } = decodeCursor(cursor);
      if (k.length !== 3 || k[0] !== fp) {
        throw new CollabError('invalid_cursor', 'cursor does not match this handoff list');
      }
      params.push(cursorInstant(k[1]), String(k[2]));
      keyset = `and (h.created_at,h.handoff_id) > ($4::timestamptz,$5::text)`;
    }
    const rows = await this.deps.db.query<HandoffListRow>(
      claims,
      `select internal.w2_handoff_view_json(h.handoff_id) view,
              ${MICROS('h.created_at')} cursor_created_at,
              h.handoff_id id
         from public.session_handoffs h
        where h.target_work_session_id=$1
          and (cardinality($2::text[])=0 or h.delivery_status=any($2::text[]))
          and (cardinality($3::text[])=0 or h.record_status=any($3::text[]))
          ${keyset}
        order by h.created_at asc,h.handoff_id asc limit ${limit + 1}`,
      params,
    );
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows.at(-1);
    return {
      items: pageRows.map((row) => row.view),
      nextCursor: hasMore && last?.cursor_created_at && last.id
        // Carried verbatim — never through a JS Date. See HandoffListRow.
        ? encodeCursor([fp, last.cursor_created_at, last.id])
        : null,
    } satisfies Page<HandoffView>;
  };

  readonly handoffWithdraw: OperationHandler = async (ctx) => {
    const handoffId = requireParam(ctx, 'handoffId');
    const input = ctx.body as WithdrawHandoffInput;
    const { claims } = await accessFor(this.deps, ctx, true);
    return withG04Reasons(() => this.deps.db.rpc<HandoffView>(claims, 'w2_withdraw_handoff', [
      handoffId,
      input.expectedRecordVersion,
      input.reason ?? null,
      null,
      input.clientMutationId,
    ]));
  };
}
