import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';
import { ApiError, type Api, type Connection } from './api.js';
import { log } from './log.js';
import { AGENTS, READ, WRITE } from './provider.js';

/**
 * What a connection may list and read. Left out on purpose: credentials, servers, space links, bridges,
 * MCP servers, tools and containers, which hold access settings or reach other systems.
 */
export const READABLE = ['task', 'doc', 'channel', 'member', 'team_member', 'memory', 'skill', 'spell', 'collection', 'project',
  'work_session', 'chat', 'loop', 'story', 'craft', 'graph', 'drawing', 'artifact', 'form', 'file', 'label', 'pull_request',
  'commit', 'worktree', 'voice_channel'] as const;
/** Posting to these wakes an agent, so it needs the agents permission and its own tool. */
const AGENT_THREADS = ['chat', 'work_session'];
/** Instructions that agents follow when they run. */
const AGENT_KINDS = ['team_member', 'skill', 'spell', 'loop', 'chat', 'work_session'];
const DELETABLE = ['task', 'doc', 'channel', 'memory', 'collection', 'story', 'craft', 'graph', 'drawing', 'form', 'file', 'loop', 'team_member', 'skill'];

export const uuid = z.string().uuid();
export const mutationId = uuid.describe('A new UUID for this requested change. Reuse the same UUID if retrying an uncertain result.');
export const version = z.number().int().positive().describe('Version from the latest read. A conflict requires rereading before retrying.');
export const entity = z.object({ id: uuid, spaceId: uuid, kind: z.string(), title: z.string(),
  version: z.number().int(), parentId: uuid.nullable().optional(),
  state: z.record(z.string(), z.unknown()).optional(), content: z.record(z.string(), z.unknown()).optional() });
export type Entity = z.infer<typeof entity>;
const LIMIT = 20000;

/** The long text of an item, whichever field its kind keeps it in, and the rest of its fields. */
export function split(content: Record<string, unknown> = {}): { text: string; details: Record<string, unknown> } {
  const field = ['body', 'content', 'statement', 'identity', 'description', 'prompt', 'topic'].find(name => typeof content[name] === 'string');
  const { kind: _kind, commandPermissions: _permissions, ...rest } = content;
  if (field) delete rest[field];
  const details = JSON.stringify(rest).length > LIMIT ? { truncated: true, fields: Object.keys(rest) } : rest;
  return { text: field ? String(content[field]) : '', details };
}

export const withoutUndefined = (input: Record<string, unknown>) => Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
const annotations = (readOnly: boolean) => ({ readOnlyHint: readOnly, destructiveHint: !readOnly, idempotentHint: true, openWorldHint: false });
const RECONNECT: Record<string, string> = {
  [WRITE]: 'Reconnect Sadhan requesting sadhan:write to make this change.',
  [AGENTS]: 'This connection may not run agents. Reconnect Sadhan and tick "Let it run agents and chats".',
};

const FULL_ACCESS = 'This connection may not start agents with full access. Use access auto, or reconnect Sadhan and tick "Let agents work without asking".';

export class Tools {
  constructor(private readonly server: McpServer, readonly api: Api, readonly connection: Connection, private readonly scopes: string[]) {}
  add<S extends z.ZodRawShape>(name: string, scope: string, title: string, description: string, shape: S,
    run: (input: z.output<z.ZodObject<S>>) => Promise<Record<string, unknown>>): void {
    const inputSchema = z.object(shape).strict();
    this.server.registerTool(name, { title, description, inputSchema, annotations: annotations(scope === READ) }, async (input: unknown) => {
      const refuse = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] });
      try {
        if (!this.scopes.includes(scope)) return refuse(RECONNECT[scope] ?? 'Reconnect Sadhan.');
        await this.api.verify(this.connection);
        const value = await run(input as z.output<z.ZodObject<S>>);
        if (scope === AGENTS) log('agent_tool_used', this.connection.grantId, { tool: name });
        return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], structuredContent: value };
      } catch (error) {
        return refuse(error instanceof ApiError ? error.message : 'Sadhan returned an invalid or unavailable result. No success is confirmed.');
      }
    });
  }
  get(path: string) { return this.api.request(path, this.connection.token); }
  send(method: string, path: string, body: Record<string, unknown>) { return this.api.request(path, this.connection.token, method, body); }
  async read(id: string, kinds: readonly string[] = READABLE): Promise<Entity> {
    const value = entity.parse(await this.get(`/v2/entities/${id}`));
    if (value.spaceId !== this.connection.spaceId || !(READABLE as readonly string[]).includes(value.kind)) throw new ApiError(404, 'outside_connected_space');
    if (!kinds.includes(value.kind)) throw new ApiError(400, `This works on: ${kinds.join(', ')}. That item is a ${value.kind}.`);
    return value;
  }
  /** Sadhan will not open an item in the trash, but a search for its exact id still says what it is. */
  async trashed(id: string): Promise<Entity> {
    const { page } = z.object({ page: z.object({ items: z.array(entity) }) }).parse(await this.send('POST', '/v2/collections/query', {
      spaceId: this.connection.spaceId, kinds: [...READABLE], filters: { idIn: [id], deleted: 'include' }, limit: 1, sort: 'activityAt_desc' }));
    const item = page.items.find(found => found.id === id && found.spaceId === this.connection.spaceId);
    if (!item) throw new ApiError(404, 'outside_connected_space');
    return item;
  }
  async current(id: string, expected: number, kinds?: readonly string[]): Promise<Entity> {
    const value = await this.read(id, kinds);
    if (value.version !== expected) throw new ApiError(409, 'version_conflict');
    return value;
  }
  /** Text that agents follow is changed only with the agents permission, whichever tool asks. */
  requireAgents(kind: string): void {
    if (AGENT_KINDS.includes(kind) && !this.scopes.includes(AGENTS)) throw new ApiError(400, RECONNECT[AGENTS]!);
  }
  /** Full access is the person's choice on the connect page, never the assistant's. Checked before anything is sent. */
  requireFullAccess(mode: unknown): void {
    if (mode === 'fullAccess' && this.connection.fullAccess !== true) throw new ApiError(400, FULL_ACCESS);
  }
  /** A loop may have been given full access in Sadhan; running or changing it uses that access. */
  async loop(id: string, expected?: number): Promise<Entity> {
    const item = expected === undefined ? await this.read(id, ['loop']) : await this.current(id, expected, ['loop']);
    this.requireFullAccess((item.content?.config as Record<string, unknown> | undefined)?.accessMode);
    return item;
  }
  /** The connected person's member id in this space. */
  async me(): Promise<string> {
    const { memberships } = z.object({ memberships: z.array(z.object({ spaceId: z.string(), memberId: uuid })) }).parse(await this.get('/v2/identity'));
    const mine = memberships.find(item => item.spaceId === this.connection.spaceId);
    if (!mine) throw new ApiError(403, 'not_a_member');
    return mine.memberId;
  }
  /** One edit path: only the fields the caller gave are sent. */
  async patch(id: string, kind: string, expectedVersion: number, change: string, title: string | undefined, fields: Record<string, unknown>) {
    const content = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
    if (title === undefined && !Object.keys(content).length) throw new ApiError(400, 'Nothing to change: give at least one field.');
    await this.current(id, expectedVersion, [kind]);
    return { receipt: await this.send('PATCH', `/v2/entities/${id}`, { expectedVersion, clientMutationId: change,
      ...(title === undefined ? {} : { title }), ...(Object.keys(content).length ? { content: { kind, ...content } } : {}) }) };
  }
  async create(kind: string, title: string, change: string, content: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    return { receipt: await this.send('POST', '/v2/entities', { kind, spaceId: this.connection.spaceId, title, clientMutationId: change, ...extra,
      content: { kind, ...Object.fromEntries(Object.entries(content).filter(([, value]) => value !== undefined)) } }) };
  }
}

export const title = z.string().trim().min(1).max(250);
export const text = (max: number) => z.string().max(max);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('YYYY-MM-DD');
const page = { cursor: z.string().max(4096).optional(), limit: z.number().int().min(1).max(50).default(20) };
const query = (input: Record<string, unknown>) => new URLSearchParams(Object.entries(input).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString();
const criteria = z.array(z.object({ text: z.string().trim().min(1).max(1000), done: z.boolean().default(false) }).strict()).max(50);
const withIds = (items: z.output<typeof criteria> | undefined) => items?.map(item => ({ id: crypto.randomUUID(), ...item }));
const modelText = z.string().min(1).max(120);
/** How freely an agent may act. What it can reach is still decided by the person's own tm8 and GitHub access. */
export const access = z.enum(['plan', 'safe', 'acceptEdits', 'auto', 'fullAccess']).default('auto')
  .describe('plan only plans; safe asks before acting; auto runs what it judges safe; fullAccess never asks, so it can commit, open or merge pull requests and deploy wherever the person has access. Use fullAccess only when the user asked for that kind of work; the connection must also allow it.');
const effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional();

export function addEntityTools(t: Tools): void {
  const space = t.connection.spaceId;

  // ---- read
  t.add('sadhan_list_people', READ, 'List people', 'List the members of the connected space. Use sadhan_list_items with kind team_member for AI teammates.', {},
    async () => ({ people: await t.get(`/v2/spaces/${space}/members`) }));
  t.add('sadhan_list_projects', READ, 'List projects', 'List the code projects linked to the connected space, with the ids that session and chat tools accept.', {},
    async () => ({ projects: await t.get(`/v2/spaces/${space}/projects`) }));
  t.add('sadhan_list_comments', READ, 'Read comments and chat messages', 'Read the messages on any item: comments on a task or document, posts in a channel, or a chat conversation. Newest first unless order is oldest.',
    { id: uuid, order: z.enum(['newest', 'oldest']).default('newest'), ...page },
    async input => { await t.read(input.id); return { messages: await t.get(`/v2/entities/${input.id}/messages?${query({ order: input.order, limit: input.limit, cursor: input.cursor })}`) }; });
  t.add('sadhan_list_related', READ, 'Show sub-items and links', 'Show the sub-items of an item and what it is linked to. Link ids can be passed to sadhan_unlink_items.', { id: uuid, ...page },
    async input => {
      await t.read(input.id);
      const q = query({ limit: input.limit, cursor: input.cursor });
      return input.cursor ? { links: await t.get(`/v2/entities/${input.id}/connections?${q}`) }
        : { children: await t.get(`/v2/entities/${input.id}/children?${q}`), links: await t.get(`/v2/entities/${input.id}/connections?${q}`) };
    });
  t.add('sadhan_item_history', READ, 'Show history', 'Show recent activity on an item.', { id: uuid, ...page },
    async input => { await t.read(input.id); return { activity: await t.get(`/v2/entities/${input.id}/activity?${query({ limit: input.limit, cursor: input.cursor })}`) }; });
  t.add('sadhan_read_session', READ, 'Read an agent session', 'Read what an agent did in a work session: its messages and steps. Uses the same permissions as the Sadhan app.',
    { id: uuid, cursor: z.string().max(4096).optional() },
    async input => { const item = await t.read(input.id, ['work_session']);
      return { session: { id: item.id, title: item.title, state: item.state }, transcript: await t.get(`/v2/work-sessions/${input.id}/transcript?${query({ cursor: input.cursor })}`) }; });

  // ---- write: tasks, knowledge and structure
  t.add('sadhan_update_task', WRITE, 'Edit a task', 'Edit a task. Only the fields you give change. acceptanceCriteria replaces the whole list; send null to clear a date.',
    { id: uuid, expectedVersion: version, title: title.optional(), description: text(100000).optional(), priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
      dueDate: date.nullable().optional(), startDate: date.nullable().optional(), acceptanceCriteria: criteria.optional(), mutationId },
    async input => t.patch(input.id, 'task', input.expectedVersion, input.mutationId, input.title, { description: input.description, priority: input.priority,
      dueDate: input.dueDate, startDate: input.startDate, acceptanceCriteria: withIds(input.acceptanceCriteria) }));
  t.add('sadhan_set_task_status', WRITE, 'Change a task status', 'Set the status of a task. Use only when the user asks for the change, not to answer a question about status. A task can be done only when all its acceptance criteria are done.',
    { id: uuid, expectedVersion: version, status: z.enum(['open', 'working', 'in_review', 'blocked', 'done', 'cancelled']), mutationId },
    async input => {
      if (input.status !== 'done') return t.patch(input.id, 'task', input.expectedVersion, input.mutationId, undefined, { status: input.status });
      // Finishing a task records who finished it: the person who made this connection.
      await t.current(input.id, input.expectedVersion, ['task']);
      return { receipt: await t.send('POST', `/v2/entities/${input.id}/commands/complete`,
        { expectedVersion: input.expectedVersion, completerIds: [await t.me()], clientMutationId: input.mutationId }) };
    });
  t.add('sadhan_create_memory', WRITE, 'Save a memory', 'Save a fact the team and its agents can reuse. Say how it is known, what it covers and what it does not prove.',
    { statement: z.string().trim().min(1).max(4000), howKnown: z.string().trim().min(1).max(2000), covers: z.string().trim().min(1).max(1000), doesNotProve: z.string().trim().min(1).max(1000), mutationId },
    async input => t.create('memory', input.statement.slice(0, 250), input.mutationId, { statement: input.statement, mechanism: input.howKnown, subjectScope: input.covers, doesNotEstablish: input.doesNotProve }));
  t.add('sadhan_update_memory', WRITE, 'Edit a memory', 'Edit a saved memory. Only the fields you give change.',
    { id: uuid, expectedVersion: version, statement: z.string().trim().min(1).max(4000).optional(), howKnown: text(2000).optional(), covers: text(1000).optional(), doesNotProve: text(1000).optional(), mutationId },
    async input => t.patch(input.id, 'memory', input.expectedVersion, input.mutationId, undefined,
      { statement: input.statement, mechanism: input.howKnown, subjectScope: input.covers, doesNotEstablish: input.doesNotProve }));
  t.add('sadhan_create_channel', WRITE, 'Create a channel', 'Create a text channel, or a voice channel, in the connected space.', { title, topic: text(2000).default('').describe('Text channels only.'), voice: z.boolean().default(false), mutationId },
    async input => input.voice ? t.create('voice_channel', input.title, input.mutationId, {}) : t.create('channel', input.title, input.mutationId, { topic: input.topic }));
  t.add('sadhan_update_channel', WRITE, 'Edit a channel', 'Change the name or topic of a channel.', { id: uuid, expectedVersion: version, title: title.optional(), topic: text(2000).optional(), mutationId },
    async input => t.patch(input.id, 'channel', input.expectedVersion, input.mutationId, input.title, { topic: input.topic }));
  t.add('sadhan_create_collection', WRITE, 'Create a collection', 'Create a collection to group items.', { title, description: text(5000).default(''), mutationId },
    async input => t.create('collection', input.title, input.mutationId, { description: input.description }));
  t.add('sadhan_update_collection', WRITE, 'Edit a collection', 'Change the name or description of a collection.', { id: uuid, expectedVersion: version, title: title.optional(), description: text(5000).optional(), mutationId },
    async input => t.patch(input.id, 'collection', input.expectedVersion, input.mutationId, input.title, { description: input.description }));
  t.add('sadhan_add_to_collection', WRITE, 'Add an item to a collection', 'Add an existing item to a collection.', { collectionId: uuid, itemId: uuid, mutationId },
    async input => { await t.read(input.collectionId, ['collection']); await t.read(input.itemId);
      return { receipt: await t.send('POST', `/v2/collections/${input.collectionId}/items`, { entityId: input.itemId, clientMutationId: input.mutationId }) }; });
  t.add('sadhan_add_comment', WRITE, 'Add a comment', 'Post a comment on a task, document or other item, or a message in a channel. It stays in Sadhan and does not start an agent. Use sadhan_send_to_agent for chats and sessions.',
    { id: uuid, text: z.string().trim().min(1).max(10000), replyTo: uuid.optional().describe('Message id to reply to in the same thread.'), mutationId },
    async input => {
      const item = await t.read(input.id);
      if (AGENT_THREADS.includes(item.kind)) throw new ApiError(400, 'Posting here runs an agent. Use sadhan_send_to_agent.');
      return { receipt: await t.send('POST', '/v2/messages', { anchorIds: [input.id], body: input.text, parentMessageId: input.replyTo, hereOnly: true, clientMutationId: input.mutationId }) };
    });
  t.add('sadhan_move_item', WRITE, 'Move an item', 'Move an item under another item of the same kind, or to the top level with a null parent.',
    { id: uuid, parentId: uuid.nullable(), position: z.number().min(0).default(0), expectedVersion: version, mutationId },
    async input => {
      const item = await t.current(input.id, input.expectedVersion);
      if (input.parentId) await t.read(input.parentId, [item.kind]);
      return { receipt: await t.send('POST', `/v2/entities/${input.id}/move`, { parentId: input.parentId, position: input.position, expectedVersion: input.expectedVersion, clientMutationId: input.mutationId }) };
    });
  t.add('sadhan_link_items', WRITE, 'Link two items', 'Link two items. depends_on means the first waits for the second. contains puts the second inside a story or craft.',
    { fromId: uuid, toId: uuid, type: z.enum(['relates_to', 'depends_on', 'attached_to', 'contains']), mutationId },
    async input => { await t.read(input.fromId); await t.read(input.toId);
      return { receipt: await t.send('POST', '/v2/edges', { srcId: input.fromId, dstId: input.toId, type: input.type, clientMutationId: input.mutationId }) }; });
  t.add('sadhan_unlink_items', WRITE, 'Remove a link', 'Remove a relates_to, depends_on, attached_to or contains link. Get the link id from sadhan_list_related.', { id: uuid.describe('An item on either end of the link.'), linkId: uuid, mutationId },
    async input => {
      await t.read(input.id);
      const links = z.object({ items: z.array(z.object({ id: z.string(), type: z.string() })) }).parse(
        await t.get(`/v2/entities/${input.id}/connections?limit=100&types=relates_to,depends_on,attached_to,contains`));
      if (!links.items.some(link => link.id === input.linkId)) throw new ApiError(404, 'no_such_link');
      return { receipt: await t.send('DELETE', `/v2/edges/${input.linkId}`, { clientMutationId: input.mutationId }) };
    });
  t.add('sadhan_create_label', WRITE, 'Create a label', 'Create a label that items in the space can carry.', { name: z.string().trim().min(1).max(50), description: text(200).optional(), mutationId },
    async input => ({ receipt: await t.send('POST', `/v2/spaces/${space}/labels`, { name: input.name, ...(input.description ? { description: input.description } : {}), clientMutationId: input.mutationId }) }));
  t.add('sadhan_delete_item', WRITE, 'Delete an item', `Move an item to the trash. Use only when the user asks to delete that exact item. It can be brought back with sadhan_restore_item. Works on: ${DELETABLE.join(', ')}.`,
    { id: uuid, expectedVersion: version, mutationId },
    async input => {
      const item = await t.current(input.id, input.expectedVersion, DELETABLE);
      t.requireAgents(item.kind);
      return { deleted: { id: item.id, kind: item.kind, title: item.title }, receipt: await t.send('DELETE', `/v2/entities/${input.id}`, { clientMutationId: input.mutationId }) };
    });
  t.add('sadhan_restore_item', WRITE, 'Restore a deleted item', 'Bring back an item that was deleted.', { id: uuid, mutationId },
    async input => {
      t.requireAgents((await t.trashed(input.id)).kind); // the same rule as deleting it
      return { receipt: await t.send('POST', `/v2/entities/${input.id}/restore`, { clientMutationId: input.mutationId }) };
    });

  // ---- agents: anything that runs an agent or changes what agents are told to do
  t.add('sadhan_create_teammate', AGENTS, 'Create an AI teammate', 'Create an AI teammate with a role and instructions. Creating one does not run it.',
    { name: title, role: text(500).default(''), instructions: z.string().trim().min(1).max(20000), model: modelText.optional(), mutationId },
    async input => t.create('team_member', input.name, input.mutationId, { role: input.role, identity: input.instructions, model: input.model }));
  t.add('sadhan_update_teammate', AGENTS, 'Edit an AI teammate', 'Edit the name, role, instructions or model of an AI teammate. Only the fields you give change.',
    { id: uuid, expectedVersion: version, name: title.optional(), role: text(500).optional(), instructions: text(20000).optional(), model: modelText.optional(), mutationId },
    async input => t.patch(input.id, 'team_member', input.expectedVersion, input.mutationId, input.name, { role: input.role, identity: input.instructions, model: input.model }));
  t.add('sadhan_create_skill', AGENTS, 'Create a skill', 'Create a skill: reusable instructions that teammates can be given.',
    { name: title, description: z.string().trim().min(1).max(1000), instructions: z.string().trim().min(1).max(100000), mutationId },
    async input => t.create('skill', input.name, input.mutationId, { description: input.description, content: input.instructions }));
  t.add('sadhan_update_skill', AGENTS, 'Edit a skill', 'Edit a skill created in Sadhan. Skills that come from files in a project are read-only here.',
    { id: uuid, expectedVersion: version, name: title.optional(), description: text(1000).optional(), instructions: text(100000).optional(), mutationId },
    async input => {
      const item = await t.read(input.id, ['skill']);
      if (item.state?.sourcePath) throw new ApiError(400, 'This skill comes from a project file. Edit the file in its project.');
      return t.patch(input.id, 'skill', input.expectedVersion, input.mutationId, input.name, { description: input.description, content: input.instructions });
    });
  t.add('sadhan_set_teammate_skill', AGENTS, 'Give or remove a teammate skill', 'Give a skill to an AI teammate, or take it away.', { teammateId: uuid, skillId: uuid, equipped: z.boolean(), mutationId },
    async input => { await t.read(input.teammateId, ['team_member']); await t.read(input.skillId, ['skill']);
      return { receipt: await t.send('POST', `/v2/skills/${input.skillId}/${input.equipped ? 'equip' : 'unequip'}`, { teamMemberId: input.teammateId, clientMutationId: input.mutationId }) }; });
  t.add('sadhan_start_session', AGENTS, 'Start an agent session', 'Start an AI teammate working. This runs an agent on the Sadhan server and uses the connected person\'s AI account, so start one only when the user asks. Pass on what the user asked for in instructions, including any commit, pull request, merge or deploy; the agent works with the person\'s own access. Code work needs a projectId. Give either an existing task or a title for a new one.',
    { teammateId: uuid, taskId: uuid.optional(), newTaskTitle: z.string().trim().min(1).max(200).optional(), instructions: text(20000).optional(), projectId: uuid.optional().describe('From sadhan_list_projects. Omit to work in an empty folder.'),
      model: modelText.optional(), effort, access, mutationId },
    async input => {
      t.requireFullAccess(input.access);
      await t.read(input.teammateId, ['team_member']);
      if (!input.taskId === !input.newTaskTitle) throw new ApiError(400, 'Give a taskId or a newTaskTitle, not both.');
      if (input.taskId) await t.read(input.taskId, ['task']);
      return { receipt: await t.send('POST', '/v2/execution/spawn', { spaceId: space, teamMemberId: input.teammateId, clientMutationId: input.mutationId,
        ...(input.taskId ? { taskIds: [input.taskId] } : { newTask: { title: input.newTaskTitle } }), projectId: input.projectId ?? null,
        workdir: { mode: input.projectId ? 'worktree' : 'scratch' }, accessMode: input.access, ...(input.model ? { model: input.model } : {}),
        ...(input.effort ? { reasoningEffort: input.effort } : {}), ...(input.instructions ? { promptExtra: input.instructions } : {}) }) };
    });
  t.add('sadhan_start_chat', AGENTS, 'Start a chat', 'Start a new chat conversation with an AI teammate and send its first message. The teammate replies in Sadhan; read it with sadhan_list_comments.',
    { teammateId: uuid, message: z.string().trim().min(1).max(10000), model: modelText.describe('For example claude-sonnet-5-5.'), mode: z.enum(['ask', 'explain', 'plan', 'build', 'orchestrate', 'craft']).default('ask').describe('build can change things; orchestrate can also direct other agents.'),
      title: z.string().max(240).optional(), projectId: uuid.optional(), aboutId: uuid.optional(), effort, mutationId },
    async input => {
      await t.read(input.teammateId, ['team_member']); if (input.aboutId) await t.read(input.aboutId);
      return { receipt: await t.send('POST', '/v2/chats', { spaceId: space, teammateId: input.teammateId, model: input.model, mode: input.mode, workdirMode: input.projectId ? 'project' : 'scratch',
        body: input.message, clientMutationId: input.mutationId, ...(input.projectId ? { projectId: input.projectId } : {}), ...(input.title ? { title: input.title } : {}),
        ...(input.aboutId ? { aboutId: input.aboutId } : {}), ...(input.effort ? { reasoningEffort: input.effort } : {}) }) };
    });
  t.add('sadhan_send_to_agent', AGENTS, 'Message a chat or session', 'Send a message to an existing chat or a running agent session. The agent acts on it. If the chat is connected to WhatsApp, the agent\'s reply may be sent there.', { id: uuid, message: z.string().trim().min(1).max(10000), mutationId },
    async input => {
      await t.read(input.id, AGENT_THREADS);
      return { receipt: await t.send('POST', '/v2/messages', { anchorIds: [input.id], body: input.message, hereOnly: true, clientMutationId: input.mutationId }) };
    });
  t.add('sadhan_stop_agent', AGENTS, 'Stop a chat reply or session', 'Interrupt the reply a chat is writing, or stop a running agent session.', { id: uuid, mutationId },
    async input => {
      const item = await t.read(input.id, AGENT_THREADS);
      return { receipt: item.kind === 'chat' ? await t.send('POST', `/v2/chats/${input.id}/interrupt`, {})
        : await t.send('POST', `/v2/entities/${input.id}/commands/terminate`, { clientMutationId: input.mutationId }) };
    });
  t.add('sadhan_resume_session', AGENTS, 'Resume a session', 'Resume an agent session that has ended.', { id: uuid, mutationId },
    async input => { await t.read(input.id, ['work_session']); return { receipt: await t.send('POST', `/v2/entities/${input.id}/commands/resume`, { clientMutationId: input.mutationId }) }; });
}
