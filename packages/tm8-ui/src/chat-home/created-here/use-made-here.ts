/**
 * WHAT A CHAT MADE, READ AND KEPT UP TO DATE: the entries made in it, what the
 * agents it started made, what somebody kept with it, and what is under each.
 * The view is `CreatedHereStrip`; nothing here draws.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DurableWorkspaceEvent, EntityId, EntitySummary } from '@tm8/contract';
import { treeParentOf } from '../../domain/launched-by';
import { foldChatLedger } from '../ledger';
import type { ChatTurn } from '../types';
import { rootsOf } from './created-here-model';
import type { ChatTag, CreatedHereReader } from './reader';

/** Ids the conversation says this chat made, read one by one, capped. */
const LEDGER_READ_CAP = 40;
/** "Everything under it" stops here rather than walk an unbounded tree. */
export const EXPAND_ALL_CAP = 400;
const HIDDEN_CHILD_KINDS = new Set(['message', 'form']);
/** Agents whose own entries are read up front, for the line that says which agent made a thing. */
const OUTPUTS_CAP = 20;

export type ChildState = readonly EntitySummary[] | 'loading' | 'failed';

export interface MadeHere {
  /** What stands in the list, newest first: made here, then kept with the chat. */
  roots: readonly EntitySummary[];
  /** What is under one of them; undefined while nobody asked. */
  childrenOf: (id: string) => ChildState | undefined;
  loadChildren: (id: string) => Promise<readonly EntitySummary[]>;
  /** Its children were read, or are being read. */
  asked: (id: string) => boolean;
  /** The agent that made it, when that was an agent of this chat. */
  madeBy: (id: string) => string | undefined;
  /** How it came to be kept with the chat, when somebody put it there. */
  tagOf: (id: string) => ChatTag | undefined;
  keep: (entry: EntitySummary) => Promise<void>;
  release: (tag: ChatTag) => Promise<void>;
}

export function useMadeHere({ reader, spaceId, chatId, turns }: {
  reader: CreatedHereReader | undefined;
  spaceId: string;
  chatId: EntityId;
  turns: readonly ChatTurn[] | undefined;
}): MadeHere {
  const [serverRoots, setServerRoots] = useState<readonly EntitySummary[]>([]);
  const [ledgerReads, setLedgerReads] = useState<readonly EntitySummary[]>([]);
  const [children, setChildren] = useState<ReadonlyMap<string, ChildState>>(new Map());
  const [tags, setTags] = useState<readonly ChatTag[]>([]);
  const [outputs, setOutputs] = useState<ReadonlyMap<string, readonly EntitySummary[]>>(new Map());
  const childrenRef = useRef(children);
  childrenRef.current = children;
  const outputsAsked = useRef(new Set<string>());

  /* ── reads ─────────────────────────────────────────────────────────── */
  const loadRoots = useCallback(async () => {
    if (!reader) return;
    try {
      const items = await reader.roots({ spaceId, chatId });
      setServerRoots(items);
    } catch {
      // A failed read keeps what was drawn; the next event retries.
    }
  }, [reader, spaceId, chatId]);

  useEffect(() => {
    void loadRoots();
  }, [loadRoots]);

  const loadTags = useCallback(async () => {
    if (!reader?.tags) return;
    try {
      setTags(await reader.tags(chatId));
    } catch {
      // Tags are additive; a failed read leaves the made roots alone.
    }
  }, [reader, chatId]);

  useEffect(() => {
    void loadTags();
  }, [loadTags]);

  const ledgerIds = useMemo(() => {
    if (!turns || turns.length === 0) return [] as string[];
    const ledger = foldChatLedger(turns);
    const created = new Set(ledger.creates.map((create) => create.id));
    return ledger.creates
      .filter((create) => {
        const parent = ledger.parentOf.get(create.id);
        return !parent || !created.has(parent);
      })
      .map((create) => create.id)
      .slice(0, LEDGER_READ_CAP);
  }, [turns]);
  const ledgerKey = ledgerIds.join(',');
  const knownKey = serverRoots.map((root) => root.id).join(',');

  useEffect(() => {
    const read = reader?.read;
    if (!read) return;
    const known = new Set(serverRoots.map((root) => root.id));
    const missing = ledgerIds.filter((id) => !known.has(id));
    if (missing.length === 0) return;
    let cancelled = false;
    void Promise.allSettled(missing.map((id) => read(id as EntityId))).then((results) => {
      if (cancelled) return;
      setLedgerReads(
        results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])),
      );
    });
    return () => {
      cancelled = true;
    };
    // The keys stand for the id lists; a re-read of the same roots reads nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reader, ledgerKey, knownKey]);

  const madeRoots = useMemo(() => rootsOf([...serverRoots, ...ledgerReads], chatId), [serverRoots, ledgerReads, chatId]);
  /* A tag is a root of its own kind, after what was made here. An entity both
     made here and tagged draws once, as made; its tag still removes. */
  const tagOf = useMemo(() => new Map(tags.map((tag) => [tag.entity.id, tag])), [tags]);
  const roots = useMemo(() => {
    const made = new Set(madeRoots.map((root) => root.id));
    const tagged = tags
      .map((tag) => tag.entity)
      .filter((entity) => !entity.deletedAt && entity.id !== chatId && !made.has(entity.id) && !HIDDEN_CHILD_KINDS.has(entity.kind));
    return [...madeRoots, ...tagged];
  }, [madeRoots, tags, chatId]);
  const loadChildren = useCallback(
    async (id: string): Promise<readonly EntitySummary[]> => {
      if (!reader) return [];
      const existing = childrenRef.current.get(id);
      if (Array.isArray(existing)) return existing as readonly EntitySummary[];
      setChildren((prev) => new Map(prev).set(id, 'loading'));
      try {
        const items = (await reader.children(id as EntityId)).filter((child) => !HIDDEN_CHILD_KINDS.has(child.kind));
        setChildren((prev) => new Map(prev).set(id, items));
        return items;
      } catch {
        setChildren((prev) => new Map(prev).set(id, 'failed'));
        return [];
      }
    },
    [reader],
  );

  /* What each spawned session made: its outputs hang under it, and a rolled-up
     root names the session it came from. Read once per session, capped. */
  const sessionRootKey = roots.filter((root) => root.kind === 'work_session').map((root) => root.id).slice(0, OUTPUTS_CAP).join(',');
  useEffect(() => {
    const read = reader?.outputs;
    if (!read || sessionRootKey === '') return;
    for (const id of sessionRootKey.split(',')) {
      if (outputsAsked.current.has(id)) continue;
      outputsAsked.current.add(id);
      void read(id as EntityId).then(
        (items) => setOutputs((prev) => new Map(prev).set(id, items)),
        () => undefined,
      );
    }
  }, [reader, sessionRootKey]);

  const agentTitles = useMemo(
    () => new Map(roots.filter((root) => root.kind === 'work_session').map((root) => [root.id, root.title])),
    [roots],
  );
  const madeBy = useMemo(() => {
    const by = new Map<string, string>();
    for (const [session, items] of outputs) for (const item of items) if (!by.has(item.id)) by.set(item.id, session);
    return by;
  }, [outputs]);

  /* A session's rows are its hierarchy children plus what it made; an output
     whose parent is also listed stays in that parent's subtree. */
  const childrenOf = useCallback(
    (id: string): ChildState | undefined => {
      const kids = children.get(id);
      const outs = outputs.get(id);
      if (!outs || outs.length === 0) return kids;
      const listed = Array.isArray(kids) ? (kids as readonly EntitySummary[]) : [];
      const byId = new Map<string, EntitySummary>();
      for (const item of [...listed, ...outs]) if (!item.deletedAt && !byId.has(item.id)) byId.set(item.id, item);
      return [...byId.values()].filter((item) => item.parentId === id || !item.parentId || !byId.has(item.parentId));
    },
    [children, outputs],
  );

  /* ── live updates ──────────────────────────────────────────────────── */
  const refresh = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const subscribe = reader?.subscribe;
    if (!subscribe) return;
    const scheduleRoots = () => {
      if (refresh.current) clearTimeout(refresh.current);
      refresh.current = setTimeout(() => void loadRoots(), 600);
    };
    const off = subscribe((event: DurableWorkspaceEvent) => {
      if (event.type === 'edge.upsert' || event.type === 'edge.deleted') {
        const { edge } = event;
        const removed = event.type === 'edge.deleted';
        if (edge.type === 'attached_to' && edge.target.id === chatId) {
          setTags((prev) => {
            const rest = prev.filter((tag) => tag.edgeId !== edge.id);
            return removed ? rest : [...rest, { edgeId: edge.id, entity: edge.source }];
          });
        } else if (edge.type === 'authored_from' && !HIDDEN_CHILD_KINDS.has(edge.source.kind)) {
          /* Something was made in this chat or in one of its sessions: the
             server decides whether it is a root here, and a session that is
             already drawn gains (or loses) the output under it. */
          setOutputs((prev) => {
            const list = prev.get(edge.target.id);
            if (!list) return prev;
            const rest = list.filter((item) => item.id !== edge.source.id);
            return new Map(prev).set(edge.target.id, removed ? rest : [...rest, edge.source]);
          });
          scheduleRoots();
        }
        return;
      }
      if (event.type !== 'entity.upsert' && event.type !== 'entity.deleted') return;
      const entity = event.entity;
      if (HIDDEN_CHILD_KINDS.has(entity.kind)) return;
      const patch = (list: readonly EntitySummary[]) =>
        list.some((item) => item.id === entity.id)
          ? list.map((item) => (item.id === entity.id ? entity : item))
          : list;
      setServerRoots((prev) => patch(prev));
      setLedgerReads((prev) => patch(prev));
      setTags((prev) =>
        prev.some((tag) => tag.entity.id === entity.id)
          ? prev.map((tag) => (tag.entity.id === entity.id ? { ...tag, entity } : tag))
          : prev,
      );
      setOutputs((prev) => {
        let next: Map<string, readonly EntitySummary[]> | null = null;
        for (const [session, list] of prev) {
          if (!list.some((item) => item.id === entity.id)) continue;
          next ??= new Map(prev);
          next.set(session, patch(list));
        }
        return next ?? prev;
      });
      setChildren((prev) => {
        let next: Map<string, ChildState> | null = null;
        for (const [parent, state] of prev) {
          if (!Array.isArray(state)) continue;
          const list = state as readonly EntitySummary[];
          const has = list.some((item) => item.id === entity.id);
          if (has || entity.parentId === parent) {
            next ??= new Map(prev);
            next.set(parent, has ? patch(list) : [...list, entity]);
          }
        }
        return next ?? prev;
      });
      /* Something new may have been made here: this chat launched it (330:
         `launched_by`, or a legacy parent), or an agent just created it. Re-asking the server is the only honest
         way to know — the event does not carry provenance. */
      const fresh = Date.now() - Date.parse(entity.createdAt) < 120_000;
      if (treeParentOf(entity) === chatId || (fresh && entity.createdBy.isAgent)) scheduleRoots();
    });
    return () => {
      off();
      if (refresh.current) clearTimeout(refresh.current);
    };
  }, [reader, loadRoots, chatId]);


  const keep = useCallback(async (entry: EntitySummary) => {
    if (!reader?.tag) return;
    const tag = await reader.tag(chatId, entry.id);
    if (tag) setTags((prev) => [...prev.filter((t) => t.edgeId !== tag.edgeId), tag]);
    else void loadTags();
  }, [reader, chatId, loadTags]);

  const release = useCallback(async (tag: ChatTag) => {
    if (!reader?.untag) return;
    setTags((prev) => prev.filter((t) => t.edgeId !== tag.edgeId));
    try {
      await reader.untag(tag.edgeId);
    } catch {
      setTags((prev) => (prev.some((t) => t.edgeId === tag.edgeId) ? prev : [...prev, tag]));
    }
  }, [reader]);

  return {
    roots,
    childrenOf,
    loadChildren,
    asked: useCallback((id: string) => children.has(id), [children]),
    madeBy: useCallback((id: string) => agentTitles.get(madeBy.get(id) ?? ''), [agentTitles, madeBy]),
    tagOf: useCallback((id: string) => tagOf.get(id), [tagOf]),
    keep,
    release,
  };
}
