/**
 * ONE CONVERSATION, DRAWN: the two agents on top, a line down from each, and between them what was sent and what came back,
 * an arrow for every message, in order. At its end stands how it ended, and nothing else. A press on an arrow opens the
 * whole text in its place. Whoever wrote first stands on the left. Of a long one the middle is folded.
 */
import { useState, type ReactNode } from 'react';
import { TALK_HEAD, type TalkPair, type TalkShort, type TalkSide } from '@tm8/contract';
import { absTime, clockTime, useNow } from '../../kit';
import { num } from '../number';
import { useMessage, useMiddle } from './room';
import { Text } from './Text';
import { arrival, ending, modelOf, wordsIn, type Names, type Who } from './words';

/** One of the two: who it is, and which model. */
function End({ side, name }: { side: TalkSide; name: string }) {
  const model = modelOf(side);
  return <span className="tk-end"><b>{name}</b>{model && <span className="tk-end__model"><span className="ob-sr">, </span>{model}</span>}</span>;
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
function Arrow({ pair, message, right, names }: { pair: TalkPair; message: TalkShort; right: boolean; names: Names }) {
  const [open, setOpen] = useState(false);
  const [from, to] = right ? [pair.b, pair.a] : [pair.a, pair.b];
  const lost = message.arrived === 'no' || message.arrived === 'unknown';
  return (
    <li className="tk-arrow" data-right={right ? '' : undefined} data-lost={lost ? '' : undefined} data-open={open ? '' : undefined}>
      <button type="button" className="tk-arrow__press" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="ob-sr">{`${names(from)} to ${names(to)}: `}</span>
        <span className="tk-arrow__words">{message.words}</span>
        {!open && <Shaft at={message.at} />}
      </button>
      {open && <><Whole pair={pair} short={message} /><Shaft at={message.at} /></>}
    </li>
  );
}

/** The whole text of a message, in the place of the arrow it belongs to. */
function Whole({ pair, short }: { pair: TalkPair; short: TalkShort }) {
  const { message, failed, retry } = useMessage(pair.a.key, pair.b.key, short.id);
  if (failed) return <p className="tk-whole tk-note">It could not be read. <button type="button" className="ob-door" onClick={retry}>Try again</button></p>;
  if (!message) return <p className="tk-whole tk-note" role="status">Reading…</p>;
  const lost = arrival(message);
  return (
    <div className="tk-whole">
      <Text message={message} line={short.words} />
      <p className="tk-note">{absTime(message.at)}{lost && <> <b className="tk-lost">{lost}</b></>}</p>
    </div>
  );
}

/** So many arrows at its beginning and at its end, before the middle is folded. */
const SHOWN = 2;
/** Its messages, each with its place in it. Of a long one the server sends the beginning and the end. */
const placed = ({ messages, count }: TalkPair) => messages.map((m, i) => [i < TALK_HEAD || count === messages.length ? i : count - messages.length + i, m] as const);

export function Drawn({ pair, who, names }: { pair: TalkPair; who: Who; names: Names }) {
  const now = useNow();
  const { count } = pair;
  const [open, setOpen] = useState(false);
  /*
   * WHAT IS KNOWN OF IT, by its place. It only grows at its end, so what stands there once stays: everything from `tail` on, however
   * much is said, and the middle once somebody has unfolded it. Null: it is not there any more.
   */
  const [known, know] = useState(() => ({ pair, all: new Map<number, TalkShort | null>(placed(pair)), tail: count - SHOWN }));
  if (known.pair !== pair) know({ ...known, pair, all: new Map([...known.all, ...placed(pair)]) });
  const { all, tail } = known;

  // The first messages that are not known, between two that are. They are asked for when somebody wants to see them.
  let gap = 0; while (gap < count && all.has(gap)) gap++;
  let after = gap; while (after < count && !all.has(after)) after++;
  let before = gap - 1; while (before > 0 && !all.get(before)) before--;
  const middle = useMiddle(pair.a.key, pair.b.key, open && gap < count ? all.get(before)!.id : null, all.get(after)?.id ?? '');
  if (open && gap < count && middle.messages) {
    const read = middle.messages;
    know({ ...known, all: new Map([...all, ...Array.from({ length: after - gap }, (_, i) => [gap + i, read[i] ? { ...read[i], from: read[i].from.key, words: wordsIn(read[i]) } : null] as const)]) });
  }

  const lines: ReactNode[] = []; let folded = 0;
  for (let i = 0; i <= count; i++) {
    const m = all.get(i);
    if (i < count && (m === undefined || (m && !open && i >= SHOWN && i < tail))) { folded++; continue; }
    if (folded > 0) {
      lines.push(
        <li key={`fold ${i}`} className="tk-fold">
          <button type="button" className="tk-fold__press" disabled={open && !middle.failed} onClick={() => (middle.failed ? middle.retry() : setOpen(true))}>{middle.failed ? 'It could not be read. Try again' : open ? 'Reading…' : `${num(folded)} more`}</button>
        </li>,
      );
      folded = 0;
    }
    if (m) lines.push(<Arrow key={m.id} pair={pair} message={m} right={m.from === pair.b.key} names={names} />);
  }
  const { tone, word, rest } = ending(pair, who, names, now);
  return (
    <article className="tk-drawn" aria-label={`${names(pair.a)} and ${names(pair.b)}`}>
      <header className="tk-drawn__two"><End side={pair.a} name={names(pair.a)} /><span className="ob-sr"> and </span><End side={pair.b} name={names(pair.b)} /></header>
      <ol className="tk-drawn__talk">{lines}</ol>
      <p className="tk-drawn__end" data-tone={tone}><b>{word}</b>{rest}</p>
    </article>
  );
}
