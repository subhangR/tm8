/** THE WORDS OF TALK: who somebody is, and how a conversation ended. Only what tm8 knows, in the names a person knows. */
import {
  TALK_HEAD, TALK_MODEL_NOT_KNOWN, TALK_WORDS_MAX, type TalkMessage, type TalkPair, type TalkParty, type TalkPartyKey, type TalkPartyKind, type TalkSide,
} from '@tm8/contract';
import { lasted, modelName } from '../words';

/* -------------------------------------------------------------------- names */

const UNNAMED: Readonly<Record<TalkPartyKind, string>> = {
  person: 'Somebody', teammate: 'A teammate without a name', chat: 'A chat without a name', session: 'A session without a name',
  helper: 'A helper without a name', place: 'Something without a name',
};
type Named = Pick<TalkSide, 'key' | 'kind' | 'name' | 'title'>;
export const nameOf = (side: Named, me: TalkPartyKey | null): string => (side.key === me ? 'You' : side.name ?? side.title ?? UNNAMED[side.kind]);

/** What everybody is called where all of these stand together: their name, and what they work on too when another one has the same name. */
export type Names = (side: Named) => string;
export function namesIn(sides: Iterable<Named>, me: TalkPartyKey | null): Names {
  const keys = new Map<string, Set<TalkPartyKey>>();
  for (const side of sides) { const name = nameOf(side, me); keys.set(name, (keys.get(name) ?? new Set()).add(side.key)); }
  return (side) => { const name = nameOf(side, me); return side.name && side.title && keys.get(name) && keys.get(name)!.size > 1 ? `${name}: ${side.title}` : name; };
}

/** "claude-haiku-4-5-20251001", an id no list of tm8 has. */
const CLAUDE = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{6,})?$/;
/** "Opus 5.6". Null: it has none, as a person or a task. */
export function modelOf(side: Pick<TalkSide, 'model'>): string | null {
  if (side.model === null) return null;
  if (side.model === TALK_MODEL_NOT_KNOWN) return 'model not known';
  const name = modelName(side.model); const id = CLAUDE.exec(name);
  return id ? `${id[1]!.charAt(0).toUpperCase()}${id[1]!.slice(1)} ${id[2]}${id[3] ? `.${id[3]}` : ''}` : name;
}

/** Everybody an answer tells more about, by their key. */
export type Who = (key: TalkPartyKey) => TalkParty | undefined;
export const whoIn = (parties: readonly TalkParty[]): Who => { const by = new Map(parties.map((p) => [p.key, p])); return (key) => by.get(key); };

/* ---------------------------------------------------------- a conversation */

/** Whether it is between these two, whoever began it. */
export const isOf = (pair: TalkPair, a: TalkPartyKey, b: TalkPartyKey): boolean => (pair.a.key === a && pair.b.key === b) || (pair.a.key === b && pair.b.key === a);

/** `good`: it was answered. `wait`: somebody waits for an answer. `lost`: it did not arrive. `calm`: none of these. */
export interface Ending { tone: 'good' | 'wait' | 'lost' | 'calm'; word: string; rest: string }

/** How it ended, or how it stands: in one word, and in one sentence that begins with it. The first that holds. */
export function ending({ a, b, messages, count }: TalkPair, who: Who, names: Names, now: number): Ending {
  const last = messages.at(-1)!;
  const [from, to] = last.from === a.key ? [a, b] : [b, a];
  const sinceThen = (at: string): string => lasted(now - Date.parse(at));
  /** Its process is gone, or it was done after this was said to it: it does not answer any more. Null: it can. */
  const over = (side: TalkSide, at: string): 'stopped' | 'finished' | null => {
    const party = who(side.key);
    if (party?.state === 'stopped') return 'stopped';
    return party?.state === 'finished' && (party.endedAt === null || party.endedAt > at) ? 'finished' : null;
  };
  if (last.arrived === 'no') return { tone: 'lost', word: 'Never arrived', rest: `: the last message did not reach ${names(to)}.` };
  if (last.arrived === 'unknown') return { tone: 'lost', word: 'Not known', rest: ` whether the last message reached ${names(to)}.` };
  if (last.kind === 'report') return { tone: 'good', word: 'Finished', rest: ' with a report.' };

  // What the last one wrote since the other one did. A question in it is open. Of a long conversation the middle is not here.
  const end = count > messages.length ? messages.slice(TALK_HEAD) : messages;
  let start = end.length - 1;
  while (start > 0 && end[start - 1]!.from === last.from) start--;
  const asked = end.slice(start).find((m) => m.asks);
  if (asked) {
    if (over(from, asked.at)) return { tone: 'calm', word: 'Ended', rest: ' with a question that nobody answered.' };
    const gone = over(to, asked.at);
    if (gone) return { tone: 'lost', word: 'No answer', rest: ` will come: ${names(to)} has ${gone}.` };
    return { tone: 'wait', word: 'Waits', rest: ` for an answer from ${names(to)}, for ${sinceThen(asked.at)} now.` };
  }

  // A task that was given is not answered by a word on the way.
  const state = messages[0]!.kind === 'brief' ? who(b.key)?.state : null;
  if (state === 'stopped') return { tone: 'lost', word: 'Stopped', rest: ' before it was finished.' };
  if (state) {
    const report = messages.filter((m) => m.kind === 'report').at(-1);
    if (state === 'finished') return report ? { tone: 'good', word: 'Finished', rest: ' with a report.' } : { tone: 'calm', word: 'Finished', rest: '.' };
    const begun = report ? messages.find((m) => m.from === a.key && m.at > report.at) ?? report : messages[0]!;
    return { tone: 'calm', word: 'At work', rest: ` for ${sinceThen(begun.at)}.` };
  }

  if (start > 0) return { tone: 'good', word: 'Answered', rest: ` after ${lasted(Date.parse(end[start]!.at) - Date.parse(end[start - 1]!.at))}.` };
  if (messages.some((m) => m.from !== last.from)) return { tone: 'good', word: 'Answered', rest: '.' };
  return { tone: 'calm', word: 'Nothing came back', rest: over(from, last.at) || over(to, last.at) ? '.' : ' yet.' };
}

/* --------------------------------------------------------------- a message */

const bare = (line: string): string => line.replace(/^[\s>#]*(?:[-*]\s+|\d+\.\s+)?/, '').replace(/\*\*|__|`/g, '').trim();
const hasWords = (line: string): boolean => /[\p{L}\p{N}]/u.test(line);
/** One line to know a message by, as the server makes it: the sender's own, or the first line with words in it, without marks. */
export function lineOf({ summary, text }: Pick<TalkMessage, 'summary' | 'text'>): string {
  const line = summary ?? text.split('\n').map(bare).find(hasWords);
  return line ? line.slice(0, TALK_WORDS_MAX) : 'No words';
}
/** Its line in a conversation, as the server makes it too. Of a task given it is what the task begins with: its own line is the helper's name, which stands there already. */
export const wordsIn = (message: Pick<TalkMessage, 'kind' | 'summary' | 'text'>): string => lineOf(message.kind === 'brief' ? { ...message, summary: null } : message);
/** The text under its own line: without its first one, when that says the same. One point of a list stays with the others. */
export function textUnder(line: string, text: string): string {
  const lines = text.split('\n'); const first = lines.findIndex((l) => hasWords(bare(l)));
  return first >= 0 && bare(lines[first]!) === line && !/^\s*([-*|]|\d+\.)\s/.test(lines[first]!) ? lines.slice(first + 1).join('\n').replace(/^\s*\n/, '') : text;
}

/** Null: it arrived, which goes without saying. */
export function arrival({ arrived, whyNot, sentTo }: Pick<TalkMessage, 'arrived' | 'whyNot' | 'sentTo'>): string | null {
  if (arrived === 'waiting') return 'Not read yet.';
  if (arrived === 'unknown') return 'tm8 cannot say whether it arrived.';
  return arrived === 'yes' ? null : `It never arrived${whyNot === 'no_such_agent' && sentTo ? `: nobody is called “${sentTo}”` : ''}.`;
}
