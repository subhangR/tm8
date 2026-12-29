/**
 * `src/attention/` — the ONE UI owner of attention (Attention v2, chapter 5).
 * Surfaces import from here: the provider and hooks, the selectors' types,
 * and the shared components. Nothing else in the UI talks to the attention API.
 */
export {
  AttentionApiProvider,
  AttentionProvider,
  useAttention,
  useAttentionOptional,
} from './attention-store';
export type { AttentionApi, AttentionEntityRef, AttentionProviderProps } from './attention-store';
export type {
  AttentionChip,
  AttentionCounts,
  AttentionFilter,
  AttentionQueueRow,
  AttentionScope,
} from './attention-selectors';
export { answeredThere, askerOf, formatAge, inList, isCraftApproval, PENDING_STATUSES, rootOf, screenOf, toAnswer, viewOf } from './attention-selectors';
export { UNDO_WINDOW_MS } from './attention-commands';
export { readEntityOpenAttention } from './entity-open-attention';
export type { AttentionSeam, AttentionUndo } from './attention-commands';
export { AttentionUndoToast } from './AttentionUndoToast';
export { AttentionChipView, EntityAttentionChip, chipLabel, chipText, useEntityChip } from './AttentionChipView';
export type { AttentionChipViewProps } from './AttentionChipView';
export { AttentionList, shortHandle } from './AttentionList';
export type { AttentionListProps } from './AttentionList';
export { NeedsYouPage } from './NeedsYouPage';
export type { NeedsYouPageProps } from './NeedsYouPage';
export { useAnswer } from './use-answer';
export { RequestCard } from './RequestCard';
export type { NeedsYouDoors } from './RequestCard';
export { AttentionTopSegment } from './AttentionTopSegment';
export type { AttentionTopSegmentProps } from './AttentionTopSegment';
