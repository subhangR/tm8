/**
 * A product with an approved build plan, and people, teammates and sessions around it, for the suites of a run
 * (482 and later). On top of `CraftSpace`: every door is called as tm8-server calls it, as `tm8_app` and with the
 * caller's claims.
 */
import type { RunFacts, RunLimits, RunPlanTask } from '@tm8/contract';

import { CraftSpace, cmid, type Caller, type PageVersion, type Row, type Sql } from './craft-space.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

export const NODE = '127.0.0.1:18000';
export const LIMITS: RunLimits = { agents: 4, tries: 3, hours: 3 };

/** What `start_run` takes for one task: the server makes it of the approved text. */
export const input = (plan: RunPlanTask) => ({
  plan, text: `What to do: ${plan.title}`, criteria: plan.done.map((line, i) => ({ id: `c${i + 1}`, text: line.says, done: false })),
});

/** A product whose approvals stand, or could be given, and the build plan on it. */
export interface Product { craft: string; plan: string; tasks: RunPlanTask[] }

export interface Start {
  by?: Caller; mode?: 'watch' | 'act'; limits?: Partial<RunLimits>; project?: string; tasks?: RunPlanTask[];
  /** The version of the plan its tasks were read from. */
  version?: number;
  /** The pages this press approves. */
  pages?: PageVersion[] | null;
  yours?: { task: string; says: string }[]; baseRef?: string | null; id?: string;
}

export class RunWorld {
  private constructor(
    readonly db: W1ScratchDatabase,
    readonly space: CraftSpace,
    /** A trusted project of the space: the folder's id, and the space's entity for it. */
    readonly project: { id: string; entity: string },
    /** Three teammates, so that a build is tested and reviewed by others. */
    readonly team: { builder: string; tester: string; reviewer: string },
  ) {}

  static async create(label: string): Promise<RunWorld> {
    const db = await createW1ScratchDatabase(label);
    db.apply(migrationFiles());
    const space = await CraftSpace.seed(db);
    const project = await linkProject(db, space.spaceId, 'Shop');
    const mate = (name: string) => teammate(db, space.spaceId, space.ownerId, name);
    return new RunWorld(db, space, project, { builder: await mate('Builder'), tester: await mate('Tester'), reviewer: await mate('Reviewer') });
  }

  destroy(): Promise<void> {
    return this.db.destroy();
  }

  private far: Promise<{ id: string; member: string; mate: string; caller: Caller }> | undefined;
  /** Another space, with a person and a teammate of its own. Always the same one. */
  another(): Promise<{ id: string; member: string; mate: string; caller: Caller }> {
    this.far ??= (async () => {
      await this.db.query(`insert into public.user_profiles(identity_id,display_name) values('craft-far','Fay')`);
      const [{ id }] = (await this.db.query<{ id: string }>(`insert into public.spaces(name,created_by_identity) values('Elsewhere','craft-far') returning id`)) as [{ id: string }];
      const [{ member }] = (await this.db.query<{ member: string }>(
        `with e as (insert into public.entities(id,space_id,kind,position,created_by) select made.id,$1::uuid,'member',0,made.id from (select internal.new_id() id) made returning id)
         insert into public.members(entity_id,space_id,identity_id,role,display_name) select id,$1::uuid,'craft-far','owner','Fay' from e returning entity_id member`, [id])) as [{ member: string }];
      return { id, member, mate: await teammate(this.db, id, member, 'Far builder'), caller: { identityId: 'craft-far', authKind: 'browser' } };
    })();
    return this.far;
  }

  /** A task of a build plan as the server reads it. Without more: a build, by the builder, in a folder of its own. */
  task(key: string, over: Partial<RunPlanTask> = {}): RunPlanTask {
    return {
      key, title: `Task ${key}`, hint: null, step: 'build', owner: this.team.builder, files: [`src/${key}/`],
      done: [{ says: `${key} works`, run: `pnpm test ${key}` }], of: null, needs: [], notes: [], chain: 1, model: null, effort: null, ...over,
    };
  }

  /** A build with its test and its review. */
  part(key: string, over: Partial<RunPlanTask> = {}): RunPlanTask[] {
    return [
      this.task(key, over),
      this.task(`${key}-test`, { step: 'test', owner: this.team.tester, files: [], of: key }),
      this.task(`${key}-review`, { step: 'pr', owner: this.team.reviewer, files: [], of: key }),
    ];
  }

  /** A product with its pages written and a graph as its build plan. `approvals`: how many of the three are given. */
  async product(title: string, tasks: RunPlanTask[], approvals = 3): Promise<Product> {
    const { craft, pages } = await this.space.readyProduct(title);
    const plan = await this.space.graph('Build plan', tasks.map((t) => ({ id: t.key, spec: { kind: 'task', title: t.title } })));
    await this.space.role(craft, pages['plan']!, null);
    await this.space.role(craft, plan, 'plan');
    for (let n = 1; n <= approvals; n += 1) await this.space.approve(craft, n);
    return { craft, plan, tasks };
  }

  /** `start_run`, and what it answers. */
  async start(on: Product, given: Start = {}): Promise<RunFacts> {
    const version = given.version ?? await this.space.version(on.plan);
    return this.space.as(given.by ?? this.space.owner, async (q) => (await q('select public.start_run($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) r', [
      on.craft, version, given.pages ? JSON.stringify(given.pages) : null, JSON.stringify((given.tasks ?? on.tasks).map(input)), given.mode ?? 'act',
      JSON.stringify({ ...LIMITS, ...given.limits }), given.project ?? this.project.id, given.baseRef ?? null, JSON.stringify(given.yours ?? []), given.id ?? cmid('start'),
    ]))[0]!.r as RunFacts);
  }

  /** `read_run` for somebody who can read the story. */
  read(run: string, by: Caller = this.space.owner): Promise<RunFacts> {
    return this.space.as(by, async (q) => (await q('select public.read_run($1) r', [run]))[0]!.r as RunFacts);
  }

  /** A try on a task of a run, written straight into the table. */
  async tried(run: string, runTask: string, session: string | null = null, over: { n?: number; node?: string; commit?: string } = {}): Promise<string> {
    return (await this.db.query<{ id: string }>(
      `insert into public.run_tries(run_task_id,run_id,n,node_id,person_id,hours,commit_sha,session_id,why) values($1,$2,$3,$4,$5,3,$6,$7,'It was its turn') returning id`,
      [runTask, run, over.n ?? 1, over.node ?? NODE, this.space.ownerId, over.commit ?? null, session]))[0]!.id;
  }

  /** A task that no run has. */
  async loose(title: string): Promise<string> {
    return (await this.space.as(this.space.owner, (q) => q(`select public.create_task($1,$2) #>> '{entity,id}' id`, [this.space.spaceId, title])))[0]!.id as string;
  }

  private pulls = 0;
  /** An open pull request that a task tracks. */
  async pull(taskId: string, head = 'abc1234'): Promise<{ id: string; number: number }> {
    const number = (this.pulls += 1);
    const id = (await this.db.query<{ id: string }>(
      `with e as (insert into public.entities(space_id,kind,position,created_by) values($1,'pull_request',0,$2) returning id)
       insert into public.pull_requests(entity_id,space_id,url,repo,number,head_ref,head_sha)
       select id,$1,'https://github.com/example/shop/pull/'||$3::text,'example/shop',$3::int,'tm8/api',$4 from e returning entity_id id`,
      [this.space.spaceId, this.space.ownerId, number, head]))[0]!.id;
    await this.db.query(`insert into public.edges(space_id,src_id,dst_id,type,created_by) values($1,$2,$3,'tracks',$4)`, [this.space.spaceId, taskId, id, this.space.ownerId]);
    return { id, number };
  }

  /** Something that is written on a task. */
  async says(taskId: string, author: string, body: string): Promise<string> {
    return (await this.db.query<{ id: string }>(
      `with e as (insert into public.entities(space_id,kind,position,created_by) values($1,'message',0,$2) returning id)
       insert into public.messages(entity_id,anchor_id,author_id,body,created_at) select id,$3,$2,$4,clock_timestamp() from e returning entity_id id`,
      [this.space.spaceId, author, taskId, body]))[0]!.id;
  }

  /** A line in the log of a run, as the job writes it. */
  async noted(run: string, what: string, key: string, over: { task?: string; n?: number; session?: string; acted?: boolean } = {}): Promise<void> {
    await this.db.query('insert into public.run_log(run_id,what,key,why,run_task_id,n,session_id,acted) values($1,$2,$3,$4,$5,$6,$7,$8)',
      [run, what, key, 'Its reason', over.task ?? null, over.n ?? null, over.session ?? null, over.acted ?? true]);
  }

  /** Something the server's own job does: no person, and its claim. */
  job<T>(work: (q: Sql) => Promise<T>, claim = 'runs.controller'): Promise<T> {
    return this.db.transaction(async (client) => {
      await client.query('set local role tm8_app');
      await client.query(`select set_config('tm8.background_job',$1,true), set_config('tm8.request_id','run-controller',true)`, [claim]);
      return work(async (sql, params = []) => (await client.query(sql, params)).rows as Row[]);
    });
  }

  /** A session that somebody starts on a task by hand, through the doors every start takes. */
  async spawn(taskId: string, teammate: string = this.team.builder, over: { by?: Caller; parent?: string; project?: string; loop?: string } = {}): Promise<string> {
    const by = over.by ?? this.space.owner;
    const id = await this.space.as(by, async (q) => ((await q(
      `select public.execution_spawn($1,$2,array[$3]::uuid[],$4,$5,null,null,'worker','claude-opus-5-6','claude-code','By hand',$6,false,500,null,$7,$8,p_triggered_by_loop_id => $9) r`,
      [this.space.spaceId, teammate, taskId, over.project ?? null, over.project ? 'project' : 'scratch', NODE, cmid('spawn'), over.parent ?? null, over.loop ?? null]))[0]!.r as { entity: { id: string } }).entity.id);
    await this.space.as(by, (q) => q('select public.record_session_credential_binding($1,$2)', [id, JSON.stringify({ effectiveCredentialSources: { anthropic: 'node' } })]));
    return id;
  }

  /** What its server writes down about a session: that it runs, waits, or has ended and how. */
  async session(id: string, status: 'running' | 'idle' | 'exited' | 'failed', ended: { kind?: string; reason?: string } = {}): Promise<void> {
    await this.space.as(this.space.owner, (q) => q('select public.work_session_transition($1,$2,null,null,null,$3,$4,$5)', [id, status, cmid('status'), ended.kind ?? null, ended.reason ?? null]));
  }

  /** The person's word on a task: `complete_task` for done, `set_work_state` for the rest. */
  async work(taskId: string, status: 'open' | 'working' | 'in_review' | 'blocked' | 'done' | 'cancelled'): Promise<void> {
    if (status === 'done') {
      await this.db.query(`update public.tasks set acceptance_criteria = '[]' where entity_id = $1`, [taskId]);
      await this.space.door('complete_task', taskId, await this.space.version(taskId), [], null);
    } else await this.space.as(this.space.owner, (q) => q('select public.set_work_state($1,$2,null,null,null,$3)', [taskId, status, cmid('work')]));
  }
}

/** A teammate of a space, and who made them. */
export async function teammate(db: W1ScratchDatabase, spaceId: string, by: string, name: string): Promise<string> {
  return (await db.query<{ id: string }>(
    `with e as (insert into public.entities(space_id,kind,position,created_by) values($1,'team_member',0,$2) returning id)
     insert into public.team_members(entity_id,owner_member_id,name,model) select id,$2,$3,'claude-opus-5-6' from e returning entity_id id`,
    [spaceId, by, name]))[0]!.id;
}

/** A folder with a repository, linked to a space. */
export async function linkProject(db: W1ScratchDatabase, spaceId: string, name: string, over: { trust?: string; repo?: string | null } = {}): Promise<{ id: string; entity: string }> {
  const [{ id }] = (await db.query<{ id: string }>(
    `insert into public.projects(name,working_dir,trust,repo_url) values($1,'/srv/'||internal.new_id(),$2,$3) returning id`,
    [name, over.trust ?? 'trusted', over.repo === undefined ? 'https://github.com/example/shop' : over.repo])) as [{ id: string }];
  await db.query('insert into public.space_projects(space_id,project_id) values($1,$2)', [spaceId, id]);
  const [{ entity }] = (await db.query<{ entity: string }>('select project_entity_id entity from public.project_links where space_id = $1 and project_id = $2', [spaceId, id])) as [{ entity: string }];
  return { id, entity };
}
