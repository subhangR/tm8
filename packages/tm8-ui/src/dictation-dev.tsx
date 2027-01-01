/**
 * THE MICROPHONE IN THE REAL FIELDS, without a server and without signing in. Not product code.
 * /dictation-dev.html?theme=dark&shell=mobile
 */
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/canvas-extra.css';
import './styles/app.css';
import './kit/kit.css';
import './panels/panels.css';
import './doc-edit/doc-edit.css';
import './symphony/symphony.css';
import { RichBody } from './doc-edit/rich/RichBody';
import type { DocSaveHandle } from './doc-edit/useDocSave';
import { ComposerCard, ProseField, useRichInput } from './rich-input';
import { Reply } from './symphony/said';
import { useRef } from 'react';

const asked = new URLSearchParams(location.search);

function Chat({ onSent }: { onSent(text: string): void }) {
  const [draft, setDraft] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const send = () => { if (draft.trim()) { onSent(draft); setDraft(''); } };
  const rich = useRichInput({ value: draft, onChange: setDraft, areaRef: area, onSend: send });
  return (
    <ComposerCard draft={draft} testId="chat" field={<textarea ref={area} rows={1} value={draft} aria-label="Message" placeholder="Message the chat agent" {...rich.areaProps} />}
      foot={<><button type="button" className="ri-attach" aria-label="Attach">＋</button><span className="ri-foot-gap" /><button type="button" className="ri-send" disabled={!draft.trim()} onClick={send}>Send</button></>} />
  );
}

function Doc() {
  const [body, setBody] = useState('# Plan\n\nThe first line.\n\nThe last line.');
  const save = useMemo(() => ({ state: 'clean', title: '', unavailable: null, autosave: true, flush: async () => undefined, save: async () => undefined, cancel: () => undefined }), []);
  return <><RichBody save={{ ...save, body, liveBody: () => body, edit: (edits: { body?: string }) => { if (edits.body !== undefined) setBody(edits.body); } } as unknown as DocSaveHandle} /><pre data-testid="doc-body" hidden>{body}</pre></>;
}

function Page() {
  const [sent, setSent] = useState<string[]>([]);
  const [prose, setProse] = useState('Before. After.');
  const add = (text: string) => setSent((now) => [...now, text]);
  return (
    <div className="cv2-root" data-theme={asked.get('theme') ?? 'light'} data-shell={asked.get('shell') ?? 'desktop'} style={{ minHeight: '100vh', background: 'var(--pn-x-page-bg, var(--pn-paper))', color: 'var(--pn-ink)' }}>
      <main style={{ maxWidth: 640, margin: '0 auto', padding: '120px 12px 200px', display: 'grid', gap: 28 }}>
        <Chat onSent={add} />
        <div className="dk" style={{ height: 'auto' }}><Reply draft="sample" placeholder="Write to Worker" onSend={async (body) => add(body)} /></div>
        <ProseField value={prose} onChange={setProse} label="Notes" className="sk-input" rows={3} />
        <Doc />
        <ol data-testid="sent" style={{ font: '13px/1.5 var(--pn-ui)' }}>{sent.map((one, index) => <li key={index}>{one}</li>)}</ol>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Page />);
