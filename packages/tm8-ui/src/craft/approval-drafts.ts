/**
 * WHAT A PERSON HAS UNDER WAY ON A CRAFT'S APPROVALS: what the box showed them, the note they are writing, an answer
 * that tm8 has not replied to. It is not the box's own. The box goes when a page is opened from it, and on a phone the
 * whole craft goes, while the answer is still on its way. So it is kept here, by craft, as long as tm8 is open in this
 * Space (`useCraft`), and every box of that craft draws the same.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CraftApprovalNumber, CraftApprovalRecord, CraftPageVersion } from '@tm8/contract';

/** An answer that was sent, until the craft shows it or tm8 refuses it. */
export interface SentAnswer {
  decision: CraftApprovalRecord['decision'];
  note: string;
  /** The last answer there was before it: the one that comes after that is this one. */
  after: string | null;
}

export interface ApprovalDraft {
  /** The page versions the box first showed. Null before it waited for a person, and after an answer. */
  shown: readonly CraftPageVersion[] | null;
  writing: 'note' | 'changes' | null;
  note: string;
  /** An answer is on its way: nothing else is sent until tm8 replies. */
  sending: boolean;
  /** Why the last answer is not a record. */
  problem: string | null;
  sent: SentAnswer | null;
}

export interface UnderWay {
  approvals: Readonly<Partial<Record<CraftApprovalNumber, ApprovalDraft>>>;
  /** The approvals whose box is on the screen. An answer to another one is told by a notice. */
  boxes: readonly CraftApprovalNumber[];
}
export type CraftDrafts = StoreApi<UnderWay>;

const NOTHING: ApprovalDraft = { shown: null, writing: null, note: '', sending: false, problem: null, sent: null };

export const createCraftDrafts = (): CraftDrafts => createStore<UnderWay>()(() => ({ approvals: {}, boxes: [] }));

export const draftOf = (all: UnderWay, n: CraftApprovalNumber): ApprovalDraft => all.approvals[n] ?? NOTHING;

export function changeDraft(drafts: CraftDrafts, n: CraftApprovalNumber, change: Partial<ApprovalDraft>): void {
  drafts.setState((all) => ({ approvals: { ...all.approvals, [n]: { ...draftOf(all, n), ...change } } }));
}

/** The answer is there: nothing is under way any more. */
export function dropDraft(drafts: CraftDrafts, n: CraftApprovalNumber): void {
  drafts.setState((all) => ({ approvals: { ...all.approvals, [n]: NOTHING } }));
}

/** The box of an approval is on the screen, until the function it returns is called. */
export function showBox(drafts: CraftDrafts, n: CraftApprovalNumber): () => void {
  drafts.setState((all) => ({ boxes: [...all.boxes, n] }));
  return () => drafts.setState(({ boxes }) => ({ boxes: boxes.filter((_, i) => i !== boxes.indexOf(n)) }));
}
