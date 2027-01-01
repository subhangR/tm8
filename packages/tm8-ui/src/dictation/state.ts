/** What the microphone of this page does now. There is one of it, whatever number of fields there are. */
import { createStore } from 'zustand/vanilla';
import { LANGUAGES, type Language } from './packs';

export type Phase =
  | 'off'
  /** Never used here in this language: it says what happens to the words, and what has to be fetched. */
  | 'first' | 'fetching' | 'ready'
  | 'opening' | 'hearing'
  /** The microphone is off. The last words are on their way. */
  | 'ending'
  /** The person's own words, to change them. */
  | 'words'
  | 'problem';

export interface Dictation {
  phase: Phase;
  /** The button that was pressed. */
  mic: string | null;
  language: Language;
  /** Megabytes, for the first time. */
  size: number;
  /** 0 to 1, of what is fetched. */
  done: number;
  /** 0 to 1, how loud. */
  level: number;
  problem: string | null;
}

const KEY = 'tm8.dictation.language';
const kept = (): Language => { try { const was = localStorage.getItem(KEY); return was && was in LANGUAGES ? (was as Language) : 'en'; } catch { return 'en'; } };
export const keepLanguage = (language: Language) => { try { localStorage.setItem(KEY, language); } catch { /* It stands until the page is closed. */ } };

export const dictation = createStore<Dictation>(() => ({ phase: 'off', mic: null, language: kept(), size: 0, done: 0, level: 0, problem: null }));
