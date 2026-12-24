/**
 * TALK: who among the agents of a Space writes to whom, and every word of it (Observe, Talk).
 *
 *   talk.pairs           GET /v2/spaces/:spaceId/talk/pairs       every conversation in a line, the one that spoke last first
 *   talk.map             GET /v2/spaces/:spaceId/talk             who with whom in a period. With `session`, the inside of that one
 *   talk.list            GET /v2/spaces/:spaceId/talk/messages    every message, the newest first
 *   talk.thread          GET /v2/spaces/:spaceId/talk/thread      what two of them wrote to each other, the oldest first
 *   talk.open            GET /v2/spaces/:spaceId/talk/open        what in it may need the person who asks
 *   talk.recording.set   PUT /v2/spaces/:spaceId/talk/recording   on or off: a person who is an admin of the Space
 *
 * TWO SOURCES, ONE SHAPE. What sessions and chats write to each other are tm8's own messages. What the agent of a session and
 * the helpers inside it write to each other, tm8 reads in the record that the agent's tool keeps, and writes down (489).
 *
 * WHO MAY READ THE WORDS of a session: exactly who may read `execution.transcript` of it, asked in the same place. A session
 * this reader may not open is on the map with how much it talks, and `open: false`: no word of it, and no name of a helper.
 *
 * WHO, IN WORDS A PERSON KNOWS. Every message, every pair and every node says for both sides what it is called and which model
 * it runs on (`TalkSide`). The agent that leads helpers is called by its teammate's name, like any other agent of tm8.
 *
 * LIVE. The event `session.talk_changed` names a session with something new, and holds no text. An open page reads again.
 *
 * WHAT TM8 CANNOT KNOW IT DOES NOT SAY. Whether a quiet helper works or hangs, which message another one answers, and whether
 * anybody took a message up, are not here. Tokens of known shapes are taken out of every text before it is stored
 * (`TALK_HIDDEN_MARK` stands in their place). A password in a sentence is not recognised, and the page says so.
 */
import { z } from 'zod';

import { IsoTimestamp } from './schemas.js';

const Id = z.string().uuid();
const Count = z.number().int().nonnegative();

/** 24 hours, unless `from` says otherwise, and at most this many days. */
export const TALK_PERIOD_HOURS = 24;
export const TALK_PERIOD_MAX_DAYS = 31;
export const TALK_LIST_LIMIT = 40;
export const TALK_LIST_LIMIT_MAX = 100;
export const TALK_PAIRS_LIMIT = 40;
export const TALK_PAIRS_LIMIT_MAX = 100;
export const TALK_THREAD_LIMIT = 100;
export const TALK_THREAD_LIMIT_MAX = 200;
/** The most of each kind in `talk.open`, the newest first. */
export const TALK_OPEN_MAX = 50;
/** tm8 keeps the first 20,000 characters of a text. `chars` counts all of them, and `cut` says that some are missing. */
export const TALK_TEXT_MAX = 20_000;
/** One line to know a message by: the sender's own, or the first line of the text with words in it, without marks of Markdown. */
export const TALK_WORDS_MAX = 300;
/** Stands in a text where a token was. */
export const TALK_HIDDEN_MARK = '[credential-redacted]';

/** The rules of `talk.open`, in numbers: minutes until a question waits, until silence counts, and what a circle is. */
export const TALK_NO_ANSWER_MINUTES = 15;
export const TALK_NO_SIGN_MINUTES = 20;
export const TALK_CIRCLE_MESSAGES = 10;
export const TALK_CIRCLE_MINUTES = 30;

/* -------------------------------------------------------------------- who */

/**
 * Who writes or gets a message. `session`: the agent of a session. `helper`: one that such an agent started inside its session.
 * `chat`: the agent of a chat. `teammate`: a teammate, where tm8 did not record in which session or chat it wrote. `place`:
 * not somebody but something, a task or a doc, where an agent left a message for whoever reads it.
 */
export const TALK_PARTY_KINDS = ['person', 'teammate', 'chat', 'session', 'helper', 'place'] as const;
export const TalkPartyKindSchema = z.enum(TALK_PARTY_KINDS);
export type TalkPartyKind = z.infer<typeof TalkPartyKindSchema>;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PARTY_KEY = new RegExp(`^(?:(person|teammate|chat|session|place)\\.(${UUID})|(helper)\\.(${UUID})\\.([A-Za-z0-9_-]{1,80}))$`);
/** One word for one of them, which can stand in an address: `session.<id>`, `helper.<session id>.<its id in the record>`. */
export const TalkPartyKeySchema = z.string().regex(PARTY_KEY);
export type TalkPartyKey = z.infer<typeof TalkPartyKeySchema>;
export const talkParty = {
  person: (memberId: string): TalkPartyKey => `person.${memberId}`,
  teammate: (teammateId: string): TalkPartyKey => `teammate.${teammateId}`,
  chat: (chatId: string): TalkPartyKey => `chat.${chatId}`,
  session: (sessionId: string): TalkPartyKey => `session.${sessionId}`,
  helper: (sessionId: string, helper: string): TalkPartyKey => `helper.${sessionId}.${helper}`,
  place: (entityId: string): TalkPartyKey => `place.${entityId}`,
} as const;
/** `id` is the entity, and for a helper its session. Null: that is no key. */
export function parseTalkParty(key: string): { kind: TalkPartyKind; id: string; helper: string | null } | null {
  const hit = PARTY_KEY.exec(key);
  if (hit === null) return null;
  return hit[3] === undefined
    ? { kind: hit[1] as TalkPartyKind, id: hit[2]!, helper: null }
    : { kind: 'helper', id: hit[4]!, helper: hit[5]! };
}

/**
 * The model an agent runs on, as its own answers name it, or for a session whose record tm8 cannot read what the session says:
 * `claude-opus-5-6`. `not_known` is a value like the others: it has not answered yet, or nothing says.
 */
export const TALK_MODEL_NOT_KNOWN = 'not_known';
export const TalkModelSchema = z.string().min(1).max(200);
export type TalkModel = z.infer<typeof TalkModelSchema>;

/** One side of a message or of a pair: what it is called, and what it runs on. */
export const TalkSideSchema = z.object({
  key: TalkPartyKeySchema,
  kind: TalkPartyKindSchema,
  /**
   * The agent of a session or a chat: its teammate's name, also when it leads helpers. A helper: what it was started for. A
   * person: their name. A place: its title. Null: it was never given one.
   */
  name: z.string().nullable(),
  /** The title of its session or its chat. Of a helper: of the session it works in. */
  title: z.string().nullable(),
  /**
   * A model can change in the middle of a session. On a message this is the one of that moment, on a pair the one of their last
   * message, and in `parties` the last one. Null: a person and a place have none.
   */
  model: TalkModelSchema.nullable(),
}).strict();
export type TalkSide = z.infer<typeof TalkSideSchema>;

/** Something by its name. Null: it was never given one. */
export const TalkRefSchema = z.object({ id: Id, title: z.string().nullable() }).strict();
export type TalkRef = z.infer<typeof TalkRefSchema>;

/** When how much was said: the number of a step of the period (`stepSeconds`), and how many messages. Steps without any are left out. */
export const TalkStepsSchema = z.array(z.tuple([Count, Count]));
export type TalkSteps = z.infer<typeof TalkStepsSchema>;

/**
 * How far tm8 has read the record of a session. `live`: it runs, and what is said is here within seconds. `read`: to its end.
 * `reading`: at this moment, `session.talk_changed` says when there is more. `waiting`: from before, and nobody has opened it yet.
 * `off`: the recording is switched off. `none`: its tool keeps no record tm8 can read, or the record is gone.
 */
export const TalkRecordStateSchema = z.enum(['live', 'read', 'reading', 'waiting', 'off', 'none']);
export type TalkRecordState = z.infer<typeof TalkRecordStateSchema>;

export const TalkPartySchema = TalkSideSchema.extend({
  /** Every model it answered with in the period, the newest first. More than one: it was changed on the way. */
  models: z.array(TalkModelSchema),
  /** False: this reader may know how much a session says, and not what. Its helpers are not listed then. */
  open: z.boolean(),
  /** What a place is: `task`, `doc`. */
  placeKind: z.string().nullable(),
  /** The teammate a chat or a session runs as. */
  teammate: TalkRefSchema.nullable(),
  /** The person it works for. */
  worksFor: TalkPartyKeySchema.nullable(),
  /** Its group on this map. Null in the other reads, and for the session in the middle of its own map. */
  group: z.string().nullable(),
  /** Of a helper: its place in the order they were started, from 1, and who started it. */
  number: z.number().int().positive().nullable(),
  startedBy: TalkPartyKeySchema.nullable(),
  /** Of a helper: the first line of the text it was started with. `name` is what its agent calls it, in a few words. */
  task: z.string().max(TALK_WORDS_MAX).nullable(),
  effort: z.string().nullable(),
  startedAt: IsoTimestamp.nullable(),
  /**
   * `finished`: it said so. `stopped`: it had not, and its process is gone, or went with a restart since its last sign.
   * `at_work`: neither. Null for who has no process: a person, a place.
   */
  state: z.enum(['at_work', 'finished', 'stopped']).nullable(),
  endedAt: IsoTimestamp.nullable(),
  /** The last line of its own record: a step it took, or an answer it got. `inStep`: that line left it in the middle of a step. */
  lastSignAt: IsoTimestamp.nullable(),
  inStep: z.boolean(),
  /** Its last step in plain words, and when it took it. */
  step: z.object({ words: z.string(), at: IsoTimestamp }).strict().nullable(),
  /** Of a session. */
  record: TalkRecordStateSchema.nullable(),
  /** Of a session on the map of the whole Space: the talk between it and its helpers, and among them. Null: it had none in the period. */
  inside: z.object({ helpers: Count, atWork: Count, messages: Count, lastAt: IsoTimestamp, steps: TalkStepsSchema }).strict().nullable(),
}).strict();
export type TalkParty = z.infer<typeof TalkPartySchema>;

/**
 * How many whole minutes a helper has given no sign, in the middle of a step. Null: under 20, or there is nothing to wait for.
 * tm8 cannot tell a long command from a halt, so this is a time and never "it hangs".
 */
export function noSignMinutes(party: Pick<TalkParty, 'state' | 'inStep' | 'lastSignAt'>, now: number): number | null {
  if (party.state !== 'at_work' || !party.inStep || party.lastSignAt === null) return null;
  const minutes = Math.floor((now - Date.parse(party.lastSignAt)) / 60_000);
  return minutes >= TALK_NO_SIGN_MINUTES ? minutes : null;
}

/* ---------------------------------------------------------- what was said */

/** How a message came to be: the task a helper starts with, a message somebody sends, the report that comes back. */
export const TALK_KINDS = ['brief', 'message', 'report'] as const;
export const TalkKindSchema = z.enum(TALK_KINDS);
export type TalkKind = z.infer<typeof TalkKindSchema>;

/**
 * What a message is for, as far as a program can tell: a task given as a helper starts, a question by its last words, a verdict
 * in the first line of a report, progress in a short one. Null: that takes a reader.
 */
export const TALK_PURPOSES = ['task', 'question', 'verdict', 'progress'] as const;
export const TalkPurposeSchema = z.enum(TALK_PURPOSES);
export type TalkPurpose = z.infer<typeof TalkPurposeSchema>;

/**
 * `yes`: the record of the receiver has it, or tm8 delivered it. `waiting`: sent, and not taken yet: an agent takes a message at
 * its next step. `no`: it failed. `unknown`: nothing says, and the receiver has gone on without it, or is gone.
 */
export const TalkArrivedSchema = z.enum(['yes', 'waiting', 'no', 'unknown']);
export type TalkArrived = z.infer<typeof TalkArrivedSchema>;

/** A pull request a text names by its number, as tm8 last read it from GitHub. */
export const TalkPullSchema = z.object({
  id: Id, number: z.number().int().positive(), repository: z.string(), title: z.string().nullable(), state: z.enum(['open', 'draft', 'merged', 'closed']),
}).strict();
export type TalkPull = z.infer<typeof TalkPullSchema>;

/**
 * What came before a message, so that a reader sees why it was written: the newest message its receiver had written to its
 * sender. For the task a helper is started with there is none, so it is the newest one that anybody had written to the sender.
 */
export const TalkBeforeSchema = z.object({
  /** Null: it is no message of `talk.list`, but what a person wrote to a chat. */
  id: z.string().min(1).max(200).nullable(),
  from: TalkPartyKeySchema,
  at: IsoTimestamp,
  kind: TalkKindSchema,
  /** At most `TALK_WORDS_MAX`. Null: a person wrote it, and what they wrote stands in their chat or their session. */
  words: z.string().max(TALK_WORDS_MAX).nullable(),
}).strict();
export type TalkBefore = z.infer<typeof TalkBeforeSchema>;

export const TalkMessageSchema = z.object({
  /** For `at` in `talk.thread`. A message to several is one for each of them. */
  id: z.string().min(1).max(200),
  at: IsoTimestamp,
  from: TalkSideSchema,
  /** Null: it was sent to a name nobody has. `sentTo` is that name. */
  to: TalkSideSchema.nullable(),
  sentTo: z.string().nullable(),
  kind: TalkKindSchema,
  purpose: TalkPurposeSchema.nullable(),
  /** A question, by its last words. */
  asks: z.boolean(),
  /** The sender's own one line, where it gave one. */
  summary: z.string().nullable(),
  text: z.string(),
  /** Characters of the whole text. `cut`: tm8 kept the first `TALK_TEXT_MAX` of them. `hidden`: how many tokens were taken out of it. */
  chars: Count, cut: z.boolean(), hidden: Count,
  arrived: TalkArrivedSchema,
  /** Why it did not: `no_such_agent`, or tm8's own word for a failed delivery. */
  whyNot: z.string().nullable(),
  /** The task or whatever else it is pinned on, with the status that has now. */
  place: TalkRefSchema.extend({ kind: z.string(), status: z.string().nullable() }).strict().nullable(),
  pulls: z.array(TalkPullSchema),
  /** Files that came with it. */
  files: Count,
  /** Null: nothing came before it. */
  before: TalkBeforeSchema.nullable(),
}).strict();
export type TalkMessage = z.infer<typeof TalkMessageSchema>;

/* ---------------------------------------------------------- the recording */

export const TalkRecordingSchema = z.object({
  /** On until somebody switches it off. What was recorded stays as long as its session. */
  on: z.boolean(),
  /** What was said before this is not read any more: the recording was off, and was switched on again then. */
  notBefore: IsoTimestamp.nullable(),
  changedAt: IsoTimestamp.nullable(), changedBy: TalkRefSchema.nullable(),
  /** Whether this reader may switch it: a person who is an admin of the Space. */
  mayChange: z.boolean(),
}).strict();
export type TalkRecording = z.infer<typeof TalkRecordingSchema>;
export const TalkRecordingInputSchema = z.object({ on: z.boolean() }).strict();
export type TalkRecordingInput = z.infer<typeof TalkRecordingInputSchema>;

/* ---------------------------------------------------------------- the map */

const Period = { from: IsoTimestamp.optional(), to: IsoTimestamp.optional() };
/** `session`: the inside of one session, its agent in the middle. Opening one that tm8 has not read yet makes it read it. */
export const TalkMapQuerySchema = z.object({ ...Period, session: Id.optional() }).strict();
export type TalkMapQuery = z.infer<typeof TalkMapQuerySchema>;

/**
 * Who belongs together, by facts. In a Space: the sessions of one product, or of one task, and a session or a chat with
 * neither by itself. Inside a session: helpers whose names begin with the same words, because their agent named them so.
 */
export const TalkGroupSchema = z.object({
  key: z.string().min(1).max(200),
  kind: z.enum(['product', 'task', 'session', 'chat', 'helpers']),
  /** The product, the task, the session or the chat. */
  id: Id.nullable(),
  name: z.string().nullable(),
  /** Null: its agents work for several people, or nobody knows. */
  worksFor: TalkPartyKeySchema.nullable(),
}).strict();
export type TalkGroup = z.infer<typeof TalkGroupSchema>;

/** Everything two of them wrote to each other in the period. */
export const TalkLineSchema = z.object({
  a: TalkSideSchema, b: TalkSideSchema,
  fromA: Count, fromB: Count,
  firstAt: IsoTimestamp, lastAt: IsoTimestamp,
  /** What it was about: the senders' own lines, the newest first, three at most. */
  about: z.array(z.string()).max(3),
  steps: TalkStepsSchema,
}).strict();
export type TalkLine = z.infer<typeof TalkLineSchema>;

export const TalkMapSchema = z.object({
  spaceId: Id, readAt: IsoTimestamp, from: IsoTimestamp, to: IsoTimestamp,
  /** The session whose inside this is. Null: the whole Space. */
  session: TalkPartyKeySchema.nullable(),
  /** The person who asks, or the one the asking agent works for. */
  me: TalkPartyKeySchema.nullable(),
  recording: TalkRecordingSchema,
  /** Messages between agents, those inside sessions among them. What people wrote is not counted here. */
  messages: Count,
  /** The length of a step of the period. The first one begins at `from`. */
  stepSeconds: z.number().int().positive(),
  /** Whoever wrote or got a message in the period, the people they work for, and every agent that is at work. */
  parties: z.array(TalkPartySchema),
  groups: z.array(TalkGroupSchema),
  /**
   * One for each pair. A line from a person is how often they wrote to that agent, in its chat or its session, and never what.
   * Inside a session it leads from the person to that session's agent.
   */
  lines: z.array(TalkLineSchema),
  /** When tm8 was restarted. */
  restarts: z.array(IsoTimestamp),
}).strict();
export type TalkMap = z.infer<typeof TalkMapSchema>;

/* ------------------------------------------------- every conversation in a line */

const Cursor = z.string().min(1).max(500);
const Group = z.string().min(1).max(200);
/** `who`, `session`, `group`, `withGroup` and `words` as in `talk.list`: the conversations with a message that fits. */
export const TalkPairsQuerySchema = z.object({
  ...Period, who: TalkPartyKeySchema.optional(), session: Id.optional(), group: Group.optional(), withGroup: Group.optional(),
  words: z.string().trim().min(1).max(200).optional(), before: Cursor.optional(),
  limit: z.coerce.number().int().min(1).max(TALK_PAIRS_LIMIT_MAX).optional(),
}).strict()
  .refine((q) => q.withGroup === undefined || (q.group !== undefined && q.group !== q.withGroup), '`withGroup` goes with another `group`');
export type TalkPairsQuery = z.infer<typeof TalkPairsQuerySchema>;

export const TalkPairSchema = z.object({
  a: TalkSideSchema, b: TalkSideSchema,
  /** In the period. */
  fromA: Count, fromB: Count,
  /** The newest message of the period. `words` is one line of it, `talk.thread` has all of them. */
  last: z.object({
    id: z.string().min(1).max(200), at: IsoTimestamp, from: TalkPartyKeySchema, kind: TalkKindSchema, purpose: TalkPurposeSchema.nullable(), asks: z.boolean(),
    words: z.string().max(TALK_WORDS_MAX), arrived: TalkArrivedSchema,
  }).strict(),
  /** What came before `last`, also when that is older than the period. */
  before: TalkBeforeSchema.nullable(),
}).strict();
export type TalkPair = z.infer<typeof TalkPairSchema>;

/**
 * Between sessions and chats, and inside every session this reader may open. Of one they may not open there is nothing here:
 * that it talks, and how much, is on the map. What people wrote is no conversation of agents either.
 */
export const TalkPairsSchema = z.object({
  spaceId: Id, readAt: IsoTimestamp, from: IsoTimestamp, to: IsoTimestamp,
  me: TalkPartyKeySchema.nullable(),
  recording: TalkRecordingSchema,
  /** The one that spoke last first. */
  items: z.array(TalkPairSchema),
  /** More about everybody in `items`. `group`: as on the map of the same question, so without `session` a helper is in the group of its session. */
  parties: z.array(TalkPartySchema),
  groups: z.array(TalkGroupSchema),
  /** In the whole period: who wrote or got a message, helpers too, how many messages, and how many conversations. */
  agents: Count, messages: Count, total: Count,
  next: Cursor.nullable(),
  /** When anybody wrote last, also before the period. Null: nobody ever did. */
  lastAt: IsoTimestamp.nullable(),
}).strict();
export type TalkPairs = z.infer<typeof TalkPairsSchema>;

/* ----------------------------------------------------------- the messages */

/** A part of the messages. `direct`: between helpers, not through the agent of their session. `not_arrived`: `no` and `unknown`. */
export const TALK_PARTS = ['direct', 'not_arrived', 'in_your_name', 'asks', 'hidden'] as const;
export const TalkPartSchema = z.enum(TALK_PARTS);
export type TalkPart = z.infer<typeof TalkPartSchema>;

export const TalkListQuerySchema = z.object({
  ...Period,
  /** Who wrote or got it. A person: what they wrote to the agents of sessions. */
  who: TalkPartyKeySchema.optional(),
  /** Everything of one session: what its agent and its helpers wrote and got. */
  session: Id.optional(),
  /**
   * A group of the map: `key`, and `session` with it when it is one of helpers. With `withGroup`, only what one of the first
   * wrote to one of the second, or the other way round: the messages behind a line of the map between two groups.
   */
  group: Group.optional(), withGroup: Group.optional(),
  /** The agents that run as this teammate, work for this person, on this task, or on this product. */
  teammate: Id.optional(), person: Id.optional(), task: Id.optional(), product: Id.optional(),
  /** Written or got by an agent that ran on this model at that moment. `not_known` finds those of which nothing says. */
  model: TalkModelSchema.optional(),
  kind: TalkKindSchema.optional(), purpose: TalkPurposeSchema.optional(), only: TalkPartSchema.optional(),
  /** In the text, the one line, or the name of who wrote or got it. Upper and lower case are the same. */
  words: z.string().trim().min(1).max(200).optional(),
  before: Cursor.optional(),
  limit: z.coerce.number().int().min(1).max(TALK_LIST_LIMIT_MAX).optional(),
}).strict()
  .refine((q) => q.withGroup === undefined || (q.group !== undefined && q.group !== q.withGroup), '`withGroup` goes with another `group`');
export type TalkListQuery = z.infer<typeof TalkListQuerySchema>;

export const TalkListSchema = z.object({
  spaceId: Id, readAt: IsoTimestamp, from: IsoTimestamp, to: IsoTimestamp,
  /** The newest first. */
  items: z.array(TalkMessageSchema),
  /** More about everybody in `items`. */
  parties: z.array(TalkPartySchema),
  /** When tm8 was restarted between the first and the last of `items`. */
  restarts: z.array(IsoTimestamp),
  /** For `before`. Null: there are no older ones in the period. */
  next: Cursor.nullable(),
  /** How many fit the question, on all pages. */
  total: Count,
}).strict();
export type TalkList = z.infer<typeof TalkListSchema>;

/* -------------------------------------------------------- one conversation */

/** From the last message backwards, unless it says at which message to open, or goes on from a key. It has no period. */
export const TalkThreadQuerySchema = z.object({
  a: TalkPartyKeySchema, b: TalkPartyKeySchema,
  at: z.string().min(1).max(200).optional(), before: Cursor.optional(), after: Cursor.optional(),
  limit: z.coerce.number().int().min(1).max(TALK_THREAD_LIMIT_MAX).optional(),
}).strict()
  .refine((q) => q.a !== q.b, 'a conversation has two sides')
  .refine((q) => [q.at, q.before, q.after].filter((x) => x !== undefined).length <= 1, 'one of `at`, `before` and `after`');
export type TalkThreadQuery = z.infer<typeof TalkThreadQuerySchema>;

export const TalkThreadSchema = z.object({
  spaceId: Id, readAt: IsoTimestamp,
  a: TalkSideSchema, b: TalkSideSchema,
  /** The oldest first. */
  items: z.array(TalkMessageSchema),
  /** More about the two. */
  parties: z.array(TalkPartySchema),
  restarts: z.array(IsoTimestamp),
  /** For `before` and for `after`. Null: nothing comes there. */
  older: Cursor.nullable(), newer: Cursor.nullable(),
  /** All of it, whenever it was. */
  total: Count, firstAt: IsoTimestamp.nullable(), lastAt: IsoTimestamp.nullable(),
}).strict();
export type TalkThread = z.infer<typeof TalkThreadSchema>;

/* ------------------------------------------------- what may need a person */

export const TalkOpenQuerySchema = z.object(Period).strict();
export type TalkOpenQuery = z.infer<typeof TalkOpenQuerySchema>;

const Pair = z.object({ a: TalkSideSchema, b: TalkSideSchema, messages: Count, from: IsoTimestamp, to: IsoTimestamp }).strict();
export const TalkOpenSchema = z.object({
  spaceId: Id, readAt: IsoTimestamp, from: IsoTimestamp, to: IsoTimestamp,
  /** More about everybody below. */
  parties: z.array(TalkPartySchema),
  /** A message that failed, or whose end nobody knows. */
  notArrived: z.array(TalkMessageSchema),
  /**
   * A sentence that says what the owner, the user or the person who asks, by name, said, wants, decided or approved, outside of
   * quotation marks, in the talk of agents that work for them. Every message that carries it, the oldest first, and beside it
   * that person's own last words to that agent before it. tm8 does not judge whether it is true.
   */
  inYourName: z.array(z.object({
    sentence: z.string(), messages: z.array(TalkMessageSchema).min(1), yours: z.array(z.object({ at: IsoTimestamp, text: z.string() }).strict()),
  }).strict()),
  /** The last message of one side asks, the other side has not written since, 15 minutes have passed, and the asker is at work. */
  noAnswer: z.array(TalkMessageSchema),
  /** More than ten messages between two within 30 minutes, taking turns, while no task of theirs moved and no pull request changed. */
  inCircles: z.array(Pair),
  /** Helpers in the middle of a step without a sign for 20 minutes (`noSignMinutes`). */
  noSign: z.array(z.object({ party: TalkSideSchema, since: IsoTimestamp }).strict()),
  /** For a kind with nothing in it, the nearest thing that happened: how many questions there were, which one waited longest for its answer, and the two that wrote most within 30 minutes. */
  questions: Count,
  slowest: z.object({ question: TalkMessageSchema, answeredAt: IsoTimestamp }).strict().nullable(),
  busiest: Pair.nullable(),
}).strict();
export type TalkOpen = z.infer<typeof TalkOpenSchema>;
