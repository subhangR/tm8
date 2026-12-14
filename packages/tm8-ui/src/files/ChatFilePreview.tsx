import { useEffect, useRef, useState } from 'react';
import type { OfficePreview, SlideLayout } from './office-preview';

type Preview = OfficePreview | { kind: 'pdf'; source: string } | { kind: 'html'; source: string } | { kind: 'text'; source: string };
const MAX_PREVIEW = 16 * 1024 * 1024;
const HTML_POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

export async function loadPreview(href: string, mime: string, signal: AbortSignal, limit = MAX_PREVIEW): Promise<Preview> {
  const response = await fetch(href, { credentials: 'same-origin', signal, redirect: 'error' });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('No preview');
  }
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Preview too large');
    }
    chunks.push(value);
  }
  signal.throwIfAborted();
  const file = new Blob(chunks, { type: mime });
  if (mime === 'application/pdf') {
    if (await file.slice(0, 5).text() !== '%PDF-') throw new Error('Invalid PDF');
    return { kind: 'pdf', source: URL.createObjectURL(file) };
  }
  if (mime.startsWith('application/vnd.openxmlformats-officedocument.')) {
    const { readOffice } = await import('./office-preview');
    return readOffice(new Uint8Array(await file.arrayBuffer()), signal);
  }
  if (size > 2 * 1024 * 1024) throw new Error('Text too large');
  const source = await file.text();
  if (mime !== 'text/html') return { kind: 'text', source };
  // srcDoc inherits the app origin unless sandboxed. Keep scripts in an
  // opaque origin with no access to parent DOM, forms, popups or APIs.
  return { kind: 'html', source: '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    HTML_POLICY + '"><meta name="referrer" content="no-referrer">' + source };
}

export default function ChatFilePreview({ name, href, mime, close, deck }: {
  name: string; href: string; mime: string; close: () => void; deck?: Extract<OfficePreview, { kind: 'slides' }> | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<Preview | 'error' | null>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    if (deck) {
      setPreview(deck);
      return () => element.close();
    }
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void loadPreview(href, mime, controller.signal).then(result => {
      if (controller.signal.aborted) {
        if (result.kind === 'pdf') URL.revokeObjectURL(result.source);
        return;
      }
      if (result.kind === 'pdf') objectUrl = result.source;
      setPreview(result);
    }).catch(() => { if (!controller.signal.aborted) setPreview('error'); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      element.close();
    };
  }, [href, mime, deck]);
  return (
    <dialog ref={dialog} className="chat-file-dialog" aria-label={name}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { event.stopPropagation(); if (event.target === dialog.current) close(); }}
      onKeyDown={event => event.stopPropagation()}>
      <div className="chat-file-dialog__inner">
        <header>
          <strong title={name}>{name}</strong>
          <a href={href} download={name}>Download</a>
          <button type="button" onClick={close} aria-label="Close preview">Close</button>
        </header>
        {!preview ? <p role="status">Opening preview…</p> :
          preview === 'error' ? <p role="status">Preview unavailable. Download the original to open it.</p> :
          preview.kind === 'pdf' ? <iframe src={preview.source} title={name} referrerPolicy="no-referrer" /> :
          preview.kind === 'html' ? <iframe sandbox="allow-scripts" srcDoc={preview.source} title={name} referrerPolicy="no-referrer" /> :
          preview.kind === 'text' ? <pre>{preview.source}</pre> :
          <OfficeContent file={preview} />}
      </div>
    </dialog>
  );
}

function OfficeContent({ file }: { file: OfficePreview }) {
  const [index, setIndex] = useState(0);
  const [page, setPage] = useState(0);
  const [outline, setOutline] = useState(false);
  const layout = file.kind === 'slides' ? file.layouts?.[page] : null;
  if (file.kind === 'word') return (
    <div className="chat-file-pages">
      <article className="chat-file-page">
        {file.paragraphs.map(({ text, heading, bullet }, i) => heading ? <h2 key={i}>{text}</h2>
          : <p key={i}>{bullet && '•  '}{text}</p>)}
      </article>
    </div>
  );
  const slides = file.kind === 'slides' ? file.pages : null;
  const sheet = file.kind === 'sheets' ? file.sheets[index] : null;
  const pages = slides?.length ?? Math.max(1, Math.ceil(((sheet?.rows.length ?? 0) - 1) / 100));
  return (
    <>
      <nav className="chat-file-pager" aria-label="Document navigation">
        {file.kind === 'sheets' && <select aria-label="Worksheet" value={index}
          onChange={event => { setIndex(Number(event.target.value)); setPage(0); }}>
          {file.sheets.map((s, i) => <option value={i} key={i}>{s.name}</option>)}
        </select>}
        {layout && <button type="button" aria-pressed={outline} onClick={() => setOutline(!outline)}>Text view</button>}
        <span aria-live="polite">{slides ? 'Slide' : 'Page'} {page + 1} of {pages}</span>
        <button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}>←</button>
        <button type="button" aria-label="Next page" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>→</button>
      </nav>
      <div className="chat-file-pages" key={index + '/' + page}>
        {layout && !outline ? <Drawing layout={layout} /> : slides && <Slide lines={slides[page]} page={page} />}
        {sheet && <table>
          <thead><tr>{sheet.rows[0]?.map((text, i) => <th key={i} scope="col">{text}</th>)}</tr></thead>
          <tbody>{sheet.rows.slice(page * 100 + 1, page * 100 + 101).map((row, i) => (
            <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
          ))}</tbody>
        </table>}
      </div>
    </>
  );
}

function Slide({ lines, page }: { lines: string[]; page: number }) {
  const [title = '', ...body] = lines;
  const cover = (!page || !body.length) && title.length <= 85 && body.length <= 2 && body.join(' ').length < 180;
  const columns = [2, 3].includes(body.length) && body.every(line => line.length <= 155);
  return <article className="chat-file-slide" data-layout={cover ? 'cover' : columns ? 'columns' : 'rows'}>
    {cover && <span aria-hidden className="chat-deck__art" />}
    <h2>{title}</h2>
    {!!body.length && <ol>{body.map((line, i) => <li key={i}>{line}</li>)}</ol>}
  </article>;
}

// Scale the whole slide as a single canvas. Fit text once when changing
// pages. The text view remains available for larger type on small screens.
function Drawing({ layout }: { layout: SlideLayout }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const fit = () => {
      const boxes = el.querySelectorAll<HTMLElement>('[data-size]');
      boxes.forEach(box => { box.style.fontSize = box.dataset.size + 'cqw'; });
      for (let pass = 0; pass < 6; pass++) {
        const overflow = Array.from(boxes).filter(box => box.scrollHeight > box.clientHeight + 1);
        if (!overflow.length) break;
        overflow.forEach(box => { box.style.fontSize = Number(box.dataset.size) * (.92 ** (pass + 1)) + 'cqw'; });
      }
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [layout]);
  return <article ref={ref} className="chat-slide-canvas" style={{ backgroundColor: layout.background }}>
    {layout.shapes.map((shape, i) => <div key={i} data-size={shape.text ? shape.size : undefined}
      style={{ left: shape.x + '%', top: shape.y + '%', width: shape.width + '%', height: shape.height + '%',
        backgroundColor: shape.fill, borderRadius: shape.circle ? '50%' : undefined,
        color: shape.color, fontWeight: shape.bold ? 700 : 400, fontSize: shape.text ? shape.size + 'cqw' : undefined,
        textAlign: shape.center ? 'center' : shape.right ? 'right' : 'left',
        justifyContent: shape.anchor === 't' ? 'start' : shape.anchor === 'b' ? 'end' : 'center',
      }}>{shape.text}</div>)}
  </article>;
}
