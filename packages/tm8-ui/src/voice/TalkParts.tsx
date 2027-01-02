/** WHAT COMES OF THE TALK: whether tm8 listens, what it answered, and the cards it proposes. Nothing is done before a press. */
import { useEffect, useRef, useState } from 'react';
import type { EntityId, SpaceId, VoiceCard as Card, VoiceLineState } from '@tm8/contract';
import { useStore } from 'zustand';
import { createdIdOf, newEntityInput } from '../authoring';
import { LANGUAGES, type Language } from '../dictation/packs';
import { dictation } from '../dictation/state';
import { Avatar } from '../kit/Avatar';
import { clockTime } from '../kit/time';
import { SENT } from './Happening';
import { fetchEars, speakIn, tellRoom, useRoomTalk } from './room-talk';
import { seamHere, useCall } from './voice';

/** tm8 among the people of the room, as soon as somebody let it in. */
export function Listener() {
  const { now, ears } = useRoomTalk();
  const call = useCall();
  const language = useStore(dictation, (one) => one.language);
  if (!now || call.phase !== 'on') return null;
  return (
    <div className="vc-listener" data-on={now.on || undefined} data-testid="voice-listener">
      <span className="vc-who"><Avatar actorId="tm8" provenance="agent" label="tm8" size={22} /><span>tm8 <small>{!now.on ? 'does not listen' : now.waits ? 'is on it' : 'writes down what is said'}</small></span></span>
      <button type="button" className="vc-btn" aria-pressed={now.on} title={now.on ? 'Stop writing down what is said, for everybody' : 'What is said is written down on each device. The text goes to tm8, and everybody here sees it.'} onClick={() => void tellRoom({ do: 'listen', on: !now.on })} data-testid="voice-listen">{now.on ? 'Stop' : 'Let it listen'}</button>
      {now.on ? (
        <label className="vc-hears">It hears you in
          <select value={language} title="The language you speak, for you alone. Dictation uses it too." onChange={(event) => speakIn(event.target.value as Language)} data-testid="voice-language">
            {Object.entries(LANGUAGES).map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      ) : null}
      {now.on && ears.is === 'first' ? <p className="vc-says">To write down {LANGUAGES[language].name}, tm8 needs {ears.size} MB once. <button type="button" onClick={fetchEars} data-testid="voice-fetch">Fetch them</button></p> : null}
      {now.on && ears.is === 'fetching' ? <p className="vc-says" role="status">Fetching: {Math.round(ears.done * 100)}%</p> : null}
      {now.on && ears.is === 'problem' ? <p className="vc-says" role="alert">{ears.why}</p> : null}
    </div>
  );
}

const NOT: Readonly<Record<Extract<VoiceLineState, { sent: false }>['because'], string>> = {
  deciding: 'Deciding whether Claude needs it', soon: 'Goes to Claude after a short silence', busy: 'Waits: Claude still works on the last one', later: 'Not sent. It goes along with the next message',
  talk: 'Not sent: small talk', nobody: 'Not sent: no session is connected', trouble: 'Not sent: the session could not be reached', long: 'Not sent: too much was said for one message',
};
/** Under each spoken line: whether Claude has it, since when and why, or why not. */
export function LineState({ state }: { state: VoiceLineState }) {
  return (
    <p className="vc-state" data-sent={state.sent || undefined} data-because={state.sent ? undefined : state.because} data-testid="voice-line-state">
      {state.sent ? <>Sent to Claude at {clockTime(state.at, { seconds: true })}, because {SENT[state.why]}</> : NOT[state.because]}
    </p>
  );
}

/** One proposal. The title can be changed in its place. */
export function Proposal({ card, spaceId }: { card: Card; spaceId: SpaceId }) {
  const [title, setTitle] = useState(card.title);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const at = box.current; if (at) { at.style.height = 'auto'; at.style.height = `${at.scrollHeight}px`; } }, [title]);
  const open = card.state === 'open';
  const create = async () => {
    const commands = seamHere()?.commands;
    const called = title.trim();
    if (!commands || !called || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      let entityId: EntityId | null = card.taskId;
      if (card.kind === 'add' && card.taskId) await commands.postMessage({ clientMutationId: `voice-${card.id}`, anchorIds: [card.taskId], body: called });
      else {
        const about = [card.text, card.forName && !card.forId ? `For: ${card.forName}` : '', card.from ? `Said in a voice room. ${card.from}` : 'From a voice room.'].filter(Boolean).join('\n\n');
        entityId = createdIdOf(await commands.createEntity({ ...newEntityInput(spaceId, 'task', called, null, { description: about }), clientMutationId: `voice-${card.id}` }));
        if (entityId && card.forId) await commands.createEdge({ clientMutationId: `voice-${card.id}-for`, srcId: entityId, dstId: card.forId, type: 'assigned_to' }).catch(() => undefined);
      }
      await tellRoom({ do: 'card', id: card.id, end: 'done', entityId });
    } catch (error) { setProblem(String((error as { message?: string } | null)?.message ?? error)); setBusy(false); }
  };
  return (
    <article className="vc-proposal" data-state={card.state} data-testid="voice-proposal">
      <p className="vc-quiet">{card.kind === 'add' ? <>Add to “{card.taskTitle}”</> : 'New task'}{card.forName ? `, for ${card.forName}` : ''}</p>
      {open ? <textarea ref={box} rows={1} value={title} maxLength={240} aria-label={card.kind === 'add' ? 'What to add' : 'Title of the task'} onChange={(event) => setTitle(event.target.value)} /> : <p className="vc-proposal__title">{card.title}</p>}
      {card.text ? <p>{card.text}</p> : null}
      {card.from && card.from.replace(/^[^:]*: /, '') !== title ? <p className="vc-quiet">{card.from}</p> : null}
      {problem ? <p className="vc-says" role="alert">{problem}</p> : null}
      {open ? (
        <p className="vc-row">
          <button type="button" className="vc-btn vc-btn--main" disabled={busy || !title.trim()} onClick={() => void create()} data-testid="voice-create">{card.kind === 'add' ? 'Add' : 'Create'}</button>
          <button type="button" className="vc-btn" disabled={busy} onClick={() => void tellRoom({ do: 'card', id: card.id, end: 'no' })} data-testid="voice-no">No</button>
        </p>
      ) : <p className="vc-quiet">{card.state === 'done' ? `Created by ${card.endedBy}` : `Not wanted by ${card.endedBy}`}</p>}
    </article>
  );
}

/** In the small card: the last answer, and the newest proposal. The rest is on the page of the room. */
export function TalkInCard({ spaceId, onOpen }: { spaceId: SpaceId; onOpen?: (() => void) | undefined }) {
  const { now, problem } = useRoomTalk();
  if (!now) return null;
  const last = now.said[now.said.length - 1];
  const open = now.cards.filter((card) => card.state === 'open');
  const newest = open[open.length - 1];
  const more = open.length - 1 + now.others;
  const heard = now.lines[now.lines.length - 1];
  return (
    <>
      {heard ? <div className="vc-heard"><p>{heard.name}: {heard.text}</p><LineState state={heard.state} /></div> : null}
      {last ? <p className="vc-answer" data-testid="voice-answer">{last.text}</p> : null}
      {newest ? <Proposal key={newest.id} card={newest} spaceId={spaceId} /> : null}
      {problem ? <p className="vc-says" role="alert">{problem}</p> : null}
      {now.on || open.length > 0 ? (
        <p className="vc-row">
          {now.on ? <button type="button" className="vc-btn" disabled={!now.session} title={now.session ? 'tm8 looks at the last minutes and proposes tasks' : 'Connect a session first, on the page of the room'} onClick={() => void tellRoom({ do: 'catch' })} data-testid="voice-catch">Catch that</button> : null}
          {onOpen ? <button type="button" className="vc-link" onClick={onOpen} data-testid="voice-open">{more > 0 ? `${more} more, and the talk` : now.session ? 'Show the talk' : 'Show the talk and connect Claude'}</button> : null}
        </p>
      ) : null}
    </>
  );
}
