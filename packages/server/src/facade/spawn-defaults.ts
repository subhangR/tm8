/**
 * SPAWN'S DEFAULTS, per selection group (integrated design 01a0d348 §5.1) —
 * what a launch loads for a group it does not select.
 *
 * ONE SET OF LOADERS, TWO READERS. `loadSpawnContext` (execution-handlers)
 * reads them to audit every default an exact set leaves out as
 * `not-selected`, and to build the skill index; `launch.defaults` reads them
 * so the launch sheet pre-ticks exactly what spawn would load. A second copy
 * of any of these queries in the sheet's read would be free to drift from
 * spawn's — which is the reason this module exists.
 *
 * Every loader takes the caller's transaction, so RLS decides what exists.
 */
import { SPAWN_SELECTION_REFERENCE_KINDS } from '@tm8/contract';
import type { ResolvedSkillRow } from '@tm8/execution';

import type { Querier } from '../db/types.js';
import { loadSkillEquipment, loadTaskSkillEquipment } from '../skills/equipment.js';

/**
 * The teammate, then the teammates it builds on (`parent_id`), nearest first.
 * Memories come down this line the way skills already do (`loadSkillEquipment`:
 * same kind, same space, live, at most 16 hops up). A teammate that cannot be
 * read or is gone gives an empty line, and with it no memories.
 */
export async function loadTeammateLineage(q: Querier, spaceId: string, teamMemberId: string): Promise<string[]> {
  const rows = await q.query<{ id: string }>(
    `with recursive chain as (
       select e.id, e.parent_id, 0 as depth from public.entities e
        where e.id = $1 and e.space_id = $2 and e.kind = 'team_member' and e.deleted_at is null
       union all
       select p.id, p.parent_id, c.depth + 1 from chain c join public.entities p on p.id = c.parent_id
        where p.space_id = $2 and p.kind = 'team_member' and p.deleted_at is null and c.depth < 16
     ) select id::text as id from chain order by depth`,
    [teamMemberId, spaceId],
  );
  return rows.map((row) => row.id);
}

/**
 * The memories defaults: what the teammate `remembers`, then what the
 * teammates it builds on remember (nearest first), then the spawn tasks',
 * minus superseded (a superseded memory is known-replaced context), each in
 * creation order — exactly the working set the no-selection path injects.
 * `depth` is hops from the launch teammate to the nearest one that remembers
 * it (0 = its own), or null when only a task does (a teammate wins a tie).
 */
export async function loadMemoryDefaults(
  q: Querier,
  spaceId: string,
  teamMemberId: string,
  taskIds: readonly string[],
): Promise<Array<{ entityId: string; depth: number | null }>> {
  const lineage = await loadTeammateLineage(q, spaceId, teamMemberId);
  const rows = await q.query<{ entity_id: string; depth: number | null }>(
    `select m.entity_id,
            (select min(array_position($1::uuid[], rt.src_id)) - 1 from public.edges rt
              where rt.type = 'remembers' and rt.src_id = any($1::uuid[]) and rt.dst_id = m.entity_id) as depth
       from public.memories m
       join public.entities e on e.id = m.entity_id and e.deleted_at is null
      where e.space_id = $2
        and exists (select 1 from public.edges r
                     where r.type = 'remembers' and r.dst_id = m.entity_id
                       and (r.src_id = any($1::uuid[]) or r.src_id = any($3::uuid[])))
        and not exists (select 1 from public.edges s
                         where s.type = 'supersedes' and s.dst_id = m.entity_id)
      order by depth nulls last, m.created_at, m.entity_id`,
    [lineage, spaceId, [...taskIds]],
  );
  return rows.map((row) => ({ entityId: row.entity_id, depth: row.depth === null ? null : Number(row.depth) }));
}

/**
 * The skills defaults: what the spawn's TASKS equip that the persona lacks,
 * then the persona's own (and its ancestors', `depth` > 0) — spawn's order,
 * deduped by id with the persona's row winning. `depth` -1 marks a task row.
 */
export async function loadSkillDefaults(
  q: Querier,
  spaceId: string,
  teamMemberId: string,
  taskIds: readonly string[],
): Promise<ResolvedSkillRow[]> {
  const personaEquipped = await loadSkillEquipment(q, spaceId, teamMemberId);
  const personaIds = new Set(personaEquipped.map((row) => row.entityId));
  return [
    ...(await loadTaskSkillEquipment(q, spaceId, taskIds)).filter((row) => !personaIds.has(row.entityId)),
    ...personaEquipped,
  ];
}

/**
 * The spawn tasks' reference DEFAULTS, uncapped: live same-space peers of a
 * selectable reference kind that a task links by outgoing `relates_to` or
 * incoming `attached_to` (a file attached to a task is its attachment). The
 * same edges the assignment snapshot's `linked` / `attachments` read, minus
 * its row cap, because a default left out of an exact set must be recorded
 * even when the snapshot never read it. Edge order, first link wins.
 */
export async function loadReferenceDefaults(
  q: Querier,
  spaceId: string,
  taskIds: readonly string[],
): Promise<Array<{ entityId: string; kind: string; link: string }>> {
  return loadLinkDefaults(q, spaceId, taskIds, SPAWN_SELECTION_REFERENCE_KINDS);
}

/**
 * The spawn tasks' TEAMMATE defaults (`selection.teammateIds`, launch card v3
 * Decision 7): the live same-space teammates a task links, by the same edges
 * and in the same order as `loadReferenceDefaults`, the launch teammate
 * excluded (it is never in its own teammates group). Empty for most workers.
 */
export async function loadTeammateDefaults(
  q: Querier,
  spaceId: string,
  taskIds: readonly string[],
  launchTeamMemberId: string,
): Promise<Array<{ entityId: string; kind: string; link: string }>> {
  return (await loadLinkDefaults(q, spaceId, taskIds, ['team_member']))
    .filter((row) => row.entityId !== launchTeamMemberId);
}

async function loadLinkDefaults(
  q: Querier,
  spaceId: string,
  taskIds: readonly string[],
  kinds: readonly string[],
): Promise<Array<{ entityId: string; kind: string; link: string }>> {
  if (taskIds.length === 0) return [];
  const rows = await q.query<{ entity_id: string; kind: string; link: string }>(
    `select d.entity_id, d.kind, d.link
       from (
         select distinct on (l.peer_id) l.peer_id as entity_id, pe.kind, l.link, l.created_at, l.edge_id
           from (
             select r.dst_id as peer_id, 'relates_to'::text as link, r.created_at, r.id as edge_id
               from public.edges r
              where r.src_id = any($1::uuid[]) and r.type = 'relates_to'
             union all
             select a.src_id, 'attached_to', a.created_at, a.id
               from public.edges a
              where a.dst_id = any($1::uuid[]) and a.type = 'attached_to'
           ) l
           join public.entities pe
             on pe.id = l.peer_id and pe.space_id = $2 and pe.deleted_at is null
            and pe.kind = any($3::text[])
          order by l.peer_id, l.created_at, l.edge_id
       ) d
      order by d.created_at, d.edge_id`,
    [taskIds, spaceId, [...kinds]],
  );
  return rows.map((row) => ({ entityId: row.entity_id, kind: row.kind, link: row.link }));
}

