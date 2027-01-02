/**
 * WRITES DOWN WHAT THIS PERSON SAYS IN A ROOM, on this device, with the model that dictation uses. It listens to the
 * microphone that the room has open already, and gives whole sentences. No sound leaves it.
 */
import { takeSound, type Microphone } from '../dictation/microphone';
import { wordsToText } from '../dictation/listen';
import { corrector, hints, keptWords, readWords, type OwnWord } from '../dictation/own-words';
import { megabytes, missing, type Language } from '../dictation/packs';
import type { FromSpeech, ToSpeech, Word } from '../dictation/speech/messages';

export type EarsPhase =
  | { is: 'off' }
  /** The files for this language are not on the device. They are fetched when the person says so. */
  | { is: 'first'; size: number }
  | { is: 'fetching'; done: number }
  | { is: 'hearing' }
  | { is: 'problem'; why: string };

/** After this long without a new word the sentence is over, also without a full stop. */
const QUIET_MS = 1_200;
const LONG = 400;
/**
 * The name that people say to be answered, as the models wrote it when it was spoken in English, Hindi and Telugu (tried
 * with recorded voices on 2 January 2027). The server looks for "tm8" alone.
 */
export const CALLED: OwnWord = { word: 'tm8', heardAs: ['TM', 'TM 8', 'T M 8', 'TM eight', 'TM ate', 'TMAT', 'TMET', 'TM AT', 'TMA', 'HM8', 'HM 8', 'TM मैच', 'टीएम', 'टीएम एट', 'टीएम मैथ', 'टीएमएथ', 'टीएमएट', 'टीएम 8', 'टीएम8', 'टी एम एट', 'టీఎం', 'టీఎం ఎయిట్', 'టీఎం 8', 'టీఎం8', 'టిఎం ఎయిట్', 'టిఎం8', 'టీ ఎం ఎయిట్', 'TM ఎయిట్'] };

/** The whole sentences at the start of what is sure, and how many words they take. */
export function sentences(words: readonly Word[]): number {
  for (let n = words.length; n > 0; n -= 1) if (/[.?!।…]["'”’)]?$/.test(words[n - 1]!.text)) return n;
  return 0;
}

export function createEars(d: { onSentence(text: string, level: number): void; onPhase(phase: EarsPhase): void }) {
  let worker: Worker | null = null;
  let takes: Microphone | null = null;
  let run = 0;
  let turn = 0;
  let wants: { track: MediaStreamTrack; language: Language } | null = null;
  let sure: Word[] = [];
  let open: Word[] = [];
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let loud = 0;
  let count = 0;
  /** The language whose files are on their way. */
  let fetching: Language | null = null;
  /** While the page itself speaks, its words are not the person's. */
  let deaf = false;
  let right = (text: string) => text;
  let expected: readonly string[] = [];

  const give = (n: number, language: Language) => {
    const text = right(wordsToText(sure.slice(0, n), language));
    sure = sure.slice(n);
    const level = count > 0 ? Math.min(1, loud / count) : 0;
    loud = 0; count = 0;
    if (/[\p{L}\p{N}]/u.test(text)) d.onSentence(text, level);
  };
  const heard = (message: FromSpeech) => {
    if (message.type === 'progress') return d.onPhase(message.done < message.total ? { is: 'fetching', done: message.done / message.total } : { is: 'hearing' });
    if (message.type === 'failed') { stop(); quit(); return d.onPhase({ is: 'problem', why: message.why === 'network' ? 'The files for writing down could not be fetched.' : message.why === 'checksum' ? 'What arrived is not the file that was checked.' : `This browser cannot write down what you say (${message.detail}).` }); }
    fetching = null;
    if (message.type !== 'words' || message.run !== run || !wants) return;
    const { language } = wants;
    sure.push(...message.sure);
    open = message.open;
    const whole = sentences(sure);
    if (whole > 0) give(whole, language);
    clearTimeout(quiet);
    if (sure.length > 0) quiet = setTimeout(() => { if (open.length === 0 || sure.length > 0) give(sure.length, language); }, wordsToText(sure, language).length > LONG ? 0 : QUIET_MS);
  };
  function quit(): void { worker?.terminate(); worker = null; fetching = null; }
  const tell = (message: ToSpeech) => {
    if (!worker) {
      worker = new Worker(new URL('../dictation/speech/speech.worker.ts', import.meta.url), { type: 'module', name: 'tm8-room' });
      worker.onmessage = ({ data }: MessageEvent<FromSpeech>) => heard(data);
      worker.onerror = () => heard({ type: 'failed', why: 'browser', detail: 'the part that listens did not start' });
    }
    worker.postMessage(message, message.type === 'sound' ? [message.sound.buffer] : []);
  };

  async function begin(track: MediaStreamTrack, language: Language): Promise<void> {
    const mine = ++turn;
    const words = readWords(keptWords());
    right = corrector([...words, CALLED]);
    const at = ++run;
    sure = []; open = [];
    tell({ type: 'start', run: at, language, hints: [hints(words), ...expected].filter(Boolean).join(', ') });
    try {
      const got = await takeSound(new MediaStream([track]), (sound) => {
        if (deaf) return;
        let sum = 0;
        for (const one of sound) sum += one * one;
        const level = Math.sqrt(sum / sound.length);
        if (level > 0.01) { loud += level * 3; count += 1; }
        tell({ type: 'sound', run: at, sound });
      });
      if (mine !== turn) return got.close();
      takes = got;
      d.onPhase({ is: 'hearing' });
    } catch (error) { if (mine === turn) d.onPhase({ is: 'problem', why: `The microphone could not be written down (${String((error as { message?: string } | null)?.message ?? error)}).` }); }
  }
  function stop(): void {
    turn += 1;
    clearTimeout(quiet);
    if (wants && sure.length > 0) give(sure.length, wants.language);
    takes?.close();
    takes = null;
    wants = null;
  }

  return {
    /** `names`: of the people in the room, which speech gets wrong most. */
    async start(track: MediaStreamTrack, language: Language, names: readonly string[] = []): Promise<void> {
      expected = names;
      if (wants?.track === track && wants.language === language) return;
      stop();
      /* Another language was chosen while the files of the last one came. They would be waited for. */
      if (fetching && fetching !== language) quit();
      wants = { track, language };
      const mine = ++turn;
      const needs = await missing(language);
      if (mine !== turn) return;
      if (needs.length > 0 && fetching !== language) return d.onPhase({ is: 'first', size: megabytes(needs) });
      await begin(track, language);
    },
    /** The person said yes to the files. */
    fetch(): void { if (wants) { fetching = wants.language; d.onPhase({ is: 'fetching', done: 0 }); void begin(wants.track, wants.language); } },
    stop(): void { stop(); d.onPhase({ is: 'off' }); },
    hush(on: boolean): void { deaf = on; },
    /** The model takes about 150 MB. */
    end(): void { stop(); quit(); d.onPhase({ is: 'off' }); },
  };
}
