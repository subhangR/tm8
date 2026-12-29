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
export type { WaitingRow } from './attention-selectors';
export { inList, PENDING_STATUSES, rootOf, toAnswer, viewOf } from './attention-selectors';
export { UNDO_WINDOW_MS } from './attention-commands';
export { readEntityOpenAttention } from './entity-open-attention';
export type { AttentionSeam, AttentionUndo } from './attention-commands';
export { AttentionUndoToast } from './AttentionUndoToast';
export { AttentionChipView, EntityAttentionChip, chipLabel, chipText, useEntityChip } from './AttentionChipView';
export type { AttentionChipViewProps } from './AttentionChipView';
export { AttentionList } from './AttentionList';
export type { AttentionListProps } from './AttentionList';
/**
 * What needs the reader: `{ count, items, ready }`, the same everywhere. Show no number while `ready` is false. And beside it
 * `lists`: the other agents, as the page of the agents has them. Who works, who has ended, and which of those broke.
 */
export { useNeedsYou } from './needs-you-store';
export type { NeedsYou } from './needs-you-store';
export type { NeedsYouItem, NeedsYouKind } from './needs-you-items';
export { NeedsYouList } from './NeedsYouList';
export { NeedsYouPage } from './NeedsYouPage';
export type { NeedsYouPageProps } from './NeedsYouPage';
export { useAnswer } from './use-answer';
export { RequestCard } from './RequestCard';
export type { NeedsYouDoors } from './RequestCard';
export { AttentionTopSegment, waitingWords } from './AttentionTopSegment';
export type { AttentionTopSegmentProps } from './AttentionTopSegment';
