/**
 * What the page of Talk gets, out of what the database answers (492). The database decides who may read what, and hands over facts:
 * keys, times, nulls. Here they become the contract's shapes: names on both sides, a state in one word, groups, and one line for
 * a message. Nothing is asked of the database here.
 */
import {
  TALK_MODEL_NOT_KNOWN, TALK_TEXT_MAX, TALK_WORDS_MAX, parseTalkParty, talkParty,
  type TalkGroup, type TalkLine, type TalkList, type TalkMap, type TalkMessage, type TalkOpen, type TalkPairs, type TalkParty, type TalkPull, type TalkRecording,
  type TalkRef, type TalkShort, type TalkSide, type TalkSteps, type TalkThread,
} from '@tm8/contract';

import { groupHelpers } from './groups.js';

/* ------------------------------------------------- what the database answers */

/** `talk_parties`. Which of these a party has depends on its kind. */
export interface RawParty {
  key: string; kind: TalkParty['kind']; open: boolean; name: string | null; title?: string | null; model?: string; models?: string[];
  worksFor?: string | null; teammate?: TalkRef | null; effort?: string | null; live?: boolean | null; startedAt?: string | null; endedAt?: string | null;
  processSince?: string | null; outcome?: string; endedKind?: string | null; agentTool?: string | null; record?: string | null;
  startedBy?: string | null; finished?: boolean | null; number?: number; lastSignAt?: string | null; inStep?: boolean | null; step?: string | null; stepAt?: string | null;
  group?: { kind: 'product' | 'task'; id: string; name: string | null } | null; task?: string | null; placeKind?: string;
}
interface RawFrame { me: string | null; recording: TalkRecording; restarts: string[]; parties: RawParty[] }
interface RawTold { id: string; at: string; from: string; kind: TalkMessage['kind']; purpose: TalkMessage['purpose']; asks: boolean; arrived: TalkMessage['arrived']; summary: string | null; text: string }
export interface RawMessage extends RawTold {
  to: string | null; sentTo: string | null; fromModel: string | null; toModel: string | null; chars: number; hidden: number; files: number; whyNot: string | null; place: TalkMessage['place'];
}
export interface RawPairs extends RawFrame {
  items: { a: string; b: string; aModel: string | null; bModel: string | null; count: number; lastAt: string; lastId: string; messages: RawTold[] }[];
  more: boolean; total: number; messages: number; agents: number; lastAt: string | null;
}
export interface RawList extends RawFrame { items: RawMessage[]; more: boolean; total: number }
export interface RawThread extends RawFrame { items: RawMessage[]; older: boolean; newer: boolean; total: number; firstAt: string | null; lastAt: string | null }
export interface RawMap extends RawFrame {
  messages: number;
  lines: { a: string; b: string; aModel: string | null; bModel: string | null; fromA: number; fromB: number; firstAt: string; lastAt: string; about: string[]; steps: TalkSteps }[];
  inside: Record<string, { messages: number; lastAt: string; steps: TalkSteps; helpers: number; atWork: number }>;
}
interface RawPair { a: string; b: string; messages: number; from: string; to: string }
/** Messages by their ids, and each of them once, in `told`. */
export interface RawOpen extends RawFrame {
  notArrived: string[]; noAnswer: string[]; inCircles: RawPair[]; noSign: { party: string; since: string }[]; questions: number;
  inYourName: { id: string; sentence: string; yours: { at: string; text: string }[] }[];
  slowest: { question: string; answeredAt: string } | null; busiest: RawPair | null; told: Record<string, RawMessage>;
}
export interface RawScope {
  session: { open: boolean; live: boolean; kind: string; record: string | null } | null;
  helpers: { helper: string; name: string | null }[];
  agents: RawParty[] | null;
  named: string[] | null;
  name: string | null;
}

/* ------------------------------------------------------------------- times */

const iso = (at: string): string => new Date(at).toISOString();
const isoOrNull = (at: string | null | undefined): string | null => (at == null ? null : iso(at));

/** Where the next page begins: the time as the database wrote it, to the microsecond, and the message. */
export const cursorOf = (at: string, id: string): string => Buffer.from(`${at} ${id}`).toString('base64url');
export function readCursor(cursor: string): { at: string; id: string } | null {
  const hit = /^(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})) ([bm]\.[0-9a-f.-]{1,120})$/.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  return hit && !Number.isNaN(Date.parse(hit[1]!)) ? { at: hit[1]!, id: hit[2]! } : null;
}

/* ---------------------------------------------------------------- one line */

/** The sender's own line, or the first line of the text that has words in it, without marks of Markdown. */
export function wordsOf(summary: string | null, text: string): string {
  const line = summary?.trim() || text.split('\n').find((l) => /\p{L}/u.test(l)) || text;
  const bare = line.trim().replace(/^(?:(?:#{1,6}|[-*•>]|\d+[.)])\s+)+/, '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
  // Not one half of a letter that takes two.
  return bare.slice(0, TALK_WORDS_MAX).replace(/[\ud800-\udbff]$/, '');
}

/** The pull requests a text names, as #12, PR 12, pull request 12, or by address. `repository`: only an address says it. */
export function pullsNamed(text: string): { number: number; repository: string | null }[] {
  const found = new Map<string, { number: number; repository: string | null }>();
  for (const [, repository, byAddress, byNumber] of text.matchAll(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d{1,7})\b|(?:(?<![\w&/])#|\bPR\s+#?|\bpull request\s+#?)(\d{1,7})\b/gi)) {
    const number = Number(byAddress ?? byNumber);
    if (number > 0) found.set(`${repository ?? ''}#${number}`, { number, repository: repository ?? null });
  }
  return [...found.values()];
}

/* --------------------------------------------------------------- everybody */

/** In one word, from what is known: what it said itself, and whether the process it lives in is still the same. */
function stateOf(raw: RawParty): TalkParty['state'] {
  if (raw.kind === 'session') return raw.live ? 'at_work' : raw.outcome === 'completed' || (raw.outcome === 'open' && raw.endedKind === 'exited_clean') ? 'finished' : 'stopped';
  if (raw.kind === 'helper') {
    if (raw.finished) return 'finished';
    const sign = raw.lastSignAt ?? raw.startedAt;
    return raw.live && !(raw.processSince && sign && Date.parse(sign) < Date.parse(raw.processSince)) ? 'at_work' : 'stopped';
  }
  // The agent of a chat has a process while it answers.
  return raw.kind === 'chat' && raw.live ? 'at_work' : null;
}

function recordOf(raw: RawParty, recording: TalkRecording): TalkParty['record'] {
  if (raw.kind !== 'session') return null;
  if (raw.agentTool !== 'claude-code' || (raw.record === 'none' && !raw.live)) return 'none';
  if (raw.record === 'read' && !raw.live) return 'read';
  if (!recording.on) return 'off';
  return raw.live ? 'live' : raw.record === 'reading' ? 'reading' : 'waiting';
}

/** Everybody of an answer: who they are, on both sides of each message, and their groups. */
export class Everybody {
  private readonly raw = new Map<string, RawParty>();
  readonly recording: TalkRecording;
  readonly me: string | null;

  /** `names`: inside a session, the helpers by what they are about. Without it everybody is in the group of its session or chat. */
  constructor(private readonly frame: RawFrame, private readonly names: ReturnType<typeof groupHelpers> | null = null, private readonly inside: RawMap['inside'] = {}) {
    for (const party of frame.parties) this.raw.set(party.key, party);
    const { recording } = frame;
    this.recording = { ...recording, notBefore: isoOrNull(recording.notBefore), changedAt: isoOrNull(recording.changedAt) };
    this.me = frame.me === null ? null : talkParty.person(frame.me);
  }

  side(key: string, model?: string | null): TalkSide {
    const kind = parseTalkParty(key)?.kind ?? 'place'; const raw = this.raw.get(key);
    const has = kind !== 'person' && kind !== 'place';
    return { key, kind, name: raw?.name ?? null, title: raw?.title ?? null, model: has ? model ?? raw?.model ?? TALK_MODEL_NOT_KNOWN : null };
  }

  private groupOf(raw: RawParty): TalkGroup | null {
    const { kind, id, helper } = parseTalkParty(raw.key)!;
    if (kind !== 'session' && kind !== 'chat' && kind !== 'helper') return null;
    const worksFor = raw.worksFor ? talkParty.person(raw.worksFor) : null;
    if (this.names) {
      const group = helper === null ? undefined : this.names.get(helper);
      return group ? { key: group.key, kind: 'helpers', id: null, name: group.name, worksFor } : null;
    }
    if (raw.group) return { key: `${raw.group.kind}.${raw.group.id}`, kind: raw.group.kind, id: raw.group.id, name: raw.group.name, worksFor };
    const alone = kind === 'chat' ? 'chat' : 'session';
    return { key: `${alone}.${id}`, kind: alone, id, name: raw.title ?? (kind === 'helper' ? null : raw.name), worksFor };
  }

  groups(): TalkGroup[] {
    const groups = new Map<string, TalkGroup>();
    for (const raw of this.raw.values()) {
      const group = this.groupOf(raw);
      if (group === null) continue;
      const had = groups.get(group.key);
      groups.set(group.key, had ? { ...had, name: had.name ?? group.name, worksFor: had.worksFor === group.worksFor ? had.worksFor : null } : group);
    }
    return [...groups.values()];
  }

  parties(): TalkParty[] {
    return [...this.raw.values()].map((raw) => {
      const { id, helper } = parseTalkParty(raw.key)!; const state = stateOf(raw); const inside = raw.kind === 'session' ? this.inside[id] : undefined;
      return {
        ...this.side(raw.key), models: raw.models?.length ? raw.models : raw.model ? [raw.model] : [], open: raw.open, placeKind: raw.placeKind ?? null,
        teammate: raw.teammate ?? null, worksFor: raw.worksFor ? talkParty.person(raw.worksFor) : null, group: this.groupOf(raw)?.key ?? null,
        number: helper === null ? null : Math.max(1, raw.number ?? 1),
        startedBy: raw.startedBy == null ? null : raw.startedBy === '' ? talkParty.session(id) : talkParty.helper(id, raw.startedBy),
        effort: raw.effort ?? null, startedAt: isoOrNull(raw.startedAt), state,
        endedAt: isoOrNull(raw.endedAt ?? (raw.kind === 'helper' && state !== 'at_work' ? raw.lastSignAt : null)),
        lastSignAt: isoOrNull(raw.lastSignAt), inStep: raw.inStep ?? false, step: raw.step && raw.stepAt ? { words: raw.step, at: iso(raw.stepAt) } : null,
        record: recordOf(raw, this.recording),
        inside: inside ? { helpers: inside.helpers, atWork: inside.atWork, messages: inside.messages, lastAt: iso(inside.lastAt), steps: inside.steps } : null,
      };
    });
  }

  short(raw: RawTold): TalkShort {
    return { id: raw.id, at: iso(raw.at), from: raw.from, kind: raw.kind, purpose: raw.purpose, asks: raw.asks, words: wordsOf(raw.summary, raw.text), arrived: raw.arrived };
  }

  message(raw: RawMessage, pulls: readonly TalkPull[]): TalkMessage {
    const named = pullsNamed(`${raw.summary ?? ''}\n${raw.text}`).flatMap(({ number, repository }) => {
      const hits = pulls.filter((pull) => pull.number === number && (repository === null || pull.repository.toLowerCase() === repository.toLowerCase()));
      // The same number in two repositories: nobody can say which one was meant.
      return hits.length === 1 ? hits : [];
    });
    return {
      id: raw.id, at: iso(raw.at), from: this.side(raw.from, raw.fromModel), to: raw.to === null ? null : this.side(raw.to, raw.toModel), sentTo: raw.sentTo,
      kind: raw.kind, purpose: raw.purpose, asks: raw.asks, summary: raw.summary, text: raw.text, chars: raw.chars, cut: raw.chars > TALK_TEXT_MAX,
      hidden: raw.hidden, arrived: raw.arrived, whyNot: raw.whyNot, place: raw.place, pulls: [...new Map(named.map((pull) => [pull.id, pull])).values()], files: raw.files,
    };
  }

  restarts(): string[] { return this.frame.restarts.map(iso); }
}

/* ------------------------------------------------------------- the answers */

export interface Asked { readonly spaceId: string; readonly readAt: string; readonly from: string; readonly to: string }

export function pairsOf({ spaceId, readAt, from, to }: Asked, raw: RawPairs, all: Everybody): TalkPairs {
  const last = raw.items.at(-1);
  return {
    spaceId, readAt, from, to, me: all.me, recording: all.recording,
    items: raw.items.map((pair) => ({ a: all.side(pair.a, pair.aModel), b: all.side(pair.b, pair.bModel), messages: pair.messages.map((m) => all.short(m)), count: pair.count })),
    parties: all.parties(), groups: all.groups(), agents: raw.agents, messages: raw.messages, total: raw.total,
    next: raw.more && last ? cursorOf(last.lastAt, last.lastId) : null, lastAt: isoOrNull(raw.lastAt),
  };
}

export function listOf({ spaceId, readAt, from, to }: Asked, raw: RawList, all: Everybody, pulls: readonly TalkPull[]): TalkList {
  const last = raw.items.at(-1);
  return {
    spaceId, readAt, from, to, items: raw.items.map((m) => all.message(m, pulls)), parties: all.parties(), restarts: all.restarts(),
    next: raw.more && last ? cursorOf(last.at, last.id) : null, total: raw.total,
  };
}

export function threadOf(spaceId: string, readAt: string, ends: { a: string; b: string }, raw: RawThread, all: Everybody, pulls: readonly TalkPull[]): TalkThread {
  const [first, last] = [raw.items[0], raw.items.at(-1)];
  return {
    spaceId, readAt, a: all.side(ends.a), b: all.side(ends.b), items: raw.items.map((m) => all.message(m, pulls)), parties: all.parties(), restarts: all.restarts(),
    older: raw.older && first ? cursorOf(first.at, first.id) : null, newer: raw.newer && last ? cursorOf(last.at, last.id) : null,
    total: raw.total, firstAt: isoOrNull(raw.firstAt), lastAt: isoOrNull(raw.lastAt),
  };
}

export function openOf({ spaceId, readAt, from, to }: Asked, raw: RawOpen, all: Everybody, pulls: readonly TalkPull[]): TalkOpen {
  const said = (id: string): TalkMessage[] => (raw.told[id] ? [all.message(raw.told[id], pulls)] : []);
  const pair = ({ a, b, messages, from: first, to: last }: RawPair) => ({ a: all.side(a), b: all.side(b), messages, from: iso(first), to: iso(last) });
  const sentences = new Map<string, TalkOpen['inYourName'][number]>();
  // The newest first, so the oldest of several with the same sentence comes last: what the person had said by then stands beside it.
  for (const { id, sentence, yours } of raw.inYourName) {
    const same = sentence.toLowerCase().replace(/\s+/g, ' '); const messages = [...said(id), ...sentences.get(same)?.messages ?? []];
    if (messages.length > 0) sentences.set(same, { sentence, messages, yours: yours.map((y) => ({ at: iso(y.at), text: y.text })) });
  }
  const slowest = raw.slowest && said(raw.slowest.question)[0];
  return {
    spaceId, readAt, from, to, parties: all.parties(), notArrived: raw.notArrived.flatMap(said), inYourName: [...sentences.values()], noAnswer: raw.noAnswer.flatMap(said),
    inCircles: raw.inCircles.map(pair), noSign: raw.noSign.map(({ party, since }) => ({ party: all.side(party), since: iso(since) })), questions: raw.questions,
    slowest: slowest ? { question: slowest, answeredAt: iso(raw.slowest!.answeredAt) } : null, busiest: raw.busiest && pair(raw.busiest),
  };
}

export function mapOf({ spaceId, readAt, from, to }: Asked, session: string | null, stepSeconds: number, raw: RawMap, all: Everybody): TalkMap {
  return {
    spaceId, readAt, from, to, session: session === null ? null : talkParty.session(session), me: all.me, recording: all.recording, messages: raw.messages, stepSeconds,
    parties: all.parties(), groups: all.groups(),
    lines: raw.lines.map((line): TalkLine => ({
      a: all.side(line.a, line.aModel), b: all.side(line.b, line.bModel), fromA: line.fromA, fromB: line.fromB, firstAt: iso(line.firstAt), lastAt: iso(line.lastAt), about: line.about, steps: line.steps,
    })),
    restarts: all.restarts(),
  };
}
