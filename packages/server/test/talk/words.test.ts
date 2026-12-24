/**
 * The small rules of Talk that need no database: one line for a message, the pull requests a text names, where a page goes on, and
 * what somebody is doing, in one word.
 */
import { describe, expect, it } from 'vitest';

import { TALK_WORDS_MAX, TalkPartySchema, talkParty, type TalkParty, type TalkRecording } from '@tm8/contract';
import { Everybody, cursorOf, pullsNamed, readCursor, wordsOf, type RawParty } from '../../src/talk/reads.js';

describe('one line for a message', () => {
  it.each([
    [null, 'The table stands.\nMore of it.', 'The table stands.'],
    [null, '## The table **stands**\n\nMore.', 'The table stands'],
    [null, '\n---\n\n- `talk.ts`: *new*', 'talk.ts: *new*'],
    [null, '1. First\n2. Second', 'First'],
    [null, '> Which   name?', 'Which name?'],
    ['The sender\'s own', '# Something else', 'The sender\'s own'],
    ['  ', 'Not blank', 'Not blank'],
    [null, '42', '42'],
    [null, '#12 is merged', '#12 is merged'],
  ])('is of (%j, %j) %j', (summary, text, words) => { expect(wordsOf(summary, text)).toBe(words); });

  it('is not longer than the page has room for, and ends with a whole letter', () => {
    const words = wordsOf(null, `${'a'.repeat(TALK_WORDS_MAX - 1)}🛠 and more`);
    expect(words).toBe('a'.repeat(TALK_WORDS_MAX - 1));
  });
});

describe('the pull requests a text names', () => {
  it('are found by number, by word and by address, each once', () => {
    expect(pullsNamed('Look at #12, PR 13, PR #14 and pull request 15. Again #12. And https://github.com/octo/widgets/pull/16#discussion.')).toEqual([
      ...[12, 13, 14, 15].map((number) => ({ number, repository: null })), { number: 16, repository: 'octo/widgets' }]);
  });
  it('are not everything with a number behind a sign', () => {
    for (const text of ['abc#12', '&#39;', 'page/#12', '#0', 'colour #aabbcc', 'APR 12', 'SPR12', '#12345678']) expect(pullsNamed(text), text).toEqual([]);
  });
});

describe('where a page goes on', () => {
  it('is a key that comes back as it was, to the microsecond', () => {
    const at = '2026-12-24T08:00:00.123456+00:00';
    for (const id of ['b.17', 'm.0f8fad5b-d9cb-469f-a165-70867728950e.1f8fad5b-d9cb-469f-a165-70867728950e']) expect(readCursor(cursorOf(at, id))).toEqual({ at, id });
  });
  it('is no key when somebody made it up', () => {
    for (const key of ['', 'made-up', cursorOf('soon', 'b.17'), cursorOf('2026-13-45T99:00:00Z', 'b.17'), cursorOf('2026-12-24T08:00:00Z', `b.17' or true`)]) expect(readCursor(key), key).toBeNull();
  });
});

describe('what somebody is doing', () => {
  const [ID, ANNA] = ['0f8fad5b-d9cb-469f-a165-70867728950e', 'a0000000000000001'];
  const recording: TalkRecording = { on: true, notBefore: null, changedAt: null, changedBy: null, mayChange: false };
  const [early, late] = ['2026-12-24T08:00:00+00:00', '2026-12-24T09:00:00+00:00'];
  const party = (raw: Partial<RawParty>, over: Partial<TalkRecording> = {}): TalkParty => {
    const kind = raw.kind ?? 'session'; const key = kind === 'helper' ? talkParty.helper(ID, ANNA) : talkParty.session(ID);
    const all = new Everybody({ me: null, recording: { ...recording, ...over }, restarts: [], parties: [{ key, kind, open: true, name: null, agentTool: 'claude-code', node: 'here', ...raw }] }, null, {}, 'here');
    return TalkPartySchema.parse(all.parties()[0]);
  };

  it.each([
    ['runs', { live: true }, 'at_work'], ['said that it is done', { live: false, outcome: 'completed', endedKind: 'terminated' }, 'finished'],
    ['ended by itself', { live: false, outcome: 'open', endedKind: 'exited_clean' }, 'finished'], ['was ended', { live: false, outcome: 'open', endedKind: 'terminated' }, 'stopped'],
  ] as [string, Partial<RawParty>, string][])('of a session that %s', (_what, raw, state) => { expect(party(raw).state).toBe(state); });

  it.each([
    ['has reported', { live: true, finished: true }, 'finished'], ['is in its session\'s process', { live: true, processSince: early, lastSignAt: late }, 'at_work'],
    ['went with the process before', { live: true, processSince: late, lastSignAt: early }, 'stopped'], ['is in a session that has ended', { live: false, lastSignAt: late }, 'stopped'],
    ['has not done anything yet', { live: true, processSince: early, startedAt: late }, 'at_work'],
  ] as [string, Partial<RawParty>, string][])('of a helper that %s', (_what, raw, state) => { expect(party({ kind: 'helper', ...raw }).state).toBe(state); });

  it.each([
    ['runs', { live: true }, {}, 'live'], ['is read', { live: false, record: 'read' }, {}, 'read'], ['is being read', { live: false, record: 'reading' }, {}, 'reading'],
    ['nobody has opened', { live: false, record: null }, {}, 'waiting'], ['has no record', { live: false, record: 'none' }, {}, 'none'], ['ran another tool', { live: true, agentTool: 'codex' }, {}, 'none'],
    ['runs while it is switched off', { live: true }, { on: false }, 'off'], ['was read before it was switched off', { live: false, record: 'read' }, { on: false }, 'read'],
    ['ran on another server', { live: false, node: 'there', record: 'reading' }, {}, 'none'], ['ran there and was read there', { live: false, node: 'there', record: 'read' }, {}, 'read'],
  ] as [string, Partial<RawParty>, Partial<TalkRecording>, string][])('and how far the record is read of a session that %s', (_what, raw, over, record) => { expect(party(raw, over).record).toBe(record); });
});
