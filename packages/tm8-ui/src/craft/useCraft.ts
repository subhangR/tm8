/**
 * ONE CRAFT, LIVE: its read, its page edits and the "updated" marks, for the
 * craft screen's page row and for a nested craft's smaller row (the same
 * hook at both depths).
 *
 * LIVE BY EVENTS: a change to the craft (a page added, moved, removed, a
 * rename) re-reads it; a change to one of its pages marks that page updated
 * unless it is the active one. Agents never switch the page (D5). One thing
 * that happened can come as several events (a saved page, and the product that
 * names its version): they lead to one read. A read that fails leaves on the
 * screen what is there: a note may be half written on it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CraftPageRole, EntityId } from '@tm8/contract';
import { positionAt, type CraftAnswer, type CraftDrafts, type CraftPageRow, type CraftRead, type CraftSource, type NewPageKind } from './craft-source';

export interface CraftHandle {
  craft: CraftRead | null;
  state: 'loading' | 'ready' | 'error' | 'deleted';
  pages: readonly CraftPageRow[];
  updated: ReadonlySet<string>;
  retry(): void;
  /** Clear a page's updated mark (it was looked at). */
  seen(id: EntityId): void;
  createPage(kind: Exclude<NewPageKind, 'artifact'>): Promise<EntityId | null>;
  addExisting(id: EntityId): Promise<boolean>;
  move(id: EntityId, index: number): Promise<void>;
  remove(id: EntityId): Promise<boolean>;
  /** Rename the craft itself (its title). */
  rename(title: string): Promise<boolean>;
  /** A product craft: give an entity a role, as a page. */
  giveRole(id: EntityId, role: CraftPageRole): Promise<boolean>;
  /** A product craft: a person's answer to an approval. Resolves why it was not recorded, or null when it was. */
  answer(answer: CraftAnswer): Promise<string | null>;
  /** A product craft: what the person has under way on its approvals. */
  drafts: CraftDrafts;
}

/** The node's refusal for a craft that would contain itself (lane A's cycle guard). */
function refusalText(error: unknown, fallback: string): string {
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : '';
  if (code === '22023' || /contain itself|cycle|loop/i.test(message)) {
    return 'A craft cannot contain itself, or a craft it sits inside.';
  }
  return message || fallback;
}

/** The node's own words when it refused for a reason. Never the text of a broken connection or of a bug. */
function reasonOf(error: unknown, fallback: string): string {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === 'conflict' && typeof message === 'string' && message ? message.charAt(0).toUpperCase() + message.slice(1) : fallback;
}

/** What people have under way, by source and craft: it outlives the screen, because on a phone every link leaves the craft. */
const UNDER_WAY = new WeakMap<CraftSource, Map<EntityId, CraftDrafts>>();

function draftsOf(source: CraftSource, craftId: EntityId): CraftDrafts {
  const crafts = UNDER_WAY.get(source) ?? new Map<EntityId, CraftDrafts>();
  UNDER_WAY.set(source, crafts);
  const drafts = crafts.get(craftId) ?? new Map();
  crafts.set(craftId, drafts);
  return drafts;
}

function lastAnswer(craft: CraftRead | null, approval: CraftAnswer['approval']) {
  return craft?.product?.approvals.find((last) => last.approval === approval) ?? null;
}

/** How long a read waits for the other events of what happened. */
const READ_AFTER_MS = 150;

export function useCraft(
  source: CraftSource,
  craftId: EntityId,
  activeId: EntityId | null,
  onNotice?: (text: string) => void,
): CraftHandle {
  const [craft, setCraft] = useState<CraftRead | null>(null);
  const [state, setState] = useState<CraftHandle['state']>('loading');
  const [updated, setUpdated] = useState<ReadonlySet<string>>(new Set());
  const [attempt, setAttempt] = useState(0);
  const drafts = useMemo(() => draftsOf(source, craftId), [source, craftId]);
  const pageIdsRef = useRef<ReadonlySet<string>>(new Set());
  /* Each page's version when it was first read or last looked at. An event about that one or an older one is no news:
     the pages of a new product are announced after they were read. */
  const knownRef = useRef(new Map<string, number>());
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  /** Resolves what was read, or null when it could not be. */
  const read = useCallback(async () => {
    try {
      const next = await source.read(craftId);
      pageIdsRef.current = new Set(next.pages.map((page) => page.id));
      for (const page of next.pages) if (!knownRef.current.has(page.id)) knownRef.current.set(page.id, page.version);
      setCraft(next);
      setState('ready');
      return next;
    } catch (error) {
      const gone = (error as { code?: unknown } | null)?.code === 'not_found';
      setState((was) => (gone ? 'deleted' : was === 'ready' ? was : 'error'));
      return null;
    }
  }, [source, craftId]);

  useEffect(() => {
    setCraft(null);
    setState('loading');
    setUpdated(new Set());
    void read();
  }, [read, attempt]);

  useEffect(() => {
    let waiting: ReturnType<typeof setTimeout> | null = null;
    const forget = () => {
      if (waiting) clearTimeout(waiting);
      waiting = null;
    };
    const unsubscribe = source.subscribe(craftId, () => pageIdsRef.current, (change) => {
      if (change.type === 'deleted' && change.id === craftId) {
        forget();
        setState('deleted');
        return;
      }
      /* A page re-renders itself; the craft's row learns its new title and version. */
      waiting ??= setTimeout(() => {
        waiting = null;
        void read();
      }, READ_AFTER_MS);
      if (change.type === 'page' && change.id !== activeRef.current && change.version > (knownRef.current.get(change.id) ?? 0)) {
        setUpdated((current) => (current.has(change.id) ? current : new Set(current).add(change.id)));
      }
    });
    return () => {
      forget();
      unsubscribe();
    };
  }, [source, craftId, read]);

  const seen = useCallback((id: EntityId) => {
    knownRef.current.delete(id);
    setUpdated((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, []);
  useEffect(() => {
    if (activeId) seen(activeId);
  }, [activeId, seen]);

  const pages = useMemo(() => craft?.pages ?? [], [craft]);

  const createPage = useCallback(
    async (kind: Exclude<NewPageKind, 'artifact'>) => {
      try {
        const id = await source.createPage(craftId, kind, positionAt(pages, pages.length));
        await read();
        return id;
      } catch (error) {
        onNotice?.(refusalText(error, 'Could not add the page.'));
        return null;
      }
    },
    [source, craftId, pages, read, onNotice],
  );

  const addExisting = useCallback(
    async (id: EntityId) => {
      try {
        await source.placePage(craftId, id, positionAt(pages, pages.length));
        await read();
        return true;
      } catch (error) {
        onNotice?.(refusalText(error, 'Could not add that entity as a page.'));
        return false;
      }
    },
    [source, craftId, pages, read, onNotice],
  );

  const move = useCallback(
    async (id: EntityId, index: number) => {
      const moving = pages.find((page) => page.id === id);
      if (!moving) return;
      const without = pages.filter((page) => page.id !== id);
      const position = positionAt(without, index);
      /* Optimistic: the row shows the new order now; the re-read confirms it. */
      setCraft((current) =>
        current
          ? { ...current, pages: [...without.slice(0, index), { ...moving, position }, ...without.slice(index)] }
          : current,
      );
      try {
        await source.placePage(craftId, id, position);
      } catch (error) {
        onNotice?.(refusalText(error, 'Could not move the page.'));
      }
      await read();
    },
    [source, craftId, pages, read, onNotice],
  );

  const remove = useCallback(
    async (id: EntityId) => {
      try {
        await source.removePage(craftId, id);
        await read();
        return true;
      } catch (error) {
        onNotice?.(refusalText(error, 'Could not remove the page.'));
        return false;
      }
    },
    [source, craftId, read, onNotice],
  );

  const rename = useCallback(
    async (title: string) => {
      if (!craft || title === craft.title) return true;
      /* Drawn at once; the craft's own event re-reads it. */
      setCraft({ ...craft, title });
      try {
        await source.rename(craftId, title, craft.version);
        await read();
        return true;
      } catch (error) {
        onNotice?.(refusalText(error, 'Could not rename the craft.'));
        void read();
        return false;
      }
    },
    [source, craftId, craft, read, onNotice],
  );

  const giveRole = useCallback(
    async (id: EntityId, role: CraftPageRole) => {
      try {
        await source.giveRole(craftId, id, role);
        await read();
        return true;
      } catch (error) {
        onNotice?.(reasonOf(error, 'Could not give that page the role.'));
        return false;
      }
    },
    [source, craftId, read, onNotice],
  );

  const answer = useCallback(
    async (given: CraftAnswer) => {
      const before = lastAnswer(craft, given.approval);
      let error: unknown = null;
      try {
        await source.answer(craftId, given);
      } catch (refused) {
        error = refused;
      }
      /* Recorded, refused or neither known, the box shows what is true now. */
      const now = lastAnswer(await read(), given.approval);
      if (!error) return null;
      const { code, details } = error as { code?: unknown; details?: { reason?: unknown } };
      if (code === 'upstream_unavailable') {
        /* Only the reply is missing: the answer may be there. */
        return now && now.id !== before?.id && now.decision === given.decision
          ? null
          : 'tm8 did not reply, so your answer may have been recorded. If this still waits in a moment, send it again.';
      }
      return details?.reason === 'page_changed'
        ? 'A page changed while you were reading. These are the versions now: look at them again, then answer.'
        : reasonOf(error, 'Your answer was not recorded.');
    },
    [source, craftId, craft, read],
  );

  return {
    craft,
    state,
    pages,
    updated,
    retry: () => setAttempt((n) => n + 1),
    seen,
    createPage,
    addExisting,
    move,
    remove,
    rename,
    giveRole,
    answer,
    drafts,
  };
}
