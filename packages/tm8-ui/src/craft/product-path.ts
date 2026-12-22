/**
 * THE PATH OF A PRODUCT CRAFT, worked out for the screen: the ten steps, the
 * pages under each, the approvals between them, and the one word each of them
 * can honestly say.
 *
 * What an approval says is the contract's rule (`craftApprovals`). Here it is
 * only placed. Steps 5 to 10 happen outside the craft's pages and nothing
 * records them yet: before a person approves the start of the build they have
 * not started, and after it this says "Not recorded" rather than guess.
 */
import {
  CRAFT_PAGE_ROLES, CRAFT_STEPS, craftApprovals,
  type CraftApproval, type CraftPageRoleInfo, type CraftProductState, type CraftStepId, type EntityId,
} from '@tm8/contract';

export type PathTone = 'done' | 'wait' | 'info' | 'open' | 'idle';

export interface PathPage {
  info: CraftPageRoleInfo;
  /** The page with this role, or null while no page has it. */
  id: EntityId | null;
  /** Null while nothing is written on it. */
  version: number | null;
  word: string;
  tone: PathTone;
  /** The approval that stands right after this page. */
  approval: CraftApproval | null;
}

export interface PathStep {
  id: CraftStepId;
  n: number;
  name: string;
  does: string;
  pages: PathPage[];
  /** A step with no page of its own is part of this one. */
  partOf: PathPage | null;
  word: string;
  tone: PathTone;
}

export interface ProductPath {
  steps: PathStep[];
  /** Where the product is: the step of the next page to write, or of the approval that comes next. */
  current: PathStep;
  /** How many of the eight pages have something on them. */
  written: number;
  /** The next page to write, or null when the next approval has every page it covers. */
  next: PathPage | null;
  /** The approval that waits for a person, if one does. */
  waiting: CraftApproval | null;
}

/** Security is a view of the architecture page, not a page (`CRAFT_PAGE_ROLES`). */
const PART_OF: Partial<Record<CraftStepId, CraftPageRoleInfo['role']>> = { secure: 'architecture' };
/** From here on the work is outside the craft's pages. */
const FIRST_UNRECORDED = 5;

export function productPath(product: CraftProductState): ProductPath {
  const approvals = craftApprovals(product);
  const pages = CRAFT_PAGE_ROLES.map((info) => pathPage(info, product, approvals));
  const mayBuild = approvals[2]!.last?.decision === 'approved';
  const open = approvals.find((approval) => approval.state.key !== 'approved') ?? approvals[2]!;
  const next = pages.find((page) => page.version === null && open.covers.includes(page.info.role)) ?? null;

  const steps = CRAFT_STEPS.map((step): PathStep => {
    const own = pages.filter((page) => page.info.step === step.id);
    const partOf = pages.find((page) => page.info.role === PART_OF[step.id]) ?? null;
    const says = step.n >= FIRST_UNRECORDED
      ? { word: mayBuild ? 'Not recorded' : 'Not started', tone: 'idle' as const }
      : stepSays(partOf ? [partOf] : own, approvals.find((approval) => approval.step === step.id));
    return { ...step, pages: own, partOf, ...says };
  });

  return {
    steps,
    /* The test plan is written before the build starts: that is still step 5. */
    current: steps.find((step) => step.id === (next && open.n !== 3 ? next.info.step : open.step))!,
    written: pages.filter((page) => page.version !== null).length,
    next,
    waiting: approvals.find((approval) => approval.state.needsYou) ?? null,
  };
}

function pathPage(info: CraftPageRoleInfo, product: CraftProductState, approvals: readonly CraftApproval[]): PathPage {
  const now = product.pages.find((page) => page.role === info.role);
  const covering = approvals.find((approval) => approval.covers.includes(info.role));
  const answered = covering?.last?.decision === 'approved';
  const says: Pick<PathPage, 'word' | 'tone'> = answered && covering.moved.includes(info.role) ? { word: 'Changed since approval', tone: 'wait' }
    : answered ? { word: 'Approved', tone: 'done' }
      : now && now.version !== null ? { word: 'Written', tone: 'open' }
        : { word: 'Not started', tone: 'idle' };
  /* An approval stands in its step, after the last page there that it covers. */
  const last = covering && CRAFT_PAGE_ROLES.filter((other) => other.step === covering.step && covering.covers.includes(other.role)).at(-1);
  return {
    info, ...says,
    id: (now?.entityId ?? null) as EntityId | null,
    version: now?.version ?? null,
    approval: last?.role === info.role ? covering! : null,
  };
}

/** What a step says: the approval that stands in it when there is something to say, or its pages. */
function stepSays(pages: readonly PathPage[], approval: CraftApproval | undefined): Pick<PathStep, 'word' | 'tone'> {
  if (approval && (approval.state.needsYou || approval.state.key === 'changes-asked')) {
    return { word: approval.state.word, tone: approval.state.tone };
  }
  if (pages.every((page) => page.tone === 'done')) return { word: 'Approved', tone: 'done' };
  const changed = pages.find((page) => page.tone === 'wait');
  if (changed) return { word: changed.word, tone: changed.tone };
  const written = pages.filter((page) => page.version !== null).length;
  if (written === 0) return { word: 'Not started', tone: 'idle' };
  return { word: pages.length === 1 ? 'Written' : `${written} of ${pages.length} written`, tone: 'open' };
}
