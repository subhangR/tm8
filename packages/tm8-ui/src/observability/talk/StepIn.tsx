/** A BOX TO WRITE IN, under a conversation, when somebody asks for it: to one of the two or to both (`step-in.ts` says which way). */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { TalkPair } from '@tm8/contract';
import type { Written } from './port';
import { useRoom } from './room';
import { waysOf } from './step-in';
import { shortName, type Who } from './words';

export function StepIn({ pair, who, onClose }: { pair: TalkPair; who: Who; onClose(): void }) {
  const { reads, me } = useRoom();
  const ways = useMemo(() => waysOf(pair, who, me), [pair, who, me]);
  // Whoever wrote last is the one a person wants to answer.
  const last = shortName(pair.messages.at(-1)!.from === pair.a.key ? pair.a : pair.b, me);
  const [picked, pick] = useState(() => Math.max(0, ways.findIndex((w) => w.label === last)));
  const [text, setText] = useState('');
  const [state, setState] = useState<'writing' | 'sending' | { sent: Written } | { failed: string }>('writing');
  const field = useRef<HTMLTextAreaElement>(null);
  const name = useId();
  useEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
  const way = ways[picked];
  const words = text.trim();
  if (!way || !reads.write) return null;

  const send = async () => {
    if (!words || state === 'sending') return;
    setState('sending');
    try {
      const answers = await Promise.all(way.posts.map((p) => reads.write!(p.sessionId, `${p.before}${words}`)));
      setState({ sent: answers.find((a) => a.state === 'kept') ?? { state: 'on_its_way' } });
      setText('');
    } catch (error) {
      setState({ failed: error instanceof Error ? error.message : String(error) });
    }
  };
  return (
    <form className="tk-write" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {ways.length > 1 && (
        <fieldset className="tk-write__to">
          <legend className="ob-sr">Write to</legend>
          {ways.map((w, i) => <label key={w.label} data-on={i === picked ? '' : undefined}><input type="radio" className="ob-sr" name={name} checked={i === picked} onChange={() => pick(i)} />{w.label}</label>)}
        </fieldset>
      )}
      <textarea ref={field} className="tk-write__words" aria-label="Your words" rows={3} value={text} onChange={(e) => { setText(e.target.value); if (state !== 'sending') setState('writing'); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } if (e.key === 'Escape' && !text) { e.stopPropagation(); onClose(); } }} />
      <div className="tk-write__keys">
        <button type="submit" className="pn-btn pn-btn--primary" disabled={!words || state === 'sending'}>{state === 'sending' ? 'Sending…' : way.send}</button>
        <button type="button" className="pn-btn" onClick={onClose}>Close</button>
      </div>
      <p className="tk-note" role="status">
        {typeof state === 'object' && ('failed' in state ? <b className="tk-lost">It was not sent. {state.failed}</b>
          : state.sent.state === 'on_its_way' ? 'Sent. It is read at the next step.' : `tm8 keeps your words, but they were not delivered.${state.sent.why ? ` ${state.sent.why}` : ''}`)}
      </p>
    </form>
  );
}
