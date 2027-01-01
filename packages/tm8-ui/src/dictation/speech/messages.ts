import type { Language } from '../packs';

/** One heard word. `join`: it stands against the one before it, without a space. */
export interface Word { text: string; join?: boolean }

export type ToSpeech =
  | { type: 'load'; language: Language }
  | { type: 'start'; run: number; language: Language; hints: string }
  | { type: 'sound'; run: number; sound: Float32Array }
  /** Says what is left, and ends. */
  | { type: 'stop'; run: number };

export type FromSpeech =
  | { type: 'progress'; done: number; total: number }
  | { type: 'loaded'; language: Language }
  /** `sure` is added to what was said before. `open` may still change, and takes the place of the last `open`. */
  | { type: 'words'; run: number; sure: Word[]; open: Word[] }
  | { type: 'ended'; run: number }
  | { type: 'failed'; why: 'network' | 'checksum' | 'browser'; detail: string };
