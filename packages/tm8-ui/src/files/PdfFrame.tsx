import { useEffect, useState } from 'react';

const MAX_PDF = 32 * 1024 * 1024;

/**
 * A PDF drawn in the browser's own viewer, from bytes this page fetched.
 *
 * The download route answers `Content-Disposition: attachment`, so pointing a
 * frame at it starts a download instead of showing the file. The bytes come in
 * through fetch, are checked for the `%PDF-` signature (a file whose name says
 * PDF is not trusted to be one) and are shown from a blob URL that is revoked
 * when the frame goes. Over the cap or on any failure, `onFail` lets the caller
 * fall back to its download button.
 */
export function PdfFrame({ href, title, onFail }: { href: string; title: string; onFail: () => void }) {
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void (async () => {
      const response = await fetch(href, { credentials: 'same-origin', signal: controller.signal, redirect: 'error' });
      if (!response.ok || Number(response.headers.get('content-length')) > MAX_PDF) throw new Error('unavailable');
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > MAX_PDF || String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') throw new Error('not a PDF');
      controller.signal.throwIfAborted();
      url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      setSource(url);
    })().catch(() => { if (!controller.signal.aborted) onFail(); });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [href]); // eslint-disable-line react-hooks/exhaustive-deps -- onFail is a callback, not an input
  if (!source) return <div className="pn-preview__box pn-preview__box--none"><span className="pn-preview__label">Loading PDF…</span></div>;
  return <iframe className="pn-preview__pdf" data-testid="file-preview-pdf" src={source} title={title} referrerPolicy="no-referrer" />;
}
