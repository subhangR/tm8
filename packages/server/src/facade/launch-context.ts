import type {
  LaunchContextEntry,
  LaunchContextRole,
  LaunchContextSource,
  RelevanceLevel,
  SessionLaunchContext,
} from '@tm8/contract';

import type { Db, DbClaims } from '../db/types.js';

/**
 * The launch's selections as the session's Connections tab shows them: every
 * entity the stored manifest names, with why it was there.
 *
 * READ UNDER THE VIEWER'S CLAIMS, ENTRY BY ENTRY. Being able to read the
 * session is not being able to read everything it loaded: a manifest names
 * tasks, references and skills its launcher could read. So each id is looked
 * up in `public.entities` under RLS, and one the viewer cannot read — or one
 * since deleted — is counted, never named. Titles and kinds come from that
 * read, not from the manifest, for the same reason.
 *
 * The manifest is untyped JSON written by whatever build launched the session
 * (see SessionLaunchRecord), so every key is read defensively and a shape this
 * build does not know contributes nothing rather than failing the read.
 */
export async function projectLaunchContext(
  db: Db,
  claims: DbClaims,
  manifest: Record<string, unknown>,
): Promise<SessionLaunchContext> {
  const { candidates, unlinkedSkillCount } = collectCandidates(manifest);
  const memoryIds = memoryIdsOf(manifest);
  const unlinkedMemories = unlinkedMemoriesOf(manifest, memoryIds);

  const ids = [...new Set(candidates.map((c) => c.entityId))];
  // No teammate to check them against: text-only memories are counted, not shown.
  if (ids.length === 0) {
    return { entries: [], hiddenCount: unlinkedMemories.length, unlinkedMemories: [], unlinkedSkillCount };
  }

  const taskIds = candidates.filter((c) => c.role === 'task').map((c) => c.entityId);
  const teamMemberId = candidates.find((c) => c.role === 'teammate')?.entityId ?? null;
  const [visible, jev] = await Promise.all([
    db.query<{ id: string; kind: string; title: string; teammate_remembers: boolean; remembering_tasks: string[] }>(
      claims,
      `with recursive lineage as (
         select t.id, t.parent_id, 0 as depth from public.entities t where t.id = $2 and t.kind = 'team_member'
         union all
         select p.id, p.parent_id, l.depth + 1 from lineage l join public.entities p on p.id = l.parent_id
          where p.kind = 'team_member' and p.deleted_at is null and l.depth < 16
       )
       select e.id, e.kind,
              coalesce(case e.kind
                when 'task' then t.title
                when 'doc' then d.title
                when 'team_member' then tm.name
                when 'file' then f.name
                when 'work_session' then nullif(ws.title, '')
                when 'skill' then sk.name
                when 'memory' then left(m.statement, 200)
                when 'artifact' then ar.name
                when 'drawing' then dr.title
                when 'channel' then ch.name
                when 'collection' then col.name
                when 'story' then st.title
                when 'craft' then dsg.title
                when 'graph' then gr.title
              end, e.kind) as title,
              exists (select 1 from public.edges r
                       where r.type = 'remembers' and r.src_id in (select id from lineage) and r.dst_id = e.id) as teammate_remembers,
              array(select r.src_id::text from public.edges r
                     where r.type = 'remembers' and r.src_id = any($3::uuid[])
                       and r.dst_id = e.id) as remembering_tasks
         from public.entities e
         left join public.tasks t on t.entity_id = e.id
         left join public.documents d on d.entity_id = e.id
         left join public.team_members tm on tm.entity_id = e.id
         left join public.files f on f.entity_id = e.id
         left join public.work_sessions ws on ws.entity_id = e.id
         left join public.skills sk on sk.entity_id = e.id
         left join public.memories m on m.entity_id = e.id
         left join public.artifacts ar on ar.entity_id = e.id
         left join public.drawings dr on dr.entity_id = e.id
         left join public.channels ch on ch.entity_id = e.id
         left join public.collections col on col.entity_id = e.id
         left join public.stories st on st.entity_id = e.id
         left join public.crafts dsg on dsg.entity_id = e.id
         left join public.graphs gr on gr.entity_id = e.id
        where e.id = any($1::uuid[]) and e.deleted_at is null`,
      [ids, teamMemberId, taskIds],
    ),
    loadJevRatings(db, claims, manifest),
  ]);
  const byId = new Map(visible.map((row) => [row.id, row]));
  const teammateVisible = teamMemberId !== null && byId.has(teamMemberId);

  const entries: LaunchContextEntry[] = [];
  const seen = new Set<string>();
  const hidden = new Set<string>();
  for (const c of candidates) {
    const key = `${c.role}:${c.entityId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const row = byId.get(c.entityId);
    if (!row) {
      hidden.add(c.entityId);
      continue;
    }
    const rating = jev.get(c.entityId) ?? null;
    let source = c.source;
    if (rating?.suggested && (c.role === 'teammate' || c.role === 'memory' || c.role === 'skill')) {
      source = 'jev';
    } else if (c.role === 'memory') {
      // Not recorded at launch (the §6 audit will record it); read from the
      // graph's `remembers` edges now, which is what put it in the launch
      // unless those edges have changed since. The teammate's memories include
      // those of the teammates it builds on.
      // Only a teammate or task the viewer can read may be named as the source.
      source = row.teammate_remembers && teammateVisible
        ? 'teammate'
        : row.remembering_tasks.some((id) => byId.has(id)) ? 'task' : 'requested';
    }
    entries.push({
      entityId: c.entityId,
      role: c.role,
      kind: row.kind,
      title: row.title,
      source,
      viaTaskId: c.viaTaskId,
      skillLoad: c.skillLoad,
      jev: rating ? { level: rating.level, score: rating.score } : null,
    });
  }
  // Text-only memories cannot be checked one by one: they have no ids. They
  // are the teammate's memories, so they show only to a viewer who can read
  // the teammate, and are otherwise counted like any other hidden entry.
  return teammateVisible
    ? { entries, hiddenCount: hidden.size, unlinkedMemories, unlinkedSkillCount }
    : { entries, hiddenCount: hidden.size + unlinkedMemories.length, unlinkedMemories: [], unlinkedSkillCount };
}

interface Candidate {
  entityId: string;
  role: LaunchContextRole;
  source: LaunchContextSource;
  viaTaskId: string | null;
  skillLoad: 'native' | 'indexed' | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** In display order: teammate, tasks, memories, skills, then what the tasks carried, the design and its pages, then the coordinator. */
function collectCandidates(manifest: Record<string, unknown>): {
  candidates: Candidate[];
  unlinkedSkillCount: number;
} {
  const out: Candidate[] = [];
  let unlinkedSkillCount = 0;
  const add = (
    entityId: unknown,
    role: LaunchContextRole,
    source: LaunchContextSource,
    viaTaskId: string | null = null,
    skillLoad: Candidate['skillLoad'] = null,
  ) => {
    if (isId(entityId)) out.push({ entityId, role, source, viaTaskId, skillLoad });
  };

  add(recordOf(manifest.agent)?.teamMemberId, 'teammate', 'launch');
  const tasks = arrayOf(manifest.tasks)
    .map(recordOf)
    .filter((t): t is Record<string, unknown> => t !== null);
  for (const task of tasks) add(task.id, 'task', 'launch');
  for (const id of memoryIdsOf(manifest) ?? []) add(id, 'memory', 'requested');
  // Since launch card v3 every memory is a `<context_index>` entry, not a
  // `memoryIds` text (a dropped one is not in the prompt, so not here).
  for (const group of arrayOf(recordOf(manifest.contextIndex)?.groups)) {
    if (recordOf(group)?.name !== 'memories') continue;
    for (const entry of arrayOf(recordOf(group)?.entries)) add(recordOf(entry)?.id, 'memory', 'requested');
  }

  // `effectiveSkills` says which load path each skill took; a manifest that
  // predates it lists them in `skills` only.
  const effective = recordOf(manifest.effectiveSkills);
  const skillRows: Array<[unknown, Candidate['skillLoad']]> = effective
    ? [
        ...arrayOf(effective.native).map((s) => [s, 'native'] as [unknown, Candidate['skillLoad']]),
        ...arrayOf(effective.indexed).map((s) => [s, 'indexed'] as [unknown, Candidate['skillLoad']]),
      ]
    : arrayOf(manifest.skills).map((s) => [s, null] as [unknown, Candidate['skillLoad']]);
  for (const [value, load] of skillRows) {
    const skill = recordOf(value);
    if (!skill) continue;
    if (!isId(skill.entityId)) {
      unlinkedSkillCount += 1;
      continue;
    }
    const viaTaskId = isId(skill.viaTaskId) ? skill.viaTaskId : null;
    add(skill.entityId, 'skill', viaTaskId ? 'task' : 'teammate', viaTaskId, load);
  }

  for (const task of tasks) {
    const taskId = isId(task.id) ? task.id : null;
    for (const value of arrayOf(task.linked)) {
      const linked = recordOf(value);
      add(linked?.entityId, linked?.link === 'attached_to' ? 'attachment' : 'reference', 'task', taskId);
    }
    for (const value of arrayOf(task.attachments)) {
      add(recordOf(value)?.fileEntityId, 'attachment', 'task', taskId);
    }
  }
  // Run on a design (304): the design the task was derived from, then its
  // pages in page order — what the session was told to create from.
  const design = recordOf(manifest.design);
  if (design) {
    const viaTaskId = isId(design.taskId) ? design.taskId : null;
    add(design.id, 'reference', 'task', viaTaskId);
    for (const value of arrayOf(design.pages)) add(recordOf(value)?.id, 'reference', 'task', viaTaskId);
  }
  add(recordOf(manifest.coordinator)?.sessionId, 'coordinator', 'launch');
  return { candidates: out, unlinkedSkillCount };
}

function memoryIdsOf(manifest: Record<string, unknown>): string[] | null {
  const ids = recordOf(manifest.context)?.memoryIds;
  return Array.isArray(ids) ? ids.filter(isId) : null;
}

/**
 * The memories recorded as text only. Relies on the PREFIX RULE documented on
 * `Tm8Manifest.context`: the first `memoryIds.length` entries of `agent.memory`
 * are those memories, in order, and only the rest have no id. Without ids
 * recorded, every entry is text only.
 */
function unlinkedMemoriesOf(manifest: Record<string, unknown>, memoryIds: string[] | null): string[] {
  const texts = arrayOf(recordOf(manifest.agent)?.memory).filter(
    (m): m is string => typeof m === 'string',
  );
  return memoryIds ? texts.slice(memoryIds.length) : texts;
}

interface JevRating {
  level: RelevanceLevel;
  score: number;
  suggested: boolean;
}

const LEVELS: ReadonlySet<string> = new Set(['irrelevant', 'background', 'useful', 'critical']);

/**
 * Jev's per-entity ratings for the run this launch came from, keyed by entity
 * id. `jev_runs` is readable by space members (201), so under the viewer's
 * claims a run they cannot see yields no ratings rather than an error.
 */
async function loadJevRatings(
  db: Db,
  claims: DbClaims,
  manifest: Record<string, unknown>,
): Promise<Map<string, JevRating>> {
  const ratings = new Map<string, JevRating>();
  const runId = recordOf(manifest.launch)?.jevRunId;
  if (!isId(runId)) return ratings;
  const rows = await db.query<{ suggestions: unknown }>(
    claims,
    `select suggestions from public.jev_runs where id = $1`,
    [runId],
  );
  const suggestions = recordOf(rows[0]?.suggestions);
  if (!suggestions) return ratings;
  for (const group of ['teammates', 'memories', 'skills']) {
    for (const value of arrayOf(recordOf(suggestions[group])?.items)) {
      const item = recordOf(value);
      if (!item || !isId(item.id) || typeof item.level !== 'string' || !LEVELS.has(item.level)) continue;
      ratings.set(item.id, {
        level: item.level as RelevanceLevel,
        score: typeof item.score === 'number' ? item.score : 0,
        suggested: item.suggested === true,
      });
    }
  }
  return ratings;
}
