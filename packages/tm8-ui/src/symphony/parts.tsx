/** SMALL PARTS OF THE SYMPHONY: its icons, and what was made on a task, as boxes with a look inside and as a dialog that opens it whole. */
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { EntityId, EntitySummary } from '@tm8/contract';
import { getKind } from '../domain';
import { KindIcon } from '../domain/KindIcon';
import { Markdown } from '../kit';
import { useMobileSurface } from '../mobile';
import type { EmbeddedChrome } from '../panels/EntityDetailPanel';
import { HostedEntityColumn, type HostedColumnBundle } from '../views/hostedEntityColumn';

const ART = {
  ask: 'M8 13.8A5.8 5.8 0 1 0 8 2.2a5.8 5.8 0 0 0 0 11.6zM6.3 6.5a1.75 1.75 0 1 1 2.6 1.5c-.6.35-.9.7-.9 1.3M8 11.2v.01',
  back: 'M10 3.5 5.5 8l4.5 4.5', next: 'M6 3.5 10.5 8 6 12.5', close: 'm4 4 8 8M12 4l-8 8', terminal: 'M2.5 3.5h11v9h-11zM5 6.5 7 8 5 9.5M8.5 10H11',
  details: 'M4 2.5h8v11H4zM6.2 5.5h3.6M6.2 8h3.6M6.2 10.5h2', done: 'm3.4 8.4 3 3 6.2-6.6', plus: 'M8 3.5v9M3.5 8h9', minus: 'M3.5 8h9', whole: 'M6 2.8H2.8V6M10 2.8h3.2V6M6 13.2H2.8V10M10 13.2h3.2V10', town: 'M2 13.2h12M3.4 13V7.4l3-2.4 3 2.4V13M9.4 8.6h3.4V13M5.6 13v-2.6h1.6V13M11.1 8.4V3.2l2.3 1-2.3 1', bar: 'M2.5 3.5h11v9h-11zM6 3.5v9', open: 'M6.5 3.5h-3v9h9v-3M9 3.5h3.5V7M12.5 3.5 7.5 8.5', chat: 'M2.8 3.5h10.4v7H7.4L4.6 13v-2.5H2.8z', people: 'M6 7.4a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6zM1.8 13c.4-2.5 2-3.7 4.2-3.7s3.8 1.2 4.2 3.7M10.6 3.1a2.2 2.2 0 0 1 0 4.1M11.8 9.6c1.4.4 2.2 1.5 2.4 3.4', time: 'M8 13.8A5.8 5.8 0 1 0 8 2.2a5.8 5.8 0 0 0 0 11.6zM8 4.9V8l2.1 1.4', archive: 'M2.5 3.5h11v3h-11zM3.5 6.5v6h9v-6M6.5 9h3', undo: 'M5.5 3 3 5.5 5.5 8M3 5.5h6.2a3.6 3.6 0 0 1 0 7.2H6', grip: 'M6 4v.01M10 4v.01M6 8v.01M10 8v.01M6 12v.01M10 12v.01', turn: 'M6 4.4 9.6 8 6 11.6', copy: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7',
} as const;
export const Icon = ({ art, size = 16 }: { art: keyof typeof ART; size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={ART[art]} /></svg>
);
export const IconButton = ({ art, label, onPress, off, tag }: { art: keyof typeof ART; label: string; onPress(): void; off?: boolean; tag?: string }) => (
  <button type="button" className="dk-icon" aria-label={label} title={label} disabled={off} onClick={onPress} data-testid={tag}><Icon art={art} /></button>
);

export const labelOf = (kind: string): string => getKind(kind).label ?? kind;

/* ------------------------------------------------------- what was made */

/** An artifact runs in its own frame, as on its page: the server gives out an address for a short while. */
function ArtifactLook({ id, data }: { id: EntityId; data: HostedColumnBundle['data'] }) {
  const [url, setUrl] = useState<string | null>(null);
  const { previewArtifact } = data.seam.commands;
  useEffect(() => {
    let closed = false;
    previewArtifact(id, { clientMutationId: crypto.randomUUID() }).then((s) => { if (!closed) setUrl(s.previewUrl ?? null); }, () => undefined);
    return () => { closed = true; };
  }, [id, previewArtifact]);
  return url ? <iframe className="dk-look__frame" src={url} sandbox="allow-scripts" referrerPolicy="no-referrer" tabIndex={-1} aria-hidden="true" title="" loading="lazy" /> : null;
}

/** The first lines of a doc, drawn small. A list row carries no text of it, so it is read once. */
function DocLook({ id, data }: { id: EntityId; data: HostedColumnBundle['data'] }) {
  const [text, setText] = useState<string | null>(null);
  const { seam } = data;
  useEffect(() => {
    let closed = false;
    seam.entity(id).then((e) => { if (!closed && e.content.kind === 'doc') setText(String(e.content.body).slice(0, 1200)); }, () => undefined);
    return () => { closed = true; };
  }, [id, seam]);
  return text ? <div className="dk-look__page" aria-hidden="true"><Markdown source={text} /></div> : null;
}

const isPicture = (e: EntitySummary): boolean => {
  const state = e.state as { mimeType?: unknown; mime?: unknown };
  return String(state.mimeType ?? state.mime ?? '').startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/i.test(e.title);
};

/** A pull request has no picture. What a person wants to know of it is its number, whether it is open, and its checks. */
function PullLook({ of }: { of: EntitySummary }) {
  if (of.state.kind !== 'pull_request') return null;
  const { number, state, ciStatus } = of.state;
  const checks = state === 'open' && ciStatus ? { passing: 'Checks pass', failing: 'Checks fail', pending: 'Checks run' }[ciStatus] : null;
  return <span className="dk-look__pull" data-state={state} data-checks={ciStatus ?? undefined}><strong>#{number}</strong><span>{[state.charAt(0).toUpperCase() + state.slice(1), checks].filter(Boolean).join(', ')}</span></span>;
}

function Look({ of, data }: { of: EntitySummary; data: HostedColumnBundle['data'] }) {
  if (of.kind === 'artifact') return <ArtifactLook id={of.id} data={data} />;
  if (of.kind === 'doc') return <DocLook id={of.id} data={data} />;
  if (of.kind === 'pull_request') return <PullLook of={of} />;
  if (of.kind === 'file' && isPicture(of)) return <img className="dk-look__img" src={data.seam.files.downloadHref(of.id)} alt="" loading="lazy" />;
  return null;
}

/** How many stand in the line. The rest join it on a press at its end. */
const LINE = 12;

/** True once the box has been in sight. Each look is a page that runs, so what nobody scrolled to is not started. */
export function useSeen(box: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (seen || !box.current) return;
    const watch = new IntersectionObserver((all) => { if (all.some((one) => one.isIntersecting)) setSeen(true); }, { rootMargin: '0px 80px' });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [seen, box]);
  return seen;
}

function Output({ e, data, small, current, onOpen }: { e: EntitySummary; data: HostedColumnBundle['data']; small: boolean; current: boolean; onOpen(e: EntitySummary, apart: boolean): void }) {
  const box = useRef<HTMLLIElement>(null);
  const seen = useSeen(box);
  return (
    <li ref={box}>
      <button type="button" className="dk-output" aria-current={current ? 'page' : undefined} title={`${e.title} (${labelOf(e.kind)})`} onClick={(event) => onOpen(e, event.metaKey || event.ctrlKey)} data-testid={small ? 'symphony-bar-output' : 'symphony-output'} data-kind={e.kind}>
        <span className="dk-look">{e.kind === 'pull_request' ? null : <span className="dk-look__icon"><KindIcon kind={e.kind} size={small ? 18 : 26} /></span>}{seen ? <Look of={e} data={data} /> : null}</span>
        <span className="dk-output__name">{e.title}</span>
        {small ? null : <span className="dk-quiet">{labelOf(e.kind)}</span>}
      </button>
    </li>
  );
}

/** What was made, in ONE line that scrolls sideways, however much it is. `small`: in the bar. */
export function Outputs({ all, data, small = false, current, onOpen }: {
  all: readonly EntitySummary[]; data: HostedColumnBundle['data']; small?: boolean; current?: EntityId | undefined; /** `apart`: pressed to have it in a tab. */ onOpen(e: EntitySummary, apart: boolean): void;
}) {
  const [limit, setLimit] = useState(LINE);
  if (all.length === 0) return null;
  return (
    <section className="dk-outputs" data-small={small || undefined} aria-label="What was made">
      <ul>
        {all.slice(0, limit).map((e) => <Output key={e.id} e={e} data={data} small={small} current={e.id === current} onOpen={onOpen} />)}
        {all.length > limit ? <li className="dk-outputs__more"><button type="button" onClick={() => setLimit(limit + LINE)}>{`${all.length - limit} more`}</button></li> : null}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------- a dialog */

export interface Opened { id: EntityId; kind: string }

/** One entity, whole, over the page: a doc, an artifact, a form, the task's own details, or the session with its terminal. */
export function EntityDialog({ opened, host, onOpen, onTab, onClose }: {
  opened: Opened; host: HostedColumnBundle; onOpen(id: EntityId): void; onTab(opened: Opened): void; onClose(): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  /* A pull request is read from the top to the bottom, so its title and its buttons stand in the one row there is. Its messages and links are in the tab. */
  const { oneSurface } = useMobileSurface();
  const oneRow = opened.kind === 'pull_request' && !oneSurface;
  const [title, setTitle] = useState<HTMLElement | null>(null);
  const [verbs, setVerbs] = useState<HTMLElement | null>(null);
  const chrome = useMemo<EmbeddedChrome>(() => ({ titleSlot: title, verbsSlot: verbs, kindSlot: null, statsSlot: null, commonVerbsSlot: null, menuSlot: null, dangerSlot: null, omitFooter: true }), [title, verbs]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus?.();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A terminal and a field keep their Escape, and so does whatever stands open over the dialog.
      if (event.key !== 'Escape' || event.defaultPrevented || (event.target as Element | null)?.closest?.('.xterm, textarea, input, [contenteditable="true"]')) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="dk-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={box} className="dk-dialog" role="dialog" aria-modal="true" aria-label={labelOf(opened.kind)} tabIndex={-1} data-testid="symphony-dialog" data-kind={opened.kind}>
        <div className="dk-dialog__bar">
          {oneRow ? <><div className="dk-dialog__title" ref={setTitle} /><div className="dk-slot" ref={setVerbs} /></> : <span className="dk-quiet">{labelOf(opened.kind)}</span>}
          <button type="button" className="dk-link" onClick={() => onTab(opened)} data-testid="symphony-to-tab">Open in a new tab</button>
          <IconButton art="close" label="Close" onPress={onClose} />
        </div>
        <div className="dk-dialog__body"><HostedEntityColumn {...host} key={opened.id} entityId={opened.id} omitConnectors embeddedChrome={oneRow ? chrome : null} onOpenEntity={onOpen} onClose={onClose} /></div>
      </div>
    </div>
  );
}

/** Text that may be long: its first lines, and the rest on a press. */
export function Long({ text, children }: { text: string; children: ReactNode }) {
  const long = text.length > 900 || text.split('\n').length > 16;
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="dk-long" data-cut={long && !open ? '' : undefined}>{children}</div>
      {long ? <button type="button" className="dk-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all'}</button> : null}
    </>
  );
}
