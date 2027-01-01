/**
 * WHAT KIND OF WORK A TASK IS. Who works shows in the robot, and what the work is shows on the desk: a computer for code, a
 * drawing board for design, a magnifying glass for a review. So each of them has a thing of its own that stands on it, told here
 * once for both views. Where a task stands says something else: how far along it is.
 */
import { jobOf, type FamilyId } from '../../bots/characters';
import { jobForName } from '../../bots/resolve';

export const KINDS = ['plan', 'find', 'design', 'code', 'fix', 'test', 'review', 'write', 'ship', 'other'] as const;
export type Kind = (typeof KINDS)[number];
/** `thing`: what stands on its desk. */
export const KIND: Readonly<Record<Kind, { name: string; thing: string }>> = {
  plan: { name: 'Planning', thing: 'A board with notes' },
  find: { name: 'Research', thing: 'A telescope' },
  design: { name: 'Design', thing: 'A drawing board' },
  code: { name: 'Code', thing: 'A computer' },
  fix: { name: 'Bug', thing: 'A computer with a bug on it' },
  test: { name: 'Test', thing: 'Test tubes' },
  review: { name: 'Review', thing: 'A magnifying glass' },
  write: { name: 'Writing', thing: 'A typewriter' },
  ship: { name: 'Release', thing: 'A rocket' },
  other: { name: 'Anything else', thing: 'Papers' },
};

/** Where two begin at the same word, the first of them has it: "Add tests" is a test, and "Write the migration" is code. */
const WORDS: readonly (readonly [Kind, RegExp])[] = [
  ['test', /\b((add|write|create|more|missing|run|fix)\s+((the|a|an|some|more|all|unit|load|browser|e2e|flaky|failing|missing)\s+)*)?(tests?|testing|qa|regressions?|e2e|smoke|benchmarks?)\b/i],
  ['code', /\bwrit\w*\s+((the|a|an|some|new)\s+)*(code|scripts?|migrations?|api|functions?|components?|hooks?|quer(y|ies)|sql|parsers?)\b/i],
  ['review', /\b(review\w*|audit\w*|verif\w*|check(s|ed|ing)?|validat\w*|inspect\w*|proofread\w*|approv\w*|sign-?off|second look)\b/i],
  ['fix', /\b(fix\w*|bugs?|bugfix\w*|hotfix\w*|debug\w*|crash\w*|broken|repair\w*|flaky|errors?)\b/i],
  ['design', /\b(design\w*|redesign\w*|mock-?ups?|figma|ui|ux|wireframes?|layouts?|visuals?|logo|icons?|prototypes?|illustrat\w*|sketch\w*|draw\w*|colou?rs?)\b/i],
  ['find', /\b(research\w*|explor\w*|investigat\w*|poc|spike|compar\w*|analy[sz]\w*|evaluat\w*|study|find out|look into|look up|discover\w*)\b/i],
  ['write', /\b(docs?|document\w*|writ\w*|copy|readme|guides?|blog|posts?|notes?|prd|brief|content|newsletter|reports?|translat\w*)\b/i],
  ['plan', /\b(plan|plans|planning|coordinat\w*|roadmap|epic|milestones?|strateg\w*|orchestrat\w*|kick-?off)\b/i],
  ['ship', /\b(deploy\w*|releas\w*|ship\w*|publish\w*|roll-?outs?|roll out)\b/i],
  ['code', /\b(build\w*|implement\w*|add|refactor\w*|code|coding|migrat\w*|integrat\w*|api|develop\w*|backend|frontend|make|scripts?|wire up|set up|upgrad\w*)\b/i],
];
/** The first telling word of a title decides. Null: it has none. */
export function kindOfTitle(title: string): Kind | null {
  let best: Kind | null = null, first = Infinity;
  for (const [kind, words] of WORDS) { const at = title.search(words); if (at >= 0 && at < first) { first = at; best = kind; } }
  return best;
}

const OF_FAMILY: Readonly<Record<FamilyId, Kind>> = { lead: 'plan', build: 'code', check: 'review', data: 'find', make: 'design', ops: 'ship', words: 'write', help: 'find' };
/** Jobs that do something else than the rest of their family. */
const OF_JOB: Readonly<Record<string, Kind>> = { tester: 'test', performance: 'test', debugger: 'fix', database: 'code', 'data-engineer': 'code', incident: 'fix', 'ux-researcher': 'find' };
/** What a teammate's name says it does. Null: it does whatever comes. */
export function kindOfMate(name: string | null | undefined): Kind | null {
  const job = name ? jobForName(name) : 'worker';
  return job === 'worker' ? null : OF_JOB[job] ?? OF_FAMILY[jobOf(job)!.fam];
}
