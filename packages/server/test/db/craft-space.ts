/**
 * One space with an owner, a second member and the owner's agent, for the
 * product craft suites (470 to 473). Every door is called the way tm8-server
 * calls it: as `tm8_app`, with the caller's claims and nothing else.
 */
import { createHash, randomUUID } from 'node:crypto';

import { CRAFT_APPROVALS, CRAFT_PAGE_ROLES } from '@tm8/contract';

import type { W1ScratchDatabase } from './w1-pg.js';

export type Row = Record<string, any>;
export type Sql = (sql: string, params?: unknown[]) => Promise<Row[]>;

export interface Caller {
  identityId: string;
  /** What `internal.require_human_auth_kind` reads: `browser` or `cli` is a person. */
  authKind: string;
  actorId?: string;
  workSessionId?: string;
}

export interface PageVersion { role: string; entityId: string; version: number }

export interface Answer { by?: Caller; pages?: PageVersion[]; note?: string; id?: string }

export const ROLES: string[] = CRAFT_PAGE_ROLES.map((r) => r.role);

let unique = 0;
export const cmid = (label: string): string => `craft-space-${label}-${(unique += 1)}`;

/** The error a refused door raised; a door that did not refuse fails the test. */
export async function refusal(work: Promise<unknown>): Promise<{ code: string; message: string; detail?: Row }> {
  try {
    await work;
  } catch (error) {
    const { code, message, detail } = error as { code: string; message: string; detail?: string };
    return { code, message, ...(detail?.startsWith('{') ? { detail: JSON.parse(detail) as Row } : {}) };
  }
  throw new Error('expected a refusal');
}

export class CraftSpace {
  readonly owner: Caller = { identityId: 'craft-owner', authKind: 'browser' };
  readonly other: Caller = { identityId: 'craft-other', authKind: 'browser' };
  /** A session of the owner's agent: the owner's identity, an agent's kind. */
  readonly agent: Caller = { identityId: 'craft-owner', authKind: 'agent' };

  private constructor(
    readonly db: W1ScratchDatabase,
    readonly spaceId: string,
    readonly ownerId: string,
    readonly otherId: string,
    readonly agentId: string,
  ) {
    this.agent.actorId = agentId;
  }

  static async seed(db: W1ScratchDatabase): Promise<CraftSpace> {
    return db.transaction(async (client) => {
      await client.query('set local role tm8_graph_owner');
      const { space, owner, other, agent } = (await client.query<Record<'space' | 'owner' | 'other' | 'agent', string>>(
        `select internal.new_id() space, internal.new_id() "owner", internal.new_id() other, internal.new_id() agent`)).rows[0]!;
      await client.query(`insert into public.user_profiles(identity_id,display_name) values('craft-owner','Olive'),('craft-other','Oren')`);
      await client.query(`insert into public.spaces(id,name,created_by_identity) values($1,'Crafts','craft-owner')`, [space]);
      await client.query(
        `insert into public.entities(id,space_id,kind,position,created_by)
         values($2,$1,'member',0,$2),($3,$1,'member',1,$3),($4,$1,'team_member',0,$2)`, [space, owner, other, agent]);
      await client.query(
        `insert into public.members(entity_id,space_id,identity_id,role,display_name)
         values($2,$1,'craft-owner','owner','Olive'),($3,$1,'craft-other','member','Oren')`, [space, owner, other]);
      await client.query(`insert into public.team_members(entity_id,owner_member_id,name) values($1,$2,'Crafter')`, [agent, owner]);
      return new CraftSpace(db, space, owner, other, agent);
    });
  }

  as<T>(caller: Caller, work: (q: Sql) => Promise<T>): Promise<T> {
    return this.db.transaction(async (client) => {
      await client.query('set local role tm8_app');
      await client.query(
        `select set_config('tm8.identity_id',$1,true), set_config('tm8.auth_kind',$2,true), set_config('tm8.actor_id',$3,true),
                set_config('tm8.work_session_id',$4,true), set_config('tm8.node_admin','false',true)`,
        [caller.identityId, caller.authKind, caller.actorId ?? '', caller.workSessionId ?? '']);
      return work(async (sql, params = []) => (await client.query(sql, params)).rows as Row[]);
    });
  }

  private async call(caller: Caller, sql: string, params: unknown[]): Promise<Row> {
    return this.as(caller, async (q) => (await q(`select ${sql} r`, params))[0]!.r as Row);
  }

  private async made(caller: Caller, sql: string, params: unknown[]): Promise<string> {
    return ((await this.call(caller, sql, params)).entity as { id: string }).id;
  }

  doc(title: string, body = 'Written', caller: Caller = this.owner): Promise<string> {
    return this.made(caller, `public.create_document($1,$2,null,$3,'markdown',null,null,null,'attached_to',$4)`,
      [this.spaceId, title, body, cmid('doc')]);
  }

  /** Saves a doc once more, which moves its version by one. */
  async write(doc: string, body: string, caller: Caller = this.owner): Promise<number> {
    await this.call(caller, 'public.update_document($1,$2,null,null,$3,null,$4)', [doc, await this.version(doc), body, cmid('write')]);
    return this.version(doc);
  }

  /** Any door that takes a mutation id last, as the owner. */
  door(name: string, ...params: unknown[]): Promise<Row> {
    return this.call(this.owner, `public.${name}(${params.map((_, i) => `$${i + 1}`).join(',')},$${params.length + 1})`, [...params, cmid('door')]);
  }

  graph(title: string, nodes: unknown[] = [], edges: unknown[] = []): Promise<string> {
    return this.made(this.owner, `public.create_graph_entity($1,$2,null,'entity',$3,$4,'{}',null,null,null,$5)`,
      [this.spaceId, title, JSON.stringify(nodes), JSON.stringify(edges), cmid('graph')]);
  }

  async redraw(graph: string, change: { title?: string; nodes?: unknown[]; edges?: unknown[]; layout?: Row; source?: string }): Promise<void> {
    const json = (value: unknown) => (value === undefined ? null : JSON.stringify(value));
    await this.door('update_graph_entity', graph, await this.version(graph), null, change.title ?? null, null,
      json(change.nodes), json(change.edges), json(change.layout), change.source ?? null, false);
  }

  drawing(title: string, elements: unknown[]): Promise<string> {
    return this.made(this.owner, `public.create_drawing_entity($1,$2,null,'excalidraw',$3,'{}','{}',null,null,$4)`,
      [this.spaceId, title, JSON.stringify(elements), cmid('drawing')]);
  }

  /** An artifact of one file, published through its door. Give `artifact` to publish it once more. */
  async publish(title: string, html: string, artifact?: string): Promise<string> {
    const sha256 = createHash('sha256').update(html).digest('hex');
    await this.db.query(
      `insert into public.stored_blobs(space_id,sha256,size_bytes,storage_path) values($1::uuid,$2,$3,'spaces/'||$1::uuid||'/'||internal.new_id()) on conflict do nothing`,
      [this.spaceId, sha256, html.length]);
    const files = [{ path: 'index.html', mediaType: 'text/html', sizeBytes: html.length, sha256 }];
    const bundle = [JSON.stringify({ files }), createHash('sha256').update(JSON.stringify(files)).digest('hex'), 'index.html', JSON.stringify(files), '{}'];
    if (artifact) await this.door('publish_artifact_revision', artifact, await this.version(artifact), ...bundle, null, null);
    else return ((await this.door('create_artifact', this.spaceId, title, null, ...bundle, null, null, null, null)).entity as { id: string }).id;
    return artifact;
  }

  /** An uploaded file. */
  async file(name: string, content: string): Promise<string> {
    return (await this.db.query<{ id: string }>(
      `with e as (insert into public.entities(id,space_id,kind,position,created_by) values(internal.new_id(),$1::uuid,'file',0,$2) returning id)
       insert into public.files(entity_id,name,mime_type,size_bytes,storage_path,checksum_sha256)
       select id,$3,'text/plain',$4,'spaces/'||$1::uuid||'/'||id,$5 from e returning entity_id id`,
      [this.spaceId, this.ownerId, name, content.length, createHash('sha256').update(content).digest('hex')]))[0]!.id;
  }

  blank(title: string, description = ''): Promise<string> {
    return this.made(this.owner, 'public.create_craft_entity($1,$2,null,$3,null,null,$4)', [this.spaceId, title, description, cmid('blank')]);
  }

  product(title: string, pages: readonly { role: string; kind: string; title: string; graphType?: string }[] = [], caller: Caller = this.owner, id = cmid('product')): Promise<string> {
    return this.made(caller, `public.create_product_craft($1,$2,null,'',$3,null,null,$4)`, [this.spaceId, title, JSON.stringify(pages), id]);
  }

  /** The door every craft page goes in through; a role goes through `role`. */
  async addPage(craft: string, page: string, position: number | null = null, caller: Caller = this.owner): Promise<void> {
    await this.call(caller, 'public.set_collection_item($1,$2,$3,null,$4)', [craft, page, position, cmid('page')]);
  }

  async role(craft: string, page: string, role: string | null, position: number | null = null, caller: Caller = this.owner): Promise<void> {
    await this.call(caller, 'public.set_craft_page($1,$2,$3,$4,null,$5)', [craft, page, role, position, cmid('role')]);
  }

  async removePage(craft: string, page: string): Promise<void> {
    await this.call(this.owner, 'public.remove_collection_item($1,$2,null,$3)', [craft, page, cmid('remove')]);
  }

  async remove(entity: string): Promise<void> {
    await this.call(this.owner, 'public.delete_entity($1,null,$2)', [entity, cmid('delete')]);
  }

  async restore(entity: string): Promise<void> {
    await this.call(this.owner, 'public.restore_entity($1,null,$2)', [entity, cmid('restore')]);
  }

  async version(entity: string): Promise<number> {
    return (await this.db.query<{ version: number }>('select version from public.entities where id = $1', [entity]))[0]!.version;
  }

  /** A product with every role filled and written, so each approval waits only for the one before it. */
  async readyProduct(title: string): Promise<{ craft: string; pages: Record<string, string> }> {
    const craft = await this.product(title);
    const pages: Record<string, string> = {};
    for (const role of ROLES) await this.role(craft, pages[role] = await this.doc(role), role);
    return { craft, pages };
  }

  /** The pages an approval covers, as they are now: what a person sees when they answer. */
  async covered(craft: string, approval: number): Promise<PageVersion[]> {
    return this.db.query<PageVersion>(
      `select c.props ->> 'pageRole' role, e.id "entityId", e.version
         from public.edges c join public.entities e on e.id = c.dst_id and e.deleted_at is null
        where c.src_id = $1 and c.type = 'contains' and c.props ->> 'pageRole' = any($2)
        order by array_position($2, c.props ->> 'pageRole')`, [craft, CRAFT_APPROVALS.find((a) => a.n === approval)?.covers ?? []]);
  }

  /** A chat about something, as the app starts one. */
  chat(about: string): Promise<Row> {
    return this.door('start_chat', randomUUID(), this.spaceId, this.agentId, 'opus', 'anthropic', 'claude', 'craft', 'scratch', null, randomUUID(), '/tmp', 'About it', 'Hello', [], about);
  }

  /** A question of somebody's own, raised on the craft. */
  async ask(craft: string, question: string, by: Caller = this.agent): Promise<void> {
    await this.call(by, `public.create_attention_request($1,$2,null,null,$3,null,'normal','decide',null)`, [craft, question, cmid('ask')]);
  }

  /** Puts away, by itself, the request to approve that a craft has open. */
  async putAway(craft: string, status: 'resolved' | 'dismissed' = 'dismissed', by: Caller = this.owner): Promise<void> {
    const [request] = await this.db.query<{ id: string; version: number }>(
      `select id, version from public.attention_requests where entity_id = $1 and origin = 'system' and status in ('open', 'acknowledged')`, [craft]);
    await this.call(by, 'public.update_attention_request($1,$2,null,null,$3,null,null,$4)', [request!.id, request!.version, status, cmid('away')]);
  }

  async answer(craft: string, approval: number, decision: 'approved' | 'changes_asked', given: Answer = {}): Promise<void> {
    await this.call(given.by ?? this.owner, 'public.record_craft_approval($1,$2,$3,$4,$5,$6)', [
      craft, approval, decision, JSON.stringify(given.pages ?? await this.covered(craft, approval)), given.note ?? null, given.id ?? cmid('answer')]);
  }

  approve(craft: string, approval: number, given: Answer = {}): Promise<void> {
    return this.answer(craft, approval, 'approved', given);
  }

  askForChanges(craft: string, approval: number, note: string, given: Answer = {}): Promise<void> {
    return this.answer(craft, approval, 'changes_asked', { ...given, note });
  }

  /**
   * Runs things at once from a standing start: another transaction holds the
   * space's event row until each of them waits for a lock, then lets go. The
   * first one started gets it first. Gives what each ended with: `done`, or its
   * code and reason.
   */
  async together(...starts: (() => Promise<unknown>)[]): Promise<string[]> {
    const runs: Promise<string>[] = [];
    let over = 0;
    await this.db.transaction(async (gate) => {
      await gate.query('select 1 from public.space_event_seq where space_id = $1 for update', [this.spaceId]);
      for (const start of starts) {
        runs.push(start().then(() => 'done', (error: { code: string; detail?: string }) =>
          [error.code, error.detail?.startsWith('{') ? (JSON.parse(error.detail) as Row).reason : undefined].filter(Boolean).join(' ')).finally(() => { over += 1; }));
        const stands = async (): Promise<boolean> => over + (await this.db.query<{ n: number }>(
          `select count(*)::int n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`))[0]!.n >= runs.length;
        for (let i = 0; i < 400 && !await stands(); i += 1) await new Promise((r) => { setTimeout(r, 10); });
      }
    });
    return Promise.all(runs);
  }

  /** What `internal.craft_summary` says of a craft to someone who can read it. */
  async summary(craft: string): Promise<Row> {
    return this.call(this.owner, 'internal.craft_summary($1)', [craft]);
  }

  /** The craft's pages in page order, with what their `contains` edges carry. */
  pages(craft: string): Promise<{ id: string; position: number; role: string | null }[]> {
    return this.db.query(
      `select dst_id id, (props ->> 'position')::float position, props ->> 'pageRole' role
         from public.edges where src_id = $1 and type = 'contains' order by 2, created_at, id`, [craft]);
  }
}
