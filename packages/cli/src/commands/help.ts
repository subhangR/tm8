/**
 * `tm8 help` — the five help surfaces that share one command, plus the human
 * renderings of their DTOs.
 *
 *   tm8 help                            root shard
 *   tm8 help <noun>                     noun shard
 *   tm8 help <noun> <verb>              command shard
 *   tm8 help --query <intent>           intent search
 *   tm8 help --operation <Operation>    exact lookup, total over all 107
 *
 * HELP IS DATA, NOT A DIAGNOSTIC. It is requested output, so it goes to STDOUT
 * and exits 0. Only a help request that cannot be ANSWERED — an unknown noun,
 * an unknown operation name — is a usage failure on stderr.
 *
 * Every human view here renders the SAME DTO `--format json` emits. There is no
 * second shape: if a field is missing from the human view it is a rendering
 * choice, and if a fact is in the human view it is in the DTO.
 */
import { CliError, EXIT_OK, EXIT_USAGE, type ExitCode } from '../exit.js';
import type { Output } from '../output.js';
import type { OptionBag } from '../args.js';
import {
  commandHelp,
  nounHelp,
  operationHelp,
  rootHelp,
  searchHelp,
  type CommandHelp,
  type NounHelp,
  type RootHelp,
  type SearchHelp,
  type Truncation,
} from '../discovery/help.js';
// `UNBOUND_MARKER` is IMPORTED, never restated. This line used to hold its own
// literal, so the schema-line marker and the projection's `UNBOUND_NOTE` were
// two hand-maintained spellings of one fact and could disagree in silence —
// which is what happened: both said "yet", and fixing either alone would have
// left help contradicting itself on adjacent lines.
import {
  NOUNS,
  UNBOUND_MARKER,
  discovery,
  isCommandPath,
  isNoun,
  lookupOperation,
} from '../discovery/operations.js';
import { closest } from '../discovery/search.js';
import { isOperationName } from '@tm8/contract';
import { isAgentCaller } from '../wire-schema.js';

const pad = (s: string, n: number): string => (s.length >= n ? s : s + ' '.repeat(n - s.length));

/**
 * Availability rendered for a human. `unknown` says UNKNOWN — it is never
 * blank, and never quietly rendered as though it were fine.
 */
function availabilityLabel(availability: string, reason: string | null): string {
  if (availability === 'available') return '[available]';
  if (availability === 'unavailable') return `[unavailable: ${reason ?? 'unknown reason'}]`;
  return '[availability unknown]';
}

function truncationLines(t: Truncation | undefined): string[] {
  if (t === undefined) return [];
  return [
    '',
    `… ${t.omitted} more in "${t.section}" were omitted to stay inside the byte cap`,
    `  resume at: ${t.cursor ?? '(none)'}`,
    `  fetch:     ${t.fetch}`,
  ];
}

function renderRoot(dto: RootHelp): string {
  const width = Math.max(...dto.nouns.map((n) => n.name.length));
  const optWidth = Math.max(...dto.globalOptions.map((o) => o.option.length));
  const startWidth = Math.max(...dto.startHere.map((c) => c.command.length));
  return [
    'tm8 — the graph-native CLI for a tm8 Server',
    '',
    '  tm8 <noun> [<subnoun>] <verb> [arguments] [options]',
    '',
    'start here',
    ...dto.startHere.map((c) => `  ${pad(c.command, startWidth)}  ${c.summary}`),
    '',
    'nouns',
    ...dto.nouns.map((n) => `  ${pad(n.name, width)}  ${n.summary}`),
    '',
    'global options',
    ...dto.globalOptions.map((o) => `  ${pad(o.option, optWidth)}  ${o.summary}`),
    '',
    'discovery',
    ...Object.values(dto.discovery).map((d) => `  ${d}`),
    '',
    `catalog ${dto.catalogDigest}  ·  grammar v${dto.grammarVersion}  ·  cli ${dto.cliVersion}`,
    ...truncationLines(dto.truncated),
  ].join('\n');
}

/** Wrap comma-separated names to lines of at most `max` characters, each indented two spaces. */
function wrapNames(names: readonly string[], max = 96): string[] {
  const lines: string[] = [];
  let line = '';
  for (const name of names) {
    const next = line === '' ? name : `${line}, ${name}`;
    if (next.length > max && line !== '') {
      lines.push(`  ${line},`);
      line = name;
    } else {
      line = next;
    }
  }
  if (line !== '') lines.push(`  ${line}`);
  return lines;
}

function renderNoun(dto: NounHelp): string {
  const width = Math.max(8, ...dto.commands.map((c) => c.command.length));
  const lines = [`${dto.noun} — ${dto.summary}`, ''];
  if (dto.commands.length > 0) {
    /*
     * Availability is stated ONCE when every command shares it, which is the usual case: static
     * help has not asked the Server, so every row is `unknown`. Printed under each command it
     * doubled the page and said nothing a reader could act on. A command whose availability
     * DIFFERS from the page's keeps its own label, so "unknown" is still never shown as fine.
     */
    const labels = dto.commands.map((c) => availabilityLabel(c.availability ?? dto.defaults.availability, null));
    const shared = labels.every((l) => l === labels[0]) ? labels[0] : undefined;
    const common = shared ?? availabilityLabel(dto.defaults.availability, null);
    lines.push(`commands  ${common}${common === '[availability unknown]' ? ': static help has not asked the Server; `tm8 action list --for <entity-id>` answers for one target' : ''}`);
    dto.commands.forEach((c, i) => {
      lines.push(`  ${pad(c.command, width)}  ${c.summary}`);
      if (labels[i] !== common) lines.push(`  ${pad('', width)}  ${labels[i] as string}`);
    });
  }
  if (dto.operationsWithoutCommand.length > 0) {
    /*
     * Operations with no command cannot be typed. They stay NAMED (the DTO lists every one, with
     * its reason), but two lines apiece buried the commands above them: `tm8 help session` spent
     * more of the page on these than on what a caller can run. One with a public command to use
     * instead keeps its own line, because that line is an answer.
     */
    const redirected = dto.operationsWithoutCommand.filter((o) => o.publicComposite);
    const rest = dto.operationsWithoutCommand.filter((o) => !o.publicComposite);
    lines.push('', `catalogued with NO cli command (${dto.operationsWithoutCommand.length}; read one: tm8 help --operation <name>)`);
    for (const o of redirected) lines.push(`  ${o.operation}  use instead: ${o.publicComposite as string}`);
    lines.push(...wrapNames(rest.map((o) => o.operation)));
  }
  for (const section of dto.guide ?? []) {
    lines.push('', section.title, ...section.lines.map((l) => `  ${l}`));
  }
  lines.push('', `catalog ${dto.catalogDigest}`);
  lines.push(...truncationLines(dto.truncated));
  return lines.join('\n');
}

function renderCommand(dto: CommandHelp): string {
  const title = dto.command ?? dto.operations[0] ?? '(operation)';
  const lines = [
    `${title} — ${dto.summary}`,
    '',
    `exposure: ${dto.exposure}  ·  side effect: ${dto.sideEffect}  ·  idempotency: ${dto.idempotency}  ·  versioning: ${dto.versioning}`,
    `availability: ${availabilityLabel(dto.availability, dto.availabilityReason)} (source: ${dto.availabilitySource})`,
    '',
  ];

  if (dto.syntax !== null) {
    lines.push('syntax', `  ${dto.syntax}`, '');
  } else {
    // The gate rule: no invocation syntax is rendered for a row that has none.
    lines.push(
      'this operation has NO cli invocation, and will not be given one',
      dto.reason ? `  reason: ${dto.reason}` : '',
      dto.publicComposite ? `  use instead: ${dto.publicComposite}` : '',
      '',
    );
  }

  lines.push('operations', ...dto.operations.map((o) => `  ${o}`), '');
  lines.push(
    'schemas',
    `  input:  ${dto.inputSchemaRef ?? '(no request payload)'}${
      dto.inputSchemaRef !== null && !dto.inputSchemaBound ? `  ${UNBOUND_MARKER}` : ''
    }`,
    `  output: ${dto.outputSchemaRef ?? '(none)'}`,
    '',
  );

  if (dto.notes.length > 0) lines.push('notes', ...dto.notes.map((n) => `  - ${n}`), '');
  if (dto.trustNotes.length > 0) lines.push('trust', ...dto.trustNotes.map((n) => `  - ${n}`), '');
  if (dto.examples.length > 0) lines.push('examples', ...dto.examples.map((e) => `  ${e}`), '');
  if (dto.errorRefs.length > 0) lines.push('errors', `  ${dto.errorRefs.join('  ')}`, '');

  lines.push(`catalog ${dto.catalogDigest}`);
  lines.push(...truncationLines(dto.truncated));
  return lines.filter((l) => l !== '').join('\n');
}

function renderSearch(dto: SearchHelp): string {
  if (dto.matches.length === 0) {
    return [
      `no command matches "${dto.query}"`,
      '',
      'try a noun directly: tm8 help <noun>',
      `nouns: ${NOUNS.join(' ')}`,
    ].join('\n');
  }
  const lines = [`matches for "${dto.query}"`, ''];
  for (const m of dto.matches) {
    lines.push(
      // `unknown` is every static match: say it only when a match DIFFERS (see renderNoun).
      `  ${m.command ?? `(no cli command) ${m.operation}`}${m.availability === 'unknown' ? '' : `  ${availabilityLabel(m.availability, null)}`}`,
      `    ${m.reason}`,
      ...(m.example === undefined ? [] : [`    e.g. ${m.example}`]),
      `    ${m.command ? `tm8 help ${m.command}` : `tm8 help --operation ${m.operation}`}`,
      '',
    );
  }
  if (dto.matches.some((m) => m.availability === 'unknown')) {
    lines.push('availability unknown unless marked: static help has not asked the Server', '');
  }
  lines.push(`catalog ${dto.catalogDigest}`);
  lines.push(...truncationLines(dto.truncated));
  return lines.join('\n');
}

/**
 * Help json is read by agents far more than by people, and indentation is
 * paid for and read by nobody — the same rule `action list` applies.
 */
function compact(): { minify: boolean } {
  return { minify: isAgentCaller() };
}

/** Words an agent puts in front of an operation id: `help operation entities.patch`. */
const OPERATION_PREFIXES: ReadonlySet<string> = new Set(['operation', 'operations', 'op', 'schema', 'schemas']);

/**
 * An operation id as a help TOPIC resolves to the command that OWNS it —
 * `tm8 help entities.patch` is `tm8 help entity update` — because the command
 * shard is what a caller acts on. A commandless operation gets its operation
 * shard, which names the owner instead of fabricating an invocation.
 */
function emitOperationTopic(operation: string, out: Output): ExitCode | undefined {
  const row = lookupOperation(operation);
  if (row === undefined) return undefined;
  if (row.command !== null && isCommandPath(row.command)) return emitCommandHelp(row.command, out);
  const shard = operationHelp(row.operation);
  /* c8 ignore next */
  if (shard === undefined) return undefined;
  out.data(shard, renderCommand, compact());
  return EXIT_OK;
}

/** `tm8 help <command> …` pointers for the closest rows, or the empty string. */
function suggestionsFor(topic: string): string {
  const rows = closest(topic, discovery(), 3);
  if (rows.length === 0) return '';
  const refs = rows.map((r) =>
    r.command === null ? `tm8 help --operation ${r.operation}` : `tm8 help ${r.command.join(' ')} (${r.operation})`,
  );
  return `closest: ${refs.join('; ')}`;
}

/** `tm8 <command> --help` — the shared renderer, so both routes agree exactly. */
export function emitCommandHelp(path: readonly string[], out: Output): ExitCode {
  const shard = commandHelp(path);
  /* c8 ignore next */
  if (shard === undefined) throw new CliError(`no help for \`tm8 ${path.join(' ')}\``, EXIT_USAGE);
  out.data(shard, renderCommand, compact());
  return EXIT_OK;
}

export function help(args: readonly string[], options: OptionBag, out: Output): ExitCode {
  const operation = options.value('operation');
  if (operation !== undefined) {
    if (!isOperationName(operation)) {
      throw new CliError(`unknown catalog operation: ${operation}`, EXIT_USAGE, {
        hint: 'list what exists with `tm8 help --query <intent>`; operation names look like `messages.post`',
      });
    }
    const shard = operationHelp(operation);
    /* c8 ignore next */
    if (shard === undefined) throw new CliError(`no help for operation ${operation}`, EXIT_USAGE);
    out.data(shard, renderCommand, compact());
    return EXIT_OK;
  }

  const query = options.value('query');
  if (query !== undefined) {
    out.data(searchHelp(query), renderSearch, compact());
    return EXIT_OK;
  }

  if (args.length === 0) {
    out.data(rootHelp(), renderRoot, compact());
    return EXIT_OK;
  }

  // A quoted path arrives as ONE argv element — the shell never re-splits it —
  // so `tm8 help "entity get"` used to die in the fallthrough with a message
  // byte-identical to a genuinely unknown command. Retokenize first: the quoted
  // form resolves exactly like the unquoted one, and true unknowns still fall
  // through below with the ORIGINAL args in the message.
  const tokens = args.flatMap((a) => a.trim().split(/\s+/)).filter(Boolean);

  // Longest match first, so `tm8 help space task-axis create` resolves to the
  // three-token command rather than to the `space` noun with two stray args.
  for (let n = Math.min(3, tokens.length); n >= 2; n--) {
    const path = tokens.slice(0, n);
    if (isCommandPath(path)) return emitCommandHelp(path, out);
  }

  // An operation id, bare or behind `operation`/`schema`: resolve, never refuse.
  const first = (tokens[0] ?? '').toLowerCase();
  const opTopic = OPERATION_PREFIXES.has(first) ? tokens[1] : tokens[0];
  if (opTopic !== undefined && tokens.length <= 2 && isOperationName(opTopic)) {
    const code = emitOperationTopic(opTopic, out);
    if (code !== undefined) return code;
  }
  if (OPERATION_PREFIXES.has(first) && tokens.length === 1) {
    throw new CliError(`\`${first}\` needs an operation or command to describe`, EXIT_USAGE, {
      hint:
        'input/output schema refs are in every command shard: `tm8 help <noun> <verb>`, or ' +
        '`tm8 help --operation <OperationName>` / `tm8 help <OperationName>` (e.g. `tm8 help entities.patch`)',
    });
  }

  const noun = tokens[0] as string;
  if (noun !== undefined && isNoun(noun)) {
    const shard = nounHelp(noun);
    /* c8 ignore next */
    if (shard === undefined) throw new CliError(`no help for noun ${noun}`, EXIT_USAGE);
    // An unknown verb used to be silently discarded — `tm8 help entity bogus`
    // printed the noun shard and exited 0, so a typo read as a success. The
    // verbs in the hint come from the shard itself; there is no second list.
    if (tokens.length >= 2) {
      // A noun shard indexes by operation FAMILY, and a family member's command
      // path may start with a different first token — `entities.commands.complete`
      // is family `entity` but command `task complete`. Blindly slicing the noun
      // prefix off such a row corrupted the hint (`mplete`, `nk-pr`), so strip
      // the prefix only when the command actually carries it, and otherwise show
      // the full path — which is the real invocation anyway.
      const verbs = shard.commands.map((c) =>
        c.command.startsWith(`${noun} `) ? c.command.slice(noun.length + 1) : c.command,
      );
      const near = suggestionsFor(tokens.join(' '));
      throw new CliError(`no verb \`${tokens.slice(1).join(' ')}\` on noun \`${noun}\``, EXIT_USAGE, {
        hint: `${near === '' ? '' : `${near}\n`}verbs on \`${noun}\`: ${verbs.join(', ')}`,
      });
    }
    out.data(shard, renderNoun, compact());
    return EXIT_OK;
  }

  const near = suggestionsFor(tokens.join(' '));
  throw new CliError(`unknown help topic \`${args.join(' ')}\``, EXIT_USAGE, {
    hint:
      (near === '' ? '' : `${near}\n`) +
      `run \`tm8 help\` for the noun list, or \`tm8 help --query "${args.join(' ')}"\` to search by intent`,
  });
}
