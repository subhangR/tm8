/**
 * THE CALL OF THIS PAGE. There is one, and it stands above the pages, so a voice goes on while the person goes to another
 * page or another Space. What is here is what they chose and what is shown; the sound is behind `Engine`.
 *
 * Its rules. Nobody is put into a room: each goes in by a press of their own, and one is in one room at a time. The
 * microphone is asked for by that press and not before, and it is let go on mute, on leaving, and while dictation has it.
 * Who refuses it can still listen, and everybody sees them there. Nothing is recorded.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { EntityId, SpaceId, VoiceTokenGrant } from '@tm8/contract';
import type { Engine, Heard, Line, Microphone, Other, Way } from './engine';

/** `spaceName`: where it was joined from a list that knows it. */
export interface RoomRef { id: EntityId; title: string; spaceId: SpaceId; spaceName?: string | undefined }

export interface Call {
  /** `again`: the connection broke and is tried again. The person is still in the room as far as they are concerned. */
  phase: 'off' | 'joining' | 'on' | 'again';
  room: RoomRef | null;
  /** This person, as the others see them: known once they are in. */
  me: string | null;
  /** `asking`: the browser asks now. `denied`: it may not. `none`: there is none, or something else has it. */
  mic: 'on' | 'asking' | 'denied' | 'none';
  /** It is open, and no sound has come out of it. */
  silent: boolean;
  /** How their sound gets to the voice server. */
  way: Way;
  /** Their own choice. It stays from room to room. */
  muted: boolean;
  /** Hears nobody, and then nobody hears them. */
  deaf: boolean;
  /** Dictation has the microphone. The room does not hear what is said to it. */
  lent: boolean;
  others: ReadonlyMap<string, Other>;
  talking: ReadonlySet<string>;
  /** Silenced by this person, for this person. Nobody is told. */
  hushed: ReadonlySet<string>;
  tapToHear: boolean;
  /** Why they are not in a room although they wanted to be. `unset`: this server has no voice. `gone`: no such room for them. `blocked`: their network lets no sound through. */
  problem: 'failed' | 'unset' | 'gone' | 'blocked' | 'out' | 'elsewhere' | null;
}

const OUT = { phase: 'off', room: null, me: null, mic: 'on', silent: false, way: 'good', others: new Map<string, Other>(), talking: new Set<string>(), tapToHear: false } as const satisfies Partial<Call>;
/** How long until a lost connection is tried again. After the last one it is given up. */
export const AGAIN_MS = [500, 2_000, 5_000, 10_000] as const;

/** Whether the others cannot hear this person now. */
export const isMute = (call: Call): boolean => call.muted || call.deaf || call.lent || call.mic !== 'on';

export interface CallActions {
  store: StoreApi<Call>;
  /** `pass` is asked again when a lost connection is tried again: one is good for a minute. */
  join(room: RoomRef, pass: () => Promise<VoiceTokenGrant>): void;
  leave(): void;
  mute(on: boolean): void;
  deafen(on: boolean): void;
  hush(id: string, on: boolean): void;
  /** After a no: asks the browser once more. */
  askMic(): void;
  hear(): void;
  mics(): Promise<{ all: readonly Microphone[]; now: string | null }>;
  takeMic(id: string): Promise<void>;
  lend(on: boolean): void;
  /** Their own microphone, while it is open. */
  sound(): MediaStreamTrack | null;
  /** Calls back when the server told this room something. */
  onTold(hear: (topic: string) => void): () => void;
}

export function createCall(engine: () => Promise<Engine>): CallActions {
  const store = createStore<Call>(() => ({ ...OUT, muted: false, deaf: false, lent: false, hushed: new Set(), problem: null }));
  const now = store.getState;
  const set = store.setState;
  let line: Line | null = null;
  /** Goes up with every coming and going. What an older one started is dropped when it arrives. */
  let turn = 0;
  let tries = 0;
  let again: ReturnType<typeof setTimeout> | undefined;
  /** The line whose browser question is open. A question that nobody answers must not hold up the next line. */
  let asking: Line | null = null;
  const hearers = new Set<(topic: string) => void>();

  const drop = () => { turn += 1; clearTimeout(again); line?.leave(); line = null; };
  const end = (problem: Call['problem']) => { drop(); set({ ...OUT, problem }); };
  const wanted = () => !now().muted && !now().deaf && !now().lent;

  /** The browser is asked one thing at a time. What was chosen meanwhile is done after. */
  const tune = () => {
    const mine = line;
    const at = turn;
    if (!mine || asking === mine) return;
    const open = wanted();
    if (open && (now().mic === 'denied' || now().mic === 'none')) return;
    asking = mine;
    if (open) set({ mic: 'asking' });
    void mine.mic(open).then((mic) => {
      if (asking === mine) asking = null;
      if (at !== turn) return;
      if (open) set({ mic });
      if (wanted() !== open) tune();
    });
  };

  const lost = (room: RoomRef, pass: () => Promise<VoiceTokenGrant>) => {
    const wait = AGAIN_MS[tries];
    if (wait === undefined) return end('failed');
    tries += 1;
    drop();
    set({ phase: 'again', others: OUT.others, talking: OUT.talking });
    const at = turn;
    again = setTimeout(() => void connect(room, pass, at), wait);
  };

  async function connect(room: RoomRef, pass: () => Promise<VoiceTokenGrant>, at: number): Promise<void> {
    const mine = () => at === turn;
    const heard: Heard = {
      others: (others) => { if (mine()) set({ others }); },
      talking: (talking) => { if (mine()) set({ talking }); },
      dropped: () => { if (mine()) set({ phase: 'again', talking: OUT.talking }); },
      back: () => { if (mine()) set({ phase: 'on' }); },
      ended: (why) => { if (mine()) { if (why === 'lost') lost(room, pass); else end(why); } },
      tapToHear: (tapToHear) => { if (mine()) set({ tapToHear }); },
      silent: (silent) => { if (mine()) set({ silent }); },
      way: (way) => { if (mine() && way !== now().way) set({ way }); },
      told: (topic) => { if (mine()) for (const hear of hearers) hear(topic); },
    };
    try {
      const [grant, carries] = await Promise.all([pass(), engine()]);
      if (!mine()) return;
      const got = await carries.connect(grant, heard);
      if (!mine()) return got.leave();
      line = got;
      tries = 0;
      for (const id of now().hushed) got.hush(id, true);
      if (now().deaf) got.deaf(true);
      set({ phase: 'on', me: grant.identity, problem: null });
      if (wanted()) tune();
    } catch (error) {
      if (!mine()) return;
      const code = (error as { code?: unknown } | null)?.code;
      if (code === 'not_implemented') end('unset');
      else if (code === 'no_sound') end('blocked');
      else if (code === 'not_found' || code === 'forbidden') end('gone');
      else lost(room, pass);
    }
  }

  return {
    store,
    join(room, pass) {
      if (now().room?.id === room.id && now().phase !== 'off') return;
      /* A no to the microphone holds from room to room. Who comes in from outside is asked. */
      const mic = now().phase === 'off' || now().mic === 'asking' ? 'on' : now().mic;
      drop();
      tries = 0;
      set({ ...OUT, mic, phase: 'joining', room, problem: null });
      void connect(room, pass, turn);
    },
    leave() { if (now().phase !== 'off' || now().problem) end(null); },
    mute(muted) {
      /* To speak again is to hear again. */
      if (!muted && now().deaf) line?.deaf(false);
      set(muted ? { muted } : { muted, deaf: false });
      tune();
    },
    deafen(deaf) { line?.deaf(deaf); set({ deaf }); tune(); },
    hush(id, on) {
      const hushed = new Set(now().hushed);
      if (on) hushed.add(id); else hushed.delete(id);
      line?.hush(id, on);
      set({ hushed });
    },
    askMic() {
      if (now().deaf) line?.deaf(false);
      set({ mic: 'on', muted: false, deaf: false });
      tune();
    },
    hear() { line?.hear(); },
    mics: async () => (await line?.mics()) ?? { all: [], now: null },
    async takeMic(id) {
      const mine = line;
      if (!mine) return;
      const mic = await mine.take(id);
      if (mine !== line) return;
      /* While the room does not hear them, the chosen one waits for its turn. */
      if (mic === 'on' && now().mic !== 'on') set({ mic: 'on' });
      else set({ mic });
      tune();
    },
    sound: () => line?.sound() ?? null,
    onTold(hear) { hearers.add(hear); return () => { hearers.delete(hear); }; },
    lend(lent) { if (lent !== now().lent) { set({ lent }); tune(); } },
  };
}
