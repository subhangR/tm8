/**
 * The reads of Talk (contract/talk.ts), and its one switch.
 *
 * THE DATABASE DECIDES who may read what (489, 492): each of its functions refuses by itself, whoever calls it. What is here is the
 * question: which period, which sessions and helpers a group, a teammate or a product stands for, and where a page goes on.
 *
 * A SESSION FROM BEFORE is read when somebody opens it: asking for the inside of one puts it first in the recorder's list.
 */
import {
  CollabError, TALK_LIST_LIMIT, TALK_OPEN_MAX, TALK_PAIRS_LIMIT, TALK_PERIOD_HOURS, TALK_PERIOD_MAX_DAYS, TALK_THREAD_LIMIT,
  TalkListQuerySchema, TalkListSchema, TalkMapQuerySchema, TalkMapSchema, TalkOpenQuerySchema, TalkOpenSchema, TalkPairsQuerySchema, TalkPairsSchema,
  TalkRecordingInputSchema, TalkRecordingSchema, TalkThreadQuerySchema, TalkThreadSchema, parseTalkParty, talkParty,
  type TalkListQuery, type TalkPull, type TalkRecording,
} from '@tm8/contract';
import type { ZodTypeAny } from 'zod';

import type { Querier } from '../db/types.js';
import { claimsFor, requireUuidParam } from '../facade/context.js';
import type { FacadeDeps } from '../facade/deps.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';
import type { HandlerRegistry } from '../facade/registry.js';
import type { RequestContext } from '../http/types.js';
import { groupHelpers } from './groups.js';
import {
  Everybody, listOf, mapOf, openOf, pairsOf, pullsNamed, readCursor, threadOf,
  type Asked, type RawList, type RawMap, type RawOpen, type RawPairs, type RawScope, type RawThread,
} from './reads.js';

const HOUR_MS = 3_600_000;
/** Lengths of a step of the map, and how many of them it has at most: a day is 288 of five minutes. */
const STEPS_S = [60, 300, 900, 3_600, 6 * 3_600, 24 * 3_600] as const;
const STEPS_MAX = 300;

export interface TalkHandlerOptions {
  /** Somebody waits for an old session: the recorder looks now, and not in ten seconds. Absent where this process records nothing. */
  readonly recordNow?: () => void;
}

/** The parts of a question that `talk.pairs` and `talk.list` share. */
type Filters = Pick<TalkListQuery, 'who' | 'session' | 'group' | 'withGroup' | 'teammate' | 'person' | 'task' | 'product' | 'model' | 'kind' | 'purpose' | 'only' | 'words'>;

export function registerTalkHandlers(registry: HandlerRegistry, deps: FacadeDeps, options: TalkHandlerOptions = {}): void {
  const read = async <T>(ctx: RequestContext, answer: (q: Querier, spaceId: string) => Promise<T>): Promise<T> => {
    const spaceId = requireUuidParam(ctx, 'spaceId');
    return deps.db.tx(claimsFor(await deps.owner(), ctx), (q) => answer(q, spaceId));
  };

  /** What of a question only the database can say. Refuses a session that is not there, or whose words are closed to the reader. */
  async function scopeOf(q: Querier, asked: Asked, filters: Filters): Promise<{ ask: Record<string, unknown>; names: ReturnType<typeof groupHelpers> | null }> {
    const { who, session, group, withGroup, teammate, person, task, product, words, ...plain } = filters;
    const some = (group ?? withGroup ?? teammate ?? person ?? task ?? product) !== undefined;
    const ask: Record<string, unknown> = { ...plain, ...(who === undefined ? {} : { who }), ...(session === undefined ? {} : { session }), ...(words === undefined ? {} : { words }) };
    if (!some && session === undefined && words === undefined && filters.only !== 'in_your_name') return { ask, names: null };
    const scope = await q.rpc<RawScope>('read_talk_scope', [asked.spaceId, asked.from, asked.to, JSON.stringify({
      ...(session === undefined ? {} : { session }), ...(words === undefined ? {} : { words }), ...(some && (session === undefined || (teammate ?? person ?? task ?? product) !== undefined) ? { groups: true } : {}),
    })]);
    if (session !== undefined) {
      if (scope.session === null) throw new CollabError('not_found', `no such session in this Space: ${session}`);
      if (!scope.session.open) throw closed();
      await opened(q, session, scope.session);
    }
    const names = session === undefined ? null : groupHelpers(scope.helpers);
    /** Who is in a group: helpers inside a session, and sessions and chats outside of one. */
    const inGroup = (key: string): string[] => (names
      ? [...names].flatMap(([helper, g]) => (g.key === key ? [talkParty.helper(session!, helper)] : []))
      : (scope.agents ?? []).flatMap((a) => {
        const id = parseTalkParty(a.key)!.id;
        return (a.group ? `${a.group.kind}.${a.group.id}` : `${a.kind}.${id}`) === key ? [id] : [];
      }));
    if (group !== undefined) ask.group = inGroup(group);
    if (withGroup !== undefined) ask.withGroup = inGroup(withGroup);
    if ((teammate ?? person ?? task ?? product) !== undefined) {
      ask.among = (scope.agents ?? []).filter((a) => (teammate === undefined || a.teammate?.id === teammate) && (person === undefined || a.worksFor === person)
        && (task === undefined || a.task === task) && (product === undefined || (a.group?.kind === 'product' && a.group.id === product))).map((a) => parseTalkParty(a.key)!.id);
    }
    if (words !== undefined) ask.named = scope.named ?? [];
    if (filters.only === 'in_your_name') ask.name = scope.name;
    return { ask, names };
  }

  /** A session that is not read to its end is read next, because somebody looks at it. */
  async function opened(q: Querier, session: string, state: { live: boolean; record: string | null }): Promise<void> {
    if (state.live || state.record === 'read' || state.record === 'none') return;
    if (await q.rpc<boolean>('ask_session_talk', [session])) options.recordNow?.();
  }

  const pullsIn = async (q: Querier, spaceId: string, items: readonly { summary: string | null; text: string }[]): Promise<TalkPull[]> => {
    const numbers = [...new Set(items.flatMap((m) => pullsNamed(`${m.summary ?? ''}\n${m.text}`).map((p) => p.number)))];
    return numbers.length === 0 ? [] : q.rpc<TalkPull[]>('read_talk_pulls', [spaceId, numbers]);
  };

  registry.registerAll({
    'talk.pairs': (ctx) => read(ctx, async (q, spaceId) => {
      const { from, to, before, limit = TALK_PAIRS_LIMIT, ...filters } = queryOf(TalkPairsQuerySchema, ctx);
      const asked = periodOf(spaceId, from, to); const key = cursor(before);
      const { ask, names } = await scopeOf(q, asked, filters);
      const raw = await q.rpc<RawPairs>('read_talk_pairs', [spaceId, asked.from, asked.to, JSON.stringify(ask), key?.at ?? null, key?.id ?? null, limit]);
      return TalkPairsSchema.parse(pairsOf(asked, raw, new Everybody(raw, names)));
    }),
    'talk.list': (ctx) => read(ctx, async (q, spaceId) => {
      const { from, to, before, limit = TALK_LIST_LIMIT, ...filters } = queryOf(TalkListQuerySchema, ctx);
      const asked = periodOf(spaceId, from, to); const key = cursor(before);
      const { ask, names } = await scopeOf(q, asked, filters);
      const raw = await q.rpc<RawList>('read_talk_messages', [spaceId, asked.from, asked.to, JSON.stringify(ask), key?.at ?? null, key?.id ?? null, limit]);
      return TalkListSchema.parse(listOf(asked, raw, new Everybody(raw, names), await pullsIn(q, spaceId, raw.items)));
    }),
    'talk.thread': (ctx) => read(ctx, async (q, spaceId) => {
      const { a, b, at, before, after, limit = TALK_THREAD_LIMIT } = queryOf(TalkThreadQuerySchema, ctx);
      const [older, newer] = [cursor(before), cursor(after)];
      const raw = await q.rpc<RawThread>('read_talk_thread', [spaceId, a, b, at ?? null, older?.at ?? null, older?.id ?? null, newer?.at ?? null, newer?.id ?? null, limit])
        .catch((error: unknown) => { throw error instanceof CollabError && error.code === 'forbidden' && /private login/.test(error.message) ? closed() : error; });
      return TalkThreadSchema.parse(threadOf(spaceId, new Date().toISOString(), { a, b }, raw, new Everybody(raw), await pullsIn(q, spaceId, raw.items)));
    }),
    'talk.map': (ctx) => read(ctx, async (q, spaceId) => {
      const { from, to, session } = queryOf(TalkMapQuerySchema, ctx);
      const asked = periodOf(spaceId, from, to); const seconds = (Date.parse(asked.to) - Date.parse(asked.from)) / 1000;
      const step = STEPS_S.find((s) => seconds / s <= STEPS_MAX) ?? 24 * 3_600;
      let names: ReturnType<typeof groupHelpers> | null = null;
      if (session !== undefined) {
        const scope = await q.rpc<RawScope>('read_talk_scope', [spaceId, asked.from, asked.to, JSON.stringify({ session })]);
        if (scope.session === null) throw new CollabError('not_found', `no such session in this Space: ${session}`);
        // How much a closed one talks is no secret, only what it says.
        if (scope.session.open) { await opened(q, session, scope.session); names = groupHelpers(scope.helpers); }
      }
      const raw = await q.rpc<RawMap>('read_talk_map', [spaceId, session ?? null, asked.from, asked.to, step]);
      return TalkMapSchema.parse(mapOf(asked, session ?? null, step, raw, new Everybody(raw, names, raw.inside)));
    }),
    'talk.open': (ctx) => read(ctx, async (q, spaceId) => {
      const { from, to } = queryOf(TalkOpenQuerySchema, ctx);
      const asked = periodOf(spaceId, from, to);
      const raw = await q.rpc<RawOpen>('read_talk_open', [spaceId, asked.from, asked.to, TALK_OPEN_MAX]);
      return TalkOpenSchema.parse(openOf(asked, raw, new Everybody(raw), await pullsIn(q, spaceId, Object.values(raw.told))));
    }),
    'talk.recording.set': requireHumanSession((ctx) => read(ctx, async (q, spaceId) => {
      const { on } = bodyOf(TalkRecordingInputSchema, ctx);
      const raw = await q.rpc<TalkRecording>('set_space_talk', [spaceId, on]);
      return TalkRecordingSchema.parse(new Everybody({ me: null, recording: raw, restarts: [], parties: [] }).recording);
    }), 'only a person switches what is recorded, not an agent'),
  });
}

const closed = (): CollabError => new CollabError('forbidden', 'this session runs on a private login; only its owner may read what is said in it', { details: { reason: 'session_closed' } });

function queryOf<Schema extends ZodTypeAny>(schema: Schema, ctx: RequestContext): ReturnType<Schema['parse']> {
  const parsed = schema.safeParse(Object.fromEntries(ctx.query));
  if (parsed.success) return parsed.data as ReturnType<Schema['parse']>;
  throw new CollabError('invalid_input', 'the query is not one this read understands', { details: { issues: parsed.error.issues } });
}
function bodyOf<Schema extends ZodTypeAny>(schema: Schema, ctx: RequestContext): ReturnType<Schema['parse']> {
  const parsed = schema.safeParse(ctx.body);
  if (parsed.success) return parsed.data as ReturnType<Schema['parse']>;
  throw new CollabError('invalid_input', 'say `on: true` or `on: false`', { details: { issues: parsed.error.issues } });
}

function cursor(key: string | undefined): { at: string; id: string } | null {
  if (key === undefined) return null;
  const read = readCursor(key);
  if (read === null) throw new CollabError('invalid_input', 'this key does not come from an answer of this read');
  return read;
}

function periodOf(spaceId: string, fromAsked: string | undefined, toAsked: string | undefined): Asked {
  const now = Date.now(); const to = toAsked === undefined ? now : Date.parse(toAsked);
  const from = fromAsked === undefined ? to - TALK_PERIOD_HOURS * HOUR_MS : Date.parse(fromAsked);
  if (!(from < to)) throw new CollabError('invalid_input', '`from` must be before `to`');
  if (to - from > TALK_PERIOD_MAX_DAYS * 24 * HOUR_MS) throw new CollabError('invalid_input', `a period is at most ${TALK_PERIOD_MAX_DAYS} days`);
  return { spaceId, readAt: new Date(now).toISOString(), from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}
