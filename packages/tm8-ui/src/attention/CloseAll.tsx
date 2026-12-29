/**
 * SEVERAL QUESTIONS, AND NONE THAT NEEDS AN ANSWER: one press closes all that stand here and are this person's or anyone's.
 * A question somebody has begun to answer stays with its words, and so does what is only answered elsewhere. One Undo
 * brings all of them back.
 */
import { useState } from 'react';
import type { AttentionRequest } from '@tm8/contract';
import { Button } from '../kit';
import { answeredThere, isActionable } from './attention-selectors';
import { useAttention } from './attention-store';
import { useRead } from './use-read';

export function CloseAll({ requests, onClosed }: { requests: readonly AttentionRequest[]; onClosed?(closed: readonly AttentionRequest[]): void }) {
  const api = useAttention();
  const some = requests.filter((r) => isActionable(r) && !answeredThere(r) && (!r.assigneeId || r.assigneeId === api.viewerId) && !api.drafts.get(r.id)?.note);
  /* It says a number, and is for the ones the person has seen: one that comes in under the finger is not closed with them. */
  const { send } = useRead(some, { cameByItself: true, place: some.length });
  const [busy, setBusy] = useState(false);
  if (some.length < 2) return null;
  const press = async () => {
    const read = send();
    if (busy || read.length === 0) return;
    setBusy(true);
    const closed = await api.closeAll(read);
    setBusy(false);
    if (closed) onClosed?.(read);
  };
  return <p className="ny-all"><Button look="quiet" refused={busy ? 'It is on its way' : null} onClick={() => void press()}>{`Close all ${some.length} without an answer`}</Button></p>;
}
