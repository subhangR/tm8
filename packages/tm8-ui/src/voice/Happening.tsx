/** WHAT HAPPENS BEHIND THE TALK, live: what the decision model is asked and answers, what code makes of it, what the session gets and says. */
import { useEffect, useRef, useState } from 'react';
import { VOICE_SURE, type SpaceId, type VoiceDecider, type VoiceEvent, type VoiceHandover, type VoiceTalkState } from '@tm8/contract';
import { clockTime } from '../kit/time';
import { tellRoom, useRoomTalk } from './room-talk';

type Of<What extends VoiceEvent['what']> = Extract<VoiceEvent, { what: What }>;
type Decided = Of<'decided'>;

export const MODEL: Readonly<Record<VoiceDecider, string>> = { jev: 'Jev', gemini: 'Gemini Decision 2' };
const KIND = { task: 'A task', decision: 'A decision', question: 'An open question', talk: 'Small talk' } as const;
const THEN: Readonly<Record<Decided['then'][number], string>> = {
  card: 'made a card', unsure: 'no card, not sure enough', twice: 'no card, there is one or a task already', passing: 'no card, it is nothing for later', short: 'no card, too few words', called: 'sent to Claude at once', subject: 'the subject ended, so Claude’s turn', kept: 'kept for Claude’s next turn', nothing: 'nothing to do',
};
export const SENT: Readonly<Record<VoiceHandover, string>> = { called: 'tm8 was spoken to', work: 'something was said that needs it', subject: 'the subject ended', pause: 'nobody spoke for a while', time: 'it was time again', end: 'everybody has left' };
const HELD = { talk: 'only small talk since the last time', busy: 'Claude still works on the last one', nobody: 'no session is connected' } as const;
const FAILED: Readonly<Record<string, string>> = {
  key_refused: 'the key was refused', no_credit: 'the key’s account has no credit', rate_limited: 'too many questions for this key', timeout: 'it took too long', network: 'it could not be reached', overloaded: 'it has too much to do', server_error: 'an error on its side', no_key: 'there is no key', http_error: 'the request was refused',
};
const FILTERS = { all: 'Everything', model: 'Decision model', claude: 'Claude', cards: 'Cards' } as const;
type Filter = keyof typeof FILTERS;
const IN: Readonly<Record<Filter, readonly VoiceEvent['what'][] | null>> = { all: null, model: ['decided'], claude: ['sent', 'held', 'answered', 'trouble'], cards: ['card', 'pressed'] };

const percent = (n: number) => `${Math.round(n * 100)}%`;
const seconds = (ms: number) => `${(ms / 1_000).toFixed(ms < 10_000 ? 1 : 0)} s`;
/** A question costs a small part of a cent. */
const money = (usd: number) => (usd === 0 ? '$0' : usd < 0.01 ? `$${usd.toFixed(5)}` : `$${usd.toFixed(2)}`);

export function Happening({ spaceId }: { spaceId: SpaceId }) {
  const { now, problem } = useRoomTalk();
  const [filter, setFilter] = useState<Filter>('all');
  const list = useRef<HTMLOListElement>(null);
  /* It follows the newest line, except while somebody reads further up. */
  const follows = useRef(true);
  const shown = (now?.events ?? []).filter((one) => IN[filter]?.includes(one.what) ?? true);
  const newest = shown[shown.length - 1]?.id;
  useEffect(() => { const at = list.current; if (at && follows.current) at.scrollTop = at.scrollHeight; }, [newest]);
  if (!now) return null;
  return (
    <section className="vc-talk" aria-label="What is happening" data-testid="voice-happening">
      <Now now={now} />
      <div className="vc-row" role="group" aria-label="Show">
        {(Object.keys(FILTERS) as Filter[]).map((one) => <button key={one} type="button" className="vc-btn vc-pick" aria-pressed={filter === one} onClick={() => setFilter(one)}>{FILTERS[one]}</button>)}
      </div>
      {now.judges === false ? <p className="vc-says" role="status">No decision model is asked: {now.settings.decides ? `the Space has no key for ${MODEL[now.settings.decides]}` : 'the Space has no key for one'}. Add it in Settings, under the Space’s credentials.</p> : null}
      {problem ? <p className="vc-says" role="alert">{problem}</p> : null}
      {shown.length === 0 ? <p className="vc-quiet">{now.on ? 'Nothing yet. Say something.' : 'Let tm8 listen, and each step stands here, until the room is empty.'}</p> : null}
      <ol className="vc-events" ref={list} onScroll={({ currentTarget: at }) => { follows.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40; }}>
        {shown.map((one) => <li key={one.id} data-what={one.what} data-testid={`voice-event-${one.what}`}><time dateTime={one.at}>{/* Steps follow each other within a second or two. */ clockTime(one.at, { seconds: true })}</time><div><Line one={one} now={now} spaceId={spaceId} /></div></li>)}
      </ol>
    </section>
  );
}

/** One line on top: what it does this moment, and the sums. */
function Now({ now }: { now: VoiceTalkState }) {
  const { asked, failed, usd, wrong } = now.spent;
  const doing = now.waitsSince ? <>Claude is on it, <Since at={now.waitsSince} /></> : now.deciding > 0 ? 'Deciding' : now.on ? 'Listening' : 'Not listening';
  return (
    <div className="vc-now" data-busy={now.waitsSince !== null || now.deciding > 0 || undefined}>
      <strong role="status">{doing}</strong>
      <span>{now.unsent === 1 ? '1 sentence' : `${now.unsent} sentences`} not sent to Claude yet</span>
      <span>{asked === 1 ? '1 question' : `${asked} questions`} to the decision model, {money(usd)}{failed > 0 ? `, ${failed} without an answer` : ''}{wrong > 0 ? `, ${wrong} marked as wrong` : ''}</span>
    </div>
  );
}

function Since({ at }: { at: string }) {
  const [, tick] = useState(0);
  useEffect(() => { const each = setInterval(() => tick((n) => n + 1), 1_000); return () => clearInterval(each); }, []);
  return <>{Math.max(0, Math.round((Date.now() - Date.parse(at)) / 1_000))} s</>;
}

function Line({ one, now, spaceId }: { one: VoiceEvent; now: VoiceTalkState; spaceId: SpaceId }) {
  switch (one.what) {
    case 'heard': return <p><b>{one.name}{one.typed ? ' wrote' : ''}</b> {one.text}</p>;
    case 'decided': return <DecidedLine one={one} />;
    case 'sent': return (
      <>
        <p><b>To Claude</b> {one.lines === 1 ? '1 sentence' : `${one.lines} sentences`}, because {SENT[one.why]}</p>
        <details><summary>The message</summary><pre>{one.body}</pre>{now.session && now.session.status !== 'hidden' ? <a href={`#/s/${spaceId}/e/${now.session.id}`}>Open its session, with every step</a> : null}</details>
      </>
    );
    case 'held': return <p><b>Not sent to Claude</b> {HELD[one.because]}</p>;
    case 'answered': return <p><b>Claude</b> {one.text}{one.ms !== null ? <small> after {seconds(one.ms)}</small> : null}</p>;
    case 'card': return <p><b>Card</b> {one.title} <small>from {one.by === 'claude' ? 'Claude' : MODEL[one.by]}</small></p>;
    case 'pressed': return <p><b>{one.name}</b> pressed {one.end === 'done' ? 'Create' : 'No'}: {one.title}</p>;
    case 'trouble': return <p><b>Trouble</b> {one.text}</p>;
  }
}

function DecidedLine({ one }: { one: Decided }) {
  const { answer } = one;
  return (
    <>
      <p>
        <b>{MODEL[one.by]}</b> {answer ? <>{KIND[answer.kind]}, {percent(answer.sure)} sure: {one.then.map((then) => THEN[then]).join('; ')}</> : <>no answer: {FAILED[one.why ?? ''] ?? 'what it said was not understood'}</>} <small>{seconds(one.ms)}</small>
      </p>
      <details>
        <summary>Why</summary>
        <dl>
          <dt>Sentence</dt><dd>{one.text}</dd>
          {answer ? (
            <>
              <dt>For</dt><dd>{answer.forName ?? 'nobody was named'}</dd>
              <dt>Part of</dt><dd>{answer.taskTitle ?? 'no task that exists'}</dd>
              <dt>Said to tm8</dt><dd>{percent(answer.called)} ({percent(VOICE_SURE.called)} needed)</dd>
              <dt>Work for later</dt><dd>{percent(answer.lasting)} ({percent(VOICE_SURE.lasting)} needed for a card, and {percent(VOICE_SURE.card)} sure that it is a task)</dd>
              <dt>Subject ended</dt><dd>{percent(answer.closed)} ({percent(VOICE_SURE.closed)} needed)</dd>
            </>
          ) : null}
          <dt>Cost</dt><dd>{money(one.usd)}</dd>
        </dl>
      </details>
      {answer ? <button type="button" className="vc-link" aria-pressed={one.wrong} onClick={() => void tellRoom({ do: 'wrong', id: one.id, wrong: !one.wrong })} data-testid="voice-wrong">{one.wrong ? 'Marked as wrong. Take back' : 'This was wrong'}</button> : null}
    </>
  );
}
