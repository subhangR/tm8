/** WHAT STANDS THERE WHEN THERE IS NOTHING TO READ, or when what is there is not the newest. In words, with what can be done. */
import { useState, type ReactNode } from 'react';
import type { TalkRecording } from '@tm8/contract';
import { NothingHere } from '../panels/parts';
import type { Live } from '../reads';
import { readAt } from '../words';
import { useRoom } from './room';

/** As far back as anybody is asked about. */
export const QUIET = 'No conversation to read in the last 30 days.';

/** A link into a session that was deleted. */
export const NotThere = ({ open }: { open(): void }) => <NothingHere first="This session is not here any more." then="It was deleted, or it is in another Space." action={{ text: 'Show everybody', open }} />;

/** Null: there is something to read. `gone`: what a server says no to that knows these reads. */
export function unread({ data, failure, retry }: Live<unknown>, gone?: ReactNode): ReactNode {
  if (data !== null) return null;
  if (!failure) return <p className="ob-loading" role="status">Reading…</p>;
  if (failure.kind === 'unserved') return gone ?? <NothingHere first="This tm8 server does not write down yet what agents say to each other." then="It needs a newer version of tm8." />;
  if (failure.kind === 'refused') return <NothingHere first="You may not read this." then="It runs on somebody else’s own login, so only they can open it." />;
  return <NothingHere first="What agents said could not be read." then={`The server said: ${failure.text}`} action={{ text: 'Try again', open: retry }} />;
}

/** The newest read failed, so this is what was there before it. */
export function Older({ live, at }: { live: Live<unknown>; at: string }) {
  if (!live.failure) return null;
  return <p className="ob-stale" role="status">The newest read failed. This is from {readAt(at)}.<button type="button" className="pn-btn" onClick={live.retry}>Try again</button></p>;
}

/** Whether tm8 writes down what helpers say. Said when it does not, and with `always` to whoever may switch it, with what they have to know for that. */
export function Recording({ recording, always = false }: { recording: TalkRecording; always?: boolean }) {
  const { reads } = useRoom();
  const [mine, setMine] = useState(recording);
  const [state, setState] = useState<'still' | 'busy' | 'failed'>('still');
  // The newest of what the page read and what the switch answered.
  const { on, changedAt, mayChange } = (mine.changedAt ?? '') > (recording.changedAt ?? '') ? mine : recording;
  if (on && !(always && mayChange)) return null;
  const change = () => {
    setState('busy');
    reads.record(!on).then((answer) => { setMine(answer); setState('still'); }, () => setState('failed'));
  };
  const line = (
    <p className="tk-note">
      {on ? 'tm8 writes down what helpers say to each other.' : `tm8 does not write down what helpers say to each other${changedAt ? `. It was switched off ${readAt(changedAt)}` : ''}.`}{' '}
      {mayChange && <button type="button" className="ob-door" disabled={state === 'busy'} onClick={change}>{on ? 'Switch it off' : 'Switch it on'}</button>}
      {state === 'failed' && <b className="tk-lost"> It could not be switched.</b>}
    </p>
  );
  if (!always || !mayChange) return line;
  return (
    <div className="tk-recording">
      {line}
      <p className="tk-note">Whoever may open a session can read what is said in it, as with its terminal. Keys of tm8, Claude, OpenAI, GitHub and Slack are taken out, but a password in a sentence is not recognised. Switching it off keeps what was recorded before.</p>
    </div>
  );
}
