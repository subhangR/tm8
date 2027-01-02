/** THE ROOM THE PERSON IS IN: who is there, who speaks, and what they can do. The same at the foot of the bar, over a page, and on the page of the room. */
import { useEffect, useState } from 'react';
import type { Microphone } from './engine';
import { isMute } from './call';
import { Face, VoiceIcon, type Art } from './parts';
import { useRoomTalk } from './room-talk';
import { Listener, TalkInCard } from './TalkParts';
import { call, useCall, useRooms } from './voice';
import { standing, WHY } from './words';

const Press = ({ art, label, on, main, onPress, tag }: { art: Art; label: string; on?: boolean; main?: boolean; onPress(): void; tag: string }) => (
  <button type="button" className="vc-press" data-main={main || undefined} aria-pressed={on} aria-label={label} title={label} onClick={onPress} data-testid={tag}><VoiceIcon art={art} size={18} /></button>
);

/** Mute with the first press. After a refused microphone that press asks for it again. */
export function MicPress() {
  const now = useCall();
  const mute = isMute(now);
  const refused = now.mic === 'denied' || now.mic === 'none';
  return <Press art={mute ? 'micOff' : 'mic'} main={!mute} label={refused ? 'Ask for the microphone again' : mute ? 'Unmute' : 'Mute'} onPress={() => (refused ? call.askMic() : call.mute(!(now.muted || now.deaf)))} tag="voice-mic" />;
}

/** Which microphone. Only where there is a choice. */
function MicChoice() {
  const { mic, silent, muted, phase } = useCall();
  const [list, setList] = useState<{ all: readonly Microphone[]; now: string | null }>({ all: [], now: null });
  useEffect(() => {
    let gone = false;
    const look = () => void call.mics().then((next) => { if (!gone) setList(next); });
    look();
    const devices = navigator.mediaDevices as MediaDevices | undefined;
    devices?.addEventListener?.('devicechange', look);
    return () => { gone = true; devices?.removeEventListener?.('devicechange', look); };
  }, [mic, silent, muted, phase]);
  if (phase !== 'on' || list.all.length < 2) return null;
  return (
    <label className="vc-hears">Microphone
      <select value={list.now ?? ''} onChange={(event) => { const id = event.target.value; setList({ ...list, now: id }); void call.takeMic(id).then(() => call.mics()).then(setList); }} data-testid="voice-mic-choice">
        {list.all.some((one) => one.id === list.now) ? null : <option value="" disabled>Choose</option>}
        {list.all.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
      </select>
    </label>
  );
}

/** `whole`: on the page of the room, where the talk has a place of its own. */
export function VoiceCard({ onOpen, whole = false }: { onOpen?: (() => void) | undefined; whole?: boolean }) {
  const now = useCall();
  const { room, others, talking, me, hushed } = now;
  const written = useRoomTalk().now?.on === true;
  const told = useRooms(room?.spaceId ?? null);
  /* The name of this person is told by the server, as the others read it. */
  const mine = told?.get(room?.id ?? ('' as never))?.find((one) => one.memberId === me)?.name;
  if (!room) return now.problem ? <Trouble why={now.problem} /> : null;
  const says = standing(now);
  return (
    <section className="vc-card" aria-label={`Voice room ${room.title}`} data-testid="voice-card" data-phase={now.phase}>
      <header>
        <span className="vc-live" data-on={now.phase === 'on' || undefined}><VoiceIcon art="room" /></span>
        {onOpen ? <button type="button" className="vc-title" onClick={onOpen}>{room.title}</button> : <span className="vc-title">{room.title}</span>}
        {room.spaceName ? <small className="vc-where">in {room.spaceName}</small> : null}
      </header>
      <ul>
        {me ? <li><span className="vc-who"><Face id={me} name={mine ?? 'You'} talks={talking.has(me)} mute={isMute(now)} /><span>{mine ? <>{mine} <small>you</small></> : 'You'}</span></span></li> : null}
        {[...others].map(([id, one]) => {
          const silent = hushed.has(id);
          return (
            <li key={id} data-hushed={silent || undefined}>
              <span className="vc-who"><Face id={id} name={one.name} talks={talking.has(id) && !silent} mute={one.muted} /><span>{one.name}{silent ? <small> silenced</small> : null}</span></span>
              <button type="button" className="vc-hush" aria-pressed={silent} aria-label={silent ? `Hear ${one.name} again` : `Silence ${one.name} for me`} title={silent ? `Hear ${one.name} again` : `Silence ${one.name} for me`} onClick={() => call.hush(id, !silent)}><VoiceIcon art={silent ? 'earsOff' : 'ears'} /></button>
            </li>
          );
        })}
        {now.phase === 'on' && others.size === 0 ? <li className="vc-quiet">Nobody else is here yet.</li> : null}
      </ul>
      <Listener />
      {whole ? null : <TalkInCard spaceId={room.spaceId} onOpen={onOpen} />}
      <p className="vc-says" role="status">{says}{now.tapToHear ? <button type="button" onClick={() => call.hear()}>Turn the sound on</button> : null}</p>
      <MicChoice />
      <footer>
        <MicPress />
        <Press art={now.deaf ? 'earsOff' : 'ears'} on={now.deaf} label={now.deaf ? 'Hear the others again' : 'Hear nobody'} onPress={() => call.deafen(!now.deaf)} tag="voice-deaf" />
        <span className="vc-quiet">{written ? 'No sound is kept' : 'Not recorded'}</span>
        <Press art="leave" label="Leave the room" onPress={() => call.leave()} tag="voice-leave" />
      </footer>
    </section>
  );
}

const STAYS_MS = 12_000;
function Trouble({ why }: { why: keyof typeof WHY }) {
  useEffect(() => { const timer = setTimeout(() => call.leave(), STAYS_MS); return () => clearTimeout(timer); }, [why]);
  return <section className="vc-card vc-card--told" role="alert" data-testid="voice-problem"><p>{WHY[why]}</p><Press art="close" label="Dismiss" onPress={() => call.leave()} tag="voice-dismiss" /></section>;
}
