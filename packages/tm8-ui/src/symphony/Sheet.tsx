/**
 * ONE THING, WHOLE: a doc, a drawing, an artifact, a pull request, a file, a form. One row says what it is and has the few
 * buttons that are used often. Its contents stand at the left where it has some, and at the right a chat with the session or
 * the chat that made it. What is used rarely is behind the three dots. It is the same in a dialog and in a tab.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as Key } from 'react';
import type { BoardSession, EntityId } from '@tm8/contract';
import { Beside } from '../agents-board/beside';
import type { WorkReads } from '../agents-board/reads';
import type { ActionRef } from '../domain';
import { PanelResizer, useElementWidth, usePanelWidth } from '../kit/PanelResizer';
import { useMobileSurface } from '../mobile';
import { countConnections, countMessages, type EmbeddedChrome, type PanelTab } from '../panels';
import { HostedEntityColumn, type HostedColumnBundle } from '../views/hostedEntityColumn';
import { useBarMemory } from './bar-memory';
import { Icon, IconButton, labelOf, type Opened } from './parts';
import { Talk } from './Talk';
import { useWorkers } from './workers';

/** They are somebody to talk to already, or have a page of their own with a field to write in. */
const TALKS_ITSELF: readonly string[] = ['task', 'work_session', 'chat', 'channel', 'team_member'];
const IN_THE_MENU: readonly ActionRef[] = ['run'];
const NOT_HERE: readonly ActionRef[] = ['chat-about'];
const TALK = { width: 380, min: 300, max: 640 };
/** So wide and the chat stands beside the thing. Narrower and it stands over it, when it is asked for. */
const ROOM = 900;
/** What the contents need beside the page, and the page beside the contents. */
const PAGE = 860;

export interface SheetProps {
  opened: Opened;
  host: HostedColumnBundle;
  sessions: readonly BoardSession[];
  reads: WorkReads;
  onBringBack(sessionId: string): Promise<unknown>;
  onOpen(id: EntityId, kind?: string): void;
  onClose(): void;
  /** Only in a dialog. */
  onTab?: ((opened: Opened) => void) | undefined;
  onTalk?: ((open: boolean) => void) | undefined;
}

export function Sheet({ opened, host, sessions, reads, onBringBack, onOpen, onClose, onTab, onTalk }: SheetProps) {
  const { data } = host;
  const { id, kind } = opened;
  const { oneSurface } = useMobileSurface();
  const detail = data.detailOf(id);

  const [title, setTitle] = useState<HTMLElement | null>(null);
  const [often, setOften] = useState<HTMLElement | null>(null);
  const [verbs, setVerbs] = useState<HTMLElement | null>(null);
  const [rare, setRare] = useState<HTMLElement | null>(null);
  const [rest, setRest] = useState<HTMLElement | null>(null);
  const [named, setNamed] = useState<HTMLElement | null>(null);
  const [danger, setDanger] = useState<HTMLElement | null>(null);
  const [side, setSide] = useState<HTMLElement | null>(null);
  const [menu, setMenu] = useState(false);
  const [contents, setContents] = useState(false);
  const [section, setSection] = useState<PanelTab>('content');
  const settled = detail?.state.kind === 'pull_request' && (detail.state.state === 'merged' || detail.state.state === 'closed');
  const chrome = useMemo<EmbeddedChrome>(() => ({
    titleSlot: title, kindSlot: often, verbsSlot: verbs, commonVerbsSlot: rare, kindRestSlot: rest, menuSlot: named, dangerSlot: danger, outlineSlot: side, statsSlot: null,
    titleOnce: true, omitFooter: true, onPhone: true, commonActions: IN_THE_MENU, omitActions: settled ? [...NOT_HERE, 'merge-pr'] : NOT_HERE, onMenuDone: () => setMenu(false),
  }), [title, often, verbs, rare, rest, named, danger, side, settled]);

  /* The chat stands open or closed the way the person left it. Where there is no room for it beside the thing, it waits. */
  const talks = !TALKS_ITSELF.includes(kind);
  /* To merge is done from the row. What else the panel offers for a thing that was made is rare. */
  const verbsInRow = !talks || kind === 'pull_request';
  const workers = useWorkers(data.seam, id, talks, sessions);
  const can = talks && workers !== null && workers.length > 0;
  const memory = useBarMemory(data.nodeKey);
  const sheet = useRef<HTMLDivElement>(null);
  /* Zero: not measured yet, or nothing here measures. */
  const width = useElementWidth(sheet) || window.innerWidth;
  const wide = width >= ROOM && !oneSurface;
  const [over, setOver] = useState(false);
  const talking = can && (wide ? memory.isOpen('talk') ?? true : over);
  const turnTalk = () => (wide ? memory.set('talk', !talking) : setOver(!over));
  const talk = usePanelWidth('symphony.talk', TALK.width, TALK.min);
  useEffect(() => { onTalk?.(talking && wide); }, [onTalk, talking, wide]);

  const body = useRef<HTMLDivElement>(null);
  const beside = width - (talking && wide ? talk.width : 0) >= PAGE && !oneSurface;
  useEffect(() => {
    if (!menu && !contents) return;
    const away = (event: PointerEvent) => {
      const at = event.target as Element | null;
      if (at?.closest('.dk-menu, [aria-haspopup], [role="dialog"]:not(.dk-dialog), [role="listbox"]')) return;
      setMenu(false);
      if (!at?.closest('.dk-rail')) setContents(false);
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [menu, contents]);
  const onKey = (event: Key) => {
    if (event.key !== 'Escape' || event.defaultPrevented || (!menu && !contents)) return;
    event.preventDefault();
    setMenu(false);
    setContents(false);
  };
  const go = (to: PanelTab) => { setSection(to); setMenu(false); };
  const attach = () => { setMenu(false); body.current?.querySelector<HTMLInputElement>('[data-testid="attachment-file-input"]')?.click(); };
  useWhereItIs(side, body);

  return (
    <div className="dk-sheet" ref={sheet} data-testid={onTab ? undefined : 'symphony-item'} data-contents={beside ? 'beside' : 'over'} data-kind={kind} data-talk={talking || undefined} data-section={section} onKeyDown={onKey}>
      <div className="dk-sheet__row">
        {section !== 'content' ? <IconButton art="back" label={`Back to the ${labelOf(kind).toLowerCase()}`} onPress={() => setSection('content')} tag="symphony-sheet-back" /> : null}
        <div className="dk-sheet__title" ref={setTitle} data-testid="symphony-sheet-title" />
        <button type="button" className="dk-icon dk-sheet__contents" aria-label="Contents" title="Contents" aria-haspopup="true" aria-expanded={contents} onClick={() => setContents(!contents)}><Icon art="contents" /></button>
        <div className="dk-slot dk-sheet__often" ref={setOften} />
        {verbsInRow ? <div className="dk-slot dk-sheet__verbs" ref={setVerbs} /> : null}
        {can ? <button type="button" className="dk-btn dk-sheet__chat" aria-pressed={talking} onClick={turnTalk} title={`Chat with ${workers.length === 1 ? workers[0]!.name : 'the agents that worked on this'}`} data-testid="symphony-talk-open"><Icon art="chat" /><span>Chat</span></button> : null}
        <button type="button" className="dk-icon" aria-label="More" title="More" aria-haspopup="true" aria-expanded={menu} onClick={() => setMenu(!menu)} data-testid="symphony-sheet-more"><Icon art="more" /></button>
        {onTab ? <><IconButton art="open" label="Open in a new tab" onPress={() => onTab(opened)} tag="symphony-to-tab" /><IconButton art="close" label="Close" onPress={onClose} /></> : null}
        {/* It is always there, as the panel puts its own buttons into it, and hidden while it is closed. */}
        <div className="dk-menu" hidden={!menu} data-testid="symphony-sheet-menu">
          <div ref={setRare} className="dk-menu__slot" onClick={() => setMenu(false)} />
          <div ref={setRest} className="dk-menu__slot" />
          {verbsInRow ? null : <div ref={setVerbs} className="dk-menu__slot" />}
          {oneSurface ? null : <>
            <button type="button" className="dk-menu__attach" onClick={attach}>Attach a file</button>
            <button type="button" onClick={() => go('connections')}>Connections<span className="dk-quiet">{detail ? countConnections(detail, data.connectionsOf(id)) : null}</span></button>
            <button type="button" onClick={() => go('discussion')}>Messages<span className="dk-quiet">{detail ? countMessages(detail, data.messagesOf(id)) : null}</span></button>
          </>}
          <div ref={setNamed} className="dk-menu__slot dk-menu__named" />
          <div ref={setDanger} className="dk-menu__slot" />
        </div>
      </div>
      <div className="dk-sheet__body" ref={body}>
        <div className="dk-rail" ref={setSide} data-open={contents || undefined} onClick={(event) => { if ((event.target as Element).closest('button')) setContents(false); }} data-testid="symphony-sheet-contents" />
        <div className="dk-sheet__page">
          <Beside.Provider value={side}>
            <HostedEntityColumn {...host} key={id} entityId={id} omitConnectors launches embeddedChrome={chrome} section={{ active: section, onChange: setSection }} onOpenEntity={onOpen} onClose={onClose} />
          </Beside.Provider>
        </div>
        {talking ? (
          <div className="dk-sheet__talk" data-over={!wide || undefined} style={wide ? { width: Math.min(talk.width, TALK.max) } : undefined}>
            {wide ? <PanelResizer side="right" label="Chat" width={Math.min(talk.width, TALK.max)} minWidth={TALK.min} maxWidth={TALK.max} onResize={talk.setWidth} onReset={talk.reset} /> : null}
            <Talk about={{ id, noun: labelOf(kind).toLowerCase() }} workers={workers!} sessions={sessions} host={host} reads={reads} onBringBack={onBringBack} onOpen={onOpen} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Marks in the contents the part that is being read. The contents are the panel's own, so the mark is put on them from here. */
function useWhereItIs(side: HTMLElement | null, body: { current: HTMLElement | null }): void {
  const mark = useCallback(() => {
    if (!side || !body.current) return;
    const rows = [...side.querySelectorAll<HTMLElement>('.rd-toc__row--heading, [data-path]')];
    const parts = [...body.current.querySelectorAll<HTMLElement>('.rd-md [data-md-heading], .ab-file')];
    if (rows.length === 0 || rows.length !== parts.length || rows.length > 300) return;
    const top = body.current.getBoundingClientRect().top + 48;
    const next = parts.findIndex((one) => one.getBoundingClientRect().top > top);
    const at = Math.max(0, (next < 0 ? parts.length : next) - 1);
    rows.forEach((one, n) => one.toggleAttribute('data-here', n === at));
  }, [side, body]);
  useEffect(() => {
    const box = body.current;
    if (!side || !box) return;
    let asked = 0;
    const soon = () => { cancelAnimationFrame(asked); asked = requestAnimationFrame(mark); };
    box.addEventListener('scroll', soon, true);
    const watch = new MutationObserver(soon);
    watch.observe(side, { childList: true, subtree: true });
    return () => { cancelAnimationFrame(asked); box.removeEventListener('scroll', soon, true); watch.disconnect(); };
  }, [side, body, mark]);
}
