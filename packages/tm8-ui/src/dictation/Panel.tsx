/** WHAT THE MICROPHONE SAYS, in a small box at its field: that it listens, or what it needs first. */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { zoomOf } from '../kit/useMenuAnchor';
import { close, fetchFiles, openWords, speak, start, stop } from './listen';
import { FIRST_WORDS, keepWords, keptWords } from './own-words';
import { LANGUAGES, type Language } from './packs';
import { dictation } from './state';

/** The outermost root has the colours and the zoom, and nothing above it cuts the box off. */
function rootOf(at: HTMLElement): HTMLElement {
  let root: HTMLElement | null = null;
  for (let node: HTMLElement | null = at; node; node = node.parentElement) if (node.classList.contains('cv2-root')) root = node;
  return root ?? at.ownerDocument.body;
}

/** Above the field, at its right edge, and below it where there is no room. */
function usePlace(mic: HTMLElement | null, box: RefObject<HTMLElement | null>, root: HTMLElement | null): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' });
  useLayoutEffect(() => {
    const own = box.current;
    const field = mic?.closest<HTMLElement>('.dt-host');
    if (!own || !mic || !field || !root) return;
    const place = () => {
      const whole = field.getBoundingClientRect();
      /* A whole document is no place to stand beside. Its button is. */
      const at = whole.height > innerHeight / 3 ? mic.getBoundingClientRect() : whole;
      const size = own.getBoundingClientRect();
      const zoom = zoomOf(root);
      const gap = 8 * zoom;
      const left = Math.max(8, Math.min(at.right - size.width, innerWidth - size.width - 8));
      const above = at.top - gap - size.height;
      const top = above >= 8 ? above : Math.min(at.bottom + gap, innerHeight - size.height - 8);
      setStyle((was) => (was.left === left / zoom && was.top === top / zoom ? was : { left: left / zoom, top: top / zoom }));
    };
    place();
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    sizes?.observe(own);
    sizes?.observe(field);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { sizes?.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [mic, box, root]);
  return style;
}

const hold = (event: { preventDefault(): void }) => event.preventDefault();

function Speaks({ language }: { language: Language }) {
  return (
    <select className="dt-select" aria-label="The language you speak" value={language} onChange={(event) => void speak(event.target.value as Language)}>
      {Object.entries(LANGUAGES).map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}
    </select>
  );
}

function OwnWords({ onDone }: { onDone(): void }) {
  const [text, setText] = useState(keptWords);
  return (
    <>
      <strong>Your words</strong>
      <p>One on each line, as you write it. After a colon, what it is heard as.</p>
      <textarea className="dt-words" autoFocus rows={9} spellCheck={false} aria-label="Your words" value={text} onChange={(event) => setText(event.target.value)} />
      <p className="dt-row">
        <button type="button" className="dt-btn dt-btn--main" onClick={() => { keepWords(text); onDone(); }}>Save</button>
        <button type="button" className="dt-btn" onClick={onDone}>Cancel</button>
        <span className="dt-gap" />
        {text === FIRST_WORDS ? null : <button type="button" className="dt-link" onClick={() => setText(FIRST_WORDS)}>As at the start</button>}
      </p>
    </>
  );
}

export default function Panel({ button }: { button: RefObject<HTMLButtonElement | null> }) {
  const { phase, language, size, done, level, problem } = useStore(dictation);
  const box = useRef<HTMLDivElement>(null);
  const [at] = useState(() => button.current);
  const [root] = useState(() => (at ? rootOf(at) : null));
  const style = usePlace(at, box, root);

  /* A press elsewhere puts away what only tells something. What listens, or fetches, stays. */
  useEffect(() => {
    if (phase !== 'problem' && phase !== 'first' && phase !== 'ready') return;
    const away = (event: PointerEvent) => { const to = event.target as Node; if (!box.current?.contains(to) && !at?.contains(to)) close(); };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [phase, at]);

  if (!root) return null;
  const mine = <button type="button" className="dt-link" onClick={openWords}>Your words</button>;
  const says = phase === 'words' ? <OwnWords onDone={close} />
    : phase === 'first' ? (
      <>
        <strong>Speak instead of type</strong>
        <p>Your words are written here while you speak. All of it happens on this device: what you say is not sent to tm8 or to anyone else.</p>
        <p>For this, {size} MB are fetched once from Hugging Face and kept on the device.</p>
        <p className="dt-row">
          <button type="button" className="dt-btn dt-btn--main" onMouseDown={hold} onClick={fetchFiles} data-testid="mic-fetch">Fetch {size} MB</button>
          <button type="button" className="dt-btn" onMouseDown={hold} onClick={close}>Not now</button>
          <span className="dt-gap" /><Speaks language={language} />
        </p>
      </>
    ) : phase === 'fetching' ? (
      <>
        <p role="status">{done < 1 ? `Fetching, ${Math.round(done * size)} of ${size} MB` : 'Almost ready'}</p>
        <progress className="dt-bar" value={done} max={1} aria-label="Fetched" />
        <p className="dt-row"><button type="button" className="dt-btn" onMouseDown={hold} onClick={close}>Cancel</button></p>
      </>
    ) : phase === 'ready' ? (
      <>
        <strong role="status">It is ready</strong>
        <p>Press the microphone or Ctrl+; to speak, and again or Esc to stop. Nothing is sent by itself.</p>
        <p className="dt-row"><button type="button" className="dt-btn dt-btn--main" onMouseDown={hold} onClick={start} data-testid="mic-start">Start speaking</button><span className="dt-gap" />{mine}</p>
      </>
    ) : phase === 'problem' ? (
      <p className="dt-row dt-row--top"><span role="alert">{problem}</span><button type="button" className="dt-btn" onMouseDown={hold} onClick={close}>Close</button></p>
    ) : (
      <p className="dt-row">
        <span className="dt-loud" style={{ '--dt-level': phase === 'hearing' ? level : 0 } as CSSProperties} aria-hidden="true"><i /><i /><i /></span>
        <span role="status">{phase === 'opening' ? 'Opening the microphone' : phase === 'hearing' ? 'Listening' : 'Writing the last words'}</span>
        <span className="dt-gap" />
        {phase === 'hearing' ? <><Speaks language={language} />{mine}<button type="button" className="dt-btn" onMouseDown={hold} onClick={stop} data-testid="mic-stop">Stop</button></> : null}
      </p>
    );
  const wide = phase !== 'opening' && phase !== 'hearing' && phase !== 'ending';
  return createPortal(<div ref={box} className="dt-panel" data-dictation data-wide={wide || undefined} data-phase={phase} role="group" aria-label="Speak instead of type" style={style} data-testid="mic-panel">{says}</div>, root);
}
