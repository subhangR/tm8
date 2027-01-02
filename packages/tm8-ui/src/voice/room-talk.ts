/** WHAT IS SAID IN THE ROOM THIS PERSON IS IN: read from the server, and their own words sent to it. One, as the call is one. */
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { VOICE_TALK_TOPIC, type VoiceTalkInput, type VoiceTalkState } from '@tm8/contract';
import type { Seam } from '../data/seam';
import type { Language } from '../dictation/packs';
import { dictation, keepLanguage } from '../dictation/state';
import { isMute, type CallActions } from './call';
import type { createEars, EarsPhase } from './ears';

const ALOUD = 'tm8.voice.aloud';
const kept = (): boolean => { try { return localStorage.getItem(ALOUD) === 'yes'; } catch { return false; } };

export interface RoomTalk {
  /** Null: not read yet, or not in a room. */
  now: VoiceTalkState | null;
  ears: EarsPhase;
  /** Answers are read aloud, on this device. */
  aloud: boolean;
  problem: string | null;
}
export const roomTalk = createStore<RoomTalk>(() => ({ now: null, ears: { is: 'off' }, aloud: kept(), problem: null }));
export const useRoomTalk = (): RoomTalk => useStore(roomTalk);

let port: Seam['voice'] | null = null;
let call: CallActions | null = null;
let ears: ReturnType<typeof createEars> | null = null;
let asked = 0;
let shown = 0;
/** What was there when the person came in is not read out to them. */
let spoken: Set<string> | null = null;

const why = (error: unknown) => String((error as { message?: string } | null)?.message ?? error);

/** Reads, or does something and reads what came of it. An answer that an older question gets late is dropped. */
export async function tellRoom(input?: VoiceTalkInput): Promise<void> {
  const room = call?.store.getState().room;
  if (!port || !room) return;
  const mine = ++asked;
  try {
    const now = await port.talk(room.id, input);
    if (mine < shown || call?.store.getState().room?.id !== room.id) return;
    shown = mine;
    roomTalk.setState({ now, problem: null });
    say(now);
    void listen();
  } catch (error) {
    if (call?.store.getState().room?.id === room.id && input) roomTalk.setState({ problem: why(error) });
  }
}

/** The ears are open while the room listens and the microphone is. */
async function listen(): Promise<void> {
  const state = call?.store.getState();
  const wants = roomTalk.getState().now?.on === true && state?.phase === 'on' && !isMute(state);
  const track = wants ? call!.sound() : null;
  if (!track) return ears?.stop();
  if (!ears) {
    const { createEars: make } = await import('./ears');
    ears ??= make({
      onSentence: (text, level) => void tellRoom({ do: 'say', text, level }),
      onPhase: (phase) => roomTalk.setState({ ears: phase }),
    });
    return listen();
  }
  await ears.start(track, dictation.getState().language, [...[...state!.others.values()].map((one) => one.name), 'tm8', ...(roomTalk.getState().now?.settings.wakeWords ?? [])]);
}
export const fetchEars = () => ears?.fetch();

/** The language this person speaks. It is the one of dictation too; a field that is listening goes over with it. */
export function speakIn(language: Language): void {
  if (['first', 'fetching', 'ready', 'opening', 'hearing'].includes(dictation.getState().phase)) return void import('../dictation/listen').then(({ speak }) => speak(language));
  keepLanguage(language);
  dictation.setState({ language });
}

function say(now: VoiceTalkState): void {
  const first = spoken === null;
  spoken ??= new Set();
  for (const one of now.said) {
    if (spoken.has(one.id)) continue;
    spoken.add(one.id);
    if (first || !roomTalk.getState().aloud || typeof speechSynthesis === 'undefined') continue;
    const words = new SpeechSynthesisUtterance(one.text.slice(0, 600));
    /* Without headphones the microphone hears it, and it would come back as something this person said. */
    words.onstart = () => ears?.hush(true);
    words.onend = words.onerror = () => { if (!speechSynthesis.pending) ears?.hush(false); };
    speechSynthesis.speak(words);
  }
}
export function setAloud(aloud: boolean): void {
  try { localStorage.setItem(ALOUD, aloud ? 'yes' : 'no'); } catch { /* It stands until the page is closed. */ }
  if (!aloud && typeof speechSynthesis !== 'undefined') { speechSynthesis.cancel(); ears?.hush(false); }
  roomTalk.setState({ aloud });
}

/** Follows the call. Gives back what ends it. */
export function followCall(of: CallActions, voice: NonNullable<Seam['voice']>): () => void {
  port = voice;
  call = of;
  let was: string | null = null;
  const over = () => { spoken = null; shown = asked; ears?.end(); roomTalk.setState({ now: null, problem: null }); };
  const look = () => {
    const { phase, room } = of.store.getState();
    const is = phase === 'on' && room ? room.id : null;
    /* A short break leaves everything as it is. */
    if (phase === 'again') return;
    if (is === was) return void (is && listen());
    was = is;
    over();
    /* The voice server tells ours a moment later that this person is in. */
    if (is) for (const wait of [0, 600, 2_000]) setTimeout(() => { if (was === is && !roomTalk.getState().now) void tellRoom(); }, wait);
  };
  const offs = [
    of.store.subscribe(look),
    of.onTold((topic) => { if (topic === VOICE_TALK_TOPIC) void tellRoom(); }),
    dictation.subscribe((now, before) => { if (now.language !== before.language) void listen(); }),
  ];
  return () => { for (const off of offs) off(); over(); port = null; };
}
