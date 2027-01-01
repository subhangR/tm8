/**
 * HEARS SPEECH AND GIVES WORDS, beside the page, so the page does not stop while it thinks. It is the only part that knows
 * the model. The sound comes in from the page and stays here: the only thing this fetches is the files named in `packs.ts`,
 * and it sends nothing.
 */
import { KEPT, LANGUAGES, piecesOf, type Language, type Piece } from '../packs';
import type { FromSpeech, ToSpeech, Word } from './messages';
import wasmUrl from './tinyasr.wasm?url';

interface Exports {
  memory: WebAssembly.Memory;
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(at: number, n: number): void;
  tinyasr_clock(): number;
  tinyasr_load(asr: number, asrLength: number, vad: number, vadLength: number, why: number, whyLength: number): number;
  tinyasr_free(model: number): void;
  tinyasr_session_new(model: number, language: number, clock: number, beam: number, lowCpu: number, why: number, whyLength: number): number;
  tinyasr_session_set_context(session: number, title: number, description: number, caption: number, score: number): void;
  tinyasr_session_push(session: number, sound: number, n: number): number;
  tinyasr_session_finish(session: number): number;
  tinyasr_session_free(session: number): void;
}

const say = (message: FromSpeech) => (self as unknown as { postMessage(m: FromSpeech): void }).postMessage(message);
class Failed extends Error { constructor(readonly why: 'network' | 'checksum' | 'browser', detail: string) { super(detail); } }

let speech: Exports | null = null;
/** One at a time: each takes about 60 MB of memory. */
let model: { language: Language; at: number } | null = null;
let session: { run: number; at: number } | null = null;

/* -- memory that is shared with the program -------------------------------- */
const memory = () => new Uint8Array(speech!.memory.buffer);
function withBytes<T>(bytes: Uint8Array, use: (at: number, length: number) => T): T {
  const at = speech!.tinyasr_alloc(bytes.length);
  memory().set(bytes, at);
  try { return use(at, bytes.length); } finally { speech!.tinyasr_dealloc(at, bytes.length); }
}
const withText = <T>(text: string, use: (at: number) => T) => withBytes(new TextEncoder().encode(`${text}\0`), use);
function readText(at: number): string {
  if (!at) return '';
  const all = memory();
  return new TextDecoder().decode(all.slice(at, all.indexOf(0, at)));
}

/* -- the files ------------------------------------------------------------- */
async function checked(piece: Piece, bytes: ArrayBuffer): Promise<boolean> {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...sum].map((one) => one.toString(16).padStart(2, '0')).join('') === piece.sha256;
}

async function fetched(piece: Piece, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  let response: Response;
  try { response = await fetch(piece.url, { credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch (error) { throw new Failed('network', String(error)); }
  if (!response.ok || !response.body) throw new Failed('network', `${response.status}`);
  const bytes = new Uint8Array(piece.bytes);
  let at = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > bytes.length) throw new Failed('checksum', 'longer than it should be');
      bytes.set(value, at);
      at += value.length;
      onBytes(value.length);
    }
  } catch (error) { throw error instanceof Failed ? error : new Failed('network', String(error)); }
  return bytes.buffer;
}

async function filesOf(pieces: readonly Piece[]): Promise<ArrayBuffer[]> {
  const kept = await caches.open(KEPT).catch(() => null);
  const files = await Promise.all(pieces.map(async (piece) => {
    const hit = await kept?.match(piece.url).catch(() => undefined);
    const bytes = await hit?.arrayBuffer();
    return bytes && await checked(piece, bytes) ? bytes : null;
  }));
  const total = pieces.reduce((sum, { bytes }, index) => (files[index] ? sum : sum + bytes), 0);
  let done = 0;
  let told = 0;
  return Promise.all(pieces.map(async (piece, index) => {
    const had = files[index];
    if (had) return had;
    const bytes = await fetched(piece, (n) => {
      done += n;
      if (done - told > total / 100 || done === total) { told = done; say({ type: 'progress', done, total }); }
    });
    if (!await checked(piece, bytes)) throw new Failed('checksum', piece.url);
    /* Full, or not allowed: it is used all the same, and fetched again the next time. */
    await kept?.put(piece.url, new Response(bytes.slice(0))).catch(() => undefined);
    return bytes;
  }));
}

/** What an older tm8 kept and this one does not know. */
async function tidy() {
  const known = new Set(Object.keys(LANGUAGES).flatMap((language) => piecesOf(language as Language).map(({ url }) => url)));
  const kept = await caches.open(KEPT);
  for (const { url } of await kept.keys()) if (!known.has(url)) await kept.delete(url);
}

const unpacked = async (bytes: ArrayBuffer) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

async function load(language: Language) {
  if (model?.language === language) return;
  const [vad, asr] = await filesOf(piecesOf(language));
  if (!speech) {
    const program = await fetch(wasmUrl).then((response) => { if (!response.ok) throw new Error(`${response.status}`); return response.arrayBuffer(); }).catch((error: unknown) => { throw new Failed('network', String(error)); });
    const { instance } = await WebAssembly.instantiate(program, { env: { now: () => performance.now() / 1000 } });
    speech = instance.exports as unknown as Exports;
  }
  const [hears, knows] = await Promise.all([unpacked(vad!), unpacked(asr!)]);
  end();
  if (model) { speech.tinyasr_free(model.at); model = null; }
  const at = withBytes(new Uint8Array(512), (why, whyLength) => {
    const made = withBytes(knows, (k, kLength) => withBytes(hears, (h, hLength) => speech!.tinyasr_load(k, kLength, h, hLength, why, whyLength)));
    if (!made) throw new Failed('browser', readText(why));
    return made;
  });
  model = { language, at };
  void tidy().catch(() => undefined);
}

/* -- listening ------------------------------------------------------------- */
interface Heard { type: string; words?: Word[]; open?: Word[]; tail?: Word[] }
const slim = (words: Word[] = []): Word[] => words.map(({ text, join }) => (join ? { text, join } : { text }));

function tell(run: number, at: number) {
  const sure: Word[] = [];
  let open: Word[] | null = null;
  for (const one of JSON.parse(readText(at) || '[]') as Heard[]) {
    if (one.type === 'commit') { sure.push(...slim(one.words)); open ??= []; }
    if (one.type === 'partial') open = [...slim(one.open), ...slim(one.tail)];
  }
  if (sure.length > 0 || open) say({ type: 'words', run, sure, open: open ?? [] });
}

function end() { if (session) { speech!.tinyasr_session_free(session.at); session = null; } }

async function take(message: ToSpeech) {
  if (message.type === 'load' || message.type === 'start') {
    await load(message.language);
    if (message.type === 'load') return say({ type: 'loaded', language: message.language });
    end();
    const at = withBytes(new Uint8Array(512), (why, whyLength) => {
      const made = withText(message.language, (language) => speech!.tinyasr_session_new(model!.at, language, speech!.tinyasr_clock(), 0, 0, why, whyLength));
      if (!made) throw new Failed('browser', readText(why));
      return made;
    });
    if (message.hints) withText(message.hints, (hints) => speech!.tinyasr_session_set_context(at, hints, 0, 0, 0));
    session = { run: message.run, at };
    return;
  }
  if (session?.run !== message.run) return;
  const { run, at } = session;
  if (message.type === 'sound') {
    const { sound } = message;
    withBytes(new Uint8Array(sound.buffer, sound.byteOffset, sound.byteLength), (from) => tell(run, speech!.tinyasr_session_push(at, from, sound.length)));
    return;
  }
  tell(run, speech!.tinyasr_session_finish(at));
  end();
  say({ type: 'ended', run });
}

/* In the order they came: sound that arrives while the model loads waits for it. */
let line: Promise<void> = Promise.resolve();
self.onmessage = (event: MessageEvent<ToSpeech>) => {
  line = line.then(() => take(event.data)).catch((error: unknown) => {
    say({ type: 'failed', why: error instanceof Failed ? error.why : 'browser', detail: String((error as { message?: string } | null)?.message ?? error) });
  });
};
