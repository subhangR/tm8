/**
 * `collections.query` — the one query executor behind every list in the
 * product: boards, channel tabs, the home presets, search-less browsing.
 *
 * TWO THINGS ARE LOAD-BEARING HERE.
 *
 * **Keyset, never OFFSET (DEV-5).** Every page is ordered by `(sortValue, id)`
 * and the cursor carries that pair. OFFSET paging silently skips or repeats
 * rows whenever anything is inserted between two page fetches — which, in a
 * live workspace, is always. The cursor is the contract's opaque
 * `{v:2,k:[...]}` base64url form, so a stale or foreign cursor is rejected as
 * `invalid_cursor` rather than reinterpreted as page 1.
 *
 * **The filters are executed, not approximated.** `readyToPull` reproduces
 * `ready_to_work`'s dependency rule (007:2337) rather than merely filtering on
 * `work_status`, because a task blocked on an unfinished hard dependency is not
 * ready no matter what its status column says.
 *
 * The `query` echoed back in the result is the query as RESOLVED, so a client
 * (or a channel auto-tab) can re-run it verbatim and get the same rows.
 */
import { createHash } from 'node:crypto';
import {
  COLLECTION_TREE_LEVEL_MAX,
  CollabError,
  decodeCursor,
  encodeCursor,
  type CollectionGroup,
  type CollectionAddItemInput,
  type CollectionQuery,
  type CollectionResult,
  type CollectionTree,
  type CollectionTreeLevel,
  type EntityKind,
  type EntitySummary,
  type Page,
} from '@tm8/contract';
import { withCraftWork } from '../../crafts/work.js';
import type { Querier } from '../../db/types.js';
import type { OperationHandler } from '../../http/types.js';
import type { FacadeDeps } from '../deps.js';
import { claimsFor, commandEnvelope, limitOf, MAX_LIMIT, requireUuidParam } from '../context.js';
import {
  assembleSummaries, withChildCounts, readEntityRows, ENTITY_FROM, MICROS,
} from '../entity-read.js';
import { toCommandResult, type RpcCommandResult } from './entities.js';
import { runsOnListedFrom } from '../services/w2/runs-on-visibility.js';
import { storyRootWarnings } from '../placement-guidance.js';
import { withHeaderWarnings } from '../../headers/write.js';

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

type SortName = NonNullable<CollectionQuery['sort']>;

interface SortSpec {
  /** SQL expression the page is ordered by. */
  readonly expr: string;
  readonly dir: 'asc' | 'desc';
  /** Cast applied to the cursor's sort value so the row comparison type-checks. */
  readonly cast: string;
  /**
   * The SAME value rendered so the cursor can carry it EXACTLY.
   *
   * Never let a temporal sort key reach the cursor as a JavaScript `Date`.
   * `timestamptz` carries MICROSECONDS and a `Date` keeps only milliseconds, so
   * the encoded key lands strictly before the row it came from; both temporal
   * sorts here are DESC, where that does not loop but SILENTLY SKIPS every row
   * sharing the lost millisecond — and `activityAt_desc` is the DEFAULT sort.
   * `date` is worse in a quieter way: node-pg parses it at LOCAL midnight, so
   * `toISOString()` can move a due date to the previous day west of UTC.
   * Rendering in SQL removes both hazards; numeric sorts need no rendering.
   */
  readonly cursorExpr: string;
}

/**
 * `dueDate` sorts NULLs last by coalescing to a sentinel rather than using
 * `NULLS LAST`: a keyset comparison over a nullable column cannot express
 * "nulls last" as a simple row comparison, and getting that subtly wrong loses
 * rows at a page boundary. A sentinel makes the column total-ordered.
 */
const PROGRESS_SORT_SQL = `coalesce(case e.kind
    when 'task' then (internal.task_progress(e.id) ->> 'percent')::int
    when 'story' then (internal.story_summary(e.id) -> 'weighted' ->> 'percent')::int
  end, 101)`;

const SORTS: Record<SortName, SortSpec> = {
  activityAt_desc: {
    expr: 'e.activity_at', dir: 'desc', cast: 'timestamptz', cursorExpr: MICROS('e.activity_at'),
  },
  updatedAt_desc: {
    expr: 'e.updated_at', dir: 'desc', cast: 'timestamptz', cursorExpr: MICROS('e.updated_at'),
  },
  createdAt_desc: {
    expr: 'e.created_at', dir: 'desc', cast: 'timestamptz', cursorExpr: MICROS('e.created_at'),
  },
  position: {
    expr: 'e.position', dir: 'asc', cast: 'double precision', cursorExpr: 'e.position',
  },
  dueDate: {
    expr: "coalesce(t.due_date, '9999-12-31'::date)",
    dir: 'asc',
    cast: 'date',
    cursorExpr: "to_char(coalesce(t.due_date, '9999-12-31'::date), 'YYYY-MM-DD')",
  },
  // Same sentinel posture as `dueDate` above, for the same keyset reason — and
  // the same `to_char` rather than a JS `toISOString()`, which node-pg would
  // parse at LOCAL midnight and could shift a day west of UTC.
  startDate: {
    expr: "coalesce(t.start_date, '9999-12-31'::date)",
    dir: 'asc',
    cast: 'date',
    cursorExpr: "to_char(coalesce(t.start_date, '9999-12-31'::date), 'YYYY-MM-DD')",
  },
  priority: {
    expr: "case t.priority when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end",
    dir: 'asc',
    cast: 'integer',
    cursorExpr: "case t.priority when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end",
  },
  // 307: least progress first — the weighted percent a task or story row
  // carries. No figure (no countable work, or another kind) sorts last on the
  // sentinel 101, for the same keyset reason as `dueDate`.
  progress: {
    expr: PROGRESS_SORT_SQL,
    dir: 'asc',
    cast: 'integer',
    cursorExpr: PROGRESS_SORT_SQL,
  },
};

const DEFAULT_SORT: SortName = 'activityAt_desc';

/**
 * Bind an opaque keyset to the complete semantic query that minted it.
 *
 * A syntactically valid `(sortValue,id)` from another filter is more dangerous
 * than a malformed cursor: Postgres can execute it and return a plausible but
 * incorrect page. The first cursor key is therefore a stable digest of the
 * normalized query plus the operation scope. `cursor` and `limit` are excluded
 * because they control traversal rather than membership/order, and `tree`
 * because it only says what rides along under each page (S5); changing any
 * filter, hierarchy, grouping, layout, graph lens, or sort invalidates it.
 */
function cursorFingerprint(
  query: CollectionQuery,
  sort: SortName,
  scope: string,
): string {
  const { cursor: _cursor, limit: _limit, tree: _tree, ...shape } = query;

  const stable = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(stable).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .filter(([, child]) => child !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, child]) => [key, stable(child)]),
      );
    }
    return value;
  };

  const canonical = JSON.stringify(stable({ ...shape, sort, scope }));
  return createHash('sha256').update(canonical).digest('base64url').slice(0, 22);
}

/**
 * A cursor must fail CLOSED.
 *
 * A cursor minted for one sort is meaningless under another — `encodeCursor
 * (['zzz-not-a-real-sort-value', 'ent_foreign'])` aimed at an `activityAt_desc`
 * page is not a timestamp. Bound straight into `$n::timestamptz` it raises
 * SQLSTATE 22007 from deep inside the query, which surfaces as a 503 and reads
 * like the database is unwell.
 *
 * Worse than the wrong status is the failure mode this prevents: if a foreign
 * key were ever coerced into something castable, the page would silently
 * resume from the WRONG POSITION — a wrong-page-of-results bug that presents
 * as data loss. So the key is checked against the sort's own type before it
 * goes anywhere near SQL, and a mismatch is `invalid_cursor` (400), which is
 * exactly what it is: the client's cursor is not usable here.
 */
function assertCursorKey(value: unknown, cast: string): string | number {
  const fail = (why: string): never => {
    throw new CollabError('invalid_cursor', `invalid cursor: ${why}`);
  };
  if (value === null || value === undefined) return fail('missing sort key');

  switch (cast) {
    case 'timestamptz':
    case 'date': {
      const s = String(value);
      if (Number.isNaN(Date.parse(s))) return fail(`sort key ${JSON.stringify(s)} is not a timestamp`);
      return s;
    }
    case 'double precision':
    case 'integer': {
      const n = Number(value);
      if (!Number.isFinite(n)) return fail(`sort key ${JSON.stringify(value)} is not a number`);
      return n;
    }
    default:
      return String(value);
  }
}

/** The last row's id, which is always a uuid. */
function assertCursorId(value: unknown): string {
  const s = String(value ?? '');
  if (!UUID_RE.test(s)) {
    throw new CollabError('invalid_cursor', `invalid cursor: ${JSON.stringify(s)} is not an entity id`);
  }
  return s;
}

/** The raw sort value for the last row of a page, as it goes into the cursor. */
/**
 * The cursor's sort key, taken from `__sort_cursor` — rendered by Postgres, so
 * it is already exact. A `Date` reaching here at all means some sort forgot its
 * `cursorExpr`, which is the truncation bug returning; it is refused rather
 * than silently converted.
 */
function sortKeyOf(row: { __sort_cursor?: unknown }, sort: SortName): string | number {
  const raw = row.__sort_cursor;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string') return raw;
  if (raw === null || raw === undefined) {
    throw new CollabError('upstream_unavailable', `sort key missing for ${sort}`);
  }
  throw new CollabError(
    'upstream_unavailable',
    `sort key for ${sort} is not exact text — a Date here would truncate the cursor`,
  );
}

// ---------------------------------------------------------------------------
// WHERE assembly
// ---------------------------------------------------------------------------

class Params {
  readonly values: unknown[] = [];
  /** Bind a value and return its placeholder. Nothing reaches SQL by concatenation. */
  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value: string, field: string): string {
  if (!UUID_RE.test(value)) throw new CollabError('invalid_input', `${field} must be a uuid`);
  return value;
}

function assertUuids(values: readonly string[], field: string): string[] {
  return values.map((v) => assertUuid(v, field));
}

/**
 * The unresolved-hard-dependency predicate, shared by `readyToPull` and by the
 * blocked badge. `internal.is_resolved` decides what "resolved" means — since
 * phase 5 (migration 152) that is `status_category = 'done'` for EVERY kind,
 * with `pull_request` overridden to the forge's merged state. Asking it here
 * keeps one definition, which is what let that widening reach this predicate
 * without a line changing.
 */
const UNBLOCKED_PREDICATE = `not exists (
  select 1 from public.edges dep
   where dep.src_id = e.id
     and dep.type = 'depends_on'
     and coalesce((dep.props ->> 'hard')::boolean, true)
     and not internal.is_resolved(dep.dst_id)
)`;

/**
 * The searchable title text. `entities` has no title column — each kind keeps
 * its own on its detail row, and `titleOf` (entity-read.ts) picks the arm in
 * JS. Every join in `ENTITY_FROM` is `entity_id`-unique, so at most one of
 * these is non-null per row and `coalesce` selects exactly the kind's arm.
 * A memory's title is derived from its statement, so the statement is what
 * is searched. Kinds without an arm here never match a title search.
 */
const TITLE_TEXT = `coalesce(t.title, sty.title, d.title, ws.title, drw.title, sk.name, sp.name,
  tm.name, mem.display_name, col.name, ch.name, vc.name, f.name, memo.statement,
  art.name, lp.title, gr.title, cht.title, ctr.title, pr.title, ppd.name, cev.title, '')`;

/**
 * The short descriptions a picker search may also match (`filters.words`):
 * the one-line "what is this for" a skill, spell, artifact or collection
 * carries. Not a task's or doc's body — that is prose, and a word anywhere in
 * it would bury the title hits under every page that mentions it.
 */
const DESCRIPTION_TEXT = `coalesce(sk.description, sp.description, art.description, col.description, sty.description, '')`;

/**
 * `filters.words` as the words it requires: lowercased, split on whitespace
 * and on the separators names are written with, deduplicated, at most 8.
 * Exported for the unit test; empty when the text holds no word at all.
 */
export function searchWords(text: string): string[] {
  const words = text.toLowerCase().split(/[\s\-_./:]+/).filter((word) => word.length > 0);
  return [...new Set(words)].slice(0, 8);
}

function buildWhere(query: CollectionQuery, p: Params): string[] {
  const where: string[] = [`e.space_id = ${p.add(assertUuid(query.spaceId, 'spaceId'))}`];
  const f = query.filters ?? {};

  // Soft-delete posture. Default EXCLUDE: a tombstone is a graph-shape record,
  // not a list row.
  switch (f.deleted ?? 'exclude') {
    case 'only':
      where.push('e.deleted_at is not null');
      break;
    case 'include':
      break;
    default:
      where.push('e.deleted_at is null');
  }

  // The lifecycle bucket, beside the soft-delete posture on purpose: these are
  // the two envelope-level dispositions a list row has, and the four category
  // tabs run this predicate on every read. It sits on `e`, not on `t`, which is
  // the whole reason the column was denormalized — a category filter that
  // needed the task join could never serve the kinds that gain a status later.
  //
  // Kind-narrowing, by the same mechanism `status` uses: an entity with no
  // status has a NULL `status_category`, and `NULL = any(...)` is never true.
  // So the filter's PRESENCE restricts the page to entities that have a status,
  // which in this phase means tasks — no `kinds` clause required, and no
  // silently-included doc claiming to be To Do.
  //
  // Indexed by `entities(space_id, status_category) where deleted_at is null`
  // (147), which is the shape this actually runs in: space predicate first,
  // category second, tombstones already excluded by the default posture above.
  if (f.category && f.category.length > 0) {
    where.push(`e.status_category = any(${p.add(f.category)}::text[])`);
  }

  if (query.kinds && query.kinds.length > 0) {
    where.push(`e.kind = any(${p.add(query.kinds)}::text[])`);
  }

  // Labels (410): all of (`@>`) and any of (`&&`), kind-neutral. Both are
  // operators `entities_labels_gin` serves, so a label filter is an index
  // probe rather than a scan of the space.
  if (f.labels && f.labels.length > 0) {
    where.push(`e.labels @> ${p.add(assertUuids(f.labels, 'labels'))}::uuid[]`);
  }
  if (f.labelsAny && f.labelsAny.length > 0) {
    where.push(`e.labels && ${p.add(assertUuids(f.labelsAny, 'labelsAny'))}::uuid[]`);
  }

  // G6 (232): a member who left or was removed is not a list row — the
  // members screen and `member_count` already say so — and neither is a
  // persona whose OWNER's membership ended, or it would stay pickable in the
  // mention and assignee lists. Both rows stay reachable by id, so old content
  // still renders its author as "(left)". Only a query that can return those
  // kinds pays for it: one pkey probe per member / team_member row.
  // `to_jsonb(...) ->> 'status'`, as in `loadActors`, so a position-pinned
  // suite on a pre-232 chain reads every member as active.
  const canReturn = (kind: EntityKind): boolean =>
    !query.kinds || query.kinds.length === 0 || query.kinds.includes(kind);
  if (canReturn('member')) {
    where.push(
      `(e.kind <> 'member' or not exists (select 1 from public.members ended
         where ended.entity_id = e.id and to_jsonb(ended) ->> 'status' in ('left', 'removed')))`,
    );
  }
  if (canReturn('team_member')) {
    where.push(
      `(e.kind <> 'team_member' or not exists (select 1 from public.team_members ended_tm
         join public.members ended_owner on ended_owner.entity_id = ended_tm.owner_member_id
         where ended_tm.entity_id = e.id and to_jsonb(ended_owner) ->> 'status' in ('left', 'removed')))`,
    );
  }

  if (query.subtreeOf) {
    // Descendants, NOT the root: "the subtree of X" is the things under X.
    // `entity_tree` is depth-capped so a pathological hierarchy cannot turn
    // one list request into an unbounded scan.
    // `= any(array(...))`, not `in (select ...)`: the semi-join form let the
    // planner walk the whole space in activity order through every detail
    // join and only then probe the tree (11s on an 18k-entity space, 57014).
    // The array is an InitPlan computed once, so the outer scan is a pkey
    // lookup of just the descendants (~5ms).
    where.push(
      `e.id = any(array(select id from public.entity_tree(${p.add(assertUuid(query.subtreeOf, 'subtreeOf'))}, 32) where depth > 0))`,
    );
  }

  if (query.parentId !== undefined) {
    where.push(
      query.parentId === null
        ? 'e.parent_id is null'
        : `e.parent_id = ${p.add(assertUuid(query.parentId, 'parentId'))}`,
    );
  }

  if (f.status && f.status.length > 0) {
    where.push(`t.work_status = any(${p.add(f.status)}::text[])`);
  }

  // Board tab wave (2026-08-16): same kind-narrowing semantics as status —
  // t.priority is NULL for every non-task row, so presence restricts to tasks.
  if (f.priority && f.priority.length > 0) {
    where.push(`t.priority = any(${p.add(f.priority)}::text[])`);
  }

  // A22: same kind-narrowing semantics as status — ws.status is NULL for
  // every non-work_session row, and NULL = any(...) is never true, so the
  // filter's presence restricts the result to work_sessions in these statuses.
  if (f.sessionStatus && f.sessionStatus.length > 0) {
    where.push(`ws.status = any(${p.add(f.sessionStatus)}::text[])`);
  }
  // 301 (Spec D1 §5.3): the outcome axis, same kind-narrowing.
  if (f.sessionOutcome && f.sessionOutcome.length > 0) {
    where.push(`ws.outcome = any(${p.add(f.sessionOutcome)}::text[])`);
  }

  // Memory text (the MCP `memory_search` tool): rows whose statement,
  // mechanism, subject scope or does-not-establish text contains ANY of the
  // terms, case-insensitively. Kind-narrowing like `status` — the four
  // columns live on the memory arm — said explicitly as `memo.entity_id is
  // not null` so the planner discards every other kind before it lowercases
  // anything. `position`, not LIKE: raw substring semantics with nothing to
  // escape, the same `includes` the tool used to run over a 200-char
  // title/excerpt prefix, moved to the columns that prefix could not reach.
  if (f.terms && f.terms.length > 0) {
    where.push('memo.entity_id is not null');
    where.push(`exists (
      select 1 from unnest(${p.add(f.terms)}::text[]) term
       where position(lower(term) in lower(concat_ws(' ',
               memo.statement, memo.mechanism, memo.subject_scope, memo.does_not_establish))) > 0
    )`);
  }

  // Title substring, any kind (the entity pickers: the task attach palette
  // pairs it with `kinds`). `position`, not LIKE, for the reason `terms`
  // gives above: raw substring semantics with no wildcard to escape — a `%`
  // typed into a picker is a percent sign, not a pattern.
  if (f.titleContains !== undefined) {
    const needle = f.titleContains.trim();
    if (needle.length > 0) {
      where.push(`position(lower(${p.add(needle)}::text) in lower(${TITLE_TEXT})) > 0`);
    }
  }

  // Every word, in the title or a short description (the attach palette's
  // search). A picker query is what a person types — "skill creator" for
  // `skill-creator` — and `titleContains` matched it as one literal string,
  // so any query whose spacing or order differed from the stored name found
  // nothing. Same `position` reasoning as above. A text that is all
  // separators keeps the literal title match rather than matching everything.
  if (f.words !== undefined) {
    const words = searchWords(f.words);
    if (words.length > 0) {
      where.push(`not exists (
        select 1 from unnest(${p.add(words)}::text[]) word
         where position(word in lower(concat_ws(' ', ${TITLE_TEXT}, ${DESCRIPTION_TEXT}))) = 0
      )`);
    } else if (f.words.trim().length > 0) {
      where.push(`position(lower(${p.add(f.words.trim())}::text) in lower(${TITLE_TEXT})) > 0`);
    }
  }

  // A CREDENTIAL LOGIN TERMINAL IS NOT WORK (082, architect Ruling 16) and the
  // rule belongs HERE, not only in the client.
  //
  // `projectRows` (tm8-ui/src/data/project/domain-store.ts) has dropped
  // `sessionKind === 'credential'` from every list for as long as the rule has
  // existed, but this query never knew about it — so `page.items` and
  // `page.total` counted rows the list then refused to render, and the two
  // could not agree by construction. Measured on the launch node: the session
  // list's To Do tab read `1` and rendered ZERO rows (the row was an eight-day
  // old `spawning` credential terminal) while Done was inflated by eight more.
  //
  // It also contains a residual `credential-sessions.ts` states outright:
  // nothing writes a credential session's status after its process dies —
  // `reconcileNodeGhosts` cannot reap one, because 083 leaves `node_id` NULL by
  // construction precisely so it cannot. That file's own instruction is that a
  // READ MODEL must never derive from a credential work session's status. A
  // count is a read model; this is that instruction applied.
  //
  // `is distinct from` and NOT `<> 'credential'`: `ws.session_kind` is NULL on
  // every row that is not a work_session at all, and a plain `<>` would drop
  // the entire graph.
  where.push(`ws.session_kind is distinct from 'credential'`);
  // Tool sessions live in their tool's run history, including retained PTYs.
  where.push(`ws.session_kind is distinct from 'tool'`);

  if (f.axes) {
    for (const [axis, values] of Object.entries(f.axes)) {
      if (!values || values.length === 0) continue;
      // `axes` is jsonb; `->>` keeps this on the GIN-indexed column's semantics
      // without needing a containment expression per value.
      where.push(`t.axes ->> ${p.add(axis)} = any(${p.add(values)}::text[])`);
    }
  }

  if (f.assigneeIds && f.assigneeIds.length > 0) {
    where.push(`exists (
      select 1 from public.edges a
       where a.src_id = e.id and a.type = 'assigned_to'
         and a.dst_id = any(${p.add(assertUuids(f.assigneeIds, 'assigneeIds'))}::uuid[])
    )`);
  }

  if (f.assignedByIds && f.assignedByIds.length > 0) {
    where.push(`exists (
      select 1 from public.edges a
       where a.src_id = e.id and a.type = 'assigned_to'
         and a.assigned_by = any(${p.add(assertUuids(f.assignedByIds, 'assignedByIds'))}::uuid[])
    )`);
  }

  if (f.edge) {
    const { type, direction, entityId } = f.edge;
    const self = direction === 'outgoing' ? 'src_id' : 'dst_id';
    const other = direction === 'outgoing' ? 'dst_id' : 'src_id';
    const anchor = p.add(assertUuid(entityId, 'filters.edge.entityId'));
    // runs_on counts only when the filter's anchor is the session: listing the
    // sessions that point at a credential is its gated usage read.
    where.push(`exists (
      select 1 from public.edges g
       where g.${self} = e.id and g.type = ${p.add(type)}
         and g.${other} = ${anchor}
         and ${runsOnListedFrom('g', `${anchor}::uuid`)}
    )`);
  }

  if (f.activeSince) {
    // The clock window. `activity_at` is the same column `activityAt_desc`
    // orders by, so a windowed read is the default ordering with a floor under
    // it rather than a second notion of recency the client has to reconcile.
    where.push(`e.activity_at >= ${p.add(f.activeSince)}::timestamptz`);
  }

  for (const [key, column] of [['skillProvider', 'provider'], ['skillLevel', 'level'], ['skillRoot', 'root_ref'], ['skillMissing', 'missing']] as const) {
    if (f[key] !== undefined) where.push(`exists(select 1 from public.skills sf where sf.entity_id = e.id and sf.${column} = ${p.add(f[key])})`);
  }
  if (f.skillEquipped !== undefined) {
    // The same predicate the read projections compute `state.equipped` from
    // (entity-read.ts), so the Equipped tab and the row's equipped badge
    // cannot disagree about which skills are equipped.
    where.push(`${f.skillEquipped ? '' : 'not '}exists (select 1 from public.edges eq where eq.dst_id = e.id and eq.type = 'equips')`);
  }
  if (f.unseen) {
    // The rows behind `space_kind_counts.unseen` (313), by the same rule, so a
    // list of them and the number in the rail cannot disagree. Row security
    // leaves each caller their own marks only.
    where.push(`exists (
      select 1 from public.members sm
       where sm.space_id = e.space_id and sm.identity_id = internal.identity_id() and sm.status = 'active'
         and e.created_at > sm.entities_seen_since
         and not exists (select 1 from public.entity_seen es where es.member_id = sm.entity_id and es.entity_id = e.id)
    )`);
  }
  if (f.readyToPull) {
    // Phase 5 (152): the category, not the two literals it used to enumerate.
    // `open` and `pulled` were exactly the `to_do` literals, so this is the same
    // set said once — and it now follows a space that renamed its states, which
    // the literal list could not. `t.entity_id is not null` keeps the preset
    // TASK-SHAPED: every kind carries a category from 152 onward, so dropping
    // the literal without saying "and it is a task" would have widened
    // "what can I pull" to every doc and channel in the space.
    where.push(`t.entity_id is not null`);
    where.push(`e.status_category = 'to_do'`);
    where.push(UNBLOCKED_PREDICATE);
  }

  if (f.workedByActorId) {
    // "Worked by {person}" with the SECOND HOP (doc 06 §3.2): a plain edge
    // filter on `working_on` matches only person-sourced edges (~15% of live
    // data) and silently misses the rest. The honest form matches an edge
    // whose source IS the actor, or is a work_session the actor
    // `participates_in` — the same hop `loadActors` resolves attribution by.
    const actor = p.add(assertUuid(f.workedByActorId, 'filters.workedByActorId'));
    where.push(`exists (
      select 1 from public.edges w
       where w.dst_id = e.id and w.type = 'working_on'
         and (w.src_id = ${actor}
           or exists (
                select 1 from public.edges pe
                 where pe.type = 'participates_in'
                   and pe.dst_id = w.src_id
                   and pe.src_id = ${actor}
              ))
    )`);
  }

  if (f.createdIn) {
    // 327: "made here" is the server-recorded `authored_from` (entity -> chat
    // or session); a session also counts by its launcher (`launched_by`, 330),
    // which pre-327 spawns carry without authored_from. Roots only: a child whose parent was
    // made here too belongs to that parent's subtree.
    //
    // ROLLUP (task 01a14a91): what a session spawned here made counts too, so
    // a doc a child worker wrote shows in the chat's strip. The origin set is
    // the origin plus every work session under it by spawn parent (bounded
    // depth); the array is uncorrelated, so it is computed once per query.
    const origin = p.add(assertUuid(f.createdIn, 'filters.createdIn'));
    const origins = sessionTreeIds(origin);
    const madeHere = (alias: string) => `(exists (
        select 1 from public.edges ca
         where ca.src_id = ${alias}.id and ca.type = 'authored_from' and ca.dst_id = any(${origins})
      ) or ${spawnedDirectlyBy(alias, origin)})`;
    where.push(`e.kind not in ('message', 'form')`);
    where.push(madeHere('e'));
    where.push(`not exists (
      select 1 from public.entities cp
       where cp.id = e.parent_id and cp.deleted_at is null and ${madeHere('cp')}
    )`);
    /* 330: a launched session's "parent" is its launcher (`launched_by`), not
       parent_id — so a session launched by a session made here is that
       session's child, not a root of its own. */
    where.push(`not exists (
      select 1 from public.edges lbp
        join public.entities cp on cp.id = lbp.dst_id
       where lbp.src_id = e.id and lbp.type = 'launched_by'
         and cp.deleted_at is null and ${madeHere('cp')}
    )`);
  }

  if (f.launchedBy) {
    // 331: the sessions these chats or sessions LAUNCHED (`launched_by`, 330)
    // — the chat list nests them under their launcher. Kind-narrowing: only a
    // work_session carries the edge.
    where.push(`exists (
      select 1 from public.edges lb
       where lb.src_id = e.id and lb.type = 'launched_by'
         and lb.dst_id = any(${p.add(assertUuids(f.launchedBy, 'filters.launchedBy'))}::uuid[])
    )`);
  }

  if (f.parentIn) {
    // Tile children (task 01a14b92): the direct children of the rows a list
    // has expanded, by `parent_id`, whatever their status.
    where.push(`e.parent_id = any(${p.add(assertUuids(f.parentIn, 'filters.parentIn'))}::uuid[])`);
  }

  if (f.idIn) {
    // The parents a status tab shows as context (task 01a14b92), by id.
    where.push(`e.id = any(${p.add(assertUuids(f.idIn, 'filters.idIn'))}::uuid[])`);
  }

  if (f.inFlightForActorId) {
    // "In flight for me" = pulled or being worked on by an actor in my scope,
    // and not finished. Actor scope is the member row plus the personas it
    // owns, so an agent's work shows up on its owner's home.
    const actor = p.add(assertUuid(f.inFlightForActorId, 'filters.inFlightForActorId'));
    where.push(`t.work_status not in ('done','cancelled')`);
    where.push(`exists (
      select 1 from public.edges w
       join public.entities we on we.id = w.src_id
       left join public.team_members wtm on wtm.entity_id = we.id
       where w.dst_id = e.id and w.type in ('working_on','pulled')
         -- 299: an ended claim is history, not flight.
         and (w.type <> 'working_on' or (w.props->>'endedAt') is null)
         and (w.src_id = ${actor} or wtm.owner_member_id = ${actor}
              -- 299: a claim made inside an agent session is the SESSION's;
              -- it is in flight for whoever its persona belongs to.
              -- 309: its teammate is participates_in (teammate -> session).
              or exists (
                select 1 from public.edges r
                  join public.team_members rtm on rtm.entity_id = r.src_id
                 where r.dst_id = w.src_id and r.type = 'participates_in'
                   and (r.src_id = ${actor} or rtm.owner_member_id = ${actor})))
    )`);
  }

  if (f.inReviewForActorId) {
    const actor = p.add(assertUuid(f.inReviewForActorId, 'filters.inReviewForActorId'));
    where.push(`t.work_status = 'in_review'`);
    where.push(`exists (
      select 1 from public.edges r
       where r.src_id = e.id and r.type in ('assigned_to','approval_requested_from')
         and r.dst_id = ${actor}
    )`);
  }

  if (f.mentionedActorId) {
    const actor = p.add(assertUuid(f.mentionedActorId, 'filters.mentionedActorId'));
    where.push(`exists (
      select 1 from public.messages mm
       where mm.anchor_id = e.id
         and mm.mentions @> jsonb_build_array(jsonb_build_object('entityId', ${actor}))
    )`);
  }

  if (f.needsActorId) {
    // Attention v2 (G1, Q17): "needs me" means ONE thing — an open request
    // ASSIGNED to me counts on its roll-up root (a session's or form's request
    // counts on its task, R3) and on the entity it is pinned to, the same set
    // the entity's badge and `attentionRequests.list?entityId=` show. Driven
    // from the small side (my assigned open requests), then matched by id.
    // Review and mentions are no longer part of it (inReviewForActorId /
    // mentionedActorId). Exact actor id: the assignee is always a member.
    const actor = p.add(assertUuid(f.needsActorId, 'filters.needsActorId'));
    where.push(`e.id in (
      select v.id from public.attention_requests nar
       cross join lateral (values (internal.attention_root_id(nar.entity_id)), (nar.entity_id)) v(id)
       where nar.assignee_id = ${actor} and nar.status in ('open', 'acknowledged'))`);
  }

  return where;
}

// ---------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------

const WORK_STATUS_LABELS: Record<string, string> = {
  open: 'Open',
  pulled: 'Pulled',
  working: 'Working',
  in_review: 'In review',
  done: 'Done',
  blocked: 'Blocked',
  cancelled: 'Cancelled',
};

const PRIORITY_LABELS: Record<string, string> = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

/**
 * Groups partition the PAGE that was fetched, not the whole result set.
 *
 * Stated plainly because it is a real limit: per-group keyset paging (each
 * `CollectionGroup` carrying its own `nextCursor`) is not built, so a board
 * whose column is longer than one page shows one page of that column. The
 * groups are otherwise real — computed server-side from the same rows the page
 * returned, so the client never groups anything itself (L3).
 */
function groupItems(items: EntitySummary[], groupBy: NonNullable<CollectionQuery['groupBy']>): CollectionGroup[] {
  const buckets = new Map<string, { label: string; items: EntitySummary[] }>();

  const put = (key: string, label: string, item: EntitySummary): void => {
    const bucket = buckets.get(key);
    if (bucket) bucket.items.push(item);
    else buckets.set(key, { label, items: [item] });
  };

  for (const item of items) {
    if (groupBy === 'status') {
      const status = item.state.kind === 'task' ? item.state.status : 'open';
      put(status, WORK_STATUS_LABELS[status] ?? status, item);
      continue;
    }
    if (groupBy === 'priority') {
      // Non-task rows have no priority; 'medium' mirrors the status arm's
      // 'open' default so the bucket and the SQL total cannot disagree.
      const priority = item.state.kind === 'task' ? item.state.priority : 'medium';
      put(priority, PRIORITY_LABELS[priority] ?? priority, item);
      continue;
    }
    if (groupBy === 'assignee') {
      const assignees = item.state.kind === 'task' ? item.state.assignees : [];
      if (assignees.length === 0) {
        put('', 'Unassigned', item);
        continue;
      }
      // A task with two assignees belongs in both columns. Duplicating it is
      // the honest rendering; picking one would hide the task from someone.
      for (const actor of assignees) put(actor.id, actor.displayName, item);
      continue;
    }
    // `axis:<name>`
    const axis = groupBy.slice('axis:'.length);
    const value = item.state.kind === 'task' ? (item.state.axes[axis] ?? '') : '';
    put(value, value === '' ? 'Unset' : value, item);
  }

  return [...buckets.entries()].map(([key, bucket]) => ({
    key,
    label: bucket.label,
    items: bucket.items,
  }));
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

/**
 * Execute a resolved collection query inside an existing transaction.
 *
 * Exported as a plain function so `spaces.home`'s presets run through the SAME
 * executor as a client-issued `collections.query`. A preset with its own query
 * path is a preset that drifts from the query it claims to be.
 */
export async function queryCollection(
  q: Querier,
  query: CollectionQuery,
  viewerIdentityId: string,
  cursorScope = 'collections.query',
): Promise<CollectionResult> {
  const sortName: SortName = query.sort ?? DEFAULT_SORT;
  const sort = SORTS[sortName];
  if (!sort) throw new CollabError('invalid_input', `unsupported sort: ${String(query.sort)}`);

  if (query.groupBy && !['status', 'assignee', 'priority'].includes(query.groupBy) && !query.groupBy.startsWith('axis:')) {
    throw new CollabError('invalid_input', `unsupported groupBy: ${query.groupBy}`);
  }
  const tree = resolveTree(query.tree);

  const limit = limitOf(query.limit);
  const fingerprint = cursorFingerprint(query, sortName, cursorScope);
  const p = new Params();
  const where = buildWhere(query, p);
  // The cursor clause below narrows to "after this row" — a PAGE fact. Group
  // totals are a QUERY fact, so they are computed against the where/params as
  // they stand here, before the cursor narrows them.
  const baseWhere = [...where];
  const baseParamCount = p.values.length;

  if (query.cursor) {
    const { k } = decodeCursor(query.cursor);
    if (k.length !== 3) {
      throw new CollabError('invalid_cursor', 'invalid cursor: expected [fingerprint, sortValue, id]');
    }
    if (k[0] !== fingerprint) {
      throw new CollabError('invalid_cursor', 'invalid cursor: query fingerprint does not match');
    }
    // Validated against THIS sort's type before binding — see assertCursorKey.
    const sortValue = assertCursorKey(k[1], sort.cast);
    const lastId = assertCursorId(k[2]);
    // A row comparison, not two ORed predicates: `(a, b) < (x, y)` is exactly
    // the "everything after this row in this ordering" the keyset needs, and
    // Postgres can use the composite index for it.
    const op = sort.dir === 'desc' ? '<' : '>';
    where.push(
      `(${sort.expr}, e.id) ${op} (${p.add(sortValue)}::${sort.cast}, ${p.add(lastId)}::uuid)`,
    );
  }

  // Fetch one extra row: its existence is what says "there is another page",
  // without a second COUNT query that could disagree with the page itself.
  const fetchLimit = Math.min(limit, MAX_LIMIT) + 1;
  // Which ones first, then their rows by id (`readEntityRows`, whose plan is kept). Every join that the filters and the
  // order do not name falls away from this statement, so it is planned and answered in a few milliseconds.
  const rows = await q.query<{ id: string; __sort: unknown; __sort_cursor: string | number }>(
    `/* collections.query:ids */
     select e.id, ${sort.expr} as __sort, ${sort.cursorExpr} as __sort_cursor
     ${ENTITY_FROM}
      where ${where.join('\n        and ')}
      order by ${sort.expr} ${sort.dir}, e.id ${sort.dir}
      limit ${fetchLimit}`,
    p.values,
  );

  const hasMore = rows.length > limit;
  const pageIds = hasMore ? rows.slice(0, limit) : rows;
  const pageRows = await readEntityRows(q, pageIds.map((row) => row.id));
  const items = await withCraftWork(q, await withChildCounts(q, await assembleSummaries(q, pageRows, viewerIdentityId)));

  const last = pageIds[pageIds.length - 1];
  const page: Page<EntitySummary> = {
    items,
    nextCursor: hasMore && last
      ? encodeCursor([fingerprint, sortKeyOf(last, sortName), last.id])
      : null,
    // THE TRUE SIZE OF THE MATCH — phase 7's counts ruling. See `queryTotal`.
    total: pageIsWholeMatch(query.cursor, rows.length, fetchLimit)
      ? pageRows.length
      : await queryTotal(q, baseWhere, p.values.slice(0, baseParamCount)),
  };

  // The query as resolved, so re-running it is reproducible.
  const resolved: CollectionQuery = { ...query, sort: sortName, limit, ...(tree ? { tree } : {}) };
  const levels = tree ? { tree: await readTree(q, query, tree, sortName, items, viewerIdentityId) } : {};
  if (!query.groupBy) return { query: resolved, page, ...levels };

  // The groups stay page-scoped (per-group paging is not built), but each
  // carries its TRUE size under the query's filters — the number that lets a
  // board header say "12" instead of hedging "{n} shown" (doc 06 §1.4).
  const groups = groupItems(items, query.groupBy);
  const totals = await groupTotals(q, query.groupBy, baseWhere, p.values.slice(0, baseParamCount));
  for (const group of groups) {
    const total = totals.get(group.key);
    if (total !== undefined) {
      group.total = total;
      totals.delete(group.key);
    }
  }
  // A group with rows but none ON THIS PAGE still exists — append it empty
  // with its count, so a column can honestly read "0 shown of 12". Assignee
  // keys are actor ids whose display names only page items carry, so those
  // stay attached-only rather than appended with an id for a label.
  if (query.groupBy !== 'assignee') {
    for (const [key, total] of totals) {
      if (total === 0) continue;
      groups.push({
        key,
        label:
          query.groupBy === 'status'
            ? (WORK_STATUS_LABELS[key] ?? key)
            : query.groupBy === 'priority'
              ? (PRIORITY_LABELS[key] ?? key)
              : key === ''
                ? 'Unset'
                : key,
        items: [],
        total,
      });
    }
  }
  return { query: resolved, page, groups, ...levels };
}

// ---------------------------------------------------------------------------
// Tree (S5): the page plus up to two levels under it, in one trip
// ---------------------------------------------------------------------------

type ResolvedTree = { depth: 1 | 2; perParent: number };

/**
 * `tree` with its default filled in, or null when the query has none.
 * `CollectionQuerySchema` already refuses anything out of bounds at the door;
 * this re-check is for in-process callers that build a query themselves, the
 * way `sort` and `groupBy` are re-checked above.
 */
function resolveTree(tree: CollectionQuery['tree']): ResolvedTree | null {
  if (tree === undefined) return null;
  if (typeof tree !== 'object' || tree === null) {
    throw new CollabError('invalid_input', 'tree must be {depth: 1|2, perParent?: 1..200}');
  }
  const { depth, perParent = COLLECTION_TREE_LEVEL_MAX } = tree;
  if (depth !== 1 && depth !== 2) {
    throw new CollabError('invalid_input', 'tree.depth must be 1 or 2: at most 2 levels are read under the page');
  }
  if (!Number.isInteger(perParent) || perParent < 1 || perParent > COLLECTION_TREE_LEVEL_MAX) {
    throw new CollabError('invalid_input', `tree.perParent must be an integer from 1 to ${COLLECTION_TREE_LEVEL_MAX}`);
  }
  return { depth, perParent };
}

/**
 * The levels under a page (`CollectionQuery.tree`, mobile LLD §5.1).
 *
 * EACH LEVEL IS THE STEP QUERY'S OWN ROWS. A list used to make three trips:
 * the page, then `{kinds, filters: {parentIn: <its rows with childCount > 0>},
 * sort, limit: 200}`, then the same for the rows that came back. A level here
 * builds that very query and runs its WHERE through the same `buildWhere`, so
 * it cannot drift from what those trips return. The only addition is the
 * per-parent cut: a rank inside each parent, in the same order. The level
 * bound is the step query's own `limit: 200`, probed with one extra row so
 * `capped` is a fact rather than a guess.
 *
 * Bounded at every step: a level holds at most 200 rows, so the next level's
 * parents are at most the 200 ids `filters.parentIn` allows. The rank reads
 * ids and sort keys only; the full rows, and their assembly, are read for the
 * kept ids alone. What the 200 does NOT bound is the rank itself: row_number()
 * sees every child of up to 200 parents before the cut, where the step query
 * could stop at its 201st row, so a level costs its parents' total child count.
 */
async function readTree(
  q: Querier,
  query: CollectionQuery,
  tree: ResolvedTree,
  sortName: SortName,
  page: readonly EntitySummary[],
  viewerIdentityId: string,
): Promise<CollectionTree> {
  const sort = SORTS[sortName];
  const levels: CollectionTreeLevel[] = [];
  let above = page;
  for (const depth of [1, 2] as const) {
    if (depth > tree.depth) break;
    const parentIds = above.filter((row) => (row.childCount ?? 0) > 0).map((row) => row.id);
    if (parentIds.length === 0) {
      levels.push({ depth, parentIds, items: [], capped: false });
      above = [];
      continue;
    }
    // The step query, as a list would send it: the page's kinds and sort, and
    // `filters` replaced by `parentIn` alone, so children ride along whatever
    // their status. No hierarchy clause, no cursor, no grouping.
    const step: CollectionQuery = {
      spaceId: query.spaceId,
      ...(query.kinds ? { kinds: query.kinds } : {}),
      filters: { parentIn: parentIds },
      sort: sortName,
      limit: COLLECTION_TREE_LEVEL_MAX,
    };
    const p = new Params();
    const where = buildWhere(step, p);
    const perParent = p.add(tree.perParent);
    const ids = await q.query<{ id: string }>(
      `with ranked as (
         select e.id, ${sort.expr} as __sort,
                row_number() over (
                  partition by e.parent_id order by ${sort.expr} ${sort.dir}, e.id ${sort.dir}
                ) as __rank
           ${ENTITY_FROM}
          where ${where.join('\n            and ')}
       ), kept as (
         select id, __sort from ranked
          where __rank <= ${perParent}::int
          order by __sort ${sort.dir}, id ${sort.dir}
          limit ${COLLECTION_TREE_LEVEL_MAX + 1}
       )
       select id from kept order by __sort ${sort.dir}, id ${sort.dir}`,
      p.values,
    );
    const capped = ids.length > COLLECTION_TREE_LEVEL_MAX;
    const kept = await readEntityRows(q, ids.slice(0, COLLECTION_TREE_LEVEL_MAX).map((row) => row.id));
    const items = await withChildCounts(q, await assembleSummaries(q, kept, viewerIdentityId));
    levels.push({ depth, parentIds, items, capped });
    above = items;
  }
  return { levels };
}

/**
 * True when the page just fetched IS the whole match, so its length is the
 * exact `Page.total` and the aggregate would only recount it.
 *
 * Both conditions are required. No cursor: the page's WHERE is then exactly
 * `baseWhere`, the WHERE the count runs. Fewer rows than were asked for: the
 * `limit n+1` probe came back short, so the result set was exhausted. Under
 * those two, `count(*)` over the same FROM and WHERE counts the same rows —
 * and it would pay the whole predicate a second time to do it.
 *
 * That second payment is not small. Under RLS a predicate that reaches
 * `public.messages` (`mentionedActorId`; `needsActorId` did before Attention v2) is a full scan with
 * two `entity_readable()` calls per row whichever statement runs it, so on
 * `spaces.home` the three preset counts were a third of the request's
 * Postgres time — measured on a prod copy 2026-09-24, as `tm8_app`: 1.83 s of
 * 5.57 s — for presets that are nearly always one short page.
 */
export function pageIsWholeMatch(
  cursor: string | undefined | null,
  fetchedRows: number,
  fetchLimit: number,
): boolean {
  return !cursor && fetchedRows < fetchLimit;
}

/**
 * THE TRUE SIZE OF THE MATCH, from a server aggregate — `Page.total`.
 *
 * ## What this fixes
 *
 * `Page.total` has been a contract member all along and the facade never
 * populated it, so every count in the product was `rows.length` over the rows
 * that happened to be LOADED. A 601-row Done tab read `50` because the first
 * page was full; the honest workaround (`countLabel`'s `50+`) is a hedge, not
 * a number. The four category tabs, the footer line and the kind-selector
 * total all read that one source, so they could never disagree with each
 * other — they under-counted TOGETHER, which is the failure mode that looks
 * like a working feature.
 *
 * ## Why it is affordable now
 *
 * `entities.status_category` is a real column with a partial index
 * (`(space_id, status_category) where deleted_at is null`, migration 147), so
 * the tab reads — the highest-frequency counted query in the product — are an
 * index-only aggregate. The joins in `ENTITY_FROM` are `entity_id`-unique
 * LEFT JOINs, which Postgres eliminates outright for a count that names none
 * of their columns, so the plan is usually just the entity index.
 *
 * ## Query-scoped, not page-scoped
 *
 * Computed against `baseWhere` — the WHERE with the CURSOR CLAUSE EXCLUDED,
 * the same base `groupTotals` uses. A total that shrank as you paged would be
 * describing the page, and the page already describes itself.
 *
 * `count(*)`, not `count(distinct e.id)`: every predicate `buildWhere`
 * produces is either a scalar comparison on `e`/`t`/`ws` or an `exists (…)`
 * subquery, and neither multiplies rows. `groupTotals` needs the `distinct`
 * because it adds a real `left join` on `public.edges` for the assignee key.
 */
async function queryTotal(
  q: Querier,
  where: readonly string[],
  params: readonly unknown[],
): Promise<number> {
  const rows = await q.query<{ total: number }>(
    `select count(*)::int as total
     ${ENTITY_FROM}
      where ${where.join('\n        and ')}`,
    [...params],
  );
  return Number(rows[0]?.total ?? 0);
}

/**
 * True group sizes for a grouped query, from ONE aggregate over the same
 * WHERE the page used (cursor clause excluded — totals are query-scoped).
 * Key expressions mirror `groupItems` exactly: a non-task row lands where the
 * in-page grouping would put it, so the count and the bucket cannot disagree.
 */
async function groupTotals(
  q: Querier,
  groupBy: NonNullable<CollectionQuery['groupBy']>,
  where: readonly string[],
  params: readonly unknown[],
): Promise<Map<string, number>> {
  const values = [...params];
  let keyExpr: string;
  let extraJoin = '';
  if (groupBy === 'status') {
    keyExpr = `coalesce(t.work_status, 'open')`;
  } else if (groupBy === 'priority') {
    keyExpr = `coalesce(t.priority, 'medium')`;
  } else if (groupBy === 'assignee') {
    keyExpr = `coalesce(ag.dst_id::text, '')`;
    extraJoin = `left join public.edges ag on ag.src_id = e.id and ag.type = 'assigned_to'`;
  } else {
    values.push(groupBy.slice('axis:'.length));
    keyExpr = `coalesce(t.axes ->> $${values.length}, '')`;
  }
  const rows = await q.query<{ key: string; total: number }>(
    `select ${keyExpr} as key, count(distinct e.id)::int as total
     ${ENTITY_FROM}
     ${extraJoin}
      where ${where.join('\n        and ')}
      group by 1`,
    values,
  );
  return new Map(rows.map((r) => [r.key, Number(r.total)]));
}

export function collectionsQuery(deps: FacadeDeps): OperationHandler {
  return async (ctx) => {
    const owner = await deps.owner();
    const query = ctx.body as CollectionQuery;
    return deps.db.tx(claimsFor(owner, ctx), (q) => queryCollection(q, query, owner.identityId));
  };
}

/**
 * Membership writes are sugar over the `contains` edge, not a parallel store:
 * both RPCs ledger under the `edges.*` family, and the 003 edge trigger emits
 * `edge.upsert`/`edge.deleted` so live collection views refresh with no new
 * event plumbing. Add without a `position` appends after the current maximum;
 * re-adding an existing member re-positions it instead of duplicating.
 *
 * With a `role` the container is a product craft and the door is 470's: the
 * role goes on the same edge, and a page already there keeps its place.
 */
export function collectionsAddItem(deps: FacadeDeps): OperationHandler {
  return async (ctx) => {
    const owner = await deps.owner();
    const collectionId = requireUuidParam(ctx, 'id');
    const input = ctx.body as CollectionAddItemInput;
    const envelope = commandEnvelope(ctx);
    const claims = claimsFor(owner, ctx, envelope);
    const result = await deps.db.tx(claims, async (q) => {
      const raw = input.role === undefined
        ? await q.rpc<RpcCommandResult>('set_collection_item', [
          collectionId,
          input.entityId,
          input.position ?? null,
          envelope.actorId ?? null,
          envelope.clientMutationId ?? null,
        ])
        : await q.rpc<RpcCommandResult>('set_craft_page', [
          collectionId,
          input.entityId,
          input.role,
          input.position ?? null,
          envelope.actorId ?? null,
          envelope.clientMutationId ?? null,
        ]);
      return toCommandResult(q, raw, owner.identityId);
    });
    // P0f: only roots belong in a story; say so after the add commits.
    return withHeaderWarnings(result, await storyRootWarnings(deps.db, claims, collectionId, input.entityId));
  };
}

export function collectionsRemoveItem(deps: FacadeDeps): OperationHandler {
  return async (ctx) => {
    const owner = await deps.owner();
    const collectionId = requireUuidParam(ctx, 'id');
    const entityId = requireUuidParam(ctx, 'entityId');
    const envelope = commandEnvelope(ctx);
    return deps.db.tx(claimsFor(owner, ctx, envelope), async (q) => {
      const raw = await q.rpc<RpcCommandResult>('remove_collection_item', [
        collectionId,
        entityId,
        envelope.actorId ?? null,
        envelope.clientMutationId ?? null,
      ]);
      return toCommandResult(q, raw, owner.identityId);
    });
  };
}

/*
 * SPAWN LINEAGE, said once (task 01a14a91). The created-here rollup reads "the
 * sessions spawned by X" through these two fragments only, so moving lineage
 * off `parent_id` (task 01a14a9e, a `spawned_by` edge) changes them and
 * nothing else. Both take a bound SQL parameter or column expression.
 */

/** `<alias>` is a work session spawned directly by `origin`. */
function spawnedDirectlyBy(alias: string, origin: string): string {
  /* 330: lineage is the `launched_by` edge (session -> launcher). parent_id is
     kept as a fallback for any row migrate_launched_by has not converted. */
  return `(${alias}.kind = 'work_session' and (exists (
        select 1 from public.edges lb
         where lb.src_id = ${alias}.id and lb.type = 'launched_by' and lb.dst_id = ${origin}
      ) or ${alias}.parent_id = ${origin}))`;
}

/** `origin` plus every work session launched under it, at any depth (bounded),
 *  through `launched_by` edges (330) or a legacy parent_id: an uncorrelated
 *  uuid[] the planner computes once per query. */
function sessionTreeIds(origin: string): string {
  return `array(
        with recursive tree(id, depth) as (
          select ${origin}::uuid, 0
          union all
          select c.id, tree.depth + 1
            from tree
            join lateral (
              select lb.src_id as id
                from public.edges lb
                join public.entities s on s.id = lb.src_id
               where lb.dst_id = tree.id and lb.type = 'launched_by'
                 and s.kind = 'work_session' and s.deleted_at is null
              union
              select s.id
                from public.entities s
               where s.parent_id = tree.id
                 and s.kind = 'work_session' and s.deleted_at is null
            ) c on true
           where tree.depth < 8
        ) select id from tree)`;
}
