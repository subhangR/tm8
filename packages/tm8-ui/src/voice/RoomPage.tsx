/** A VOICE ROOM, WHOLE: who is in it, the talk as it was written down, what tm8 answered and proposed, and who answers. Nobody is put in by opening it. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { EntityId, SpaceId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { Mic } from '../dictation';
import { clockTime } from '../kit/time';
import { Behind } from './Behind';
import { Happening } from './Happening';
import { Face, VoiceIcon } from './parts';
import { tellRoom, useRoomTalk } from './room-talk';
import { LineState, Proposal } from './TalkParts';
import { call, useCall, useRooms } from './voice';
import { VoiceCard } from './VoiceCard';
import { WHY } from './words';
import './voice.css';

export function RoomPage({ seam, spaceId, id, name }: { seam: Seam; spaceId: SpaceId; id: EntityId; name: string }) {
  const now = useCall();
  const rooms = useRooms(spaceId);
  const there = rooms?.get(id) ?? [];
  const { voice } = seam;
  const inside = now.room?.id === id;
  return (
    <div className="vc vc-page" data-testid="voice-page">
      <h1><VoiceIcon art="room" size={22} />{name}</h1>
      {inside ? <div className="vc-inside"><VoiceCard whole /><Left spaceId={spaceId} /><Behind seam={seam} spaceId={spaceId} name={name} /></div> : rooms && voice ? (
        <>
          {there.length > 0 ? <ul className="vc-there-list">{there.map((one) => <li key={one.memberId}><Face id={one.memberId} name={one.name} />{one.name}</li>)}</ul> : <p className="vc-quiet">Nobody is in this room.</p>}
          <button type="button" className="vc-join" onClick={() => call.join({ id, title: name, spaceId }, () => voice.pass(id))} data-testid="voice-join">Join and talk</button>
          <p className="vc-quiet">{now.room ? `You are in ${now.room.title}. Joining leaves it. ` : ''}Your browser asks for the microphone. No sound is recorded.</p>
        </>
      ) : <p className="vc-quiet">{WHY.unset}</p>}
    </div>
  );
}

/** The talk, or what happens behind it. */
function Left({ spaceId }: { spaceId: SpaceId }) {
  const [tab, setTab] = useState<'talk' | 'happening'>('talk');
  return (
    <div className="vc-left">
      <div className="vc-row" role="tablist" aria-label="Show">
        <button type="button" role="tab" className="vc-btn vc-pick" aria-selected={tab === 'talk'} onClick={() => setTab('talk')}>The talk</button>
        <button type="button" role="tab" className="vc-btn vc-pick" aria-selected={tab === 'happening'} onClick={() => setTab('happening')} data-testid="voice-tab-happening">What is happening</button>
      </div>
      {tab === 'talk' ? <Talk spaceId={spaceId} /> : <Happening spaceId={spaceId} />}
    </div>
  );
}

function Talk({ spaceId }: { spaceId: SpaceId }) {
  const { now, problem } = useRoomTalk();
  const [words, setWords] = useState('');
  const end = useRef<HTMLLIElement>(null);
  const count = (now?.lines.length ?? 0) + (now?.said.length ?? 0) + (now?.cards.length ?? 0);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }); }, [count]);
  if (!now) return null;
  const all = [
    ...now.lines.map((line) => ({ key: line.id, at: line.at, name: line.name, id: line.memberId as string, text: line.text, bot: false, state: line.state })),
    ...now.said.map((one) => ({ key: one.id, at: one.at, name: 'tm8', id: 'tm8', text: one.text, bot: true, state: null })),
  ].sort((a, b) => (a.at < b.at ? -1 : 1));
  const send = (event: FormEvent) => {
    event.preventDefault();
    const text = words.trim();
    if (!text) return;
    setWords('');
    void tellRoom({ do: 'say', text, level: 1, typed: true });
  };
  return (
    <section className="vc-talk" aria-label="The talk">
      {all.length === 0 ? <p className="vc-quiet">{now.on ? 'What is said stands here in a moment.' : 'Nothing is written down. Let tm8 listen, and the talk stands here for those in the room, until it is empty.'}</p> : null}
      <ol className="vc-lines" data-testid="voice-lines">
        {all.map((line) => <li key={line.key} data-bot={line.bot || undefined}><span className="vc-lines__who">{line.name} <small>{clockTime(line.at)}</small></span><p>{line.text}</p>{line.state ? <LineState state={line.state} /> : null}</li>)}
        <li ref={end} className="vc-lines__end" aria-hidden="true" />
      </ol>
      {now.waits ? <p className="vc-quiet" role="status">tm8 is on it.</p> : null}
      {now.cards.length > 0 ? <div className="vc-proposals">{[...now.cards].reverse().map((card) => <Proposal key={card.id} card={card} spaceId={spaceId} />)}</div> : null}
      {now.others > 0 ? <p className="vc-quiet">{now.others === 1 ? 'One more card is shown to somebody else.' : `${now.others} more cards are shown to others.`}</p> : null}
      {problem ? <p className="vc-says" role="alert">{problem}</p> : null}
      <form className="vc-write" onSubmit={send}>
        <div className="dt-host dt-line"><textarea rows={1} value={words} maxLength={1000} disabled={!now.session} placeholder={now.session ? 'Write to tm8' : 'Connect a session to write to tm8'} aria-label="Write to tm8" onChange={(event) => setWords(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) send(event); }} />
        {now.session ? <Mic /> : null}</div>
        <button type="submit" className="vc-btn vc-btn--main" disabled={!now.session || !words.trim()}>Send</button>
      </form>
    </section>
  );
}
