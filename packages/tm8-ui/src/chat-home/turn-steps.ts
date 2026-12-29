/**
 * ONE STEP CLASSIFIER — what a tool call IS, in human words, and whether it is
 * still happening.
 *
 * Two surfaces narrate the agent's work and must never disagree about it: the
 * transcript's step list (`TurnSteps.tsx`), which keeps the history, and the
 * live status row under the conversation, which says what is happening NOW.
 * Two labelers that agree today drift tomorrow — `write-classifier.ts` tells
 * that story — so both import this module, and neither owns a copy.
 *
 * TOOL NAMES NEVER REACH THE SURFACE (graph-seeds R8). A name is read here for
 * classification only. Chat's graph tools are GROUP tools whose names carry no
 * verb (`tm8_act`), so `args.operation` is asked FIRST and the tool name only
 * when a call has no operation at all. An unrecognised tool is "a tool", never
 * its name.
 *
 * NO NEW SOURCE OF TRUTH. Everything is read from the call's own args and
 * result, which the transcript already holds.
 */
import { kindWord } from './ledger';
import { walkPayload } from './payload-walk';
import type { ProjectedTurnPart } from './turn-model';
import type { ChatTurnPart } from './types';
import { bareToolName, isWriteCall, operationOf } from './write-classifier';

export type ToolStepPart = Extract<ProjectedTurnPart, { kind: 'tool' }>;

/**
 * A step's state as the READER must see it — which is not always the state
 * the last stored record carries:
 *
 * - `completed` / `error`: settled, by the terminal record OR by the result.
 *   The Claude runtime appends the result and THEN a second `tool_call` record
 *   carrying the terminal state; a result is proof the call ended even when
 *   that record is late or never arrives.
 * - `running`: no result and no terminal record, in a turn still going.
 * - `stopped`: the same, in a turn that has ENDED. An interrupted or failed
 *   turn never writes a terminal record for the calls it abandoned (measured
 *   on the live node: 2 of 3 long turns held a call at `running` forever), and
 *   a pulse on a call that will never finish is a lie about liveness.
 */
export type ToolStepState = 'running' | 'completed' | 'error' | 'stopped';

export function toolStepState(
  part: Pick<ToolStepPart, 'state' | 'result' | 'resultIsError'>,
  settled: boolean,
): ToolStepState {
  if (part.state === 'error' || part.resultIsError === true) return 'error';
  if (part.state === 'completed' || part.result !== undefined) return 'completed';
  return settled ? 'stopped' : 'running';
}

/**
 * The seq of the LAST terminal record (`done` or `error`) in a turn's parts,
 * or -1. A call that began before it can no longer be running.
 *
 * NOT "does the turn contain a done": a continued turn appends to the SAME
 * message after its first `done` (seen live: `…C C E D x C R C …`), so a done
 * ends only what came before it.
 */
export function turnEndSeq(parts: readonly ChatTurnPart[]): number {
  let end = -1;
  for (const part of parts) {
    if ((part.kind === 'done' || part.kind === 'error') && part.seq > end) end = part.seq;
  }
  return end;
}

export interface ToolStepWords {
  /** Consecutive settled steps sharing a category fold into one counted
   *  line. A stable machine key (`command`, `graph-read`, `create:task`),
   *  never rendered. */
  category: string;
  /** A live step, without the ellipsis: `Running a command`. */
  active: string;
  /** One settled step: `Ran a command`. */
  done: string;
  /** `n` settled steps of this category: `Ran 3 commands`. */
  counted: (n: number) => string;
  /**
   * May consecutive settled steps of this category fold into one counted
   * line? Only READS and shell commands (design D15): every write — a create,
   * an edit, a move, a spawn, a post — stays its own line, so the step list
   * matches the outcomes drawn above it one to one.
   */
  merges: boolean;
  /** One short human fact about THIS call — a file's basename, the agent's
   *  own description of a command, a created title. Never a payload dump. */
  detail: string | null;
  /** Distinct entities a graph read returned, so a group of reads can say
   *  `Read 3 tasks, 1 doc` instead of counting calls. */
  entities?: readonly { id: string; kind: string }[];
}

interface Phrase {
  category: string;
  active: string;
  done: string;
  counted: (n: number) => string;
  merges: boolean;
}

const phrase = (
  category: string,
  active: string,
  done: string,
  counted: (n: number) => string,
): Phrase => ({ category, active, done, counted, merges: MERGING.has(category) });

/** D15: the read-class categories, plus shell commands. Nothing that writes. */
const MERGING: ReadonlySet<string> = new Set([
  'graph-read', 'file-read', 'code-search', 'command', 'web-fetch', 'web-search',
  'memory-search', 'space-search', 'session-read', 'session-list', 'message-read', 'overview', 'guide', 'git',
]);

const FILE_READ = phrase('file-read', 'Reading a file', 'Read a file', (n) => `Read ${n} files`);
const CODE_SEARCH = phrase('code-search', 'Searching the code', 'Searched the code', (n) => `Searched the code ${n} times`);
const PYTHON = phrase('python', 'Running Python', 'Ran Python', n => `Ran Python ${n} times`);
const TEST = phrase('test', 'Running tests', 'Ran tests', n => `Ran tests ${n} times`);
const BUILD = phrase('build', 'Building the project', 'Built the project', n => `Built the project ${n} times`);


// Match only a known launcher. Never echo shell text, Python source or tool arguments.
function commandPhrase(args: Record<string, unknown> | null): Phrase {
  const cmd = str(args?.command) ?? str(args?.cmd) ?? '';
  if (/^(?:(?:uv run|poetry run) )?(?:[\w./-]+\/)?python(?:3(?:\.\d+)?)?(?:\s|$)/i.test(cmd)) return PYTHON;
  if (/^(?:bun|npm|pnpm|yarn) (?:run )?build(?:\s|$)/.test(cmd)) return BUILD;
  if (/^(?:(?:bun|npm|pnpm|yarn) (?:run )?test|pytest|vitest)(?:\s|$)/.test(cmd)) return TEST;
  if (/^git (?:status|diff|log|show)(?:\s|$)/.test(cmd)) return GIT;
  return COMMAND;
}

const COMMAND = phrase('command', 'Running a command', 'Ran a command', (n) => `Ran ${n} commands`);
const FILE_EDIT = phrase('file-edit', 'Editing a file', 'Edited a file', (n) => `Edited ${n} files`);
const WEB_FETCH = phrase('web-fetch', 'Opening a web page', 'Opened a web page', (n) => `Opened ${n} web pages`);
const WEB_SEARCH = phrase('web-search', 'Searching the web', 'Searched the web', (n) => `Searched the web ${n} times`);
const PLAN = phrase('plan', 'Updating the to-do list', 'Updated the to-do list', (n) => `Updated the to-do list ${n} times`);
const SKILL = phrase('skill', 'Loading a skill', 'Loaded a skill', (n) => `Loaded ${n} skills`);
const MEMORY_WRITE = phrase('memory-write', 'Saving a memory', 'Saved a memory', (n) => `Saved ${n} memories`);
const MEMORY_SEARCH = phrase('memory-search', 'Searching memories', 'Searched memories', (n) => `Searched memories ${n} times`);
const SPACE_SEARCH = phrase('space-search', 'Searching the space', 'Searched the space', (n) => `Searched the space ${n} times`);
const SESSION_READ = phrase('session-read', 'Reading an agent’s work', 'Read an agent’s work', (n) => `Read the work of ${n} agents`);
const SESSION_LIST = phrase('session-list', 'Checking the agents', 'Checked the agents', (n) => `Checked the agents ${n} times`);
const SESSION_MESSAGE = phrase('session-message', 'Writing to an agent', 'Wrote to an agent', (n) => `Wrote to ${n} agents`);
const SESSION_STOP = phrase('session-stop', 'Stopping an agent', 'Stopped an agent', (n) => `Stopped ${n} agents`);
const GIT = phrase('git', 'Checking what changed in the code', 'Checked what changed in the code', (n) => `Checked what changed in the code ${n} times`);
const GIT_PR = phrase('git-pr', 'Opening a pull request', 'Opened a pull request', (n) => `Opened ${n} pull requests`);
const CONTAINER = phrase('container', 'Working in a container', 'Worked in a container', (n) => `Took ${n} container steps`);
const FORM = phrase('form', 'Creating a form', 'Created a form', (n) => `Created ${n} forms`);
const PRESENTATION = phrase('present', 'Preparing a presentation', 'Prepared a presentation', (n) => `Prepared ${n} presentations`);
const OVERVIEW = phrase('overview', 'Reading the space overview', 'Read the space overview', (n) => `Read the space overview ${n} times`);
const GUIDE = phrase('guide', 'Looking up what tm8 can do', 'Looked up what tm8 can do', (n) => `Looked up what tm8 can do ${n} times`);
const DELEGATE = phrase('delegate', 'Asking an agent for help', 'Asked an agent for help', n => `Asked agents for help ${n} times`);
const WAIT = phrase('wait', 'Waiting for an agent', 'Waited for an agent', n => `Waited for agents ${n} times`);
const IMAGE = phrase('image', 'Generating an image', 'Generated an image', n => `Generated ${n} images`);
const VIEW_IMAGE = phrase('view-image', 'Viewing an image', 'Viewed an image', n => `Viewed ${n} images`);
const LIST_FILES = phrase('list-files', 'Listing files', 'Listed files', n => `Listed files ${n} times`);
/** D6: anything unclassified. Never the tool's name. */
const OTHER = phrase('other', 'Working', 'Did a step', (n) => `Did ${n} steps`);

/** Direct tools, by BARE name (`mcp__tm8__` stripped). Provider built-ins and
 *  the tm8 direct set both land here; their names do carry their verb. */
const TOOL_PHRASES: Readonly<Record<string, Phrase>> = {
  bash: COMMAND,
  read: FILE_READ,
  write: FILE_EDIT,
  edit: FILE_EDIT,
  grep: CODE_SEARCH,
  glob: CODE_SEARCH,
  todo_write: PLAN,
  skill: SKILL,
  run_command: COMMAND,
  view_file: FILE_READ,
  write_to_file: FILE_EDIT,
  replace_file_content: FILE_EDIT,
  multi_replace_file_content: FILE_EDIT,
  list_dir: LIST_FILES,
  find_by_name: CODE_SEARCH,
  grep_search: CODE_SEARCH,
  search_web: WEB_SEARCH,
  generate_image: IMAGE,
  commandExecution: COMMAND,
  exec_command: COMMAND,
  shell_command: COMMAND,
  write_stdin: phrase('input', 'Checking a running command', 'Checked a running command', n => `Checked ${n} commands`),
  fileChange: FILE_EDIT,
  apply_patch: FILE_EDIT,
  read_file: FILE_READ,
  list_files: LIST_FILES,
  search_files: CODE_SEARCH,
  webSearch: WEB_SEARCH,
  imageGeneration: IMAGE,
  imagegen: IMAGE,
  imageView: VIEW_IMAGE,
  view_image: VIEW_IMAGE,
  file_create: phrase('file-create', 'Saving a file', 'Saved a file', n => `Saved ${n} files`),
  update_plan: PLAN,
  plan: PLAN,
  TaskCreate: PLAN,
  TaskUpdate: PLAN,
  TaskList: phrase('tasks', 'Checking tasks', 'Checked tasks', n => `Checked tasks ${n} times`),
  Agent: DELEGATE,
  Task: DELEGATE,
  spawn_agent: DELEGATE,
  collabAgentToolCall: DELEGATE,
  wait_agent: WAIT,
  TaskOutput: WAIT,
  SendMessage: SESSION_MESSAGE,
  send_message: SESSION_MESSAGE,
  ToolSearch: phrase('tools', 'Finding a tool', 'Looked up a tool', n => `Looked up ${n} tools`),
  Read: FILE_READ,
  repo_read_file: FILE_READ,
  Glob: CODE_SEARCH,
  Grep: CODE_SEARCH,
  repo_glob: CODE_SEARCH,
  repo_grep: CODE_SEARCH,
  Bash: COMMAND,
  repo_bash: COMMAND,
  Edit: FILE_EDIT,
  Write: FILE_EDIT,
  MultiEdit: FILE_EDIT,
  NotebookEdit: FILE_EDIT,
  repo_write: FILE_EDIT,
  repo_edit: FILE_EDIT,
  repo_multi_edit: FILE_EDIT,
  WebFetch: WEB_FETCH,
  web_fetch: WEB_FETCH,
  WebSearch: WEB_SEARCH,
  web_search: WEB_SEARCH,
  TodoWrite: PLAN,
  Skill: SKILL,
  memory_write: MEMORY_WRITE,
  memory_search: MEMORY_SEARCH,
  search: SPACE_SEARCH,
  session_list: SESSION_LIST,
  session_transcript: SESSION_READ,
  session_tail: SESSION_READ,
  session_followup: SESSION_MESSAGE,
  session_stop: SESSION_STOP,
  git_status: GIT,
  git_diff: GIT,
  git_branch: GIT,
  git_pr: GIT_PR,
  python_run: PYTHON,
  python: PYTHON,
  skill_catalog: SKILL,
  container_run: CONTAINER,
  container_computer: CONTAINER,
  container_screenshot: CONTAINER,
  form_create: FORM,
  explain_diagram: PRESENTATION,
  explain_graph: PRESENTATION,
  explain_code: PRESENTATION,
  explain_asset: PRESENTATION,
  tm8_overview: OVERVIEW,
};

/** The graph GROUP tools: a call with no operation is a directory lookup. */
const GROUP_TOOLS = new Set(['tm8_read', 'tm8_act', 'tm8_delegate', 'tm8_messages']);

/**
 * Titles and kinds this thread already knows, by entity id — the ledger's
 * `labels`. Optional: without it a write names its type or "an entry", never
 * an id (D6: omit an unknown title rather than show an id).
 */
export type StepLabels = ReadonlyMap<string, { kind?: string; title?: string }>;

/**
 * Describe one tool call. `result` is optional: a live call has none yet, and
 * the words for it must already be right (the live row renders them).
 */
export function describeToolStep(
  name: string,
  args: unknown,
  result?: unknown,
  labels?: StepLabels,
): ToolStepWords {
  const operation = operationOf(args);
  if (operation !== null) return graphWords(operation, args, result, labels);
  const bare = bareToolName(name);
  if (GROUP_TOOLS.has(bare)) return { ...GUIDE, detail: null };
  const a = record(args);
  if (bare === 'skill_catalog' && !a?.skillId) {
    return { ...phrase('skills', 'Looking for skills', 'Looked for skills', n => `Looked for skills ${n} times`), detail: null };
  }
  if (bare === 'file_create') {
    const file = basename(str(a?.name) ?? str(a?.path));
    const noun = new Map([['pptx', 'PowerPoint presentation'], ['xlsx', 'Excel workbook'],
      ['pdf', 'PDF'], ['docx', 'Word document'], ['html', 'HTML page']]).get(file?.split('.').pop()?.toLowerCase() ?? '');
    if (noun) return { ...phrase('file-create', 'Creating ' + noun, 'Created ' + noun,
      n => `Created ${n} files`), detail: file };
  }
  if (bare === 'doc_create' || bare === 'artifact_create') {
    // D17: a created doc or artifact reads as a create like any other.
    return createWords(bare === 'doc_create' ? 'doc' : 'artifact', str(a?.title) ?? str(a?.name) ?? titleIn(result));
  }
  if (bare === 'doc_update') {
    const id = str(a?.docId);
    return editWords(str(a?.title) ?? (id ? labels?.get(id)?.title : undefined) ?? titleIn(result) ?? null, 'doc');
  }
  if (bare === 'collabAgentToolCall') {
    if (a?.tool === 'wait') return { ...WAIT, detail: null };
    if (a?.tool === 'sendInput') return { ...SESSION_MESSAGE, detail: null };
    if (a?.tool === 'closeAgent') return { ...SESSION_STOP, detail: null };
  }
  if (bare === 'webSearch') {
    const action = record(a?.action);
    if (action?.type === 'openPage' || action?.type === 'findInPage') {
      return { ...WEB_FETCH, detail: directDetail(WEB_FETCH, action) };
    }
  }
  if (bare === 'fileChange' && Array.isArray(a?.changes) && a.changes.length > 1) {
    return { ...FILE_EDIT, done: FILE_EDIT.counted(a.changes.length), detail: null };
  }
  let known = Object.hasOwn(TOOL_PHRASES, bare) ? TOOL_PHRASES[bare] : undefined;
  if (known === COMMAND) {
    if (a?.action === 'read') known = FILE_READ;
    if (a?.action === 'search') known = CODE_SEARCH;
    if (a?.action === 'listFiles') known = LIST_FILES;
    if (known === COMMAND) return { ...commandPhrase(a), detail: directDetail(COMMAND, args) };
  }
  if (known === FILE_READ || known === FILE_EDIT) {
    // D6: the basename rides in the settled words — `Read TurnParts.tsx`.
    const change = Array.isArray(a?.changes) ? record(a.changes[0]) : null;
    const file = basename(str(a?.file_path) ?? str(a?.path) ?? str(a?.notebook_path) ?? str(change?.path));
    const verb = known === FILE_READ ? 'Read' : 'Edited';
    return { ...known, done: file ? `${verb} ${file}` : known.done, detail: null };
  }
  if (known) return { ...known, detail: directDetail(known, args) };
  // A connector's registered name can describe a common action. Only say
  // words from this vocabulary. Never expose raw tool IDs or call payloads.
  if (bare !== name) {
    const [, verb, subject] = /^(search|list|get|read|send|create|update)_(messages?|emails?|events?|files?|documents?|issues?|pull_requests?|threads?|channels?)$/.exec(bare) ?? [];
    if (verb && subject) {
      const verbs: Record<string, [string, string]> = {
        search: ['Searching', 'Searched'], list: ['Listing', 'Listed'], get: ['Getting', 'Got'],
        read: ['Reading', 'Read'], send: ['Sending', 'Sent'], create: ['Creating', 'Created'], update: ['Updating', 'Updated'],
      };
      const [present, past] = verbs[verb]!;
      const noun = subject.replace('_', ' ');
      const object = noun.endsWith('s') ? noun : (/^[aeiou]/.test(noun) ? 'an ' : 'a ') + noun;
      return { ...OTHER, category: 'connector', active: present + ' ' + object, done: past + ' ' + object, detail: null };
    }
  }
  return { ...OTHER, detail: null };
}

/** "Exit code 1", "Command failed with exit status 2": that it failed, in a number. */
const EXIT_CODE = /^\W*(?:command|process|script)?\s*(?:failed|exited)?\s*(?:with)?\s*(?:exit)?\s*(?:code|status)\s*:?\s*-?\d+\W*$/i;

/**
 * The first line of a failed call's result, for a ✕ step: `version conflict`. A
 * reason, not a dump: one line, capped. An exit code is no reason, and the lines
 * after it are the output of a command, so there is none then.
 */
export function toolStepError(result: unknown): string | null {
  const raw = firstText(result, 0);
  if (!raw) return null;
  const line = raw
    .replace(/<\/?tool_use_error>/g, '')
    .split('\n')
    .map((l) => withoutIds(l).trim())
    .find((l) => l.length > 0);
  return line && !EXIT_CODE.test(line) ? clip(line, 120) : null;
}

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/**
 * R8 / D14: no ids on the surface. `team member 01a0…-… not found` reads
 * `team member not found`; a preposition or colon the id leaves dangling at
 * the end goes with it (`no such entity: 01a0…` → `no such entity`).
 */
function withoutIds(line: string): string {
  if (!UUID.test(line)) return line;
  UUID.lastIndex = 0;
  return line
    .replace(UUID, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/(?:[\s:;,]+(?:on|for|of|in|to|at|by|with|id))*[\s:;,]*$/i, '')
    .trim();
}

/**
 * The words for N consecutive settled steps of ONE category — the counted
 * line. Graph reads count what came BACK, deduped across the group (`Read 3
 * tasks, 1 doc`), not how many calls asked; every other category counts calls
 * through its own `counted`. One step is just its own `done`.
 */
export function groupDone(steps: readonly ToolStepWords[]): string {
  const first = steps[0];
  if (!first) return '';
  if (steps.length === 1) return first.done;
  if (first.category === 'graph-read') {
    const seen = new Set<string>();
    const entities: { id: string; kind: string }[] = [];
    for (const step of steps) {
      for (const entity of step.entities ?? []) {
        if (seen.has(entity.id)) continue;
        seen.add(entity.id);
        entities.push(entity);
      }
    }
    if (entities.length > 0) return `Read ${entitySentence(entities)}`;
  }
  return first.counted(steps.length);
}

/* ── graph operations ─────────────────────────────────────────────────── */

/** The only two operations that change a status — the same two the ledger
 *  folds as transitions, so a `Moved` step always has its outcome above it.
 *  `tick` checks off acceptance criteria and `pull` pins a version; neither
 *  moves anything. */
const STATUS_OPS = new Set(['entities.commands.work', 'entities.commands.complete']);
const EDIT_OPS = new Set(['entities.patch', 'entities.header.set', 'entities.header.clear']);
const MOVE_OPS = new Set(['entities.move', 'placements.apply']);

function graphWords(
  operation: string,
  args: unknown,
  result: unknown,
  labels: StepLabels | undefined,
): ToolStepWords {
  const b = record(record(args)?.body);
  const targetId = str(record(record(args)?.params)?.id);
  const target = targetId ? labels?.get(targetId) : undefined;
  const targetTitle = target?.title ?? (targetId ? titleIn(result, targetId) : null);
  if (operation === 'entities.create') {
    return createWords(str(b?.kind) ?? 'entity', str(b?.title) ?? titleIn(result));
  }
  if (operation === 'execution.spawn') {
    const title = titleIn(result);
    return {
      ...phrase('spawn', 'Starting an agent', 'Started an agent', (n) => `Started ${n} agents`),
      ...(title ? { done: `Started agent ${quote(title)}` } : {}),
      detail: null,
    };
  }
  if (operation === 'execution.dispatch') {
    return { ...phrase('dispatch', 'Passing work on', 'Passed work on', (n) => `Passed work on ${n} times`), detail: null };
  }
  if (operation === 'execution.terminate') return { ...SESSION_STOP, detail: null };
  if (operation === 'execution.resume') {
    return { ...phrase('resume', 'Starting an agent again', 'Started an agent again', (n) => `Started ${n} agents again`), detail: null };
  }
  if (STATUS_OPS.has(operation)) {
    // D6: `Moving “Title” to done` / `Moved “Title” to done`.
    const to = operation === 'entities.commands.complete' ? 'done' : str(b?.status);
    const subject = targetTitle
      ? quote(targetTitle)
      : article(kindWord(target?.kind ?? 'entity', 1));
    const tail = to ? ` to ${to}` : '';
    return {
      ...phrase('status', `Moving ${subject}${tail}`, `Moved ${subject}${tail}`, (n) => `Moved ${n} entries`),
      detail: null,
    };
  }
  if (operation === 'entities.commands.tick') {
    const subject = targetTitle ? quote(targetTitle) : article(kindWord(target?.kind ?? 'entity', 1));
    return {
      ...phrase('tick', `Ticking criteria on ${subject}`, `Ticked criteria on ${subject}`, (n) => `Ticked criteria ${n} times`),
      detail: null,
    };
  }
  if (operation === 'messages.post') {
    return { ...phrase('message', 'Posting a message', 'Posted a message', (n) => `Posted ${n} messages`), detail: null };
  }
  if (EDIT_OPS.has(operation)) return editWords(targetTitle, target?.kind ?? null);
  if (MOVE_OPS.has(operation)) {
    return { ...phrase('entity-move', 'Moving an entry', 'Moved an entry', (n) => `Moved ${n} entries`), detail: null };
  }
  if (operation === 'entities.delete') {
    return { ...phrase('entity-delete', 'Deleting an entry', 'Deleted an entry', (n) => `Deleted ${n} entries`), detail: null };
  }
  if (operation.startsWith('edges.')) {
    return { ...phrase('link', 'Linking entries', 'Linked entries', (n) => `Changed ${n} links`), detail: null };
  }
  if (isWriteCall('', args)) {
    return { ...phrase('graph-write', 'Changing the space', 'Changed the space', (n) => `Made ${n} changes in the space`), detail: null };
  }
  if (operation.startsWith('messages.')) {
    return { ...phrase('message-read', 'Reading messages', 'Read messages', (n) => `Read messages ${n} times`), detail: null };
  }
  return graphRead(operation, args, result);
}

/** D6 create words: `Creating task “X”` / `Created task “X”`; no title yet ⇒
 *  `Creating a task`, never an id. Writes never merge (D15). */
function createWords(kind: string, title: string | null): ToolStepWords {
  const one = kindWord(kind, 1);
  const subject = title ? `${one} ${quote(title)}` : article(one);
  return {
    category: `create:${kind}`,
    merges: false,
    active: `Creating ${subject}`,
    done: `Created ${subject}`,
    counted: (n) => `Created ${n} ${kindWord(kind, n)}`,
    detail: null,
  };
}

/** D6 edit words: `Editing “Title”` / `Edited “Title”`. */
function editWords(title: string | null, kind: string | null): ToolStepWords {
  const subject = title ? quote(title) : article(kindWord(kind ?? 'entity', 1));
  return {
    ...phrase('entity-edit', `Editing ${subject}`, `Edited ${subject}`, (n) => `Edited ${n} entries`),
    detail: null,
  };
}

function graphRead(operation: string, args: unknown, result: unknown): ToolStepWords {
  const searching = /search|query/i.test(operation);
  const hint = kindHint(args);
  // D6: `Reading tasks` before the result, `Read 3 tasks, 2 docs` after.
  const active = hint
    ? `Reading ${kindWord(hint, 2)}`
    : searching
      ? 'Searching the space'
      : 'Reading the space';
  const entities = result === undefined ? [] : entitiesIn(result);
  const counted = (n: number) => `Looked into the space ${n} times`;
  const base = { category: 'graph-read', merges: true, active, counted, detail: null };
  if (entities.length === 0) {
    return { ...base, done: searching ? 'Searched the space' : 'Read the space', entities };
  }
  const first = entities[0]!;
  return {
    ...base,
    done: entities.length === 1 && first.title
      ? `Read ${kindWord(first.kind, 1)} ${quote(first.title)}`
      : `Read ${entitySentence(entities)}`,
    entities: entities.map(({ id, kind }) => ({ id, kind })),
  };
}

/** `3 tasks, 1 doc` — largest bucket first, the unknown-kind bucket last, the
 *  same order the transcript's read line uses. */
export function entitySentence(entities: readonly { id: string; kind: string }[]): string {
  if (entities.length === 1) return article(kindWord(entities[0]!.kind, 1));
  const byKind = new Map<string, number>();
  for (const { kind } of entities) byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
  return [...byKind.entries()]
    .sort(([ak, an], [bk, bn]) => {
      if ((ak === 'entity') !== (bk === 'entity')) return ak === 'entity' ? 1 : -1;
      return bn - an || ak.localeCompare(bk);
    })
    .map(([kind, n]) => `${n} ${kindWord(kind, n)}`)
    .join(', ');
}

/**
 * Distinct entities in a result, cached on the result's identity: a streaming
 * turn re-renders on every delta, and re-walking every settled read each time
 * is work for nothing. The stored content object survives re-projection.
 */
const ENTITY_CACHE = new WeakMap<object, readonly { id: string; kind: string; title: string | null }[]>();

function entitiesIn(result: unknown): readonly { id: string; kind: string; title: string | null }[] {
  const key = typeof result === 'object' && result !== null ? result : null;
  const cached = key ? ENTITY_CACHE.get(key) : undefined;
  if (cached) return cached;
  const seen = new Set<string>();
  const out: { id: string; kind: string; title: string | null }[] = [];
  walkPayload(
    result,
    {
      onEntityObject: (id, fields) => {
        if (seen.has(id)) return;
        seen.add(id);
        out.push({ id, kind: fields.kind ?? 'entity', title: fields.title ?? null });
      },
    },
    { maxNodes: 20000, maxDepth: 8 },
  );
  if (key) ENTITY_CACHE.set(key, out);
  return out;
}

function kindHint(args: unknown): string | null {
  const a = record(args);
  for (const bag of [record(a?.query), record(a?.params), record(a?.body)]) {
    const kind = str(bag?.kind);
    if (kind) return kind;
  }
  return null;
}

/* ── direct tools ─────────────────────────────────────────────────────── */

function directDetail(known: Phrase, args: unknown): string | null {
  const a = record(args);
  if (!a) return null;
  switch (known) {
    case CODE_SEARCH:
      return quoted(clipOrNull(str(a.pattern) ?? str(a.query), 48));
    case DELEGATE:
    case COMMAND:
      // The agent's OWN one-line description of the command. Never the
      // command itself: a shell line can carry a token, and it is a payload.
      return clipOrNull(str(a.description), 80);
    case WEB_FETCH:
      return host(str(a.url));
    case WEB_SEARCH:
    case SPACE_SEARCH:
      return quoted(clipOrNull(str(a.query), 60));
    case SKILL:
      return clipOrNull(str(a.skill) ?? str(a.name), 48);
    default:
      return null;
  }
}

/* ── small readers ────────────────────────────────────────────────────── */

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

function quoted(value: string | null): string | null {
  return value ? quote(value) : null;
}

/** D14: curly quotes, titles cut at 60 with `…`. */
function quote(title: string): string {
  return `“${clip(title, 60)}”`;
}

/** The title of the entity a result carries — the one named `id` when given,
 *  else the first. Null when the result names none. */
function titleIn(result: unknown, id?: string): string | null {
  if (result === undefined) return null;
  const entities = entitiesIn(result);
  const hit = id ? entities.find((e) => e.id === id) : entities[0];
  return hit?.title ?? null;
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function clipOrNull(value: string | null, max: number): string | null {
  return value ? clip(value, max) : null;
}

function basename(path: string | null): string | null {
  if (!path) return null;
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? clip(parts[parts.length - 1]!, 60) : null;
}

function host(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

/** The first human-readable text in a result: a string, a `{type:'text'}`
 *  block, a JSON error envelope's message. Bounded depth; never throws. */
function firstText(value: unknown, depth: number): string | null {
  if (depth > 4) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = firstText(JSON.parse(trimmed) as unknown, depth + 1);
        if (parsed) return parsed;
      } catch {
        /* not JSON — the string is the message */
      }
    }
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = firstText(item, depth + 1);
      if (text) return text;
    }
    return null;
  }
  const r = record(value);
  if (!r) return null;
  const error = r.error;
  if (typeof error === 'string' && error.trim()) return error.trim();
  const nested = record(error);
  if (nested && typeof nested.message === 'string' && nested.message.trim()) return nested.message.trim();
  for (const key of ['message', 'text'] as const) {
    const v = r[key];
    if (typeof v === 'string' && v.trim()) return firstText(v, depth + 1);
  }
  return null;
}
