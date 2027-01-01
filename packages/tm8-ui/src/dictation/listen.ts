/**
 * FROM THE PRESS TO THE WORDS. Loaded with the first press, and not before.
 *
 * The microphone is open in `hearing`, and while it is being opened. Every way out of that closes it: the key, the button,
 * sending, leaving the page, two minutes of silence. What is heard goes to the worker beside this page and nowhere else.
 */
import type { Place } from './field';
import { openMicrophone, type Microphone } from './microphone';
import { corrector, hints, keptWords, readWords } from './own-words';
import { LANGUAGES, megabytes, missing, type Language } from './packs';
import type { FromSpeech, ToSpeech, Word } from './speech/messages';
import { dictation, keepLanguage } from './state';

/** What a button gives when it is pressed. */
export interface Asked {
  mic: string;
  /** The field itself, so that its keys are known. */
  field: HTMLElement;
  place(): Place;
}

const SILENT_MS = 120_000;
/** The model takes about 150 MB. It is let go when nobody has spoken for a while. */
const IDLE_MS = 180_000;
const set = dictation.setState;

/* -- the worker ------------------------------------------------------------ */
let worker: Worker | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
/** The language it has in memory. */
let holds: Language | null = null;
const tell = (message: ToSpeech) => {
  if (!worker) {
    worker = new Worker(new URL('./speech/speech.worker.ts', import.meta.url), { type: 'module', name: 'tm8-speech' });
    worker.onmessage = ({ data }: MessageEvent<FromSpeech>) => heard(data);
    worker.onerror = () => heard({ type: 'failed', why: 'browser', detail: 'the part that listens did not start' });
  }
  worker.postMessage(message, message.type === 'sound' ? [message.sound.buffer] : []);
};
function letGo() { worker?.terminate(); worker = null; holds = null; }

/* -- the words ------------------------------------------------------------- */
interface Hearing {
  run: number; asked: Asked; place: Place; microphone: Microphone | null; sure: Word[]; open: Word[];
  /** Words the person changed, or sent: these are not written again. */
  skip: number;
  /** How many were written. */
  shown: number;
  /** A key was pressed that may send. Nothing is written until that is known. */
  held: boolean; write(): void; correct(text: string): string; lastWord: number; tidy(): void;
}
let now: Hearing | null = null;
let last: Asked | null = null;
let runs = 0;
/** What comes after the last words. */
let next: 'off' | 'words' = 'off';

/** What the models add that nobody said. */
const CLEAN: Record<Language, (text: string) => string> = {
  en: (text) => text.replace(/[«»]/g, '"'),
  hi: (text) => text,
  te: (text) => text.replace(/\.?'\.?(?=\s|$)/g, '.'),
};
export function wordsToText(words: readonly Word[], language: Language): string {
  let text = '';
  for (const { text: word, join } of words) text += (text && !join ? ' ' : '') + word;
  /* Three dots at the end say that the speaker goes on. That is for the screen of a phone call, not for a note. */
  return CLEAN[language](text).replace(/\s*(?:\.\.\.|…)$/, '').trim();
}

function heard(message: FromSpeech) {
  if (message.type === 'progress') { if (dictation.getState().phase === 'fetching') set({ done: message.done / message.total }); return; }
  if (message.type === 'loaded') { holds = message.language; if (dictation.getState().phase === 'fetching') set({ phase: 'ready', done: 1 }); return; }
  if (message.type === 'failed') {
    letGo();
    return problem(message.why === 'network' ? 'The files could not be fetched. Check the connection and press the microphone again.'
      : message.why === 'checksum' ? 'What arrived is not the file that was checked, so it was thrown away. Press the microphone again.'
      : `This browser cannot do it (${message.detail}).`);
  }
  if (!now || message.run !== now.run) return;
  if (message.type === 'words') {
    if (message.sure.length > 0 || message.open.length !== now.open.length) now.lastWord = Date.now();
    now.sure.push(...message.sure);
    now.open = message.open;
    return now.write();
  }
  off({ phase: next });
}

/** Closed, and what is written stays as it is. */
function off(and: Partial<ReturnType<typeof dictation.getState>> = {}) {
  const was = now;
  now = null;
  was?.microphone?.close();
  was?.tidy();
  was?.place.close();
  clearTimeout(idle);
  idle = setTimeout(letGo, IDLE_MS);
  next = 'off';
  set({ phase: 'off', level: 0, problem: null, ...and });
}
function problem(words: string) { off({ phase: 'problem', problem: words }); }

/** Ends at once: what is on the screen is what there is. For when it was sent, or the field is gone. */
function drop() { if (now) { tell({ type: 'stop', run: now.run }); off(); } }

/** Ends the way a person ends: the microphone goes off now, and the last words still come. */
export function stop() {
  if (!now) return off();
  if (dictation.getState().phase === 'ending') return;
  const { run, microphone } = now;
  microphone?.close();
  /* The microphone was not open yet, so there is nothing to wait for. */
  if (!microphone) { tell({ type: 'stop', run }); return off(); }
  set({ phase: 'ending', level: 0 });
  tell({ type: 'stop', run });
  setTimeout(() => { if (now?.run === run) off(); }, 10_000);
}

/** Opens the list of own words. What was being said is written first. */
export function openWords() {
  if (now) stop();
  if (now) next = 'words'; else off({ phase: 'words' });
}

/** Everything that ends it, while it listens. */
function watch(hearing: () => Hearing | null, { field }: Asked): () => void {
  const view = field.ownerDocument.defaultView ?? window;
  const box = field.closest('form, [data-dictation-box]');
  const key = (event: KeyboardEvent) => {
    const at = hearing();
    if (!at || event.key !== 'Enter' || event.isComposing || !field.contains(event.target as Node) || field.isContentEditable) return;
    at.held = true;
    /* Whoever takes the key from the field sends with it. Left alone, it makes a new line. */
    setTimeout(() => { at.held = false; if (event.defaultPrevented) { if (now === at) drop(); } else at.write(); }, 0);
  };
  const click = (event: MouseEvent) => {
    const button = (event.target as Element | null)?.closest?.('button');
    if (button && box?.contains(button) && !button.closest('[data-dictation]')) drop();
  };
  const submit = (event: Event) => { if (box && event.target === box) drop(); };
  const hidden = () => { if (field.ownerDocument.visibilityState === 'hidden') stop(); };
  const silence = setInterval(() => { const at = hearing(); if (at && Date.now() - at.lastWord > SILENT_MS) stop(); if (!field.isConnected) drop(); }, 1_000);
  view.addEventListener('keydown', key, true);
  view.addEventListener('click', click, true);
  view.addEventListener('submit', submit, true);
  view.addEventListener('pagehide', drop);
  field.ownerDocument.addEventListener('visibilitychange', hidden);
  return () => {
    clearInterval(silence);
    view.removeEventListener('keydown', key, true);
    view.removeEventListener('click', click, true);
    view.removeEventListener('submit', submit, true);
    view.removeEventListener('pagehide', drop);
    field.ownerDocument.removeEventListener('visibilitychange', hidden);
  };
}

const REFUSED: Record<string, string> = {
  NotAllowedError: 'The microphone is not allowed. Allow it in the browser, beside the address, and press the microphone again. On a Mac, look also under System Settings, Privacy, Microphone.',
  NotFoundError: 'There is no microphone. Connect one and press the microphone again.',
  NotReadableError: 'Another program holds the microphone. Close it there and press the microphone again.',
};

async function listen(asked: Asked) {
  const { language } = dictation.getState();
  const words = readWords(keptWords());
  clearTimeout(idle);
  const run = ++runs;
  const hearing: Hearing = {
    run, asked, place: asked.place(), microphone: null, sure: [], open: [], skip: 0, shown: 0, held: false, lastWord: Date.now(), correct: corrector(words), tidy: () => undefined,
    write() {
      if (this.held || now !== this) return;
      const all = [...this.sure, ...this.open];
      const write = () => this.place.write(this.correct(wordsToText(all.slice(this.skip), language)));
      let wrote = write();
      if (wrote === 'theirs') { this.skip = this.shown; wrote = write(); }
      if (wrote === 'ok') this.shown = all.length;
      if (wrote === 'gone') drop();
      if (wrote === 'full') { tell({ type: 'stop', run }); problem('The field is full.'); }
    },
  };
  now = hearing;
  hearing.tidy = watch(() => (now === hearing ? hearing : null), asked);
  set({ phase: 'opening', mic: asked.mic, problem: null, level: 0 });
  tell({ type: 'start', run, language, hints: hints(words) });
  let loud = 0;
  let count = 0;
  try {
    const microphone = await openMicrophone((sound) => {
      if (now !== hearing || dictation.getState().phase !== 'hearing') return;
      let sum = 0;
      for (const one of sound) sum += one * one;
      loud = Math.max(loud * 0.7, Math.min(1, Math.sqrt(sum / sound.length) * 7));
      if (++count % 2 === 0) set({ level: loud });
      tell({ type: 'sound', run, sound });
    }, stop);
    if (now !== hearing) return microphone.close();
    hearing.microphone = microphone;
    hearing.lastWord = Date.now();
    set({ phase: 'hearing' });
  } catch (error) {
    if (now !== hearing) return;
    tell({ type: 'stop', run });
    const { name = '', message = String(error) } = (error ?? {}) as { name?: string; message?: string };
    problem(REFUSED[name] ?? `The microphone did not open (${message}).`);
  }
}

const cannot = (): string | null => {
  if (!window.isSecureContext) return 'A browser gives the microphone only to a page on https or localhost. Open tm8 at such an address.';
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined' || typeof DecompressionStream === 'undefined' || typeof WebAssembly === 'undefined') return 'This browser is too old for it. Update it, and press the microphone again.';
  return null;
};

/** The button, or its key. */
export async function press(asked: Asked) {
  const { phase, mic } = dictation.getState();
  if (now) { const same = mic === asked.mic; stop(); if (same) return; off(); }
  else if (mic === asked.mic && (phase === 'first' || phase === 'fetching')) return close();
  last = asked;
  const why = cannot();
  if (why) { set({ mic: asked.mic }); return problem(why); }
  const { language } = dictation.getState();
  const needs = holds === language ? [] : await missing(language);
  if (needs.length > 0) return set({ phase: 'first', mic: asked.mic, size: megabytes(needs), problem: null });
  await listen(asked);
}

export function fetchFiles() {
  clearTimeout(idle);
  set({ phase: 'fetching', done: 0 });
  tell({ type: 'load', language: dictation.getState().language });
}
export const start = () => { if (last?.field.isConnected) void listen(last); else close(); };

/** Puts the panel away. What was being fetched stops. */
export function close() {
  if (now) return stop();
  if (dictation.getState().phase === 'fetching') letGo();
  off();
}

export async function speak(language: Language) {
  if (!(language in LANGUAGES)) return;
  keepLanguage(language);
  if (now) { stop(); off(); }
  if (dictation.getState().phase === 'fetching') letGo();
  set({ language, phase: 'off' });
  if (last?.field.isConnected) await press(last);
}
