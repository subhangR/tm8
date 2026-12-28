import { useEffect, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import { KindIcon } from '../domain/KindIcon';
import { getKind } from '../domain/registry';
import { typeWords } from '../domain/words';
import type { ChatEntityRef } from './entity-refs';
import { CHAT_WORDS } from './words';

/** Resolves a bare entity id to its kind/title — ChatHomeSurface builds this
 *  from `seam.entity`; fixture hosts may omit it entirely. */
export type ChatEntityResolver = (id: EntityId) => Promise<ChatEntityRef>;

/** Module-level resolution cache: one seam read per entity id per session,
 *  shared across every chip in every turn. Failures are NOT cached, so a
 *  later render retries; bounded as a leak guard. */
const resolutionCache = new Map<string, Promise<ChatEntityRef>>();
const CACHE_CAP = 200;

/** Test seam only. */
export function resetChatEntityResolutionCache(): void {
  resolutionCache.clear();
}

/** Shared with the entity graph (R7c): one read per id per session, whether
 *  the first asker was a chip or a graph card. */
export function resolveChatEntity(id: string, resolve: ChatEntityResolver): Promise<ChatEntityRef> {
  return resolveCached(id, resolve);
}

function resolveCached(id: string, resolve: ChatEntityResolver): Promise<ChatEntityRef> {
  const cached = resolutionCache.get(id);
  if (cached) return cached;
  if (resolutionCache.size >= CACHE_CAP) {
    const oldest = resolutionCache.keys().next().value;
    if (oldest !== undefined) resolutionCache.delete(oldest);
  }
  const promise = resolve(id as EntityId);
  resolutionCache.set(id, promise);
  promise.catch(() => resolutionCache.delete(id));
  return promise;
}

/** What a reference looks like once the shared cache has had its say. */
export interface ResolvedChatEntityRef {
  kind: string | undefined;
  title: string | undefined;
  /** `pending` only while a read is actually in flight; `unresolved` when no
   *  read will run (no resolver, no id) or the one that ran failed. */
  state: 'resolved' | 'pending' | 'unresolved';
}

/**
 * Fill in the kind/title an id-only reference lacks, lazily, through the ONE
 * module cache — the chip and the transcript's ledger cards both ask here, so
 * a title one of them fetched costs the other nothing. A known title never
 * triggers a read; an empty `id` never does either (a caller with no second
 * entity to name still has to call the hook unconditionally).
 */
export function useChatEntityRef(
  id: string,
  known: { kind?: string | undefined; title?: string | undefined },
  resolve: ChatEntityResolver | undefined,
): ResolvedChatEntityRef {
  const [resolved, setResolved] = useState<ChatEntityRef | null>(null);
  const [failed, setFailed] = useState(false);
  const needsResolve = id !== '' && known.title === undefined && resolve !== undefined;

  useEffect(() => {
    if (!needsResolve || resolve === undefined) return;
    let alive = true;
    resolveCached(id, resolve).then(
      (ref) => {
        if (alive) setResolved(ref);
      },
      () => {
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [needsResolve, id, resolve]);

  const kind = known.kind ?? resolved?.kind;
  const title = known.title ?? resolved?.title;
  const state = title !== undefined ? 'resolved' : failed || !needsResolve ? 'unresolved' : 'pending';
  return { kind, title, state };
}

/**
 * EntityChip: an entry of the space by its name, with the mark of its type. With
 * only an id in hand it says the type (or "Entry") and reads the title; when that
 * read fails it says so, and stays a way in, since the panel can try the read
 * itself. An identifier is never what a person reads.
 */
export function EntityChip({
  refInfo,
  resolve,
  onOpen,
}: {
  refInfo: ChatEntityRef;
  resolve?: ChatEntityResolver | undefined;
  onOpen?: ((id: EntityId) => void) | undefined;
}) {
  const { kind, title, state } = useChatEntityRef(refInfo.id, refInfo, resolve);
  const type = kind ? typeWords(getKind(kind)).one : CHAT_WORDS.entry;
  const says = title ? `${type}: ${title}` : state === 'unresolved' ? CHAT_WORDS.entryUnread : type;
  const body = (
    <>
      {kind ? <KindIcon kind={kind} size={14} className="tch-entity-chip__icon" /> : null}
      <span className="tch-entity-chip__title">{title ?? type}</span>
    </>
  );

  return onOpen ? (
    <button
      type="button"
      className="tch-entity-chip"
      data-testid="chat-entity-chip"
      data-resolved={state}
      title={says}
      onClick={() => onOpen(refInfo.id as EntityId)}
    >
      {body}
    </button>
  ) : (
    <span
      className="tch-entity-chip"
      data-testid="chat-entity-chip"
      data-resolved={state}
      title={says}
    >
      {body}
    </span>
  );
}
