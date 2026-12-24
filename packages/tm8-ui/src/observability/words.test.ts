/** The rules behind the words: what reads as wrong, what reads as unknown, and what one thing is called. */
import { describe, expect, it } from 'vitest';
import {
  TELEMETRY_ALERTS, TELEMETRY_RESULTS, TelemetryAlertListSchema, TelemetryDeliverySchema, TelemetryOverviewSchema, TelemetrySecuritySchema,
  TelemetryServerSchema, TelemetrySessionDetailSchema, TelemetrySessionListSchema, TelemetryUsageSchema,
} from '@tm8/contract';
import { needsOf, pageStates, roomOf } from './needs';
import { alerts, delivery, known, machine, missing, overview, security, server, sessionDetail, sessionList, usage } from './telemetry.testkit';
import { ALERTS, RESULTS, compact, dayName, jobName, lasted, modelName, money, percent, refusalName, since, workName } from './words';

describe('the test data is what the contract allows', () => {
  it.each([
    ['overview', TelemetryOverviewSchema, overview()], ['sessions', TelemetrySessionListSchema, sessionList()], ['session', TelemetrySessionDetailSchema, sessionDetail()],
    ['usage', TelemetryUsageSchema, usage()], ['server', TelemetryServerSchema, server({}, 90)], ['delivery', TelemetryDeliverySchema, delivery()],
    ['security', TelemetrySecuritySchema, security()], ['alerts', TelemetryAlertListSchema, alerts()],
  ])('%s', (_name, schema, value) => {
    expect(schema.safeParse(value).error?.issues ?? []).toEqual([]);
  });
});

describe('is there room for more agents', () => {
  const calm = { load: known(2.1), swapUsedBytes: known(0) };
  it('says no with every reason, the worst first, and when it was read', () => {
    const room = roomOf(machine({ load: known(112) }))!;
    expect(room.ok).toBe(false);
    expect(room.says).toMatch(/^No\. Do not start more agents here now: load was 112 on 8 cores and swap was 100% full at \d\d:\d\d\.$/);
    expect(room.word).toBe('Overloaded');
    expect(roomOf(machine({ load: known(3) }))!.word).toBe('Swap is full');
    expect(roomOf(machine({ ...calm, diskUsedBytes: known(97), diskTotalBytes: known(100) }))!.word).toBe('Disk is nearly full');
  });
  it('says yes with what it read', () => {
    expect(roomOf(machine(calm))).toMatchObject({ ok: true, says: expect.stringMatching(/^Yes: load was 2\.1 on 8 cores and memory was 52% full at/) });
  });
  it('says nothing when no reading can tell: silence is not a yes', () => {
    expect(roomOf(machine({ load: missing(), memoryUsedBytes: missing() }))).toBeNull();
  });
  it('does not call a machine without swap full', () => {
    expect(roomOf(machine({ load: known(1), swapUsedBytes: known(0), swapTotalBytes: known(0) }))!.ok).toBe(true);
  });
});

describe('what needs a look', () => {
  it('is the three lines of the approved page, worst first, and then the open alerts they do not say', () => {
    expect(needsOf(overview(), alerts()).map((n) => n.lead + n.rest)).toEqual([
      `10 server restarts ended 33 agent sessions ${since(overview().period)}.`,
      expect.stringMatching(/^Is there room for more agents on this server\? No\./),
      '408 of 410 tasks marked working have no live agent.',
      '3 more alerts are open: a loop that is switched on did not run, a loop failed 3 times in a row, pull request checks not read for 1 hour.',
    ]);
  });
  it('is nothing when nothing is wrong, and one of a thing is said in the singular', () => {
    const quiet = alerts({ items: alerts().items.map((a) => (a.state.value === 'open' ? { ...a, state: { value: 'quiet' as const, missing: null } } : a)) });
    expect(needsOf(overview({ restarts: [], machine: null, tasks: { working: 2, withLiveAgent: 2 } }), quiet)).toEqual([]);
    expect(needsOf(overview({ restarts: [], machine: null, tasks: { working: 1, withLiveAgent: 0 } }), quiet).map((n) => n.lead)).toEqual(['1 of 1 task marked working has no live agent']);
  });
  it('counts an open alert only once: what a line already says is not said again', () => {
    const calm = overview({ restarts: [], tasks: { working: 2, withLiveAgent: 2 }, machine: machine({ load: known(1), swapUsedBytes: known(0) }) });
    expect(needsOf(calm, alerts()).map((n) => n.lead + n.rest)).toEqual(['6 alerts are open: swap above 80% for 10 minutes, load above the number of cores for 10 minutes, task marked working with no live agent for 1 hour and 3 more.']);
    const one = alerts({ items: alerts().items.map((a) => (a.id === 'loop_failing' ? a : { ...a, state: { value: 'quiet' as const, missing: null } })) });
    expect(needsOf(calm, one).map((n) => n.lead + n.rest)).toEqual(['1 alert is open: a loop failed 3 times in a row.']);
  });
  it('says once that the disk is full, and names the alert as long as there is still room for agents', () => {
    const low = alerts({ items: alerts().items.map((a) => ({ ...a, state: { value: a.id === 'disk_low' ? 'open' as const : 'quiet' as const, missing: null } })) });
    const used = (part: number) => overview({ restarts: [], tasks: { working: 0, withLiveAgent: 0 }, machine: machine({ load: known(1), swapUsedBytes: known(0), diskUsedBytes: known(part), diskTotalBytes: known(100) }) });
    expect(needsOf(used(92), low).map((n) => n.lead + n.rest)).toEqual(['1 alert is open: a disk with less than 10% free.']);
    expect(needsOf(used(97), low).map((n) => n.id)).toEqual(['room']);
  });
  it('does not take a machine nobody could read for good news, and says nothing of one this person may not see', () => {
    const blind = overview({ restarts: [], tasks: { working: 0, withLiveAgent: 0 }, machine: machine({ load: missing(), memoryUsedBytes: missing(), swapUsedBytes: missing() }) });
    expect(needsOf(blind, null).map((n) => [n.id, n.lead + n.rest])).toEqual([['room', 'Is there room for more agents on this server? Nobody can say: there is no reading of its load or its memory.']]);
    expect(needsOf({ ...blind, machine: null }, null)).toEqual([]);
  });
  it('gives the list of pages the same facts in a few words, and is quiet about the rest', () => {
    expect(pageStates(overview(), alerts())).toEqual({ overview: '4 to look at', server: 'Overloaded', delivery: '408 tasks, no agent', alerts: '6 open' });
    expect(pageStates(null, null)).toEqual({});
  });
});

describe('names', () => {
  it('have a word for every result and every alert of the contract', () => {
    expect(RESULTS.map((r) => r.id).sort()).toEqual([...TELEMETRY_RESULTS].sort());
    expect(Object.keys(ALERTS)).toEqual([...TELEMETRY_ALERTS]);
  });
  it('call two sizes of one model by one name, and keep the id of a model nobody named', () => {
    expect([modelName('claude-opus-5-5'), modelName('claude-opus-5-5[1m]')]).toEqual(['Opus 5.5', 'Opus 5.5']);
    expect(modelName('gpt-5.6-sol')).toBe('GPT 5.6 Sol');
    expect(modelName('someone/new-model')).toBe('someone/new-model');
    expect(modelName(null)).toBe('Model not recorded');
  });
  it('turn an unknown code into words instead of hiding it', () => {
    expect(refusalName('credential_required')).toBe('Login missing');
    expect(refusalName('a_brand_new_reason')).toBe('A brand new reason');
    expect(jobName('tracking.forge-watcher')).toBe('Pull request watcher');
    expect(jobName('sweep.bridge-fix-notices')).toBe('Bridge fix notices');
    expect(jobName('retention.mcp-call-audit')).toBe('MCP call audit');
    expect(jobName('sweep.mcp-oauth-pending')).toBe('MCP OAuth pending');
  });
  it('name work by what it is', () => {
    expect(workName({ kind: 'bridge', id: null, name: 'whatsapp' })).toBe('WhatsApp assistants');
    expect(workName({ kind: 'project', id: null, name: 'tm8' })).toBe('tm8');
  });
});

describe('numbers and times', () => {
  it('never round a small cost to nothing, nor a share to all of it', () => {
    expect([money(0), money(0.004), money(0.0099), money(0.01), money(20.89)]).toEqual(['$0.00', 'under $0.01', 'under $0.01', '$0.01', '$20.89']);
    expect([percent(721, 723), percent(723, 723), percent(1, 3), percent(0, 0)]).toEqual([99, 100, 33, 0]);
  });
  it('round a big number and never up to a thousand k', () => {
    // Four figures are read as fast as "1k", which is as good as half of them missing.
    expect([0, 842, 1499, 9_999, 10_000, 614_629, 999_499, 999_500, 117_600_000].map(compact)).toEqual(['0', '842', '1,499', '9,999', '10k', '615k', '999k', '1M', '117.6M']);
    expect([0.32, 20.891, 1240.4].map(money)).toEqual(['$0.32', '$20.89', '$1,240']);
  });
  it('say how long in minutes, hours or days', () => {
    expect([20_000, 39, 60, 135, 2734, 17_280].map((m) => lasted(m === 20_000 ? m : m * 60_000))).toEqual(['under 1 min', '39 min', '1 h', '2 h 15 min', '45 h 34 min', '12 days']);
  });
  it('name the first day of a period by its UTC day, because a read of a Space covers whole ones', () => {
    expect(since({ spaceId: null, from: '2026-12-15T00:00:00.000Z', to: '2026-12-22T14:00:00.000Z' })).toBe(`since ${dayName('2026-12-15')}`);
  });
  it('keep a UTC day on its day in every time zone', () => {
    expect(dayName('2026-12-22')).toMatch(/22/);
    expect(dayName('2026-12-01')).toMatch(/\b1\b/);
  });
});
