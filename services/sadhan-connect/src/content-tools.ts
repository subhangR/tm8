import { createHash } from 'node:crypto';
import * as z from 'zod';
import { ApiError } from './api.js';
import { access, mutationId, text, title, Tools, uuid, version, withoutUndefined } from './entity-tools.js';
import { AGENTS, READ, WRITE } from './provider.js';

const FILE_LIMIT = 1_000_000;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const key = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).describe('Lowercase letters, numbers and underscores.');
const question = z.object({
  key, title: z.string().trim().min(1).max(500), help: text(4000).optional(), required: z.boolean().default(false),
  type: z.enum(['single_choice', 'multi_choice', 'short_text', 'long_text', 'scale']),
  options: z.array(z.object({ value: z.string().min(1).max(200), label: z.string().min(1).max(500) }).strict()).min(2).max(50).optional().describe('Needed for single_choice and multi_choice.'),
  scaleMax: z.number().int().min(2).max(10).optional().describe('For scale: the top of the scale. It starts at 1.'),
}).strict();
function toQuestion(input: z.output<typeof question>) {
  const choice = input.type.endsWith('_choice');
  if (choice !== Boolean(input.options)) throw new ApiError(400, choice ? 'A choice question needs options.' : 'Only choice questions take options.');
  const { options, scaleMax, ...rest } = input;
  return { ...rest, config: { ...(options ? { options } : {}), ...(input.type === 'scale' && scaleMax ? { max: scaleMax } : {}) } };
}
const pageFile = z.object({ path: z.string().min(1).max(255).regex(/^[A-Za-z0-9._/-]+$/), content: text(FILE_LIMIT) }).strict();
const MEDIA: Record<string, string> = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', svg: 'image/svg+xml' };
/** A web page bundle: the server checks every size and hash again. */
function bundle(files: z.output<typeof pageFile>[]) {
  if (!files.some(file => file.path === 'index.html')) throw new ApiError(400, 'The page needs a file named index.html.');
  const parts = files.map(file => {
    const mediaType = MEDIA[file.path.split('.').pop()!.toLowerCase()];
    if (!mediaType) throw new ApiError(400, 'Page files must be html, css, js, json or svg.');
    const bytes = Buffer.from(file.content, 'utf8');
    return { entry: { path: file.path, mediaType, size: bytes.length, sha256: sha256(bytes) }, inline: { path: file.path, contentBase64: bytes.toString('base64') } };
  }).sort((a, b) => Buffer.compare(Buffer.from(a.entry.path), Buffer.from(b.entry.path)));
  return { manifest: { schema: 'tm8.web-artifact/1', runtime: 'web-static-v1', entrypoint: 'index.html', files: parts.map(part => part.entry) }, files: parts.map(part => part.inline) };
}
const elements = z.array(z.record(z.string(), z.unknown())).max(2000).describe('Excalidraw elements.');

export function addContentTools(t: Tools): void {
  const space = t.connection.spaceId;

  // ---- stories and crafts
  t.add('sadhan_create_story', WRITE, 'Create a story', 'Create a story: a goal that groups tasks and documents. Link items to it with sadhan_link_items and type contains.', { title, description: text(20000).default(''), mutationId },
    async input => t.create('story', input.title, input.mutationId, { description: input.description }));
  t.add('sadhan_update_story', WRITE, 'Edit a story', 'Edit the title, description or status of a story.', { id: uuid, expectedVersion: version, title: title.optional(), description: text(20000).optional(), status: z.string().trim().min(1).max(100).optional().describe('For example to_do, in_progress or done.'), mutationId },
    async input => t.patch(input.id, 'story', input.expectedVersion, input.mutationId, input.title, { description: input.description, status: input.status }));
  t.add('sadhan_create_craft', WRITE, 'Create a craft', 'Create a craft: a set of pages, each of which can be any item. Add pages with sadhan_link_items and type contains.', { title, description: text(20000).default(''), mutationId },
    async input => t.create('craft', input.title, input.mutationId, { description: input.description }));
  t.add('sadhan_update_craft', WRITE, 'Edit a craft', 'Edit the title or description of a craft.', { id: uuid, expectedVersion: version, title: title.optional(), description: text(20000).optional(), mutationId },
    async input => t.patch(input.id, 'craft', input.expectedVersion, input.mutationId, input.title, { description: input.description }));

  // ---- diagrams and drawings
  t.add('sadhan_create_diagram', WRITE, 'Create a diagram', 'Create a diagram from Mermaid text.', { title, mermaid: z.string().trim().min(1).max(50000), mutationId },
    async input => t.create('graph', input.title, input.mutationId, { graphType: 'mermaid', source: input.mermaid }));
  t.add('sadhan_update_diagram', WRITE, 'Edit a diagram', 'Edit the title or Mermaid text of a diagram.', { id: uuid, expectedVersion: version, title: title.optional(), mermaid: z.string().trim().min(1).max(50000).optional(), mutationId },
    async input => {
      const item = await t.read(input.id, ['graph']);
      if (item.state?.graphType !== 'mermaid') throw new ApiError(400, 'Only Mermaid diagrams can be edited here.');
      return t.patch(input.id, 'graph', input.expectedVersion, input.mutationId, input.title, { source: input.mermaid });
    });
  t.add('sadhan_create_drawing', WRITE, 'Create a drawing', 'Create an Excalidraw drawing.', { title, elements, mutationId },
    async input => t.create('drawing', input.title, input.mutationId, { format: 'excalidraw', elements: input.elements }));
  t.add('sadhan_update_drawing', WRITE, 'Edit a drawing', 'Edit a drawing. elements replaces everything on the canvas.', { id: uuid, expectedVersion: version, title: title.optional(), elements: elements.optional(), mutationId },
    async input => t.patch(input.id, 'drawing', input.expectedVersion, input.mutationId, input.title, { elements: input.elements }));

  // ---- forms
  t.add('sadhan_create_form', WRITE, 'Create a form', 'Create a form that people in the space can answer. It stays a draft unless open is true.',
    { title, description: text(8000).optional(), questions: z.array(question).min(1).max(100), open: z.boolean().default(false), mutationId },
    async input => ({ receipt: await t.send('POST', '/v2/forms', withoutUndefined({ spaceId: space, title: input.title, description: input.description, questions: input.questions.map(toQuestion), open: input.open, clientMutationId: input.mutationId })) }));
  t.add('sadhan_update_form', WRITE, 'Edit a form', 'Edit the title or description of a form.', { id: uuid, expectedVersion: version, title: title.optional(), description: text(8000).nullable().optional(), mutationId },
    async input => { await t.current(input.id, input.expectedVersion, ['form']);
      if (input.title === undefined && input.description === undefined) throw new ApiError(400, 'Nothing to change: give at least one field.');
      return { receipt: await t.send('PATCH', `/v2/forms/${input.id}`, withoutUndefined({ expectedVersion: input.expectedVersion, title: input.title, description: input.description, clientMutationId: input.mutationId })) }; });
  t.add('sadhan_add_form_question', WRITE, 'Add a form question', 'Add a question to a form. after is the key of the question it follows.', { id: uuid, expectedVersion: version, question, after: key.optional(), mutationId },
    async input => { await t.current(input.id, input.expectedVersion, ['form']);
      return { receipt: await t.send('POST', `/v2/forms/${input.id}/questions`, withoutUndefined({ expectedVersion: input.expectedVersion, question: toQuestion(input.question), after: input.after, clientMutationId: input.mutationId })) }; });
  t.add('sadhan_remove_form_question', WRITE, 'Remove a form question', 'Remove a question from a form.', { id: uuid, expectedVersion: version, questionKey: key, mutationId },
    async input => { await t.current(input.id, input.expectedVersion, ['form']);
      return { receipt: await t.send('DELETE', `/v2/forms/${input.id}/questions/${input.questionKey}`, { expectedVersion: input.expectedVersion, clientMutationId: input.mutationId }) }; });
  t.add('sadhan_set_form_state', WRITE, 'Open, close or cancel a form', 'Open a form for answers, close it, or cancel it.', { id: uuid, expectedVersion: version, state: z.enum(['open', 'closed', 'cancelled']), mutationId },
    async input => { await t.current(input.id, input.expectedVersion, ['form']);
      return { receipt: await t.send('POST', `/v2/forms/${input.id}/transition`, { expectedVersion: input.expectedVersion, to: input.state, clientMutationId: input.mutationId }) }; });
  t.add('sadhan_list_form_responses', READ, 'Read form answers', 'Read the answers people gave to a form.', { id: uuid },
    async input => { await t.read(input.id, ['form']); return { responses: await t.get(`/v2/forms/${input.id}/responses`) }; });

  // ---- files and web pages
  t.add('sadhan_create_file', WRITE, 'Create a text file', 'Save a text file, such as Markdown, CSV or JSON, optionally attached to an item.',
    { name: z.string().trim().min(1).max(200).regex(/^[^/\\\0]+$/), content: z.string().min(1).max(FILE_LIMIT), mimeType: z.enum(['text/plain', 'text/markdown', 'text/csv', 'application/json']).default('text/plain'), attachTo: uuid.optional(), mutationId },
    async input => {
      if (input.attachTo) await t.read(input.attachTo);
      const bytes = Buffer.from(input.content, 'utf8');
      const grant = z.object({ uploadId: uuid, token: z.string().nullish() }).parse(await t.send('POST', '/v2/files/uploads', { spaceId: space, name: input.name, mime: input.mimeType,
        sizeBytes: bytes.length, checksumSha256: sha256(bytes), clientMutationId: input.mutationId, ...(input.attachTo ? { entityId: input.attachTo } : {}) }));
      await t.api.upload(`/v2/files/uploads/${grant.uploadId}/content`, t.connection.token, grant.token ?? undefined, bytes);
      return { receipt: await t.send('POST', `/v2/files/uploads/${grant.uploadId}/complete`, { clientMutationId: crypto.randomUUID() }) };
    });
  t.add('sadhan_read_file', READ, 'Read a text file', 'Read the text in a file. Files that are not text cannot be read here.', { id: uuid, offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(20000).default(12000) },
    async input => {
      const item = await t.read(input.id, ['file']);
      if (!/^text\/|json|xml|yaml|csv/.test(String(item.state?.mimeType ?? ''))) throw new ApiError(400, 'This file is not text. Open it in Sadhan.');
      const body = await t.api.download(`/v2/files/${input.id}/download`, t.connection.token);
      return { id: item.id, name: item.title, mimeType: item.state?.mimeType, text: body.slice(input.offset, input.offset + input.limit), totalCharacters: body.length,
        nextOffset: input.offset + input.limit < body.length ? input.offset + input.limit : null };
    });
  t.add('sadhan_create_page', WRITE, 'Create a web page', 'Publish a small web page (artifact) inside Sadhan. It needs an index.html; add css, js, json or svg files if useful.', { title, description: text(2000).optional(), files: z.array(pageFile).min(1).max(20), mutationId },
    async input => ({ receipt: await t.send('POST', '/v2/artifacts', withoutUndefined({ spaceId: space, name: input.title, description: input.description, ...bundle(input.files), clientMutationId: input.mutationId })) }));
  t.add('sadhan_update_page', WRITE, 'Update a web page', 'Publish a new version of a web page. The files replace the whole page; earlier versions are kept.', { id: uuid, expectedVersion: version, files: z.array(pageFile).min(1).max(20), mutationId },
    async input => { await t.current(input.id, input.expectedVersion, ['artifact']);
      return { receipt: await t.send('POST', `/v2/artifacts/${input.id}/revisions`, { expectedVersion: input.expectedVersion, ...bundle(input.files), clientMutationId: input.mutationId }) }; });

  // ---- loops run agents on a schedule; projects put code on the server for them
  t.add('sadhan_create_loop', AGENTS, 'Create a loop', 'Create a loop: an AI teammate that runs on a schedule, using the connected person\'s AI account every time. It is created switched off unless enabled is true. Use only when the user asks.',
    { title, teammateId: uuid, schedule: z.string().trim().min(1).max(200).describe('Cron, for example 0 9 * * 1-5 for weekdays at 9.'), timezone: z.string().min(1).max(64).default('UTC').describe('For example Asia/Kolkata.'),
      instructions: z.string().trim().min(1).max(20000), aboutId: uuid.optional().describe('An item the loop works on.'), projectId: uuid.optional(), access, enabled: z.boolean().default(false), mutationId },
    async input => {
      t.requireFullAccess(input.access);
      await t.read(input.teammateId, ['team_member']); if (input.aboutId) await t.read(input.aboutId);
      return { receipt: await t.send('POST', `/v2/spaces/${space}/loops`, { enabled: input.enabled, clientMutationId: input.mutationId, definition: withoutUndefined({ title: input.title, schedule: input.schedule, timezone: input.timezone, action: 'spawn',
        teamMemberId: input.teammateId, subjectId: input.aboutId, prompt: input.instructions, config: { accessMode: input.access, ...(input.projectId ? { projectId: input.projectId } : {}) } }) }) };
    });
  t.add('sadhan_update_loop', AGENTS, 'Edit a loop', 'Edit the title, schedule, instructions or teammate of a loop.', { id: uuid, expectedVersion: version, title: title.optional(), schedule: z.string().trim().min(1).max(200).optional(), timezone: z.string().min(1).max(64).optional(), instructions: z.string().trim().min(1).max(20000).optional(), teammateId: uuid.optional(), mutationId },
    async input => {
      await t.loop(input.id, input.expectedVersion); if (input.teammateId) await t.read(input.teammateId, ['team_member']);
      const definition = withoutUndefined({ title: input.title, schedule: input.schedule, timezone: input.timezone, prompt: input.instructions, teamMemberId: input.teammateId });
      if (!Object.keys(definition).length) throw new ApiError(400, 'Nothing to change: give at least one field.');
      return { receipt: await t.send('PATCH', `/v2/loops/${input.id}`, { expectedVersion: input.expectedVersion, definition, clientMutationId: input.mutationId }) };
    });
  t.add('sadhan_set_loop_enabled', AGENTS, 'Switch a loop on or off', 'Switch a loop on or off.', { id: uuid, expectedVersion: version, enabled: z.boolean(), mutationId },
    async input => {
      // Switching a loop off is always allowed.
      if (input.enabled) await t.loop(input.id, input.expectedVersion); else await t.current(input.id, input.expectedVersion, ['loop']);
      return { receipt: await t.send('POST', `/v2/loops/${input.id}/${input.enabled ? 'enable' : 'disable'}`, { expectedVersion: input.expectedVersion, clientMutationId: input.mutationId }) }; });
  t.add('sadhan_run_loop', AGENTS, 'Run a loop now', 'Run a loop once now. This starts an agent.', { id: uuid, mutationId },
    async input => { await t.loop(input.id); return { receipt: await t.send('POST', `/v2/loops/${input.id}/run`, { clientMutationId: input.mutationId }) }; });
  t.add('sadhan_list_project_folders', AGENTS, 'List project folders', 'List the server folders where a project may be added.', { path: z.string().min(1).max(1000).optional() },
    async input => ({ folders: await t.get(`/v2/project-directories${input.path ? `?path=${encodeURIComponent(input.path)}` : ''}`) }));
  t.add('sadhan_add_github_project', AGENTS, 'Add a project from GitHub', 'Copy a GitHub repository to the Sadhan server and add it to the space as a project. It runs in the background; sadhan_list_projects shows it when it is ready.',
    { repository: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/).describe('owner/repo'), folder: z.string().min(1).max(1000).describe('A folder from sadhan_list_project_folders.'), mutationId },
    async input => ({ receipt: await t.send('POST', `/v2/spaces/${space}/projects/clone`, { repoUrl: input.repository, destinationParent: input.folder, clientMutationId: input.mutationId }) }));
}
