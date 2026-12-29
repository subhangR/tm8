/**
 * EVERY REQUEST OF A PLACE, each with its own answer, the reader's own first. The place is an open item of Needs you, the page
 * of an agent, or the page of the thing that something is asked about.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AttentionRequest } from '@tm8/contract';
import { namedIn, rootOf, toAnswer } from './attention-selectors';
import { useAttention, type AttentionApi } from './attention-store';
import { CloseAll } from './CloseAll';
import { RequestCard, type NeedsYouDoors } from './RequestCard';

export interface RequestCardsProps {
  requests: readonly AttentionRequest[];
  /** Settled elsewhere while somebody was writing: what they wrote stays until they put it away. */
  unsent?: readonly AttentionRequest[];
  /** What it is asked about, as a word in a sentence. */
  noun: string;
  doors: NeedsYouDoors;
  /** What stands above them on the page. */
  above?: string;
  within?: readonly string[];
  /** Where the first of them stands (`RequestCard`). The others stand in the text. */
  head?: 'plate' | 'said';
  onPageOf?: string;
  about?: ReactNode;
  /** `left`: the others that still stand here. */
  onAnswered?(request: AttentionRequest, left: readonly AttentionRequest[]): void;
}

const NONE: readonly AttentionRequest[] = [];
/** What was being written here for requests that no longer wait. */
export const unsentOn = (api: AttentionApi | null, root: string, open: readonly AttentionRequest[]): readonly AttentionRequest[] =>
  [...(api?.drafts.values() ?? [])].filter(({ read, sent }) => !sent && rootOf(read) === root && !open.some(({ id }) => id === read.id)).map(({ read }) => read);

export function RequestCards({ requests, unsent = NONE, noun, doors, above = '', within, head, onPageOf, about, onAnswered }: RequestCardsProps) {
  const { viewerId, readNames } = useAttention();
  /* What is being written is kept beside the store, so nobody else says that it began. */
  const [, setWriting] = useState(0);
  const all = useMemo(() => toAnswer({ requests: [...requests, ...unsent.filter((one) => !requests.some((r) => r.id === one.id))] }, viewerId), [requests, unsent, viewerId]);
  const named = [...new Set(requests.flatMap((r) => [r.entityId, r.sourceWorkSessionId ?? r.entityId, ...namedIn(r)]))].join(' ');
  useEffect(() => { if (named) readNames(named.split(' ')); }, [named, readNames]);
  return (
    <>
      {all.map((request, n) => (
        <RequestCard key={request.id} request={request} noun={noun} doors={doors} above={`${above} ${all.slice(0, n).map(({ id }) => id).join()}`} gone={unsent.includes(request)}
          {...(within ? { within } : {})} {...(head && n === 0 ? { head } : {})} {...(onPageOf ? { onPageOf } : {})} about={about} onWriting={() => setWriting((n) => n + 1)} onAnswered={() => onAnswered?.(request, all.filter((other) => other !== request))} />
      ))}
      <CloseAll requests={requests} onClosed={(closed) => onAnswered?.(closed[0]!, all.filter((other) => !closed.some(({ id }) => id === other.id)))} />
    </>
  );
}
