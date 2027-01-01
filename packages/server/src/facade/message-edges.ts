/**
 * THE MESSAGES POSTED ON AN ENTITY, AS ONE GROUP OF ITS DETAIL.
 *
 * Every message has an edge to what it was posted on, and every message a
 * session wrote has one to that session. A detail used to carry them all, each
 * with both of its ends as whole summaries: a task that was talked about for
 * three weeks came to 11.9 MB, 11.6 of them these edges, each time it was
 * opened. Nobody reads the messages there. They are `messages.list`, and a
 * detail says how many there are and shows the newest.
 *
 * `summary.count` is all the messages and `nextCursor` reads on from the newest, by
 * `entities.connections`. A message counts once: one that a session posted on
 * itself is with what it wrote, as the page says it ("12 messages, 5 sent").
 */
import type { EdgeGroup } from '@tm8/contract';

import type { Querier } from '../db/types.js';

/** What points from a message at the entity it belongs to. */
export const MESSAGE_EDGES = ['anchored_to', 'authored_from'] as const;
/** How many of them a detail carries whole. */
export const MESSAGE_EDGES_SHOWN = 10;
/** The operation that reads the rest (`EdgeGroupSummary.operation`). */
export const MESSAGE_EDGES_OPERATION = 'entities.connections';

/** SQL over edge alias `edge`: it is not one of those, pointing at `anchor` (a bound parameter). `kind`: how the kind of its source is asked. */
export function notAMessageOn(edge: string, anchor: string, kind: string): string {
  return `not (${edge}.dst_id = ${anchor} and ${edge}.type in ('anchored_to', 'authored_from') and ${kind} = 'message')`;
}

/** How many live messages the caller may see on the entity, by edge type. Types without any are left out. */
export async function countMessagesOn(q: Querier, id: string): Promise<Map<string, number>> {
  const rows = await q.query<{ type: string; n: string }>(
    `/* entities.messages-on:count */
     select said.type, count(*) as n
       from (select g.src_id, case when bool_or(g.type = 'authored_from') then 'authored_from' else 'anchored_to' end as type
               from public.edges g
              where g.dst_id = $1 and g.type in ('anchored_to', 'authored_from')
              group by g.src_id) said
       cross join lateral (
         select e.kind, e.deleted_at from public.entities e where e.id = said.src_id limit 1
       ) src
      where src.kind = 'message' and src.deleted_at is null
      group by said.type`,
    [id],
  );
  return new Map(rows.map((row) => [row.type, Number(row.n)]));
}

/** What such a group says beside its newest edges, once one of the two was cut short. Nothing otherwise: then they are all there. */
export function messageGroupExtras(type: string, counts: ReadonlyMap<string, number>, cut: boolean, cursor?: string): Pick<EdgeGroup, 'summary' | 'nextCursor'> {
  if (!cut || !(MESSAGE_EDGES as readonly string[]).includes(type)) return {};
  return {
    summary: { count: counts.get(type) ?? 0, operation: MESSAGE_EDGES_OPERATION },
    ...(cursor ? { nextCursor: cursor } : {}),
  };
}
