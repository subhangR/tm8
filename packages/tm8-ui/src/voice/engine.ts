/** What carries the sound, as the call needs it. LiveKit is one (`livekit.ts`); a test gives a stand-in. */
import type { VoiceTokenGrant } from '@tm8/contract';

export interface Other { name: string; muted: boolean }
/** `elsewhere`: the same person came in on another device. `out`: put out, or the room is gone. `lost`: a new try may work. */
export type Ended = 'lost' | 'out' | 'elsewhere';

export type Way = 'good' | 'weak' | 'none';
export interface Microphone { id: string; name: string }

export interface Heard {
  /** Everybody else who is in the room, by member id. */
  others(all: ReadonlyMap<string, Other>): void;
  /** Who is heard now, this person too. */
  talking(ids: ReadonlySet<string>): void;
  /** The connection broke, and the library tries to get it back by itself. */
  dropped(): void;
  back(): void;
  /** Over, and not by `leave`. */
  ended(why: Ended): void;
  /** The browser plays no sound before the person presses something. */
  tapToHear(needed: boolean): void;
  /** The microphone is open, and no sound comes out of it. */
  silent(on: boolean): void;
  /** How their own sound gets to the voice server. `none`: it has confirmed nothing of it. */
  way(is: Way): void;
  /** The server told everybody in the room something, under this name. */
  told(topic: string): void;
}

/** One connection to one room. */
export interface Line {
  /** Opens the microphone or lets it go. Says how it went, and never throws. */
  mic(open: boolean): Promise<'on' | 'denied' | 'none'>;
  /** Those of this device, and which one is open. Empty until the browser may tell. */
  mics(): Promise<{ all: readonly Microphone[]; now: string | null }>;
  /** Takes another one, now and for the next time. Never throws. */
  take(id: string): Promise<'on' | 'denied' | 'none'>;
  hush(id: string, off: boolean): void;
  deaf(off: boolean): void;
  /** This person's own microphone while it is open, for what writes down what they say. */
  sound(): MediaStreamTrack | null;
  /** To be called in a press. */
  hear(): void;
  leave(): void;
}

export interface Engine { connect(pass: VoiceTokenGrant, heard: Heard): Promise<Line> }
