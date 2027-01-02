/**
 * The database seam — TYPES ONLY, owned by the coordinator and frozen for the
 * G1A lanes.
 *
 * Three lanes need to talk to Postgres and they are being built concurrently:
 * the facade handlers (db/client.ts implements this), the events mapper, and
 * the execution handlers. If each waited for the others' concrete code to
 * exist, nothing would compile until everything did. So the INTERFACE lands
 * first, in a file nobody else edits, and all three code against it from
 * minute one.
 *
 * The rule this file encodes: **a database session carries only claims that
 * cannot go stale** (STATE 'Claims contract'). RLS resolves membership and
 * can_act_as from TABLES, never from a claim snapshot — so there is no seat
 * here for a "roles" or "memberships" claim, and adding one would reintroduce
 * the staleness window the ruling exists to close.
 *
 * The surface was four for W1/W2 and is FIVE from 082 (ruling R11): `auth_kind`
 * joined it because an auth session's kind is immutable for the life of the
 * session, which is precisely what membership is not. Read `authKind`'s own
 * doc below before adding a sixth — "is it immutable?" is the test, not "is it
 * useful?".
 */

/**
 * The canonical claims, and the whole trusted surface of a db session.
 *
 * `SET LOCAL` — not `SET` — because these must die with the transaction. A
 * pooled connection that keeps a claim after COMMIT hands the next request
 * someone else's identity.
 */
export interface DbClaims {
  /** Immutable scope from the verified auth session; used only to narrow tool minting. */
  readonly apiScope?: 'read' | 'write' | undefined;
  /** → `tm8.auth_session_id`. Immutable verified token-row identity; runtime
   * authorization re-reads its generation ownership at the effect boundary. */
  readonly authSessionId?: string | undefined;
  /** → `SET LOCAL tm8.identity_id`. The authenticated identity row. */
  readonly identityId?: string | undefined;
  /** → `SET LOCAL tm8.actor_id`. The effective author (acting-as target). */
  readonly actorId?: string | undefined;
  /**
   * → `SET LOCAL tm8.node_admin`, serialised as the literal string `'true'` or
   * `'false'`. Not `'on'`/`'off'`: 001_core_graph.sql:166 tests
   * `lower(claim) = 'true'`, so any other spelling silently reads as "not an
   * admin" rather than raising. Verified against a live database, 2026-07-25.
   */
  readonly nodeAdmin?: boolean | undefined;
  /** → `SET LOCAL tm8.request_id`. Joins an audit row to a client-visible id. */
  readonly requestId?: string | undefined;
  /**
   * → `SET LOCAL tm8.auth_kind`. The fifth claim (082, ruling R11): the
   * SERVER-RESOLVED kind of the auth session — `'browser'`, `'cli'`, `'agent'`
   * or `'agent_runtime'` — read from `auth_sessions` by token hash in
   * `resolveBearerIdentity`, never asserted by the client.
   *
   * Read by `internal.require_human_auth_kind()`, which gates the four
   * `credentials.*` RPCs and FAILS CLOSED: null, empty and unrecognised all
   * refuse. An omitted value therefore binds as `''` and is refused, which is
   * the intended behaviour for any caller that cannot say what it is — not an
   * oversight to be patched with an `is null` escape.
   *
   * It exists because an agent's bearer credential carries its owner's FULL
   * identity and not a reduced principal (sub-doc 14, channel C7): every other
   * predicate — `identity_id()`, `can_act_as`, `is_space_member` — answers as
   * the human. This claim is the only thing that tells the two apart.
   */
  readonly authKind?: string | undefined;
  /**
   * → `SET LOCAL tm8.session_space_id`. The sixth claim (227, plan W0a): the
   * space the auth session is pinned to, from `auth_sessions.space_id`. When
   * set, every membership helper answers only for that space. Omitted binds as
   * `''` — unpinned, exactly the pre-227 behaviour.
   */
  readonly sessionSpaceId?: string | undefined;
  /**
   * → `SET LOCAL tm8.via_link`. The seventh claim (256, W7p): the space link
   * the auth session descends from, from `auth_sessions.via_link_id` — set on
   * a `link` session and on every agent session minted under one. When set,
   * the git and model credential reads refuse and a spawn takes only the
   * target's default space credential. Omitted binds as `''`: not link-bound.
   *
   * EVERY claims builder that forwards `sessionSpaceId` must forward this too
   * (`test/via-link-claim-forwarding.test.ts`): dropping it fails OPEN.
   */
  readonly viaLinkId?: string | undefined;
  /**
   * → `SET LOCAL tm8.work_session_id`. The eighth claim (299, Spec D1): the
   * work session an AGENT bearer was minted for, from
   * `auth_sessions.work_session_id`. Read by `internal.caller_work_session`, so
   * a claim made from inside a session (`task transition --claim`, `task
   * release`, `session complete`) is the SESSION's, not the teammate's the token
   * acts as. Written once by the issuing RPC and never updated; SQL re-checks it
   * names a session in the target space. Omitted binds as `''`: not a session.
   */
  readonly workSessionId?: string | undefined;
  /**
   * → `SET LOCAL tm8.background_job`. The ninth claim (306, P0e): the name of
   * the IN-PROCESS scheduler job this transaction runs for. Only the tracking
   * jobs and the loop executor set it; no HTTP, CLI or MCP claims builder does,
   * and `identity/claims.ts` never binds it. `internal.is_tracking_worker()`
   * reads it to let the tracking doors span spaces, and
   * `internal.is_loops_worker()` (375) to let the loop executor read due loops
   * and keep its run bookkeeping across spaces (384, 385) — and nothing else
   * does. A name outside
   * `BACKGROUND_JOB_CLAIMS` binds as `''`.
   */
  readonly backgroundJob?: BackgroundJobClaim | undefined;
}

/**
 * The only values `tm8.background_job` may carry. Closed on purpose: the claim
 * widens what a tracking door accepts, so the set of callers that can hold it
 * is a list a reviewer can read.
 *
 * `loops.execute-due` (375) opens the executor's cross-space reads
 * (`loops_due_for_executor`, `loops_claimable`, `loop_runs_open_for_executor`)
 * and its run bookkeeping (`loop_run_claim`, `loop_run_launched`,
 * `loop_run_launch_failed`, `loop_run_settle`, `loops_park_orphans`), and no
 * door that writes a loop's content. A FIRING runs under the loop's own space
 * claims instead — see 375's header. The allow-list line for
 * `internal.is_loops_worker()` names each door.
 */
export const BACKGROUND_JOB_CLAIMS = [
  'tracking.observer',
  'tracking.forge-watcher',
  'loops.execute-due',
  // 398 (Bridges B1b-2): the in-process bridges worker — the runtime hub's
  // allowlist push and outbox dispatch, the notice API and the watchdog.
  'bridges.runtime',
  // 516: who may be in a voice room, asked when LiveKit tells who came. 517: and when the talk of a room goes to its session.
  'voice.rooms',
  // 467: the recorder of the Observe dashboard. It opens the telemetry doors,
  // which write numbers about the server, and nothing else.
  'telemetry',
  // 480: the job that brings back the sessions a restart ended. It opens the
  // doors of that list; each session is resumed as the person it worked for.
  // 490: and the doors for agents that a session host holds: whose they are,
  // the end of their tokens, and that a host ended with them.
  'execution.come-back',
  // 489: the recorder of Talk. It opens the doors that write down what the
  // agents inside a session say to each other, and nothing else.
  'talk',
] as const;
export type BackgroundJobClaim = (typeof BACKGROUND_JOB_CLAIMS)[number];

/** A handle to one open transaction. Valid only inside `Db.tx`'s callback. */
export interface Querier {
  /** Raw parameterised SQL. READS ONLY — every write goes through `rpc`. */
  query<R = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<R[]>;
  /**
   * `query`, for a statement that is asked again and again and costs more to
   * plan than to run. The connection keeps its plan under `name`, made once for
   * any parameters, so `sql` must be the same text every time and must read its
   * rows by key: a plan that depends on the values belongs in `query`.
   * Optional, so that a stand-in for tests can leave it out.
   */
  prepared?<R = Record<string, unknown>>(name: string, sql: string, params: readonly unknown[]): Promise<R[]>;
  /**
   * Call one of Cygnus's SECURITY DEFINER functions from db/migrations/007.
   *
   * `fn` is a bare qualified name (`public.create_task`); args bind
   * positionally. This is the ONLY write path — no handler issues INSERT,
   * UPDATE or DELETE directly, because the RPCs are where the command ledger,
   * the event capture trigger and the F1/F2 guards live. A raw INSERT that
   * "works" silently skips all three.
   */
  rpc<T = unknown>(fn: string, args?: readonly unknown[]): Promise<T>;
}

export interface Db {
  /**
   * Run `fn` inside a single transaction with `claims` applied via SET LOCAL.
   * Commits on resolve, rolls back on throw. Postgres SQLSTATEs raised inside
   * are translated to the contract's error taxonomy on the way out.
   */
  tx<T>(claims: DbClaims, fn: (q: Querier) => Promise<T>): Promise<T>;
  /** One RPC in its own transaction — the common command-handler shape. */
  rpc<T = unknown>(claims: DbClaims, fn: string, args?: readonly unknown[]): Promise<T>;
  /** One read in its own transaction — the common read-handler shape. */
  query<R = Record<string, unknown>>(
    claims: DbClaims,
    sql: string,
    params?: readonly unknown[],
  ): Promise<R[]>;
  /** Closes the pool. Called once at shutdown. */
  end(): Promise<void>;
}
