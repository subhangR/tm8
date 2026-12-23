/**
 * PRODUCT CRAFTS (migrations 470 to 473): ten steps from a plan to production,
 * eight pages with a role, and three approvals by a person.
 *
 * A YES IS ABOUT WHAT THE PERSON READ, not about a version number. The answer
 * names the versions, for people. Whether a page still says what it said then is
 * a fact only the database can give (`moved`): it compares the contents.
 *
 * A craft's facts are its `state.product`: which page has which role at which
 * version, and the last answer to each approval. They come from one SQL
 * function on both read paths. What the facts add up to is never stored: it is
 * worked out by `craftApprovals` each time it is read, on the server and on the
 * screen. `internal.craft_approval_states` is the same rule for the database,
 * which holds the door; `craft-approvals.pg.test.ts` keeps the two equal.
 */
import { z } from 'zod';

/** `blank`: pages in any order, as every craft was before 470. The default. */
export const CRAFT_TYPES = ['blank', 'product'] as const;
export type CraftType = (typeof CRAFT_TYPES)[number];

export const CRAFT_STEPS = [
  { id: 'plan', n: 1, name: 'Plan', does: 'Agree what to build and what done means' },
  { id: 'design', n: 2, name: 'Design', does: 'Prototype, solution, system and network design' },
  { id: 'secure', n: 3, name: 'Secure', does: 'Who may call what, and what is protected' },
  { id: 'infra', n: 4, name: 'Infrastructure', does: 'Where each part runs and how to go back' },
  { id: 'build', n: 5, name: 'Build', does: 'Agents write the parts, each in its own copy of the code' },
  { id: 'test', n: 6, name: 'Test', does: 'A different agent proves each part works' },
  { id: 'pr', n: 7, name: 'Raise PR', does: 'Checks and reviews on each pull request' },
  { id: 'merge', n: 8, name: 'Merge', does: 'You approve each merge' },
  { id: 'deploy', n: 9, name: 'Deploy', does: 'Staging first, then you approve production' },
  { id: 'operate', n: 10, name: 'Operate', does: 'Watch it, and turn problems into tasks' },
] as const;
export type CraftStepId = (typeof CRAFT_STEPS)[number]['id'];

const ROLES = ['brief', 'prototype', 'solution', 'architecture', 'infrastructure', 'plan', 'tests', 'runbook'] as const;
export type CraftPageRole = (typeof ROLES)[number];

export interface CraftPageRoleInfo {
  role: CraftPageRole;
  name: string;
  /** The kind the page is made as. A page of another kind may have the role too. */
  kind: 'doc' | 'artifact' | 'graph';
  /** A graph page's type. Run makes real tasks of an `entity` graph, so only the build plan is one. */
  graphType?: 'entity' | 'architecture';
  step: CraftStepId;
  holds: string;
}

/** What a page of a product is for, in the order a product's pages come. One page for each. */
export const CRAFT_PAGE_ROLES: readonly CraftPageRoleInfo[] = [
  { role: 'brief', name: 'Brief', kind: 'doc', step: 'plan', holds: 'Goal, users, what done means, what is left out' },
  { role: 'prototype', name: 'Prototype', kind: 'artifact', step: 'design', holds: 'Clickable screens, phone and desktop' },
  { role: 'solution', name: 'Solution design', kind: 'doc', step: 'design', holds: 'Features, data, operations, choices and why' },
  { role: 'architecture', name: 'Architecture', kind: 'graph', graphType: 'architecture', step: 'design', holds: 'One map: system, network, security, infrastructure' },
  { role: 'infrastructure', name: 'Infrastructure and cost', kind: 'doc', step: 'infra', holds: 'Where it runs, backup, way back, monthly cost' },
  { role: 'plan', name: 'Build plan', kind: 'graph', graphType: 'entity', step: 'build', holds: 'Parts, owners, order, what runs together' },
  { role: 'tests', name: 'Test and release plan', kind: 'doc', step: 'test', holds: 'What proves each part works' },
  { role: 'runbook', name: 'Runbook', kind: 'doc', step: 'operate', holds: 'Health, alerts, way back' },
];

/** What can have a role. Its version moves whenever what it says does; a story, a collection or a craft changes without that. */
export const CRAFT_ROLE_KINDS: readonly string[] = ['doc', 'graph', 'drawing', 'artifact', 'file'];

export type CraftApprovalNumber = 1 | 2 | 3;

export interface CraftApprovalInfo {
  n: CraftApprovalNumber;
  title: string;
  /** The step it stands in. */
  step: CraftStepId;
  /** The pages it covers, in the order they are read. */
  covers: readonly CraftPageRole[];
}

/** The three approvals. Each needs the one before it. */
export const CRAFT_APPROVALS: readonly CraftApprovalInfo[] = [
  { n: 1, title: 'Approve the prototype', step: 'design', covers: ['brief', 'prototype'] },
  { n: 2, title: 'Approve the full design', step: 'infra', covers: ['solution', 'architecture', 'infrastructure'] },
  { n: 3, title: 'Approve the start of the build', step: 'build', covers: ['plan', 'tests'] },
];

/* ------------------------------------------------------------------ facts */

export const CraftPageRoleSchema = z.enum(ROLES);
const ApprovalNumber = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const ApprovalDecision = z.enum(['approved', 'changes_asked']);

/** A page at the version a person looked at. */
const PageVersion = z.object({
  role: CraftPageRoleSchema,
  entityId: z.string().min(1),
  version: z.number().int().positive(),
}).strict();
export type CraftPageVersion = z.infer<typeof PageVersion>;

/** A page with a role, now. `version` is null while nothing is written on it: there is no version to name yet. */
const RolePage = PageVersion.extend({ version: z.number().int().positive().nullable() });
export type CraftRolePage = z.infer<typeof RolePage>;

/** One answer to an approval. Answers are only added: a later one follows, none is edited. */
const ApprovalRecord = z.object({
  id: z.string().min(1),
  approval: ApprovalNumber,
  decision: ApprovalDecision,
  pages: z.array(PageVersion),
  /**
   * Which of these pages no longer say what they said then: changed, emptied, taken out, or another page. Not a change:
   * a label, a new place in the tree, a graph's layout, the ids a Run writes.
   */
  moved: z.array(CraftPageRoleSchema),
  note: z.string().nullable(),
  /** The person who answered. */
  by: z.object({ id: z.string().min(1), displayName: z.string() }).strict(),
  at: z.string(),
}).strict();
export type CraftApprovalRecord = z.infer<typeof ApprovalRecord>;

export const CraftProductStateSchema = z.object({
  /** In role order. A role with no page is not listed. */
  pages: z.array(RolePage),
  /** The last answer to each approval that has one. */
  approvals: z.array(ApprovalRecord),
}).strict();
export type CraftProductState = z.infer<typeof CraftProductStateSchema>;

/**
 * `crafts.approvals.record`: a person's answer. `pages` are the pages as that
 * person saw them; if one has moved since, the answer is refused
 * (`page_changed`). There is no `actorId`: nobody answers in another's name.
 */
export const RecordCraftApprovalInputSchema = z.object({
  clientMutationId: z.string().min(1),
  approval: ApprovalNumber,
  decision: ApprovalDecision,
  pages: z.array(PageVersion.extend({ entityId: z.string().uuid() })).min(1),
  note: z.string().trim().max(4000).optional(),
}).strict().refine((input) => input.decision === 'approved' || Boolean(input.note), {
  path: ['note'], message: 'say what should change',
});
export type RecordCraftApprovalInput = z.infer<typeof RecordCraftApprovalInputSchema>;

/* ------------------------------------------------------------------- rule */

export type ApprovalStateKey = 'approved' | 'changed' | 'changes-asked' | 'waiting' | 'not-ready';

export interface ApprovalState {
  key: ApprovalStateKey;
  /** The word a person reads. Never shown as a colour alone. */
  word: string;
  tone: 'done' | 'wait' | 'info' | 'idle';
  /** One sentence: the fact that decided it. */
  why: string;
  /** Nothing moves until a person answers, and a person can. */
  needsYou: boolean;
}

export interface ApprovalFacts {
  /** The page versions that were approved, or null when the last answer was not a yes. */
  approved: readonly CraftPageVersion[] | null;
  /** Which of the pages answered about no longer say what they said then. */
  moved: readonly CraftPageRole[];
  /** The pages as they are now. */
  now: readonly CraftRolePage[];
  /** A person asked for changes, and no page has moved since. */
  changesAsked?: boolean;
  /** What has to happen before a person can answer, or null when they can. */
  waitsFor: string | null;
}

/** The state of one approval. The first line that fits decides. */
export function approvalState(f: ApprovalFacts): ApprovalState {
  if (f.approved) {
    const moves = f.approved.filter((was) => f.moved.includes(was.role)).map((was) => moveOf(was, f.now));
    if (moves.length > 0) {
      const what = `${moves.join(' and ')} after ${moves.length === 1 ? 'it was' : 'they were'} approved.`;
      return state('changed', 'Changed since approval', 'wait', f.waitsFor ? `${what} ${f.waitsFor}` : what, f.waitsFor === null);
    }
    return state('approved', 'Approved', 'done', 'Nothing on the pages it covers has changed since.');
  }
  if (f.changesAsked) return state('changes-asked', 'Changes asked', 'info', 'It is asked again when a page it covers changes.');
  if (f.waitsFor === null) return state('waiting', 'Waiting for you', 'wait', 'Only a person can approve.', true);
  return state('not-ready', 'Not ready', 'idle', f.waitsFor);
}

export interface CraftApproval extends CraftApprovalInfo {
  state: ApprovalState;
  /** The last answer, if there is one. Its `moved` says which pages changed since. */
  last: CraftApprovalRecord | null;
  /** What has to happen before a person can answer, or null when they can. */
  waitsFor: string | null;
}

/** The three approvals of a product as they stand now. */
export function craftApprovals(product: CraftProductState): CraftApproval[] {
  /** The first approval that does not stand. Everything after it waits for it. */
  let open: { n: number; changed: boolean } | null = null;
  return CRAFT_APPROVALS.map((info) => {
    const now = product.pages.filter((p) => info.covers.includes(p.role));
    const last = product.approvals.find((a) => a.approval === info.n) ?? null;
    const moved = last?.moved ?? [];
    const missing = info.covers.filter((role) => !now.some((p) => p.role === role && p.version !== null));
    const waitsFor = open ? `Approval ${open.n} comes first${open.changed ? ': a page it covers changed' : ''}.`
      : missing.length > 0 ? `Not written yet: ${missing.map(craftPageRoleName).join(', ')}.` : null;
    const result = approvalState({
      approved: last?.decision === 'approved' ? last.pages : null,
      moved,
      now,
      changesAsked: last?.decision === 'changes_asked' && moved.length === 0,
      waitsFor,
    });
    if (!open && result.key !== 'approved') open = { n: info.n, changed: result.key === 'changed' };
    return { ...info, state: result, last, waitsFor };
  });
}

export function craftPageRoleName(role: CraftPageRole): string {
  return CRAFT_PAGE_ROLES.find((r) => r.role === role)!.name;
}

/** What happened to a page that no longer says what it said at `was`. */
function moveOf(was: CraftPageVersion, pages: readonly CraftRolePage[]): string {
  const now = pages.find((p) => p.role === was.role);
  const name = craftPageRoleName(was.role);
  if (!now) return `${name} was taken out`;
  if (now.entityId !== was.entityId) return `${name} became another page`;
  if (now.version === null) return `${name} was emptied`;
  return `${name} went from version ${was.version} to version ${now.version}`;
}

function state(key: ApprovalStateKey, word: string, tone: ApprovalState['tone'], why: string, needsYou = false): ApprovalState {
  return { key, word, tone, why, needsYou };
}
