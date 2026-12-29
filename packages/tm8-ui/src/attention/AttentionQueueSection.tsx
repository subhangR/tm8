/** What waits, as a part of another page. It is not there while nothing waits, for anybody. */
import type { EntityId } from '@tm8/contract';
import { AttentionList } from './AttentionList';
import type { WaitingRow } from './attention-selectors';
import { useAttentionOptional } from './attention-store';
import { useNeedsYou } from './needs-you-store';

export function AttentionQueueSection(props: { title: string; onOpen(targetId: EntityId, row: WaitingRow): void; className?: string; testId?: string }) {
  const api = useAttentionOptional();
  const { count } = useNeedsYou();
  if (!api || (count === 0 && api.counts().all === 0)) return null;
  return (
    <section className={props.className} aria-label={props.title} data-testid={props.testId}>
      <AttentionList title={props.title} onOpen={props.onOpen} />
    </section>
  );
}
