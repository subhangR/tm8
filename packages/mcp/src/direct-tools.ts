import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { constants, createReadStream } from 'node:fs';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { glob as globFiles } from 'tinyglobby';
import { Agent } from 'undici';

import { OutboundGuardError, resolvePublicAddresses, type ResolvedAddress } from './outbound-guard.js';

import {
  FILE_MAX_SIZE_BYTES_DEFAULT,
  type FileUploadGrant,
  ARTIFACT_MANIFEST_SCHEMA_ID,
  ARTIFACT_MAX_FILE_BYTES,
  ARTIFACT_MAX_FILES,
  ARTIFACT_MAX_TOTAL_BYTES,
  ARTIFACT_MEDIA_TYPES,
  ARTIFACT_RUNTIME_ID,
  artifactPathError,
  FORM_QUESTION_TYPE_NAMES,
  FormSpecSchema,
  SEARCH_MAX_LIMIT,
  SEARCH_MAX_QUERY_CHARS,
  type ArtifactMediaType,
  type SearchResult,
} from '@tm8/contract';

import type { CatalogTransport } from './catalog-client.js';
import { DocumentInputError, generateDocument, inferMediaType } from './generated-documents.js';
import { DIRECT_TOOL_NAMES, type DirectToolName } from './modes.js';

const execFileAsync = promisify(execFile);
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_OUTPUT_BYTES = 256 * 1024;
const MAX_GREP_SCAN_BYTES = 50 * 1024 * 1024;
const MAX_GREP_FILE_MS = 1_000;
const MAX_GREP_TOTAL_MS = 5_000;
const MAX_GREP_LINE_CHARS = 16_384;
const MAX_GREP_RESULT_CHARS = 4_096;
const MAX_EXPLANATION_BYTES = 128 * 1024;
const MAX_EXPLANATION_LINES = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const GREP_WORKER_SOURCE = String.raw`
  const { parentPort, workerData } = require('node:worker_threads');
  const expression = new RegExp(workerData.query);
  parentPort.on('message', ({ text, limit }) => {
    const matches = [];
    let inputTruncated = false;
    const lines = text.split('\n');
    for (let index = 0; index < lines.length && matches.length < limit; index += 1) {
      const line = lines[index];
      const candidate = line.length > workerData.maxLineChars
        ? line.slice(0, workerData.maxLineChars)
        : line;
      inputTruncated ||= candidate.length !== line.length;
      expression.lastIndex = 0;
      const match = expression.exec(candidate);
      if (!match) continue;
      const clean = line.replace(/\r$/, '');
      matches.push({
        line: index + 1,
        column: (match.index || 0) + 1,
        text: clean.slice(0, workerData.maxResultChars),
        textTruncated: clean.length > workerData.maxResultChars,
      });
    }
    parentPort.postMessage({ matches, inputTruncated });
  });
`;

export interface DirectToolDefinition {
  name: DirectToolName;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

const objectSchema = (properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> => ({
  type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false,
});
const stringProp = (description: string): Record<string, unknown> => ({ type: 'string', description });
const integerProp = (description: string, minimum: number, maximum: number): Record<string, unknown> => ({
  type: 'integer', description, minimum, maximum,
});
const annotations = (readOnlyHint: boolean, destructiveHint = false, openWorldHint = false) => ({
  readOnlyHint, destructiveHint, idempotentHint: readOnlyHint, openWorldHint,
});

/**
 * §7.2's action vocabulary, deliberately the intersection of Anthropic's
 * computer-use tool, Playwright and adb. Declared as an `enum` on the tool
 * schema so a model is told the closed set rather than discovering it by
 * rejection.
 */
const COMPUTER_ACTIONS = [
  'screenshot', 'click', 'double_click', 'right_click', 'move',
  'drag', 'type', 'key', 'scroll', 'wait', 'goto', 'text',
] as const;

/** The two axes of a work session (`WorkSessionStatus`, `WorkSessionOutcome`): the process, and the work. */
const SESSION_STATUSES = ['spawning', 'running', 'idle', 'exited', 'failed'] as const;
const SESSION_OUTCOMES = ['open', 'completed', 'stopped'] as const;
/** `filters.launchedBy` takes at most this many ids (contract `CollectionQuery`). */
const MAX_LAUNCHERS = 200;

export const DIRECT_TOOLS: readonly DirectToolDefinition[] = [
  {
    name: 'search',
    description: 'Find anything in a Space by words: ranked search across titles, bodies, messages and memories, best match first, each hit with its id and a snippet of what matched. '
      + 'Reach for this first whenever you need an entity and do not hold its id; it understands "quoted phrases", -excluded words and identifiers (an entity id, file path, commit hash or #issue number), and tolerates typos. '
      + 'Read a hit in full with tm8_read entities.context; for more filters or the next page, call tm8_read search.query.',
    inputSchema: objectSchema({
      spaceId: stringProp('Space id.'),
      query: { type: 'string', description: 'What to find: words, a "quoted phrase", -excluded words or an identifier.', maxLength: SEARCH_MAX_QUERY_CHARS },
      kinds: { type: 'array', description: 'Only these entity kinds, e.g. ["task","doc"]. Omit to search every kind.', minItems: 1, maxItems: 32, uniqueItems: true, items: { type: 'string' } },
      limit: integerProp('Maximum hits (default 8).', 1, SEARCH_MAX_LIMIT),
    }, ['spaceId', 'query']),
    annotations: annotations(true),
  },
  { name: 'repo_read_file', description: 'Read a UTF-8 file from the thread project checkout.', inputSchema: objectSchema({ path: stringProp('Project-relative path.'), offset: integerProp('First 1-based line.', 1, 1_000_000), limit: integerProp('Maximum lines.', 1, 5000) }, ['path']), annotations: annotations(true) },
  { name: 'repo_glob', description: 'List project-relative files matching a glob.', inputSchema: objectSchema({ pattern: stringProp('Glob such as packages/**/*.ts.'), limit: integerProp('Maximum paths.', 1, 2000) }, ['pattern']), annotations: annotations(true) },
  { name: 'repo_grep', description: 'Search project text with a regular expression and return path/line matches.', inputSchema: objectSchema({ query: stringProp('Regular expression.'), glob: stringProp('Optional file glob.'), limit: integerProp('Maximum matches.', 1, 1000) }, ['query']), annotations: annotations(true) },
  { name: 'repo_write', description: 'Write a UTF-8 file directly in the Build checkout.', inputSchema: objectSchema({ path: stringProp('Project-relative path.'), content: stringProp('Complete new content.') }, ['path', 'content']), annotations: annotations(false, true) },
  { name: 'repo_edit', description: 'Replace exact text directly in one project file.', inputSchema: objectSchema({ path: stringProp('Project-relative path.'), oldText: stringProp('Exact text to replace.'), newText: stringProp('Replacement text.'), replaceAll: { type: 'boolean', description: 'Replace every occurrence instead of requiring exactly one.' } }, ['path', 'oldText', 'newText']), annotations: annotations(false, true) },
  { name: 'repo_multi_edit', description: 'Preflight and apply several exact repository edits.', inputSchema: objectSchema({ edits: { type: 'array', minItems: 1, maxItems: 100, items: objectSchema({ path: stringProp('Project-relative path.'), oldText: stringProp('Exact text to replace.'), newText: stringProp('Replacement text.'), replaceAll: { type: 'boolean' } }, ['path', 'oldText', 'newText']) } }, ['edits']), annotations: annotations(false, true) },
  {
    name: 'session_list',
    description: 'List work sessions in this Space, most recently active first: who is running, on what, and who launched each. '
      + 'Each row carries status (the PROCESS: spawning, running, idle, exited, failed), outcome (the WORK: open, '
      + 'completed, stopped), the teammate and tool running it, and launchedBy (the chat or session that started it; '
      + 'null when a person did). A launcher is an edge, not a parent: entities.children never shows launched '
      + 'sessions, this does. mine:true lists what THIS chat launched; launchedBy:[<id>] lists what any chat or '
      + 'session launched, so one call per level walks the tree down, and a row\'s own launchedBy walks it up.',
    inputSchema: objectSchema({
      status: { type: 'array', maxItems: SESSION_STATUSES.length, items: { type: 'string', enum: [...SESSION_STATUSES] }, description: 'Keep sessions whose process is in any of these states.' },
      outcome: { type: 'array', maxItems: SESSION_OUTCOMES.length, items: { type: 'string', enum: [...SESSION_OUTCOMES] }, description: 'Keep sessions whose work is in any of these states.' },
      launchedBy: { type: 'array', minItems: 1, maxItems: MAX_LAUNCHERS, items: stringProp('Chat or work-session entity id.'), description: 'Keep sessions launched by any of these chats or sessions.' },
      mine: { type: 'boolean', description: 'Keep sessions launched by this chat. Adds this chat to launchedBy.' },
      limit: integerProp('Maximum sessions.', 1, 100),
      cursor: stringProp('nextCursor from the previous page.'),
    }),
    annotations: annotations(true),
  },
  { name: 'session_transcript', description: 'Read the largest supported bounded worker transcript window.', inputSchema: objectSchema({ sessionId: stringProp('Work-session entity id.'), last: integerProp('Newest entries.', 1, 200) }, ['sessionId']), annotations: annotations(true) },
  { name: 'session_tail', description: 'Read the newest live transcript window for a worker session.', inputSchema: objectSchema({ sessionId: stringProp('Work-session entity id.'), last: integerProp('Newest entries.', 1, 100) }, ['sessionId']), annotations: annotations(true) },
  { name: 'session_followup', description: 'Steer a worker by posting a durable message anchored to its session.', inputSchema: objectSchema({ sessionId: stringProp('Work-session entity id.'), body: stringProp('Follow-up instruction.') }, ['sessionId', 'body']), annotations: annotations(false) },
  { name: 'session_stop', description: 'Stop a worker session. Its open work is stopped (claims released) unless outcome is complete.', inputSchema: objectSchema({ sessionId: stringProp('Work-session entity id.'), force: { type: 'boolean' }, outcome: { type: 'string', enum: ['stop', 'complete'] } }, ['sessionId']), annotations: annotations(false, true) },
  {
    name: 'explain_diagram',
    description: 'Present a bounded Mermaid diagram inline in Chat. This does not create a durable entity; use doc_create for a durable diagram.',
    inputSchema: objectSchema({
      title: stringProp('Short visible diagram title.'),
      source: stringProp('Mermaid source. Do not wrap it in a Markdown fence.'),
      caption: stringProp('Optional explanation below the diagram.'),
    }, ['title', 'source']),
    annotations: annotations(true),
  },
  {
    name: 'explain_graph',
    description: 'Present a focused node-edge explanation inline. Persisted edges must carry real tm8 edge ids and are verified; inferred edges are drawn distinctly.',
    inputSchema: objectSchema({
      title: stringProp('Short visible graph title.'),
      caption: stringProp('Optional explanation below the graph.'),
      focusNodeId: stringProp('Optional local node id to place at the center.'),
      nodes: {
        type: 'array', minItems: 1, maxItems: 16,
        items: objectSchema({
          id: stringProp('Local id used by edges in this presentation.'),
          label: stringProp('Visible node label.'),
          description: stringProp('Optional short node description.'),
          entityId: stringProp('Optional real tm8 entity id. Real entities are clickable.'),
          kind: stringProp('Optional tm8 entity kind or concept kind label.'),
        }, ['id', 'label']),
      },
      edges: {
        type: 'array', maxItems: 32,
        items: objectSchema({
          from: stringProp('Source local node id.'),
          to: stringProp('Target local node id.'),
          label: stringProp('Visible relationship label.'),
          basis: { type: 'string', enum: ['persisted', 'inferred'], description: 'Whether this is a stored tm8 edge or an explanatory inference.' },
          edgeId: stringProp('Required for persisted links: the real tm8 edge id.'),
          relationshipType: stringProp('Required for persisted links: the stored tm8 edge type.'),
        }, ['from', 'to', 'label', 'basis']),
      },
    }, ['title', 'nodes', 'edges']),
    annotations: annotations(true),
  },
  {
    name: 'explain_code',
    description: 'Present an exact repository excerpt or clearly-labelled illustrative code inline with line numbers, syntax colour, highlights and annotations.',
    inputSchema: objectSchema({
      title: stringProp('Optional visible title.'),
      path: stringProp('Project-relative repository path. Supply exactly one of path or code, never both.'),
      code: stringProp('Illustrative source text. Supply exactly one of code or path, never both.'),
      language: stringProp('Optional syntax language; inferred from path when omitted.'),
      startLine: integerProp('First repository line, or first displayed illustrative line.', 1, 1_000_000),
      endLine: integerProp('Last repository line. At most 500 lines are displayed.', 1, 1_000_000),
      highlights: {
        type: 'array', maxItems: 24,
        items: objectSchema({
          startLine: integerProp('First highlighted displayed line.', 1, 1_000_000),
          endLine: integerProp('Last highlighted displayed line.', 1, 1_000_000),
          label: stringProp('Optional annotation shown with the range.'),
          tone: { type: 'string', enum: ['focus', 'note', 'warning'] },
        }, ['startLine', 'endLine']),
      },
    }),
    annotations: annotations(true),
  },
  {
    name: 'file_create',
    description: 'Create a real PowerPoint (.pptx), Word (.docx), Excel (.xlsx), PDF (.pdf), dashboard (.html), or text file directly in chat with name and content. Alternatively upload a generated workspace file of any type, including images and videos, using path. Never send binary bytes in chat.',
    inputSchema: objectSchema({
      path: stringProp('Workspace-relative path of a generated file. Mutually exclusive with content.'),
      content: stringProp('UTF-8, up to 128 KiB. For slides, Word and PDF use # headings and - points, one slide per heading. For Excel use tab-separated rows with headers, optionally start each worksheet with # Sheet name. Use complete self-contained HTML with inline CSS and JS for dashboards.'),
      name: stringProp('Download filename including extension. Defaults to the basename of path.'),
      mimeType: stringProp('Media type, inferred for common extensions. Supply for other files.'),
      caption: stringProp('Optional caption or description.'),
    }),
    annotations: annotations(false),
  },
  {
    name: 'explain_asset',
    description: 'Present a same-Space tm8 file inline as a safe image/media preview or downloadable file card.',
    inputSchema: objectSchema({
      fileEntityId: stringProp('Real tm8 file entity id in this Chat Space.'),
      title: stringProp('Optional visible title; defaults to the stored filename.'),
      caption: stringProp('Optional explanation below the asset.'),
      alt: stringProp('Accessible alternative text; defaults to the stored filename.'),
    }, ['fileEntityId']),
    annotations: annotations(true),
  },
  {
    name: 'form_create',
    description: 'Ask a human a question with a form instead of asking in prose. The form opens at once; '
      + 'each answer is delivered back to THIS session as a form_response turn. '
      + 'Question config per type: single_choice/multi_choice {options:[{value,label,recommended?}], allowOther? (default true: the respondent may write in their own choice; false turns it off)}, '
      + 'short_text/long_text {maxLength?, placeholder?}, scale {min, max, minLabel?, maxLabel?}.',
    inputSchema: objectSchema({
      spaceId: stringProp('Space id.'),
      title: stringProp('Form title (1..300 chars).'),
      description: stringProp('Optional Markdown shown above the questions.'),
      questions: {
        type: 'array', minItems: 1, maxItems: 200,
        items: objectSchema({
          key: stringProp('lowercase snake_case key, unique in the form; answers are keyed by it.'),
          type: { type: 'string', enum: [...FORM_QUESTION_TYPE_NAMES] },
          title: stringProp('The question.'),
          help: stringProp('Optional help text.'),
          required: { type: 'boolean', description: 'Default true.' },
          section: stringProp('Optional section key.'),
          config: { type: 'object', description: 'Type-specific config (see the tool description).', additionalProperties: true },
        }, ['key', 'type', 'title']),
      },
      sections: {
        type: 'array', maxItems: 50,
        items: objectSchema({ key: stringProp('Section key.'), title: stringProp('Section title.'), help: stringProp('Optional help.') }, ['key', 'title']),
      },
      settings: {
        type: 'object',
        description: 'Optional: responses per_member|single|unlimited, respondents humans|anyone, closeOnSubmit, allowAmend, '
          + 'delivery {target requesting_session|new_session, onSessionNotLive resume|queue|spawn_new}, attentionPoints 1..100.',
        additionalProperties: true,
      },
      attachTo: { type: 'array', maxItems: 20, items: stringProp('Task id to attach the form to.') },
    }, ['spaceId', 'title', 'questions']),
    annotations: annotations(false),
  },
  { name: 'doc_create', description: 'Create a first-class Markdown doc graph entity.', inputSchema: objectSchema({ spaceId: stringProp('Space id.'), title: stringProp('Document title.'), body: stringProp('Markdown body.'), attachTo: stringProp('Optional entity id to attach the doc to.') }, ['spaceId', 'title', 'body']), annotations: annotations(false) },
  { name: 'doc_update', description: 'Update a first-class Markdown doc under a version guard.', inputSchema: objectSchema({ docId: stringProp('Doc entity id.'), expectedVersion: integerProp('Current entity version.', 1, 1_000_000), title: stringProp('Optional replacement title.'), body: stringProp('Replacement Markdown body.') }, ['docId', 'expectedVersion', 'body']), annotations: annotations(false) },
  {
    name: 'artifact_create',
    description:
      'Create a versioned static-web artifact graph entity. Pass the bundle source in `files` as ' +
      '{path, content} (UTF-8 text) or {path, contentBase64} (binary); the manifest — per-file ' +
      'mediaType, size and sha256, byte-sorted paths — is computed for you. `entrypoint` defaults ' +
      'to "index.html". Supply `manifest` only to pass a pre-built manifest through verbatim.',
    inputSchema: objectSchema({
      spaceId: stringProp('Space id.'),
      name: stringProp('Artifact name.'),
      description: stringProp('Optional description.'),
      entrypoint: stringProp('Bundle entry file path. Defaults to "index.html" when present, else the only HTML file.'),
      files: {
        type: 'array',
        description: 'Bundle source files. Give each file either `content` (UTF-8 text) or `contentBase64` (binary), never both.',
        items: objectSchema({
          path: stringProp('Bundle-relative path, e.g. "index.html" or "assets/app.js". No leading "/", no "..".'),
          content: stringProp('File body as UTF-8 text.'),
          contentBase64: stringProp('File body as base64, for binary files.'),
          mediaType: { type: 'string', description: 'Optional media type override; inferred from the path extension otherwise.', enum: [...ARTIFACT_MEDIA_TYPES] },
        }, ['path']),
      },
      manifest: {
        type: 'object',
        description: 'Optional pre-built tm8.web-artifact/1 manifest. Omit it and let `files` drive manifest construction.',
        additionalProperties: true,
      },
      sourceWorkSessionId: stringProp('Optional producing session id.'),
    }, ['spaceId', 'name', 'files']),
    annotations: annotations(false),
  },
  { name: 'web_fetch', description: 'Fetch an HTTP(S) page as capped readable text.', inputSchema: objectSchema({ url: stringProp('Public HTTP(S) URL.'), maxBytes: integerProp('Maximum response bytes.', 1024, 500_000) }, ['url']), annotations: annotations(true, false, true) },
  { name: 'web_search', description: 'Search the public web and return links and snippets.', inputSchema: objectSchema({ query: stringProp('Search query.'), limit: integerProp('Maximum results.', 1, 10) }, ['query']), annotations: annotations(true, false, true) },
  { name: 'memory_write', description: 'Write a durable Space memory graph entity. All four text fields are required.', inputSchema: objectSchema({ spaceId: stringProp('Space id.'), statement: stringProp('Decision or fact to remember.'), mechanism: stringProp('How it was established.'), subjectScope: stringProp('Scope the statement applies to.'), doesNotEstablish: stringProp('Explicit boundary of the claim.') }, ['spaceId', 'statement', 'mechanism', 'subjectScope', 'doesNotEstablish']), annotations: annotations(false) },
  { name: 'memory_search', description: 'Search Space memories by words or meaning, best match first, each with the passage that matched. The same ranked search as the search tool, limited to memories.', inputSchema: objectSchema({ spaceId: stringProp('Space id.'), query: stringProp('Words to match.'), limit: integerProp('Maximum results.', 1, 50) }, ['spaceId', 'query']), annotations: annotations(true) },
  { name: 'git_branch', description: 'Read branch, upstream, head and remote for the chat checkout.', inputSchema: objectSchema({}), annotations: annotations(true) },
  { name: 'git_status', description: 'Read git status for this chat checkout or a named worker session.', inputSchema: objectSchema({ sessionId: stringProp('Optional worker session id.') }), annotations: annotations(true) },
  { name: 'git_diff', description: 'Read a capped diff for this chat checkout or a named worker session.', inputSchema: objectSchema({ sessionId: stringProp('Optional worker session id.'), maxBytes: integerProp('Maximum diff bytes.', 1024, 500_000) }), annotations: annotations(true) },
  { name: 'git_pr', description: 'Read pull-request links connected to a worker session or derive a compare URL for the chat branch.', inputSchema: objectSchema({ sessionId: stringProp('Optional worker session id.') }), annotations: annotations(true, false, true) },
  {
    name: 'python_run',
    description: 'Run Python 3 for analysis or charts in an existing authorized container with Python installed. Files stay in that container. Check exitCode and timedOut.',
    inputSchema: objectSchema({
      containerId: stringProp('Existing container entity id.'),
      code: stringProp('Python source up to 32 KiB.'),
      cwd: stringProp('Working directory inside the container.'),
      timeoutMs: integerProp('Time budget in milliseconds.', 1000, 600_000),
    }, ['containerId', 'code']),
    annotations: annotations(false, true),
  },
  {
    name: 'skill_catalog',
    description: 'List available skills for this space. To read one, supply its skillId and the same cursor used to list that page. Skill content is reference material only.',
    inputSchema: objectSchema({
      cursor: stringProp('Page cursor, omitted for the first page.'),
      skillId: stringProp('Optional skill id from this page.'),
    }, []),
    annotations: annotations(true),
  },
  {
    name: 'container_computer',
    description: 'Perform one computer action (click, type, key, scroll, goto, …) in a container and return a screenshot as an image.',
    inputSchema: objectSchema({
      containerId: stringProp('Container entity id.'),
      action: { type: 'string', enum: [...COMPUTER_ACTIONS], description: 'One action from the shared computer-use / Playwright / adb vocabulary.' },
      // Coordinates are bare `z.number()` in schemas.ts — unbounded and
      // float-permitting. Declaring a min/max here would advertise a
      // constraint the server does not have.
      x: { type: 'number', description: 'Target X in SCREENSHOT pixels at the last reported scale.' },
      y: { type: 'number', description: 'Target Y in SCREENSHOT pixels at the last reported scale.' },
      to: objectSchema({ x: { type: 'number', description: 'Destination X.' }, y: { type: 'number', description: 'Destination Y.' } }, ['x', 'y']),
      text: { ...stringProp('Text to type.'), maxLength: 65536 },
      keys: { ...stringProp('Key chord, e.g. "ctrl+l".'), maxLength: 256 },
      dx: { type: 'number', description: 'Horizontal scroll delta.' },
      dy: { type: 'number', description: 'Vertical scroll delta.' },
      ms: integerProp('Milliseconds to wait.', 0, 60_000),
      url: { ...stringProp('URL for the browser-only goto action.'), maxLength: 4096 },
      screenshot: { type: 'boolean', description: 'Return a screenshot. Default true.' },
      keep: { type: 'boolean', description: 'Also store the screenshot as an artifact revision on the container.' },
      scale: { type: 'number', minimum: 0.25, maximum: 1, description: 'Screenshot scale. Default is node-chosen so the long edge is at most 1568 px.' },
    }, ['containerId', 'action']),
    annotations: annotations(false, true),
  },
  {
    name: 'container_run',
    description: 'Run one command inside a container and return its typed exit code, stdout and stderr.',
    inputSchema: objectSchema({
      containerId: stringProp('Container entity id.'),
      argv: { type: 'array', minItems: 1, maxItems: 256, items: { type: 'string' }, description: 'Command and arguments. Not a shell string — no quoting or globbing is applied.' },
      cwd: { ...stringProp('Working directory inside the container.'), maxLength: 4096 },
      timeoutMs: integerProp('Provider budget in milliseconds.', 1000, 600_000),
    }, ['containerId', 'argv']),
    annotations: annotations(false, true),
  },
  {
    name: 'container_screenshot',
    description: 'Capture a container\'s screen and return it as an image.',
    inputSchema: objectSchema({
      containerId: stringProp('Container entity id.'),
      scale: { type: 'number', minimum: 0.25, maximum: 1, description: 'Screenshot scale.' },
      keep: { type: 'boolean', description: 'Also store the screenshot as an artifact revision on the container.' },
    }, ['containerId']),
    annotations: annotations(true),
  },
] as const;


/**
 * A string bounded the way zod bounds one: `.max(n)` counts UTF-16 code units
 * (`String.length`), NOT bytes. `boundedString` above is a BYTE cap for payload
 * limits, and using it here would refuse multibyte input the server accepts —
 * a false refusal that would look like a server bug from the caller's side.
 *
 * Every bound applied through this helper is restated from
 * `packages/contract/src/schemas.ts`, the schemas themselves. Design §4.2's
 * table is a summary: it lists the numeric ranges and omits the string
 * lengths, and copying it is how the CLI noun shipped 1 of 16 string bounds.
 */
function schemaString(raw: unknown, field: string, min: number, max: number): string {
  const value = requiredString(raw, field, min === 0);
  if (value.length < min) throw new DirectToolError('invalid_input', `${field} must be at least ${min} characters`);
  if (value.length > max) {
    // The LENGTH, never the value.
    throw new DirectToolError('invalid_input', `${field} must be at most ${max} characters, got ${value.length}`);
  }
  return value;
}

function optionalSchemaString(raw: unknown, field: string, min: number, max: number): string | undefined {
  return raw === undefined ? undefined : schemaString(raw, field, min, max);
}

/**
 * A finite number, with NO invented range. `ContainersComputerInput`'s
 * `x`/`y`/`dx`/`dy` are bare `z.number()` — unbounded, and float-permitting.
 * The first version of this file refused non-integers and anything past
 * 100_000, which are refusals the SERVER does not make: a legal call rejected
 * by the client is as wrong as an illegal one let through, and harder to
 * diagnose because the server never sees it.
 */
function finiteNumber(raw: unknown, field: string): number | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new DirectToolError('invalid_input', `${field} must be a finite number`);
  }
  return raw;
}

export interface DirectToolContext {
  transport: CatalogTransport;
  projectRoot?: string;
  spaceId?: string;
  /** The chat this server runs inside, when the runtime named it. Only `session_list` reads it, for `mine`. */
  chatId?: string;
  fetchImpl?: typeof fetch;
}

export class DirectToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'DirectToolError';
  }
}

export function isDirectTool(name: string): name is DirectToolName {
  return (DIRECT_TOOL_NAMES as readonly string[]).includes(name);
}

export async function callDirectTool(
  name: DirectToolName,
  raw: unknown,
  context: DirectToolContext,
): Promise<Record<string, unknown>> {
  const args = objectOf(raw);
  switch (name) {
    case 'search': return search(args, context);
    case 'repo_read_file': return repoReadFile(args, context);
    case 'repo_glob': return repoGlob(args, context);
    case 'repo_grep': return repoGrep(args, context);
    case 'repo_write': return repoWrite(args, context);
    case 'repo_edit': return repoEdit(args, context);
    case 'repo_multi_edit': return repoMultiEdit(args, context);
    case 'session_list': return sessionList(args, context);
    case 'session_transcript': return sessionTranscript(args, context, false);
    case 'session_tail': return sessionTranscript(args, context, true);
    case 'session_followup': return sessionFollowup(args, context);
    case 'session_stop': return sessionStop(args, context);
    case 'explain_diagram': return explainDiagram(args);
    case 'explain_graph': return explainGraph(args, context);
    case 'explain_code': return explainCode(args, context);
    case 'file_create': return createChatFile(args, context);
    case 'explain_asset': return explainAsset(args, context);
    case 'doc_create': return docCreate(args, context);
    case 'form_create': return formCreate(args, context);
    case 'doc_update': return docUpdate(args, context);
    case 'artifact_create': return artifactCreate(args, context);
    case 'web_fetch': return webFetch(args, context);
    case 'web_search': return webSearch(args, context);
    case 'memory_write': return memoryWrite(args, context);
    case 'memory_search': return memorySearch(args, context);
    case 'git_branch': return gitBranch(context);
    case 'git_status': return gitStatus(args, context);
    case 'git_diff': return gitDiff(args, context);
    case 'git_pr': return gitPr(args, context);
    case 'python_run': return containerRun({
      ...args, argv: ['python3', '-c', boundedString(args.code, 'code', 32768)],
    }, context, 'python_run');
    case 'skill_catalog': return skillCatalog(args, context);
    case 'container_run': return containerRun(args, context);
    case 'container_computer': return containerComputer(args, context);
    case 'container_screenshot': return containerComputer({ ...args, action: 'screenshot' }, context, 'container_screenshot');
  }
}

async function skillCatalog(args: Record<string, unknown>, context: DirectToolContext) {
  const { spaceId, transport } = context;
  if (!spaceId) throw new DirectToolError('thread_scope_unavailable', 'This chat has no space');
  const cursor = optionalString(args.cursor, 'cursor');
  const id = optionalString(args.skillId, 'skillId');
  const page = await transport.invoke('skills.list', {
    params: { spaceId }, query: { limit: '100', ...(cursor ? { cursor } : {}) },
  }) as { items: Array<{ id: string; spaceId: string; title: string;
    state?: { description?: string; missing?: boolean; provider?: string } }>; nextCursor: string | null };
  const items = page.items.filter(item => item.spaceId === spaceId && !item.state?.missing);
  if (!id) return result('skill_catalog', {
    items: items.map(item => ({ id: item.id, name: item.title, provider: item.state?.provider,
      description: item.state?.description?.slice(0, 180) })),
    nextCursor: page.nextCursor,
  });
  if (!items.some(item => item.id === id)) throw new DirectToolError('invalid_input', 'Choose a skill from this page');
  const detail = objectOf(await transport.invoke('skills.show', { params: { id } }));
  const content = objectOf(detail.content);
  return result('skill_catalog', { id, name: detail.title, content: boundedString(content.content, 'content', 128 * 1024) });
}

/**
 * `container_run` — a typed one-shot exec.
 *
 * `argv` is an ARRAY and never a shell string: a model that could pass
 * `"sh -c ..."` as one token would be writing shell, and the quoting rules of
 * whichever shell the image happens to ship become part of this tool's
 * contract. The array goes to the provider as-is.
 */
async function containerRun(args: Record<string, unknown>, context: DirectToolContext, tool = 'container_run') {
  const containerId = requiredString(args.containerId, 'containerId');
  await confinedEntity(context, containerId, 'container');
  // schemas.ts: argv is `z.array(z.string()).min(1).max(256)` — 256, not 128.
  // The old 128 was a false refusal: a legal 200-element argv never reached the node.
  const argv = boundedArray(args.argv, 'argv', 1, 256).map((v, i) => requiredString(v, `argv[${i}]`));
  const body: Record<string, unknown> = { clientMutationId: randomUUID(), argv };
  const cwd = optionalSchemaString(args.cwd, 'cwd', 1, 4096);
  if (cwd !== undefined) body.cwd = cwd;
  const timeoutMs = integer(args.timeoutMs, 'timeoutMs', 1000, 600_000);
  if (timeoutMs !== undefined) body.timeoutMs = timeoutMs;
  const data = await context.transport.invoke('containers.run', {
    params: { containerId }, body,
  }) as Record<string, unknown>;
  // TYPED, not a blob: the whole reason this is a direct tool is that an agent
  // in a loop needs `exitCode` as a number it can branch on.
  return result(tool, {
    containerId,
    exitCode: data.exitCode ?? null,
    stdout: data.stdout ?? '',
    stderr: data.stderr ?? '',
    truncated: data.truncated === true,
    timedOut: data.timedOut === true,
    durationMs: data.durationMs ?? null,
  });
}

/**
 * `container_computer` and its `container_screenshot` sugar.
 *
 * The screenshot comes back as an `imageContent` envelope, which the router
 * lifts into a real MCP image block and REMOVES from the structured result —
 * a megabyte of base64 duplicated in both halves would be paid for twice by
 * every model that reads it, and read by none of them as text.
 */
async function containerComputer(
  args: Record<string, unknown>,
  context: DirectToolContext,
  toolName: 'container_computer' | 'container_screenshot' = 'container_computer',
) {
  const containerId = requiredString(args.containerId, 'containerId');
  await confinedEntity(context, containerId, 'container');
  const action = requiredString(args.action, 'action');
  if (!(COMPUTER_ACTIONS as readonly string[]).includes(action)) {
    throw new DirectToolError('invalid_input', `action must be one of ${COMPUTER_ACTIONS.join(', ')}`);
  }
  const body: Record<string, unknown> = { clientMutationId: randomUUID(), action };
  const x = finiteNumber(args.x, 'x');
  if (x !== undefined) body.x = x;
  const y = finiteNumber(args.y, 'y');
  if (y !== undefined) body.y = y;
  if (args.to !== undefined) {
    const to = requiredObject(args.to, 'to');
    const tx = finiteNumber(to.x, 'to.x');
    const ty = finiteNumber(to.y, 'to.y');
    if (tx === undefined || ty === undefined) {
      throw new DirectToolError('invalid_input', 'to requires both x and y');
    }
    body.to = { x: tx, y: ty };
  }
  const text = optionalSchemaString(args.text, 'text', 0, 65536);
  if (text !== undefined) body.text = text;
  const keys = optionalSchemaString(args.keys, 'keys', 0, 256);
  if (keys !== undefined) body.keys = keys;
  const dx = finiteNumber(args.dx, 'dx');
  if (dx !== undefined) body.dx = dx;
  const dy = finiteNumber(args.dy, 'dy');
  if (dy !== undefined) body.dy = dy;
  // schemas.ts: ms is `.min(0).max(60000)` — 60 s, not the 600 s I had. The
  // old bound let a value through that the server refuses.
  const ms = integer(args.ms, 'ms', 0, 60_000);
  if (ms !== undefined) body.ms = ms;
  const url = optionalSchemaString(args.url, 'url', 1, 4096);
  if (url !== undefined) body.url = url;
  const screenshot = boolean(args.screenshot, 'screenshot');
  if (screenshot !== undefined) body.screenshot = screenshot;
  const keep = boolean(args.keep, 'keep');
  if (keep !== undefined) body.keep = keep;
  if (args.scale !== undefined) {
    const scale = args.scale;
    if (typeof scale !== 'number' || !Number.isFinite(scale) || scale < 0.25 || scale > 1) {
      throw new DirectToolError('invalid_input', 'scale must be a number from 0.25 to 1');
    }
    body.scale = scale;
  }

  const data = await context.transport.invoke('containers.computer', {
    params: { containerId }, body,
  }) as Record<string, unknown>;

  const shot = data.screenshot as { mime?: unknown; base64?: unknown; w?: unknown; h?: unknown; scale?: unknown } | undefined;
  const payload: Record<string, unknown> = {
    containerId,
    action,
    ok: data.ok === true,
    ...(data.text === undefined ? {} : { text: data.text }),
    ...(data.artifactRevision === undefined ? {} : { artifactRevision: data.artifactRevision }),
  };
  if (shot && typeof shot.base64 === 'string' && typeof shot.mime === 'string') {
    // The DIMENSIONS and the scale stay in the structured half, because they are
    // what a model needs to convert its NEXT click's coordinates — the image
    // block alone does not carry them.
    payload.screenshot = { w: shot.w ?? null, h: shot.h ?? null, scale: shot.scale ?? null, mime: shot.mime };
    payload.imageContent = { mimeType: shot.mime, data: shot.base64 };
  }
  return result(toolName, payload);
}

async function repoReadFile(args: Record<string, unknown>, context: DirectToolContext) {
  const path = requiredString(args.path, 'path');
  const target = await confinedExistingPath(context, path);
  const bytes = await readFileCapped(target);
  const lines = bytes.toString('utf8').split('\n');
  const offset = integer(args.offset, 'offset', 1, 1_000_000) ?? 1;
  const limit = integer(args.limit, 'limit', 1, 5000) ?? 500;
  const selected = lines.slice(offset - 1, offset - 1 + limit);
  return result('repo_read_file', { path, offset, text: selected.join('\n'), totalLines: lines.length, bytes: bytes.byteLength, truncated: offset - 1 + selected.length < lines.length });
}

async function repoGlob(args: Record<string, unknown>, context: DirectToolContext) {
  const pattern = requiredString(args.pattern, 'pattern');
  validateGlobPattern(pattern, 'pattern');
  const limit = integer(args.limit, 'limit', 1, 2000) ?? 500;
  const root = await projectRoot(context);
  const all = (await globFiles(pattern, {
    cwd: root,
    dot: true,
    onlyFiles: true,
    followSymbolicLinks: false,
    ignore: searchIgnores(pattern),
  })).sort();
  return result('repo_glob', { pattern, paths: all.slice(0, limit), truncated: all.length > limit });
}

async function repoGrep(args: Record<string, unknown>, context: DirectToolContext) {
  const query = requiredString(args.query, 'query');
  const limit = integer(args.limit, 'limit', 1, 1000) ?? 200;
  const root = await projectRoot(context);
  const glob = optionalString(args.glob, 'glob');
  if (glob) validateGlobPattern(glob, 'glob');
  try { new RegExp(query); }
  catch { throw new DirectToolError('invalid_input', 'query must be a valid JavaScript regular expression'); }
  const paths = (await globFiles(glob ?? '**/*', {
    cwd: root,
    dot: true,
    onlyFiles: true,
    followSymbolicLinks: false,
    ignore: searchIgnores(glob),
  })).sort();
  const matches: Array<Record<string, unknown>> = [];
  let scannedBytes = 0;
  let scannedFiles = 0;
  let truncated = false;
  const deadline = Date.now() + MAX_GREP_TOTAL_MS;
  const worker = new Worker(GREP_WORKER_SOURCE, {
    eval: true,
    workerData: { query, maxLineChars: MAX_GREP_LINE_CHARS, maxResultChars: MAX_GREP_RESULT_CHARS },
  });
  try {
    for (const path of paths) {
      if (matches.length >= limit || scannedBytes >= MAX_GREP_SCAN_BYTES) { truncated = true; break; }
      const target = await confinedExistingPath(context, path);
      let bytes: Buffer;
      try { bytes = await readFileCapped(target); }
      catch (error) {
        if (error instanceof DirectToolError && error.code === 'payload_too_large') { truncated = true; continue; }
        throw error;
      }
      scannedFiles += 1;
      scannedBytes += bytes.byteLength;
      if (bytes.includes(0)) continue;
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) { truncated = true; break; }
      const scanned = await grepWorkerFile(
        worker,
        bytes.toString('utf8'),
        limit - matches.length,
        Math.min(MAX_GREP_FILE_MS, remainingMs),
      );
      truncated ||= scanned.inputTruncated;
      matches.push(...scanned.matches.map((match) => ({ path, ...match })));
      if (matches.length >= limit) { truncated = true; break; }
    }
  } finally {
    await worker.terminate();
  }
  return result('repo_grep', { query, ...(glob ? { glob } : {}), matches, scannedFiles, scannedBytes, truncated });
}

/**
 * `.git` always; `node_modules` unless the pattern names it. Paths are walked
 * in sorted order and `node_modules` sorts before `packages/`, so in a
 * workspace monorepo an unscoped grep spent its whole 50 MB scan budget on
 * dependencies and returned no match from the project's own source.
 */
function searchIgnores(pattern: string | undefined): string[] {
  return pattern?.includes('node_modules') ? ['.git/**'] : ['.git/**', '**/node_modules/**'];
}

interface GrepWorkerResult {
  matches: Array<{ line: number; column: number; text: string; textTruncated: boolean }>;
  inputTruncated: boolean;
}

async function grepWorkerFile(
  worker: Worker,
  text: string,
  limit: number,
  timeoutMs: number,
): Promise<GrepWorkerResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    const cleanup = (): void => {
      clearTimeout(timer);
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
    };
    const onMessage = (value: GrepWorkerResult): void => { cleanup(); resolvePromise(value); };
    const onError = (): void => {
      cleanup();
      rejectPromise(new DirectToolError('tool_failed', 'repo_grep worker failed'));
    };
    const onExit = (code: number): void => {
      cleanup();
      rejectPromise(new DirectToolError('tool_failed', `repo_grep worker exited before producing a result (${code})`));
    };
    const timer = setTimeout(() => {
      cleanup();
      rejectPromise(new DirectToolError('tool_timeout', 'repo_grep regular expression exceeded its execution budget', true));
    }, timeoutMs);
    worker.once('message', onMessage);
    worker.once('error', onError);
    worker.once('exit', onExit);
    worker.postMessage({ text, limit });
  });
}

async function repoWrite(args: Record<string, unknown>, context: DirectToolContext) {
  const path = requiredString(args.path, 'path');
  const content = requiredString(args.content, 'content', true);
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new DirectToolError('payload_too_large', `content exceeds ${MAX_FILE_BYTES} bytes`);
  const target = await confinedWritablePath(context, path);
  let previous: string | null = null;
  try { previous = (await readFileCapped(target)).toString('utf8'); }
  catch (error) { if (!isNotFound(error)) throw error; }
  await mkdir(dirname(target), { recursive: true });
  await writeFileNoFollow(target, content);
  return result('repo_write', { path, changed: previous !== content, bytes: Buffer.byteLength(content) });
}

async function repoEdit(args: Record<string, unknown>, context: DirectToolContext) {
  const path = requiredString(args.path, 'path');
  const oldText = requiredString(args.oldText, 'oldText');
  const newText = requiredString(args.newText, 'newText', true);
  const replaceAll = boolean(args.replaceAll, 'replaceAll') ?? false;
  const target = await confinedWritablePath(context, path);
  const current = (await readFileCapped(target)).toString('utf8');
  const next = applyExactEdit(current, oldText, newText, replaceAll, path);
  assertFileSize(next.text);
  await writeFileNoFollow(target, next.text);
  return result('repo_edit', { path, replacements: next.replacements, bytes: Buffer.byteLength(next.text) });
}

interface PendingRepoEdit {
  path: string;
  target: string;
  original: string;
  text: string;
  replacements: number;
}

async function repoMultiEdit(args: Record<string, unknown>, context: DirectToolContext) {
  if (!Array.isArray(args.edits) || args.edits.length < 1 || args.edits.length > 100) {
    throw new DirectToolError('invalid_input', 'edits must contain 1..100 items');
  }
  const pending = new Map<string, PendingRepoEdit>();
  for (const [index, rawEdit] of args.edits.entries()) {
    const edit = objectOf(rawEdit, `edits[${index}]`);
    const path = requiredString(edit.path, `edits[${index}].path`);
    const target = await confinedWritablePath(context, path);
    const existing = pending.get(target);
    const original = existing?.original ?? (await readFileCapped(target)).toString('utf8');
    const current = existing?.text ?? original;
    const applied = applyExactEdit(
      current,
      requiredString(edit.oldText, `edits[${index}].oldText`),
      requiredString(edit.newText, `edits[${index}].newText`, true),
      boolean(edit.replaceAll, `edits[${index}].replaceAll`) ?? false,
      path,
    );
    assertFileSize(applied.text);
    pending.set(target, {
      path: existing?.path ?? path,
      target,
      original,
      text: applied.text,
      replacements: (existing?.replacements ?? 0) + applied.replacements,
    });
  }
  const written: PendingRepoEdit[] = [];
  try {
    for (const entry of pending.values()) {
      // Recorded BEFORE the write: the open truncates, so a write that fails
      // part-way has already clobbered this file and it needs restoring too.
      written.push(entry);
      await writeFileNoFollow(entry.target, entry.text);
    }
  } catch {
    await Promise.allSettled(written.map((entry) => writeFileNoFollow(entry.target, entry.original)));
    throw new DirectToolError('tool_failed', 'multi-edit commit failed; completed writes were rolled back');
  }
  return result('repo_multi_edit', { files: [...pending.values()].map((value) => ({ path: value.path, replacements: value.replacements, bytes: Buffer.byteLength(value.text) })) });
}

/**
 * Which sessions exist, what each is doing, and who launched it.
 *
 * `collections.query` already answers this (`kinds: ['work_session']` with
 * `filters.sessionStatus|sessionOutcome|launchedBy`), but nothing on this
 * surface said so: the one query guide shows a task filter, and the launcher is
 * a `launched_by` edge that neither `entities.children` nor
 * `entities.hierarchy` follows. So a coordinator that had spawned three workers
 * could not ask which were still running without knowing the filter names.
 *
 * The rows are cut down to the facts that place a session — the same eight the
 * CLI's `tm8 session list` prints — because a full collection row carries the
 * whole runtime state and a page of fifty of them is most of a context window.
 */
async function sessionList(args: Record<string, unknown>, context: DirectToolContext) {
  if (!context.spaceId) throw new DirectToolError('thread_scope_unavailable', 'thread Space scope is unavailable');
  const filters: Record<string, unknown> = {};
  const status = enumList(args.status, 'status', SESSION_STATUSES);
  if (status.length > 0) filters.sessionStatus = status;
  const outcome = enumList(args.outcome, 'outcome', SESSION_OUTCOMES);
  if (outcome.length > 0) filters.sessionOutcome = outcome;
  const launchers = args.launchedBy === undefined
    ? []
    : boundedArray(args.launchedBy, 'launchedBy', 1, MAX_LAUNCHERS).map((id, index) => requiredString(id, `launchedBy[${index}]`));
  if (boolean(args.mine, 'mine') === true) {
    if (!context.chatId) {
      throw new DirectToolError('invalid_input', 'mine lists what THIS chat launched, and this runtime did not name its chat; pass launchedBy:[<chat-or-session-id>] instead');
    }
    launchers.push(context.chatId);
  }
  if (launchers.length > 0) {
    const unique = [...new Set(launchers)];
    if (unique.length > MAX_LAUNCHERS) throw new DirectToolError('invalid_input', `launchedBy must contain 1-${MAX_LAUNCHERS} items`);
    filters.launchedBy = unique;
  }
  const body: Record<string, unknown> = {
    spaceId: context.spaceId,
    kinds: ['work_session'],
    limit: integer(args.limit, 'limit', 1, 100) ?? 50,
  };
  if (Object.keys(filters).length > 0) body.filters = filters;
  const cursor = optionalString(args.cursor, 'cursor');
  if (cursor) body.cursor = cursor;
  const data = await context.transport.invoke('collections.query', { body }) as { page?: { items?: unknown; nextCursor?: unknown } } | undefined;
  const items = Array.isArray(data?.page?.items) ? data.page.items as unknown[] : [];
  const nextCursor = data?.page?.nextCursor;
  return result('session_list', {
    sessions: items.map(sessionFacts),
    ...(typeof nextCursor === 'string' && nextCursor.length > 0 ? { nextCursor } : {}),
  });
}

/** One collection row, cut to what places a session: process, work, who, launcher. */
function sessionFacts(raw: unknown): Record<string, unknown> {
  const row = raw !== null && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const state = row.state !== null && typeof row.state === 'object' ? row.state as Record<string, unknown> : {};
  const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
  const teammate = state.teammate !== null && typeof state.teammate === 'object'
    ? text((state.teammate as Record<string, unknown>).displayName)
    : null;
  return {
    id: text(row.id),
    title: text(row.title),
    status: text(state.status) ?? text(state.runtimeState),
    outcome: text(state.outcome),
    teammate,
    agentTool: text(state.agentTool),
    // null is a fact here — a person launched it — so the key is always present.
    launchedBy: text(state.launchedBy),
  };
}

/** Every value of an optional enum array, refused by name when one is not in the enum. */
function enumList<T extends string>(raw: unknown, field: string, allowed: readonly T[]): T[] {
  if (raw === undefined) return [];
  const values = boundedArray(raw, field, 0, allowed.length);
  for (const value of values) {
    if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
      throw new DirectToolError('invalid_input', `${field} must be any of ${allowed.join(', ')}`);
    }
  }
  return [...new Set(values as T[])];
}

async function sessionTranscript(args: Record<string, unknown>, context: DirectToolContext, tail: boolean) {
  const sessionId = requiredString(args.sessionId, 'sessionId');
  await confinedEntity(context, sessionId, 'work_session');
  const last = integer(args.last, 'last', 1, tail ? 100 : 200) ?? (tail ? 20 : 200);
  const data = await context.transport.invoke('execution.transcript', { params: { workSessionId: sessionId }, query: { last: String(last) } });
  return result(tail ? 'session_tail' : 'session_transcript', { data });
}

async function sessionFollowup(args: Record<string, unknown>, context: DirectToolContext) {
  const sessionId = requiredString(args.sessionId, 'sessionId');
  const body = requiredString(args.body, 'body');
  await confinedEntity(context, sessionId, 'work_session');
  const data = await context.transport.invoke('messages.post', { body: { anchorIds: [sessionId], body, clientMutationId: randomUUID() } });
  return result('session_followup', { data });
}

async function sessionStop(args: Record<string, unknown>, context: DirectToolContext) {
  const sessionId = requiredString(args.sessionId, 'sessionId');
  await confinedEntity(context, sessionId, 'work_session');
  // Spec D1 §4.2 (301): terminating an OPEN session must say what happens to
  // its work. This tool is "stop", so the default is stop-without-completing;
  // `outcome: 'complete'` completes it first. A completed session ignores it.
  const outcome = args.outcome === 'complete' ? 'complete' : 'stop';
  const data = await context.transport.invoke('execution.terminate', {
    params: { id: sessionId },
    body: { force: boolean(args.force, 'force') ?? false, outcome },
  });
  return result('session_stop', { data });
}

function explainDiagram(args: Record<string, unknown>) {
  const source = boundedString(args.source, 'source', MAX_EXPLANATION_BYTES);
  const caption = optionalBoundedString(args.caption, 'caption', 2_000);
  if (source.includes('```')) {
    throw new DirectToolError('invalid_input', 'source must be bare Mermaid syntax without a Markdown fence');
  }
  return result('explain_diagram', {
    presentation: 'mermaid',
    title: boundedString(args.title, 'title', 200),
    source,
    ...(caption ? { caption } : {}),
  });
}

interface ExplanationGraphNode {
  id: string;
  label: string;
  description?: string;
  entityId?: string;
  kind?: string;
}

interface ExplanationGraphEdge {
  from: string;
  to: string;
  label: string;
  basis: 'persisted' | 'inferred';
  edgeId?: string;
  relationshipType?: string;
}

async function explainGraph(args: Record<string, unknown>, context: DirectToolContext) {
  const nodeRows = boundedArray(args.nodes, 'nodes', 1, 16);
  const edgeRows = boundedArray(args.edges, 'edges', 0, 32);
  const nodes: ExplanationGraphNode[] = nodeRows.map((raw, index) => {
    const node = objectOf(raw, `nodes[${index}]`);
    const entityId = optionalBoundedString(node.entityId, `nodes[${index}].entityId`, 100);
    const description = optionalBoundedString(node.description, `nodes[${index}].description`, 500);
    const kind = optionalBoundedString(node.kind, `nodes[${index}].kind`, 80);
    if (entityId && !UUID.test(entityId)) {
      throw new DirectToolError('invalid_input', `nodes[${index}].entityId must be a UUID`);
    }
    return {
      id: boundedString(node.id, `nodes[${index}].id`, 80),
      label: boundedString(node.label, `nodes[${index}].label`, 160),
      ...(description ? { description } : {}),
      ...(entityId ? { entityId } : {}),
      ...(kind ? { kind } : {}),
    };
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (byId.size !== nodes.length) throw new DirectToolError('invalid_input', 'graph node ids must be unique');

  const focusNodeId = optionalBoundedString(args.focusNodeId, 'focusNodeId', 80);
  const caption = optionalBoundedString(args.caption, 'caption', 2_000);
  if (focusNodeId && !byId.has(focusNodeId)) {
    throw new DirectToolError('invalid_input', 'focusNodeId must name one of the graph nodes');
  }

  const edges: ExplanationGraphEdge[] = edgeRows.map((raw, index) => {
    const edge = objectOf(raw, `edges[${index}]`);
    const from = boundedString(edge.from, `edges[${index}].from`, 80);
    const to = boundedString(edge.to, `edges[${index}].to`, 80);
    if (!byId.has(from) || !byId.has(to)) {
      throw new DirectToolError('invalid_input', `edges[${index}] must reference existing node ids`);
    }
    if (edge.basis !== 'persisted' && edge.basis !== 'inferred') {
      throw new DirectToolError('invalid_input', `edges[${index}].basis must be persisted or inferred`);
    }
    const edgeId = optionalBoundedString(edge.edgeId, `edges[${index}].edgeId`, 100);
    const relationshipType = optionalBoundedString(
      edge.relationshipType,
      `edges[${index}].relationshipType`,
      100,
    );
    if (edge.basis === 'persisted' && (!edgeId || !UUID.test(edgeId) || !relationshipType)) {
      throw new DirectToolError(
        'invalid_input',
        `edges[${index}] marked persisted must include a UUID edgeId and relationshipType`,
      );
    }
    return {
      from,
      to,
      label: boundedString(edge.label, `edges[${index}].label`, 120),
      basis: edge.basis,
      ...(edgeId ? { edgeId } : {}),
      ...(relationshipType ? { relationshipType } : {}),
    };
  });

  await Promise.all(nodes.flatMap((node) => node.entityId
    ? [confinedEntity(context, node.entityId)]
    : []));
  await Promise.all(edges.flatMap((edge, index) => edge.basis === 'persisted'
    ? [verifyPersistedExplanationEdge(context, byId, edge, index)]
    : []));

  return result('explain_graph', {
    presentation: 'focused_graph',
    title: boundedString(args.title, 'title', 200),
    ...(caption ? { caption } : {}),
    ...(focusNodeId ? { focusNodeId } : {}),
    nodes,
    edges,
  });
}

async function verifyPersistedExplanationEdge(
  context: DirectToolContext,
  nodes: ReadonlyMap<string, ExplanationGraphNode>,
  edge: ExplanationGraphEdge,
  index: number,
): Promise<void> {
  const sourceId = nodes.get(edge.from)?.entityId;
  const targetId = nodes.get(edge.to)?.entityId;
  if (!sourceId || !targetId || !edge.edgeId || !edge.relationshipType) {
    throw new DirectToolError(
      'invalid_input',
      `edges[${index}] marked persisted must connect two real tm8 entity nodes`,
    );
  }
  const page = await context.transport.invoke('entities.connections', {
    params: { id: sourceId },
    query: {
      direction: 'outgoing',
      peerId: targetId,
      type: edge.relationshipType,
      limit: '50',
    },
  }) as { items?: Array<{ id?: unknown; type?: unknown; source?: { id?: unknown }; target?: { id?: unknown } }> };
  const verified = page.items?.some((candidate) => (
    candidate.id === edge.edgeId
    && candidate.type === edge.relationshipType
    && candidate.source?.id === sourceId
    && candidate.target?.id === targetId
  ));
  if (!verified) {
    throw new DirectToolError(
      'conflict',
      `edges[${index}] is marked persisted but no matching tm8 edge is visible in this Space`,
    );
  }
}

interface CodeHighlight {
  startLine: number;
  endLine: number;
  label?: string;
  tone: 'focus' | 'note' | 'warning';
}

async function explainCode(args: Record<string, unknown>, context: DirectToolContext) {
  const path = optionalBoundedString(args.path, 'path', 4_096);
  const suppliedCode = args.code === undefined
    ? undefined
    : boundedString(args.code, 'code', MAX_EXPLANATION_BYTES, true);
  if ((path ? 1 : 0) + (suppliedCode !== undefined ? 1 : 0) !== 1) {
    throw new DirectToolError('invalid_input', 'supply exactly one of path or code');
  }

  if (path) {
    const target = await confinedExistingPath(context, path);
    const bytes = await readFileCapped(target);
    if (bytes.includes(0)) throw new DirectToolError('invalid_input', 'path must name a UTF-8 text file');
    const lines = bytes.toString('utf8').split('\n');
    const startLine = integer(args.startLine, 'startLine', 1, 1_000_000) ?? 1;
    if (startLine > lines.length) throw new DirectToolError('invalid_input', 'startLine is past the end of the file');
    const requestedEnd = integer(args.endLine, 'endLine', 1, 1_000_000)
      ?? Math.min(lines.length, startLine + 199);
    if (requestedEnd < startLine || requestedEnd - startLine + 1 > MAX_EXPLANATION_LINES) {
      throw new DirectToolError('invalid_input', `code range must contain 1-${MAX_EXPLANATION_LINES} lines`);
    }
    const endLine = Math.min(requestedEnd, lines.length);
    const code = lines.slice(startLine - 1, endLine).join('\n');
    if (Buffer.byteLength(code) > MAX_EXPLANATION_BYTES) {
      throw new DirectToolError('payload_too_large', `code excerpt exceeds ${MAX_EXPLANATION_BYTES} bytes`);
    }
    return result('explain_code', {
      presentation: 'code',
      sourceKind: 'repository',
      title: optionalBoundedString(args.title, 'title', 200) ?? basename(path),
      path,
      language: optionalBoundedString(args.language, 'language', 80) ?? languageForPath(path),
      code,
      startLine,
      endLine,
      totalLines: lines.length,
      highlights: normalizeCodeHighlights(args.highlights, startLine, endLine),
    });
  }

  const code = suppliedCode ?? '';
  const codeLines = code.split('\n').length;
  if (codeLines > MAX_EXPLANATION_LINES) {
    throw new DirectToolError('payload_too_large', `illustrative code exceeds ${MAX_EXPLANATION_LINES} lines`);
  }
  const startLine = integer(args.startLine, 'startLine', 1, 1_000_000) ?? 1;
  const endLine = startLine + codeLines - 1;
  return result('explain_code', {
    presentation: 'code',
    sourceKind: 'illustrative',
    title: optionalBoundedString(args.title, 'title', 200) ?? 'Illustrative code',
    language: optionalBoundedString(args.language, 'language', 80) ?? 'text',
    code,
    startLine,
    endLine,
    totalLines: codeLines,
    highlights: normalizeCodeHighlights(args.highlights, startLine, endLine),
  });
}

function normalizeCodeHighlights(raw: unknown, firstLine: number, lastLine: number): CodeHighlight[] {
  return boundedArray(raw ?? [], 'highlights', 0, 24).map((item, index) => {
    const row = objectOf(item, `highlights[${index}]`);
    const startLine = requiredInteger(row.startLine, `highlights[${index}].startLine`, 1, 1_000_000);
    const endLine = requiredInteger(row.endLine, `highlights[${index}].endLine`, 1, 1_000_000);
    if (startLine > endLine || startLine < firstLine || endLine > lastLine) {
      throw new DirectToolError(
        'invalid_input',
        `highlights[${index}] must fall inside displayed lines ${firstLine}-${lastLine}`,
      );
    }
    if (row.tone !== undefined && !['focus', 'note', 'warning'].includes(String(row.tone))) {
      throw new DirectToolError('invalid_input', `highlights[${index}].tone is invalid`);
    }
    const label = optionalBoundedString(row.label, `highlights[${index}].label`, 500);
    return {
      startLine,
      endLine,
      ...(label ? { label } : {}),
      tone: (row.tone as CodeHighlight['tone'] | undefined) ?? 'focus',
    };
  });
}

async function createChatFile(args: Record<string, unknown>, context: DirectToolContext) {
  const { spaceId, transport } = context;
  if (!spaceId || !transport.transferFile) throw new DirectToolError('thread_scope_unavailable', 'File creation is unavailable');
  if ((args.path === undefined) === (args.content === undefined)) {
    throw new DirectToolError('invalid_input', 'Provide exactly one of path or content');
  }
  const path = args.path === undefined ? null : boundedString(args.path, 'path', 4096);
  const name = boundedString(args.name ?? (path && basename(path)), 'name', 500);
  const inferred = inferMediaType(name);
  const mimeType = boundedString(args.mimeType ?? inferred ?? 'application/octet-stream', 'mimeType', 200).toLowerCase();
  if (!path && inferred && inferred !== mimeType) {
    throw new DirectToolError('invalid_input', 'Use the media type matching the filename or omit mimeType.');
  }
  const caption = args.caption === undefined ? undefined : boundedString(args.caption, 'caption', 1000);
  if (/[\\/\x00-\x1f\x7f]/.test(name) || !/^[a-z0-9][a-z0-9.+_-]*\/[a-z0-9][a-z0-9.+_-]*$/.test(mimeType)) {
    throw new DirectToolError('invalid_input', 'Use a plain filename and media type without parameters');
  }

  // Hash and stream the same open file. Large videos stay out of both the
  // transcript and the MCP process heap. Do not follow links to other files.
  let bytes: Buffer | null = null;
  if (!path) {
    try {
      bytes = await generateDocument(name, mimeType, boundedString(args.content, 'content', MAX_EXPLANATION_BYTES, true));
    } catch (error) {
      if (error instanceof DocumentInputError) throw new DirectToolError('invalid_input', error.message);
      throw error;
    }
  }
  const handle = path ? await open(await confinedWritablePath(context, path),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK) : null;
  try {
    const info = await handle?.stat();
    if (info && (!info.isFile() || info.nlink !== 1)) throw new DirectToolError('invalid_input', 'Use a regular file');
    const sizeBytes = info?.size ?? bytes!.length;
    if (!sizeBytes) throw new DirectToolError('invalid_input', 'Cannot upload an empty file');
    if (sizeBytes > FILE_MAX_SIZE_BYTES_DEFAULT) throw new DirectToolError('payload_too_large', 'File exceeds the upload limit');
    async function* chunks() {
      if (handle) yield* handle.createReadStream({ start: 0, autoClose: false });
      else if (bytes?.length) yield bytes;
    }
    const hash = createHash('sha256');
    for await (const chunk of chunks()) hash.update(chunk);
    const grant = await transport.invoke('files.uploadInit', { body: {
      spaceId, name, mime: mimeType, sizeBytes, checksumSha256: hash.digest('hex'), clientMutationId: randomUUID(),
    } }) as FileUploadGrant;
    if (!UUID.test(grant?.uploadId)) throw new DirectToolError('upstream_error', 'Invalid upload grant');
    const params = { uploadId: grant.uploadId };
    try {
      await transport.transferFile(grant, chunks(), sizeBytes);
      const completed = await transport.invoke('files.uploadComplete', {
        params, body: { clientMutationId: randomUUID() },
      }) as { entity?: { id?: string } };
      const fileEntityId = completed?.entity?.id;
      if (!fileEntityId || !UUID.test(fileEntityId)) throw new DirectToolError('upstream_error', 'File id unavailable');
      return result('file_create', {
        presentation: 'asset', fileEntityId, name, mimeType, sizeBytes, title: name, alt: caption ?? name, caption,
      });
    } catch (error) {
      await transport.invoke('files.uploadAbort', { params, body: { clientMutationId: randomUUID() } }).catch(() => {});
      throw error;
    }
  } finally {
    await handle?.close();
  }
}

async function explainAsset(args: Record<string, unknown>, context: DirectToolContext) {
  const fileEntityId = boundedString(args.fileEntityId, 'fileEntityId', 100);
  if (!UUID.test(fileEntityId)) throw new DirectToolError('invalid_input', 'fileEntityId must be a UUID');
  const detail = await confinedEntityDetail(context, fileEntityId, 'file');
  const content = objectOf(detail.content, 'file content');
  const name = boundedString(content.name, 'file content.name', 1_000);
  const mimeType = boundedString(content.mimeType, 'file content.mimeType', 200);
  const sizeBytes = requiredInteger(content.sizeBytes, 'file content.sizeBytes', 0, Number.MAX_SAFE_INTEGER);
  const caption = optionalBoundedString(args.caption, 'caption', 2_000);
  return result('explain_asset', {
    presentation: 'asset',
    fileEntityId,
    name,
    mimeType,
    sizeBytes,
    title: optionalBoundedString(args.title, 'title', 200) ?? name,
    alt: optionalBoundedString(args.alt, 'alt', 500) ?? name,
    ...(caption ? { caption } : {}),
  });
}

function languageForPath(path: string): string {
  return ({
    '.c': 'c', '.cc': 'cpp', '.cpp': 'cpp', '.css': 'css', '.go': 'go', '.html': 'html',
    '.java': 'java', '.js': 'javascript', '.jsx': 'jsx', '.json': 'json', '.md': 'markdown',
    '.py': 'python', '.rb': 'ruby', '.rs': 'rust', '.sh': 'shell', '.sql': 'sql',
    '.ts': 'typescript', '.tsx': 'tsx', '.yaml': 'yaml', '.yml': 'yaml',
  } as Record<string, string>)[extname(path).toLowerCase()] ?? 'text';
}

async function docCreate(args: Record<string, unknown>, context: DirectToolContext) {
  const spaceId = requiredString(args.spaceId, 'spaceId');
  assertThreadSpace(context, spaceId);
  const body: Record<string, unknown> = {
    spaceId, kind: 'doc',
    title: requiredString(args.title, 'title'),
    content: { kind: 'doc', body: requiredString(args.body, 'body', true), format: 'markdown' },
    clientMutationId: randomUUID(),
  };
  const attachTo = optionalString(args.attachTo, 'attachTo');
  if (attachTo) {
    await confinedEntity(context, attachTo);
    body.attachTo = { entityId: attachTo, edgeType: 'attached_to' };
  }
  return result('doc_create', { data: await context.transport.invoke('entities.create', { body }) });
}

/**
 * `form_create` — forms.create with the spec checked against the contract's
 * question-type registry FIRST, as the CLI does: a bad option list or an
 * unknown type comes back as one invalid_input naming every issue, and nothing
 * is sent. The raw spec (not the parsed one) goes on the wire: the Server
 * applies its own defaults and validates again in SQL.
 */
async function formCreate(args: Record<string, unknown>, context: DirectToolContext) {
  const spaceId = requiredString(args.spaceId, 'spaceId');
  assertThreadSpace(context, spaceId);
  const spec: Record<string, unknown> = { title: args.title, questions: args.questions };
  for (const key of ['description', 'sections', 'settings', 'attachTo'] as const) {
    if (args[key] !== undefined) spec[key] = args[key];
  }
  const checked = FormSpecSchema.safeParse(spec);
  if (!checked.success) {
    throw new DirectToolError('invalid_input', `form spec is invalid: ${checked.error.issues
      .map((i) => `${i.path.join('.') || '(spec)'}: ${i.message}`).join('; ')}`, false, { issues: checked.error.issues });
  }
  for (const taskId of checked.data.attachTo ?? []) await confinedEntity(context, taskId);
  const data = await context.transport.invoke('forms.create', {
    body: { ...spec, spaceId, open: true, clientMutationId: randomUUID() },
  }) as Record<string, unknown>;
  const entity = (data.entity ?? {}) as Record<string, unknown>;
  const content = (entity.content ?? {}) as Record<string, unknown>;
  return result('form_create', {
    formId: entity.id ?? null,
    version: entity.version ?? null,
    status: content.status ?? null,
    url: data.url ?? null,
    requestingSessionId: data.requestingSessionId ?? null,
    attachedTo: data.attachedTo ?? [],
    next: 'The answer arrives as a form_response turn. Read one with forms.responses.get (tm8_read).',
  });
}

async function docUpdate(args: Record<string, unknown>, context: DirectToolContext) {
  const docId = requiredString(args.docId, 'docId');
  await confinedEntity(context, docId, 'doc');
  const body: Record<string, unknown> = {
    expectedVersion: requiredInteger(args.expectedVersion, 'expectedVersion', 1, 1_000_000),
    content: { kind: 'doc', body: requiredString(args.body, 'body', true), format: 'markdown' },
  };
  const title = optionalString(args.title, 'title');
  if (title) body.title = title;
  return result('doc_update', { data: await context.transport.invoke('entities.patch', { params: { id: docId }, body }) });
}

async function artifactCreate(args: Record<string, unknown>, context: DirectToolContext) {
  const spaceId = requiredString(args.spaceId, 'spaceId');
  assertThreadSpace(context, spaceId);
  const body: Record<string, unknown> = {
    spaceId, name: requiredString(args.name, 'name'), clientMutationId: randomUUID(),
  };

  // Two ways in. A caller that already holds a valid tm8.web-artifact/1 manifest
  // passes it through verbatim (the CLI and CI builds do this). A model calling
  // from chat supplies plain source files and we derive the manifest here —
  // sha256, size, mediaType and byte-ordering are mechanical, and asking a model
  // to produce them by hand is what kept chat artifacts from ever being created.
  if (args.manifest !== undefined) {
    body.manifest = requiredObject(args.manifest, 'manifest');
    if (args.files !== undefined) body.files = args.files;
  } else {
    const built = buildArtifactBundle(args.files, optionalString(args.entrypoint, 'entrypoint'));
    body.manifest = built.manifest;
    body.files = built.files;
  }

  const description = optionalString(args.description, 'description');
  if (description !== undefined) body.description = description;
  const sourceWorkSessionId = optionalString(args.sourceWorkSessionId, 'sourceWorkSessionId');
  if (sourceWorkSessionId) {
    await confinedEntity(context, sourceWorkSessionId, 'work_session');
    body.sourceWorkSessionId = sourceWorkSessionId;
  }
  return result('artifact_create', { data: await context.transport.invoke('artifacts.create', { body }) });
}

/** Path-extension → media type, restricted to the frozen contract allowlist. */
const ARTIFACT_EXTENSION_MEDIA_TYPES: Readonly<Record<string, ArtifactMediaType>> = Object.freeze({
  '.html': 'text/html', '.htm': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain', '.md': 'text/plain',
});

/**
 * Turn model-authored `{path, content|contentBase64, mediaType?}` entries into the
 * strict manifest plus the inline base64 payload the create command expects.
 * Everything the server verifies (hash, size, ordering, entrypoint membership) is
 * computed from the same bytes we send, so a well-formed call cannot disagree.
 */
function buildArtifactBundle(
  rawFiles: unknown,
  entrypointArgument: string | undefined,
): { manifest: Record<string, unknown>; files: { path: string; contentBase64: string }[] } {
  const entries = boundedArray(rawFiles, 'files', 1, ARTIFACT_MAX_FILES);

  const built = entries.map((entry, index) => {
    const file = objectOf(entry, `files[${index}]`);
    const path = requiredString(file.path, `files[${index}].path`);
    const pathProblem = artifactPathError(path);
    if (pathProblem) throw new DirectToolError('invalid_input', `files[${index}].path ${pathProblem}`);

    const hasText = file.content !== undefined;
    const hasBinary = file.contentBase64 !== undefined;
    if (hasText === hasBinary) {
      throw new DirectToolError('invalid_input', `files[${index}] needs exactly one of content or contentBase64`);
    }

    let bytes: Buffer;
    if (hasText) {
      bytes = Buffer.from(requiredString(file.content, `files[${index}].content`, true), 'utf8');
    } else {
      const encoded = requiredString(file.contentBase64, `files[${index}].contentBase64`, true);
      bytes = Buffer.from(encoded, 'base64');
      // Buffer.from silently drops invalid base64; re-encoding proves a round trip.
      if (bytes.toString('base64').replace(/=+$/, '') !== encoded.replace(/[\s=]+/g, '')) {
        throw new DirectToolError('invalid_input', `files[${index}].contentBase64 is not valid base64`);
      }
    }
    if (bytes.byteLength > ARTIFACT_MAX_FILE_BYTES) {
      throw new DirectToolError('payload_too_large', `files[${index}] exceeds ${ARTIFACT_MAX_FILE_BYTES} bytes`);
    }

    const mediaType = artifactMediaType(file.mediaType, path, index);
    return {
      path,
      mediaType,
      size: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      contentBase64: bytes.toString('base64'),
    };
  });

  const total = built.reduce((sum, file) => sum + file.size, 0);
  if (total > ARTIFACT_MAX_TOTAL_BYTES) {
    throw new DirectToolError('payload_too_large', `bundle exceeds ${ARTIFACT_MAX_TOTAL_BYTES} bytes`);
  }

  // The contract requires ascending UTF-8 byte order and rejects re-sorting on the
  // server, so the ordering has to be settled before the hash is taken — here.
  built.sort((a, b) => Buffer.compare(Buffer.from(a.path, 'utf8'), Buffer.from(b.path, 'utf8')));
  for (let i = 1; i < built.length; i++) {
    if (built[i - 1]!.path === built[i]!.path) {
      throw new DirectToolError('invalid_input', `files contains duplicate path "${built[i]!.path}"`);
    }
  }

  const entrypoint = entrypointArgument ?? defaultArtifactEntrypoint(built.map((file) => file.path));
  if (!built.some((file) => file.path === entrypoint)) {
    throw new DirectToolError('invalid_input', `entrypoint "${entrypoint}" is not one of the supplied file paths`);
  }

  return {
    manifest: {
      schema: ARTIFACT_MANIFEST_SCHEMA_ID,
      runtime: ARTIFACT_RUNTIME_ID,
      entrypoint,
      files: built.map(({ path, mediaType, size, sha256 }) => ({ path, mediaType, size, sha256 })),
    },
    files: built.map(({ path, contentBase64 }) => ({ path, contentBase64 })),
  };
}

function artifactMediaType(raw: unknown, path: string, index: number): ArtifactMediaType {
  if (raw !== undefined) {
    const declared = requiredString(raw, `files[${index}].mediaType`);
    if (!(ARTIFACT_MEDIA_TYPES as readonly string[]).includes(declared)) {
      throw new DirectToolError('invalid_input', `files[${index}].mediaType "${declared}" is not an allowed artifact media type`);
    }
    return declared as ArtifactMediaType;
  }
  const extension = extname(path).toLowerCase();
  const inferred = ARTIFACT_EXTENSION_MEDIA_TYPES[extension];
  if (!inferred) {
    throw new DirectToolError('invalid_input', `files[${index}] needs an explicit mediaType: cannot infer one from "${path}"`);
  }
  return inferred;
}

function defaultArtifactEntrypoint(paths: string[]): string {
  if (paths.includes('index.html')) return 'index.html';
  const html = paths.filter((path) => path.endsWith('.html') || path.endsWith('.htm'));
  if (html.length === 1) return html[0]!;
  throw new DirectToolError(
    'invalid_input',
    'cannot infer entrypoint: include an "index.html" or name one explicitly with `entrypoint`',
  );
}

async function webFetch(args: Record<string, unknown>, context: DirectToolContext) {
  const maxBytes = integer(args.maxBytes, 'maxBytes', 1024, 500_000) ?? 200_000;
  const fetched = await fetchPublic(requiredString(args.url, 'url'), context.fetchImpl ?? fetch, maxBytes, true);
  return result('web_fetch', fetched);
}

async function webSearch(args: Record<string, unknown>, context: DirectToolContext) {
  const query = requiredString(args.query, 'query');
  const limit = integer(args.limit, 'limit', 1, 10) ?? 5;
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const fetched = await fetchPublic(url, context.fetchImpl ?? fetch, 300_000, false);
  const html = fetched.raw;
  const links = [...html.matchAll(/<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const results = links.slice(0, limit).map((match) => ({ url: searchResultUrl(match[1] ?? ''), title: htmlToText(match[2] ?? '') }));
  return result('web_search', { query, results, provider: 'duckduckgo-html', truncated: links.length > limit });
}

async function memoryWrite(args: Record<string, unknown>, context: DirectToolContext) {
  const statement = requiredString(args.statement, 'statement');
  const spaceId = requiredString(args.spaceId, 'spaceId');
  assertThreadSpace(context, spaceId);
  // `create_memory` refuses a blank mechanism/subjectScope/doesNotEstablish
  // with SQLSTATE 22023 (090:69-80), so the tool requires them up front: the
  // schema above says so, and this holds the line for a caller that ignores
  // the schema. Nothing is defaulted — the scope fields are what
  // `memory_search` and staleness read, and a placeholder would persist.
  const content: Record<string, unknown> = { statement };
  for (const key of ['mechanism', 'subjectScope', 'doesNotEstablish'] as const) {
    content[key] = requiredString(args[key], key);
  }
  const data = await context.transport.invoke('entities.create', { body: {
    spaceId, kind: 'memory', title: statement.slice(0, 200),
    content, clientMutationId: randomUUID(),
  } });
  return result('memory_write', { data });
}

async function memorySearch(args: Record<string, unknown>, context: DirectToolContext) {
  const query = searchText(args.query);
  const limit = integer(args.limit, 'limit', 1, 50) ?? 10;
  const spaceId = requiredString(args.spaceId, 'spaceId');
  // The same ranked search as `search`, limited to memories. The Server
  // matches over the whole memory text and orders the hits; nothing is
  // ranked or filtered here.
  const page = await searchSpace(context, { spaceId, query, kinds: ['memory'], limit });
  // While the node reads its old content for the first time, old memories are
  // missing from the index. The list of memories is always complete.
  if (page.warnings?.some((warning) => warning.code === 'index_incomplete')) {
    return result('memory_search', { query, items: await listedMemories(context, spaceId, query, limit) });
  }
  return result('memory_search', {
    query,
    items: page.items,
    ...(page.warnings?.length ? { warnings: page.warnings } : {}),
    // Stated only when it explains a short list: memories written a moment
    // ago may still be waiting to be indexed.
    ...(page.index && page.index.pending > 0 ? { index: page.index } : {}),
  });
}

/** Memories that hold any of the words, from the live list; those that hold more of them in what a row shows come first. */
async function listedMemories(
  context: DirectToolContext, spaceId: string, query: string, limit: number,
): Promise<Array<Record<string, unknown>>> {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const data = await context.transport.invoke('collections.query', { body: {
    spaceId, kinds: ['memory'], sort: 'updatedAt_desc', limit: 100, filters: { terms },
  } }) as { page?: { items?: Array<Record<string, unknown>> } };
  const held = (item: Record<string, unknown>): number => {
    const state = (item.state ?? {}) as Record<string, unknown>;
    const text = [item.title, item.excerpt, state.mechanism, state.subjectScope, state.doesNotEstablish]
      .map((part) => String(part ?? '')).join(' ').toLowerCase();
    return terms.filter((term) => text.includes(term)).length;
  };
  return (data?.page?.items ?? [])
    .map((item) => ({ item, held: held(item) }))
    .sort((a, b) => b.held - a.held)
    .slice(0, limit)
    .map(({ item }) => item);
}

/**
 * `search` (docs/features/search/DESIGN.md §13.2): one ranked lookup across
 * the thread's Space. The text half of the reply is a compact rendering, a
 * line or two per hit, and the DTO rides once in `data`; `success` (tools.ts)
 * lifts `textContent` out so the same JSON is not sent twice.
 */
async function search(args: Record<string, unknown>, context: DirectToolContext) {
  const spaceId = requiredString(args.spaceId, 'spaceId');
  const query = searchText(args.query);
  const kinds = searchKinds(args.kinds);
  const limit = integer(args.limit, 'limit', 1, SEARCH_MAX_LIMIT);
  const data = await searchSpace(context, {
    spaceId, query, ...(kinds ? { kinds } : {}), ...(limit === undefined ? {} : { limit }),
  });
  return result('search', { data, textContent: renderSearch(data) });
}

/** The query text, refused here when the Server would refuse it for length. */
function searchText(raw: unknown): string {
  const query = requiredString(raw, 'query');
  if (query.length > SEARCH_MAX_QUERY_CHARS) {
    throw new DirectToolError('invalid_input', `query must be at most ${SEARCH_MAX_QUERY_CHARS} characters`);
  }
  return query;
}

/**
 * Kind names as given. Whether each is a kind is the Server's call; only the
 * shape is checked here, and a comma is refused because the list travels as
 * one comma-separated value.
 */
function searchKinds(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined;
  const kinds = boundedArray(raw, 'kinds', 1, 32).map((kind) => {
    if (typeof kind !== 'string' || kind.trim() === '' || kind.includes(',')) {
      throw new DirectToolError('invalid_input', 'kinds must be entity kind names');
    }
    return kind.trim();
  });
  if (new Set(kinds).size !== kinds.length) throw new DirectToolError('invalid_input', 'kinds must be unique');
  return kinds;
}

async function searchSpace(
  context: DirectToolContext,
  input: { spaceId: string; query: string; kinds?: string[]; limit?: number },
): Promise<SearchResult> {
  assertThreadSpace(context, input.spaceId);
  const data = await context.transport.invoke('search.query', { query: {
    spaceId: input.spaceId,
    q: input.query,
    // One comma-separated value: `GET /v2/search` refuses a repeated key.
    ...(input.kinds ? { kinds: input.kinds.join(',') } : {}),
    ...(input.limit === undefined ? {} : { limit: String(input.limit) }),
  } });
  if (!data || typeof data !== 'object' || !Array.isArray((data as { items?: unknown }).items)) {
    throw new DirectToolError('upstream_error', 'search returned an invalid result');
  }
  return data as SearchResult;
}

/**
 * The text a model reads for a search: per hit, one line of
 * `id  kind  title › at  score` (a message hit adds `on <anchor-id>`, the
 * entity its thread is on) and one indented line of snippet; then the lines
 * that say the list is not the whole answer. Titles and snippets are content
 * from the Space, so each is folded onto one line: text inside a hit cannot
 * start a line that reads as another hit or as a cursor.
 */
function renderSearch(page: SearchResult): string {
  const oneLine = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
  const lines: string[] = [];
  for (const hit of page.items) {
    const where = [oneLine(hit.title), oneLine(hit.at)].filter(Boolean).join(' › ');
    const score = typeof hit.score === 'number' ? hit.score.toFixed(2) : '';
    const anchor = typeof hit.anchorId === 'string' ? `on ${hit.anchorId}` : '';
    lines.push([String(hit.id), String(hit.kind), where, score, anchor].filter(Boolean).join('  '));
    const snippet = oneLine(hit.snippet);
    if (snippet) lines.push(`  ${snippet}`);
  }
  if (page.items.length === 0) lines.push('no hits');
  if (page.omitted > 0) lines.push(`omitted: ${page.omitted} more on this page did not fit the byte budget`);
  if (page.nextCursor) lines.push(`next-cursor: ${page.nextCursor}`);
  for (const warning of page.warnings ?? []) lines.push(`warning ${oneLine(warning.code)}: ${oneLine(warning.message)}`);
  if (page.index && page.index.pending > 0) lines.push(`index: ${page.index.pending} entities are waiting to be indexed`);
  return lines.join('\n');
}

async function gitBranch(context: DirectToolContext) {
  const root = await projectRoot(context);
  const [branch, upstream, head, remote] = await Promise.all([
    git(root, ['branch', '--show-current']), git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], true),
    git(root, ['rev-parse', 'HEAD']), git(root, ['remote', 'get-url', 'origin'], true),
  ]);
  return result('git_branch', {
    branch: branch.trim(), upstream: upstream.trim() || null, head: head.trim(),
    remote: safeGitRemote(remote.trim()),
  });
}

async function gitStatus(args: Record<string, unknown>, context: DirectToolContext) {
  const sessionId = optionalString(args.sessionId, 'sessionId');
  if (sessionId) {
    await confinedEntity(context, sessionId, 'work_session');
    return result('git_status', { data: await context.transport.invoke('execution.gitStatus', { params: { workSessionId: sessionId } }) });
  }
  const root = await projectRoot(context);
  return result('git_status', { status: await git(root, ['status', '--short', '--branch']) });
}

async function gitDiff(args: Record<string, unknown>, context: DirectToolContext) {
  const sessionId = optionalString(args.sessionId, 'sessionId');
  const maxBytes = integer(args.maxBytes, 'maxBytes', 1024, 500_000) ?? 200_000;
  if (sessionId) {
    await confinedEntity(context, sessionId, 'work_session');
    return result('git_diff', { data: await context.transport.invoke('execution.gitDiff', { params: { workSessionId: sessionId }, query: { maxBytes: String(maxBytes) } }) });
  }
  const root = await projectRoot(context);
  const diff = await spawnOutputCapped('git', hardenedGitArgs(['diff', '--no-ext-diff']), root, 20_000, maxBytes);
  return result('git_diff', { diff: diff.stdout, truncated: diff.truncated });
}

async function gitPr(args: Record<string, unknown>, context: DirectToolContext) {
  const sessionId = optionalString(args.sessionId, 'sessionId');
  if (sessionId) {
    const session = await confinedEntity(context, sessionId, 'work_session');
    const data = await context.transport.invoke('graph.query', { body: {
      spaceId: session.spaceId, focusId: sessionId, hops: 2, kinds: ['pull_request'], limit: 50,
    } });
    return result('git_pr', { data });
  }
  const root = await projectRoot(context);
  const branch = (await git(root, ['branch', '--show-current'])).trim();
  const remote = (await git(root, ['remote', 'get-url', 'origin'], true)).trim();
  const safeRemote = safeGitRemote(remote);
  const repository = githubRepository(safeRemote ?? '');
  return result('git_pr', { branch, remote: safeRemote, pullRequestUrl: null, compareUrl: repository && branch ? `https://github.com/${repository}/compare/${encodeURIComponent(branch)}?expand=1` : null });
}

function assertThreadSpace(context: DirectToolContext, spaceId: string): void {
  if (!context.spaceId) throw new DirectToolError('thread_scope_unavailable', 'thread Space scope is unavailable');
  if (spaceId !== context.spaceId) throw new DirectToolError('forbidden', 'target is outside the chat thread Space');
}

async function confinedEntity(
  context: DirectToolContext,
  entityId: string,
  expectedKind?: string,
): Promise<{ id: string; kind: string; spaceId: string }> {
  const data = await confinedEntityDetail(context, entityId, expectedKind);
  return { id: data.id as string, kind: data.kind as string, spaceId: data.spaceId as string };
}

async function confinedEntityDetail(
  context: DirectToolContext,
  entityId: string,
  expectedKind?: string,
): Promise<Record<string, unknown> & { id: string; kind: string; spaceId: string }> {
  const data = await context.transport.invoke('entities.get', { params: { id: entityId } }) as {
    id?: unknown;
    kind?: unknown;
    spaceId?: unknown;
    [key: string]: unknown;
  };
  if (typeof data.id !== 'string' || typeof data.kind !== 'string' || typeof data.spaceId !== 'string') {
    throw new DirectToolError('upstream_error', 'entity scope check returned an invalid result');
  }
  assertThreadSpace(context, data.spaceId);
  if (expectedKind && data.kind !== expectedKind) {
    throw new DirectToolError('invalid_input', `target must be a ${expectedKind} entity`);
  }
  return data as Record<string, unknown> & { id: string; kind: string; spaceId: string };
}

async function projectRoot(context: DirectToolContext): Promise<string> {
  if (!context.projectRoot) throw new DirectToolError('project_unavailable', 'this thread has no unambiguous linked project checkout');
  try { return await realpath(context.projectRoot); } catch { throw new DirectToolError('project_unavailable', 'the thread project checkout is unavailable'); }
}

function validateRelativePath(path: string): void {
  const components = path.split(/[\\/]+/);
  if (path.includes('\0') || isAbsolute(path) || components.includes('..') || components.includes('.git')) {
    throw new DirectToolError('invalid_input', 'path must be project-relative and may not contain .. or .git');
  }
}

function validateGlobPattern(pattern: string, field: string): void {
  if (pattern.startsWith('!') || pattern.includes('\0') || isAbsolute(pattern) || pattern.split(/[\\/]+/).includes('..')) {
    throw new DirectToolError('invalid_input', `${field} must be a non-negated project-relative glob`);
  }
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

async function confinedExistingPath(context: DirectToolContext, path: string): Promise<string> {
  validateRelativePath(path);
  const root = await projectRoot(context);
  const target = await realpath(resolve(root, path));
  if (!inside(root, target)) throw new DirectToolError('forbidden', 'path escapes the project checkout');
  return target;
}

async function confinedWritablePath(context: DirectToolContext, path: string): Promise<string> {
  validateRelativePath(path);
  const root = await projectRoot(context);
  const target = resolve(root, path);
  if (!inside(root, target)) throw new DirectToolError('forbidden', 'path escapes the project checkout');
  await refuseSymlinkComponents(root, target);
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink() || info.nlink > 1) throw new DirectToolError('forbidden', 'writes through links are not allowed');
    const existing = await realpath(target);
    if (!inside(root, existing)) throw new DirectToolError('forbidden', 'path escapes the project checkout');
    return existing;
  } catch (error) {
    if (error instanceof DirectToolError) throw error;
    if (!isNotFound(error)) throw error;
    let parent = dirname(target);
    for (;;) {
      try {
        const realParent = await realpath(parent);
        if (!inside(root, realParent)) throw new DirectToolError('forbidden', 'path escapes the project checkout');
        return resolve(realParent, relative(parent, target));
      } catch (parentError) {
        if (parentError instanceof DirectToolError) throw parentError;
        if (!isNotFound(parentError)) throw parentError;
        const next = dirname(parent);
        if (next === parent) throw new DirectToolError('forbidden', 'no confined parent exists');
        parent = next;
      }
    }
  }
}

async function refuseSymlinkComponents(root: string, target: string): Promise<void> {
  const suffix = relative(root, target).split(sep).filter(Boolean);
  let current = root;
  for (const component of suffix) {
    current = resolve(current, component);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new DirectToolError('forbidden', 'writes through symlinks are not allowed');
    } catch (error) {
      if (error instanceof DirectToolError) throw error;
      if (isNotFound(error)) return;
      throw error;
    }
  }
}

async function readFileCapped(path: string, maxBytes = MAX_FILE_BYTES): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  const stream = createReadStream(path, { highWaterMark: 64 * 1024 });
  try {
    for await (const raw of stream) {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array);
      total += chunk.byteLength;
      if (total > maxBytes) {
        stream.destroy();
        throw new DirectToolError('payload_too_large', `file exceeds ${maxBytes} bytes`);
      }
      chunks.push(chunk);
    }
  } catch (error) {
    stream.destroy();
    throw error;
  }
  return Buffer.concat(chunks, total);
}

async function writeFileNoFollow(path: string, content: string): Promise<void> {
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0);
  const handle = await open(path, flags, 0o666);
  try { await handle.writeFile(content, 'utf8'); }
  finally { await handle.close(); }
}

function assertFileSize(content: string): void {
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) {
    throw new DirectToolError('payload_too_large', `edited file exceeds ${MAX_FILE_BYTES} bytes`);
  }
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

function applyExactEdit(text: string, oldText: string, newText: string, replaceAll: boolean, path: string) {
  const count = text.split(oldText).length - 1;
  if (count === 0) throw new DirectToolError('conflict', `oldText was not found in ${path}`);
  if (!replaceAll && count !== 1) throw new DirectToolError('conflict', `oldText occurs ${count} times in ${path}; set replaceAll or provide more context`);
  // Not `text.replace(oldText, newText)`: a string replacement expands `$&`,
  // `$$` and `` $` ``, so a newText carrying shell or regex text was written
  // with those sequences rewritten. The edit is exact; so is the splice.
  const at = text.indexOf(oldText);
  return {
    text: replaceAll ? text.split(oldText).join(newText) : text.slice(0, at) + newText + text.slice(at + oldText.length),
    replacements: replaceAll ? count : 1,
  };
}

async function git(root: string, argv: string[], allowFailure = false, maxBuffer = MAX_OUTPUT_BYTES): Promise<string> {
  try { return (await execFileAsync('git', hardenedGitArgs(argv), { cwd: root, timeout: 20_000, maxBuffer, encoding: 'utf8' })).stdout; }
  catch (error) {
    if (allowFailure) return '';
    throw new DirectToolError('git_failed', 'git command failed');
  }
}

function hardenedGitArgs(argv: string[]): string[] {
  return ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...argv];
}

async function spawnOutputCapped(
  command: string,
  argv: string[],
  cwd: string,
  timeoutMs: number,
  maxBytes: number,
): Promise<{ stdout: string; truncated: boolean }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, argv, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let truncated = false;
    let stderrBytes = 0;
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (raw: Buffer) => {
      if (truncated) return;
      const remaining = maxBytes - bytes;
      if (raw.byteLength > remaining) {
        if (remaining > 0) chunks.push(raw.subarray(0, remaining));
        bytes += Math.max(remaining, 0);
        truncated = true;
        child.kill('SIGTERM');
        return;
      }
      chunks.push(raw);
      bytes += raw.byteLength;
    });
    child.stderr.on('data', (raw: Buffer) => {
      if (stderrBytes >= 64 * 1024) return;
      const selected = raw.subarray(0, 64 * 1024 - stderrBytes);
      stderr.push(selected);
      stderrBytes += selected.byteLength;
    });
    child.once('error', () => {
      clearTimeout(timer);
      rejectPromise(new DirectToolError('tool_failed', `${command} failed`));
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (truncated) {
        resolvePromise({ stdout: Buffer.concat(chunks, bytes).toString('utf8'), truncated: true });
      } else if (code === 0) {
        resolvePromise({ stdout: Buffer.concat(chunks, bytes).toString('utf8'), truncated: false });
      } else {
        void signal;
        void stderr;
        rejectPromise(new DirectToolError('tool_failed', `${command} failed`));
      }
    });
  });
}

async function fetchPublic(
  urlText: string,
  fetchImpl: typeof fetch,
  maxBytes: number,
  extract = true,
) {
  let url: URL;
  try { url = new URL(urlText); }
  catch { throw new DirectToolError('invalid_input', 'url must be a valid absolute HTTP(S) URL'); }
  for (let redirect = 0; redirect <= 4; redirect += 1) {
    const addresses = await validatePublicUrl(url);
    const dispatcher = pinnedDispatcher(addresses);
    try {
      const init = {
        redirect: 'manual' as const,
        signal: AbortSignal.timeout(15_000),
        headers: { 'user-agent': 'tm8-chat/1.0', accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.1' },
        dispatcher,
      };
      const response = await fetchImpl(url, init as RequestInit);
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location) throw new DirectToolError('upstream_error', `redirect ${response.status} had no location`);
        url = new URL(location, url);
        continue;
      }
      if (!response.ok) throw new DirectToolError('upstream_error', `web request returned ${response.status}`, response.status >= 500);
      const bytes = await readResponseCapped(response, maxBytes);
      const raw = Buffer.from(bytes).toString('utf8');
      const contentType = response.headers.get('content-type') ?? '';
      return { url: url.toString(), status: response.status, contentType, bytes: bytes.byteLength, raw, text: extract && contentType.includes('html') ? htmlToText(raw) : raw };
    } catch (error) {
      if (error instanceof DirectToolError) throw error;
      throw new DirectToolError('upstream_unavailable', 'web request failed', true);
    } finally {
      await dispatcher?.close();
    }
  }
  throw new DirectToolError('upstream_error', 'web request exceeded the redirect limit');
}

async function readResponseCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new DirectToolError('payload_too_large', `web response exceeds ${maxBytes} bytes`);
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new DirectToolError('payload_too_large', `web response exceeds ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

async function validatePublicUrl(url: URL): Promise<ResolvedAddress[]> {
  try {
    return await resolvePublicAddresses(url);
  } catch (error) {
    if (!(error instanceof OutboundGuardError)) throw error;
    if (error.reason === 'invalid_url') throw new DirectToolError('invalid_input', 'URL must be public HTTP(S) without embedded credentials');
    if (error.reason === 'dns') throw new DirectToolError('upstream_unavailable', 'web host could not be resolved', true);
    throw new DirectToolError('forbidden', 'URL resolves to a local or private address');
  }
}

function pinnedDispatcher(addresses: ResolvedAddress[]): Agent {
  const selected = addresses[0];
  if (!selected) throw new DirectToolError('upstream_unavailable', 'web host resolved to no addresses', true);
  return new Agent({
    connect: {
      lookup: (_hostname, options, callback) => {
        if (typeof options === 'object' && options.all) callback(null, [selected]);
        else callback(null, selected.address, selected.family);
      },
    },
  });
}

function htmlToText(html: string): string {
  return decodeHtml(html.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * One pass, so `&amp;lt;` reads `&lt;` and is not decoded twice into `<`. A
 * numeric reference past U+10FFFF is left as written: `String.fromCodePoint`
 * throws on it, which failed the whole fetch on one bad entity.
 */
function decodeHtml(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|apos));/g, (match, dec?: string, hex?: string, name?: string) => {
    if (name) return NAMED_ENTITIES[name]!;
    const point = dec !== undefined ? Number(dec) : Number.parseInt(hex!, 16);
    return point <= 0x10ffff ? String.fromCodePoint(point) : match;
  });
}

function searchResultUrl(href: string): string {
  const decoded = decodeHtml(href);
  try {
    const url = new URL(decoded, 'https://html.duckduckgo.com');
    const target = url.searchParams.get('uddg');
    return target ?? url.toString();
  } catch {
    return decoded;
  }
}

function githubRepository(remote: string): string | null {
  const match = remote.match(/github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/i);
  return match?.[1] ?? null;
}

function safeGitRemote(remote: string): string | null {
  if (/^git@github\.com:[^\s]+$/i.test(remote)) return remote;
  try {
    const url = new URL(remote);
    if (!['https:', 'http:', 'ssh:'].includes(url.protocol) || !url.hostname) return null;
    url.username = '';
    url.password = '';
    return url.toString();
  } catch {
    // Local filesystem remotes would disclose server paths to chat members.
    return null;
  }
}

function result(tool: string, data: Record<string, unknown>): Record<string, unknown> {
  return { schemaVersion: 'tm8.mcp.result.v1', tool, ...data };
}

function objectOf(raw: unknown, field = 'tool arguments'): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new DirectToolError('invalid_input', `${field} must be an object`);
  return raw as Record<string, unknown>;
}

function requiredObject(raw: unknown, field: string): Record<string, unknown> {
  return objectOf(raw, field);
}

function requiredString(raw: unknown, field: string, emptyAllowed = false): string {
  if (typeof raw !== 'string' || (!emptyAllowed && raw.trim() === '')) throw new DirectToolError('invalid_input', `${field} must be ${emptyAllowed ? 'a string' : 'a non-empty string'}`);
  return raw;
}

function boundedString(raw: unknown, field: string, maxBytes: number, emptyAllowed = false): string {
  const value = requiredString(raw, field, emptyAllowed);
  if (Buffer.byteLength(value) > maxBytes) {
    throw new DirectToolError('payload_too_large', `${field} exceeds ${maxBytes} bytes`);
  }
  return value;
}

function optionalString(raw: unknown, field: string): string | undefined {
  if (raw === undefined) return undefined;
  return requiredString(raw, field);
}

function optionalBoundedString(raw: unknown, field: string, maxBytes: number): string | undefined {
  if (raw === undefined) return undefined;
  return boundedString(raw, field, maxBytes);
}

function boundedArray(raw: unknown, field: string, minimum: number, maximum: number): unknown[] {
  if (!Array.isArray(raw) || raw.length < minimum || raw.length > maximum) {
    throw new DirectToolError('invalid_input', `${field} must contain ${minimum}-${maximum} items`);
  }
  return raw;
}

function integer(raw: unknown, field: string, minimum: number, maximum: number): number | undefined {
  if (raw === undefined) return undefined;
  if (!Number.isInteger(raw) || (raw as number) < minimum || (raw as number) > maximum) throw new DirectToolError('invalid_input', `${field} must be an integer from ${minimum} to ${maximum}`);
  return raw as number;
}

function requiredInteger(raw: unknown, field: string, minimum: number, maximum: number): number {
  const value = integer(raw, field, minimum, maximum);
  if (value === undefined) throw new DirectToolError('invalid_input', `${field} is required`);
  return value;
}

function boolean(raw: unknown, field: string): boolean | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'boolean') throw new DirectToolError('invalid_input', `${field} must be a boolean`);
  return raw;
}
