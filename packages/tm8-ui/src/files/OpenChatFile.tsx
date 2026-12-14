import { lazy, Suspense, useState } from 'react';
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
