/**
 * WHAT WAITS ON THIS THING, over its page: one line, and open every request with its own answer. The cards are those of the
 * page Needs you (`RequestCard`), so a question is answered in the same way and with the same words wherever it is met.
 *
 * It floats over the page and never pushes it down (Subhang, 2 October 2026); on a phone it begins closed. Nothing waits:
 * nothing is there. Opening the page marks what waits as seen, and nothing more.
 */
import { useEffect, useMemo, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import { past } from '../agents-board/agents';
import { StateMark } from '../kit';
import { useNow } from '../kit/time';
import { useMobileSurface } from '../mobile';
import { instant } from '../observability/words';
import { navStore } from '../stores/navStore';
import { isActionable, levelOf, levelRank } from './attention-selectors';
import { useAttentionOptional } from './attention-store';
import type { NeedsYouDoors } from './RequestCard';
import { RequestCards, unsentOn } from './RequestCards';
import './attention-surfaces.css';
import './needs-you.css';

const KEPT = 'tm8.attention.block.collapsed.';
function wasClosed(entityId: string): boolean | null {
  try {
    const kept = globalThis.localStorage?.getItem(KEPT + entityId);
    return kept == null ? null : kept === '1';
  } catch { return null; }
}
function keepClosed(entityId: string, closed: boolean): void {
  try { globalThis.localStorage?.setItem(KEPT + entityId, closed ? '1' : '0'); } catch { /* A private window: it is not remembered. */ }
}

export interface AttentionBlockProps {
  entityId: EntityId | string;
  /** What this page is about, as a word in a sentence: "posted on this task". */
  noun?: string;
  onOpenEntity?: ((id: string) => void) | undefined;
  /** Member names the host already holds, for "waits for Mira". */
  nameOf?: (id: string) => string | null | undefined;
  /** On the page of an agent or a chat: what it asked itself stands there already. */
  excludeRaisedBy?: string | null;
}

/** What a page around a request can open, from the way it opens things and the app's own places. */
export function doorsOf(openEntity: ((id: string) => void) | undefined, nameOf?: (id: string) => string | null | undefined): NeedsYouDoors {
  const { navigate } = navStore.getState();
  return { openEntity: (id) => (openEntity ? openEntity(id) : navigate({ view: 'needsYou', rootId: id })), openView: navigate, memberName: (id) => nameOf?.(id) };
}

export function AttentionBlock({ entityId, noun = 'entry', onOpenEntity, nameOf, excludeRaisedBy = null }: AttentionBlockProps) {
  const api = useAttentionOptional();
  const { oneSurface } = useMobileSurface();
  const now = useNow();
  const root = entityId as EntityId;
  const [closed, setClosed] = useState(() => wasClosed(root) ?? oneSurface);
  /* What was put away is kept beside the store, so nobody else says that it is gone. */
  const [, setAnswers] = useState(0);
  const doors = useMemo(() => doorsOf(onOpenEntity, nameOf), [onOpenEntity, nameOf]);
  const all = api?.requestsFor(root) ?? [];
  const requests = excludeRaisedBy ? all.filter((r) => r.sourceWorkSessionId !== excludeRaisedBy) : all;
  const unsent = unsentOn(api, root, all);

  /* The unseen ones are what it runs for: a request that comes later is unseen again. */
  const unseen = all.filter((r) => r.seenByMe !== true).map((r) => r.id).join();
  const markSeen = api?.markSeen;
  useEffect(() => { if (unseen) void markSeen?.(root); }, [root, unseen]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!api || requests.length + unsent.length === 0) return null;
  const [loudest] = [...requests].sort((a, b) => levelRank(levelOf(b)) - levelRank(levelOf(a)) || a.createdAt.localeCompare(b.createdAt));
  const asks = requests.filter(isActionable).length;
  const says = asks === 0 ? (requests.length === 0 ? 'What you wrote was not sent' : 'Something to know') : asks === 1 ? 'A question waits here' : `${asks} questions wait here`;
  return (
    <section className="att-block" data-testid="attention-block" data-collapsed={closed || undefined} aria-label="What waits here">
      <button type="button" className="att-block__head" aria-expanded={!closed} data-testid="attention-block-toggle" onClick={() => { keepClosed(root, !closed); setClosed(!closed); }}>
        <StateMark tone={asks === 0 ? 'quiet' : loudest && levelOf(loudest) === 'urgent' ? 'trouble' : 'wait'}>{says}</StateMark>
        {loudest ? <time>{past(instant(loudest.createdAt), now)}</time> : null}
      </button>
      {closed ? null : <div className="att-block__in"><RequestCards requests={requests} unsent={unsent} noun={noun} doors={doors} onAnswered={() => setAnswers((n) => n + 1)} {...(excludeRaisedBy ? { onPageOf: excludeRaisedBy } : {})} /></div>}
    </section>
  );
}
