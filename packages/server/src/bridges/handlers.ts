/**
 * Bridges B0a (BRIDGE-ENTITY-DESIGN §3.4, migration 395): the catalog doors B1
 * builds on. Every write is one SQL door; every read answers
 * `internal.bridge_view`, so status and health are derived once (T-L12).
 *
 * Who may call what is decided in SQL: create, retarget and remove are
 * human-only (and wrapped here so the catalog's `humanOnly` holds before the
 * call); the handle claim, the log read and listen take any session in the
 * space (D23). The People tab's write (participants.update, 420) is
 * human-only too: an assertion makes a number count as a person (D52).
 * A new group (`bridges.conversations.create`) is made only by a human who
 * owns the number, and bridged in the same call (always: to the target named,
 * or to a new session for a teammate) only by one who may run `bridges.create`
 * in that space. The one door an agent has (D83, 432) is `bridges.groups.fork`:
 * the session a bridge lands on forks its group, where the number's owner
 * turned `agentGroups` on, with people from that group only, rate limited.
 */
import {
  BridgeConnectionBeginInputSchema, BridgeConnectionOfferInputSchema, BridgeConnectionRemoveInputSchema,
  BridgeConnectionViewSchema, BridgeConnectionWithdrawInputSchema, BridgeCreateInputSchema, BridgeHandoverOfferInputSchema, BridgeHandoverSettleInputSchema,
  BridgeHandleClaimInputSchema, BridgeListenInputSchema, BridgeRetargetInputSchema, BridgeStateInputSchema,
  BridgeUpdateInputSchema, BRIDGE_LOG_LIMIT_MAX, BRIDGE_PROVIDERS, CollabError, type BridgeDetailView,
  type BridgeFacts, type BridgeHandle, type BridgeHandleAppearance, type BridgeListenResult, type BridgeLogEntry,
  type BridgeLogResult, type BridgeRecentPoster, type BridgeView, type BridgeConnectionBeginResult,
  type BridgeConnectionOfferResult, type BridgeConnectionView, type BridgeConnectionWithdrawResult,
  type BridgeConnectionRemoveResult, type BridgeConversationListResult, type BridgeHandover, type BridgeHandoverResult, BridgeParticipantUpdateInputSchema,
  BridgeLinkBeginInputSchema, BridgeLinkRevokeInputSchema, BridgeMemoryProposalResolveInputSchema,
  BridgeWorkStartInputSchema, type BridgeWorkStartResult, BRIDGE_MEMORY_PROPOSAL_STATUSES, type BridgeIdentityLink,
  type BridgeLinkCode, type BridgeLinksList, type BridgeMemoryProposal, type BridgeMemoryProposalListResult,
  type BridgeParticipant, type BridgeParticipantListResult, type BridgeParticipantUpdateResult,
  BridgeConversationCreateInputSchema, bridgeParticipantJid, type BridgeConversationCreateInput,
  type BridgeConversationCreateResult, BridgeGroupForkInputSchema, type BridgeGroupForkResult,
  BridgeAskOpenInputSchema, BridgeAskConsumeInputSchema, type ApprovalConsumeResult, type BridgeAskView,
  BridgePostApprovalOpenInputSchema, BridgePostApprovalConsumeInputSchema, BridgePostApprovalPolicySetInputSchema,
  type BridgePostApprovalConsumeResult, type BridgePostApprovalPolicyView, type BridgePostApprovalView,
} from '@tm8/contract';
import type { BridgeAsks, OpenAskInput } from './asks/service.js';
import type { BridgePostApprovals } from './post-approvals/service.js';
import { randomUUID } from 'node:crypto';
import type { BridgeRuntimeLink, ConnectionAuthRelay } from './connection-auth.js';
import type { FacadeDeps } from '../facade/deps.js';
import type { BridgeWorkStarter } from './commands/ports.js';
import type { HandlerRegistry } from '../facade/registry.js';
import { claimsFor, commandEnvelope, isUuid, limitOf, requireParam, requireUuidParam } from '../facade/context.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';
import { actorOf, loadActors } from '../facade/entity-read.js';
import { bridgeMessageBadges } from '../db/bridge-badges.js';
import type { Querier } from '../db/types.js';
import { readBridgeChatSummary } from './summary.js';
import type { RequestContext } from '../http/types.js';

const iso = (value: Date | string | null): string | null => (value === null ? null : new Date(value).toISOString());

/** The route names the target; a repeated body ID must agree with it. */
function identityOf(claims: { identityId?: string | undefined }): string {
  if (!claims.identityId) throw new CollabError('unauthenticated', 'authentication is required');
  return claims.identityId;
}

function asksOrRefuse(asks: BridgeAsks | undefined, operation: string): BridgeAsks {
  if (!asks) {
    throw new CollabError('not_implemented', `${operation} is off on this node: bridge asks need TM8_BRIDGE_ASKS=1`, { details: { reason: 'bridge_asks_disabled' } });
  }
  return asks;
}

function postsOrRefuse(posts: BridgePostApprovals | undefined, operation: string): BridgePostApprovals {
  if (!posts) {
    throw new CollabError('not_implemented', `${operation} is off on this node: post approvals need TM8_BRIDGE_POST_APPROVALS=1`,
      { details: { reason: 'post_approvals_disabled' } });
  }
  return posts;
}

function routeId(ctx: RequestContext, field: 'spaceId' | 'bridgeId' | 'connectionId' | 'handoverId'): string {
  const id = requireUuidParam(ctx, field);
  const bodyId = (ctx.body as Record<string, unknown> | undefined)?.[field];
  if (bodyId !== undefined && bodyId !== id) {
    throw new CollabError('invalid_input', `body ${field} does not match route`);
  }
  return id;
}

interface ViewRow { id: string; space_id: string; version: number; view: (BridgeFacts & { createdAt: string; updatedAt: string }) | null }

const VIEW_SELECT = `
  select e.id, e.space_id, e.version, internal.bridge_view(e.id) as view
    from public.entities e
   where e.kind = 'bridge' and e.deleted_at is null and internal.entity_readable(e.id)`;

function viewOf(row: ViewRow): BridgeView {
  const v = row.view;
  if (!v) throw new CollabError('not_found', 'Bridge is unavailable');
  const { createdAt, updatedAt, ...facts } = v;
  return {
    ...facts,
    id: row.id, spaceId: row.space_id, version: Number(row.version),
    title: facts.conversation.title,
    createdAt: iso(createdAt)!, updatedAt: iso(updatedAt)!,
    health: { ...facts.health, lastInboundAt: iso(facts.health.lastInboundAt), lastOutboundAt: iso(facts.health.lastOutboundAt) },
    pausedAt: iso(facts.pausedAt), endedAt: iso(facts.endedAt),
  };
}

export async function loadBridgeView(q: Querier, bridgeId: string): Promise<BridgeView> {
  const [row] = await q.query<ViewRow>(`${VIEW_SELECT} and e.id = $1`, [bridgeId]);
  if (!row) throw new CollabError('not_found', 'Bridge is unavailable');
  return viewOf(row);
}

/** Who has posted through the outbox lately (D23: recent posters come from bridge_outbox). */
async function recentPosters(q: Querier, bridgeId: string): Promise<BridgeRecentPoster[]> {
  const rows = await q.query<{ author_id: string; posts: number; last_post_at: Date | string; handle: string | null }>(
    `select m.author_id, count(*)::int as posts, max(ob.created_at) as last_post_at,
            (array_agg(h.handle order by ob.created_at desc) filter (where h.handle is not null))[1] as handle
       from public.bridge_outbox ob
       join public.messages m on m.entity_id = ob.message_id
       -- The post's session origin only: bridge provenance (props.bridgeId, 399)
       -- would otherwise count each post once per edge.
       left join public.edges af on af.src_id = m.entity_id and af.type = 'authored_from' and not (af.props ? 'bridgeId')
       left join public.bridge_handles h on h.entity_id = af.dst_id
      where ob.bridge_id = $1 and m.author_id is not null
      group by m.author_id
      order by max(ob.created_at) desc
      limit 10`, [bridgeId]);
  const actors = await loadActors(q, rows.map(r => r.author_id));
  return rows.map(r => {
    const actor = actorOf(actors, r.author_id);
    return {
      actorId: r.author_id, actorKind: actor.kind, displayName: actor.displayName,
      handle: r.handle, posts: Number(r.posts), lastPostAt: iso(r.last_post_at)!,
    };
  });
}

type ParticipantRow = Omit<BridgeParticipant, 'member'>;

/**
 * `bridges.participants.list` (§2.4, D50): the roster, most recently seen
 * first. The SQL view resolves each row's trust as inbound does and masks
 * external ids for non-admins; here only the member chips are joined.
 */
async function readParticipants(q: Querier, bridgeId: string): Promise<BridgeParticipantListResult> {
  const [row] = await q.query<{ view: { spaceId: string; admin: boolean; items: ParticipantRow[] } | null }>(
    'select internal.bridge_participants_view($1) as view', [bridgeId]);
  if (!row?.view) throw new CollabError('not_found', 'Bridge is unavailable');
  const { spaceId, admin, items: rows } = row.view;
  const actors = await loadActors(q, rows.flatMap(r => (r.memberId ? [r.memberId] : [])));
  const items = rows.map((r): BridgeParticipant => ({
    ...r,
    firstSeenAt: iso(r.firstSeenAt)!, lastSeenAt: iso(r.lastSeenAt)!,
    member: r.memberId ? actorOf(actors, r.memberId) : null,
    link: r.link ? { method: r.link.method, verifiedAt: iso(r.link.verifiedAt)! } : null,
  }));
  return { bridgeId, spaceId, admin, items };
}

interface LogRow {
  id: string; created_at: Date | string; author_id: string | null; body: string;
  parent_id: string | null; root_message_id: string | null;
  direction: 'in' | 'out' | null; external_message_id: string | null; participant: string | null;
  handle: string | null;
}

/**
 * `bridges.log.read` (§2.7): a page of the log anchor. A thin verb over the
 * anchor's messages plus the caller session's cursor. Rows within a page are
 * always oldest first; the page is chosen one of four ways:
 *
 * - default / `since`: the oldest page after `since` (or from the start);
 * - `unread`: the page after the caller's cursor, and the cursor advances to
 *   its last row;
 * - `latest`: the NEWEST page (the bridge panel opens here);
 * - `before`: the page immediately older than that message (scroll back).
 *
 * `latest` and `before` never move the cursor. `olderCursor` is what to pass as
 * `before` next, null at the start of the log. Bodies are data; nothing here
 * turns one into an instruction.
 */
async function readLog(q: Querier, bridgeId: string, opts: {
  since: string | null; before: string | null; latest: boolean; thread: string | null; limit: number; unread: boolean;
}): Promise<BridgeLogResult> {
  const [row] = await q.query<{ ctx: { anchorId: string; sessionId: string | null; cursor: string | null } }>(
    'select public.bridge_log_context($1) as ctx', [bridgeId]);
  const bridge = row ? { anchor: row.ctx.anchorId, caller: row.ctx.sessionId, cursor: row.ctx.cursor } : null;
  if (!bridge) throw new CollabError('not_found', 'Bridge is unavailable');
  if (opts.unread && !bridge.caller) {
    throw new CollabError('forbidden', '--unread reads a session\'s own cursor: run it from inside a session in this space',
      { details: { reason: 'not_a_session' } });
  }
  if (opts.before) {
    const [onLog] = await q.query<{ ok: boolean }>(
      'select exists (select 1 from public.messages where entity_id = $1 and anchor_id = $2) as ok', [opts.before, bridge.anchor]);
    if (!onLog?.ok) throw new CollabError('invalid_input', 'before must be a message on this bridge\'s log', { details: { path: 'before' } });
  }
  const backward = opts.latest || opts.before !== null;
  const after = opts.unread ? bridge.cursor : opts.since;
  // One select for every mode: forward pages read up from `after`, backward
  // pages read down from `before` (or the newest row) and are then reversed.
  const rows = await q.query<LogRow>(
    `select m.entity_id as id, m.created_at, m.author_id, m.body, e.parent_id, m.root_message_id,
            o.direction, o.external_message_id,
            case when o.direction = 'in' then p.display_name end as participant,
            h.handle
       from public.messages m
       join public.entities e on e.id = m.entity_id
       left join public.message_origins o on o.message_id = m.entity_id
       left join public.bridge_participants p on p.bridge_id = o.bridge_id and p.external_id = o.external_sender_id
       left join lateral (
         select bh.handle from public.edges af
           join public.bridge_handles bh on bh.entity_id = af.dst_id and bh.space_id = e.space_id
          where af.src_id = m.entity_id and af.type = 'authored_from' limit 1) h on true
      where m.anchor_id = $1 and e.deleted_at is null and internal.entity_readable(e.id)
        and ($2::uuid is null or (m.created_at, m.entity_id) >
             (select m2.created_at, m2.entity_id from public.messages m2 where m2.entity_id = $2::uuid))
        and ($5::uuid is null or (m.created_at, m.entity_id) <
             (select m2.created_at, m2.entity_id from public.messages m2 where m2.entity_id = $5::uuid))
        and ($3::uuid is null or m.root_message_id = $3::uuid or m.entity_id = $3::uuid)
      order by case when $6 then m.created_at end desc, case when $6 then m.entity_id end desc,
               m.created_at, m.entity_id
      limit $4`, [bridge.anchor, backward ? null : after, opts.thread, opts.limit + 1, opts.before, backward]);
  const page = backward ? rows.slice(0, opts.limit).reverse() : rows.slice(0, opts.limit);
  const actors = await loadActors(q, page.map(r => r.author_id).filter((x): x is string => x !== null));
  const badges = await bridgeMessageBadges(q, page.map(r => r.id), 'bridges.log.read:badges');
  const items: BridgeLogEntry[] = page.map(r => {
    const actor = r.author_id ? actorOf(actors, r.author_id) : null;
    return {
      id: r.id, createdAt: iso(r.created_at)!,
      authorId: r.author_id, authorKind: actor?.kind ?? null,
      authorName: r.participant ?? actor?.displayName ?? '',
      body: r.body, parentMessageId: r.parent_id, rootMessageId: r.root_message_id,
      origin: r.direction && r.external_message_id
        ? { direction: r.direction, externalMessageId: r.external_message_id, participant: r.participant }
        : null,
      handle: r.handle,
      delivery: badges.get(r.id)?.delivery ?? null,
      trust: badges.get(r.id)?.trust ?? null,
    };
  });
  const first = page[0]?.id ?? null;
  const last = page.at(-1)?.id ?? null;
  // Older rows exist: a backward page knows from its extra row; a forward page asks.
  let older = backward ? rows.length > opts.limit : false;
  if (!backward && first) {
    const [probe] = await q.query<{ older: boolean }>(
      `select exists (
         select 1 from public.messages m join public.entities e on e.id = m.entity_id
          where m.anchor_id = $1 and e.deleted_at is null and internal.entity_readable(e.id)
            and ($3::uuid is null or m.root_message_id = $3::uuid or m.entity_id = $3::uuid)
            and (m.created_at, m.entity_id) < (select m2.created_at, m2.entity_id from public.messages m2 where m2.entity_id = $2::uuid)
       ) as older`, [bridge.anchor, first, opts.thread]);
    older = probe?.older === true;
  }
  if (opts.unread && last) await q.rpc('advance_bridge_read_cursor', [bridgeId, last]);
  return {
    bridgeId, logAnchorId: bridge.anchor, items, lastMessageId: last,
    // Newer rows follow: a forward page knows from its extra row; `before` always has its own message after it.
    more: backward ? opts.before !== null && page.length > 0 : rows.length > opts.limit,
    olderCursor: older ? first : null,
  };
}

/** A proposal as the SQL doors answer it (416), with its times as ISO strings. */
function proposalOf(raw: BridgeMemoryProposal): BridgeMemoryProposal {
  return {
    ...raw, version: Number(raw.version), decidedAt: iso(raw.decidedAt), expiresAt: iso(raw.expiresAt)!,
    createdAt: iso(raw.createdAt)!, updatedAt: iso(raw.updatedAt)!,
  };
}

/** 417's link rows carry timestamps as SQL renders them; the wire is ISO. */
function linkOf(row: BridgeIdentityLink): BridgeIdentityLink {
  return { ...row, verifiedAt: iso(row.verifiedAt)!, revokedAt: iso(row.revokedAt) };
}

/** The connection json 421's internal.bridge_connection_json builds, with its timestamps as ISO strings. */
function connectionOf(raw: Record<string, unknown>): BridgeConnectionView {
  const c = raw as unknown as BridgeConnectionView;
  return BridgeConnectionViewSchema.parse({
    ...c,
    createdAt: iso(c.createdAt), lastSeenAt: iso(c.lastSeenAt),
    offers: c.offers.map(o => ({ ...o, createdAt: iso(o.createdAt), bridges: Number(o.bridges) })),
  });
}

async function loadConnection(q: Querier, connectionId: string): Promise<BridgeConnectionView> {
  const rows = await q.rpc<Record<string, unknown>[]>('list_bridge_connections', [null]);
  const row = rows.find(r => r['id'] === connectionId);
  if (!row) throw new CollabError('not_found', 'Bridge connection is unavailable');
  return connectionOf(row);
}

/** What begin needs beyond the database: the runtime hub (B1b-2) and the QR relay. Both absent on a node without a runtime. */
export interface BridgeHandlerOptions {
  readonly runtime?: BridgeRuntimeLink;
  readonly connectionAuth?: ConnectionAuthRelay;
}

interface HandoverReceiving extends BridgeHandover {
  runtimeId: string | null; connectionStatus: string; conversationId: string;
}

const handoverOf = (h: BridgeHandover): BridgeHandover => ({
  ...h, createdAt: iso(h.createdAt)!, settledAt: iso(h.settledAt),
});

/**
 * accept's group check (D55, D28): the receiving number must be in the group
 * right now, by its own runtime's word. Anything short of an answer refuses;
 * an accept is never decided on a stale or guessed list.
 */
async function liveGroupIds(options: BridgeHandlerOptions, receiving: HandoverReceiving, requestId: string): Promise<string[]> {
  const offline = (why: string) => new CollabError('conflict',
    `your connection must be linked and running to accept, so its groups can be checked (${why})`,
    { details: { reason: 'connection_offline', connectionId: receiving.toConnectionId } });
  if (!options.runtime) throw offline('no runtime on this node');
  if (!receiving.runtimeId || receiving.connectionStatus !== 'linked') throw offline(receiving.connectionStatus);
  let frame: Awaited<ReturnType<BridgeRuntimeLink['listConversations']>>;
  try {
    frame = await options.runtime.listConversations(receiving.runtimeId, receiving.toConnectionId, `handover-${receiving.id}-${requestId}`);
  } catch (error) {
    throw offline((error as Error).message);
  }
  if (!frame) throw offline('its runtime is not connected');
  if ('error' in frame) throw offline(frame.error);
  return frame.items.map(item => item.conversationId);
}

type CreateBridgeSettings = BridgeConversationCreateInput['bridge'] & { targetId: string };

/** `create_bridge`'s arguments for a conversation; one list for the preflight and the real call. */
function createBridgeArgs(connectionId: string, conversation: { externalId: string; title: string; memberCount: number | null },
  b: CreateBridgeSettings, clientMutationId: string): unknown[] {
  return [
    b.spaceId, connectionId, conversation.externalId,
    JSON.stringify({ kind: 'group', title: conversation.title, memberCount: conversation.memberCount }),
    b.targetId, JSON.stringify(b.policy ?? {}), b.teammateId ?? null, b.purpose ?? null,
    b.quietHours ? JSON.stringify(b.quietHours) : null, b.workerPosting ?? true,
    b.retentionDays ?? null, b.actorId ?? null, clientMutationId,
  ];
}

/** Thrown to roll the preflight's transaction back; carries a replayed bridge when the call already ran. */
class PreflightPassed extends Error {
  constructor(readonly replayed: BridgeView | null) { super('preflight passed'); }
}

/** A replayed create answers with the group as its bridge recorded it; who was added is not kept. */
const recordedGroup = (b: BridgeView): BridgeConversationCreateResult['group'] => ({
  conversationId: b.conversation.externalId, subject: b.conversation.title, results: [], inviteLink: null, community: null,
});

function optionalUuidQuery(ctx: RequestContext, name: string): string | null {
  const value = ctx.query.get(name);
  if (value === null || value === '') return null;
  if (!isUuid(value)) throw new CollabError('invalid_input', `${name} must be an id`, { details: { path: name } });
  return value;
}

export function registerBridgeHandlers(registry: HandlerRegistry, deps: FacadeDeps, options: BridgeHandlerOptions = {}): void {
  const command = async <T>(ctx: RequestContext, work: (q: Querier) => Promise<T>) =>
    deps.db.tx(claimsFor(await deps.owner(), ctx, commandEnvelope(ctx)), work);
  const read = async <T>(ctx: RequestContext, work: (q: Querier) => Promise<T>) =>
    deps.db.tx(claimsFor(await deps.owner(), ctx), work);

  /** decline and withdraw share one shape: settle the offer, answer it with its bridge. */
  // The human guard is applied where each op is registered, so the catalog's
  // humanOnly <=> wrapped check (human-auth-kinds.test) can see it.
  const handoverClose = (rpc: 'decline_bridge_handover' | 'withdraw_bridge_handover') =>
    async (ctx: RequestContext): Promise<BridgeHandoverResult> => {
      const input = BridgeHandoverSettleInputSchema.parse(ctx.body);
      const handoverId = routeId(ctx, 'handoverId');
      return command(ctx, async q => {
        const result = await q.rpc<{ handover: BridgeHandover }>(rpc, [handoverId, input.clientMutationId]);
        return { handover: handoverOf(result.handover), bridge: await loadBridgeView(q, result.handover.bridgeId) };
      });
    };

  /** pause, resume and remove share one shape: a versioned call on the bridge. */
  const state = (rpc: 'pause_bridge' | 'resume_bridge' | 'remove_bridge') => async (ctx: RequestContext) => {
    const input = BridgeStateInputSchema.parse(ctx.body);
    const bridgeId = routeId(ctx, 'bridgeId');
    return command(ctx, async q => {
      await q.rpc(rpc, [bridgeId, input.expectedVersion, input.actorId ?? null, input.clientMutationId]);
      return loadBridgeView(q, bridgeId);
    });
  };

  registry.registerAll({
    'bridges.list': async ctx => {
      const spaceId = requireUuidParam(ctx, 'spaceId');
      const provider = ctx.query.get('provider');
      if (provider !== null && !(BRIDGE_PROVIDERS as readonly string[]).includes(provider)) {
        throw new CollabError('invalid_input', `provider must be one of ${BRIDGE_PROVIDERS.join(', ')}`);
      }
      const target = optionalUuidQuery(ctx, 'target');
      const includeEnded = ctx.query.get('includeEnded') === 'true';
      return read(ctx, async q => {
        const rows = await q.query<ViewRow>(
          `${VIEW_SELECT} and e.space_id = $1
             and exists (select 1 from public.bridges b where b.entity_id = e.id
                          and ($2::text is null or b.provider = $2)
                          and ($3::uuid is null or b.target_id = $3)
                          and ($4 or b.ended_at is null))
           order by e.created_at, e.id`, [spaceId, provider, target, includeEnded]);
        return { items: rows.map(viewOf) };
      });
    },
    'bridges.get': async ctx => read(ctx, async (q): Promise<BridgeDetailView> => {
      const bridgeId = requireUuidParam(ctx, 'bridgeId');
      const view = await loadBridgeView(q, bridgeId);
      return { ...view, recentPosters: await recentPosters(q, bridgeId), summary: await readBridgeChatSummary(q, bridgeId) };
    }),
    'bridges.create': requireHumanSession(async ctx => {
      const input = BridgeCreateInputSchema.parse(ctx.body);
      const spaceId = routeId(ctx, 'spaceId');
      return command(ctx, async q => {
        const result = await q.rpc<{ entity: { id: string } }>('create_bridge', [
          spaceId, input.connectionId, input.conversation.externalId,
          JSON.stringify({ kind: input.conversation.kind, title: input.conversation.title, memberCount: input.conversation.memberCount ?? null }),
          input.targetId, JSON.stringify(input.policy ?? {}), input.teammateId ?? null, input.purpose ?? null,
          input.quietHours ? JSON.stringify(input.quietHours) : null, input.workerPosting ?? true,
          input.retentionDays ?? null, input.actorId ?? null, input.clientMutationId,
        ]);
        return loadBridgeView(q, result.entity.id);
      });
    }, 'bridges.create is for a human: the number\'s owner, a space admin, at a keyboard'),
    'bridges.update': async ctx => {
      const input = BridgeUpdateInputSchema.parse(ctx.body);
      const bridgeId = routeId(ctx, 'bridgeId');
      return command(ctx, async q => {
        await q.rpc('update_bridge', [bridgeId, input.expectedVersion, JSON.stringify(input.patch), input.actorId ?? null, input.clientMutationId]);
        return loadBridgeView(q, bridgeId);
      });
    },
    'bridges.retarget': requireHumanSession(async ctx => {
      const input = BridgeRetargetInputSchema.parse(ctx.body);
      const bridgeId = routeId(ctx, 'bridgeId');
      return command(ctx, async q => {
        await q.rpc('retarget_bridge', [bridgeId, input.expectedVersion, input.targetId, input.actorId ?? null, input.clientMutationId]);
        return loadBridgeView(q, bridgeId);
      });
    }, 'bridges.retarget is for a human space admin'),
    'bridges.pause': state('pause_bridge'),
    'bridges.resume': state('resume_bridge'),
    'bridges.remove': requireHumanSession(state('remove_bridge'), 'bridges.remove is for a human space admin'),
    'bridges.participants.list': async ctx => read(ctx, q => readParticipants(q, requireUuidParam(ctx, 'bridgeId'))),
    'bridges.participants.update': requireHumanSession(async ctx => {
      const input = BridgeParticipantUpdateInputSchema.parse(ctx.body);
      const bridgeId = routeId(ctx, 'bridgeId');
      const externalId = requireParam(ctx, 'externalId');
      if (input.externalId !== undefined && input.externalId !== externalId) {
        throw new CollabError('invalid_input', 'body externalId does not match route');
      }
      return command(ctx, async q => {
        const result = await q.rpc<{ changed: boolean }>('update_bridge_participant',
          [bridgeId, externalId, JSON.stringify(input.patch), input.actorId ?? null, input.clientMutationId]);
        // The caller is an admin (the door checked), so the roster names the row unmasked.
        // By key or alternate (a number and its LID are one row); unmasked for the admin caller.
        const participant = (await readParticipants(q, bridgeId)).items
          .find(p => p.externalId === externalId || p.altExternalIds.includes(externalId)) ?? null;
        return { bridgeId, externalId, changed: result.changed, participant } satisfies BridgeParticipantUpdateResult;
      });
    }, 'bridges.participants.update is for a human space admin'),
    'bridges.handles.list': async ctx => read(ctx, async q => {
      const bridgeId = requireUuidParam(ctx, 'bridgeId');
      await loadBridgeView(q, bridgeId);
      const rows = await q.query<{
        space_id: string; handle: string; entity_id: string; kind: 'chat' | 'work_session'; title: string | null;
        status: 'live' | 'ended'; created_at: Date | string; first_at: Date | string; last_at: Date | string;
      }>(
        `select h.space_id, h.handle, h.entity_id, h.kind, h.title, h.status, h.created_at, a.first_at, a.last_at
           from public.bridge_handle_appearances a
           join public.bridge_handles h on h.space_id = a.space_id and h.handle = a.handle
          where a.bridge_id = $1
          order by a.last_at desc, h.handle`, [bridgeId]);
      const items: BridgeHandleAppearance[] = rows.map(r => ({
        spaceId: r.space_id, handle: r.handle, entityId: r.entity_id, kind: r.kind, title: r.title, status: r.status,
        createdAt: iso(r.created_at)!, firstAt: iso(r.first_at)!, lastAt: iso(r.last_at)!,
      }));
      return { items };
    }),
    'bridges.handles.claim': async ctx => {
      const input = BridgeHandleClaimInputSchema.parse(ctx.body ?? {});
      const spaceId = routeId(ctx, 'spaceId');
      return command(ctx, async q => {
        const row = await q.rpc<BridgeHandle>('claim_bridge_handle', [spaceId, input.title ?? null]);
        return { ...row, createdAt: iso(row.createdAt)! };
      });
    },
    'bridges.log.read': async ctx => {
      const bridgeId = requireUuidParam(ctx, 'bridgeId');
      const unread = ctx.query.get('unread') === 'true';
      const latest = ctx.query.get('latest') === 'true';
      const since = optionalUuidQuery(ctx, 'since');
      const before = optionalUuidQuery(ctx, 'before');
      // One way to choose the page: --unread, --since, --latest or --before.
      if ([unread, since !== null, latest, before !== null].filter(Boolean).length > 1) {
        throw new CollabError('invalid_input', 'pass one of --unread, --since, --latest or --before');
      }
      const thread = optionalUuidQuery(ctx, 'thread');
      const limit = Math.min(limitOf(ctx.query.get('limit')), BRIDGE_LOG_LIMIT_MAX);
      // --unread moves the caller's cursor, so it runs as a write transaction;
      // --latest and --before never move it.
      const run = unread ? command : read;
      return run(ctx, q => readLog(q, bridgeId, { since, before, latest, thread, limit, unread }));
    },
    'bridges.connections.list': async ctx => {
      const provider = ctx.query.get('provider');
      if (provider !== null && !(BRIDGE_PROVIDERS as readonly string[]).includes(provider)) {
        throw new CollabError('invalid_input', `provider must be one of ${BRIDGE_PROVIDERS.join(', ')}`);
      }
      return read(ctx, async q => {
        const rows = await q.rpc<Record<string, unknown>[]>('list_bridge_connections', [provider]);
        return { items: rows.map(connectionOf) };
      });
    },
    'bridges.connections.begin': requireHumanSession(async (ctx): Promise<BridgeConnectionBeginResult> => {
      const input = BridgeConnectionBeginInputSchema.parse(ctx.body);
      // Slack's pasted tokens (v4) live in this local and the runtime's `connect`
      // frame only: never an SQL argument, a stored row, a response or a log line.
      const { credential } = input;
      // The Slack app the tokens belong to (xapp-1-<A…>-…): not a secret, and all
      // of the token SQL sees. One live connection per app on this node.
      const appId = credential ? /^xapp-\d+-([A-Z0-9]+)-/.exec(credential.appToken)?.[1] ?? null : null;
      const claims = claimsFor(await deps.owner(), ctx, commandEnvelope(ctx));
      const row = await deps.db.tx(claims, q => q.rpc<Record<string, unknown>>('begin_bridge_connection', [
        input.provider, input.label ?? null, input.connectionId ?? null, input.clientMutationId, appId,
      ]));
      const connection = connectionOf(row);
      const { runtime, connectionAuth } = options;
      if (connection.provider === 'slack') {
        // No QR relay: the runtime checks the tokens (auth.test) and answers `state`.
        if (!runtime || !claims.identityId) return { connection, runtime: 'offline' };
        const linked = await runtime.connect({
          provider: 'slack', connectionId: connection.id, ...(credential ? { credential } : {}),
        }, claims);
        if (!linked) return { connection, runtime: 'offline' };
        return { connection: { ...connection, runtimeId: linked.runtimeId }, runtime: 'connecting' };
      }
      if (!runtime || !connectionAuth || !claims.identityId || connection.provider !== 'whatsapp') {
        return { connection, runtime: 'offline' };
      }
      // Armed before the connect, so a QR the runtime sends at once is not dropped.
      connectionAuth.expect(connection.id, { identityId: claims.identityId, autoOwner: ctx.identity.kind === 'auto-owner' });
      try {
        // The caller's own claims: the hub binds runtime_id as the number's owner, never as the worker.
        const linked = await runtime.connect({
          provider: 'whatsapp', connectionId: connection.id, ...(input.authFlow ? { authFlow: input.authFlow } : {}),
        }, claims);
        if (!linked) {
          connectionAuth.settle(connection.id);
          return { connection, runtime: 'offline' };
        }
        return { connection: { ...connection, runtimeId: linked.runtimeId }, runtime: 'connecting' };
      } catch (error) {
        connectionAuth.settle(connection.id);
        throw error;
      }
    }, 'bridges.connections.begin is for a human: the number\'s owner, at a keyboard'),
    'bridges.connections.offer': requireHumanSession(async (ctx): Promise<BridgeConnectionOfferResult> => {
      const input = BridgeConnectionOfferInputSchema.parse(ctx.body);
      const connectionId = routeId(ctx, 'connectionId');
      return command(ctx, async q => {
        // D83: agentGroups on a space already offered changes only that.
        const offered = input.agentGroups !== undefined
          && (await loadConnection(q, connectionId)).offers.some(o => o.spaceId === input.spaceId);
        const credentialId = offered ? null : (await q.rpc<{ entity: { id: string } }>('offer_bridge_connection', [
          connectionId, input.spaceId, input.visibility ?? 'public', input.label ?? null, input.clientMutationId,
        ])).entity.id;
        const set = input.agentGroups === undefined ? null
          : await q.rpc<{ credentialId: string }>('set_bridge_offer_agent_groups', [connectionId, input.spaceId, input.agentGroups]);
        return { connection: await loadConnection(q, connectionId), credentialId: credentialId ?? set!.credentialId };
      });
    }, 'bridges.connections.offer is for a human: the number\'s owner'),
    'bridges.connections.withdraw': requireHumanSession(async (ctx): Promise<BridgeConnectionWithdrawResult> => {
      const input = BridgeConnectionWithdrawInputSchema.parse(ctx.body);
      const connectionId = routeId(ctx, 'connectionId');
      return command(ctx, async q => {
        const result = await q.rpc<{ entity: { id: string }; patches: { id: string }[] }>('withdraw_bridge_connection', [
          connectionId, input.spaceId, input.clientMutationId,
        ]);
        const credentialId = result.entity.id;
        return {
          connection: await loadConnection(q, connectionId), credentialId,
          pausedBridgeIds: result.patches.map(p => p.id).filter(id => id !== credentialId),
        };
      });
    }, 'bridges.connections.withdraw is for a human: the number\'s owner'),
    'bridges.connections.remove': requireHumanSession(async (ctx): Promise<BridgeConnectionRemoveResult> => {
      const input = BridgeConnectionRemoveInputSchema.parse(ctx.body ?? {});
      const connectionId = routeId(ctx, 'connectionId');
      const removed = await command(ctx, q => q.rpc<{
        connection: Record<string, unknown>; endedBridgeIds: string[]; revokedCredentialIds: string[];
      }>('remove_bridge_connection', [connectionId, input.clientMutationId]));
      const connection = connectionOf(removed.connection);
      options.connectionAuth?.settle(connectionId);
      // After the commit: the bridges have ended, so the allowlist the hub pushes is already empty.
      const told = options.runtime
        ? await options.runtime.disconnect(connectionId, { logout: true, runtimeId: connection.runtimeId })
        : false;
      return {
        connection, endedBridgeIds: removed.endedBridgeIds, revokedCredentialIds: removed.revokedCredentialIds,
        runtime: told ? 'logged_out' : 'offline',
      };
    }, 'bridges.connections.remove is for a human: the number\'s owner'),
    'bridges.conversations.list': requireHumanSession(async (ctx): Promise<BridgeConversationListResult> => {
      const connectionId = requireUuidParam(ctx, 'connectionId');
      // D28: the owner's own connection only; a node admin is not the owner.
      const conn = await read(ctx, q => q.rpc<{ id: string; status: string; runtimeId: string | null }>(
        'bridge_connection_for_owner', [connectionId]));
      if (!options.runtime || !conn.runtimeId) {
        throw new CollabError('upstream_unavailable', 'no bridge runtime holds this connection; link it with `tm8 bridge connection begin`',
          { details: { reason: 'runtime_offline' } });
      }
      const frame = await options.runtime.listConversations(conn.runtimeId, connectionId, randomUUID());
      if (!frame) {
        throw new CollabError('upstream_unavailable', 'the bridge runtime holding this connection is not connected',
          { details: { reason: 'runtime_offline' } });
      }
      if ('error' in frame) {
        throw new CollabError('upstream_unavailable', `the bridge runtime could not list groups: ${frame.error}`,
          { details: { reason: 'runtime_error' } });
      }
      // Answered as it came; nothing about it is kept.
      return { connectionId, items: frame.items };
    }, 'bridges.conversations.list is for a human: the number\'s owner'),
    // A new group on the owner's number (D28: owner only, human only), bridged
    // in the same call when `bridge` is given. Everything that could refuse the
    // bridge is tried first, in a transaction that is rolled back, so a refusal
    // never leaves a group on WhatsApp that nothing bridges.
    'bridges.conversations.create': requireHumanSession(async (ctx): Promise<BridgeConversationCreateResult> => {
      const input = BridgeConversationCreateInputSchema.parse(ctx.body);
      const connectionId = routeId(ctx, 'connectionId');
      const participants = input.participants.map((raw, i) => {
        const jid = bridgeParticipantJid(raw);
        if (!jid) {
          throw new CollabError('invalid_input', `participant "${raw}" is not a phone number in international form (+91 98765 43210) or a WhatsApp user id`,
            { details: { path: `participants.${i}` } });
        }
        return jid;
      });
      const conn = await read(ctx, q => q.rpc<{ id: string; status: string; runtimeId: string | null }>(
        'bridge_connection_for_owner', [connectionId]));
      // No target: the bridge lands on a new session for the teammate, started
      // first so the preflight checks it like any target, and stopped again if
      // the group is never bridged. A retry starts no second one.
      let sessionId: string | null = null;
      if (!input.bridge.targetId) {
        const starter = deps.bridgeCommands as (Partial<BridgeWorkStarter> & object) | undefined;
        if (!starter?.startSession) {
          throw new CollabError('not_implemented', 'this node cannot start a session for the group (it needs the execution runtime); name a target with targetId');
        }
        const claims = claimsFor(await deps.owner(), ctx, commandEnvelope(ctx));
        ({ sessionId } = await starter.startSession(claims, {
          spaceId: input.bridge.spaceId, teamMemberId: input.bridge.teammateId!,
          title: `${input.title} (WhatsApp)`.slice(0, 80), clientMutationId: `${input.clientMutationId}:session`,
        }));
      }
      const settings: CreateBridgeSettings = { ...input.bridge, targetId: input.bridge.targetId ?? sessionId! };
      const abandon = async () => {
        const starter = deps.bridgeCommands as (Partial<BridgeWorkStarter> & object) | undefined;
        if (!sessionId || !starter?.stopSession) return;
        const claims = claimsFor(await deps.owner(), ctx, commandEnvelope(ctx));
        await starter.stopSession(claims, sessionId, { reason: 'its WhatsApp group was not bridged', clientMutationId: `${input.clientMutationId}:session:stop` })
          .catch(() => undefined);
      };
      try {
        const probe = { externalId: `tm8-preflight-${randomUUID()}@g.us`, title: input.title, memberCount: null };
        try {
          await command(ctx, async q => {
            const result = await q.rpc<{ entity: { id: string } }>('create_bridge',
              createBridgeArgs(connectionId, probe, settings, input.clientMutationId));
            const view = await loadBridgeView(q, result.entity.id);
            throw new PreflightPassed(view.conversation.externalId === probe.externalId ? null : view);
          });
        } catch (error) {
          if (!(error instanceof PreflightPassed)) throw error;
          // The same mutation id already made its group and bridge: answer that, make nothing.
          if (error.replayed) return { connectionId, group: recordedGroup(error.replayed), bridge: error.replayed, sessionId };
        }
        if (!options.runtime || !conn.runtimeId || conn.status !== 'linked') {
          throw new CollabError('upstream_unavailable', 'this number must be linked and its runtime running to make a group; link it with `tm8 bridge connection begin`',
            { details: { reason: 'runtime_offline' } });
        }
        const frame = await options.runtime.createGroup(conn.runtimeId,
          { requestId: randomUUID(), connectionId, subject: input.title, participants });
        if (!frame) {
          throw new CollabError('upstream_unavailable', 'the bridge runtime holding this connection is not connected',
            { details: { reason: 'runtime_offline' } });
        }
        if ('error' in frame) {
          throw new CollabError('upstream_unavailable', `WhatsApp did not make the group: ${frame.error}`,
            { details: { reason: 'runtime_error' } });
        }
        const group = { conversationId: frame.conversationId, subject: frame.subject, results: frame.results, inviteLink: frame.inviteLink, community: frame.community ?? null };
        // The number itself, and everyone WhatsApp added.
        const memberCount = 1 + group.results.filter(r => r.status === 'added').length;
        try {
          const bridge = await command(ctx, async q => {
            const result = await q.rpc<{ entity: { id: string } }>('create_bridge', createBridgeArgs(connectionId,
              { externalId: group.conversationId, title: group.subject, memberCount }, settings, input.clientMutationId));
            return loadBridgeView(q, result.entity.id);
          });
          return { connectionId, group, bridge, sessionId };
        } catch (error) {
          // Something changed since the preflight: the group stands, so name it for `tm8 bridge create`.
          if (!(error instanceof CollabError)) throw error;
          throw new CollabError(error.code, `the group was made (${group.conversationId}) but not bridged: ${error.message}`,
            { details: { ...(error.details ?? {}), conversationId: group.conversationId } });
        }
      } catch (error) {
        await abandon();
        throw error;
      }
    }, 'bridges.conversations.create is for a human: the number\'s owner, at a keyboard'),
    // D83 (432): the session a bridge lands on forks its group. Not human-only:
    // the guards are the owner's agentGroups, that session, the source roster
    // and the rate limits, all checked in SQL and the executor.
    'bridges.groups.fork': async (ctx): Promise<BridgeGroupForkResult> => {
      const input = BridgeGroupForkInputSchema.parse(ctx.body);
      const bridgeId = routeId(ctx, 'bridgeId');
      const starter = deps.bridgeCommands as (Partial<BridgeWorkStarter> & object) | undefined;
      if (!starter?.forkStart) {
        throw new CollabError('not_implemented', 'this node runs no bridge command executor (it needs the execution runtime)');
      }
      const claims = claimsFor(await deps.owner(), ctx, commandEnvelope(ctx));
      return starter.forkStart(claims, { ...input, bridgeId });
    },
    'bridges.work.start': async (ctx): Promise<BridgeWorkStartResult> => {
      const input = BridgeWorkStartInputSchema.parse(ctx.body);
      const bridgeId = routeId(ctx, 'bridgeId');
      const starter = deps.bridgeCommands as (Partial<BridgeWorkStarter> & object) | undefined;
      if (!starter?.workStart) {
        throw new CollabError('not_implemented', 'this node runs no bridge command executor (it needs the execution runtime)');
      }
      const claims = claimsFor(await deps.owner(), ctx, commandEnvelope(ctx));
      return starter.workStart(claims, { ...input, bridgeId });
    },
    // L4 (448): bridge asks. Off unless main.ts built the service (TM8_BRIDGE_ASKS=1).
    'bridges.asks.open': async (ctx): Promise<{ kind: 'json'; status: number; data: BridgeAskView }> => {
      const input = BridgeAskOpenInputSchema.parse(ctx.body);
      const bridgeId = routeId(ctx, 'bridgeId');
      const asks = asksOrRefuse(deps.bridgeAsks, 'bridges.asks.open');
      const claims = claimsFor(await deps.owner(), ctx, commandEnvelope(ctx));
      // The caller must see the bridge (RLS); the approver is checked in SQL (448).
      await deps.db.tx(claims, q => loadBridgeView(q, bridgeId));
      const { clientMutationId: _m, actorId: _a, ...ask } = input;
      const view = await asks.open(identityOf(claims), { ...ask, bridgeId } as OpenAskInput);
      return { kind: 'json', status: 201, data: view };
    },
    'bridges.asks.get': async (ctx): Promise<BridgeAskView> => {
      const askId = requireUuidParam(ctx, 'askId');
      // Off: no ask can exist, so none is found (not a stub 501; the open is the 501).
      if (!deps.bridgeAsks) throw new CollabError('not_found', 'ask not found');
      return deps.bridgeAsks.get(identityOf(claimsFor(await deps.owner(), ctx)), askId);
    },
    // The token is the capability; the consume is bound to (taskId, digest) and
    // spends it at most once. A wrong task or action does not spend it.
    'bridges.asks.consume': async (ctx): Promise<ApprovalConsumeResult> => {
      const input = BridgeAskConsumeInputSchema.parse(ctx.body);
      const asks = asksOrRefuse(deps.bridgeAsks, 'bridges.asks.consume');
      claimsFor(await deps.owner(), ctx, commandEnvelope(ctx));
      return asks.consume(input.token, { taskId: input.taskId, digest: input.digest });
    },
    // 494: campaign post approvals. open/get/consume admit a running tool run only
    // (SQL, internal.post_approval_caller_run); the rule for who counts is SQL's too.
    'bridges.postApprovals.open': async (ctx): Promise<{ kind: 'json'; status: number; data: BridgePostApprovalView }> => {
      const input = BridgePostApprovalOpenInputSchema.parse(ctx.body);
      const posts = postsOrRefuse(deps.bridgePostApprovals, 'bridges.postApprovals.open');
      const view = await posts.open(claimsFor(await deps.owner(), ctx, commandEnvelope(ctx)), routeId(ctx, 'bridgeId'), input);
      return { kind: 'json', status: 201, data: view };
    },
    'bridges.postApprovals.get': async (ctx): Promise<BridgePostApprovalView> => {
      const id = requireUuidParam(ctx, 'approvalId');
      // Off: no card can exist, so none is found (as bridges.asks.get; the open is the 501).
      if (!deps.bridgePostApprovals) throw new CollabError('not_found', 'post approval not found');
      return deps.bridgePostApprovals.get(claimsFor(await deps.owner(), ctx), id);
    },
    'bridges.postApprovals.consume': async (ctx): Promise<BridgePostApprovalConsumeResult> => {
      const id = requireUuidParam(ctx, 'approvalId');
      const input = BridgePostApprovalConsumeInputSchema.parse(ctx.body);
      const posts = postsOrRefuse(deps.bridgePostApprovals, 'bridges.postApprovals.consume');
      return posts.consume(claimsFor(await deps.owner(), ctx, commandEnvelope(ctx)), id, input);
    },
    'bridges.postApprovals.policy.get': async (ctx): Promise<BridgePostApprovalPolicyView> => {
      const toolId = requireUuidParam(ctx, 'toolId');
      if (!deps.bridgePostApprovals) throw new CollabError('not_found', 'post approval policy not found');
      return deps.bridgePostApprovals.policyGet(claimsFor(await deps.owner(), ctx), toolId);
    },
    'bridges.postApprovals.policy.set': requireHumanSession(async (ctx): Promise<BridgePostApprovalPolicyView> => {
      const toolId = requireUuidParam(ctx, 'toolId');
      const input = BridgePostApprovalPolicySetInputSchema.parse(ctx.body);
      const posts = postsOrRefuse(deps.bridgePostApprovals, 'bridges.postApprovals.policy.set');
      return posts.policySet(claimsFor(await deps.owner(), ctx, commandEnvelope(ctx)), toolId, input);
    }, 'who may approve posts is set by the person who saved the Buffer key, at a keyboard'),
    // B3 (417, §4.6): the caller's own links. Begin and revoke are human-only
    // here and in SQL; an agent can neither mint a proof of its owner nor end one.
    'bridges.links.begin': requireHumanSession(async ctx => {
      const input = BridgeLinkBeginInputSchema.parse(ctx.body ?? {});
      return command(ctx, async q => {
        const row = await q.rpc<BridgeLinkCode>('begin_bridge_link', [input.provider]);
        return { kind: 'json' as const, status: 201, data: { ...row, expiresAt: iso(row.expiresAt)!, createdAt: iso(row.createdAt)! } };
      });
    }, 'a link code is for a human: open Account → Linked identities'),
    'bridges.links.list': async ctx => read(ctx, async (q): Promise<BridgeLinksList> => {
      const out = await q.rpc<BridgeLinksList>('my_bridge_links', []);
      return {
        items: out.items.map(linkOf),
        pending: out.pending.map(p => ({ ...p, expiresAt: iso(p.expiresAt)!, createdAt: iso(p.createdAt)! })),
      };
    }),
    'bridges.links.revoke': requireHumanSession(async ctx => {
      const input = BridgeLinkRevokeInputSchema.parse(ctx.body ?? {});
      const linkId = requireUuidParam(ctx, 'linkId');
      if (input.linkId !== undefined && input.linkId !== linkId) {
        throw new CollabError('invalid_input', 'body linkId does not match route');
      }
      return command(ctx, async q => linkOf(await q.rpc<BridgeIdentityLink>('revoke_bridge_link', [linkId])));
    }, 'unlinking is for a human: open Account → Linked identities'),
    'bridges.handover.offer': requireHumanSession(async (ctx): Promise<BridgeHandoverResult> => {
      const input = BridgeHandoverOfferInputSchema.parse(ctx.body);
      const bridgeId = routeId(ctx, 'bridgeId');
      return command(ctx, async q => {
        const result = await q.rpc<{ handover: BridgeHandover }>('offer_bridge_handover', [
          bridgeId, input.toConnectionId, input.clientMutationId]);
        return { handover: handoverOf(result.handover), bridge: await loadBridgeView(q, bridgeId) };
      });
    }, 'bridges.handover.offer is for a human: the connection\'s owner or a space admin'),
    'bridges.handover.accept': requireHumanSession(async (ctx): Promise<BridgeHandoverResult> => {
      const input = BridgeHandoverSettleInputSchema.parse(ctx.body);
      const handoverId = routeId(ctx, 'handoverId');
      // Who may accept is checked before the runtime is asked anything.
      const receiving = await read(ctx, q => q.rpc<HandoverReceiving>('bridge_handover_receiving', [handoverId]));
      // A settled offer goes straight to the door: it replays or refuses.
      const live = receiving.status === 'offered' ? await liveGroupIds(options, receiving, ctx.requestId) : [];
      return command(ctx, async q => {
        const result = await q.rpc<{ handover: BridgeHandover; readdressed?: number }>('accept_bridge_handover', [
          handoverId, live, input.clientMutationId]);
        return {
          handover: handoverOf(result.handover), bridge: await loadBridgeView(q, result.handover.bridgeId),
          readdressed: Number(result.readdressed ?? 0),
        };
      });
    }, 'bridges.handover.accept is for a human: the receiving number\'s owner, in tm8 (D9)'),
    'bridges.handover.decline': requireHumanSession(handoverClose('decline_bridge_handover'),
      'bridges.handover.decline is for a human: the receiving number\'s owner'),
    'bridges.handover.withdraw': requireHumanSession(handoverClose('withdraw_bridge_handover'),
      'bridges.handover.withdraw is for a human: who offered it, the connection\'s owner or a space admin'),
    'bridges.listen': async ctx => {
      const input = BridgeListenInputSchema.parse(ctx.body);
      const bridgeId = routeId(ctx, 'bridgeId');
      return command(ctx, q => q.rpc<BridgeListenResult>('set_bridge_listen', [bridgeId, input.wake]));
    },
    // D29, D61-D63 (416): `/remember` proposals. Made only by the command
    // executor (proposeBridgeMemory); listed and decided only here, in tm8.
    'bridges.memories.proposals.list': async ctx => {
      const bridgeId = requireUuidParam(ctx, 'bridgeId');
      const status = ctx.query.get('status');
      if (status !== null && !(BRIDGE_MEMORY_PROPOSAL_STATUSES as readonly string[]).includes(status)) {
        throw new CollabError('invalid_input', `status must be one of ${BRIDGE_MEMORY_PROPOSAL_STATUSES.join(', ')}`);
      }
      const limit = Math.min(limitOf(ctx.query.get('limit')), 200);
      return read(ctx, async (q): Promise<BridgeMemoryProposalListResult> => {
        const rows = await q.rpc<BridgeMemoryProposal[]>('list_bridge_memory_proposals', [bridgeId, status, limit]);
        return { items: rows.map(proposalOf) };
      });
    },
    'bridges.memories.proposals.resolve': requireHumanSession(async ctx => {
      const input = BridgeMemoryProposalResolveInputSchema.parse(ctx.body);
      const bridgeId = routeId(ctx, 'bridgeId');
      const proposalId = requireUuidParam(ctx, 'proposalId');
      if (input.proposalId !== undefined && input.proposalId !== proposalId) {
        throw new CollabError('invalid_input', 'body proposalId does not match route');
      }
      return command(ctx, async q => {
        const row = proposalOf(await q.rpc<BridgeMemoryProposal>('resolve_bridge_memory_proposal',
          [proposalId, input.decision, input.statement ?? null, input.note ?? null]));
        // The route names the bridge; a proposal of another bridge is not here.
        if (row.bridgeId !== bridgeId) throw new CollabError('not_found', 'Memory proposal is unavailable');
        return row;
      });
    }, 'memory proposals are accepted in tm8 by a person, never by an agent or from WhatsApp (D29)'),
  });
}
