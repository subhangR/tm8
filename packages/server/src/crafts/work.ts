/**
 * WHO WORKS ON EACH CRAFT OF A LIST, and which open requests come from it: `CraftWork` in the contract, in one query for the
 * whole page. Nothing of it is stored: it is worked out each time, under the reader's own claims.
 *
 * It begins at what goes on in the Space, which is little, and not at the crafts, whose past is long: at the sessions whose
 * process runs and at the open requests. From each it goes up, to what it is about, to the task it works on, to what that
 * task was made for, to who sent it, until it stands at a craft or at a page of one. Only a chat that is answering is
 * looked for from the craft, because nothing keeps a list of those.
 */
import type { CraftWork, EntitySummary } from '@tm8/contract';

import type { Querier } from '../db/types.js';

/** How far up it goes: a session sent by a session that was sent by a chat about the craft is three steps. */
const STEPS = 6;

const CRAFTS_WORK = `/* crafts.work */
with recursive place as materialized (
  select c.id as node, c.id as craft from unnest($1::uuid[]) c(id)
  union all
  select p.dst_id, p.src_id from public.edges p where p.src_id = any($1::uuid[]) and p.type = 'contains'
), start(id, node, at, mate) as materialized (
  select ws.entity_id, ws.entity_id, coalesce(ws.started_at, ws.created_at),
         (select x.src_id from public.edges x where x.dst_id = ws.entity_id and x.type = 'participates_in' order by x.created_at desc limit 1)
    from public.work_sessions ws join public.entities e on e.id = ws.entity_id
   where ws.status in ('spawning', 'running', 'idle') and ws.outcome = 'open' and ws.session_kind = 'agent'
     and e.space_id = $2::uuid and e.deleted_at is null
  union all
  -- A request: it has no time. A form asks without naming who made it.
  select ar.id, n.node, null, null
    from public.attention_requests ar
    cross join lateral (
      select ar.entity_id as node union all select ar.source_session_id
      union all select f.dst_id from public.edges f where f.src_id = ar.entity_id and f.type = 'authored_from' and ar.source_session_id is null) n
   where ar.space_id = $2::uuid and ar.status in ('open', 'acknowledged') and n.node is not null
), up(id, node, at, mate, steps) as (
  select s.*, 0 from start s
  union
  select u.id, e.dst_id, u.at, u.mate, u.steps + 1
    from up u join public.edges e on e.src_id = u.node
     and (e.type in ('about', 'derived_from', 'launched_by') or (e.type = 'working_on' and e.props ->> 'endedAt' is null))
   where u.steps < ${STEPS}
), answering as materialized (
  select p.craft, a.src_id as id, max(coalesce(r.started_at, r.queued_at)) as at
    from place p
    join public.edges a on a.dst_id = p.node and a.type = 'about'
    join public.chat_turns r on r.chat_id = a.src_id and r.state = 'running'
   group by p.craft, a.src_id
), found as (
  select p.craft, u.id, u.at, u.mate from up u join place p on p.node = u.node
  union
  select w.craft, w.id, w.at, ch.teammate_id from answering w join public.chats ch on ch.entity_id = w.id and ch.space_id = $2::uuid
), work as materialized (
  -- Once for all crafts, and not once for each.
  select f.craft,
         jsonb_agg(jsonb_build_object('id', f.id,
                     'teammate', case when tm.entity_id is not null then jsonb_build_object('id', tm.entity_id, 'title', nullif(btrim(tm.name), '')) end)
                   order by f.at desc, f.id) filter (where f.at is not null) as agents,
         jsonb_agg(f.id) filter (where f.at is null) as requests
    from found f left join public.team_members tm on tm.entity_id = f.mate group by f.craft
)
select c.id,
       exists (select 1 from public.edges p join public.entities h on h.id = p.src_id and h.kind = 'craft' and h.deleted_at is null
                where p.dst_id = c.id and p.type = 'contains') as nested,
       coalesce(w.agents, '[]') as agents, coalesce(w.requests, '[]') as requests
  from unnest($1::uuid[]) c(id) left join work w on w.craft = c.id`;

/** The rows of a list with `state.work` on every craft. A list without crafts asks nothing. */
export async function withCraftWork(q: Querier, items: readonly EntitySummary[]): Promise<EntitySummary[]> {
  const crafts = items.filter((item) => item.state.kind === 'craft');
  if (crafts.length === 0) return [...items];
  const rows = await q.query<CraftWork & { id: string }>(CRAFTS_WORK, [crafts.map((craft) => craft.id), crafts[0]!.spaceId]);
  const work = new Map(rows.map(({ id, ...of }) => [id, of]));
  return items.map((item) => {
    const of = work.get(item.id);
    return of && item.state.kind === 'craft' ? { ...item, state: { ...item.state, work: of } } : item;
  });
}
