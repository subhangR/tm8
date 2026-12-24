/**
 * ONE CONVERSATION, DRAWN: the two agents on top, a line down from each, and between them what was sent and what came back,
 * an arrow for every message, in order. At its end stands how it ended, and nothing else. A press on an arrow opens the
 * whole text in its place. Whoever wrote first stands on the left. Of a long one the middle is folded.
 */
import { useState } from 'react';
import { TALK_HEAD, type TalkMessage, type TalkPair, type TalkShort, type TalkSide } from '@tm8/contract';
import { absTime, clockTime, useNow } from '../../kit';
import { num } from '../number';
import { useMessage, useMiddle, useRoom } from './room';
import { waysOf } from './step-in';
import { StepIn } from './StepIn';
import { Text } from './Text';
import { arrival, ending, lineOf, modelOf, nameOf, type Who } from './words';

/** One of the two: who it is, and which model. */
function End({ side }: { side: TalkSide }) {
  const { me } = useRoom();
  const model = modelOf(side);
  return <span className="tk-end"><b>{nameOf(side, me)}</b>{model && <span className="tk-end__model"><span className="ob-sr">, </span>{model}</span>}</span>;
}

/** The arrow itself, with the time where it starts. The head is a drawing, so it keeps its shape at every width. */
function Shaft({ at }: { at: string }) {
  return (
    <span className="tk-shaft">
      <time dateTime={at}>{clockTime(at)}</time>
      <svg width="8" height="10" viewBox="0 0 8 10" aria-hidden="true"><path d="M1 1l6 4-6 4" /></svg>
    </span>
  );
}

/** One message: its words over an arrow from whoever wrote it. */
function Arrow({ pair, message, right }: { pair: TalkPair; message: TalkShort; right: boolean }) {
  const { me } = useRoom();
  const [open, setOpen] = useState(false);
  const [from, to] = right ? [pair.b, pair.a] : [pair.a, pair.b];
  const lost = message.arrived === 'no' || message.arrived === 'unknown';
  return (
    <li className="tk-arrow" data-right={right ? '' : undefined} data-lost={lost ? '' : undefined} data-open={open ? '' : undefined}>
      <button type="button" className="tk-arrow__press" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="ob-sr">{`${nameOf(from, me)} to ${nameOf(to, me)}: `}</span>
        <span className="tk-arrow__words">{message.words}</span>
        {!open && <Shaft at={message.at} />}
      </button>
      {open && <><Whole pair={pair} id={message.id} /><Shaft at={message.at} /></>}
    </li>
  );
}

/** The whole text of a message, in the place of the arrow it belongs to. */
function Whole({ pair, id }: { pair: TalkPair; id: string }) {
  const { message, failed, retry } = useMessage(pair.a.key, pair.b.key, id);
  if (failed) return <p className="tk-whole tk-note">It could not be read. <button type="button" className="ob-door" onClick={retry}>Try again</button></p>;
  if (!message) return <p className="tk-whole tk-note" role="status">Reading…</p>;
  return <WholeText message={message} />;
}
function WholeText({ message }: { message: TalkMessage }) {
  const lost = arrival(message);
  return (
    <div className="tk-whole">
      <Text message={message} />
      <p className="tk-note">{absTime(message.at)}{lost && <> <b className="tk-lost">{lost}</b></>}</p>
    </div>
  );
}

/** So many arrows at most, before the middle is folded. */
const ARROWS = 4;

/** `writable`: a person can step in at its end. */
export function Drawn({ pair, who, writable = false }: { pair: TalkPair; who: Who; writable?: boolean }) {
  const { me, reads } = useRoom();
  const [writes, setWrites] = useState(false);
  const canWrite = writable && reads.write !== undefined && waysOf(pair, who, me).length > 0;
  const now = useNow();
  const [open, setOpen] = useState(false);
  const { messages, count } = pair;
  // Of a long one the server sends the beginning and the end. What stood between them is asked for when somebody wants it.
  const gap = count - messages.length;
  const middle = useMiddle(pair.a.key, pair.b.key, open && gap > 0 ? messages[TALK_HEAD - 1]!.id : null, messages[TALK_HEAD]?.id ?? '');
  const all = gap > 0 && middle.messages
    ? [...messages.slice(0, TALK_HEAD), ...middle.messages.map((m): TalkShort => ({ ...m, from: m.from.key, words: lineOf(m) })), ...messages.slice(TALK_HEAD)]
    : messages;
  const whole = count <= ARROWS || (open && (gap === 0 || middle.messages !== null));
  const [head, tail] = whole ? [all, []] : [messages.slice(0, ARROWS / 2), messages.slice(-ARROWS / 2)];
  const arrow = (m: TalkShort) => <Arrow key={m.id} pair={pair} message={m} right={m.from === pair.b.key} />;
  const { tone, word, rest } = ending(pair, who, me, now);
  return (
    <article className="tk-drawn" aria-label={`${nameOf(pair.a, me)} and ${nameOf(pair.b, me)}`}>
      <header className="tk-drawn__two"><End side={pair.a} /><span className="ob-sr"> and </span><End side={pair.b} /></header>
      <ol className="tk-drawn__talk">
        {head.map(arrow)}
        {!whole && (
          <li className="tk-fold">
            <button type="button" className="tk-fold__press" disabled={open && !middle.failed} onClick={() => (middle.failed ? middle.retry() : setOpen(true))}>{middle.failed ? 'It could not be read. Try again' : open ? 'Reading…' : `${num(count - ARROWS)} more`}</button>
          </li>
        )}
        {tail.map(arrow)}
      </ol>
      <footer className="tk-drawn__end" data-tone={tone}>
        <p><b>{word}</b>{rest}</p>
        {canWrite && !writes && <button type="button" className="ob-door" onClick={() => setWrites(true)}>Write to them</button>}
        {canWrite && writes && <StepIn pair={pair} who={who} onClose={() => setWrites(false)} />}
      </footer>
    </article>
  );
}
