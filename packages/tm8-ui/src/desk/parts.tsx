/** SMALL PARTS OF THE DESK: its icons, and what was made on a task, as boxes with a look inside and as a dialog that opens it whole. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { EntityId, EntitySummary } from '@tm8/contract';
import { getKind } from '../domain';
import { KindIcon } from '../domain/KindIcon';
import { Markdown } from '../kit';
import { HostedEntityColumn, type HostedColumnBundle } from '../views/hostedEntityColumn';

const ART = {
  back: 'M10 3.5 5.5 8l4.5 4.5', next: 'M6 3.5 10.5 8 6 12.5', close: 'm4 4 8 8M12 4l-8 8', terminal: 'M2.5 3.5h11v9h-11zM5 6.5 7 8 5 9.5M8.5 10H11',
  details: 'M4 2.5h8v11H4zM6.2 5.5h3.6M6.2 8h3.6M6.2 10.5h2', done: 'm3.4 8.4 3 3 6.2-6.6', plus: 'M8 3.5v9M3.5 8h9', open: 'M6.5 3.5h-3v9h9v-3M9 3.5h3.5V7M12.5 3.5 7.5 8.5', chat: 'M2.8 3.5h10.4v7H7.4L4.6 13v-2.5H2.8z', people: 'M6 7.4a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6zM1.8 13c.4-2.5 2-3.7 4.2-3.7s3.8 1.2 4.2 3.7M10.6 3.1a2.2 2.2 0 0 1 0 4.1M11.8 9.6c1.4.4 2.2 1.5 2.4 3.4', time: 'M8 13.8A5.8 5.8 0 1 0 8 2.2a5.8 5.8 0 0 0 0 11.6zM8 4.9V8l2.1 1.4', turn: 'M6 4.4 9.6 8 6 11.6', copy: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7',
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

function Look({ of, data }: { of: EntitySummary; data: HostedColumnBundle['data'] }) {
  if (of.kind === 'artifact') return <ArtifactLook id={of.id} data={data} />;
  if (of.kind === 'doc') return <DocLook id={of.id} data={data} />;
  if (of.kind === 'file' && isPicture(of)) return <img className="dk-look__img" src={data.seam.files.downloadHref(of.id)} alt="" loading="lazy" />;
  return null;
}

/** More than these are one press away, and only these look inside: each frame is a page that runs. */
const SHOWN = 6;

export function Outputs({ all, data, onOpen }: { all: readonly EntitySummary[]; data: HostedColumnBundle['data']; onOpen(e: EntitySummary): void }) {
  const [more, setMore] = useState(false);
  if (all.length === 0) return null;
  return (
    <section className="dk-outputs" aria-label="What was made">
      <ul>
        {(more ? all : all.slice(0, SHOWN)).map((e, n) => (
          <li key={e.id}>
            <button type="button" className="dk-output" onClick={() => onOpen(e)} data-testid="desk-output" data-kind={e.kind}>
              <span className="dk-look"><span className="dk-look__icon"><KindIcon kind={e.kind} size={26} /></span>{n < SHOWN ? <Look of={e} data={data} /> : null}</span>
              <span className="dk-output__name">{e.title}</span>
              <span className="dk-quiet">{labelOf(e.kind)}</span>
            </button>
          </li>
        ))}
      </ul>
      {all.length > SHOWN && !more ? <button type="button" className="dk-link" onClick={() => setMore(true)}>{`${all.length - SHOWN} more`}</button> : null}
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
      <div ref={box} className="dk-dialog" role="dialog" aria-modal="true" aria-label={labelOf(opened.kind)} tabIndex={-1} data-testid="desk-dialog" data-kind={opened.kind}>
        <div className="dk-dialog__bar">
          <span className="dk-quiet">{labelOf(opened.kind)}</span>
          <button type="button" className="dk-link" onClick={() => onTab(opened)}>Open as a tab</button>
          <IconButton art="close" label="Close" onPress={onClose} />
        </div>
        <div className="dk-dialog__body"><HostedEntityColumn {...host} key={opened.id} entityId={opened.id} omitConnectors onOpenEntity={onOpen} onClose={onClose} /></div>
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
