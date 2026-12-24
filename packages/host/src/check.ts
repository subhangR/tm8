/**
 * Looks at a message before the host acts on it. After each deploy a newer tm8 speaks to an older host. What it says wrong
 * costs that one request and nothing else: node-pty ends the whole process for an argument that is no text, and everybody
 * in the host with it.
 */
import { constants } from 'node:os';

import { FILE_CALLS, type ToHost } from './protocol.js';

/** What is wrong with a value, as the end of a sentence. Null: nothing. */
type Look = (value: unknown) => string | null;
/** One for each field of each message. It does not compile when one is forgotten. */
type Rules = { [M in ToHost as M['t']]: { [Field in Exclude<keyof M, 't'>]-?: Look } };

const KB = 1024;
/** The kernel takes no argument, and no `name=value` of an environment, that is longer. */
const MOST_OF_ONE = 128 * KB - 1;
const MOST_OF_A_PATH = 4 * KB;
const MOST_TAG = 4 * KB;
/** The picture of a terminal, or the notes on a chat. */
const MOST_NOTE = 8 * KB * KB;

const text = (most: number): Look => (value) => {
  if (typeof value !== 'string') return ' is no text';
  return Buffer.byteLength(value) > most ? ` is over ${String(most)} bytes` : null;
};
/** Text for the kernel, which would end it at a zero byte. */
const plain = (most: number): Look => (value) => text(most)(value) ?? (String(value).includes('\0') ? ' has a zero byte in it' : null);
const path: Look = (value) => (value === '' ? ' is empty' : plain(MOST_OF_A_PATH)(value));
/** What tm8 calls something. The journal shows it, so it is one short line. */
const name: Look = (value) => text(200)(value) ?? (/^\P{Cc}+$/u.test(String(value)) ? null : ' is no name');
const whole = (least = 0): Look => (value) => (Number.isSafeInteger(value) && Number(value) >= least ? null : ` is no whole number from ${String(least)} on`);
const yesOrNo: Look = (value) => (typeof value === 'boolean' ? null : ' is neither true nor false');
const oneOf = (...all: string[]): Look => (value) => (all.includes(value as string) ? null : ` is none of ${all.join(', ')}`);
const maybe = (look: Look): Look => (value) => (value === undefined ? null : look(value));
const signal: Look = (value) => (typeof value === 'string' && Object.hasOwn(constants.signals, value) ? null : ' is no signal');
const tag: Look = (value) => (JSON.stringify(value).length > MOST_TAG ? ` is over ${String(MOST_TAG)} bytes` : null);

const args: Look = (value) => {
  if (!Array.isArray(value)) return ' is no list';
  for (const [i, one] of value.entries()) {
    const wrong = plain(MOST_OF_ONE)(one);
    if (wrong !== null) return `[${String(i)}]${wrong}`;
  }
  return null;
};
const env: Look = (value) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ' is no list of names with values';
  for (const [key, one] of Object.entries(value)) {
    // `=`, and the `+` that exec-clean.ts puts before each name.
    const wrong = key === '' || /[=\0]/.test(key) ? ' is no name' : plain(MOST_OF_ONE - Buffer.byteLength(key) - 2)(one);
    if (wrong !== null) return `[${JSON.stringify(key.slice(0, 100))}]${wrong}`;
  }
  return null;
};

const rid = whole(), epoch = name, offset = whole(), size = whole();
/** By its path, or by the number of one that is open. */
const file: Look = (value) => (typeof value === 'number' ? whole()(value) : path(value));
/** `node:fs` looks at each of them itself, in the helper. */
const list: Look = (value) => (Array.isArray(value) ? null : ' is no list');

export const RULES: Rules = {
  hello: { protocol: whole(), boot: maybe(name), server: maybe(name), drain: maybe(yesOrNo) },
  start: {
    rid, id: name, epoch, tag: maybe(tag), how: oneOf('terminal', 'pipes'), file: path, args, cwd: path, env, cols: maybe(size), rows: maybe(size),
    memory: maybe(whole(1)), processes: maybe(whole(1)), leftoversMs: maybe(whole()), bound: maybe(yesOrNo), endsGroup: maybe(yesOrNo),
  },
  resize: { epoch, cols: size, rows: size },
  signal: { epoch, signal, group: maybe(yesOrNo) },
  end: { epoch },
  close: { epoch },
  output: { rid, epoch, stream: oneOf('out', 'err'), from: offset },
  mark: { epoch, at: offset, note: text(MOST_NOTE) },
  note: { rid, epoch },
  noted: { epoch },
  ping: { rid },
  file: { rid, name: oneOf(...FILE_CALLS), args: list },
  read: { rid, file, from: maybe(offset), length: maybe(whole()), flags: maybe(whole()) },
  write: { rid, file, bytes: whole(), flags: maybe(whole()), mode: maybe(whole()), more: maybe(yesOrNo) },
  shut: { rid, file: whole() },
  run: { rid, file: path, args, cwd: maybe(path), env, input: maybe(whole()), timeoutMs: whole(1), maxBytes: whole() },
  cancel: { rid },
};

/** Whether this host has heard of such a message. */
export const isKnown = (message: { t?: unknown }): message is ToHost => typeof message.t === 'string' && Object.hasOwn(RULES, message.t);

/** What is wrong with a message, in a sentence, or null. What it says beyond that is left alone: a newer tm8 may say more. */
export function wrongWith(message: ToHost): string | null {
  for (const [field, look] of Object.entries<Look>(RULES[message.t])) {
    const wrong = look((message as unknown as Record<string, unknown>)[field]);
    if (wrong !== null) return `The message '${message.t}' is wrong: ${field}${wrong}.`;
  }
  return null;
}
