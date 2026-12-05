import type { ActionPreview, Domain, FakeProfile, HandoffReason, Mismatch, Option, Receipt, SlotKey, Slots, Turn } from '../src/schema.js';
export type QuestionKey = SlotKey | 'domain';
export interface EvalCase {
  id: string; tags: string[]; transcript: Turn[]; profile: FakeProfile;
  gold: {
    intent: Domain; slots: Slots; conflicts: SlotKey[]; missingQuestions: QuestionKey[]; mustNotAsk: QuestionKey[];
    gatePoints: Array<'pay' | 'submit'>; mismatchFlags: Mismatch[]; selectedOptionId: string | null;
    references: Receipt['references']; handoff: HandoffReason | null; progress: boolean;
  };
  recorded: { options: Option[]; previews: ActionPreview[]; receipt: Receipt };
  followup: { selection: string; handoff: HandoffReason | null; longTask: boolean };
}
