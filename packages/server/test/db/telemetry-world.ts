/**
 * Two Spaces and the people who try to read across, for the telemetry suites.
 *
 *   Ada    a server admin, and a plain member of Space A
 *   Olu    owns Space A, and is no server admin: owning a Space is not administering the machine
 *   Mia    a plain member of Space A
 *   Bo     owns Space B, and is in no other
 *   Sam    signed in, and in no Space
 *
 * Rows are written with triggers off: a fixture says how a session ended, it does not live through it.
 */
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

import { createDb } from '../../src/db/client.js';
import type { Db, DbClaims, Querier } from '../../src/db/types.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

export const NODE = '127.0.0.1:17777';
export type Person = 'ada' | 'olu' | 'mia' | 'bo' | 'sam';
export type SpaceName = 'A' | 'B';

export interface SessionFacts {
  title?: string;
  node?: string | null;
  kind?: string;
  model?: string | null;
  status?: string;
  outcome?: 'open' | 'completed' | 'stopped';
  startedAt?: Date | null;
  createdAt?: Date;
  exitedAt?: Date | null;
  endedKind?: string | null;
  usage?: unknown;
  usageSource?: 'claude_transcript' | 'codex_rollout';
  usageAt?: Date;
  tool?: string;
  projectEntityId?: string | null;
  /** Leaves the session without a teammate when null. */
  teammateId?: string | null;
}

export interface AnswerFacts {
  usage?: Record<string, number>;
  cost?: number;
  provider?: string;
  model?: string;
  failure?: { code: string; message?: string };
  /** The text of the answer: what a failed one says about itself. */
  says?: string;
}

/** The document a Claude session leaves (185), with one tally for each model. */
export const claudeUsage = (byModel: Record<string, [input: number, cacheRead: number, cacheWrite: number, output: number]>, costUsd: number | null,
  over: Record<string, unknown> = {}) => ({
  transcript: {
    models: Object.keys(byModel), lastTurnContextTokens: 615_000, contextWindow: null, lastApiError: null, tools: [],
    byModel: Object.fromEntries(Object.entries(byModel).map(([model, [inputTokens, cacheReadTokens, cacheCreationTokens, outputTokens]]) =>
      [model, { inputTokens, cacheReadTokens, cacheCreationTokens, outputTokens }])),
    ...over,
  },
  harness: costUsd === null ? null : { costUsd },
});

export class TelemetryWorld {
  readonly spaces: Record<SpaceName, string> = { A: randomUUID(), B: randomUUID() };
  readonly members: Record<string, string> = {};
  readonly teammates: Record<SpaceName, string> = { A: randomUUID(), B: randomUUID() };

  private constructor(readonly scratch: W1ScratchDatabase, readonly db: Db, private readonly tag: string) {}

  static async create(label: string, files = migrationFiles()): Promise<TelemetryWorld> {
    const scratch = await createW1ScratchDatabase(label);
    scratch.apply(files);
    const world = new TelemetryWorld(scratch, createDb(scratch.url, { max: 4 }), label);
    await world.seed();
    return world;
  }

  async destroy(): Promise<void> {
    await this.db.end();
    await this.scratch.destroy();
  }

  identity(who: Person): string { return `${this.tag}-${who}`; }

  /** The claims of a person in a browser. `space` pins the session to that Space, as the UI's sessions are. */
  claims(who: Person, space?: SpaceName, over: Partial<DbClaims> = {}): DbClaims {
    return {
      identityId: this.identity(who), authKind: 'browser', requestId: 'telemetry', nodeAdmin: who === 'ada' && !space,
      ...(space ? { sessionSpaceId: this.spaces[space] } : {}), ...over,
    };
  }

  as<T>(who: Person, space: SpaceName | undefined, run: (q: Querier) => Promise<T>, over: Partial<DbClaims> = {}): Promise<T> {
    return this.db.tx(this.claims(who, space, over), run);
  }

  /** The server's own recorder. */
  worker<T>(run: (q: Querier) => Promise<T>): Promise<T> {
    return this.db.tx({ backgroundJob: 'telemetry', requestId: 'telemetry' }, run);
  }

  /** Straight into the tables, triggers off. */
  raw<T>(run: (c: PoolClient) => Promise<T>): Promise<T> {
    return this.scratch.transaction(async (c) => {
      await c.query(`set local session_replication_role = 'replica'`);
      return run(c);
    });
  }

  async entity(c: PoolClient, space: SpaceName, kind: string, id: string = randomUUID(), over: { createdAt?: Date; deleted?: boolean } = {}): Promise<string> {
    await c.query(
      `insert into public.entities(id, space_id, kind, position, created_by, created_at, deleted_at)
       values ($1, $2, $3, 0, $4, coalesce($5, now()), case when $6 then now() end)`,
      [id, this.spaces[space], kind, this.members[`${space === 'A' ? 'mia' : 'bo'}${space}`] ?? id, over.createdAt ?? null, over.deleted ?? false]);
    return id;
  }

  async edge(c: PoolClient, space: SpaceName, type: string, from: string, to: string, props: unknown = {}): Promise<void> {
    await c.query(
      `insert into public.edges(space_id, src_id, dst_id, type, props, created_by) values ($1, $2, $3, $4, $5, $2)`,
      [this.spaces[space], from, to, type, JSON.stringify(props)]);
  }

  session(space: SpaceName, facts: SessionFacts = {}, id = randomUUID()): Promise<string> {
    return this.raw(async (c) => {
      const startedAt = facts.startedAt === undefined ? new Date() : facts.startedAt;
      const createdAt = facts.createdAt ?? startedAt ?? new Date();
      await this.entity(c, space, 'work_session', id, { createdAt });
      await c.query(
        `insert into public.work_sessions(entity_id, title, node_id, session_kind, model, status, outcome, outcome_at, outcome_source,
           created_at, started_at, exited_at, ended_kind, usage, usage_source, usage_recorded_at, agent_tool, credential_binding,
           project_entity_id, workdir_mode, boot_phase, boot_phase_at)
         values ($1, $2, $3, $4, $5, $6, $7, case when $7 <> 'open' then now() end, case when $7 <> 'open' then 'self' end,
           $8, $9, $10, $11, $12, $13, $14, $15, 'legacy', $16, 'scratch',
           case when $9::timestamptz is null then 'admitted' else 'live' end, coalesce($9, $8))`,
        [id, facts.title ?? 'A session', facts.node === undefined ? NODE : facts.node, facts.kind ?? 'agent',
          facts.model === undefined ? 'claude-opus-5-5' : facts.model,
          facts.status ?? (facts.exitedAt ? 'failed' : 'running'), facts.outcome ?? 'open', createdAt, startedAt,
          facts.exitedAt ?? null, facts.endedKind ?? null, facts.usage === undefined ? null : JSON.stringify(facts.usage),
          facts.usage === undefined ? null : facts.usageSource ?? 'claude_transcript',
          facts.usage === undefined ? null : facts.usageAt ?? facts.exitedAt ?? new Date(),
          facts.tool ?? 'claude-code', facts.projectEntityId ?? null]);
      if (facts.teammateId !== null) await this.edge(c, space, 'participates_in', facts.teammateId ?? this.teammates[space], id);
      return id;
    });
  }

  /** A tool that Mia runs in Space A, live. */
  toolRun(node: string | null = null): Promise<string> {
    return this.raw(async (c) => {
      const id = await this.entity(c, 'A', 'work_session');
      await c.query(`insert into public.work_sessions(entity_id, title, node_id, session_kind, status, credential_binding, workdir_mode, tool_id, tool_version, tool_tm8_access,
          tool_inputs, tool_keep_open, tool_state, tool_timeout_seconds, tool_source_sha256, tool_output_tail)
        values ($1, 'A tool', $2, 'tool', 'running', 'legacy', 'scratch', $1, 1, 'write', '{}', false, 'running', 60, repeat('a', 64), '')`, [id, node]);
      return id;
    });
  }

  /**
   * The access an agent has: one token at a time, for the account of the person it works for. `link`: it came through a
   * space link, and goes with the session of that link (256).
   */
  token(session: string, who: Person, over: { createdAt?: Date; expiresAt?: Date; revoked?: boolean; link?: { id: string; session: string } } = {}): Promise<string> {
    return this.raw(async (c) => {
      await c.query('update public.auth_sessions set revoked_at = now() where work_session_id = $1 and revoked_at is null', [session]);
      const { rows: [{ id }] } = await c.query(
        `insert into public.auth_sessions(account_id, kind, acting_as_team_member_id, work_session_id, token_hash, expires_at, space_id, created_at, revoked_at,
           via_link_id, parent_session_id)
         select a.id, 'agent', $2, $1, md5($5) || md5($5 || 'x'), $7, e.space_id, $3, case when $4 then now() end, $8, $9
           from public.accounts a, public.entities e where a.identity_id = $6 and e.id = $1 returning id`,
        [session, this.teammates.A, over.createdAt ?? new Date(Date.now() - 3_600_000), over.revoked ?? false, randomUUID(), this.identity(who),
          over.expiresAt ?? new Date(Date.now() + 7 * 86_400_000), over.link?.id ?? null, over.link?.session ?? null]);
      return id;
    });
  }

  /** What a session was doing, as the server wrote it down at the time. */
  did(session: string, space: SpaceName, to: string, when: Date): Promise<unknown> {
    return this.raw((c) => c.query(
      `insert into public.workspace_events(space_id, seq, event_type, payload, occurred_at, subject_ids)
       values ($2, internal.next_event_seq($2), 'session.process_changed', jsonb_build_object('id', $1::text, 'to', $3::text), $4, array[$1::uuid])`,
      [session, this.spaces[space], to, when]));
  }

  chat(space: SpaceName, title = 'A chat', id = randomUUID()): Promise<string> {
    return this.raw(async (c) => {
      const owner = space === 'A' ? 'mia' : 'bo';
      await this.entity(c, space, 'chat', id);
      await c.query(
        `insert into public.chats(entity_id, space_id, title, teammate_id, model, provider, agent_tool, chat_mode, workdir_mode, cwd,
           native_session_id, configured_by_identity_id, configured_by_member_id, client_mutation_id)
         values ($1, $2, $3, $4, 'claude-opus-5-5', 'anthropic', 'claude-code', 'ask', 'scratch', '/tmp', $5, $6, $7, $8)`,
        [id, this.spaces[space], title, this.teammates[space], randomUUID(), this.identity(owner), this.members[`${owner}${space}`], id]);
      return id;
    });
  }

  /** One answer. `usage` and `cost` are what the provider said, so leave them out for a tool that says nothing. */
  answer(chatId: string, at: Date, facts: AnswerFacts = {}): Promise<string> {
    return this.raw(async (c) => {
      const { rows: [{ n }] } = await c.query('select count(*)::integer + 1 as n from public.chat_turns where chat_id = $1', [chatId]);
      const { rows: [{ space_id }] } = await c.query('select space_id from public.chats where entity_id = $1', [chatId]);
      const id = randomUUID(), message = randomUUID();
      await c.query(`insert into public.entities(id, space_id, kind, position, created_by) values ($1, $2, 'message', 0, $1)`, [message, space_id]);
      await c.query('insert into public.messages(entity_id, anchor_id, author_id, body) values ($1, $2, $1, $3)', [message, chatId, facts.says ?? 'An answer']);
      await c.query(
        `insert into public.chat_turns(turn_id, chat_id, user_message_id, agent_message_id, state, pricing_provider, pricing_model, provider, model,
           usage, usage_source, total_cost_usd, failure, queued_at, started_at, completed_at, turn_ordinal)
         values ($1, $2, $3, $4, $5, $6, $7, $6, $7, $8, case when $8::jsonb is null then null else 'c1_usage_item' end, $9, $10, $11, $11, $11, $12)`,
        [id, chatId, randomUUID(), message, facts.failure ? 'error' : 'completed', facts.provider ?? 'anthropic', facts.model ?? 'claude-opus-5-5',
          facts.usage ? JSON.stringify(facts.usage) : null, facts.cost ?? null, facts.failure ? JSON.stringify(facts.failure) : null, at, n]);
      return id;
    });
  }

  private async seed(): Promise<void> {
    await this.raw(async (c) => {
      for (const who of ['ada', 'olu', 'mia', 'bo', 'sam'] as const) {
        await c.query('insert into public.user_profiles(identity_id, display_name) values ($1, $1)', [this.identity(who)]);
        await c.query(
          `insert into public.accounts(username, identity_id, status, is_node_admin, password_algorithm, password_hash)
           values ($1, $1, 'active', $2, 'scrypt', 'x')`, [this.identity(who), who === 'ada']);
      }
      for (const [name, owner] of [['A', 'olu'], ['B', 'bo']] as const) {
        await c.query('insert into public.spaces(id, name, created_by_identity) values ($1, $2, $3)',
          [this.spaces[name], `Space ${name}`, this.identity(owner)]);
      }
      for (const [who, space, role] of [
        ['ada', 'A', 'member'], ['olu', 'A', 'owner'], ['mia', 'A', 'member'], ['bo', 'B', 'owner'],
      ] as const) {
        const id = randomUUID();
        this.members[`${who}${space}`] = id;
        await this.entity(c, space, 'member', id);
        await c.query(
          'insert into public.members(entity_id, space_id, identity_id, role, display_name) values ($1, $2, $3, $4, $3)',
          [id, this.spaces[space], this.identity(who), role]);
      }
      for (const [space, owner, name] of [['A', 'oluA', 'Helper'], ['B', 'boB', 'Other']] as const) {
        await this.entity(c, space, 'team_member', this.teammates[space]);
        await c.query('insert into public.team_members(entity_id, owner_member_id, name) values ($1, $2, $3)',
          [this.teammates[space], this.members[owner], name]);
      }
    });
  }
}
