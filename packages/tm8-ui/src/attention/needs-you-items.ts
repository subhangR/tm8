/**
 * WHAT NEEDS THIS PERSON, as one list for the whole app: the number on the bar, the page Needs you, the first list of the
 * agents and the look at it on Home are all this one (`useNeedsYou`).
 *
 * It holds, in this order:
 *   1. what somebody asks of them: every open request with their name on it, the most urgent first;
 *   2. what stopped their agents from outside, a used-up account or a restart, and those that wait to be told to go on when
 *      that is over. One item for one such event, with its agents in it: they need one answer, not one each;
 *   3. finished work that waits to be looked at;
 *   4. their agents that broke in the last seven days, and that nobody dismissed and nothing replaced.
 *
 * Whose agent it is, and whether it broke lately, is decided in `domain/session-outcome.ts` ("WHOSE QUESTION AN AGENT IS").
 * An agent that asks something is that question, and stands here once.
 */
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { grouped, leftBehind, type Agent } from '../agents-board/agents';
import { AGENT_PRESS_WORD, STATE_TONE, accountNameOf, atWords, limitEndWords, sessionRecordOf } from '../domain/session-outcome';
import { connectorAsks, tm8Asks } from '../domain/attention-kinds';
import type { StateTone } from '../domain/words';
import { count, instant } from '../observability/words';
import { askerOf, isActionable, type AttentionQueueRow } from './attention-selectors';

/** `go-on`: what stopped them is over, a restart or a limit, and they wait to be told so. */
export type NeedsYouKind = 'question' | 'account' | 'go-on' | 'finished' | 'broken';

export interface NeedsYouItem {
  /** Its place in the address of the page: `#/s/{space}/needs-you/{id}`. */
  id: EntityId;
  kind: NeedsYouKind;
  /** What it is about: the job, the task, the form. Null until its name is read. */
  about: string | null;
  /** How it stands, in a word or two: "Asks", "Has finished", "Account used up". */
  word: string;
  /** What waits, as a sentence: the question as it was asked, or what happened. */
  says: string;
  /** What follows the word on a line that has it. Null where the word has said it all: "Crashed: out of memory". */
  rest: string | null;
  tone: StateTone;
  /** What a press on it leads to, as a word on a button. */
  press: string;
  /** Since when it waits. */
  at: string;
  /** Who asks, or whose work it is. Null: tm8 itself, or several. */
  who: { id: string; name: string; isAgent: boolean; avatar?: string | null | undefined } | null;
  /** The agents it is about, the last one first. */
  agents: readonly Agent[];
  /** What is asked, with all that waits beside it on the same item. Null for the kinds that are read off an agent. */
  row: AttentionQueueRow | null;
}

/** A question is answered in words. What tm8 asks is done somewhere, and the item says where. */
export const isQuestion = (request: AttentionRequest, kind: string | null): boolean =>
  isActionable(request) && !tm8Asks(request.signal) && !(!request.sourceWorkSessionId && connectorAsks(kind, request.actionType));

/** One item of the queue, whoever it waits for. */
export function itemOf(row: AttentionQueueRow, agents: ReadonlyMap<string, Agent>): NeedsYouItem {
  const { primary } = row;
  const by = askerOf(primary);
  const its = [...new Set(row.requests.flatMap((r) => [r.sourceWorkSessionId, r.entityId]))].flatMap((id) => agents.get(id ?? '') ?? []);
  return {
    id: row.rootId, kind: 'question', about: row.title ?? its[0]?.name ?? null, word: isActionable(primary) ? 'Asks' : 'Tells you', says: primary.reason, rest: primary.reason,
    tone: isActionable(primary) ? 'wait' : 'quiet', press: isQuestion(primary, row.kind) ? AGENT_PRESS_WORD.answer : AGENT_PRESS_WORD.look, at: primary.createdAt,
    who: by === primary.requestedBy.displayName ? { id: primary.requestedBy.id, name: by, isAgent: primary.requestedBy.isAgent, avatar: primary.requestedBy.avatar } : null,
    agents: its, row,
  };
}

/** What several agents share, and one answer settles. Everything else stands by its name: a loop that fails every morning is not seven. */
function sharedBy({ id, name, session, word, record }: Agent): string {
  const kept = sessionRecordOf(record?.state);
  switch (word.case) {
    case 'limit': return `limit ${accountNameOf(session.model)} ${kept?.limitEndsAt}`;
    // One word to all of them, whenever the limit of each ended.
    case 'limit_over': return `works again ${accountNameOf(session.model)}`;
    case 'cut_off': return 'cut off';
    case 'credential': return `login ${accountNameOf(session.model)}`;
    case 'crashed': return session.endedKind === 'server_restart' ? 'restart' : `name ${name}`;
    // Two that run and have finished are two pieces of work, whatever they are called.
    default: return session.endedAt === null ? id : `name ${name}`;
  }
}

const KIND: Readonly<Partial<Record<Agent['word']['case'], NeedsYouKind>>> = { limit: 'account', limit_over: 'go-on', cut_off: 'go-on', ready: 'finished', finished_not_closed: 'finished' };
const ORDER: readonly NeedsYouKind[] = ['question', 'account', 'go-on', 'finished', 'broken'];

function agentItem(agents: readonly Agent[], now: number): NeedsYouItem {
  const [last] = agents as [Agent, ...Agent[]];
  const { word, session, record } = last;
  const kept = sessionRecordOf(record?.state);
  const account = accountNameOf(session.model);
  const names = new Set(agents.map(({ name }) => name));
  const several = names.size > 1;
  const says = (): string => {
    if (!several) return agents.length > 1 ? `${agents.length} times. ${word.reason ?? ''}`.trim() : word.reason ?? word.word;
    switch (word.case) {
      case 'limit': return `The ${account ?? 'provider'} account is used up${kept?.limitEndsAt ? ` until ${limitEndWords(kept.limitEndsAt, now)}` : ', and the provider did not say until when'}.`;
      case 'limit_over': return 'They wait to be told to go on.';
      case 'cut_off': return `They came back${kept?.cameBackAt ? ` ${atWords(kept.cameBackAt, now)}` : ''} and wait to be told to go on.`;
      case 'credential': return `The ${account ?? 'provider'} login they worked with ${session.endedKind === 'credential_revoked' ? 'was disconnected' : 'was refused'}.`;
      default: return 'tm8 was restarted while they worked.';
    }
  };
  const press = AGENT_PRESS_WORD[word.press!];
  const said = says();
  /* The word has said what broke. What is left to say is what several share, a limit's end, and what finished work left behind. */
  const rest = several || word.case === 'limit' || word.press === 'go-on' ? said : agents.length > 1 ? `${agents.length} times` : leftBehind(session, now);
  return {
    id: last.id as EntityId, kind: KIND[word.case] ?? 'broken', about: several ? count(names.size, 'agent') : last.name, word: word.word, says: said, rest, tone: STATE_TONE[word.tone],
    press: several ? press.replace(' it ', ' them ') : press, at: new Date(Math.min(...agents.map(({ since }) => since))).toISOString(),
    who: !several && session.teammate ? { id: session.teammate.id, name: session.teammate.title ?? 'A teammate without a name', isAgent: true } : null, agents, row: null,
  };
}

/** `rows`: the reader's own queue, in its order. `agents`: those of the Space, with their words. Null: not read, and then only what is asked is known. */
export function needsYouItems(rows: readonly AttentionQueueRow[], agents: readonly Agent[] | null, now: number): NeedsYouItem[] {
  const byId = new Map((agents ?? []).map((agent) => [agent.id, agent]));
  const asked = rows.map((row) => itemOf(row, byId));
  const there = new Set(asked.flatMap((item) => item.agents.map(({ id }) => id)));
  const own = (agents ?? []).filter(({ id, word }) => word.state === 'needs-you' && word.case !== 'waiting' && !there.has(id)).sort((a, b) => b.since - a.since);
  const others = [...grouped(own, sharedBy).values()].map((all) => agentItem(all, now));
  /* Of finished work the one that waits longest, of broken ones the last to break: that is the order in which somebody works them off. */
  return [...asked, ...others.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.kind === 'broken' ? -1 : 1) * (instant(a.at) - instant(b.at)))];
}
