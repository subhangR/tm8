/**
 * The roster every space starts with — roles, not models.
 *
 * A teammate is a context piece: a persona, its memories and its skills. The
 * model is a setting on it (and an override per launch), so the default roster
 * names jobs rather than one teammate per catalog row. The server seeds these
 * (`packages/server/src/bootstrap/default-teammates.ts`); the names live here
 * because the UI also needs one of them — a Craft chat or session starts with
 * the Crafter when the viewer has not picked anyone.
 *
 * Ten: seven ways of working that a more specific teammate builds on (a
 * front-end developer is a Worker, a security auditor is a Reviewer), then the
 * three that run tm8 itself. In seeding order.
 */
export const HOUSE_TEAMMATE_NAMES = {
  worker: 'Worker',
  coordinator: 'Coordinator',
  planner: 'Planner',
  researcher: 'Researcher',
  reviewer: 'Reviewer',
  tester: 'Tester',
  crafter: 'Crafter',
  helper: 'TM8 Helper',
  dreamer: 'Dreamer',
  dispatcher: 'Dispatcher',
} as const;

export type HouseTeammateKey = keyof typeof HOUSE_TEAMMATE_NAMES;

/**
 * Defaults that are no longer seeded: the Graph Architect's job went to the
 * Crafter and the Teammate Manager's to the TM8 Helper. Spaces that already
 * have them keep them, so the UI still has to know the names.
 */
export const FORMER_HOUSE_TEAMMATE_NAMES = {
  teammateManager: 'Teammate Manager',
  graphArchitect: 'Graph Architect',
} as const;
