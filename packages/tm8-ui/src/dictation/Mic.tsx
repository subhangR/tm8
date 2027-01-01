/**
 * THE MICROPHONE OF A TEXT FIELD. Put it beside the field in a `dt-host`, and that field can be spoken to. This is all a page
 * loads: what listens, and what it shows, come with the first press.
 */
import { lazy, Suspense, useEffect, useId, useRef } from 'react';
import { useStore } from 'zustand';
import { placeIn, type Place } from './field';
import type { Asked } from './listen';
import { dictation } from './state';
import './dictation.css';

const Panel = lazy(() => import('./Panel'));

/** The key. Ctrl on every system, as the keys of the terminal are, because no browser has it and no field wants it. */
export const MIC_KEY = { code: 'Semicolon', shown: 'Ctrl+;' } as const;

/**
 * Every microphone on the page, for the keys. One listener, and there before those of a dialog around the field: a part is
 * ready before the whole. So Escape ends the speaking, and only the next one closes the dialog.
 */
const all = new Map<HTMLElement, () => void>();
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && !event.isComposing && dictation.getState().phase !== 'off') {
    event.preventDefault();
    event.stopImmediatePropagation();
    void import('./listen').then(({ close }) => close());
    return;
  }
  if (event.code !== MIC_KEY.code || !event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.repeat) return;
  for (const [button, press] of all) {
    const host = button.closest('.dt-host');
    if (!host?.contains(event.target as Node) || button.offsetParent === null) continue;
    event.preventDefault();
    event.stopPropagation();
    return press();
  }
}

export interface MicProps {
  /** For a field that is not a `<textarea>`: the element that is written in, and where the words go. */
  editor?: { element(): HTMLElement | null; place(): Place };
}

export function Mic({ editor }: MicProps) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const phase = useStore(dictation, (one) => (one.mic === id ? one.phase : 'off'));
  const on = phase === 'hearing' || phase === 'opening';

  const press = () => {
    const field = editor ? editor.element() : button.current?.closest('.dt-host')?.querySelector('textarea');
    if (!field) return;
    /* With a keyboard the cursor belongs in the field. On a phone that would push the screen keyboard over the page. */
    if (!field.contains(document.activeElement) && window.matchMedia?.('(pointer: fine)').matches) field.focus({ preventScroll: true });
    const asked: Asked = { mic: id, field, place: editor ? editor.place : () => placeIn(field as HTMLTextAreaElement) };
    void import('./listen').then((flow) => flow.press(asked), () => dictation.setState({ mic: id, phase: 'problem', problem: 'tm8 could not load this part. Reload the page.' }));
  };
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => {
    const at = button.current!;
    if (all.size === 0) window.addEventListener('keydown', onKey, true);
    all.set(at, () => latest.current());
    return () => { all.delete(at); if (all.size === 0) window.removeEventListener('keydown', onKey, true); };
  }, []);

  return (
    <>
      <button ref={button} type="button" className="dt-mic" data-dictation data-phase={phase} aria-pressed={on} aria-keyshortcuts="Control+;"
        aria-label={on ? 'Stop listening' : 'Speak instead of type'} title={on ? 'Stop (Esc)' : `Speak instead of type (${MIC_KEY.shown})`}
        /* The cursor stays in the field, so the words come where it is. */
        onMouseDown={(event) => event.preventDefault()} onClick={press} data-testid="mic">
        {on ? <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.6" fill="currentColor" /></svg>
          : <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true"><rect x="5.8" y="1.8" width="4.4" height="7.6" rx="2.2" /><path d="M3.4 7.4a4.6 4.6 0 0 0 9.2 0M8 12v2.2" /></svg>}
      </button>
      {phase === 'off' ? null : <Suspense fallback={null}><Panel button={button} /></Suspense>}
    </>
  );
}
