/**
 * A SEAM WITH A TEAM TO MAP: the shared fixture plus invented teammates that
 * build on one another. Used by the map's tests and by `e2e/entity-map-harness`,
 * so what is photographed is what is asserted. Never imported by the app.
 *
 * `launchDefaults` is the node's answer in miniature (its own memories and
 * skills, then the parent chain's), because the fixture serves none.
 */
import type { EntityId, EntitySummary, LaunchDefaultItem, LaunchDefaultsResult } from '@tm8/contract';
import { createFixtureSeam } from '../data';

const TEAM: readonly { key: string; title: string; on?: string; identity: string; memories?: readonly string[]; skills?: readonly string[] }[] = [
  {
    key: 'worker',
    title: 'Worker',
    identity: 'You finish one task at a time. Read the task first, do the smallest thing that settles it, and say what you checked.',
    memories: ['Run the checks for the package you changed before you say it is done', 'Screens are judged on a phone first'],
    skills: ['Write a pull request'],
  },
  {
    key: 'crafter',
    title: 'Crafter',
    on: 'worker',
    identity: 'You design and build screens. Start from what the reader needs to do, then lay it out.',
    memories: ['Colours come from the tokens file, never from a hex code'],
    skills: ['Take screenshots'],
  },
  { key: 'web', title: 'Web builder', on: 'crafter', identity: 'You build pages for the browser.', memories: ['Wide tables scroll inside their own box'] },
  { key: 'mobile', title: 'Mobile builder', on: 'crafter', identity: 'You build screens for phones.' },
  { key: 'tester', title: 'Tester', on: 'worker', identity: 'You try to break what was built.', memories: ['Try the empty state and the longest name'] },
  { key: 'reviewer', title: 'Reviewer', on: 'worker', identity: 'You read a change and say what is wrong with it.' },
  { key: 'lead', title: 'Coordinator', identity: 'You split work and hand it out.', memories: ['One owner for each task'] },
  { key: 'planner', title: 'Planner', on: 'lead', identity: 'You turn a goal into steps.' },
  { key: 'dreamer', title: 'Dreamer', identity: 'You tidy memories once a day.' },
];

export type MapSeam = ReturnType<typeof createFixtureSeam>;

export async function createMapSeam(): Promise<{ seam: MapSeam; ids: Record<string, EntityId> }> {
  const seam = createFixtureSeam();
  const spaceId = (await seam.spaces())[0]!.id;
  let step = 0;
  const cmid = () => `map-kit-${(step += 1)}`;
  const make = async (kind: string, title: string, content: Record<string, unknown>, parentId: EntityId | null = null) => {
    const made = await seam.commands.createEntity({ spaceId, kind, title, content, parentId, clientMutationId: cmid() } as never);
    return made.entity!.id;
  };

  const ids: Record<string, EntityId> = {};
  for (const mate of TEAM) {
    const id = await make('team_member', mate.title, {}, mate.on ? ids[mate.on]! : null);
    ids[mate.key] = id;
    const made = await seam.entity(id);
    await seam.commands.patchEntity(id, {
      content: { identity: mate.identity }, expectedVersion: made.version, clientMutationId: cmid(),
    } as never);
    for (const statement of mate.memories ?? []) {
      const memory = await make('memory', statement, {
        statement, mechanism: 'Seen in review', subjectScope: 'This space', doesNotEstablish: 'That it holds elsewhere',
      });
      await seam.commands.createEdge({ srcId: id, dstId: memory, type: 'remembers', clientMutationId: cmid() });
    }
    for (const skill of mate.skills ?? []) {
      const skillId = await make('skill', skill, {});
      await seam.commands.createEdge({ srcId: id, dstId: skillId, type: 'equips', clientMutationId: cmid() });
    }
  }

  const defaults = async (_space: EntityId, input: { teamMemberId: EntityId }): Promise<LaunchDefaultsResult> => {
    const memories: LaunchDefaultItem[] = [];
    const skills: LaunchDefaultItem[] = [];
    const add = (into: LaunchDefaultItem[], row: EntitySummary, depth: number) => {
      if (into.some((item) => item.entityId === row.id)) return;
      into.push({
        entityId: row.id, kind: row.kind, title: row.title, via: depth === 0 ? 'teammate' : 'inherited',
        headerText: null, headerSource: null, promptBytes: 220 + row.title.length,
      });
    };
    for (let id: EntityId | null = input.teamMemberId, depth = 0; id !== null; depth += 1) {
      const detail = await seam.entity(id);
      for (const group of detail.connections.outgoing) {
        for (const edge of group.edges) {
          if (group.type === 'remembers') add(memories, edge.target, depth);
          if (group.type === 'equips') add(skills, edge.target, depth);
        }
      }
      id = detail.parentId as EntityId | null;
    }
    const group = (items: LaunchDefaultItem[], budget: number | null) => ({ items, total: items.length, budget, floor: 0, minEntries: 1 });
    return {
      memories: group(memories, 12288), skills: group(skills, null), references: group([], null), teammates: group([], null),
      taskId: null, contextIndex: 'on', warnings: [],
    };
  };
  (seam.commands as { launchDefaults?: unknown }).launchDefaults = { defaults };
  return { seam, ids };
}
