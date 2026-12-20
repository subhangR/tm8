/**
 * `tm8 entity …` — the universal entity surface (§4.3, §4.4).
 *
 * SEVENTEEN commands over seventeen catalog rows: the twelve `entities.*` rows
 * plus `attentionRequests.create`,
 * the two W0 additive reads (`entities.feed`, `entities.context`),
 * `entities.commands.pull` — which is a kind-command wearing an `entity`
 * command path — and `collections.query`, which is a `collections` row whose
 * public invocation is `tm8 entity query`. The command path, not the operation
 * family, decides which module owns a row.
 *
 * WHAT THIS MODULE DELIBERATELY DOES NOT OWN. `entities.connections` answers
 * `Page<EdgeView>` and is edge-shaped, so it belongs to the edge module.
 * `commands/registry.ts` throws at IMPORT on a duplicate path, so registering
 * it in two places would not fail one test — it would take down every suite in
 * this package at once. The absence is asserted in `test/entity.test.ts`.
 *
 * ── THE OPTION ALLOWLIST, AND WHY IT IS NOT FUSSINESS ──────────────────────
 *
 * Every command here declares the exact set of options its frozen syntax
 * names, and an option outside that set is a usage error (exit 2) rather than
 * a value read by nobody. The kernel's parser is generic: it collects
 * `--anything value` into the bag and hands it over, so a command that simply
 * ignores what it does not recognize turns `--assigne <id>` into an unfiltered
 * query and `--sort position` into a silently unsorted page. Both LOOK like
 * success. Refusing is the only outcome an agent can act on.
 *
 * The refusal quotes `commandDiscovery(path).syntax` — the frozen projection's
 * OWN string — so the message can never drift from the help surface that
 * renders the same field.
 *
 * ── A DISCLOSED AUTHORITY CONFLICT: FLAGS WITH NO WIRE DESTINATION ─────────
 *
 * One flag in this slot's frozen CLI syntax has NO field in the frozen
 * contract to carry it. Verified against `packages/contract/src/`, not
 * against a design doc:
 *
 *   `entity hierarchy --depth`
 *       there is no hierarchy query type in the contract AT ALL — zero
 *       occurrences of any `HierarchyQuery` — so the flag has nowhere to land
 *       and is silently ignored end to end.
 *
 * A FLAG WITH NO WIRE DESTINATION IS A PROMISE THE CLI CANNOT KEEP. An agent
 * that sees `--depth` reasonably concludes the read is depth-bounded, plans a
 * context budget around it, and is wrong — and nothing anywhere goes red. So
 * the command ships its CONTRACT-LEGAL surface and refuses the unbacked flag
 * locally, NAMING the conflict rather than calling it unknown — the frozen
 * syntax does name it, so "unknown option" would itself be misleading.
 *
 * `entity context` carried the same disclosure for `--depth --messages
 * --children --edge-type` until the J2 amendment landed: its syntax now names
 * exactly the fields `EntityContextQuery` accepts ({sections, totalBytes,
 * sectionBytes}), the four phantom flags are gone from the projection, and a
 * caller who still passes one gets the ordinary unknown-option refusal quoting
 * the real syntax — which is now the honest answer.
 */
import { resolveLabelIds } from './label.js';
import { CoreEntityKindSchema, normalizeKindAlias, WorkStatusSchema } from '@tm8/contract';

import { readJsonSource } from '../args.js';
import { requireSpace } from '../context.js';
import { ApiError } from '../errors.js';
import { journal } from '../journal.js';
import { CliError, EXIT_OK, EXIT_USAGE, type ExitCode } from '../exit.js';
import { refuseMutationId, resolveMutationId } from '../mutation.js';
import { clientFor, observedInvoke } from '../discovery/observe.js';
import { commandDiscovery } from '../discovery/operations.js';
import type { CommandContext, CommandModule } from '../run.js';
import {
  callerMutationId,
  isServerReceipt,
  receiptQuery,
  successReceipt,
  type ReceiptRef,
  type ReceiptWarning,
} from '../receipt.js';
import { errorInput, withErrorReceipt } from '../receipt-error.js';
import { renderContextBrief, renderHeaderLines } from '../context-brief.js';
import { isAgentCaller, resolveWireSchema, schemaOption, type WireSchema } from '../wire-schema.js';
import { boundEntityDetail, isEntityDetail } from '../entity-bounded.js';
import { renderStoryDetail } from '../story-render.js';
import { renderCraftDetail } from '../craft-render.js';

// ── shared local validation, used by every module in this slot ─────────────

/**
 * Reject an option this command's frozen syntax does not name.
 *
 * The six global options never reach here: `parseInvocation` takes them out of
 * the bag before a command sees it, so what is left is command grammar only.
 */
export function assertKnownOptions(cmd: CommandContext, allowed: readonly string[]): void {
  const known = new Set(allowed);
  for (const name of cmd.options.names()) {
    if (known.has(name)) continue;
    const syntax = commandDiscovery(cmd.path)?.syntax;
    throw new CliError(`\`tm8 ${cmd.path.join(' ')}\` has no --${name}`, EXIT_USAGE, {
      hint: syntax
        ? `syntax: ${syntax}`
        : `run \`tm8 help ${cmd.path.join(' ')}\` for this command's contract`,
    });
  }
}

/**
 * Refuse a flag the frozen CLI syntax ADVERTISES but the frozen CONTRACT does
 * not define — see the module header for the five in this slot.
 *
 * Deliberately NOT the generic unknown-option message: the projected syntax
 * really does name these, so telling a caller the flag is unknown would be a
 * second wrong answer on top of the first. The refusal names the contract
 * shape that has no room for it, and says the gap is held for amendment, so
 * the caller can tell "you typoed" from "this grammar is ahead of its wire".
 */
export function refuseUnbackedOptions(
  cmd: CommandContext,
  names: readonly string[],
  contractNote: string,
): void {
  for (const name of names) {
    if (!cmd.options.has(name)) continue;
    throw new CliError(
      `\`tm8 ${cmd.path.join(' ')}\` cannot bind --${name}: ${contractNote}`,
      EXIT_USAGE,
      {
        hint:
          'the frozen CLI syntax names this flag but the frozen contract defines no field to carry it; ' +
          'the conflict is reported and held for amendment rather than sent as a request the wire cannot answer',
      },
    );
  }
}

/** A required positional, named the way the frozen syntax names it. */
export function requireArg(cmd: CommandContext, index: number, name: string): string {
  const value = cmd.args[index];
  if (value === undefined || value === '') {
    const syntax = commandDiscovery(cmd.path)?.syntax;
    throw new CliError(`\`tm8 ${cmd.path.join(' ')}\` requires ${name}`, EXIT_USAGE, {
      hint: syntax
        ? `syntax: ${syntax}`
        : `run \`tm8 help ${cmd.path.join(' ')}\` for this command's contract`,
    });
  }
  return value;
}

/** A positional constrained to a closed set — a typo must not reach the wire. */
export function requireEnumArg(
  cmd: CommandContext,
  index: number,
  name: string,
  allowed: readonly string[],
): string {
  const raw = requireArg(cmd, index, name);
  if (!allowed.includes(raw)) {
    throw new CliError(
      `${JSON.stringify(raw)} is not a valid ${name.replace(/[<>]/g, '')}`,
      EXIT_USAGE,
      { hint: `one of: ${allowed.join('|')}` },
    );
  }
  return raw;
}

/** An option constrained to a closed set. */
export function enumOption(
  cmd: CommandContext,
  name: string,
  allowed: readonly string[],
): string | undefined {
  const raw = cmd.options.value(name);
  if (raw === undefined) return undefined;
  if (!allowed.includes(raw)) {
    throw new CliError(`--${name} expects ${allowed.join('|')}, got ${JSON.stringify(raw)}`, EXIT_USAGE);
  }
  return raw;
}

/**
 * The `<value|none>` idiom (§4): the literal `none` is an explicit NULL, and
 * `undefined` is "do not send this field at all". Collapsing the two would
 * make "clear the parent" indistinguishable from "leave the parent alone".
 */
export function nullableOption(cmd: CommandContext, name: string): string | null | undefined {
  const raw = cmd.options.value(name);
  if (raw === undefined) return undefined;
  return raw === 'none' ? null : raw;
}

/** A finite number option — positions are not necessarily integers. */
export function numberOption(cmd: CommandContext, name: string): number | undefined {
  const raw = cmd.options.value(name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new CliError(`--${name} expects a number, got ${JSON.stringify(raw)}`, EXIT_USAGE);
  }
  return value;
}

/** A finite-number positional (`<amount>`). */
export function numberArg(cmd: CommandContext, index: number, name: string): number {
  const raw = requireArg(cmd, index, name);
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new CliError(`${name} expects a number, got ${JSON.stringify(raw)}`, EXIT_USAGE);
  }
  return value;
}

/** `--limit <count>` / `--cursor <cursor>`, as QUERY parameters. A read has no body. */
export function pageQuery(cmd: CommandContext): Record<string, string | undefined> {
  const limit = cmd.options.integer('limit');
  const cursor = cmd.options.value('cursor');
  return {
    ...(limit === undefined ? {} : { limit: String(limit) }),
    ...(cursor === undefined ? {} : { cursor }),
  };
}

/** The acting actor, when one is in context. Reads have no actor channel. */
export function withActor(cmd: CommandContext, body: Record<string, unknown>): Record<string, unknown> {
  if (cmd.ctx.actor) body.actorId = cmd.ctx.actor.value;
  return body;
}

// ── human rendering ────────────────────────────────────────────────────────

interface SummaryLike {
  id?: unknown;
  kind?: unknown;
  title?: unknown;
  version?: unknown;
}

/**
 * One entity as a line. The ID is ALWAYS first and never omitted: it is the
 * argument every follow-up command in this grammar takes, and a human view
 * that drops it forces a second call in `--format json` to recover it.
 */
export function summaryLine(row: SummaryLike | undefined): string {
  if (row === undefined || row === null) return '';
  const parts: string[] = [String(row.id ?? '')];
  if (row.kind !== undefined) parts.push(String(row.kind));
  if (row.title !== undefined) parts.push(String(row.title));
  if (row.version !== undefined) parts.push(`v${String(row.version)}`);
  return parts.filter((p) => p !== '').join('  ');
}

/** `Page<T>` — items plus the cursor a follow-up `--cursor` needs. */
export function renderPage(dto: unknown): string {
  const page = dto as { items?: unknown; nextCursor?: unknown } | undefined;
  const items = Array.isArray(page?.items) ? (page.items as SummaryLike[]) : [];
  const lines = items.map((i) => summaryLine(i));
  if (typeof page?.nextCursor === 'string' && page.nextCursor.length > 0) {
    lines.push(`next-cursor: ${page.nextCursor}`);
  }
  return lines.length > 0 ? lines.join('\n') : 'no results';
}

/**
 * `CommandResult`. The undo TOKEN is rendered; the server's `label` is not.
 * The token is the id `tm8 undo apply` takes, and the label is server prose
 * whose vocabulary this CLI does not control — `--format json` carries the
 * whole DTO for anything that wants it.
 */
export function renderCommandResult(dto: unknown): string {
  const r = dto as
    | { entity?: SummaryLike; edge?: { id?: unknown }; patches?: unknown; undo?: { token?: unknown } }
    | undefined;
  const lines: string[] = [];
  if (r?.entity) lines.push(summaryLine(r.entity));
  else if (Array.isArray(r?.patches)) {
    for (const p of r.patches as SummaryLike[]) lines.push(summaryLine(p));
  }
  if (r?.edge && r.edge.id !== undefined) lines.push(`edge  ${String(r.edge.id)}`);
  if (r?.undo && typeof r.undo.token === 'string') lines.push(`undo-token: ${r.undo.token}`);
  lines.push(...warningLines(dto));
  const rendered = lines.filter((l) => l !== '');
  return rendered.length > 0 ? rendered.join('\n') : 'ok';
}

/**
 * A result's server `warnings` (`[{code, message}]`), one `WARNING` line each,
 * as the receipt renders them. A warning is how a lenient write says what it
 * normalised or did not store, so text output never drops one.
 */
export function warningLines(dto: unknown): string[] {
  const warnings = (dto as { warnings?: unknown } | undefined)?.warnings;
  if (!Array.isArray(warnings)) return [];
  return warnings.map((w) => {
    const { code, message } = (w ?? {}) as { code?: unknown; message?: unknown };
    return `WARNING ${String(code ?? 'warning')}: ${String(message ?? '')}`;
  });
}

function renderAttentionMutation(dto: unknown): string {
  const result = dto as {
    request?: { id?: unknown; status?: unknown; points?: unknown; reason?: unknown } | null;
    entity?: SummaryLike;
    affectedCount?: unknown;
  };
  const lines: string[] = [];
  if (result.request?.id) {
    lines.push(
      `attention  ${String(result.request.id)}  ${String(result.request.status ?? '')}  `
      + `${String(result.request.points ?? '')}pt  ${String(result.request.reason ?? '')}`,
    );
  }
  if (result.entity) lines.push(summaryLine(result.entity));
  lines.push(`affected: ${String(result.affectedCount ?? 0)}`);
  return lines.join('\n');
}

function renderEntity(dto: unknown): string {
  const line = summaryLine(dto as SummaryLike);
  // A story's detail carries its whole computed page: text shows the summary
  // and the page's counts instead of one bare line (json still has it all).
  if (line !== '' && (dto as { kind?: unknown }).kind === 'story') {
    return renderStoryDetail(dto as Record<string, unknown>, line);
  }
  // A craft's detail carries its ordered pages: text lists them after the
  // summary (position, kind, title, id).
  if (line !== '' && (dto as { kind?: unknown }).kind === 'craft') {
    return renderCraftDetail(dto as Record<string, unknown>, line);
  }
  return line === '' ? JSON.stringify(dto) : line;
}

function renderHierarchy(dto: unknown): string {
  const h = dto as { parent?: SummaryLike | null; children?: unknown; path?: unknown } | undefined;
  const lines: string[] = [];
  for (const step of Array.isArray(h?.path) ? (h.path as SummaryLike[]) : []) {
    lines.push(`path      ${summaryLine(step)}`);
  }
  if (h?.parent) lines.push(`parent    ${summaryLine(h.parent)}`);
  const children = h?.children as { items?: unknown; nextCursor?: unknown } | undefined;
  for (const child of Array.isArray(children?.items) ? (children.items as SummaryLike[]) : []) {
    lines.push(`child     ${summaryLine(child)}`);
  }
  if (typeof children?.nextCursor === 'string' && children.nextCursor.length > 0) {
    lines.push(`next-cursor: ${children.nextCursor}`);
  }
  return lines.length > 0 ? lines.join('\n') : 'no hierarchy';
}

interface TreeRowLike extends SummaryLike {
  parentId?: unknown;
  childCount?: unknown;
}

/**
 * A collection page. With `tree` (S5) each row's children are indented under
 * it, two spaces a level, and a row with children that are not drawn says
 * `▸ N more`: its `childCount` minus the rows under it, the node's number.
 */
function renderCollection(dto: unknown): string {
  const result = dto as { page?: { items?: unknown; nextCursor?: unknown }; tree?: { levels?: unknown } } | undefined;
  const levels = result?.tree?.levels;
  if (!Array.isArray(levels)) return renderPage(result?.page ?? dto);

  const kidsOf = new Map<string, TreeRowLike[]>();
  for (const level of levels as Array<{ items?: unknown }>) {
    for (const row of (Array.isArray(level.items) ? level.items : []) as TreeRowLike[]) {
      const parentId = String(row.parentId ?? '');
      kidsOf.set(parentId, [...(kidsOf.get(parentId) ?? []), row]);
    }
  }
  const lines: string[] = [];
  const draw = (row: TreeRowLike, depth: number): void => {
    lines.push(`${'  '.repeat(depth)}${summaryLine(row)}`);
    const kids = depth < levels.length ? (kidsOf.get(String(row.id ?? '')) ?? []) : [];
    for (const kid of kids) draw(kid, depth + 1);
    const notShown = (typeof row.childCount === 'number' ? row.childCount : 0) - kids.length;
    if (notShown > 0) lines.push(`${'  '.repeat(depth + 1)}▸ ${notShown} more`);
  };
  const roots = Array.isArray(result?.page?.items) ? (result.page.items as TreeRowLike[]) : [];
  for (const row of roots) draw(row, 0);
  const nextCursor = result?.page?.nextCursor;
  if (typeof nextCursor === 'string' && nextCursor.length > 0) lines.push(`next-cursor: ${nextCursor}`);
  return lines.length > 0 ? lines.join('\n') : 'no results';
}

function renderFeed(dto: unknown): string {
  const page = dto as { items?: unknown; nextCursor?: unknown; resolvedScope?: unknown } | undefined;
  const items = Array.isArray(page?.items) ? (page.items as Array<Record<string, unknown>>) : [];
  const lines = items.map((item) => {
    const id = String(item.itemId ?? '');
    const at = String(item.createdAt ?? '');
    return `${id}  ${String(item.itemKind ?? '')}  ${at}`.trim();
  });
  if (typeof page?.nextCursor === 'string' && page.nextCursor.length > 0) {
    lines.push(`next-cursor: ${page.nextCursor}`);
  }
  if (typeof page?.resolvedScope === 'string') lines.unshift(`scope: ${page.resolvedScope}`);
  return lines.length > 0 ? lines.join('\n') : 'no feed items';
}

function renderContext(dto: unknown): string {
  if ((dto as { schemaVersion?: unknown } | undefined)?.schemaVersion === 'tm8.entity-context.v2') {
    return renderContextBrief(dto as Record<string, unknown>);
  }
  const view = dto as
    | { root?: SummaryLike; parents?: unknown; children?: unknown; edges?: unknown; messages?: unknown; truncated?: unknown }
    | undefined;
  const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0);
  const lines = [summaryLine(view?.root)];
  lines.push(
    `parents ${count(view?.parents)}  children ${count(view?.children)}  ` +
      `edges ${count(view?.edges)}  messages ${count(view?.messages)}` +
      (view?.truncated === true ? '  (truncated)' : ''),
  );
  return lines.filter((l) => l !== '').join('\n');
}

// ── reads ──────────────────────────────────────────────────────────────────

async function entityGet(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('entity get', cmd.options.value('mutation-id'));
  assertKnownOptions(cmd, ['story-page']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.get', {
    params: { id }, query: cmd.options.bool('story-page') ? {} : { story: 'context' },
  });
  // Bounded by default (see ../entity-bounded.ts): `--full` is the only thing
  // that sets receipts to 'full', so it doubles as the explicit escape hatch.
  // The human render reads one summary line either way.
  if (cmd.out.format !== 'human' && cmd.out.receipts !== 'full' && isEntityDetail(data)) {
    cmd.out.data(boundEntityDetail(data), renderEntity, { minify: isAgentCaller(), raw: true });
    return EXIT_OK;
  }
  cmd.out.data(data, renderEntity);
  return EXIT_OK;
}

async function entityChildren(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('entity children', cmd.options.value('mutation-id'));
  assertKnownOptions(cmd, ['limit', 'cursor']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.children', {
    params: { id },
    query: pageQuery(cmd),
  });
  cmd.out.data(data, renderPage);
  return EXIT_OK;
}

/**
 * `--depth <n>` is advertised by the frozen syntax and backed by NOTHING in
 * the contract — see the module header. Sending it would be a query parameter
 * with no schema to receive it, silently ignored, which is the worst of the
 * three options: the caller believes the read is bounded and it is not.
 */
async function entityHierarchy(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('entity hierarchy', cmd.options.value('mutation-id'));
  refuseUnbackedOptions(cmd, ['depth'], 'the contract defines no hierarchy query type at all');
  assertKnownOptions(cmd, []);
  const id = requireArg(cmd, 0, '<entity-id>');
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.hierarchy', {
    params: { id },
  });
  cmd.out.data(data, renderHierarchy);
  return EXIT_OK;
}

async function entityVersions(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('entity versions', cmd.options.value('mutation-id'));
  assertKnownOptions(cmd, ['limit', 'cursor']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.versions', {
    params: { id },
    query: pageQuery(cmd),
  });
  cmd.out.data(data, renderPage);
  return EXIT_OK;
}

async function entityActivity(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('entity activity', cmd.options.value('mutation-id'));
  assertKnownOptions(cmd, ['limit', 'cursor']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.activity', {
    params: { id },
    query: pageQuery(cmd),
  });
  cmd.out.data(data, renderPage);
  return EXIT_OK;
}

async function entityFeed(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('entity feed', cmd.options.value('mutation-id'));
  assertKnownOptions(cmd, ['scope', 'order', 'around', 'limit', 'cursor']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const scope = enumOption(cmd, 'scope', ['direct_v1', 'session_chat_v1']);
  const order = enumOption(cmd, 'order', ['newest', 'oldest']);
  const around = cmd.options.value('around');
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.feed', {
    params: { id },
    query: {
      ...(scope === undefined ? {} : { scope }),
      ...(order === undefined ? {} : { order }),
      ...(around === undefined ? {} : { around }),
      ...pageQuery(cmd),
    },
  });
  cmd.out.data(data, renderFeed);
  return EXIT_OK;
}

/** The closed section set — `EntityContextQuery.sections`, spelled once. */
const CONTEXT_SECTIONS = ['summary', 'hierarchy', 'connections', 'messages', 'activity', 'actions'] as const;
/**
 * The v2 section set (c904 §2.10): the lists, then every core field a default
 * v2 read returns (#12, #33). `summary` aliases `assignment`, `children` and
 * `parent` alias `hierarchy`; `activity` is gone.
 */
const CONTEXT_V2_SECTIONS = [
  'assignment', 'summary', 'hierarchy', 'blockers', 'connections', 'messages', 'actions',
  'acceptance', 'acceptanceWrite', 'header', 'assignees', 'gate', 'children', 'parent', 'story', 'tasks', 'anchor', 'parentMessage', 'attachments', 'pages',
] as const;

/**
 * A byte-budget option, range-checked locally: the schema bounds are frozen
 * (`EntityContextQuerySchema`), so an out-of-range value is a typo that must
 * not reach the wire just to be told the same numbers by a 400.
 */
function byteBudgetOption(cmd: CommandContext, name: string, min: number, max: number): number | undefined {
  const value = cmd.options.integer(name);
  if (value === undefined) return undefined;
  if (value < min || value > max) {
    throw new CliError(`--${name} expects ${min}..${max}, got ${value}`, EXIT_USAGE);
  }
  return value;
}

/**
 * Which shape `entity context` asks for (c761 §9, the rollout matrix):
 *   - `--schema v1|v2` wins, always — `--schema v1` is the escape;
 *   - a flag only one shape has picks that shape: `--section-bytes` and the
 *     `activity` section are v1's, `--offset`/`--cursor`/`--edge-type` and the
 *     `assignment`/`blockers` sections are v2's (the server's expands carry no
 *     `--schema`, and must run verbatim for every caller);
 *   - otherwise text output and agent-class `--format json` get v2 now, and a
 *     non-agent `--format json|jsonl` keeps v1 for one release with a stderr
 *     notice (`resolveWireSchema`, the rule `action list` rolled out under).
 * `defaultV2` is false for `chat show`, whose render reads v1's `root`.
 */
function contextSchema(cmd: CommandContext, defaultV2: boolean): WireSchema {
  const explicit = schemaOption(cmd, 'schema');
  if (explicit) return explicit;
  const sections = (cmd.options.value('sections') ?? '').split(',').map((s) => s.trim());
  if (cmd.options.value('section-bytes') !== undefined || sections.includes('activity')) {
    // The switch is silent otherwise, and the v1 brief carries no body: an
    // agent trimming output with --section-bytes would lose its assignment.
    if (defaultV2) {
      const flag = cmd.options.value('section-bytes') !== undefined ? '--section-bytes' : '--sections activity';
      cmd.out.note(
        `note: ${flag} is v1-only, so this read is tm8.entity-context.v1 (no body text). ` +
          'v2 budgets are total-only: use --total-bytes <1024..32768>, or pass --schema v1 to keep v1 explicitly.',
      );
    }
    return 'v1';
  }
  const v2Only = ['offset', 'cursor', 'edge-type'].some((flag) => cmd.options.value(flag) !== undefined)
    || sections.some((s) => (CONTEXT_V2_SECTIONS as readonly string[]).includes(s)
      && !(CONTEXT_SECTIONS as readonly string[]).includes(s));
  if (v2Only) return 'v2';
  if (!defaultV2) return 'v1';
  return resolveWireSchema(cmd, {
    flag: 'schema',
    subject: '`tm8 entity context`',
    v2Name: 'tm8.entity-context.v2 (the narrow per-kind read with omitted/notLoaded expands)',
  });
}

/**
 * The `entities.context` query, validated once.
 *
 * EXPORTED because `tm8 chat show` is a second spelling of this read, and two
 * spellings of one operation must not have two validations: a `--sections`
 * that was checked here and unchecked there would fail as a usage error on one
 * command and as a wire 400 quoting zod internals on the other, for the same
 * typo. The three flags are ALL that bind (`EntityContextQuery`).
 */
export function contextQuery(cmd: CommandContext, rollout: { defaultV2?: boolean } = {}): Record<string, string> {
  const schema = contextSchema(cmd, rollout.defaultV2 === true);
  const sectionSet: readonly string[] = schema === 'v2' ? CONTEXT_V2_SECTIONS : CONTEXT_SECTIONS;
  // One comma-separated value, exactly as the Server splits it. Each part is
  // validated HERE against the closed enum — a typoed section name must fail
  // as a usage error, not as a wire 400 quoting zod internals.
  const rawSections = cmd.options.value('sections');
  let sections: string | undefined;
  if (rawSections !== undefined) {
    const parts = rawSections.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
    if (parts.length === 0) {
      throw new CliError('--sections expects a comma-separated list of sections', EXIT_USAGE, {
        hint: `sections: ${sectionSet.join('|')}`,
      });
    }
    for (const part of parts) {
      if (!sectionSet.includes(part)) {
        throw new CliError(`--sections has no section ${JSON.stringify(part)}`, EXIT_USAGE, {
          hint: `sections: ${sectionSet.join('|')}`,
        });
      }
    }
    sections = parts.join(',');
  }
  const totalBytes = byteBudgetOption(cmd, 'total-bytes', 1024, 32_768);
  // c904 Q17: v2 has no per-section budget; refused before any request.
  if (schema === 'v2' && cmd.options.value('section-bytes') !== undefined) {
    throw new CliError('v2 budgets are total-only; see --total-bytes', EXIT_USAGE);
  }
  const sectionBytes = byteBudgetOption(cmd, 'section-bytes', 512, 8192);
  // c904 §2.4: `--offset` pages the v2 body. It is copied from the server's
  // `assignment.expand`, never computed, and means nothing without that section.
  const offset = cmd.options.integer('offset');
  if (offset !== undefined) {
    if (offset < 0) throw new CliError(`--offset expects a byte offset >= 0, got ${offset}`, EXIT_USAGE);
    if (schema !== 'v2' || (sections !== 'assignment' && sections !== 'summary')) {
      throw new CliError('--offset pages the v2 body: use it with --schema v2 --sections assignment', EXIT_USAGE, {
        hint: 'copy the command from the body\'s `expand`; the server fills in the offset',
      });
    }
  }
  // c761 §5: a context cursor continues exactly ONE paged v2 section, and
  // --edge-type filters the v2 connections section. Both are the server's
  // own expands, so a misuse is a usage error here, before any request.
  const cursor = cmd.options.value('cursor');
  const edgeType = cmd.options.value('edge-type');
  const only = sections !== undefined && !sections.includes(',') ? sections : undefined;
  if (cursor !== undefined
    && !(schema === 'v2' && only !== undefined && ['hierarchy', 'children', 'blockers', 'connections', 'messages', 'story'].includes(only))) {
    throw new CliError('--cursor continues exactly one v2 section: --schema v2 --sections hierarchy|blockers|connections|messages|story', EXIT_USAGE);
  }
  if (edgeType !== undefined && !(schema === 'v2' && only === 'connections')) {
    throw new CliError('--edge-type filters the v2 connections section: --schema v2 --sections connections', EXIT_USAGE);
  }
  // The actions section rolls out to `tm8.actions.v2` rows like `action list`
  // does. Only asked about when the section is in a view that prints it: the
  // human render shows no actions, so it keeps sending no query at all.
  const wantsActions = schema === 'v1' && cmd.out.format !== 'human'
    && (sections === undefined || sections.split(',').includes('actions'));
  const actionsSchema = wantsActions
    ? resolveWireSchema(cmd, {
      flag: 'actions-schema',
      subject: `\`tm8 ${cmd.path.join(' ')}\` actions section under`,
      v2Name: 'tm8.actions.v2 rows (target and epoch once, cursors.actions continues in `tm8 action list --cursor`)',
    })
    : schemaOption(cmd, 'actions-schema');

  return {
    ...(schema === 'v2' || cmd.options.value('schema') !== undefined ? { schema } : {}),
    ...(sections === undefined ? {} : { sections }),
    ...(totalBytes === undefined ? {} : { totalBytes: String(totalBytes) }),
    ...(sectionBytes === undefined ? {} : { sectionBytes: String(sectionBytes) }),
    ...(offset === undefined ? {} : { offset: String(offset) }),
    ...(actionsSchema === 'v2' ? { actionsSchema } : {}),
    ...(cursor === undefined ? {} : { cursor }),
    ...(edgeType === undefined ? {} : { edgeType }),
  };
}

async function entityContext(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('entity context', cmd.options.value('mutation-id'));
  assertKnownOptions(cmd, ['schema', 'sections', 'total-bytes', 'section-bytes', 'offset', 'actions-schema', 'cursor', 'edge-type']);
  const id = requireArg(cmd, 0, '<entity-id>');

  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.context', {
    params: { id },
    query: contextQuery(cmd, { defaultV2: true }),
  });
  const version = contextSchemaVersion(data);
  journal.noteContextRead(version);
  // c761 §8 / c904 Q6: v2 json is the minified DTO — byte for byte what the
  // server sent, which is also the budget and hash unit. So no projection:
  // `--terse`/`--full`/TM8_NO_TERSE_DEFAULT are no-ops here. v1 is unchanged.
  if (version === 'tm8.entity-context.v2') cmd.out.data(data, renderContext, { minify: true, raw: true });
  else cmd.out.data(data, renderContext);
  return EXIT_OK;
}

/** The response's `schemaVersion`, or `null` — a journal field, never a gate. */
function contextSchemaVersion(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const version = (data as { schemaVersion?: unknown }).schemaVersion;
  return typeof version === 'string' ? version : null;
}

// ── entity query (collections.query) ───────────────────────────────────────

/** Kind spellings agents reach for that are not kinds, and the kind they mean. */
const KIND_GUESSES: Readonly<Record<string, string>> = Object.freeze({
  session: 'work_session', sessions: 'work_session', pr: 'pull_request', prs: 'pull_request',
  tasks: 'task', docs: 'doc', messages: 'message', stories: 'story',
});

/**
 * The Server's answer to a bad `--kind` is a bare `invalid_union`, and to a
 * bad `--status` an enum list that does not say the filter is the WORK status.
 * Agents reading a linked space asked for `--kind session`, `--status merged`
 * on pull requests and `--status running` on sessions, and got nothing they
 * could act on. Refuse here, naming what each flag accepts.
 */
function refuseUnknownQueryValues(kinds: readonly string[], status: readonly string[]): void {
  for (const kind of kinds) {
    if (CoreEntityKindSchema.safeParse(kind).success || (kind.startsWith('c:') && kind.length > 2)) continue;
    const guess = KIND_GUESSES[kind.toLowerCase()];
    throw new CliError(`--kind ${kind} is not a kind`, EXIT_USAGE, {
      hint: guess ? `did you mean --kind ${guess}? \`tm8 kind list\` shows every kind` : '`tm8 kind list` shows every kind',
    });
  }
  const allowed = WorkStatusSchema.options as readonly string[];
  for (const value of status) {
    if (allowed.includes(value)) continue;
    throw new CliError(`--status ${value} is not a work status`, EXIT_USAGE, {
      hint: `--status filters the work status (${allowed.join('|')}), which only tasks carry; `
        + 'a work session\'s process state and outcome are filtered by `tm8 session list --status <spawning|running|idle|exited|failed> --outcome <open|completed|stopped>`; '
        + 'a pull request\'s own state is not a query filter: query the kind and read each row\'s state',
    });
  }
}

/**
 * `CollectionQuery` is `.strict()`, so an empty `filters` object is a key the
 * caller never asked for and a shape the Server must then decide about. The
 * body carries exactly the fields the caller named, and nothing else.
 */
async function entityQuery(cmd: CommandContext): Promise<ExitCode> {
  refuseMutationId('entity query', cmd.options.value('mutation-id'));
  assertKnownOptions(cmd, ['kind', 'subtree', 'parent', 'roots', 'status', 'assignee', 'ready', 'title-contains', 'words', 'label', 'label-any', 'limit', 'cursor', 'tree-depth', 'per-parent']);
  const kinds = cmd.options.values('kind').map(normalizeKindAlias);
  const subtreeOf = cmd.options.value('subtree');
  /* `--parent <id|none>` names the DIRECT parent (`CollectionQuery.parentId`);
     `none` is the top level. `--roots` is that same `none`, spelled for the
     question it answers (#16: "which stories are roots?"). */
  const roots = cmd.options.bool('roots');
  let parentId = nullableOption(cmd, 'parent');
  if (roots) {
    if (parentId !== undefined && parentId !== null) {
      throw new CliError('--roots means --parent none; pass one or the other, not --roots with a parent id', EXIT_USAGE);
    }
    parentId = null;
  }
  /* `--status`, NOT `--work-status` (phase 9's rename table). The flag names
     the `CollectionQuery.filters` member, and that member is `status` now. */
  const status = cmd.options.values('status');
  refuseUnknownQueryValues(kinds, status);
  const assigneeIds = cmd.options.values('assignee');
  const ready = cmd.options.bool('ready');
  const limit = cmd.options.integer('limit');
  const cursor = cmd.options.value('cursor');
  /* `--tree-depth` reads the levels under the page in the same request
     (`CollectionQuery.tree`, S5); the bounds are the Server's to enforce, so
     an out-of-range number reaches it and comes back refused in its words.
     `--per-parent` only means something inside a tree. */
  const treeDepth = cmd.options.integer('tree-depth');
  const perParent = cmd.options.integer('per-parent');
  if (perParent !== undefined && treeDepth === undefined) {
    throw new CliError('--per-parent bounds the children of each row in a tree; pass --tree-depth 1|2 with it', EXIT_USAGE);
  }

  const filters: Record<string, unknown> = {};
  if (status.length > 0) filters.status = status;
  if (assigneeIds.length > 0) filters.assigneeIds = assigneeIds;
  if (ready) filters.readyToPull = true;
  const titleContains = cmd.options.value('title-contains');
  const words = cmd.options.value('words');
  if (titleContains !== undefined) filters.titleContains = titleContains;
  if (words !== undefined) filters.words = words;
  // 410: all of (--label) / any of (--label-any); archived labels still match
  // the entities that carry them, so names resolve among them too.
  const allLabels = cmd.options.values('label');
  const anyLabels = cmd.options.values('label-any');
  if (allLabels.length > 0) filters.labels = await resolveLabelIds(cmd, allLabels, { includeArchived: true });
  if (anyLabels.length > 0) filters.labelsAny = await resolveLabelIds(cmd, anyLabels, { includeArchived: true });

  const body: Record<string, unknown> = { spaceId: requireSpace(cmd.ctx) };
  if (kinds.length > 0) body.kinds = kinds;
  if (subtreeOf !== undefined) body.subtreeOf = subtreeOf;
  if (parentId !== undefined) body.parentId = parentId;
  if (Object.keys(filters).length > 0) body.filters = filters;
  if (limit !== undefined) body.limit = limit;
  if (cursor !== undefined) body.cursor = cursor;
  if (treeDepth !== undefined) body.tree = { depth: treeDepth, ...(perParent === undefined ? {} : { perParent }) };

  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'collections.query', { body });
  cmd.out.data(data, renderCollection);
  return EXIT_OK;
}

// ── mutations ──────────────────────────────────────────────────────────────

/**
 * `--attach-to` and `--relate-to` are shorthands for `--connect
 * attached_to=<id>` and `--connect relates_to=<id>` (§4.3), so all three fold
 * into ONE `connections` array. Duplicate `(type,target)` tuples collapse
 * idempotently — the grammar says so, and sending a duplicate would ask the
 * Server to decide something the caller already decided.
 */
function initialConnections(cmd: CommandContext): Array<{ type: string; targetId: string }> {
  const tuples: Array<{ type: string; targetId: string }> = [];
  for (const target of cmd.options.values('attach-to')) tuples.push({ type: 'attached_to', targetId: target });
  for (const target of cmd.options.values('relate-to')) tuples.push({ type: 'relates_to', targetId: target });
  for (const raw of cmd.options.values('connect')) {
    const eq = raw.indexOf('=');
    if (eq <= 0 || eq === raw.length - 1) {
      throw new CliError(
        `--connect expects <edge-type>=<target-entity-id>, got ${JSON.stringify(raw)}`,
        EXIT_USAGE,
      );
    }
    tuples.push({ type: raw.slice(0, eq), targetId: raw.slice(eq + 1) });
  }

  // A session's own output is recorded by the SERVER as `authored_from`
  // (entity -> work_session, 308), derived from the session-scoped token, so the
  // client adds nothing here; `created_in` is deprecated and refuses new rows.
  const seen = new Set<string>();
  return tuples.filter((t) => {
    const key = `${t.type}\u0000${t.targetId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}


/** `--content <json-source>` is `Record<string, unknown>` — an array is a misread flag. */
async function readContent(raw: string): Promise<Record<string, unknown>> {
  const parsed = await readJsonSource(raw);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CliError('--content expects a JSON OBJECT of kind-specific content', EXIT_USAGE, {
      hint: '--content \'{"description":"…"}\' or --content @content.json',
    });
  }
  return parsed as Record<string, unknown>;
}

/**
 * The selection-header flags (`--when-to-use`, `--summary`, `--keyword...`) as
 * a `HeaderTextInput`, or undefined when none was passed. Shared by
 * `entity create`, `entity header set` and `artifact publish`.
 */
export function headerTextOptions(cmd: CommandContext): Record<string, unknown> | undefined {
  const whenToUse = cmd.options.value('when-to-use');
  const summary = cmd.options.value('summary');
  const keywords = cmd.options.values('keyword');
  if (whenToUse === undefined && summary === undefined && keywords.length === 0) return undefined;
  return {
    ...(whenToUse === undefined ? {} : { whenToUse }),
    ...(summary === undefined ? {} : { summary }),
    ...(keywords.length === 0 ? {} : { keywords }),
  };
}

/** The header flag names, for option allowlists. */
export const HEADER_TEXT_OPTIONS = ['when-to-use', 'summary', 'keyword'] as const;

/** The range `--estimate` accepts (owner, form 01a111f3-b612: any number 1-100). */
export const ESTIMATE_MIN = 1;
export const ESTIMATE_MAX = 100;

/**
 * `--criterion <text>...` and `--estimate <n>` on a task create: sugar for
 * `content.acceptanceCriteria` (ids `ac1`, `ac2`… in flag order, unticked) and
 * `content.pointsEstimate`, merged into whatever `--content` carried. Both are
 * optional; nothing requires a task to have either. `undefined` when neither
 * flag was passed, so the body is left exactly as `--content` made it.
 */
export function taskContentFlags(cmd: CommandContext, kind: string, content: unknown): Record<string, unknown> | undefined {
  const criteria = cmd.options.values('criterion');
  const estimateText = cmd.options.value('estimate');
  if (criteria.length === 0 && estimateText === undefined) return undefined;
  if (kind !== 'task') {
    throw new CliError('--criterion and --estimate apply only to `entity create task`', EXIT_USAGE);
  }
  const merged: Record<string, unknown> = content !== null && typeof content === 'object' && !Array.isArray(content)
    ? { ...(content as Record<string, unknown>) }
    : {};
  if (criteria.length > 0) {
    if (merged.acceptanceCriteria !== undefined) {
      throw new CliError('pass acceptance criteria either as --criterion or in --content, not both', EXIT_USAGE);
    }
    const blank = criteria.findIndex((text) => text.trim() === '');
    if (blank !== -1) throw new CliError(`--criterion ${blank + 1} is empty`, EXIT_USAGE);
    merged.acceptanceCriteria = criteria.map((text, i) => ({ id: `ac${i + 1}`, done: false, text: text.trim() }));
  }
  if (estimateText !== undefined) {
    if (merged.pointsEstimate !== undefined) {
      throw new CliError('pass the estimate either as --estimate or in --content, not both', EXIT_USAGE);
    }
    const estimate = Number(estimateText);
    if (!Number.isInteger(estimate) || estimate < ESTIMATE_MIN || estimate > ESTIMATE_MAX) {
      throw new CliError(`--estimate must be a whole number from ${ESTIMATE_MIN} to ${ESTIMATE_MAX}`, EXIT_USAGE, {
        hint: `got \`${estimateText}\``,
      });
    }
    merged.pointsEstimate = estimate;
  }
  return merged;
}

async function entityCreate(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, [
    'parent', 'position', 'content', 'attach-to', 'relate-to', 'connect', 'mutation-id',
    'no-session-link', 'criterion', 'estimate', 'label', ...HEADER_TEXT_OPTIONS,
  ]);
  const kind = normalizeKindAlias(requireArg(cmd, 0, '<kind>'));
  // A space style is born only by `styles.push` (284): the Server refuses a
  // generic create, and the refusal is more useful naming the door here than
  // as an enum mismatch from the wire.
  if (kind === 'style') {
    throw new CliError('a space style is created only by publishing a personal style: `tm8 style push <personal-ref>`', EXIT_USAGE, {
      hint: 'author one first with `tm8 style create <title> --foundation <builtin-ref>`, or copy one with `tm8 style pull <ref>`',
    });
  }
  // A bridge is born only by `bridges.create` (395): the number's owner, a
  // space admin, with the target checked and the bridged_to edge written.
  if (kind === 'bridge') {
    throw new CliError('use `tm8 bridge create`: a bridge is created by a space admin who owns the connection', EXIT_USAGE, {
      hint: 'tm8 bridge create --connection <connection-id> --conversation <external-id> --to <chat|session|channel id>',
    });
  }
  const title = requireArg(cmd, 1, '<title>');

  const mutationId = resolveMutationId(cmd.options.value('mutation-id'));
  const body: Record<string, unknown> = {
    clientMutationId: mutationId,
    spaceId: requireSpace(cmd.ctx),
    kind,
    title,
  };
  const parentId = nullableOption(cmd, 'parent');
  if (parentId !== undefined) body.parentId = parentId;
  const position = numberOption(cmd, 'position');
  if (position !== undefined) body.position = position;
  const content = cmd.options.value('content');
  if (content !== undefined) body.content = await readContent(content);
  const taskContent = taskContentFlags(cmd, kind, body.content);
  if (taskContent !== undefined) body.content = taskContent;
  const connections = initialConnections(cmd);
  if (connections.length > 0) body.connections = connections;
  const header = headerTextOptions(cmd);
  if (header !== undefined) body.header = header;
  // 410: `--label <name|id>` (repeatable); names resolve through labels.list.
  const labelRefs = cmd.options.values('label');
  if (labelRefs.length > 0) body.labels = await resolveLabelIds(cmd, labelRefs);

  const data = await withErrorReceipt(cmd, errorInput(cmd, 'entity.create', { mutationId }), () =>
    observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.create', {
      query: receiptQuery('entity.create', cmd.out.receipts),
      body: withActor(cmd, body),
    }));
  // "Made during this session" is recorded by the SERVER as `authored_from`
  // from the session-scoped token (308); the client no longer claims it.
  cmd.out.mutation('entity.create', data, renderCommandResult, () =>
    successReceipt('entity.create', data, callerMutationId(cmd.options)));
  return EXIT_OK;
}

async function entityUpdate(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, ['expect-version', 'title', 'content', 'status', 'add-label', 'remove-label', 'mutation-id']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const expectedVersion = cmd.options.integer('expect-version');
  if (expectedVersion === undefined) {
    throw new CliError('`tm8 entity update` requires --expect-version <n>', EXIT_USAGE, {
      hint: 'read the current version with `tm8 entity context <entity-id>` (its first line)',
    });
  }

  const mutationId = resolveMutationId(cmd.options.value('mutation-id'));
  const body: Record<string, unknown> = { clientMutationId: mutationId, expectedVersion };
  const title = cmd.options.value('title');
  if (title !== undefined) body.title = title;
  const content = cmd.options.value('content');
  if (content !== undefined) body.content = await readContent(content);
  // `--status` is sugar for `content.status` — a story's status door (288).
  // The Server answers for kinds whose patch takes no status.
  const status = cmd.options.value('status');
  if (status !== undefined) {
    body.content = { ...(body.content as Record<string, unknown> | undefined), status };
  }

  // 410: label names or ids, added and removed under the same version.
  const addLabels = cmd.options.values('add-label');
  const removeLabels = cmd.options.values('remove-label');
  if (addLabels.length > 0 || removeLabels.length > 0) {
    body.labels = {
      ...(addLabels.length > 0 ? { add: await resolveLabelIds(cmd, addLabels) } : {}),
      // An archived label can always be removed (410 D2), so its name resolves.
      ...(removeLabels.length > 0 ? { remove: await resolveLabelIds(cmd, removeLabels, { includeArchived: true }) } : {}),
    };
  }

  if (title === undefined && content === undefined && status === undefined && body.labels === undefined) {
    throw new CliError('`tm8 entity update` needs something to change', EXIT_USAGE, {
      hint: 'pass --title, --content, --status, --add-label or --remove-label',
    });
  }

  const data = await withErrorReceipt(
    cmd,
    errorInput(cmd, 'entity.update', { id, mutationId, expectedVersion }),
    () =>
      observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.patch', {
        params: { id },
        query: receiptQuery('entity.update', cmd.out.receipts),
        body: withActor(cmd, body),
      }),
  );
  cmd.out.mutation('entity.update', data, renderCommandResult, () =>
    successReceipt('entity.update', data, { expectedVersion, ...callerMutationId(cmd.options) }));
  return EXIT_OK;
}

/** A header command's result: the header now in effect, one field a line. */
function renderHeaderResult(dto: unknown): string {
  const header = (dto as { header?: Record<string, unknown> } | undefined)?.header;
  if (!header) return renderCommandResult(dto);
  return [...renderHeaderLines(header), ...warningLines(dto)].join('\n');
}

async function entityHeaderSet(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, [...HEADER_TEXT_OPTIONS, 'expect-version', 'mutation-id']);
  const id = requireArg(cmd, 0, '<entity-id>');
  // Nothing is refused here (lenient headers, migration 223): a set with no
  // text is a server no-op that keeps the header and warns `header_empty`.
  const header = headerTextOptions(cmd);
  const expectedVersion = cmd.options.integer('expect-version');
  const body: Record<string, unknown> = {
    clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
    ...header,
    ...(expectedVersion === undefined ? {} : { expectedVersion }),
  };
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.header.set', {
    params: { id },
    body: withActor(cmd, body),
  });
  cmd.out.data(data, renderHeaderResult);
  return EXIT_OK;
}

async function entityHeaderClear(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, ['expect-version', 'mutation-id']);
  const id = requireArg(cmd, 0, '<entity-id>');
  // Optional: omitted, the clear is unguarded; given, it must match.
  const expectedVersion = cmd.options.integer('expect-version');
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.header.clear', {
    params: { id },
    body: withActor(cmd, {
      clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
      ...(expectedVersion === undefined ? {} : { expectedVersion }),
    }),
  });
  cmd.out.data(data, renderHeaderResult);
  return EXIT_OK;
}

const ATTENTION_LEVELS: readonly string[] = ['fyi', 'normal', 'high', 'urgent'];
const ATTENTION_TYPES: readonly string[] = ['decide', 'approve', 'unblock', 'review', 'fyi'];

async function entityAttention(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, ['reason', 'points', 'level', 'type', 'assignee', 'mutation-id']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const reason = cmd.options.value('reason');
  const points = cmd.options.integer('points');
  const level = cmd.options.value('level');
  const actionType = cmd.options.value('type');
  const assigneeId = cmd.options.value('assignee');
  if (!reason?.trim()) throw new CliError('`tm8 entity attention` requires --reason <text>', EXIT_USAGE);
  // R7: --points is an optional override; omitted, the server derives it from --level.
  if (points !== undefined && (points < 1 || points > 100)) {
    throw new CliError('--points expects an integer from 1 to 100', EXIT_USAGE);
  }
  if (level !== undefined && !ATTENTION_LEVELS.includes(level)) {
    throw new CliError(`--level expects one of ${ATTENTION_LEVELS.join(', ')}`, EXIT_USAGE);
  }
  if (actionType !== undefined && !ATTENTION_TYPES.includes(actionType)) {
    throw new CliError(`--type expects one of ${ATTENTION_TYPES.join(', ')}`, EXIT_USAGE);
  }
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'attentionRequests.create', {
    params: { entityId: id },
    body: withActor(cmd, {
      clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
      reason: reason.trim(),
      ...(points === undefined ? {} : { points }),
      ...(level === undefined ? {} : { level }),
      ...(actionType === undefined ? {} : { actionType }),
      ...(assigneeId === undefined ? {} : { assigneeId }),
    }),
  });
  cmd.out.data(data, renderAttentionMutation);
  return EXIT_OK;
}

async function entityMove(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, ['parent', 'position', 'expect-version', 'mutation-id']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const parentId = nullableOption(cmd, 'parent');
  if (parentId === undefined) {
    throw new CliError('`tm8 entity move` requires --parent <entity-id|none>', EXIT_USAGE);
  }
  const position = numberOption(cmd, 'position');
  if (position === undefined) {
    throw new CliError('`tm8 entity move` requires --position <n>', EXIT_USAGE);
  }
  const expectedVersion = cmd.options.integer('expect-version');
  if (expectedVersion === undefined) {
    throw new CliError('`tm8 entity move` requires --expect-version <n>', EXIT_USAGE);
  }

  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.move', {
    params: { id },
    body: withActor(cmd, {
      clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
      parentId,
      position,
      expectedVersion,
    }),
  });
  cmd.out.data(data, renderCommandResult);
  return EXIT_OK;
}

async function entityDelete(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, ['yes', 'mutation-id']);
  const id = requireArg(cmd, 0, '<entity-id>');
  if (!cmd.options.bool('yes')) {
    throw new CliError('`tm8 entity delete` is destructive and requires --yes (§7.5)', EXIT_USAGE, {
      hint: '`tm8 entity restore <entity-id>` is its inverse, but confirm the delete first',
    });
  }
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.delete', {
    params: { id },
    body: withActor(cmd, { clientMutationId: resolveMutationId(cmd.options.value('mutation-id')) }),
  });
  cmd.out.data(data, renderCommandResult);
  return EXIT_OK;
}

async function entityRestore(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, ['mutation-id']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.restore', {
    params: { id },
    body: withActor(cmd, { clientMutationId: resolveMutationId(cmd.options.value('mutation-id')) }),
  });
  cmd.out.data(data, renderCommandResult);
  return EXIT_OK;
}

async function entityReact(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, ['off', 'mutation-id']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const reaction = requireEnumArg(cmd, 1, '<reaction>', ['like', 'dislike', 'star']);
  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.react', {
    params: { id },
    body: withActor(cmd, {
      clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
      reaction,
      enabled: !cmd.options.bool('off'),
    }),
  });
  cmd.out.data(data, renderCommandResult);
  return EXIT_OK;
}

async function entityPointGrant(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, ['reason', 'reference', 'mutation-id']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const amount = numberArg(cmd, 1, '<amount>');
  const reason = enumOption(cmd, 'reason', ['grant', 'award', 'seed']);
  if (reason === undefined) {
    throw new CliError('`tm8 entity point grant` requires --reason grant|award|seed', EXIT_USAGE);
  }
  const body: Record<string, unknown> = {
    clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
    amount,
    reason,
  };
  const referenceId = cmd.options.value('reference');
  if (referenceId !== undefined) body.referenceId = referenceId;

  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.points.add', {
    params: { id },
    body: withActor(cmd, body),
  });
  cmd.out.data(data, renderCommandResult);
  return EXIT_OK;
}

async function entityPull(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, ['pinned-version', 'local-id', 'mutation-id']);
  const id = requireArg(cmd, 0, '<entity-id>');
  const pinnedVersion = cmd.options.integer('pinned-version');
  if (pinnedVersion === undefined) {
    throw new CliError('`tm8 entity pull` requires --pinned-version <n>', EXIT_USAGE, {
      hint: 'read the current version with `tm8 entity context <entity-id>` (its first line)',
    });
  }
  const body: Record<string, unknown> = {
    clientMutationId: resolveMutationId(cmd.options.value('mutation-id')),
    pinnedVersion,
  };
  const localId = nullableOption(cmd, 'local-id');
  if (localId !== undefined) body.localId = localId;

  const data = await observedInvoke<unknown>(clientFor(cmd.ctx), 'entities.commands.pull', {
    params: { id },
    body: withActor(cmd, body),
  });
  cmd.out.data(data, renderCommandResult);
  return EXIT_OK;
}

/**
 * The module's registration. `commands/registry.ts` is coordinator-owned: this
 * slot exports the array and the coordinator adds one import and one spread.
 */
export const ENTITY_COMMANDS: CommandModule[] = [
  { path: ['entity', 'get'], run: entityGet },
  { path: ['entity', 'create'], run: entityCreate },
  { path: ['entity', 'update'], run: entityUpdate },
  { path: ['entity', 'header', 'set'], run: entityHeaderSet },
  { path: ['entity', 'header', 'clear'], run: entityHeaderClear },
  { path: ['entity', 'attention'], run: entityAttention },
  { path: ['entity', 'move'], run: entityMove },
  { path: ['entity', 'delete'], run: entityDelete },
  { path: ['entity', 'restore'], run: entityRestore },
  { path: ['entity', 'children'], run: entityChildren },
  { path: ['entity', 'hierarchy'], run: entityHierarchy },
  { path: ['entity', 'versions'], run: entityVersions },
  { path: ['entity', 'activity'], run: entityActivity },
  { path: ['entity', 'react'], run: entityReact },
  { path: ['entity', 'point', 'grant'], run: entityPointGrant },
  { path: ['entity', 'feed'], run: entityFeed },
  { path: ['entity', 'context'], run: entityContext },
  { path: ['entity', 'pull'], run: entityPull },
  { path: ['entity', 'query'], run: entityQuery },
];
