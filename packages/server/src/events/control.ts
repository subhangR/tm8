/**
 * The client→server control channel — the seam that turns the WebSocket from a
 * live transport carrying nothing into `events.subscribe`.
 *
 * ## What this file is answering for
 *
 * Before it, `SubscriptionRegistry.subscribe` had no caller from the wire and
 * `SubscriptionAuthorizer.canSubscribe` had NO CALL SITE ANYWHERE — the
 * interface, an allow-all implementation whose own docstring says it "MUST NOT
 * ship past W2", and nothing else. A written authorizer that nothing invokes is
 * a comment, not a defence. It was inert only because no client could subscribe;
 * landing the control protocol is exactly what arms it, so the authorizer is
 * invoked here, on the same change that makes subscription possible.
 *
 * ## Authorization is a property of the whole path, not of the first check
 *
 * Every branch that can reach a Space's data authorizes first and returns on
 * refusal — including `resume`, which is the dangerous one. Replay is the
 * classic place for a shared read invoked BEFORE the caller's authorization,
 * because the log read looks like a lookup rather than a disclosure. Here the
 * log is not touched at all until `canSubscribe` has said yes; the test asserts
 * the log was never CALLED, not merely that the result was empty, because an
 * empty result would also be produced by a read that happened and found
 * nothing — and those two are not the same defence.
 *
 * ## A refused frame is answered, not swallowed
 *
 * Silence would make "you may not read this Space" indistinguishable from "this
 * Space is quiet", and a client would wait forever on events it will never be
 * sent. `WorkspaceControlAck` is the only server→client message here that is
 * not a `WorkspaceEvent`; its `control.*` type cannot collide with any event
 * variant.
 */
import {
  CollabError,
  isHumanAuthKind,
  WorkspaceControlFrameSchema,
  type SpaceId,
  type VoiceRoomsFrame,
  type WorkspaceControlAck,
  type WorkspaceControlFrame,
} from '@tm8/contract';

import type { Db, DbClaims } from '../db/types.js';
import { isGateSession } from '../http/space-gate.js';
import type { RequestIdentity, SpaceSessionsMode } from '../http/types.js';
import { MAX_POLL_LIMIT, type DurableEventLog } from './poll.js';
import type { PresenceStore } from './presence.js';
import type { SubscriptionRegistry } from './subscriptions.js';
import { isCapable, type WorkspaceBridge } from '../workspace/bridge.js';
import type { TranscriptFeed } from '../transcript/feed.js';
import type { WorkspaceService } from '../workspace/service.js';
import type { EventSink } from './ws-connection.js';

/**
 * SEAM: who may subscribe to a Space.
 *
 * Keyed on IDENTITY, not on connection id. "May this caller read this Space" is
 * a property of who they are; an authorizer handed only a connection handle
 * would have to look the identity up from state the caller influences, which is
 * how a check ends up authorizing the wrong subject.
 */
export interface SubscriptionAuthorizer {
  canSubscribe(identity: RequestIdentity, spaceId: string): Promise<boolean>;
}

/**
 * The real authorizer: a Space is subscribable exactly when the caller can read
 * its row.
 *
 * `select 1 from public.spaces where id = $1` under the caller's own claims is
 * not an approximation of the rule — `spaces_select` (008:69) is
 * `internal.is_space_member(id)`, the SAME predicate that guards `spaces.get`.
 * Deriving the answer from RLS rather than restating the membership test here
 * is what keeps subscription from becoming a side channel around read
 * authorization: if the two ever diverge, they diverge together.
 *
 * FAIL CLOSED. Any error — a malformed uuid raising 22P02, a dropped
 * connection — is a refusal, never an allow. An authorizer that opens on error
 * is an authorizer that an attacker only has to break rather than pass.
 */
export class DbSubscriptionAuthorizer implements SubscriptionAuthorizer {
  private readonly db: Pick<Db, 'tx'>;
  private readonly claimsFor: (identity: RequestIdentity) => Promise<DbClaims>;
  private readonly onError: ((message: string) => void) | undefined;
  private readonly spaceSessions: SpaceSessionsMode | undefined;

  constructor(
    db: Pick<Db, 'tx'>,
    claimsFor: (identity: RequestIdentity) => Promise<DbClaims>,
    opts: { onError?: (message: string) => void; spaceSessions?: SpaceSessionsMode } = {},
  ) {
    this.db = db;
    this.claimsFor = claimsFor;
    this.onError = opts.onError;
    this.spaceSessions = opts.spaceSessions;
  }

  async canSubscribe(identity: RequestIdentity, spaceId: string): Promise<boolean> {
    // W3. A space-pinned session subscribes to its own space and nothing else.
    // The RLS probe below says so too since 233 closed spaces_select's public
    // arm (K7 rejected); this check keeps the socket's answer independent of it.
    if (identity.sessionSpaceId && identity.sessionSpaceId !== spaceId) return false;
    // Under enforce a gate session subscribes to nothing. This is the only
    // socket-level refusal (the upgrade itself is not gated, so identity-scoped
    // streams stay open); the HTTP gate (http/space-gate.ts) covers HTTP routes.
    if (this.spaceSessions === 'enforce' && isGateSession(identity)) return false;
    try {
      const rows = await this.db.tx(await this.claimsFor(identity), async (q) => {
        // Drop to tm8_app so the RLS derivation above is REAL on the
        // production pool: PgDb binds claims but never sets a role, and the
        // documented deployment user (tm8) is a superuser that BYPASSES row
        // security — without this line the probe answered the row for every
        // existing space and this authorizer was allow-all in production.
        // Same repair as poll.ts:126 and services/w2/execution.ts:394.
        await q.query('set local role tm8_app');
        return q.query('select 1 from public.spaces where id = $1', [spaceId]);
      });
      return rows.length > 0;
    } catch (error) {
      this.onError?.(error instanceof Error ? error.message : String(error));
      return false;
    }
  }
}

/**
 * Where a connection's LIVE delivery starts, and the only way it is ever set.
 *
 * The pump refuses to deliver for a (connection, Space) with no cursor, so this
 * is what makes a subscription live. Two callers, both explicit: a successful
 * `subscribe` seeds at the current high-water mark (start from NOW), and a
 * `resume` seeds at the last seq it actually replayed (continue from THERE,
 * with no gap and no duplicate across the handover).
 */
export interface LiveCursor {
  seed(connId: string, spaceId: string, seq: number): void;
}

export interface ControlChannelDeps {
  readonly registry: SubscriptionRegistry;
  readonly authorizer: SubscriptionAuthorizer;
  /** Read-side of the durable log, for `resume`. */
  readonly log: DurableEventLog;
  readonly claimsFor: (identity: RequestIdentity) => Promise<DbClaims>;
  /** Ephemeral presence sink for `presence.set` (DEV-4). Absent = presence off. */
  readonly presence?: PresenceStore;
  /** Live-delivery cursors. Absent = no live push, poll/resume only. */
  readonly cursors?: LiveCursor;
  /**
   * The durable high-water mark for `spaceId`, read AS `identity`.
   *
   * `null` means the mark could not be established — and per seq.ts that is NOT
   * "zero". A subscribe that cannot establish a start point is left UNSEEDED so
   * the client must `resume` with its own cursor, because seeding at zero would
   * replay the entire retained log at it.
   */
  readonly highWaterMark?: (identity: RequestIdentity, spaceId: string) => Promise<number | null>;
  /** A control frame that failed for a reason the client cannot fix. */
  readonly onError?: (message: string) => void;
  /** The Workspace remote bridge (Spec C). Absent = `workspace.*` frames refused. */
  readonly workspace?: {
    readonly bridge: WorkspaceBridge;
    /**
     * The caller's ACTIVE member in `spaceId`, read as the caller. The window
     * never names its own member; this is the only source of it.
     */
    readonly memberFor: (identity: RequestIdentity, spaceId: string) => Promise<string | null>;
    /** Spec D: the stored workspace. Absent = windows get no state and cannot write. */
    readonly service?: WorkspaceService;
  };
  /** Who is in the voice rooms of a Space, for a page that just opened it. Absent = this node has no voice. */
  readonly voice?: { frameFor(spaceId: SpaceId): VoiceRoomsFrame };
  /** Tells a page that a session has said something. Absent = `transcript.watch` refused, and the page goes on asking by itself. */
  readonly transcripts?: Pick<TranscriptFeed, 'watch' | 'unwatch'>;
}

export interface ControlChannel {
  /** Handle one raw client→server text frame. Never throws. */
  handle(sink: EventSink, text: string): Promise<void>;
}

/** How many events one `resume` may replay before the client must ask again. */
export const MAX_RESUME_BATCH = MAX_POLL_LIMIT;

/** A failed window write's reason: the error's own (`request_id_reused`, …), else its code. */
function rejection(error: unknown): string {
  if (error instanceof CollabError && typeof error.details?.['reason'] === 'string') return error.details['reason'];
  return error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'failed';
}

function refuse(sink: EventSink, ack: WorkspaceControlAck): void {
  try {
    sink.send(JSON.stringify(ack));
  } catch {
    // The connection's own close path evicts it; a failed refusal is not worth
    // taking down the handler for.
  }
}

export function createControlChannel(deps: ControlChannelDeps): ControlChannel {
  const { registry, authorizer, log, claimsFor } = deps;

  /** Authorize one Space, refusing on the socket when the answer is no. */
  async function authorized(
    sink: EventSink,
    frame: WorkspaceControlFrame['type'],
    spaceId: SpaceId,
  ): Promise<boolean> {
    const ok = await authorizer.canSubscribe(sink.identity, spaceId);
    if (!ok) refuse(sink, { type: 'control.refused', frame, spaceId, reason: 'forbidden' });
    return ok;
  }

  async function apply(sink: EventSink, frame: WorkspaceControlFrame): Promise<void> {
    switch (frame.type) {
      case 'subscribe': {
        // Per-Space, not all-or-nothing: one frame naming a readable and an
        // unreadable Space subscribes the readable one and refuses the other.
        // Failing the whole frame would let an unauthorized id deny the caller
        // Spaces it is genuinely entitled to.
        for (const spaceId of frame.spaceIds) {
          if (!(await authorized(sink, 'subscribe', spaceId))) continue;
          registry.subscribe(sink.id, spaceId);

          // Start live delivery at NOW, not at the beginning of the retained
          // log. The mark is read under the CALLER's identity, so this is the
          // same authorized read as everything else on this path — there is no
          // privileged or identity-less lookup anywhere in the reader.
          if (deps.cursors !== undefined && deps.highWaterMark !== undefined) {
            const mark = await deps.highWaterMark(sink.identity, spaceId);
            // null => leave UNSEEDED on purpose. The client gets no live push
            // for this Space until it sends `resume` with a cursor it owns.
            // Silence the client can fix beats replaying history it did not ask
            // for and cannot tell from new events.
            if (mark !== null) deps.cursors.seed(sink.id, spaceId, mark);
          }
          if (deps.voice) sink.send(JSON.stringify(deps.voice.frameFor(spaceId)));
        }
        return;
      }

      case 'unsubscribe': {
        // Deliberately unauthorized: giving up access you may or may not have
        // is always permitted, and requiring a check here would mean a caller
        // whose membership was revoked could not stop its own subscription.
        for (const spaceId of frame.spaceIds) registry.unsubscribe(sink.id, spaceId);
        return;
      }

      case 'presence': {
        // A per-connection flag over the Spaces already subscribed. It cannot
        // widen visibility, so there is nothing here to authorize.
        registry.subscribePresence(sink.id, frame.on);
        return;
      }

      case 'resume': {
        // AUTHORIZE FIRST. The log is not read on the refusal path at all.
        if (!(await authorized(sink, 'resume', frame.spaceId))) return;
        const page = await log.since(
          frame.spaceId,
          frame.since,
          MAX_RESUME_BATCH,
          await claimsFor(sink.identity),
        );
        // Replay goes to the REQUESTING sink only — it is a catch-up for one
        // client, not a broadcast. Fanning it out would redeliver events every
        // other subscriber has already applied.
        for (const event of page.items) {
          if (!sink.isOpen) return;
          sink.send(JSON.stringify(event));
        }

        // Hand the connection over to live delivery exactly where the replay
        // stopped. Without this a resumed client either never goes live, or
        // goes live from a different cursor and re-receives what it just got.
        const resumed = Number(page.nextCursor);
        if (Number.isSafeInteger(resumed)) deps.cursors?.seed(sink.id, frame.spaceId, resumed);
        return;
      }

      case 'presence.set': {
        if (deps.presence === undefined) return;
        // AUTHORIZE FIRST, then resolve — the store is not written on the
        // refusal path at all, exactly as `resume` does not read the log on it.
        if (!(await authorized(sink, 'presence.set', frame.spaceId))) return;

        // THE IDENTITY IS RESOLVED THROUGH `claimsFor`, WHICH IS THE ONLY
        // ANSWER TO "WHO IS THIS CONNECTION" THIS FILE MAY USE.
        //
        // Every other branch already does: `subscribe` and this frame's own
        // authorization go through `authorizer.canSubscribe`, which resolves at
        // `:90-93`; `resume` resolves at `:221`; `highWaterMark` is read AS the
        // identity. The composition root supplies no `authorize` callback
        // (`main.ts:213`), so `ws-server.ts:137` yields an auto-owner whose
        // `identityId` is absent, and `main.ts:167-170` exists precisely to
        // resolve that to the node owner. A write that skipped this resolver
        // recorded the connection as nobody WHILE THE LINE ABOVE HAD JUST
        // ADMITTED IT AS THE OWNER — the same frame authorized under one
        // identity and stored under another, which cannot both be right.
        //
        // `identityId` stays OPTIONAL through this call on purpose. When
        // resolution genuinely yields no identity, the store's own guard
        // declines to count the connection as a viewer, and that guard is load
        // bearing: it is what stops an unauthenticated connection appearing in
        // someone's presence list. Resolving here does not weaken it — it stops
        // this branch from tripping it for every caller on a normally-booted
        // node.
        const claims = await claimsFor(sink.identity);
        deps.presence.set({
          spaceId: frame.spaceId,
          entityId: frame.entityId,
          connId: sink.id,
          identityId: claims.identityId,
          viewing: frame.viewing,
          typing: frame.typing,
        });
        return;
      }

      case 'transcript.watch': {
        // The feed asks who may read this session, as this caller, before it looks at anything.
        if (deps.transcripts) await deps.transcripts.watch(sink, frame.sessionId);
        else refuse(sink, { type: 'control.refused', frame: frame.type, sessionId: frame.sessionId, reason: 'forbidden' });
        return;
      }

      case 'transcript.unwatch': {
        // Deliberately unauthorized, like `unsubscribe`.
        deps.transcripts?.unwatch(sink.id, frame.sessionId);
        return;
      }

      case 'workspace.register': {
        const workspace = deps.workspace;
        if (workspace === undefined) {
          refuse(sink, { type: 'control.refused', frame: frame.type, spaceId: frame.spaceId, reason: 'forbidden' });
          return;
        }
        // AUTHORIZE FIRST — the same space read `subscribe` makes — then
        // resolve who the window is from the socket, never from the frame.
        if (!(await authorized(sink, 'workspace.register', frame.spaceId))) return;
        const claims = await claimsFor(sink.identity);
        const memberId = claims.identityId ? await workspace.memberFor(sink.identity, frame.spaceId) : null;
        const known = claims.identityId ? workspace.bridge.list(claims.identityId, frame.spaceId).some((i) => i.instanceId === frame.instanceId) : false;
        if (!claims.identityId || memberId === null
          || !workspace.bridge.register(sink, claims.identityId, memberId, frame)) {
          refuse(sink, { type: 'control.refused', frame: 'workspace.register', spaceId: frame.spaceId, reason: 'forbidden' });
          return;
        }
        // Spec D §3: a window that just (re)registered gets the stored
        // workspace and its drafts — this socket only. A heartbeat does not.
        if (!known && workspace.service) {
          const capable = (frame.caps ?? []).includes('multiWorkspace');
          const shown = await workspace.service.snapshot(claims, frame.spaceId, capable, (out) => {
            try {
              sink.send(JSON.stringify(out));
            } catch {
              // The close path drops the instance.
            }
          });
          workspace.bridge.shows(frame.instanceId, shown);
        }
        return;
      }

      case 'workspace.apply':
      case 'workspace.import':
      case 'workspace.draft.patch': {
        const workspace = deps.workspace;
        const service = workspace?.service;
        // Only a registered window on a HUMAN socket writes this way; agents
        // and the CLI use HTTP (source 'remote'), so they can never pose as
        // the human's own clicks — the gate for interactions.resolve.
        const human = sink.identity.kind === 'auto-owner' || isHumanAuthKind(sink.identity.authKind);
        const claims = await claimsFor(sink.identity);
        const owns = workspace && claims.identityId
          && workspace.bridge.list(claims.identityId, frame.spaceId).some((i) => i.instanceId === frame.instanceId);
        if (!service || !human || !owns || !claims.identityId) {
          refuse(sink, { type: 'control.refused', frame: frame.type, spaceId: frame.spaceId, reason: 'forbidden' });
          return;
        }
        if (frame.type === 'workspace.apply') {
          // Through the request-id record: a window resends what it could not
          // see confirmed after a reconnect, and a resend must not apply twice.
          // The frame's own workspaceId is hashed (D5; absent from an old
          // window) and addresses the write (R9, §3.2 step 1).
          const identityId = claims.identityId;
          const addressed = frame.workspaceId === undefined ? {} : { workspaceId: frame.workspaceId };
          await workspace.bridge.recorded(
            identityId,
            `window:${frame.requestId}`,
            { spaceId: frame.spaceId, env: frame.env, ids: frame.ids, ...addressed },
            30_000,
            async () => {
              const result = await service.apply(claims, frame.spaceId, {
                env: frame.env as never,
                ids: frame.ids,
                requestId: frame.requestId,
                origin: { kind: 'window', instanceId: frame.instanceId },
                target: { frame: addressed },
              });
              return { ...result, requestId: frame.requestId, instanceId: frame.instanceId } as never;
            },
          ).then((result) => {
            // A replayed record still owes this window its answer.
            if (result && (result as { status?: string }).status !== undefined) {
              const workspaceId = (result as { workspace?: { id: string | null } }).workspace?.id ?? null;
              workspace.bridge.push(identityId, frame.spaceId, {
                type: 'workspace.applied', spaceId: frame.spaceId, workspaceId, requestId: frame.requestId, result,
              }, { only: frame.instanceId });
            }
          }).catch((error: unknown) => {
            // A failure is still an answer: the window rolls the command back.
            try {
              sink.send(JSON.stringify({
                type: 'workspace.applied',
                spaceId: frame.spaceId,
                ...(frame.workspaceId === undefined ? {} : { workspaceId: frame.workspaceId }),
                requestId: frame.requestId,
                result: { status: 'rejected', revision: 0, reason: rejection(error) },
              }));
            } catch {
              // ignore
            }
          });
        } else if (frame.type === 'workspace.import') {
          await service.importLegacy(claims, frame.spaceId, frame.state, frame.drafts);
        } else {
          try {
            await service.patchDraft(claims, frame.spaceId, frame.draftId, frame.fields, { kind: 'window', instanceId: frame.instanceId }, {
              frame: frame.workspaceId === undefined ? {} : { workspaceId: frame.workspaceId },
            });
          } catch (error) {
            // A capable window learns its typing was not kept (§7.3); an old
            // one has no frame for it.
            const sender = workspace.bridge.list(claims.identityId, frame.spaceId).find((i) => i.instanceId === frame.instanceId);
            if (sender && isCapable(sender)) {
              workspace.bridge.push(claims.identityId, frame.spaceId, {
                type: 'workspace.draft.rejected',
                spaceId: frame.spaceId,
                workspaceId: frame.workspaceId ?? null,
                draftId: frame.draftId,
                reason: draftRejection(error),
              }, { only: frame.instanceId });
            }
            throw error;
          }
        }
        return;
      }

      case 'workspace.unregister': {
        // Deliberately unauthorized, like `unsubscribe`: the bridge only drops
        // an instance from the connection that holds it.
        deps.workspace?.bridge.unregister(sink, frame.instanceId);
        return;
      }

      case 'workspace.result': {
        // No authorization beyond the bridge's own check: a result counts only
        // on the connection that owns the instance, for a forward in flight.
        deps.workspace?.bridge.acceptResult(sink, frame);
        return;
      }
    }
  }

  return {
    async handle(sink: EventSink, text: string): Promise<void> {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        refuse(sink, { type: 'control.refused', frame: 'subscribe', reason: 'malformed' });
        return;
      }

      const parsed = WorkspaceControlFrameSchema.safeParse(raw);
      if (!parsed.success) {
        // `.strict()`, so an unknown key is not "a subscribe with an extra
        // field" — it is not a subscribe. Applying the recognised parts of an
        // unrecognised frame is how a client ends up believing it subscribed.
        const attempted = (raw as { type?: unknown } | null)?.type;
        refuse(sink, {
          type: 'control.refused',
          frame: typeof attempted === 'string' && isFrameType(attempted) ? attempted : 'subscribe',
          reason: 'malformed',
        });
        return;
      }

      try {
        await apply(sink, parsed.data);
      } catch (error) {
        // A failing control frame must not tear down a socket that is carrying
        // other Spaces' events perfectly well.
        deps.onError?.(error instanceof Error ? error.message : String(error));
      }
    },
  };
}

const FRAME_TYPES = new Set<string>([
  'subscribe', 'unsubscribe', 'presence', 'resume', 'presence.set',
  'workspace.register', 'workspace.unregister', 'workspace.result',
  'workspace.apply', 'workspace.import', 'workspace.draft.patch',
  'transcript.watch', 'transcript.unwatch',
]);

/** Why a window's draft write failed, as `workspace.draft.rejected` names it. */
function draftRejection(error: unknown): 'workspace_not_found' | 'not_found' | 'limit_exceeded' | 'payload_too_large' {
  const reason = (error as { details?: { reason?: unknown } } | null)?.details?.reason;
  if (reason === 'workspace_not_found' || reason === 'workspace_switched') return 'workspace_not_found';
  switch ((error as { code?: unknown } | null)?.code) {
    case '53400': return 'limit_exceeded';
    case '54000': return 'payload_too_large';
    case 'P0002': return 'workspace_not_found';
    default: return 'not_found';
  }
}

function isFrameType(value: string): value is WorkspaceControlFrame['type'] {
  return FRAME_TYPES.has(value);
}
