/** THE WORDS OF TALK: who somebody is, and how a conversation ended. Only what tm8 knows, in the names a person knows. */
import {
  TALK_MODEL_NOT_KNOWN, TALK_WORDS_MAX, type TalkMessage, type TalkPair, type TalkParty, type TalkPartyKey, type TalkPartyKind, type TalkSide,
} from '@tm8/contract';
import { lasted, modelName } from '../words';

/* -------------------------------------------------------------------- names */

const UNNAMED: Readonly<Record<TalkPartyKind, string>> = {
  person: 'Somebody', teammate: 'A teammate without a name', chat: 'A chat without a name', session: 'A session without a name',
  helper: 'A helper without a name', place: 'Something without a name',
};
type Named = Pick<TalkSide, 'key' | 'kind' | 'name' | 'title'>;
export const nameOf = (side: Named, me: TalkPartyKey | null): string => (side.key === me ? 'You' : side.name ?? side.title ?? UNNAMED[side.kind]);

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
export function ending({ a, b, messages }: TalkPair, who: Who, me: TalkPartyKey | null, now: number): Ending {
  const last = messages.at(-1)!; const prior = messages.at(-2);
  const [from, to] = last.from === a.key ? [a, b] : [b, a];
  const gone = (side: TalkSide): boolean => ['finished', 'stopped'].includes(who(side.key)?.state ?? '');
  const since = lasted(now - Date.parse(last.at));
  if (last.arrived === 'no') return { tone: 'lost', word: 'Never arrived', rest: `: the last message did not reach ${nameOf(to, me)}.` };
  if (last.arrived === 'unknown') return { tone: 'lost', word: 'Not known', rest: ` whether the last message reached ${nameOf(to, me)}.` };
  if (last.kind === 'report') return { tone: 'good', word: 'Finished', rest: ' with a report.' };
  if (last.kind === 'brief') return gone(to) ? { tone: 'lost', word: 'Stopped', rest: ' without an answer.' } : { tone: 'calm', word: 'At work', rest: ` for ${since}.` };
  if (last.asks && !gone(from)) return { tone: 'wait', word: 'Waits', rest: ` for an answer from ${nameOf(to, me)}, for ${since} now.` };
  if (!prior || prior.from === last.from) return { tone: 'calm', word: 'Nothing came back', rest: gone(from) || gone(to) ? '.' : ' yet.' };
  return { tone: 'good', word: 'Answered', rest: ` after ${lasted(Date.parse(last.at) - Date.parse(prior.at))}.` };
}

/* --------------------------------------------------------------- a message */

const bare = (line: string): string => line.replace(/^[\s>#]*(?:[-*]\s+|\d+\.\s+)?/, '').replace(/\*\*|__|`/g, '').trim();
const hasWords = (line: string): boolean => /[\p{L}\p{N}]/u.test(line);
/** One line to know a message by, as the server makes it: the sender's own, or the first line with words in it, without marks. */
export function lineOf({ summary, text }: Pick<TalkMessage, 'summary' | 'text'>): string {
  const line = summary ?? text.split('\n').map(bare).find(hasWords);
  return line ? line.slice(0, TALK_WORDS_MAX) : 'No words';
}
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
