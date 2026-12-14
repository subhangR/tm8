import { lazy, Suspense, useState, useEffect, useRef } from 'react';
import type { OfficePreview } from './office-preview';
import './chat-file.css';

const Preview = lazy(() => import('./ChatFilePreview'));
const office = 'application/vnd.openxmlformats-officedocument.';
const labels: Record<string, string> = {
  [office + 'presentationml.presentation']: 'PowerPoint',
  [office + 'spreadsheetml.sheet']: 'Excel',
  [office + 'wordprocessingml.document']: 'Word',
  'application/pdf': 'PDF', 'text/html': 'HTML', 'text/csv': 'CSV',
  'text/plain': 'Text', 'text/markdown': 'Markdown', 'application/json': 'JSON',
};

export function fileTypeLabel(mime: string) {
  return labels[mime.split(';')[0].trim().toLowerCase()] ?? mime;
}

export function OpenChatFile({ name, mime, href }: { name: string; mime: string; href: string }) {
  const [open, setOpen] = useState(false);
  const type = mime.split(';')[0].trim().toLowerCase();
  if (!Object.hasOwn(labels, type)) return null;
  return (
    <>
      <button type="button" className="chat-file-open" aria-haspopup="dialog" aria-label={'Open ' + name}
        onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Suspense fallback={<span role="status">Opening…</span>}>
          <Preview key={href} name={name} mime={type} href={href} close={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}

// Keep deck parsing off the chat's initial render and out of offscreen turns.
export function DeckCover({ href, name, mime, size }: {
  href: string; name: string; mime: string; size: number;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [deck, setDeck] = useState<Extract<OfficePreview, { kind: 'slides' }>>();
  const pages = deck?.pages;
  useEffect(() => {
    if (size > 2 * 1024 * 1024 || typeof IntersectionObserver === 'undefined') return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void import('./ChatFilePreview').then(module =>
        module.loadPreview(href, mime, controller.signal, 2 * 1024 * 1024)
      ).then(file => {
        if (!controller.signal.aborted && file.kind === 'slides') setDeck(file);
      }).catch(() => { /* The filename cover and download still work. */ });
    });
    observer.observe(button.current!);
    return () => { observer.disconnect(); controller.abort(); };
  }, [href, mime, size]);
  const heading = deck?.layouts?.[0]?.shapes.reduce((best, shape) =>
    shape.text && shape.size > (best?.size ?? 0) ? shape : best, undefined as { text: string; size: number } | undefined);
  const title = heading?.text || pages?.[0]?.[0] || name.replace(/\.pptx$/i, '').replace(/[-_]+/g, ' ');
  return <>
    <button ref={button} type="button" className="chat-deck" aria-haspopup="dialog"
      aria-label={'Open ' + name} onClick={() => setOpen(true)}>
      <span className="chat-deck__type">PowerPoint{pages && '  /  ' + pages.length + (pages.length === 1 ? ' slide' : ' slides')}</span>
      <strong>{title}</strong>
      <span className="chat-deck__open">Open presentation <span aria-hidden>↗</span></span>
      <span aria-hidden className="chat-deck__art" />
    </button>
    {open && <Suspense fallback={<span role="status">Opening…</span>}>
      <Preview name={name} href={href} mime={mime} close={() => setOpen(false)} deck={deck} />
    </Suspense>}
  </>;
}
