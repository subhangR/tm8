/**
 * Five hierarchical graph tools, not one tool per catalog operation.
 *
 * Calling a group with no `operation` returns its next-level operation
 * directory and request templates. Only the selected directory enters the
 * model's context. Calls then dispatch by catalog operation name through the
 * same HTTP facade as every other client.
 */
import { randomUUID } from 'node:crypto';
import { getOperation, OPERATIONS, type ChatMode, type OperationName } from '@tm8/contract';
import {
  CatalogHttpError,
  type CatalogInvokeOptions,
  type CatalogTransport,
  type QueryValue,
} from './catalog-client.js';
import {
  callDirectTool,
  DIRECT_TOOLS,
  DirectToolError,
  isDirectTool,
  type DirectToolContext,
} from './direct-tools.js';
import { DIRECT_TOOL_NAMES, parseChatMode, toolPermission } from './modes.js';
import { humanOnlyLinkRefusal, isSpaceLinkOperation, linkSafe } from './space-links.js';

export const GRAPH_TOOL_NAMES = [
  'tm8_overview',
  'tm8_read',
  'tm8_act',
  'tm8_delegate',
  'tm8_messages',
] as const;

export const MCP_TOOL_NAMES = [...GRAPH_TOOL_NAMES, ...DIRECT_TOOL_NAMES] as const;

export type Tm8McpToolName = (typeof MCP_TOOL_NAMES)[number];

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

/**
 * An MCP content block. Text is the ordinary case; `image` exists for the one
 * thing text cannot carry — a screenshot a model is meant to LOOK at.
 */
export type McpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export interface McpToolResult {
  content: McpContentBlock[];
  structuredContent: Record<string, unknown>;
  isError?: boolean;
}

interface OperationGuide {
  operation: OperationName;
  summary: string;
  request: {
    params?: Record<string, string>;
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  };
}

const READ_GUIDES = [
  guide('entities.context', 'Bounded orientation read (tm8.entity-context.v2: the narrow per-kind default). '
    + 'Every omitted[]/notLoaded[] entry carries an expandOp: pass it back as {"expandOp": …} to read the rest. '
    + 'query.schema "v1" returns the previous shape.', {
    params: { id: '<entity-id>' },
  }),
  guide('entities.get', 'Read one entity in full.', { params: { id: '<entity-id>' } }),
  guide('entities.feed', 'Page the merged message and activity timeline for an entity.', {
    params: { id: '<entity-id>' }, query: { limit: '50' },
  }),
  guide('entities.children', 'Page direct children.', { params: { id: '<entity-id>' }, query: { limit: '50' } }),
  guide('entities.hierarchy', 'Read ancestors/descendants around an entity.', { params: { id: '<entity-id>' } }),
  guide('entities.connections', 'Read typed graph connections.', { params: { id: '<entity-id>' }, query: { limit: '50' } }),
  guide('entities.versions', 'Read version history.', { params: { id: '<entity-id>' }, query: { limit: '50' } }),
  /* Search (docs/features/search/DESIGN.md §13.2). The template carries only
     what every call needs: a filter shown there would be copied into calls
     that did not mean it, so the optional keys are described, never templated.
     The lists are ONE comma-separated string because this door refuses a
     repeated key, which is what an array becomes on the way out. */
  guide('search.query', 'Find entities by words: ranked search over the titles, bodies, messages and memories of one Space, best first, '
    + 'each hit with its id, kind, score and a snippet of what matched. q takes words, "quoted phrases", -excluded words and identifiers '
    + '(an entity id, file path, commit hash or #issue number), and tolerates typos. Optional query keys include kinds, status and labels '
    + '(each ONE comma-separated string such as "task,doc", never an array), within (an entity id: search under it), limit (default 8, at most 50), '
    + 'snippetChars, totalBytes, and cursor (the returned nextCursor, sent with the same q and filters). '
    + 'An empty items list can mean "not indexed yet": when index.pending is above 0, or with the warning index_incomplete.', {
    query: { spaceId: '<space-id>', q: '<words>', limit: '8' },
  }),
  guide('collections.query', 'Find entities by space, kind, status, assignee, hierarchy or edge. '
    + "Work sessions are a kind too: kinds ['work_session'] with filters.sessionStatus (the process: spawning, "
    + 'running, idle, exited, failed), filters.sessionOutcome (the work: open, completed, stopped) and '
    + 'filters.launchedBy [<chat-or-session-id>] (who launched them). session_list is that query, typed. '
    + 'status and priority are task filters: pairing either with sessionStatus is refused.', {
    body: { spaceId: '<space-id>', kinds: ['task'], filters: { status: ['working'] }, limit: 50 },
  }),
  guide('graph.query', 'Traverse the entity graph from a focus.', {
    body: { spaceId: '<space-id>', focusId: '<entity-id>', hops: 2, limit: 100 },
  }),
  guide('edges.list', 'Page edges with source, target and type filters.', { query: { limit: '50' } }),
  guide('edgeTypes.list', 'Read the registered graph relationship vocabulary.', {}),
  guide('attentionRequests.list', 'Read open human-attention requests.', { query: { limit: '50' } }),
  guide('inbox.list', 'Read the requesting human/persona inbox.', { query: { unread: 'true', limit: '50' } }),
  guide('actions.list', 'Discover currently allowed actions for an entity, most relevant first, as tm8.actions.v2 rows (page with limit and the returned nextCursor).', {
    query: { contextEntityId: '<entity-id>', limit: '20' },
  }),
  guide('forms.responses.get', 'Read one form response: its answers, the questions as answered, and delivery status per target.', {
    params: { responseId: '<response-id>' },
  }),
  guide('forms.responses.list', 'Page a form\'s current submitted responses, newest first.', {
    params: { formId: '<form-id>' }, query: { limit: '50' },
  }),
  guide('forms.responses.mine', 'Page every response the caller has submitted in a space.', {
    query: { spaceId: '<space-id>', limit: '50' },
  }),
  guide('forms.pendingForSessions', 'The open forms each session is waiting on the caller to answer, and its queued answers.', {
    query: { spaceId: '<space-id>', sessionIds: '<work-session-id>,<work-session-id>' },
  }),
  guide('events.poll', 'Page durable space events after a sequence.', {
    params: { spaceId: '<space-id>' }, query: { since: '0', limit: '50' },
  }),
  /* Space links (W6/W7): reads open to every home member, agents included.
     Without them a model cannot tell which Spaces this one links to — the
     space_link entity deliberately carries no row facts. Results are scrubbed
     (space-links.ts); every link write stays human-only and off this surface. */
  guide('spaceLinks.list', 'List this Space\'s links to other Spaces: link id, targetSpaceId, targetSpaceName '
    + '(null unless you, or the human you act for while signed in on the link, are a member of the target), and your own row '
    + '(mine.status signed_in|signed_out|left|unreachable, alias, expiresAt, allowSpawn). '
    + 'Adding or signing in to a link is human-only.', {
    params: { spaceId: '<home-space-id>' },
  }),
  guide('spaceLinks.audit', 'Page the calls made through one link from this Space (your own rows; every row for a home admin).', {
    params: { linkId: '<link-id>' }, query: { limit: '50' },
  }),
  /* Tools (Tools v2 PR-E, design doc 01a182cb §5): the Space's runnable
     scripts. A model that could reach them only through the CLI never learned
     they existed; these rows are the MCP half of discoverability. Every read
     is open to a member who can read the tool. The two secret rows
     (tools.secrets.bind/unbind) are human-only by catalog flag and are
     deliberately NOT curated: an agent never handles a secret value. */
  guide('tools.list', 'List this Space\'s tools (runnable bash or python scripts): id, definition (name, runtime, inputs, help), version, config and secret bindings (key hints, never a value). '
    + 'query.words filters by a substring of name or description; page with limit and the returned nextCursor. The id is the toolId every other tools.* row takes.', {
    params: { spaceId: '<space-id>' }, query: { limit: '50' },
  }),
  guide('tools.get', 'Read one tool in full: definition (name, description, runtime, source, inputs, help, tm8Access, timeoutSeconds), version, sourceSha256, config and secret bindings (key hints only, never a value).', {
    params: { toolId: '<tool-id>' },
  }),
  guide('tools.help', 'Read a tool\'s usage before running it: description, help, runtime, tm8Access, timeout and every declared input with its type, flag, env name, whether it is configured and the configured value (a secret shows configured only). Its version is the expectedVersion to pass tools.run.', {
    params: { toolId: '<tool-id>' },
  }),
  guide('tools.runs.list', 'Page a tool\'s recorded runs: id (the run\'s sessionId), state, exitCode, startedAt, exitedAt, toolVersion and invoker.', {
    params: { toolId: '<tool-id>' }, query: { limit: '50' },
  }),
  guide('tools.runs.get', 'Read one run by the sessionId tools.run returned: state running|exited|timed_out|killed, exitCode, startedAt, exitedAt, the inputs it ran with (a secret as a reference) and the redacted outputTail (last 64 KiB) once it has settled.', {
    params: { sessionId: '<run-session-id>' },
  }),
] as const satisfies readonly OperationGuide[];

/**
 * How to retry a tools.* command safely (task 01a187b7). A body without a
 * clientMutationId gets a fresh one per call (REQUIRES_MUTATION_ID, in
 * `invokeOptions`), so only an id the caller keeps makes a retry a replay of the
 * first call. Each row ends this sentence with what a blind retry does.
 */
export const TOOLS_RETRY_RULE = 'Put your own clientMutationId in the body (any unique string, e.g. a new UUID for each call you intend), '
  + 'and to retry this call (a timeout, a lost answer) send the identical body again: the retry returns the first call\'s result instead of acting twice. '
  + 'Left out, every call gets a fresh one';

const ACT_GUIDES = [
  /* `parentId` is advertised DELIBERATELY, and its absence was a real defect.
     The field has always been accepted (`CreateEntityInput`), but a template
     that never showed it is a field the model never sets — so every entity a
     conversation created landed flat at the root, and every surface that draws
     hierarchy from creates (the chat ledger's tree, its scope picker) had
     nothing to draw. A capability the schema has and the guide hides does not
     exist in practice.
     Hierarchy is homogeneous — a parent and its direct children share one kind
     and one Space — so the summary says so rather than letting a model discover
     it by rejection. */
  guide('entities.create', 'Create a graph entity (including a task). Choose parentId from what the entity is about: an existing entity of the SAME kind it is part of (a subtask under the task it breaks down, a sub-doc under the doc it details, a child story), or none when it is part of nothing — a parent and its direct children share one kind and one Space. A cross-kind link is an edge, never a parent: a doc made for a task stays a root and the task gets a `produces` edge. Add header {whenToUse: when a later session should open it, not its title; summary: what it holds} to a doc, artifact, drawing, task or collection someone may need later.', {
    body: {
      spaceId: '<space-id>', kind: 'task', title: '<title>', parentId: '<optional-parent-id>', content: {},
      header: { whenToUse: '<when a later session should open it>', summary: '<what it holds>' },
    },
  }),
  guide('entities.patch', 'Patch an entity under an expected-version guard.', {
    params: { id: '<entity-id>' }, body: { expectedVersion: 1, title: '<title>' },
  }),
  guide('entities.move', 'Move an entity in its hierarchy.', {
    params: { id: '<entity-id>' }, body: { parentId: '<parent-id-or-null>', position: 0, expectedVersion: 1 },
  }),
  guide('entities.delete', 'Soft-delete an entity; it remains recoverable through restore.', {
    params: { id: '<entity-id>' }, body: { clientMutationId: '<optional-id>' },
  }),
  guide('entities.restore', 'Restore a soft-deleted entity.', {
    params: { id: '<entity-id>' }, body: { clientMutationId: '<optional-id>' },
  }),
  guide('entities.react', 'Set or clear like/dislike/star.', {
    params: { id: '<entity-id>' }, body: { reaction: 'star', enabled: true },
  }),
  guide('entities.points.add', 'Grant or award points with an audit reason.', {
    params: { id: '<entity-id>' }, body: { amount: 1, reason: 'grant' },
  }),
  guide('entities.commands.work', 'Move a task to an allowed work status. Changes only the status; claim: true also records you as working_on it (note/startedAt need the claim).', {
    params: { id: '<task-id>' }, body: { status: 'working', claim: true, note: '<optional-note>' },
  }),
  guide('entities.commands.complete', 'Complete a task at its current version; unticked acceptance criteria refuse it (tick them with entities.commands.tick).', {
    params: { id: '<task-id>' }, body: { expectedVersion: 1, completerIds: ['<actor-id>'] },
  }),
  guide('entities.header.set', 'Write an entity\'s selection header; the whole header is replaced. whenToUse: the situation in which a later session should open it, one sentence, shown whole to every later agent ("Open when changing how balances are rounded", not "Rounding policy doc"; aim ≤ 400 chars, past it the write warns header_long); summary: what it holds (≤ 600); keywords optional (≤ 12 × ≤ 40). Every field optional, nothing refused for length. expectedVersion, if given, is the HEADER\'s version (0 = none yet), never the entity\'s.', {
    params: { id: '<entity-id>' }, body: { whenToUse: '<when to pick it>', summary: '<what it is>' },
  }),
  guide('entities.header.clear', 'Remove an entity\'s authored selection header at its header version; it falls back to the derived one. expectedVersion is optional.', {
    params: { id: '<entity-id>' }, body: {},
  }),
  guide('entities.commands.tick', 'Tick (done:false unticks) acceptance criteria by id, each as it is met; the Server merges them into the stored list. When none are left open the receipt\'s `next` names the step (complete the task).', {
    params: { id: '<task-id>' }, body: { expectedVersion: 1, criterionIds: ['<criterion-id>'] },
  }),
  guide('entities.commands.pull', 'Pull a task under a pinned-version guard.', {
    params: { id: '<task-id>' }, body: { pinnedVersion: 1 },
  }),
  guide('entities.commands.linkPr', 'Link a pull request URL to a task.', {
    params: { id: '<task-id>' }, body: { url: 'https://github.com/org/repo/pull/1' },
  }),
  guide('entities.commands.linkCommit', 'Link a commit URL to a task.', {
    params: { id: '<task-id>' }, body: { url: 'https://github.com/org/repo/commit/sha' },
  }),
  guide('edges.create', 'Create a typed graph relationship.', {
    body: { srcId: '<source-id>', dstId: '<target-id>', type: 'relates_to', props: {} },
  }),
  guide('edges.patch', 'Replace an edge property bag.', {
    params: { edgeId: '<edge-id>' }, body: { props: {} },
  }),
  guide('edges.delete', 'Delete a graph relationship, not either endpoint.', {
    params: { edgeId: '<edge-id>' }, body: { clientMutationId: '<optional-id>' },
  }),
  guide('placements.apply', 'Apply an attach/assign/depend/subtask/embed/reparent intent.', {
    body: { sourceId: '<source-id>', targetId: '<target-id>', intent: 'attach' },
  }),
  guide('attentionRequests.create', 'Raise a bounded human-attention request.', {
    params: { entityId: '<entity-id>' }, body: { reason: '<reason>', points: 50 },
  }),
  guide('attentionRequests.resolveEntity', 'Resolve every pending attention request on an entity.', {
    params: { entityId: '<entity-id>' }, body: { resolutionNote: '<optional-note>' },
  }),
  /* Forms (FORMS-DESIGN §9): ask a human instead of asking in prose. The
     form_create direct tool is the typed way in; this row is how a model
     finds the operation at all, and the lifecycle and delivery rows are the
     verbs actions.list advertises on a form. */
  guide('forms.create', 'Ask a human a question with a form (prefer the form_create tool: it checks the spec first). '
    + 'Agents create it open; each answer comes back to the requesting session as a form_response turn.', {
    body: {
      spaceId: '<space-id>', title: '<title>',
      questions: [{ key: 'pick', type: 'single_choice', title: '<question>',
        config: { options: [{ value: 'a', label: 'A', recommended: true }, { value: 'b', label: 'B' }] } }],
    },
  }),
  guide('forms.update', 'Change a form\'s title, description, settings or sections, under the FORM\'s version.', {
    params: { formId: '<form-id>' }, body: { expectedVersion: 1, title: '<title>' },
  }),
  guide('forms.questions.add', 'Add a question (before the first submitted response freezes the structure).', {
    params: { formId: '<form-id>' },
    body: { expectedVersion: 1, question: { key: 'why', type: 'long_text', title: '<question>' }, after: '<optional-key>' },
  }),
  guide('forms.questions.update', 'Change one question (partial), under the FORM\'s version.', {
    params: { formId: '<form-id>', questionKey: '<key>' }, body: { expectedVersion: 1, title: '<question>' },
  }),
  guide('forms.questions.remove', 'Remove one question, under the FORM\'s version.', {
    params: { formId: '<form-id>', questionKey: '<key>' }, body: { expectedVersion: 1 },
  }),
  guide('forms.questions.move', 'Move one question after another (after: null moves it first).', {
    params: { formId: '<form-id>', questionKey: '<key>' }, body: { expectedVersion: 1, after: '<key-or-null>' },
  }),
  guide('forms.transition', 'Open, close, reopen (to: open) or cancel a form, under the FORM\'s version.', {
    params: { formId: '<form-id>' }, body: { expectedVersion: 1, to: 'closed' },
  }),
  guide('forms.responses.submit', 'Submit the caller\'s answers to an open form (the respondent side).', {
    params: { formId: '<form-id>' }, body: { answers: { pick: { value: 'a' } } },
  }),
  guide('forms.responses.save', 'Save the caller\'s draft answers (partial answers are fine).', {
    params: { formId: '<form-id>' }, body: { answers: { pick: { value: 'a' } } },
  }),
  guide('forms.responses.discard', 'Discard the caller\'s own draft on a form.', {
    params: { formId: '<form-id>' }, body: {},
  }),
  guide('forms.responses.redeliver', 'Send a CANCELLED delivery to a new session (to: new_session), or resume the '
    + 'session a queued one waits for (to: resume).', {
    params: { responseId: '<response-id>' }, body: { to: 'new_session' },
  }),
  guide('collections.addItem', 'Add or reposition an entity in a collection, a story or a craft (a craft\'s members are its ordered pages; position orders them). In a product craft, body.role says what the page is for: brief, prototype, solution, architecture, infrastructure, plan, tests or runbook, one page each; a person approves pages by role and version.', {
    params: { id: '<collection-id>' }, body: { entityId: '<entity-id>' },
  }),
  guide('collections.removeItem', 'Remove membership of a collection, story or craft without deleting the entity.', {
    params: { id: '<collection-id>', entityId: '<entity-id>' }, body: {},
  }),
  /* Tools (Tools v2 PR-E, design doc 01a182cb §5, §7). Every row is a
     ledgered command (REQUIRES_MUTATION_ID fills clientMutationId). tools.run
     answers at once with a sessionId and the script settles in its own
     session, so the row says where the result is (tools.runs.get) rather than
     letting a model wait on the call. Secrets: a secret input is BOUND by a
     human (`tm8 tool secret set`; tools.secrets.bind/unbind are human-only and
     off this surface) and used by leaving its slot out of inputs, so a model
     never passes a secret value as a literal and no template shows one. The
     one example tool (url-check, input target) runs through the five rows. */
  guide('tools.run', 'Run a tool. Returns at once with {sessionId, toolVersion, sourceSha256, keepOpen, reused}; the script runs in its own session, so read tools.runs.get with that sessionId for state (running|exited|timed_out|killed), exitCode and outputTail once it settles. '
    + 'inputs: the tool\'s declared non-secret inputs by name (tools.help lists them with types and configured values; a configured one may be left out). expectedVersion: the version tools.help or tools.get showed, so a source change since refuses the run. keepOpen false ends the session when the script exits. '
    + 'Never pass a secret value as a literal input or in any other field: a secret is bound by a human with `tm8 tool secret set <tool> <input> --value-stdin` (tools.secrets.* are human-only) and is used by leaving its slot out. '
    + `${TOOLS_RETRY_RULE}, so a blind retry runs the script again.`, {
    params: { toolId: '<tool-id>' }, body: { expectedVersion: 1, inputs: { '<input-name>': '<value>' }, keepOpen: false },
  }),
  guide('tools.create', 'Create a tool: a versioned bash or python script with declared, typed inputs. definition.name is its CLI handle (^[a-z][a-z0-9-]{1,62}$, unique in the Space); each input declares type string|path|int|number|bool|enum|json|secret with required, description, flag and env (a secret input declares a SLOT only: a human binds its value later, never put one in the definition or source); tm8Access none|read|write is the run-scoped tm8 token; timeoutSeconds bounds a run. '
    + 'Then write its selection header with entities.header.set (whenToUse, summary) so later agents find it in their context index. '
    + `${TOOLS_RETRY_RULE}, so a blind retry is refused as a name already taken although the first call created the tool.`, {
    params: { spaceId: '<space-id>' },
    body: {
      definition: {
        name: 'url-check', description: 'Checks that a URL answers 2xx', help: 'Pass --target <url>; exits 0 when the URL answers 2xx.',
        runtime: 'bash', source: 'curl -fsS -o /dev/null "$TARGET"',
        inputs: [{ name: 'target', type: 'string', required: true, description: 'URL to check' }],
        tm8Access: 'none', timeoutSeconds: 60,
      },
    },
  }),
  guide('tools.update', 'Replace a tool\'s whole definition under its entity version (tools.get). A source, runtime or inputs change bumps the execution version every later run pins; config and secret bindings of inputs that still exist are kept. '
    + `${TOOLS_RETRY_RULE}, so a blind retry is refused as a version conflict although the first call applied.`, {
    params: { toolId: '<tool-id>' },
    body: {
      expectedVersion: 1,
      definition: {
        name: 'url-check', description: 'Checks that a URL answers 2xx', help: 'Pass --target <url>; exits 0 when the URL answers 2xx.',
        runtime: 'bash', source: 'curl -fsS -o /dev/null "$TARGET"',
        inputs: [{ name: 'target', type: 'string', required: true, description: 'URL to check' }],
        tm8Access: 'none', timeoutSeconds: 60,
      },
    },
  }),
  guide('tools.config.set', 'Set a declared non-secret input\'s configured value (what a run uses when it leaves the input out), under the tool\'s version; inputName is one of the tool\'s declared inputs (tools.help). Not for secrets: a secret is bound by a human (tm8 tool secret set), never stored here.', {
    params: { toolId: '<tool-id>' }, body: { expectedVersion: 1, inputName: 'target', value: 'https://example.com' },
  }),
  guide('tools.config.unset', 'Remove a configured input value, under the tool\'s version.', {
    params: { toolId: '<tool-id>' }, body: { expectedVersion: 1, inputName: 'target' },
  }),
] as const satisfies readonly OperationGuide[];

/**
 * Containers (TM8-CONTAINERS-DESIGN §14.1). Guide rows, not direct tools,
 * because these are called once per decision rather than in a loop — a
 * template is the right shape for "start this machine", and a typed result is
 * the right shape only for the three the agent calls repeatedly.
 *
 * `containers.run` appears BOTH here and as the direct tool `container_run`,
 * and §14.1 asks for both deliberately: the guide is how a model discovers the
 * operation exists at all, the direct tool is how it calls it in a loop and
 * gets `exitCode` as a number rather than a blob to re-parse. The summary here
 * says so, rather than leaving a model to find out by trying both.
 *
 * Fifteen of the twenty-five containers.* operations answer an honest 501 in
 * P0. That is deliberately NOT narrated in these summaries: what a node can
 * actually serve is measured at call time and reported by the error, and a
 * summary that said "not yet" would be a roadmap that rots.
 */
const CONTAINER_GUIDES = [
  guide('containers.create', 'Create a machine an agent can run in or drive, and start it. The birth verb — entities.create refuses the container kind.', {
    body: { spaceId: '<space-id>', profile: 'shell', title: '<title>', clientMutationId: '<optional-id>' },
  }),
  guide('containers.start', 'Start a stopped machine, under a version guard.', {
    params: { containerId: '<container-id>' }, body: { expectedVersion: 1 },
  }),
  guide('containers.stop', 'Stop a running or paused machine, keeping its record.', {
    params: { containerId: '<container-id>' }, body: { expectedVersion: 1 },
  }),
  guide('containers.destroy', 'Destroy a machine and its runtime object, under a version guard.', {
    params: { containerId: '<container-id>' }, body: { expectedVersion: 1, force: false },
  }),
  guide('containers.run', 'Run one command inside a machine. Prefer the container_run tool when looping: it returns a typed exitCode, stdout and stderr.', {
    params: { containerId: '<container-id>' }, body: { argv: ['<command>', '<arg>'], cwd: '<optional-path>' },
  }),
  guide('containers.policy.set', 'Set a machine\'s egress preset and allowlist, under a version guard.', {
    params: { containerId: '<container-id>' }, body: { expectedVersion: 1, network: { preset: 'locked', allow: ['<hostname>'] } },
  }),
  guide('containers.expose', 'Publish a machine\'s port through the node\'s reverse proxy.', {
    params: { containerId: '<container-id>' }, body: { expectedVersion: 1, port: 8080, share: 'space' },
  }),
  guide('containers.snapshot', 'Capture a machine\'s disk as a reusable image.', {
    params: { containerId: '<container-id>' }, body: { expectedVersion: 1, name: '<name>' },
  }),
  guide('containers.fork', 'Create a new machine from this one\'s snapshot. No version guard — a fork reads the source.', {
    params: { containerId: '<container-id>' }, body: { title: '<title>' },
  }),
] as const satisfies readonly OperationGuide[];

/* `mode: 'coordinated-worker'` is the TEMPLATE value, and that is the whole
   point of this guide (176/Wave 2).

   A worker spawned `mode: 'worker'` has no coordinator and no return address:
   it does its work and exits, and whatever it learned dies with its transcript.
   `coordinated-worker` is what makes `resolveCoordinatorSessionId` resolve a
   coordinator at all (`execution/src/spawn/manifest.ts`) — with any other mode
   it returns null and the launched prompt carries no `<coordination>` block.

   The coordinator it resolves is `parentSessionId`, which THIS caller does not
   have to supply and should not: `execution.spawn` defaults it to the calling
   chat's own id, read off the bearer's session row rather than from this body.
   So the two halves — a chat that can be a parent (178) and a mode that makes
   the parent a return address — are what turn a dispatched worker's completion
   report into a turn in this chat instead of an inert stored message.

   A guide that showed `mode: 'worker'` therefore advertised the one value that
   silently discards the result.

   THE WORDS THE MODEL READS SAY "COORDINATOR" AND "LAUNCHER", NEVER "PARENT".
   `parentSessionId` is the field's name and stays, but the worker is not a
   child of the chat in the graph: the lineage is a `launched_by` edge and the
   worker's `parentId` is untouched. A summary that said "parented on the chat"
   sent the reader to `entities.children`, which shows nothing, where the CLI
   (`tm8 help session`) already says launcher. `session_list` is the read. */
const DELEGATE_GUIDES = [
  guide('execution.dispatch', 'Route an entity to the resident dispatcher; it chooses the teammate.', {
    body: { spaceId: '<space-id>', subjectId: '<entity-id>', note: '<optional-steer>' },
  }),
  guide(
    'execution.spawn',
    'Start a durable worker session with an explicitly chosen teammate. '
      + "Use mode 'coordinated-worker' so the worker is told a coordinator is waiting and reports back "
      + 'when it finishes or blocks. Leave parentSessionId out: it defaults to THIS chat, so this chat is '
      + "the worker's coordinator and its report arrives here as a turn. This chat is also recorded as its "
      + 'launcher, which is an edge and not a parent: session_list {"mine":true} lists the workers this '
      + "chat launched, entities.children does not. Any other mode ('worker') gives "
      + 'the worker no return address and its result is lost when it exits.',
    {
      body: {
        spaceId: '<space-id>',
        teamMemberId: '<team-member-id>',
        taskIds: ['<task-id>'],
        mode: 'coordinated-worker',
      },
    },
  ),
  guide('execution.terminate', 'Close a worker session. While its work is open say outcome stop (abandon) or complete. Chats are not terminated this way.', {
    params: { id: '<work-session-id>' }, body: { force: false, outcome: 'stop' },
  }),
  guide('execution.complete', 'Mark a session\'s work completed: its claims must be done, in review, blocked or released, and its latest message on the anchor is the receipt. '
    + 'Completing also closes the session\'s process (exited), so post anything still unsaid first. It stays open '
    + 'when body closeProcess is false, or while sessions it launched are still live. execution.resume reopens it.', {
    params: { id: '<work-session-id>' }, body: {},
  }),
  guide('execution.resume', 'Resume an exited worker with its provider-native conversation.', {
    params: { id: '<work-session-id>' }, body: {},
  }),
] as const satisfies readonly OperationGuide[];

/* AN AGENT'S ADDRESS IS ITS OWN ENTITY ID, and until 176 only half of that
   sentence was true. A work session has always been reachable by anchoring a
   message on its id; a chat was a message thread with no id to anchor on, so
   nothing could address one. Now a chat is an entity and the two are symmetric,
   which is worth saying in the guide rather than leaving a model to discover it
   — `<anchor-id>` alone reads as "some entity", and a model that reads it that
   way posts its report onto the task and nobody wakes. */
const MESSAGE_GUIDES = [
  guide('messages.list', 'Page thread roots or replies anchored to an entity — a task, a work session, or a chat.', {
    params: { anchorId: '<anchor-id: entity, work-session or chat id>' }, query: { limit: '50' },
  }),
  guide(
    'messages.post',
    'Post a durable message or direct threaded reply as the selected teammate. '
      + "An agent's address IS its entity id: anchor on a work session's id to reach that session, "
      + "and on a chat's id to reach that chat — a chat you are answering, or the chat that spawned you. "
      + 'Either one wakes its recipient; anchoring on a task or a document only stores the message.',
    {
      body: {
        anchorIds: ['<anchor-id: entity, work-session or chat id>'],
        body: '<message>',
        parentMessageId: '<optional-parent-message-id>',
      },
    },
  ),
  guide('messages.delivery.get', 'Read storage/delivery settlement for a posted message, including any chat turn it queued.', {
    params: { messageId: '<message-id>' },
  }),
] as const satisfies readonly OperationGuide[];

/**
 * Loops (design 01a182d4 §8): scheduled work as its own `loops.*` surface,
 * reads in `tm8_read` and commands in `tm8_act`. The server owns every next
 * run, so these summaries teach the schedule grammar, the timezone and what
 * each action does — that is the only text a model sees — and send a model
 * to `loops.schedule.preview` before it writes a schedule.
 */
const LOOP_READ_GUIDES = [
  guide('loops.list', 'List a Space\'s loops (recurring scheduled work): each row has the definition, the server\'s '
    + 'schedule summary and the state (enabled, pausedUntil, nextRunAt, lastRunAt, lastError). Narrow with query '
    + 'enabled=true|false, action=spawn|dispatch|tool, or words (matched as text in the title and the prompt).', {
    params: { spaceId: '<space-id>' }, query: { limit: '50' },
  }),
  guide('loops.get', 'Read one loop: its definition (schedule, timezone, action, teammate or tool, prompt, spawn config, '
    + 'concurrency, max runtime, retry), the server\'s preview with the next runs, its state, a runs summary and your '
    + 'capabilities. Its version guards every change.', {
    params: { loopId: '<loop-id>' },
  }),
  guide('loops.runs.list', 'Page a loop\'s runs, newest first: one per firing (by schedule or Run now) with status '
    + 'running|completed|failed|skipped|stopped|timed_out, the task and session it made, its duration and error.', {
    params: { loopId: '<loop-id>' }, query: { limit: '20' },
  }),
  guide('loops.runs.get', 'Read one run: status, trigger, attempt, the task and session it made, its output tail and usage.', {
    params: { runId: '<run-id>' },
  }),
  guide('loops.schedule.preview', 'Check a schedule before writing it; nothing is stored. The server answers valid, the '
    + 'problem, a summary in words and the next instants. Grammar: "every <n>m|h|d" (zone-free), or a five-field cron '
    + '"minute hour day-of-month month day-of-week" read in timezone (an IANA name such as Europe/London; default UTC).', {
    params: { spaceId: '<space-id>' }, body: { schedule: '0 9 * * 1-5', timezone: 'Europe/London', count: 5 },
  }),
] as const satisfies readonly OperationGuide[];

const LOOP_ACT_GUIDES = [
  guide('loops.create', 'Schedule recurring work. action spawn: a teammate (teamMemberId) runs each firing as a new '
    + 'session; dispatch: the Dispatcher picks who; tool: run toolId with toolInputs, as the persona teamMemberId when '
    + 'the tool reaches tm8. schedule is "every <n>m|h|d" or a five-field cron read in timezone (IANA, default UTC); '
    + 'the server computes every next run. prompt is what each firing is told, subjectId what it is about; concurrency '
    + 'skip|queue, maxRuntimeSeconds 60-86400, retry {attempts 0-5, delaySeconds 30-3600} (retries cover a refused '
    + 'launch only). Preview the schedule first. Until loops PR3 ships, a tool loop is refused at every firing and a '
    + 'spawn carries only config.model, agentTool and accessMode.', {
    params: { spaceId: '<space-id>' },
    body: {
      definition: {
        title: '<title>', schedule: '0 9 * * 1-5', timezone: 'Europe/London', action: 'spawn',
        teamMemberId: '<team-member-id>', prompt: '<what each firing should do>',
      },
      enabled: true,
    },
  }),
  guide('loops.update', 'Change a loop under its version, sending only the fields that change (config and toolInputs '
    + 'are replaced whole). A schedule or timezone change recomputes the next run from now. Every firing also moves '
    + 'the version, so a version_conflict on a busy loop usually means it just fired: read it again and retry.', {
    params: { loopId: '<loop-id>' }, body: { expectedVersion: 1, definition: { schedule: 'every 30m' } },
  }),
  guide('loops.enable', 'Enable a disabled loop under its version: the server counts its next run from now. A human '
    + 'enabling it from the UI or CLI arms it; an enable through MCP leaves it unarmed, running as the space\'s owner. '
    + 'On a loop already enabled it changes nothing.', {
    params: { loopId: '<loop-id>' }, body: { expectedVersion: 1 },
  }),
  guide('loops.disable', 'Disable a loop under its version: the schedule fires nothing until it is enabled again (Run now '
    + 'still can), and the definition is kept. A run already live keeps going until loops.runs.stop ends it.', {
    params: { loopId: '<loop-id>' }, body: { expectedVersion: 1 },
  }),
  guide('loops.pause', 'Hold a loop\'s firings until an instant (ISO-8601 with an offset, at most 365 days ahead); a '
    + 'deadline missed during the pause fires once when it ends.', {
    params: { loopId: '<loop-id>' }, body: { expectedVersion: 1, until: '2026-11-02T09:00:00Z' },
  }),
  guide('loops.resume', 'End a loop\'s pause now, under its version.', {
    params: { loopId: '<loop-id>' }, body: { expectedVersion: 1 },
  }),
  guide('loops.runNow', 'Fire a loop once, now, beside its schedule (its next run is untouched). It answers once the '
    + 'session has started, which can take minutes, with the run and the task and session it made. A run still live '
    + 'refuses it (409 conflict, loop_run_overlap) unless force is true. If the call fails as unavailable, the run may '
    + 'have started: read loops.runs.list first; retry only with the SAME clientMutationId (pass your own). Never force '
    + 'after a timeout. A 409 loop_run_overlap with details.launching true means the run is still launching (often '
    + 'after a timeout): re-send with the SAME clientMutationId to get its result, or read loops.runs.get; force starts '
    + 'a second run.', {
    params: { loopId: '<loop-id>' }, body: { force: false },
  }),
  guide('loops.runs.stop', 'Stop a running run: its session is stopped and the run settles as stopped.', {
    params: { runId: '<run-id>' }, body: {},
  }),
] as const satisfies readonly OperationGuide[];

const GROUPS = {
  tm8_read: [...READ_GUIDES, ...LOOP_READ_GUIDES],
  tm8_act: [...ACT_GUIDES, ...CONTAINER_GUIDES, ...LOOP_ACT_GUIDES],
  tm8_delegate: DELEGATE_GUIDES,
  tm8_messages: MESSAGE_GUIDES,
} as const;

export const MCP_MAPPED_OPERATIONS: readonly OperationName[] = [
  ...READ_GUIDES.map((item) => item.operation),
  ...ACT_GUIDES.map((item) => item.operation),
  ...CONTAINER_GUIDES.map((item) => item.operation),
  ...LOOP_READ_GUIDES.map((item) => item.operation),
  ...LOOP_ACT_GUIDES.map((item) => item.operation),
  ...DELEGATE_GUIDES.map((item) => item.operation),
  ...MESSAGE_GUIDES.map((item) => item.operation),
];

const GROUP_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    operation: {
      type: 'string',
      description: 'Omit to discover this group. Then copy one operation name from the returned directory.',
    },
    params: {
      type: 'object',
      description: 'Catalog path parameters such as {"id":"<uuid>"}.',
      additionalProperties: { type: 'string' },
    },
    query: {
      type: 'object',
      description: 'Query-string values. Arrays become repeated keys.',
      additionalProperties: {
        oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
      },
    },
    body: {
      type: 'object',
      description: 'Exact operation request body from the discovered template.',
      additionalProperties: true,
    },
    full: {
      type: 'boolean',
      description: 'Entity writes (create, patch, work, complete, tick, link-pr, link-commit) return a compact '
        + 'tm8.receipt.v1 by default. Pass true for the full command result instead.',
    },
    expandOp: {
      type: 'object',
      description: 'Instead of operation/params/query: an expandOp copied verbatim from an entities.context '
        + 'omitted[] or notLoaded[] entry, e.g. {"operation":"entities.context","params":{"id":"<uuid>","sections":["messages"],"cursor":"<c>"}}.',
      properties: {
        operation: { type: 'string' },
        params: { type: 'object', additionalProperties: true },
      },
      required: ['operation', 'params'],
      additionalProperties: false,
    },
  },
  additionalProperties: false,
};

export const TM8_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'tm8_overview',
    description: 'Open the tm8 graph-tool directory. Optionally search the curated next-level operations by intent.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Optional intent words, e.g. "find task" or "delegate work".' } },
      additionalProperties: false,
    },
    annotations: annotations(true, false, true),
  },
  {
    name: 'tm8_read',
    description: 'Read graph context. Call with {} first to receive the next-level read operations and request templates.',
    inputSchema: GROUP_SCHEMA,
    annotations: annotations(true, false, true),
  },
  {
    name: 'tm8_act',
    description: 'Mutate graph entities and relationships. Call with {} first for the allowed operations and exact templates.',
    inputSchema: GROUP_SCHEMA,
    annotations: annotations(false, true, false),
  },
  {
    name: 'tm8_delegate',
    description: 'Dispatch, spawn, resume, or stop durable worker sessions. Call with {} first for next-level schemas.',
    inputSchema: GROUP_SCHEMA,
    annotations: annotations(false, true, false),
  },
  {
    name: 'tm8_messages',
    description: 'Read or post durable anchored/threaded messages. Call with {} first for next-level schemas.',
    inputSchema: GROUP_SCHEMA,
    annotations: annotations(false, false, false),
  },
  ...DIRECT_TOOLS,
];

export class ToolInputError extends Error {
  readonly code = 'invalid_input';
  constructor(message: string) {
    super(message);
    this.name = 'ToolInputError';
  }
}

export interface Tm8ToolRouterOptions {
  mode?: ChatMode;
  projectRoot?: string;
  spaceId?: string;
  /**
   * The chat this MCP server runs inside (`TM8_CHAT_ID`, written into the
   * per-chat config by the server's launch-config resolver).
   *
   * It is NOT used to authorize anything — the server re-reads the same fact off
   * the bearer's own session row, which is the only copy that cannot be edited
   * by whoever can read this config file. It is here so the tool surface can
   * TELL the model its own address instead of leaving it to infer one from the
   * cwd or the config filename, both of which have been wrong before.
   */
  chatId?: string;
  fetchImpl?: typeof fetch;
  /** Provider-native equivalents omitted from MCP registration and calls. */
  hiddenTools?: readonly string[];
}

export class Tm8ToolRouter {
  private readonly mode: ChatMode;
  private readonly directContext: DirectToolContext;
  private readonly hiddenTools: ReadonlySet<string>;
  private readonly chatId: string | null;

  constructor(private readonly transport: CatalogTransport, options: Tm8ToolRouterOptions = {}) {
    this.mode = options.mode ?? parseChatMode(undefined);
    this.hiddenTools = new Set(options.hiddenTools ?? []);
    this.chatId = options.chatId?.trim() || null;
    this.directContext = {
      transport,
      ...(options.projectRoot ? { projectRoot: options.projectRoot } : {}),
      ...(options.spaceId ? { spaceId: options.spaceId } : {}),
      ...(this.chatId ? { chatId: this.chatId } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    };
  }

  listedTools(): readonly McpToolDefinition[] {
    return TM8_MCP_TOOLS.filter((tool) => (
      !this.hiddenTools.has(tool.name)
      && toolPermission(this.mode, tool.name) === 'allow'
    ));
  }

  async call(name: string, rawArguments: unknown): Promise<McpToolResult> {
    try {
      if (!(MCP_TOOL_NAMES as readonly string[]).includes(name)) {
        throw new ToolInputError(`unknown tm8 MCP tool: ${name}`);
      }
      if (this.hiddenTools.has(name)) {
        throw new ToolInputError(`${name} is replaced by a provider-native tool in this chat runtime`);
      }
      if (isDirectTool(name)) {
        enforcePermission(this.mode, name);
        const data = await callDirectTool(name, rawArguments, this.directContext);
        const reply = success(data);
        if (name === 'python_run' && (data.timedOut || data.exitCode !== 0)) {
          return { ...reply, isError: true };
        }
        return reply;
      }
      if (name === 'tm8_overview') {
        enforcePermission(this.mode, name);
        return success(overview(rawArguments, this.mode, this.hiddenTools, this.chatId));
      }
      if (!isGroupName(name)) throw new ToolInputError(`unknown tm8 MCP tool: ${name}`);
      const args = expandOpArguments(objectOf(rawArguments, 'tool arguments'));
      const operation = optionalString(args.operation, 'operation');
      const directory = GROUPS[name];
      enforcePermission(this.mode, name, operation);
      if (!operation) {
        return success(directoryResult(
          name,
          directory.filter((item) => toolPermission(this.mode, name, item.operation) !== 'deny'),
        ));
      }
      const selected = directory.find((item) => item.operation === operation);
      if (!selected) {
        throw new ToolInputError(
          humanOnlyLinkRefusal(operation)
            ?? `${operation} is not available through ${name}; call ${name} with {} for its directory`,
        );
      }
      const options = invokeOptions(args, selected.operation);
      const data = await this.transport.invoke(selected.operation, options);
      return success({
        schemaVersion: 'tm8.mcp.result.v1',
        tool: name,
        operation: selected.operation,
        data: isSpaceLinkOperation(selected.operation) ? linkSafe(data) : data,
      });
    } catch (error) {
      return failure(error);
    }
  }
}

function guide(
  operation: OperationName,
  summary: string,
  request: OperationGuide['request'],
): OperationGuide {
  return { operation, summary, request };
}

function annotations(
  readOnlyHint: boolean,
  destructiveHint: boolean,
  idempotentHint: boolean,
): McpToolDefinition['annotations'] {
  return { readOnlyHint, destructiveHint, idempotentHint, openWorldHint: false };
}

function isGroupName(name: string): name is keyof typeof GROUPS {
  return Object.prototype.hasOwnProperty.call(GROUPS, name);
}

function directoryResult(name: keyof typeof GROUPS, directory: readonly OperationGuide[]): Record<string, unknown> {
  return {
    schemaVersion: 'tm8.mcp.directory.v1',
    tool: name,
    instructions: 'Choose one operation, then call this same tool with operation plus the shown params/query/body shape.',
    operations: directory.map((item) => ({
      ...item,
      catalog: getOperation(item.operation),
    })),
  };
}

function overview(
  raw: unknown,
  mode: ChatMode,
  hiddenTools: ReadonlySet<string>,
  chatId: string | null,
): Record<string, unknown> {
  const args = objectOf(raw, 'tool arguments');
  const query = optionalString(args.query, 'query')?.toLowerCase();
  const groups = [
    { tool: 'tm8_read', purpose: "context, search, graph traversal, inbox, action discovery, the Space's tools (tools.list/help), and loops and their runs" },
    { tool: 'tm8_act', purpose: 'entity, task, relationship, placement and attention mutations, tool runs (tools.run), and loops (recurring scheduled work)' },
    {
      tool: 'tm8_delegate',
      purpose: "dispatching and lifecycle of durable worker sessions; spawn mode 'coordinated-worker'"
        + ' makes this chat the worker\'s coordinator and return address; session_list shows who launched what',
    },
    {
      tool: 'tm8_messages',
      purpose: 'durable anchored messages and threaded replies; a work session or a chat is reached'
        + ' by anchoring on ITS own entity id',
    },
  ].filter((group) => toolPermission(mode, group.tool) === 'allow');
  const operations = Object.entries(GROUPS).flatMap(([tool, guides]) =>
    guides
      .filter((item) => toolPermission(mode, tool, item.operation) !== 'deny')
      .map((item) => ({ tool, operation: item.operation, summary: item.summary })));
  const terms = query?.split(/\s+/).filter(Boolean) ?? [];
  return {
    schemaVersion: 'tm8.mcp.overview.v1',
    security: {
      authority: 'requesting human claims',
      provenance: 'selected teammate actor',
      filesystem: toolPermission(mode, 'repo_read_file') === 'allow',
      credentialOperations: false,
      /* B10. The credential is bound to ONE chat server-side; naming that chat
         here is a statement about the token, not a grant. Saying so is the
         honest half of the guard the server enforces. */
      ...(chatId ? { boundChatId: chatId } : {}),
    },
    groups,
    mode,
    /* The chat's own id and what it means, so `messages.post` needs no
       inference: this is the address other sessions and chats post on to reach
       this chat, and the coordinator a coordinated worker reports back to. Absent
       only when the runtime did not set TM8_CHAT_ID — an older config file. */
    ...(chatId
      ? {
        chat: {
          id: chatId,
          address: 'other sessions and chats reach this chat by anchoring a message on this id;'
            + ' reach one of them with messages.post anchored on ITS id',
          delegation: "a worker spawned mode:'coordinated-worker' has this id as its coordinator and"
            + ' launcher and reports back to it; session_list {"mine":true} lists the workers this chat launched',
        },
      }
      : {}),
    directTools: DIRECT_TOOLS
      .filter((tool) => !hiddenTools.has(tool.name) && toolPermission(mode, tool.name) !== 'deny')
      .map((tool) => ({ tool: tool.name, purpose: tool.description })),
    ...(terms.length === 0
      ? {}
      : {
          matches: operations
            .filter((item) => {
              const haystack = `${item.tool} ${item.operation} ${item.summary}`.toLowerCase();
              return terms.some((term) => haystack.includes(term));
            })
            .slice(0, 12),
        }),
    instructions: 'Open one group with {} to load only that group\'s next-level schemas.',
  };
}

function enforcePermission(mode: ChatMode, tool: string, operation?: string): void {
  const permission = toolPermission(mode, tool, operation);
  if (permission === 'allow') return;
  if (permission === 'ask') {
    throw new DirectToolError(
      'permission_required',
      `${tool} requires explicit approval in ${mode} mode; headless chat fails closed`,
    );
  }
  throw new DirectToolError(
    'mode_denied',
    `${operation ?? tool} is not available in ${mode} mode`,
  );
}

const REQUIRES_MUTATION_ID = new Set<OperationName>([
  'entities.create',
  'attentionRequests.create',
  'attentionRequests.update',
  'attentionRequests.resolveEntity',
  'messages.post',
  'messages.edit',
  'messages.delete',
  'entities.commands.linkPr',
  'entities.commands.linkCommit',
  'execution.spawn',
  'execution.dispatch',
  'execution.resume',
  // Loops: every command carries a clientMutationId (the doors replay a recorded one).
  'loops.create',
  'loops.update',
  'loops.enable',
  'loops.disable',
  'loops.pause',
  'loops.resume',
  'loops.runNow',
  'loops.runs.stop',
  // Forms: every mutation is ledgered (clientMutationId is required).
  'forms.create',
  'forms.update',
  'forms.questions.add',
  'forms.questions.update',
  'forms.questions.remove',
  'forms.questions.move',
  'forms.transition',
  'forms.responses.save',
  'forms.responses.submit',
  'forms.responses.discard',
  'forms.responses.redeliver',
  // Containers: every one of these is a ledgered command, and a replayed
  // create must return the FIRST machine rather than provision a second.
  'containers.create',
  'containers.start',
  'containers.stop',
  'containers.destroy',
  'containers.run',
  'containers.policy.set',
  'containers.expose',
  'containers.snapshot',
  'containers.fork',
  // Tools (Tools v2 PR-E): every tools.* command is ledgered — the contract's
  // ToolCreate/Update/ConfigSet/ConfigUnset/RunInputSchema require clientMutationId.
  'tools.create',
  'tools.update',
  'tools.config.set',
  'tools.config.unset',
  'tools.run',
]);

/**
 * Query defaults an MCP caller gets without asking: the factored
 * `tm8.actions.v2` action rows (target and epoch stated once). A model that
 * names the key itself — `schema: 'v1'` — still gets what it named.
 */
const QUERY_DEFAULTS: Partial<Record<OperationName, Record<string, QueryValue>>> = {
  'actions.list': { schema: 'v2' },
  // c761 §9: MCP `entities.context` is v2 immediately; `schema: 'v1'` is the
  // escape. `actionsSchema` shapes only v1's inline actions section.
  'entities.context': { schema: 'v2', actionsSchema: 'v2' },
};

/**
 * Entity writes whose Server builds a `tm8.receipt.v1` on `?return=receipt`
 * (spec 01a0d044 §8 item 2). An MCP caller gets the receipt by default — the
 * full `CommandResult` re-sends the whole entity, its connections and patch
 * summaries, 15–80k chars a call — and `full: true` restores it. A Server that
 * predates receipts ignores the query and answers in full, as before.
 */
const RECEIPT_OPERATIONS: ReadonlySet<OperationName> = new Set<OperationName>([
  'entities.create',
  'entities.patch',
  'entities.commands.work',
  'entities.commands.complete',
  'entities.commands.tick',
  'entities.commands.linkPr',
  'entities.commands.linkCommit',
]);

/**
 * An `expandOp` (c904 §2.8 / Q19) is the MCP twin of an `expand` string:
 * `{operation, params}`, with the path parameter and the query in ONE record.
 * It is split here by the operation's own catalog path — `:id` names a path
 * parameter, everything else is query — so a model passes it back verbatim
 * instead of re-deriving the call. An array joins with commas and a number is
 * stringified, exactly as the CLI spells the same flags.
 */
function expandOpArguments(args: Record<string, unknown>): Record<string, unknown> {
  if (args.expandOp === undefined) return args;
  for (const key of ['operation', 'params', 'query', 'body']) {
    if (args[key] !== undefined) throw new ToolInputError(`expandOp replaces operation/params/query/body; pass it alone (got ${key})`);
  }
  const op = objectOf(args.expandOp, 'expandOp');
  const operation = optionalString(op.operation, 'expandOp.operation');
  if (!operation || !(OPERATIONS as readonly { name: string }[]).some((o) => o.name === operation)) {
    throw new ToolInputError(`expandOp.operation is not a catalog operation: ${String(op.operation)}`);
  }
  const pathKeys = new Set([...getOperation(operation as OperationName).path.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]!));
  const params: Record<string, string> = {};
  const query: Record<string, string> = {};
  for (const [key, value] of Object.entries(objectOf(op.params, 'expandOp.params'))) {
    let text: string;
    if (typeof value === 'string') text = value;
    else if (typeof value === 'number' || typeof value === 'boolean') text = String(value);
    else if (Array.isArray(value) && value.every((item) => typeof item === 'string')) text = value.join(',');
    else throw new ToolInputError(`expandOp.params.${key} must be a string, number, boolean or string array`);
    (pathKeys.has(key) ? params : query)[key] = text;
  }
  for (const key of pathKeys) {
    if (params[key] === undefined) throw new ToolInputError(`expandOp.params.${key} is required by ${operation}`);
  }
  return {
    operation,
    ...(Object.keys(params).length > 0 ? { params } : {}),
    ...(Object.keys(query).length > 0 ? { query } : {}),
  };
}

function invokeOptions(args: Record<string, unknown>, operation: OperationName): CatalogInvokeOptions {
  const params = stringRecord(args.params, 'params');
  const given = queryRecord(args.query);
  if (args.full !== undefined && typeof args.full !== 'boolean') throw new ToolInputError('full must be a boolean');
  const receipt = RECEIPT_OPERATIONS.has(operation) && args.full !== true ? { return: 'receipt' } : undefined;
  const defaults = receipt ? { ...QUERY_DEFAULTS[operation], ...receipt } : QUERY_DEFAULTS[operation];
  const query = defaults ? { ...defaults, ...given } : given;
  let body = optionalObject(args.body, 'body');
  if (REQUIRES_MUTATION_ID.has(operation)) {
    body = { ...(body ?? {}), clientMutationId: body?.clientMutationId ?? randomUUID() };
  }
  return {
    ...(params ? { params } : {}),
    ...(query ? { query } : {}),
    ...(body ? { body } : {}),
  };
}

function objectOf(raw: unknown, field: string): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new ToolInputError(`${field} must be an object`);
  return raw as Record<string, unknown>;
}

function optionalObject(raw: unknown, field: string): Record<string, unknown> | undefined {
  if (raw === undefined) return undefined;
  return objectOf(raw, field);
}

function optionalString(raw: unknown, field: string): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || raw.trim() === '') throw new ToolInputError(`${field} must be a non-empty string`);
  return raw;
}

function stringRecord(raw: unknown, field: string): Record<string, string> | undefined {
  if (raw === undefined) return undefined;
  const object = objectOf(raw, field);
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(object)) {
    if (typeof value !== 'string') throw new ToolInputError(`${field}.${key} must be a string`);
    result[key] = value;
  }
  return result;
}

function queryRecord(raw: unknown): Record<string, QueryValue> | undefined {
  if (raw === undefined) return undefined;
  const object = objectOf(raw, 'query');
  const result: Record<string, QueryValue> = {};
  for (const [key, value] of Object.entries(object)) {
    if (typeof value === 'string') result[key] = value;
    else if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
      result[key] = value as string[];
    } else {
      throw new ToolInputError(`query.${key} must be a string or string array`);
    }
  }
  return result;
}

/**
 * A direct tool may return an `imageContent` envelope. `success` lifts it into
 * a real MCP image block and REMOVES it from `structuredContent`.
 *
 * The removal is the point, not tidiness: a screenshot is on the order of a
 * megabyte of base64, and leaving it in the structured half would ship it
 * TWICE to a model that can read it in neither place as text. The dimensions
 * and the scale stay behind in `screenshot`, because those are what the model
 * needs to convert its next click's coordinates — the image block alone does
 * not carry them.
 *
 * A direct tool may likewise return a `textContent` string. It becomes the text
 * block in place of the JSON and is removed from `structuredContent`, so a
 * client that forwards both halves to its model sends a compact rendering and
 * the data once each, not the same JSON twice. Only `search` does this today;
 * every other result is the JSON in both halves, as before.
 */
function success(value: Record<string, unknown>): McpToolResult {
  const { imageContent, textContent, ...rest } = value as { imageContent?: unknown; textContent?: unknown } & Record<string, unknown>;
  const text = typeof textContent === 'string' ? textContent : JSON.stringify(rest);
  const image = imageContent as { mimeType?: unknown; data?: unknown } | undefined;
  if (image && typeof image.data === 'string' && typeof image.mimeType === 'string') {
    return {
      content: [
        { type: 'text', text },
        { type: 'image', data: image.data, mimeType: image.mimeType },
      ],
      structuredContent: rest,
    };
  }
  return {
    content: [{ type: 'text', text }],
    structuredContent: rest,
  };
}

function failure(error: unknown): McpToolResult {
  const value = errorValue(error);
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
    isError: true,
  };
}

/**
 * What an agent should do after a refusal it cannot fix itself. An untrusted
 * project is a person's decision: without this line an agent read only
 * "requires explicit confirmation", did not know who confirms or where, and
 * improvised around the gate (shell containers, ad hoc tools) instead of
 * asking.
 */
export function nextStepFor(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const { trust, projectId } = details as { trust?: unknown; projectId?: unknown };
  if (trust !== 'untrusted') return null;
  return `The project${typeof projectId === 'string' ? ` ${projectId}` : ''} is untrusted, and only a person can allow agents to run there. `
    + 'Stop and tell the person: open the project (Projects list) and choose "Trust this project", or reply that this one run may go ahead. '
    + 'Retry after they trust it; pass confirmUntrusted: true only when the person has confirmed this run in the conversation. '
    + 'Do not work around the refusal with containers, tools or other runners.';
}

function errorValue(error: unknown): Record<string, unknown> {
  if (error instanceof CatalogHttpError) {
    const next = nextStepFor(error.details);
    return {
      schemaVersion: 'tm8.mcp.error.v1',
      error: {
        code: error.code,
        message: error.message,
        retryable: error.retryable,
        ...(error.details === undefined ? {} : { details: error.details }),
        ...(next ? { nextStep: next } : {}),
      },
    };
  }
  if (error instanceof ToolInputError) {
    return {
      schemaVersion: 'tm8.mcp.error.v1',
      error: { code: error.code, message: error.message, retryable: false },
    };
  }
  if (error instanceof DirectToolError) {
    return {
      schemaVersion: 'tm8.mcp.error.v1',
      error: {
        code: error.code,
        message: error.message,
        retryable: error.retryable,
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    };
  }
  return {
    schemaVersion: 'tm8.mcp.error.v1',
    error: {
      code: 'internal_error',
      // Do not reflect raw filesystem/process errors: they can contain the
      // server checkout root, command environment, or another tenant's path.
      message: 'unexpected tool failure',
      retryable: false,
    },
  };
}

// Module-load proof that curation cannot silently drift from the catalog.
for (const operation of MCP_MAPPED_OPERATIONS) getOperation(operation);

// The explicit inverse proof: neither credential nor auth operation is in a
// resident or next-level graph tool.
for (const operation of MCP_MAPPED_OPERATIONS) {
  if (operation.startsWith('credentials.') || operation.startsWith('mcp.credentials.') || operation.startsWith('mcp.oauth.') || operation.startsWith('auth.')) {
    throw new Error(`credential/auth operation leaked into MCP curation: ${operation}`);
  }
}

// Space links: reads only. Every write is human-only, and invoke (routing into
// a linked Space) is not curated here.
for (const operation of MCP_MAPPED_OPERATIONS) {
  if (isSpaceLinkOperation(operation) && getOperation(operation).kind !== 'read') {
    throw new Error(`space-link write leaked into MCP curation: ${operation}`);
  }
}

// Keep the import honest: the source of operation truth is the same closed
// catalog and no tool call adds a catalog row.
void OPERATIONS;
