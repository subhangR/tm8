/**
 * 448: ask reminders, the pure parts. What is an ask or a promise, what closes
 * it (a reply alone does not close a request), which items a digest names, and
 * the digest text.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SETTINGS, digestKey, foldItems, hasEvidence, isCommitment, isRequest, renderDigest, selectDue, settingsOf, taskItems,
  type LiveItem,
} from '../../src/bridges/ask-reminders.js';
import type { LogMessage } from '../../src/bridges/summary.js';
import { parseItemNumbers, parseLater, parseReminders, parseBridgeCommand } from '../../src/bridges/commands/parse.js';

const BRIDGE = 'bridge-1';
let n = 0;
const at = (min: number) => new Date(Date.UTC(2026, 11, 5, 8, 0) + min * 60_000).toISOString();
function msg(p: Partial<LogMessage> & { body: string }): LogMessage {
  n += 1;
  return {
    id: p.id ?? `m${n}`, createdAt: p.createdAt ?? at(n), authorKey: p.authorKey ?? 'ext:tharak', authorName: p.authorName ?? 'Tharak',
    body: p.body, parentId: p.parentId ?? null, rootId: p.rootId ?? null, direction: p.direction === undefined ? 'in' : p.direction,
  };
}
const agent = (p: Partial<LogMessage> & { body: string }) => msg({ authorKey: 'tm-agent', authorName: 'Opus', direction: 'out', ...p });
const S = { ...DEFAULT_SETTINGS, timezone: 'Asia/Dubai' };

describe('what is tracked', () => {
  it('requests, imperative or polite, are asks; chatter is not', () => {
    expect(isRequest('delete it and clear space so it doenst impact')).toBe(true);
    expect(isRequest('Can you go through my chat and set the reminders')).toBe(true);
    expect(isRequest('think all the case write the spec and develop and deploy')).toBe(true);
    expect(isRequest('lunch and then home, great day')).toBe(false);
    expect(isRequest('write the spec and deploy it')).toBe(true);
    expect(isRequest('please switch it on')).toBe(true);
    expect(isRequest('morning all, lunch was great')).toBe(false);
    expect(isRequest('see https://example.com/please-fix')).toBe(false);
  });

  it('agent promises are commitments', () => {
    expect(isCommitment("I'll switch it on after the deploy")).toBe(true);
    expect(isCommitment('Will confirm once CI is green')).toBe(true);
    expect(isCommitment('Deployed.')).toBe(false);
  });

  it('completion evidence, with a negation guard', () => {
    expect(hasEvidence('✅ deployed')).toBe(true);
    expect(hasEvidence('PR https://github.com/o/r/pull/12')).toBe(true);
    expect(hasEvidence('not done yet')).toBe(false);
    expect(hasEvidence('on it 👍')).toBe(false);
    expect(hasEvidence("it hasn't been deployed")).toBe(false);
  });

  it('a command is never an item', () => {
    expect(foldItems(BRIDGE, [msg({ body: '/tasks open please' })])).toEqual([]);
  });
});

describe('the fold', () => {
  it('a reply acknowledges a request but does not close it; threaded evidence does', () => {
    const ask = msg({ id: 'a1', body: 'please enable reminders in this group' });
    const ack = agent({ body: 'On it 👍', parentId: 'a1' });
    let items = foldItems(BRIDGE, [ask, ack]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ sourceKey: 'msg:a1', kind: 'ask', state: 'acknowledged', authorName: 'Tharak' });
    const done = agent({ body: '✅ enabled and verified', parentId: 'a1' });
    items = foldItems(BRIDGE, [ask, ack, done]);
    expect(items.find(i => i.sourceKey === 'msg:a1')!.state).toBe('done');
  });

  it('unthreaded evidence does not close an ask (it could be about anything)', () => {
    const items = foldItems(BRIDGE, [msg({ id: 'a2', body: 'Can you fix the zip upload?' }), agent({ body: 'deployed the other fix' })]);
    expect(items.find(i => i.sourceKey === 'msg:a2')!.state).toBe('open');
  });

  it('a plain question is closed by any answer from someone else, not by its author', () => {
    const q = msg({ id: 'q1', body: 'what time is the standup?' });
    expect(foldItems(BRIDGE, [q, msg({ body: 'also, hello?', parentId: 'q1' })])[0]!.state).toBe('open');
    expect(foldItems(BRIDGE, [q, msg({ authorKey: 'ext:ravi', authorName: 'Ravi', body: '10am', parentId: 'q1' })])[0]!.state).toBe('done');
  });

  it('the author closes or drops their own ask', () => {
    const a = msg({ id: 'a3', body: 'please book the venue' });
    expect(foldItems(BRIDGE, [a, msg({ body: 'never mind, sorted elsewhere', parentId: 'a3' })])[0]!.state).toBe('dropped');
    expect(foldItems(BRIDGE, [a, msg({ body: 'thanks, works now', parentId: 'a3' })])[0]!.state).toBe('done');
  });

  it('an agent promise is a commitment, closed by evidence in the same thread', () => {
    const ask = msg({ id: 'a4', body: 'check the deploy' });
    const promise = agent({ id: 'c1', body: "I'll report back after the deploy", parentId: 'a4' });
    let items = foldItems(BRIDGE, [ask, promise]);
    expect(items.map(i => [i.kind, i.state])).toEqual([['ask', 'acknowledged'], ['commitment', 'open']]);
    items = foldItems(BRIDGE, [ask, promise, agent({ body: 'deployed ✅', parentId: 'a4' })]);
    expect(items.map(i => i.state)).toEqual(['done', 'done']);
  });

  it("the bridge's own notices neither open nor close items", () => {
    const items = foldItems(BRIDGE, [msg({ id: 'a5', body: 'please fix it' }),
      msg({ authorKey: BRIDGE, direction: null, body: '✅ done', parentId: 'a5' })]);
    expect(items[0]!.state).toBe('open');
  });

  it('group tasks: pulled is open, others acknowledged', () => {
    const t = taskItems([{ taskId: 't1', title: 'Ship reminders', status: 'working', assignees: ['Opus'] }], new Date());
    expect(t[0]).toMatchObject({ sourceKey: 'task:t1', kind: 'task', state: 'acknowledged', excerpt: 'Ship reminders (working)' });
  });
});

const live = (p: Partial<LiveItem>): LiveItem => ({
  id: p.id ?? `id${p.no ?? 1}`, no: p.no ?? 1, kind: p.kind ?? 'ask', authorName: p.authorName ?? 'Tharak', excerpt: p.excerpt ?? 'please do it',
  state: p.state ?? 'open', askedAt: p.askedAt ?? at(0), remindedAt: p.remindedAt ?? null, remindCount: p.remindCount ?? 0,
  silenced: p.silenced ?? false, snoozedUntil: p.snoozedUntil ?? null,
});

describe('selectDue', () => {
  const now = new Date(at(300)); // 5h after at(0)
  it('first reminder after remindAfter (promises sooner), repeats after remindEvery, continues beyond the old limit', () => {
    expect(selectDue([live({ askedAt: at(100) })], S, now)).toHaveLength(0); // 200m < 240m
    expect(selectDue([live({ askedAt: at(0) })], S, now)).toHaveLength(1);
    expect(selectDue([live({ kind: 'commitment', askedAt: at(170) })], S, now)).toHaveLength(1); // 130m ≥ 120m
    expect(selectDue([live({ remindedAt: at(0), remindCount: 1 })], S, now)).toHaveLength(0); // 300m < 1440m
    expect(selectDue([live({ remindedAt: at(0), remindCount: 1 })], { ...S, remindEveryMin: 5 }, now)).toHaveLength(1);
    expect(selectDue([live({ remindedAt: at(0), remindCount: 300 })], { ...S, remindEveryMin: 5 }, now)).toHaveLength(1);
    expect(selectDue([live({ silenced: true })], S, now)).toHaveLength(0);
  });
  it('a snoozed item waits; once the snooze ends it is due', () => {
    expect(selectDue([live({ snoozedUntil: at(400) })], S, now)).toHaveLength(0);
    expect(selectDue([live({ askedAt: at(290), snoozedUntil: at(299) })], S, now)).toHaveLength(1);
  });
});

describe('renderDigest', () => {
  const now = new Date(at(300));
  it('nothing due, no digest', () => {
    expect(renderDigest([], S, now)).toBeNull();
  });
  it('tasks, then promises, then asks; numbered; capped; no last reminder', () => {
    const items = [
      live({ no: 4, askedAt: at(0), excerpt: 'delete it and clear space' }),
      live({ no: 2, kind: 'commitment', authorName: 'Opus', askedAt: at(60), excerpt: "I'll confirm the zip arrived" }),
      live({ no: 7, kind: 'task', authorName: 'Opus', excerpt: 'Ship reminders (working)' }),
      live({ no: 5, state: 'acknowledged', askedAt: at(10), remindCount: 2, excerpt: 'test every 5 mins' }),
    ];
    expect(renderDigest(items, S, now)).toBe([
      '⏰ Still open here (4):',
      '7. Task "Ship reminders (working)" (Opus)',
      '2. 🤝 Opus promised, 4h ago: "I\'ll confirm the zip arrived"',
      '4. Tharak, 5h ago: "delete it and clear space"',
      '5. Tharak, 5h ago: "test every 5 mins" (acknowledged, not done)',
      'Reply /done 7 · /later 7 2h · /asks for all',
    ].join('\n'));
    const capped = renderDigest(items, { ...S, digestMaxItems: 2 }, now)!;
    expect(capped).toContain('…and 2 more (/asks)');
  });
  it('old items ask still wanted once and remain eligible indefinitely', () => {
    const item = live({ askedAt: at(-31 * 1440), remindCount: 300 });
    expect(renderDigest([item], S, now)).toContain('still wanted?');
    expect(renderDigest([{ ...item, reconfirmedAt: at(0) }], S, now)).not.toContain('still wanted?');
    expect(selectDue([item], S, now)).toHaveLength(1);
  });
  it('the notice key changes with each reminder round, not with the clock', () => {
    const a = [live({ id: 'x', remindCount: 0 })];
    expect(digestKey(BRIDGE, a)).toBe(digestKey(BRIDGE, a));
    expect(digestKey(BRIDGE, a)).not.toBe(digestKey(BRIDGE, [live({ id: 'x', remindCount: 1 })]));
  });
});

describe('settings and commands', () => {
  it('settingsOf fills defaults and refuses a missing zone', () => {
    expect(settingsOf(null)).toBeNull();
    expect(settingsOf({ remindAfterMin: 5 })).toBeNull();
    expect(settingsOf({ timezone: 'Asia/Dubai', remindEveryMin: 5 })).toEqual({ ...DEFAULT_SETTINGS, timezone: 'Asia/Dubai', remindEveryMin: 5 });
  });
  it('parses /asks /done /drop /later /reminders', () => {
    expect(parseBridgeCommand('/asks')).toMatchObject({ kind: 'command', verb: 'asks' });
    expect(parseBridgeCommand('/open')).toMatchObject({ kind: 'command', verb: 'asks' });
    expect(parseBridgeCommand('/done 3')).toMatchObject({ kind: 'command', verb: 'done', args: '3' });
    expect(parseBridgeCommand('/snooze 3 2h')).toMatchObject({ kind: 'command', verb: 'later' });
    expect(parseItemNumbers('#3, 4 4')).toEqual([3, 4]);
    expect(parseItemNumbers('three')).toBeNull();
    expect(parseLater('3 2h')).toEqual({ nos: [3], ms: 7_200_000 });
    expect(parseLater('3 4 1d')).toEqual({ nos: [3, 4], ms: 86_400_000 });
    expect(parseLater('3')).toBeNull();
    expect(parseReminders('')).toEqual({ kind: 'show' });
    expect(parseReminders('on')).toEqual({ kind: 'on' });
    expect(parseReminders('every 5m')).toEqual({ kind: 'every', minutes: 5 });
    expect(parseReminders('every 1m')).toBeNull();
    expect(parseReminders('maybe')).toBeNull();
  });
});
