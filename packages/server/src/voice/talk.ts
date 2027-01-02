/**
 * WHAT IS SAID IN A VOICE ROOM, AND WHAT COMES OF IT.
 *
 * Each page turns its own microphone into text and sends the finished sentence, so a line already carries a name and no
 * sound ever arrives here. Somebody in the room switches it on, everybody in it sees that, and only they can read it. It is
 * in memory only, and gone when the room is empty.
 *
 * TWO SPEEDS. After each sentence a decision model may be asked what it was (`judge.ts`), and a card stands there at once.
 * What needs thought goes to the room's own running session, as a message of the person who spoke: that is the voice
 * bridge. Its replies come back into the room, as words and as cards.
 *
 * NOTHING IS DONE HERE. A card is done by the page of the person who presses it, with that person's rights.
 */
import { randomUUID } from 'node:crypto';
import { CollabError, type EntityId, type SpaceId, type VoiceCard, type VoiceDecider, type VoiceEvent, type VoiceHandover, type VoiceTalkSettings, type VoiceTalkState } from '@tm8/contract';

import type { RequestIdentity } from '../http/types.js';
import type { Asked, Judge, Known } from './judge.js';

/** So much of the talk is kept, and shown. */
const KEEP_MS = 15 * 60_000;
const KEEP_LINES = 200;
/** "Catch that" looks so far back. */
const CATCH_MS = 3 * 60_000;
/** Two microphones in one place hear the same sentence within this time. */
const ECHO_MS = 6_000;
/** After this long without an answer the session gets the next message all the same. */
const ANSWER_MS = 90_000;
const REPLIES_MS = 700;
/** The states in which a session can be continued. */
const ENDED = new Set(['exited', 'failed']);
/** The last one may only have lost the connection. */
export const EMPTY_MS = 20_000;
const MAX_TEXT = 1_000;
/** A message in tm8 holds 10,000. */
const MAX_BODY = 9_000;
/** Of what happened, so much is kept to look at; and so much of a message that was sent. */
const KEEP_EVENTS = 120;
const KEEP_BODY = 3_000;
/** Below this the decision model is not sure enough to make a card. */
const SURE = 0.7;

export const TALK_DEFAULTS: VoiceTalkSettings = { sessionId: null, onSubject: true, afterPauseSec: null, everyMin: null, atEnd: true, decides: null };

export interface Speaker { readonly memberId: EntityId; readonly name: string; readonly identity: RequestIdentity }
export interface Reply { readonly id: string; readonly text: string; readonly at: string }

export interface TalkPorts {
  /** Who is in the room now, as the voice server says. */
  present(roomId: EntityId): readonly { memberId: EntityId; name: string }[];
  /** Tells every page in the room that there is something new to read. */
  nudge(roomId: EntityId): void;
  /** Null: no key for a decision model, so nothing is asked after a sentence. */
  judgeFor(by: Speaker, spaceId: SpaceId, wanted: VoiceDecider | null): Promise<{ of: VoiceDecider; judge: Judge } | null>;
  known(by: Speaker, spaceId: SpaceId): Promise<Known>;
  /** As that person may see it. */
  session(by: Speaker, spaceId: SpaceId, sessionId: EntityId): Promise<{ title: string; status: string } | null>;
  /** The session has ended: continued, or where that fails another one of the same teammate. As that person, with their rights. */
  wake(by: Speaker, spaceId: SpaceId, sessionId: EntityId, title: string): Promise<{ sessionId: EntityId; anew: boolean }>;
  /** As that person. Answers the id of the message. */
  post(by: Speaker, sessionId: EntityId, body: string): Promise<string>;
  /** What the session answered to those messages, oldest first. */
  replies(by: Speaker, toMessageIds: readonly string[]): Promise<readonly Reply[]>;
  load(roomId: EntityId): Promise<VoiceTalkSettings | null>;
  save(roomId: EntityId, settings: VoiceTalkSettings): Promise<void>;
  log?(message: string): void;
}

interface Line { id: string; memberId: EntityId; name: string; text: string; at: number; level: number; typed: boolean }
type Why = VoiceHandover;
type Happened = VoiceEvent extends infer One ? (One extends VoiceEvent ? Omit<One, 'id' | 'at'> : never) : never;
/** `seenBy`: of a card that is shown to one person. `hides`: words in it that are about such cards. */
type Kept = VoiceEvent & { seenBy?: EntityId | null; hides?: readonly News[] };
interface News { readonly text: string; readonly seenBy: EntityId | null }

interface Room {
  readonly id: EntityId; readonly title: string; readonly spaceId: SpaceId;
  settings: VoiceTalkSettings;
  onBy: string | null;
  lines: Line[];
  cards: (VoiceCard & { seenBy: EntityId | null })[];
  said: Reply[];
  sentIds: string[];
  seen: Set<string>;
  /** Up to where the session has the talk. */
  sentUpTo: number;
  waitingSince: number | null;
  /** Of the lines it does not have: something other than small talk. */
  worth: boolean;
  judged: boolean | null;
  /** What happened to cards since the last message. */
  news: News[];
  events: Kept[];
  deciding: number;
  waking: boolean;
  sentAt: number | null;
  spent: VoiceTalkState['spent'];
  last: Speaker | null;
  told: boolean;
  posting: Promise<void>;
  timers: { empty?: NodeJS.Timeout; pause?: NodeJS.Timeout; time?: NodeJS.Timeout; replies?: NodeJS.Timeout };
  asking: boolean;
}

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
/** How much of the shorter one is in the other. Short answers are never an echo: "yes" and "yes" are two people. */
export function sameWords(a: string, b: string): number {
  const [few, many] = [words(a), words(b)].sort((x, y) => x.length - y.length) as [string[], string[]];
  if (few.length < 4) return 0;
  const left = [...many];
  let hits = 0;
  for (const word of few) { const at = left.indexOf(word); if (at >= 0) { hits += 1; left.splice(at, 1); } }
  return hits / few.length;
}

/** "tm8" as it is written once the person's own words have put it right, and as it is heard without them. */
export const calls = (text: string): boolean => /(?<![\p{L}\p{N}])(?:tm[\s-]?8|t[\s.]?m[\s.]?(?:8|eight|ate))(?![\p{L}\p{N}])/iu.test(text);

/** `TASK: title | for: name | more`, each on a line of its own. The rest is what is said. */
export function readReply(text: string): { said: string; tasks: { title: string; forName: string | null; text: string }[] } {
  const tasks: { title: string; forName: string | null; text: string }[] = [];
  const rest: string[] = [];
  for (const line of text.split('\n')) {
    const found = /^\s*(?:[-*]\s*)?TASK:\s*(.+)$/.exec(line);
    if (!found) { rest.push(line); continue; }
    const [title = '', ...more] = found[1]!.split('|').map((one) => one.trim());
    const who = more.find((one) => /^for:/i.test(one));
    if (title) tasks.push({ title: title.slice(0, 240), forName: who?.replace(/^for:\s*/i, '') || null, text: more.filter((one) => one !== who).join('\n') });
  }
  return { said: rest.join('\n').trim(), tasks };
}

export class VoiceTalk {
  private readonly rooms = new Map<EntityId, Room>();

  constructor(private readonly ports: TalkPorts, private readonly now: () => number = Date.now) {}

  async state(room: { id: EntityId; title: string; spaceId: SpaceId }, by: Speaker): Promise<VoiceTalkState> {
    return this.view(await this.open(room, by), by);
  }

  async listen(at: { id: EntityId; title: string; spaceId: SpaceId }, by: Speaker, on: boolean): Promise<VoiceTalkState> {
    const room = await this.open(at, by);
    room.onBy = on ? by.name : null;
    if (on) this.beat(room); else this.rest(room);
    this.ports.nudge(room.id);
    return this.view(room, by);
  }

  async set(at: { id: EntityId; title: string; spaceId: SpaceId }, by: Speaker, change: Partial<VoiceTalkSettings>): Promise<VoiceTalkState> {
    const room = await this.open(at, by);
    if (change.sessionId && !(await this.ports.session(by, room.spaceId, change.sessionId))) throw new CollabError('not_found', 'no such session in this Space');
    const settings = { ...room.settings, ...change };
    if (settings.sessionId !== room.settings.sessionId) Object.assign(room, { told: false, sentIds: [], waitingSince: null });
    room.settings = settings;
    await this.ports.save(room.id, settings);
    if (room.onBy) this.beat(room);
    this.ports.nudge(room.id);
    return this.view(room, by);
  }

  /** A finished sentence. `typed`: written in the room and not spoken, and then it is meant for tm8. */
  async say(at: { id: EntityId; title: string; spaceId: SpaceId }, by: Speaker, said: { text: string; level: number; typed: boolean }): Promise<VoiceTalkState> {
    const room = await this.open(at, by);
    const text = said.text.trim().slice(0, MAX_TEXT);
    if (!text) return this.view(room, by);
    if (!room.onBy && !said.typed) throw new CollabError('conflict', 'tm8 does not listen in this room');
    const now = this.now();
    if (!said.typed) {
      /* One microphone heard two people. The louder one is who spoke. */
      const twin = room.lines.find((line) => line.memberId !== by.memberId && !line.typed && now - line.at < ECHO_MS && sameWords(line.text, text) >= 0.75);
      if (twin && twin.level >= said.level) return this.view(room, by);
      if (twin) room.lines = room.lines.filter((line) => line !== twin);
    }
    const line: Line = { id: randomUUID(), memberId: by.memberId, name: by.name, text, at: now, level: said.level, typed: said.typed };
    room.lines = [...room.lines, line].filter((one) => now - one.at < KEEP_MS).slice(-KEEP_LINES);
    room.last = by;
    this.tell(room, { what: 'heard', name: by.name, text, typed: said.typed });
    this.ports.nudge(room.id);
    if (said.typed || calls(text)) this.flush(room, 'called', by);
    else void this.judge(room, line, by).catch((cause) => this.ports.log?.(`[voice] a sentence was not judged: ${String(cause)}`));
    this.pause(room);
    return this.view(room, by);
  }

  /** "Catch that": the session looks at the last minutes, also at what it has read already. */
  async catchThat(at: { id: EntityId; title: string; spaceId: SpaceId }, by: Speaker): Promise<VoiceTalkState> {
    const room = await this.open(at, by);
    if (!room.settings.sessionId) throw new CollabError('conflict', 'no session is connected to this room');
    this.flush(room, 'called', by, `${by.name} pressed "Catch that". Look at the talk of the last minutes and answer with what should become a task, each as a TASK line.`, CATCH_MS);
    return this.view(room, by);
  }

  async endCard(at: { id: EntityId; title: string; spaceId: SpaceId }, by: Speaker, cardId: string, end: 'done' | 'no', entityId: EntityId | null): Promise<VoiceTalkState> {
    const room = await this.open(at, by);
    const card = room.cards.find((one) => one.id === cardId);
    if (!card || card.state !== 'open') return this.view(room, by);
    card.state = end;
    card.entityId = entityId;
    card.endedBy = by.name;
    room.news.push({ seenBy: card.seenBy, text: end === 'done' ? `${by.name} pressed Create on "${card.title}"${entityId ? `: it is task ${entityId}` : ''}.` : `${by.name} pressed No on "${card.title}".` });
    this.tell(room, { what: 'pressed', name: by.name, title: card.title, end }, { seenBy: card.seenBy });
    this.ports.nudge(room.id);
    return this.view(room, by);
  }

  /** Somebody says that the decision model was wrong there, or takes it back. */
  async mark(at: { id: EntityId; title: string; spaceId: SpaceId }, by: Speaker, eventId: string, wrong: boolean): Promise<VoiceTalkState> {
    const room = await this.open(at, by);
    const event = room.events.find((one) => one.id === eventId);
    if (event?.what === 'decided' && event.wrong !== wrong) {
      event.wrong = wrong;
      room.spent.wrong += wrong ? 1 : -1;
      this.ports.nudge(room.id);
    }
    return this.view(room, by);
  }

  /** The voice server told of a coming or going. */
  changed(roomId: EntityId): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    clearTimeout(room.timers.empty);
    if (this.ports.present(roomId).length === 0) room.timers.empty = setTimeout(() => void this.over(roomId), EMPTY_MS).unref();
  }

  /** Nothing of what was said stays. */
  private async over(roomId: EntityId): Promise<void> {
    const room = this.rooms.get(roomId);
    if (!room || this.ports.present(roomId).length > 0) return;
    if (room.settings.atEnd && room.last && room.onBy) this.flush(room, 'end', room.last);
    this.rest(room);
    this.rooms.delete(roomId);
    await room.posting;
  }

  stop(): void { for (const room of this.rooms.values()) this.rest(room); }

  /* -- inside ---------------------------------------------------------------- */

  private async open(at: { id: EntityId; title: string; spaceId: SpaceId }, by: Speaker): Promise<Room> {
    if (!this.ports.present(at.id).some((one) => one.memberId === by.memberId)) throw new CollabError('forbidden', 'only those who are in the room can do this');
    const there = this.rooms.get(at.id);
    if (there) return there;
    const settings = { ...TALK_DEFAULTS, ...(await this.ports.load(at.id)) };
    const room: Room = this.rooms.get(at.id) ?? {
      ...at, settings, onBy: null, lines: [], cards: [], said: [], sentIds: [], seen: new Set(), sentUpTo: 0, waitingSince: null, worth: false, judged: null,
      news: [], events: [], deciding: 0, waking: false, sentAt: null, spent: { asked: 0, failed: 0, usd: 0, wrong: 0 }, last: null, told: false, posting: Promise.resolve(), timers: {}, asking: false,
    };
    this.rooms.set(at.id, room);
    return room;
  }

  private async view(room: Room, by: Speaker): Promise<VoiceTalkState> {
    const { sessionId } = room.settings;
    /* Somebody else may have connected one that this person may not open. It answers them all the same. */
    const session = sessionId ? await this.ports.session(by, room.spaceId, sessionId) ?? { title: 'A session you cannot open', status: 'hidden' } : null;
    const open = room.cards.filter((card) => card.state === 'open');
    const mine = (card: Room['cards'][number]) => card.seenBy === null || card.seenBy === by.memberId;
    return {
      on: room.onBy !== null, onBy: room.onBy, settings: room.settings, judges: room.judged,
      session: sessionId && session ? { id: sessionId, title: session.title, status: session.status } : null,
      waits: room.waitingSince !== null,
      lines: room.lines.map(({ id, memberId, name, text, at, typed }) => ({ id, memberId, name, text, at: new Date(at).toISOString(), typed })),
      cards: room.cards.filter(mine).map(({ seenBy: _, ...card }) => card),
      others: open.filter((card) => !mine(card)).length,
      said: room.said,
      events: room.events.filter((one) => !one.seenBy || one.seenBy === by.memberId).map(({ seenBy: _, hides, ...one }) => {
        if (one.what !== 'sent' || !hides) return one;
        return { ...one, body: hides.reduce((body, news) => (news.seenBy && news.seenBy !== by.memberId ? body.replace(news.text, '(About a card that is shown to somebody else.)') : body), one.body) };
      }),
      deciding: room.deciding,
      waking: room.waking,
      waitsSince: room.waitingSince === null ? null : new Date(room.waitingSince).toISOString(),
      unsent: room.lines.filter((line) => line.at > room.sentUpTo).length,
      spent: { ...room.spent },
    };
  }

  private tell(room: Room, happened: Happened, more: Pick<Kept, 'seenBy' | 'hides'> = {}): void {
    room.events = [...room.events, { ...happened, ...more, id: randomUUID(), at: new Date(this.now()).toISOString() } as Kept].slice(-KEEP_EVENTS);
  }

  private beat(room: Room): void {
    clearInterval(room.timers.time);
    const { everyMin } = room.settings;
    if (everyMin) room.timers.time = setInterval(() => { if (room.last) this.flush(room, 'time', room.last); }, everyMin * 60_000).unref();
  }

  private pause(room: Room): void {
    clearTimeout(room.timers.pause);
    const { afterPauseSec } = room.settings;
    if (afterPauseSec) room.timers.pause = setTimeout(() => { if (room.last) this.flush(room, 'pause', room.last); }, afterPauseSec * 1_000).unref();
  }

  private rest(room: Room): void { clearInterval(room.timers.time); clearTimeout(room.timers.pause); clearInterval(room.timers.replies); delete room.timers.replies; }

  private async judge(room: Room, line: Line, by: Speaker): Promise<void> {
    const model = await this.ports.judgeFor(by, room.spaceId, room.settings.decides);
    room.judged = model !== null;
    if (!model) { room.worth = true; return; }
    const known = await this.ports.known(by, room.spaceId);
    const at = room.lines.indexOf(line);
    let asked: Asked = { ms: 0, usd: 0, why: 'no_answer', called: 0, closed: 0 };
    room.deciding += 1;
    this.ports.nudge(room.id);
    const found = await model.judge({ line: { name: line.name, text: line.text }, before: room.lines.slice(Math.max(0, at - 8), at).map(({ name, text }) => ({ name, text })), known }, (one) => { asked = one; })
      .finally(() => { room.deciding -= 1; });
    room.spent = { ...room.spent, asked: room.spent.asked + 1, failed: room.spent.failed + (found ? 0 : 1), usd: room.spent.usd + asked.usd };
    const who = found?.forId ? known.people.find((one) => one.id === found.forId) ?? null : null;
    const task = found?.taskId ? known.tasks.find((one) => one.id === found.taskId) ?? null : null;
    const twice = room.cards.some((card) => sameWords(card.title, line.text) >= 0.6);
    const then: (VoiceEvent & { what: 'decided' })['then'] = [];
    if (found?.kind === 'task') then.push(found.sure < SURE ? 'unsure' : twice ? 'twice' : 'card');
    if (found?.called) then.push('called');
    else if (found?.closed && room.settings.onSubject) then.push('subject');
    else if (found?.kind !== 'talk') then.push('kept');
    this.tell(room, {
      what: 'decided', by: model.of, text: `${line.name}: ${line.text}`, ms: asked.ms, usd: asked.usd, why: asked.why, wrong: false, then: then.length > 0 ? then : ['nothing'],
      answer: found && { kind: found.kind, sure: found.sure, forName: who?.name ?? null, taskTitle: task?.title ?? null, called: asked.called, closed: asked.closed },
    });
    this.ports.nudge(room.id);
    if (!found) { room.worth = true; return; }
    if (found.kind !== 'talk') room.worth = true;
    if (then.includes('card')) {
      this.card(room, {
        kind: task ? 'add' : 'task', title: line.text, text: '', from: `${line.name}: ${line.text}`, by: model.of,
        forId: who?.id ?? null, forName: who?.name ?? null, taskId: task?.id ?? null, taskTitle: task?.title ?? null,
        /* The one it concerns: who is to do it, if they are here, and else who said it. */
        seenBy: who && this.ports.present(room.id).some((one) => one.memberId === who.id) ? who.id : line.memberId,
      });
    }
    if (found.called) this.flush(room, 'called', by);
    else if (found.closed && room.settings.onSubject) this.flush(room, 'subject', by);
  }

  private card(room: Room, card: Omit<Room['cards'][number], 'id' | 'state' | 'entityId' | 'endedBy'>): void {
    this.tell(room, { what: 'card', by: card.by, title: card.title }, { seenBy: card.seenBy });
    room.cards = [...room.cards, { ...card, id: randomUUID(), state: 'open' as const, entityId: null, endedBy: null }].slice(-40);
    this.ports.nudge(room.id);
  }

  private flush(room: Room, why: Why, by: Speaker, order: string | null = null, back = 0): void {
    room.posting = room.posting.then(async () => {
      let { sessionId } = room.settings;
      if (!sessionId) { if (why === 'called') this.hold(room, why, 'nobody'); return; }
      const now = this.now();
      const open = () => room.lines.filter((line) => line.at > room.sentUpTo || (back > 0 && now - line.at < back));
      let lines = open();
      if (why !== 'called') {
        if (lines.length === 0) return;
        if (!room.worth) return this.hold(room, why, 'talk');
        /* It still thinks about the last one. What was said meanwhile goes with the next. */
        if (why !== 'end' && room.waitingSince !== null && now - room.waitingSince < ANSWER_MS) return this.hold(room, why, 'busy');
      }
      try {
        /* Nobody hears an answer when all have left, so nothing is started for that. */
        if (why !== 'end') sessionId = await this.awake(room, by, sessionId);
        lines = open();
        const upTo = room.lines.at(-1)?.at ?? room.sentUpTo;
        const news = room.news;
        const body = messageFor(room, why, lines, news.map((one) => one.text), order, by);
        const id = await this.ports.post(by, sessionId, body);
        this.tell(room, { what: 'sent', why, lines: lines.length, body: body.length > KEEP_BODY ? `${body.slice(0, KEEP_BODY)} …` : body }, { hides: news });
        room.sentAt = now;
        room.sentIds = [...room.sentIds, id].slice(-50);
        room.sentUpTo = upTo;
        room.told = true;
        room.worth = false;
        room.news = room.news.slice(news.length);
        room.waitingSince = why === 'called' ? now : room.waitingSince;
        this.hear(room, by);
      } catch (cause) {
        this.ports.log?.(`[voice] the talk did not reach session ${sessionId}: ${cause instanceof Error ? cause.message : String(cause)}`);
        this.tell(room, { what: 'trouble', text: 'The session could not be reached.' });
        room.said = [...room.said, { id: randomUUID(), text: 'The session could not be reached. Choose another one.', at: new Date(now).toISOString() }].slice(-30);
      }
      this.ports.nudge(room.id);
    });
  }

  /** The session that gets the message. One that has ended is continued first. */
  private async awake(room: Room, by: Speaker, sessionId: EntityId): Promise<EntityId> {
    const session = await this.ports.session(by, room.spaceId, sessionId);
    if (!session || !ENDED.has(session.status)) return sessionId;
    const since = this.now();
    room.waking = true;
    this.ports.nudge(room.id);
    try {
      const woke = await this.ports.wake(by, room.spaceId, sessionId, `Voice room ${room.title}`);
      this.tell(room, { what: 'woke', anew: woke.anew, ms: Math.max(0, this.now() - since) });
      /* Somebody chose another one meanwhile, or none. That holds from the next message on. */
      if (!woke.anew || room.settings.sessionId !== sessionId) return woke.sessionId;
      /* It knows nothing: it gets the rules of the room, and what was said in the last minutes. */
      Object.assign(room, { told: false, sentUpTo: 0, waitingSince: null });
      room.settings = { ...room.settings, sessionId: woke.sessionId };
      room.said = [...room.said, { id: randomUUID(), text: 'The last session could not be continued. A new one answers now, and knows the last minutes of this talk.', at: new Date(this.now()).toISOString() }].slice(-30);
      await this.ports.save(room.id, room.settings);
      return woke.sessionId;
    } finally { room.waking = false; }
  }

  private hold(room: Room, why: Why, because: 'talk' | 'busy' | 'nobody'): void {
    this.tell(room, { what: 'held', why, because });
    this.ports.nudge(room.id);
  }

  /** Looks for answers as long as the room stands. */
  private hear(room: Room, by: Speaker): void {
    clearInterval(room.timers.replies);
    room.timers.replies = setInterval(() => {
      if (room.asking) return;
      room.asking = true;
      void this.ports.replies(by, room.sentIds).then((all) => {
        const fresh = all.filter((one) => !room.seen.has(one.id));
        if (fresh.length === 0) return;
        for (const one of fresh) {
          room.seen.add(one.id);
          const { said, tasks } = readReply(one.text);
          this.tell(room, { what: 'answered', text: said || one.text, ms: room.sentAt === null ? null : Math.max(0, this.now() - room.sentAt) });
          if (said) room.said = [...room.said, { ...one, text: said }].slice(-30);
          for (const task of tasks) this.card(room, { kind: 'task', title: task.title, text: task.text, from: null, by: 'claude', forId: null, forName: task.forName, taskId: null, taskTitle: null, seenBy: null });
        }
        room.waitingSince = null;
        this.ports.nudge(room.id);
      }).catch((cause) => this.ports.log?.(`[voice] answers could not be read: ${String(cause)}`)).finally(() => { room.asking = false; });
    }, REPLIES_MS).unref();
  }
}

const WHY: Readonly<Record<Why, string>> = {
  called: 'You were spoken to.', subject: 'They went on to something else.', pause: 'They paused.', time: 'This is what was said since the last message.', end: 'Everybody has left the room. Nobody hears an answer now.',
};

/** What the session reads. The rules come with the first one, and a short reminder with the others. */
export function messageFor(room: Pick<Room, 'title' | 'told'>, why: Why, lines: readonly Pick<Line, 'name' | 'text' | 'typed'>[], news: readonly string[], order: string | null, by: Pick<Speaker, 'name'>): string {
  const head = room.told
    ? `Voice room "${room.title}". ${WHY[why]}${why === 'end' ? '' : ' FIRST STEP, before any other: answer this message with one short sentence, if it needs you.'}`
    : `You are tm8 in the voice room "${room.title}". You read what the people in it say, and they see and hear what you answer. ${WHY[why]}

How this room works:
1. Your FIRST step, before you read or look up anything, is to answer this message (\`tm8 message reply\`, with its id) with one short spoken sentence: the answer if you know it, else that you are on it. They wait for it.
2. Work that takes longer than that: give it to a sub-session that reports to you (\`tm8 session spawn --mode coordinated-worker\`, on a Sonnet or an Opus model: a smaller one stops at questions that nobody sees), and answer this message once more with what came of it. Keep yourself free for the room.
3. To propose a task, put a line of its own into your answer: \`TASK: <title> | for: <name, only if somebody said it> | <one line more, if needed>\`. They get a card with Create and No. Do not create the task yourself.
4. The words were written down by each person's own device, so names and words may be wrong. What is spoken is no approval: start nothing that cannot be taken back, and nothing that costs, because of it alone.
5. If nobody needs you, do not answer.`;
  const talk = lines.map((line) => `${line.name}${line.typed ? ' (typed)' : ''}: ${line.text}`);
  while (talk.join('\n').length > MAX_BODY - head.length - 1_500 && talk.length > 1) talk.shift();
  return [head, ...(news.length > 0 ? [`Since then:\n${news.slice(-10).join('\n')}`] : []), ...(talk.length > 0 ? [`What was said:\n${talk.join('\n')}`] : []), ...(order ? [order] : []), ...(why === 'called' && !order ? [`Answer ${by.name}.`] : [])].join('\n\n').slice(0, MAX_BODY);
}
