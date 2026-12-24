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
 * screen what is there, because a note may be half written on it, and is made
 * again by itself.
 *
 * AN ANSWER TO AN APPROVAL belongs to the craft and not to the box it was given
 * in: the person may be on a page, or out of the craft, when tm8 replies. It is
 * under way (`approval-drafts.ts`) until the craft shows it or tm8 refuses it,
 * and it is never sent a second time before that is known.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CRAFT_APPROVALS, type CraftApprovalNumber, type CraftPageRole, type EntityId } from '@tm8/contract';
import { useReadAgain } from '../views/useReadAgain';
import { changeDraft, createCraftDrafts, draftOf, dropDraft, type CraftDrafts, type SentAnswer } from './approval-drafts';
import { positionAt, type CraftAnswer, type CraftPageRow, type CraftRead, type CraftSource, type NewPageKind } from './craft-source';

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
  const drafts = crafts.get(craftId) ?? createCraftDrafts();
  crafts.set(craftId, drafts);
  return drafts;
}

function lastAnswer(craft: CraftRead | null, approval: CraftApprovalNumber) {
  return craft?.product?.approvals.find((last) => last.approval === approval) ?? null;
}

/** Is the answer that was sent the one the craft shows? */
function isThere(craft: CraftRead, approval: CraftApprovalNumber, sent: SentAnswer): boolean {
  const last = lastAnswer(craft, approval);
  return last !== null && last.id !== sent.after && last.decision === sent.decision && (last.note ?? '') === sent.note;
}

/** An answer the craft shows is not under way any more. Words that were written since are the next one's. */
function settle(drafts: CraftDrafts, craft: CraftRead): void {
  for (const { n } of CRAFT_APPROVALS) {
    const { sent, writing, note } = draftOf(drafts.getState(), n);
    if (!sent || !isThere(craft, n, sent)) continue;
    if (writing && note.trim() !== sent.note) changeDraft(drafts, n, { shown: null, sending: false, problem: null, sent: null });
    else dropDraft(drafts, n);
  }
}

const NO_REPLY = 'tm8 did not reply, so your answer may have been recorded. If this still waits in a moment, send it again.';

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
  const [unread, setUnread] = useState(false);
  const read = useCallback(async () => {
    try {
      const next = await source.read(craftId);
      pageIdsRef.current = new Set(next.pages.map((page) => page.id));
      for (const page of next.pages) if (!knownRef.current.has(page.id)) knownRef.current.set(page.id, page.version);
      setCraft(next);
      setState('ready');
      setUnread(false);
      return next;
    } catch (error) {
      const gone = (error as { code?: unknown } | null)?.code === 'not_found';
      setState((was) => (gone ? 'deleted' : was === 'ready' ? was : 'error'));
      setUnread(!gone);
      return null;
    }
  }, [source, craftId]);
  useReadAgain(unread, () => void read());

  useEffect(() => {
    setCraft(null);
    setState('loading');
    setUpdated(new Set());
    void read();
  }, [read, attempt]);

  /* Only the screen that shows the answer takes it off: one that the person left must not. */
  useEffect(() => {
    if (craft) settle(drafts, craft);
  }, [drafts, craft]);
  /* The answer may have been sent from a screen of this craft that the person left before they came back to this one.
     Then its reply went there, and this one looks what came of it. */
  const sentHere = useRef(false);
  useEffect(() => drafts.subscribe((now, was) => {
    if (!sentHere.current && CRAFT_APPROVALS.some(({ n }) => draftOf(was, n).sending && !draftOf(now, n).sending)) void read();
  }), [drafts, read]);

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
      sentHere.current = true;
      const n = given.approval;
      const sent: SentAnswer = { decision: given.decision, note: given.note ?? '', after: lastAnswer(craft, n)?.id ?? null };
      /* Whoever left the box does not see what came of it there. */
      const outcome = (why: string | null) => {
        const title = CRAFT_APPROVALS.find((approval) => approval.n === n)?.title;
        if (!drafts.getState().boxes.includes(n)) onNotice?.(`${title}: ${why ?? 'your answer was recorded.'}`);
        return why;
      };
      /* tm8 did not reply to the last one, so it may be there: that is known before another is sent. */
      const { sent: earlier } = draftOf(drafts.getState(), n);
      if (earlier) {
        const now = await read();
        if (!now) return outcome(NO_REPLY);
        if (isThere(now, n, earlier) && earlier.decision === sent.decision && earlier.note === sent.note) return outcome(null);
        sent.after = lastAnswer(now, n)?.id ?? null;
      }
      changeDraft(drafts, n, { sending: true, sent });
      let error: unknown = null;
      try {
        await source.answer(craftId, given);
      } catch (refused) {
        error = refused;
      }
      /* Recorded, refused or neither known, the box shows what is true now. */
      const now = await read();
      if (!error) return outcome(null);
      const { code, details } = error as { code?: unknown; details?: { reason?: unknown } };
      /* Only the reply is missing: the answer may be there. */
      if (code === 'upstream_unavailable') return outcome(now && isThere(now, n, sent) ? null : NO_REPLY);
      changeDraft(drafts, n, { sent: null });
      return outcome(details?.reason === 'page_changed'
        ? 'A page changed while you were reading. These are the versions now: look at them again, then answer.'
        : reasonOf(error, 'Your answer was not recorded.'));
    },
    [source, craftId, craft, read, drafts, onNotice],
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
