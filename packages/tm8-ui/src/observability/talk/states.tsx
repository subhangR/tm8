/** WHAT STANDS THERE WHEN THERE IS NOTHING TO READ, or when what is there is not the newest. In words, with what can be done. */
import { useState, type ReactNode } from 'react';
import type { TalkRecording } from '@tm8/contract';
import { NothingHere } from '../panels/parts';
import type { Live } from '../reads';
import { readAt } from '../words';
import { useRoom } from './room';

/** Null: there is something to read. */
export function unread({ data, failure, retry }: Live<unknown>): ReactNode {
  if (data !== null) return null;
  if (!failure) return <p className="ob-loading" role="status">Reading…</p>;
  if (failure.kind === 'unserved') return <NothingHere first="This tm8 server does not write down yet what agents say to each other." then="It needs a newer version of tm8." />;
  if (failure.kind === 'refused') return <NothingHere first="You may not read this." then="It runs on somebody else’s own login, so only they can open it." />;
  return <NothingHere first="What agents said could not be read." then={`The server said: ${failure.text}`} action={{ text: 'Try again', open: retry }} />;
}

/** The newest read failed, so this is what was there before it. */
export function Older({ live, at }: { live: Live<unknown>; at: string }) {
  if (!live.failure) return null;
  return <p className="ob-stale" role="status">The newest read failed. This is from {readAt(at)}.<button type="button" className="pn-btn" onClick={live.retry}>Try again</button></p>;
}

/** Whether tm8 writes down what helpers say. Said when it does not, and to whoever may switch it. */
export function Recording({ recording, always = false }: { recording: TalkRecording; always?: boolean }) {
  const { reads } = useRoom();
  const [now, setNow] = useState(recording);
  const [state, setState] = useState<'still' | 'busy' | 'failed'>('still');
  const on = now.changedAt === recording.changedAt ? recording.on : now.on;
  if (on && !(always && recording.mayChange)) return null;
  const change = () => {
    setState('busy');
    reads.record(!on).then((answer) => { setNow(answer); setState('still'); }, () => setState('failed'));
  };
  return (
    <p className="tk-note tk-recording">
      {on ? 'tm8 writes down what helpers say to each other.' : `tm8 does not write down what helpers say to each other${recording.changedAt ? `. It was switched off ${readAt(recording.changedAt)}` : ''}.`}{' '}
      {recording.mayChange && <button type="button" className="ob-door" disabled={state === 'busy'} onClick={change}>{on ? 'Switch it off' : 'Switch it on'}</button>}
      {state === 'failed' && <b className="tk-lost"> It could not be switched.</b>}
    </p>
  );
}
