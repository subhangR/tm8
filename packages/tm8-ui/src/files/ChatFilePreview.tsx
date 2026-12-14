import { useEffect, useRef, useState } from 'react';
import type { OfficePreview } from './office-preview';

type Preview = OfficePreview | { kind: 'pdf'; source: string } | { kind: 'html'; source: string } | { kind: 'text'; source: string };
const MAX_PREVIEW = 16 * 1024 * 1024;
const HTML_POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

async function loadPreview(href: string, mime: string, signal: AbortSignal): Promise<Preview> {
  const response = await fetch(href, { credentials: 'same-origin', signal, redirect: 'error' });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_PREVIEW) {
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
    if (size > MAX_PREVIEW) {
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

export default function ChatFilePreview({ name, href, mime, close }: {
  name: string; href: string; mime: string; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<Preview | 'error' | null>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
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
  }, [href, mime]);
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
        <span aria-live="polite">{slides ? 'Slide' : 'Page'} {page + 1} of {pages}</span>
        <button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}>←</button>
        <button type="button" aria-label="Next page" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>→</button>
      </nav>
      <div className="chat-file-pages" key={index + '/' + page}>
        {slides && <article className="chat-file-page chat-file-slide">
          <h2>{slides[page][0]}</h2>
          <ul>{slides[page].slice(1).map((text, i) => <li key={i}>{text}</li>)}</ul>
        </article>}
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
