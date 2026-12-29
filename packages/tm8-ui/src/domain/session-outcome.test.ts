/**
 * HOW AN AGENT STANDS: the twenty-one cases with their state and their word, the
 * conditions under which a broken agent is somebody's question, and the parts of
 * Spec D1 §5 that did not change (tabs, verbs, groups, claims). The server half
 * of §9 lives in packages/server/test/db/session-outcome-*.
 */
import { describe, expect, it } from 'vitest';
import {
  AGENT_PRESS_WORD,
  BROKEN_NEEDS_YOU_DAYS,
  RESUME_FAILED_PREFIX,
  SESSION_TABS,
  SESSION_TAB_FILTERS,
  accountNameOf,
  agentListOf,
  capRefusalHint,
  claimTally,
  claimsFromEdges,
  crossTabBreadcrumb,
  groupSessionRows,
  interruptedGroupOf,
  limitEndWords,
  offeredCountOf,
  sessionCategoryOf,
  sessionHeadline,
  sessionLineTwo,
  sessionNeedsAttentionOf,
  sessionOutcomeOf,
  sessionRowWord,
  sessionTabOf,
  sessionVerbsOf,
  shortWordOf,
  withGrace,
  type AgentState,
  type SessionCase,
  type SessionClaim,
  type SessionWordContext,
} from './session-outcome';
import { AGENT_STATE_WORDS, retiredWordsIn } from './words';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ME = 'member-mira';
const OTHER = 'member-noor';

function session(over: Record<string, unknown> = {}) {
  return {
    kind: 'work_session',
    status: 'running',
    agentTool: 'claude-code',
    model: 'claude-opus-5-5',
    shareMode: 'none',
    startedAt: ago(5 * HOUR),
    exitedAt: null,
    endedKind: null,
    endedReason: null,
    ...over,
  };
}

const claim = (over: Partial<SessionClaim> = {}): SessionClaim => ({
  taskId: 't1',
  title: 'Task A',
  status: 'working',
  ...over,
});

const ctx: SessionWordContext = { now: NOW };
/** The reader started it. */
const mine: SessionWordContext = { now: NOW, viewerId: ME, startedBy: ME };
const ended = (over: Record<string, unknown> = {}) => session({ status: 'failed', exitedAt: ago(5 * MIN), ...over });
const inReview = [claim({ status: 'in_review' })];

describe('the twenty-two cases, each in one of five states', () => {
  /**
   * EVERY CASE OF `SessionCase`: how it comes about, its state, its word. The
   * map is keyed by the type, so a case that is added does not compile until it
   * stands here. The broken ones are read by the person who started them, five
   * minutes after they broke.
   */
  const CASES: Readonly<Record<SessionCase, readonly [
    state: unknown, liveness: 'live' | 'stale' | 'unknown' | 'not-running', ctx: SessionWordContext, is: AgentState, word: string,
  ]>> = {
    starting: [session({ status: 'spawning' }), 'not-running', ctx, 'working', 'Starting'],
    working: [session(), 'live', ctx, 'working', 'Working'],
    waiting: [session({ status: 'idle' }), 'live', { ...ctx, waiting: true }, 'needs-you', 'Has a question'],
    ready: [session({ status: 'idle' }), 'live', { ...ctx, claims: inReview }, 'needs-you', 'Has finished'],
    limit: [session({ status: 'idle', stoppedBy: 'provider_limit', limitEndsAt: ago(-3 * DAY) }), 'live', ctx, 'needs-you', 'Account used up'],
    limit_over: [session({ status: 'idle', stoppedBy: 'provider_limit', limitEndsAt: ago(HOUR) }), 'live', ctx, 'needs-you', 'Account works again'],
    cut_off: [session({ status: 'idle', stoppedBy: 'restart', cameBackAt: ago(4 * MIN) }), 'live', ctx, 'needs-you', 'Cut off by a restart'],
    crashed: [ended({ endedKind: 'out_of_memory' }), 'not-running', mine, 'needs-you', 'Crashed: out of memory'],
    credential: [ended({ endedKind: 'credential_revoked' }), 'not-running', mine, 'needs-you', 'Login disconnected'],
    lost: [ended({ endedKind: 'lost' }), 'not-running', mine, 'needs-you', 'Lost'],
    ended: [ended({ status: 'exited', endedKind: 'exited_clean' }), 'not-running', { ...mine, claims: [claim()] }, 'needs-you', 'Ended, work still open'],
    finished_not_closed: [ended({ status: 'exited', endedKind: 'exited_clean' }), 'not-running', { ...mine, claims: inReview }, 'needs-you', 'Has finished'],
    failed_start: [ended(), 'not-running', mine, 'needs-you', 'Did not start'],
    failed_resume: [ended({ endedKind: 'out_of_memory', endedReason: `${RESUME_FAILED_PREFIX}no such file` }), 'not-running', mine, 'needs-you', 'Did not start again'],
    idle: [session({ status: 'idle' }), 'live', { ...ctx, claims: [claim()], activityAt: ago(5 * MIN) }, 'idle', 'Idle 5 min'],
    idle_no_tasks: [session({ status: 'idle' }), 'live', { ...ctx, claims: [], activityAt: ago(3 * HOUR) }, 'idle', 'Idle 3 h'],
    stale: [session(), 'stale', ctx, 'idle', 'Checking'],
    unverified: [session(), 'unknown', ctx, 'idle', 'Checking'],
    finished_open: [session({ outcome: 'completed' }), 'live', ctx, 'done', 'Done'],
    completed: [session({ outcome: 'completed', status: 'exited' }), 'not-running', ctx, 'done', 'Done'],
    stopped: [session({ outcome: 'stopped', status: 'exited', outcomeBy: 'ada' }), 'not-running', { ...ctx, actorName: () => 'Ada' }, 'unfinished', 'Stopped by Ada'],
    stopped_closing: [session({ outcome: 'stopped' }), 'live', ctx, 'unfinished', 'Stopped'],
  };
  const all = Object.entries(CASES) as [SessionCase, (typeof CASES)[SessionCase]][];
  const wordOf = ([, [state, liveness, how]]: (typeof all)[number]) => sessionRowWord(state, liveness, how)!;

  it.each(all)('%s', (id, [state, liveness, how, is, word]) => {
    const w = sessionRowWord(state, liveness, how)!;
    expect([w.case, w.state, w.word]).toEqual([id, is, word]);
  });

  it('are twenty-two: the nineteen of before, an account that is used up and one that works again, and the one a restart cut off', () => {
    expect(all).toHaveLength(22);
    expect([...new Set(all.map((one) => AGENT_STATE_WORDS[wordOf(one).state].word))].sort()).toEqual(['Did not finish', 'Done', 'Idle', 'Needs you', 'Working']);
  });

  /* The list of what waits and a press on several agents at once are one rule: what needs a person is theirs, and what is
     not theirs never needs them. Only a question can go to somebody who did not start the agent. */
  it('whatever needs a reader is theirs to decide, and nothing of others is, whoever started it and for whom', () => {
    const who = [ME, OTHER, 'a-teammate', null];
    const seen = all.filter(([id]) => id !== 'waiting').flatMap(([id, [state, liveness, how]]) => who.flatMap((startedBy) => who.map((startedFor) => ({ id, startedBy, startedFor, said: sessionRowWord(state, liveness, { ...how, viewerId: ME, startedBy, startedFor })! }))));
    expect(seen.filter(({ said }) => said.state === 'needs-you' && !said.theirs)).toEqual([]);
    expect(seen.filter(({ startedBy, startedFor, said }) => said.theirs && startedBy !== ME && startedFor !== ME)).toEqual([]);
    const outside = ['limit', 'limit_over', 'cut_off'];
    expect([...new Set(seen.filter(({ startedBy, startedFor, said }) => said.theirs && startedBy === 'a-teammate' && startedFor === ME).map(({ id }) => id))].sort()).toEqual([...outside].sort());
  });

  it('only what tm8 has confirmed is Working: what it does not know reads "Checking" and is not counted as working', () => {
    const unsure = all.filter((one) => !wordOf(one).sure);
    expect(unsure.map(([id]) => id)).toEqual(['stale', 'unverified']);
    for (const one of unsure) {
      expect([wordOf(one).word, wordOf(one).state, wordOf(one).tone]).toEqual(['Checking', 'idle', 'idle']);
      expect(wordOf(one).reason).toBeTruthy();
    }
    expect(all.filter((one) => wordOf(one).state === 'working').map(([id]) => id)).toEqual(['starting', 'working']);
  });

  /* A list that shortened by the state said "Idle" of an agent nobody had confirmed, and of one whose account was used up. */
  it('shortened, each keeps its own word: only a reason, and the time of one that rests, are left out', () => {
    const shorter = all.map((one) => [one[0], wordOf(one).word, shortWordOf(wordOf(one))]).filter(([, word, short]) => word !== short);
    expect(shorter).toEqual([['crashed', 'Crashed: out of memory', 'Crashed'], ['idle', 'Idle 5 min', 'Idle'], ['idle_no_tasks', 'Idle 3 h', 'Idle']]);
  });

  it('each one that needs somebody says why, and has one thing to press; no other asks for anything', () => {
    for (const one of all) {
      const w = wordOf(one);
      if (w.state !== 'needs-you') { expect([one[0], w.press]).toEqual([one[0], null]); continue; }
      expect(w.reason, one[0]).toMatch(/^(tm8 |[A-Z]).*\.$/);
      expect(AGENT_PRESS_WORD[w.press!], one[0]).toBeTruthy();
    }
  });

  it('nothing a person reads holds a retired word or a word of the trade', () => {
    const said = all.flatMap((one) => { const w = wordOf(one); return [w.word, w.reason ?? '', sessionLineTwo(one[1][0], one[1][1], one[1][2]) ?? '']; });
    expect(said.flatMap(retiredWordsIn)).toEqual([]);
    expect(said.join('\n')).not.toMatch(/PTY|liveness|reaper|receipt|exit code/i);
  });

  it('stand in three lists: Needs you, Working, Ended', () => {
    const list: Record<AgentState, string> = { working: 'working', 'needs-you': 'needs-you', idle: 'working', done: 'ended', unfinished: 'ended' };
    expect(all.map((one) => [one[0], agentListOf(wordOf(one).state)])).toEqual(all.map((one) => [one[0], list[one[1][3]]]));
  });
});

describe('a broken agent is the question of whoever started it, for seven days', () => {
  const broken: [string, Record<string, unknown>, SessionWordContext?][] = [
    ['crashed', { endedKind: 'crashed' }], ['login disconnected', { endedKind: 'credential_revoked' }], ['lost', { endedKind: 'lost' }],
    ['did not start', {}], ['did not start again', { endedReason: `${RESUME_FAILED_PREFIX}x` }], ['ended with its work open', { status: 'exited', endedKind: 'exited_clean' }, { claims: [claim()] }],
    ['has finished, and nobody looked', { status: 'exited', endedKind: 'exited_clean' }, { claims: inReview }],
  ];
  const stateOf = (over: Record<string, unknown>, how: SessionWordContext) => sessionRowWord(ended(over), 'not-running', how)!.state;

  it.each(broken)('%s: theirs and fresh needs them; anybody else’s, an old one and one nobody can place do not', (_, over, extra = {}) => {
    const old = { exitedAt: ago(BROKEN_NEEDS_YOU_DAYS * DAY + MIN) };
    const last = { exitedAt: ago(BROKEN_NEEDS_YOU_DAYS * DAY) };
    expect(stateOf(over, { ...mine, ...extra })).toBe('needs-you');
    expect(stateOf({ ...over, ...last }, { ...mine, ...extra })).toBe('needs-you');
    expect(stateOf({ ...over, ...old }, { ...mine, ...extra })).toBe('unfinished');
    expect(stateOf(over, { ...mine, ...extra, startedBy: OTHER })).toBe('unfinished');
    // Not known who started it, or who reads: the word stands, and nobody is asked.
    expect(stateOf(over, { ...mine, ...extra, startedBy: null })).toBe('unfinished');
    expect(stateOf(over, { ...ctx, ...extra })).toBe('unfinished');
    // Another one took its place, or tm8 brings it back by itself.
    expect(stateOf(over, { ...mine, ...extra, replaced: true })).toBe('unfinished');
  });

  it('the number of days is one value', () => {
    expect(BROKEN_NEEDS_YOU_DAYS).toBe(7);
  });

  it('one that somebody dismissed is stopped, and asks nobody', () => {
    const w = sessionRowWord(ended({ endedKind: 'crashed', outcome: 'stopped' }), 'not-running', mine)!;
    expect([w.case, w.state, w.press]).toEqual(['stopped', 'unfinished', null]);
  });

  it('keeps its word, its reason and its red when it is nobody’s question any more', () => {
    const theirs = sessionRowWord(ended({ endedKind: 'crashed' }), 'not-running', mine)!;
    const others = sessionRowWord(ended({ endedKind: 'crashed' }), 'not-running', { ...mine, startedBy: OTHER })!;
    expect([others.word, others.reason, others.tone]).toEqual([theirs.word, theirs.reason, 'block']);
    expect([others.attention, others.press]).toEqual([false, null]);
  });

  it('finished work at the prompt waits for whoever started it, and is idle for the others', () => {
    const at = (startedBy: string | null, status = 'idle') => sessionRowWord(session({ status }), 'live', { ...mine, startedBy, claims: inReview })!;
    expect([at(ME).state, at(ME).press]).toEqual(['needs-you', 'look']);
    expect([at(OTHER).state, at(OTHER).word, at(OTHER).press]).toEqual(['idle', 'Has finished', null]);
    // The read that says who started it failed: the word stands, and it is not counted as theirs.
    expect([at(null).state, at(null).word]).toEqual(['idle', 'Has finished']);
    // While it moves it may still be writing down what it did.
    expect([at(ME, 'running').state, at(ME, 'running').word]).toEqual(['working', 'Working']);
  });

  it('says so in one call, for the lists that mark it', () => {
    expect(sessionNeedsAttentionOf(ended({ endedKind: 'crashed' }), mine)).toBe(true);
    expect(sessionNeedsAttentionOf(ended({ endedKind: 'crashed' }))).toBe(false);
    expect(sessionNeedsAttentionOf(session())).toBe(false);
    expect(sessionNeedsAttentionOf(session({ outcome: 'completed', status: 'failed', endedKind: 'crashed' }), mine)).toBe(false);
  });
});

describe('the account is used up', () => {
  const at = (iso: string) => new Date(iso);
  const refused = (over: Record<string, unknown> = {}) => session({ status: 'idle', stoppedBy: 'provider_limit', limitEndsAt: '2026-12-31T13:00:00Z', stoppedSaid: 'You’ve hit your weekly limit', ...over });

  it('is said while the agent sits at its prompt: nobody waits for it to end', () => {
    for (const liveness of ['live', 'stale', 'unknown'] as const) {
      const w = sessionRowWord(refused(), liveness, { ...ctx, claims: [claim()], activityAt: ago(14 * HOUR) })!;
      expect([w.word, w.state, w.press, w.tone]).toEqual(['Account used up', 'needs-you', 'account', 'block']);
    }
  });

  it('says whose account and until when, and not what the provider printed', () => {
    const said = sessionRowWord(refused(), 'live', ctx)!.reason!;
    expect(said).toBe(`The Claude account is used up until ${limitEndWords('2026-12-31T13:00:00Z', NOW)}.`);
    expect(said).not.toContain('weekly limit');
    expect(sessionRowWord(refused({ model: 'gpt-6.3-astra' }), 'live', ctx)!.reason).toContain('The OpenAI account');
    expect(sessionRowWord(refused({ model: null }), 'live', ctx)!.reason).toContain('Its account is used up until');
    expect(sessionLineTwo(refused(), 'live', ctx)).toBe(said);
  });

  it('does not make up an end that the provider did not name', () => {
    const w = sessionRowWord(refused({ limitEndsAt: null }), 'live', ctx)!;
    expect([w.word, w.reason]).toEqual(['Account used up', 'The Claude account is used up. The provider did not say until when.']);
  });

  describe('once the limit has ended', () => {
    // 27 December 2026: the account of three agents worked again, they rested at their prompts, and no list said so.
    const over = (hours: number, more: Record<string, unknown> = {}) => refused({ limitEndsAt: ago(hours * HOUR), ...more });
    const rests = { ...ctx, claims: [claim()], activityAt: ago(9 * DAY) };

    it('needs the person behind it: it does not go on by itself, and it is not idle', () => {
      const w = sessionRowWord(over(1), 'live', rests)!;
      expect([w.case, w.state, w.word, w.tone, w.reason, w.press]).toEqual(['limit_over', 'needs-you', 'Account works again', 'wait', 'It waits to be told to go on.', 'go-on']);
    });

    it('asks nobody else, and nobody any more after seven days; whoever opens it can still tell it to go on', () => {
      const at = (hours: number, startedFor: string | null) => sessionRowWord(over(hours), 'live', { ...rests, viewerId: ME, startedBy: 'a-teammate', startedFor })!;
      expect([at(1, ME), at(1, OTHER), at(1, null), at(7 * 24, ME), at(7 * 24 + 1, ME)].map(({ state }) => state)).toEqual(['needs-you', 'idle', 'idle', 'needs-you', 'idle']);
      expect([at(1, OTHER), at(7 * 24 + 1, ME)].map(({ word, tone, press }) => [word, tone, press])).toEqual([['Account works again', 'idle', 'go-on'], ['Account works again', 'idle', 'go-on']]);
    });

    it('is over as soon as it moves, as it is dismissed or as its work is handed in, and a question of it comes first', () => {
      const at = (more: Record<string, unknown>, how: Parameters<typeof sessionRowWord>[2] = rests) => sessionRowWord(over(1, more), 'live', how)!.case;
      expect([at({ status: 'running' }), at({ outcome: 'stopped' }), at({}, { ...rests, claims: [claim({ status: 'in_review' })] }), at({}, { ...rests, waiting: true })]).toEqual(['working', 'stopped_closing', 'ready', 'waiting']);
    });

    it('one whose process went meanwhile is asked about as any other that ended, from the end of the limit on', () => {
      const gone = { status: 'exited', endedKind: 'crashed', exitedAt: ago(9 * DAY) };
      const at = (hours: number) => sessionRowWord(over(hours, gone), 'not-running', mine)!;
      expect([at(1), at(7 * 24 + 1)].map(({ word, state, press }) => [word, state, press])).toEqual([['Crashed', 'needs-you', 'again'], ['Crashed', 'unfinished', null]]);
    });
  });

  it('of one whose process is gone: by its end while that is known, and else as any other that broke', () => {
    const gone = { status: 'exited', endedKind: 'exited_clean', exitedAt: ago(MIN) };
    expect(sessionRowWord(refused(gone), 'not-running', ctx)!.state).toBe('needs-you');
    expect(sessionRowWord(refused({ ...gone, limitEndsAt: null }), 'not-running', ctx)!.state).toBe('unfinished');
    expect(sessionRowWord(refused({ ...gone, limitEndsAt: null }), 'not-running', mine)!.state).toBe('needs-you');
    expect(sessionRowWord(refused({ ...gone, limitEndsAt: ago(MIN) }), 'not-running', mine)!.case).toBe('ended');
  });

  it('a refused login is not a limit', () => {
    const w = sessionRowWord(session({ status: 'idle', stoppedBy: 'login_failed' }), 'live', ctx)!;
    expect([w.case, w.state, w.word, w.reason, w.press]).toEqual(['credential', 'needs-you', 'Login does not work', 'The Claude login was refused.', 'login']);
  });

  it('a server that sends no such field, or one this app does not know, claims nothing', () => {
    expect(sessionRowWord(session({ status: 'idle' }), 'live', ctx)!.case).toBe('idle');
    expect(sessionRowWord(session({ status: 'idle', stoppedBy: 'something_new' }), 'live', ctx)!.case).toBe('idle');
  });

  it('is asked of the person behind the agents, also when a teammate of theirs started them, and of nobody else', () => {
    const at = (startedFor: string | null) => sessionRowWord(refused(), 'live', { ...ctx, viewerId: ME, startedBy: 'a-teammate', startedFor })!;
    expect([at(ME).state, at(ME).press]).toEqual(['needs-you', 'account']);
    expect([at(OTHER).state, at(OTHER).word, at(OTHER).tone, at(OTHER).press]).toEqual(['idle', 'Account used up', 'block', null]);
    // The read that says who is behind it failed.
    expect(at(null).state).toBe('idle');
  });

  it('names the day in the reader’s own time zone', () => {
    const noon = new Date(2026, 11, 28, 12, 0).getTime();
    expect(limitEndWords(at('2026-12-28T00:00:00').toISOString(), noon)).toMatch(/^\d\d:\d\d$/);
    expect(limitEndWords(new Date(2026, 11, 28, 18, 30).toISOString(), noon)).toBe('18:30');
    expect(limitEndWords(new Date(2026, 11, 29, 6, 0).toISOString(), noon)).toBe('tomorrow, 06:00');
    expect(limitEndWords(new Date(2026, 11, 31, 13, 0).toISOString(), noon)).toMatch(/31.*, 13:00$|Dec.*31.*, 13:00$/);
  });

  it('knows an account by its maker', () => {
    expect(['claude-opus-5-5', 'claude-opus-5-5[1m]', 'gpt-6.3-astra', 'kimi-k3', 'grok-4.7', 'deepseek-v4-pro', 'a-model-of-tomorrow', null].map((model) => accountNameOf(model)))
      .toEqual(['Claude', 'Claude', 'OpenAI', 'Kimi', 'Grok', 'DeepSeek', null, null]);
    // One that somebody added to tm8 themselves: by the provider they gave.
    expect([accountNameOf('claude-of-our-own', 'Anthropic'), accountNameOf('a-model-of-tomorrow', 'custom')]).toEqual(['Claude', null]);
  });
});

describe('a restart cut it off, and tm8 brought it back', () => {
  // 28 December 2026: four agents sat at their prompts for an hour and a half, and their rows said "Idle".
  const back = (over: Record<string, unknown> = {}) => session({ status: 'idle', stoppedBy: 'restart', cameBackAt: ago(4 * MIN), ...over });

  it('is no idle agent: it says when it came back, and that it waits to be told to go on', () => {
    const w = sessionRowWord(back(), 'live', { ...ctx, claims: [claim()], activityAt: ago(4 * MIN) })!;
    expect([w.state, w.word, w.press, AGENT_PRESS_WORD[w.press!]]).toEqual(['needs-you', 'Cut off by a restart', 'go-on', 'Tell it to go on']);
    expect(w.reason).toMatch(/^It came back at \d\d:\d\d and waits to be told to go on\.$/);
    expect(sessionRowWord(back({ cameBackAt: null }), 'live', ctx)!.reason).toBe('It is back and waits to be told to go on.');
  });

  it('is asked of the person behind the agent, and of nobody else', () => {
    const at = (startedFor: string | null) => sessionRowWord(back(), 'live', { ...ctx, viewerId: ME, startedBy: 'a-teammate', startedFor })!.state;
    expect([at(ME), at(OTHER), at(null)]).toEqual(['needs-you', 'idle', 'idle']);
  });

  it('works as soon as it moves, and a question of it comes first', () => {
    expect(sessionRowWord(back({ status: 'running' }), 'live', ctx)!.word).toBe('Working');
    expect(sessionRowWord(back(), 'live', { ...ctx, waiting: true })!.word).toBe('Has a question');
    expect(sessionRowWord(back(), 'stale', ctx)!.word).toBe('Checking');
  });

  it('a server that does not say so: it is idle, and all that is said is that it was started again', () => {
    const w = sessionRowWord(session({ status: 'idle', bootPhaseAt: ago(4 * MIN) }), 'live', { ...ctx, claims: [claim()] })!;
    expect([w.case, w.state, w.press]).toEqual(['idle', 'idle', null]);
    expect(w.reason).toMatch(/^It was started again at \d\d:\d\d, and its terminal is quiet\.$/);
    // Its first start takes a few seconds, and is not another one.
    expect(sessionRowWord(session({ status: 'idle', bootPhaseAt: ago(5 * HOUR - MIN) }), 'live', ctx)!.reason).toBe('Its terminal is quiet. tm8 cannot tell whether it is done or waits for a word.');
  });
});

describe('§3 the two fields', () => {
  it('an absent outcome reads as open (pre-301 node)', () => {
    expect(sessionOutcomeOf(session())).toBe('open');
    expect(sessionOutcomeOf(session({ outcome: 'completed' }))).toBe('completed');
  });

  it('§3.2 category is outcome first, then process', () => {
    expect(sessionCategoryOf(session({ outcome: 'completed', status: 'running' }))).toBe('done');
    expect(sessionCategoryOf(session({ outcome: 'stopped', status: 'exited' }))).toBe('cancelled');
    expect(sessionCategoryOf(session({ status: 'spawning' }))).toBe('to_do');
    for (const status of ['running', 'idle', 'exited', 'failed']) {
      expect(sessionCategoryOf(session({ status }))).toBe('in_progress');
    }
    expect(sessionCategoryOf({ kind: 'task', status: 'open' })).toBeUndefined();
  });
});

describe('the word, and what stands with it', () => {
  it('a process that moves is green, one at rest is not', () => {
    const w = sessionRowWord(session(), 'live', { ...ctx, streaming: true })!;
    expect([w.word, w.tone, w.icon, w.dot, w.attention]).toEqual(['Working', 'run', 'ring-dot', 'green', false]);
    expect(sessionRowWord(session({ status: 'idle' }), 'live', ctx)!.tone).toBe('idle');
    // A running process is working, whatever its tasks say.
    expect(sessionRowWord(session(), 'live', { ...ctx, claims: [claim()] })!.word).toBe('Working');
  });

  it('done with its process open: the grey dot, and no question, unless a form of it waits for the reader', () => {
    const open = session({ outcome: 'completed', status: 'idle' });
    const w = sessionRowWord(open, 'live', ctx)!;
    expect([w.word, w.icon, w.dot, w.attention, w.reason]).toEqual(['Done', 'check', 'grey', false, 'Its work is done, and it has not closed yet.']);
    expect(sessionRowWord(open, 'live', { ...ctx, waiting: true })!.attention).toBe(true);
    expect(sessionVerbsOf(open, 'live')).toEqual(['close-process']);
  });

  it('a crash after the work was done is no question (scenario 3)', () => {
    const w = sessionRowWord(session({ outcome: 'completed', status: 'failed', endedKind: 'crashed' }), 'not-running', mine)!;
    expect([w.state, w.word, w.attention]).toEqual(['done', 'Done', false]);
  });

  it('stopped says by whom where the name is known, and never a made-up one', () => {
    const stopped = session({ outcome: 'stopped', status: 'exited', outcomeBy: 'm-subhang', outcomeAt: ago(3 * HOUR), outcomeNote: 'Not needed' });
    expect(sessionLineTwo(stopped, 'not-running', { ...ctx, actorName: () => 'Subhang' })).toBe('Stopped by Subhang 3 h ago: Not needed');
    expect(sessionLineTwo(stopped, 'not-running', { ...ctx, actorName: () => undefined })).toBe('Stopped 3 h ago: Not needed');
    expect(sessionLineTwo({ ...stopped, outcomeSource: 'backfill', outcomeNote: null }, 'not-running', { ...ctx, actorName: () => 'Subhang' })).toBe('Stopped 3 h ago');
    expect(sessionRowWord(session({ outcome: 'stopped' }), 'live', ctx)!.reason).toBe('It is still closing.');
  });

  it.each([
    [{ endedKind: 'out_of_memory' }, 'Crashed: out of memory', 'Crashed 5 min ago: out of memory'],
    [{ endedKind: 'server_restart' }, 'Ended by a restart', 'Ended by a restart 5 min ago'],
    [{ endedKind: 'runtime_lost' }, 'Crashed: its machine is gone', 'Crashed 5 min ago: its machine is gone'],
    [{ endedKind: 'container_stopped' }, 'Ended: its container stopped', 'Ended 5 min ago: its container stopped'],
    [{ endedKind: 'unknown' }, 'Crashed', 'Crashed 5 min ago'],
    [{ endedKind: 'something_new' }, 'Crashed', 'Crashed 5 min ago'],
    [{ endedKind: 'lost' }, 'Lost', 'Lost 5 min ago'],
    [{}, 'Did not start', 'Did not start 5 min ago'],
  ])('%j reads "%s"', (over, word, line) => {
    const s = ended({ ...over, endedReason: 'agent process exited with code 137 (credential containment)' });
    expect(sessionHeadline(s, 'not-running', ctx)).toBe(word);
    expect(sessionLineTwo(s, 'not-running', ctx)).toBe(line);
    // What the server wrote for its operator is evidence, and stands one press away.
    expect(sessionRowWord(s, 'not-running', ctx)!.reason).not.toContain('137');
  });

  it('a failed resume wins over the crash of the run before it (scenario 29)', () => {
    const s = ended({ endedKind: 'out_of_memory', endedReason: `${RESUME_FAILED_PREFIX}agent CLI claude was not found` });
    expect(sessionRowWord(s, 'not-running', ctx)!.word).toBe('Did not start again');
    expect([sessionTabOf(s), interruptedGroupOf(s)]).toEqual(['interrupted', 'failed_resume']);
    // A reason that merely mentions resuming is not a failed resume.
    expect(sessionRowWord(ended({ endedReason: 'It can be resumed to try again.' }), 'not-running', ctx)!.word).toBe('Did not start');
    expect(sessionRowWord(ended(), 'not-running', { ...ctx, resumeFailed: true })!.word).toBe('Did not start again');
  });

  it('a blocked task is said to be blocked, not finished', () => {
    const w = sessionRowWord(session({ status: 'idle' }), 'live', { ...ctx, claims: [claim({ status: 'in_review' }), claim({ taskId: 't2', status: 'blocked' })] })!;
    expect([w.case, w.state, w.word, w.press]).toEqual(['ready', 'needs-you', 'Is blocked', 'look']);
  });

  it('one that had no task and ended by itself is not said to have finished anything', () => {
    const w = sessionRowWord(ended({ status: 'exited', endedKind: 'exited_clean' }), 'not-running', { ...mine, claims: [] })!;
    expect([w.case, w.word]).toEqual(['finished_not_closed', 'Ended by itself']);
  });
});

describe('§5.2 row actions by case', () => {
  it('working or waiting: Complete (tick) and Terminate', () => {
    expect(sessionVerbsOf(session(), 'live')).toEqual(['complete-session', 'terminate']);
    expect(sessionVerbsOf(session({ status: 'idle' }), 'live')).toEqual(['complete-session', 'terminate']);
  });
  it('not confirmed to run: Resume first, then Complete, Terminate and Mark lost', () => {
    for (const status of ['running', 'idle']) {
      expect(sessionVerbsOf(session({ status }), 'stale')).toEqual(['resume', 'complete-session', 'terminate', 'mark-lost']);
    }
  });
  it('completed: Stop while its process is open, then Reopen and Follow-up', () => {
    expect(sessionVerbsOf(session({ outcome: 'completed' }), 'live')).toEqual(['close-process']);
    // Q2 = B (owner, 6 Oct): Reopen (a logged resume) beside Follow-up.
    expect(sessionVerbsOf(session({ outcome: 'completed', status: 'exited' }))).toEqual(['reopen-session']);
  });
  it('stopped: Resume', () => {
    expect(sessionVerbsOf(session({ outcome: 'stopped', status: 'exited' }))).toEqual(['resume']);
  });
  it('broken: Resume and Complete (and Dismiss)', () => {
    for (const endedKind of ['crashed', 'lost', 'credential_revoked', 'exited_clean']) {
      const status = endedKind === 'exited_clean' ? 'exited' : 'failed';
      expect(sessionVerbsOf(session({ status, endedKind }))).toEqual(['resume', 'complete-session', 'dismiss-session']);
    }
  });
});

describe('§5.3 the tabs of the old list', () => {
  it('keep their ids, so a kept tab still opens, and speak in the words of the states', () => {
    expect(SESSION_TABS.map((t) => [t.id, t.label])).toEqual([
      ['running', 'Working'], ['interrupted', 'Did not finish'], ['completed', 'Done'], ['stopped', 'Stopped'],
    ]);
    // This list counts what broke for everybody, in red. What one person is asked stands in Needs you.
    expect(SESSION_TABS.filter((t) => t.alert).map((t) => t.id)).toEqual(['interrupted']);
  });

  it('the four server filters match the brief', () => {
    expect(SESSION_TAB_FILTERS.running).toMatchObject({ sessionStatus: ['spawning', 'running', 'idle'], sessionOutcome: ['open', 'completed'] });
    expect(SESSION_TAB_FILTERS.interrupted).toMatchObject({ sessionStatus: ['exited', 'failed'], sessionOutcome: ['open'] });
    expect(SESSION_TAB_FILTERS.completed).toMatchObject({ sessionStatus: ['exited', 'failed'], sessionOutcome: ['completed'] });
    expect(SESSION_TAB_FILTERS.stopped).toMatchObject({ sessionOutcome: ['stopped'] });
  });

  it('every (outcome, status) pair lands in exactly one tab, and it agrees with the filters', () => {
    for (const status of ['spawning', 'running', 'idle', 'exited', 'failed']) {
      for (const outcome of ['open', 'completed', 'stopped']) {
        const s = session({ status, outcome });
        const matching = SESSION_TABS.filter((t) => {
          const f = t.filter as { sessionStatus?: string[]; sessionOutcome?: string[] };
          return (!f.sessionStatus || f.sessionStatus.includes(status)) && (!f.sessionOutcome || f.sessionOutcome.includes(outcome));
        });
        expect(matching.map((t) => t.id), `${outcome}/${status}`).toEqual([sessionTabOf(s)]);
      }
    }
  });

  it('what is not confirmed stays among the working ones, and a stopped one never does', () => {
    expect(sessionTabOf(session())).toBe('running');
    expect(sessionTabOf(session({ outcome: 'stopped', status: 'running' }))).toBe('stopped');
    expect(sessionTabOf(session({ outcome: 'open', status: 'spawning' }))).toBe('running');
  });
});

describe('§6.8 line 2 for multiple tasks', () => {
  it('"Working · 2 tasks · 1 done · 1 offered" (scenario 16: offered is not a claim)', () => {
    const claims = [claim({ taskId: 'a' }), claim({ taskId: 'b' }), claim({ taskId: 'c', endedAt: ago(MIN), endReason: 'task_done' })];
    expect(sessionLineTwo(session(), 'live', { ...ctx, claims, offered: 1 })).toBe('Working · 2 tasks · 1 done · 1 offered');
  });

  it('scenario 15 — claims A and B, A completed: only B is current', () => {
    const claims = [claim({ taskId: 'a', endedAt: ago(MIN), endReason: 'task_done' }), claim({ taskId: 'b' })];
    expect(sessionLineTwo(session(), 'live', { ...ctx, claims })).toBe('Working · 1 task · 1 done');
  });

  it('finished work names its tasks', () => {
    const claims = [claim({ status: 'in_review' }), claim({ taskId: 't2', status: 'in_review' })];
    expect(sessionLineTwo(session({ status: 'idle' }), 'live', { ...ctx, claims })).toBe('Has finished · 2 tasks');
  });

  it('claims from working_on edges carry status, endedAt and endReason', () => {
    const claims = claimsFromEdges('s1', [
      { type: 'working_on', source: { id: 's1' }, target: { id: 't1', title: 'A', state: { status: 'working' } }, props: { status: 'in_review' } },
      { type: 'working_on', source: { id: 's1' }, target: { id: 't2', title: 'B', state: { status: 'done' } }, props: { endedAt: ago(MIN), endReason: 'task_done' } },
      { type: 'working_on', source: { id: 'other' }, target: { id: 't3', title: 'C', state: {} }, props: {} },
      { type: 'tracks', source: { id: 's1' }, target: { id: 't4', title: 'D', state: {} }, props: {} },
    ]);
    expect(claims.map((c) => [c.taskId, c.status, c.endReason ?? null])).toEqual([
      ['t1', 'in_review', null],
      ['t2', 'done', 'task_done'],
    ]);
  });

  it('an offered task is on the row, not a claim (§6.3 R1)', () => {
    const state = { kind: 'work_session', status: 'running', outcome: 'open', offeredTaskIds: ['t-c'] };
    expect(offeredCountOf(state)).toBe(1);
    expect(offeredCountOf({ kind: 'work_session', status: 'running' })).toBe(0);
    expect(claimTally([{ taskId: 't-a', title: 'A', status: 'working', endedAt: null }], offeredCountOf(state))).toContain('1 offered');
  });
});

describe('§5.3.1 groups and awkward cases', () => {
  it('case 3 — a one-shot worker that ended by itself with nothing left to do comes first, with its bulk verb', () => {
    const rows = [{ id: 'c', state: ended({ endedKind: 'crashed' }) }, { id: 'f', state: ended({ status: 'exited', endedKind: 'exited_clean' }) }];
    const groups = groupSessionRows('interrupted', rows, (r) => r.state, (r) => (r.id === 'f' ? { claims: inReview } : {}));
    expect(groups[0]).toMatchObject({ id: 'finished_not_closed', label: 'Has finished (1)', bulk: 'complete-all' });
  });

  it('case 4 — many at once are grouped by what ended them', () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, state: ended({ endedKind: 'server_restart' }) })),
      ...Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, state: ended({ endedKind: 'credential_revoked' }) })),
    ];
    expect(groupSessionRows('interrupted', rows, (r) => r.state).map((g) => [g.label, g.bulk])).toEqual([
      ['Ended by a restart (12)', 'resume-all'],
      ['Login disconnected (5)', 'reconnect-resume-all'],
    ]);
  });

  it('case 5 — old history: a broken row offers Dismiss, which stops it', () => {
    const old = ended({ endedKind: 'crashed', exitedAt: ago(30 * DAY) });
    expect(sessionVerbsOf(old)).toContain('dismiss-session');
    expect(sessionTabOf({ ...old, outcome: 'stopped' })).toBe('stopped');
  });

  it('case 7 — a running child under a completed parent names its parent’s tab', () => {
    const parent = { title: 'Coordinator X', state: session({ outcome: 'completed', status: 'exited' }) };
    expect(crossTabBreadcrumb(parent, 'running')).toBe('↳ under Coordinator X (Done)');
    // A parent in the same tab nests normally: no breadcrumb.
    expect(crossTabBreadcrumb({ title: 'P', state: session() }, 'running')).toBeNull();
  });

  it('case 10 — done ones whose process is open are spare: they stand together, with one verb for all', () => {
    const rows = [
      { id: 'w', state: session() },
      { id: 'f1', state: session({ outcome: 'completed' }) },
      { id: 'f2', state: session({ outcome: 'completed', status: 'idle' }) },
    ];
    expect(groupSessionRows('running', rows, (r) => r.state).map((g) => [g.id, g.label, g.rows.map((r) => r.id), g.bulk])).toEqual([
      ['working', null, ['w'], null],
      ['finished_open', 'Done, not closed yet (2)', ['f1', 'f2'], 'stop-all-finished'],
    ]);
  });

  it('case 10 (refusal) — a server that is full says so, and offers only what frees a place (scenario 28)', () => {
    // Done ones never count toward the cap (S28 in session-outcome-301.pg), so closing them is not offered.
    expect(capRefusalHint('session concurrency cap reached (8/8)')).toBe('All 8 places for agents are taken. Stop one that you do not need, or wait until one ends.');
    expect(capRefusalHint('session concurrency cap reached')).toMatch(/^Every place for an agent is taken\./);
    expect(capRefusalHint('entity not found')).toBeNull();
  });

  it('case 12 — quick flips: a row that left Working stays on screen for ~10 s', () => {
    const a = { id: 'a' };
    const lingering = new Map([['a', { row: a, leftAt: NOW - 4_000 }]]);
    expect(withGrace([], lingering, NOW).map((r) => r.id)).toEqual(['a']);
    expect(withGrace([], lingering, NOW + 7_000)).toEqual([]);
    // Back in the query: shown once, not twice.
    expect(withGrace([a], lingering, NOW)).toEqual([a]);
  });
});
