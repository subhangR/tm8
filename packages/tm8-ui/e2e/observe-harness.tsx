import { createRoot } from 'react-dom/client';
import '../src/styles/tokens.css';
import '../src/styles/canvas-extra.css';
import '../src/styles/app.css';
import '../src/kit/kit.css';
import '../src/shell/shell.css';
import '../src/panels/panels.css';
import '../src/terminal/terminal.css';
import '../src/shell/palette.css';
import '../src/graph/graph.css';
import '../src/servers/server.css';
import '../src/styles/native.css';
import { CollabError, type TelemetryResultCounts } from '@tm8/contract';
import { createFixtureSeam, FIXTURE_SPACE_ID } from '../src/data/fixtures/seam-fixture';
import {
  NOW, alerts, counts, iso, known, machine, missing, overview, restarts, series, server, session, sessionDetail, sessionList, sessions, telemetry, telemetryPort, usage, type Answers,
} from '../src/observability/telemetry.testkit';
import type { TalkPort } from '../src/observability/talk/port';
import { message, talkPort } from '../src/observability/talk/talk.testkit';
import { longText, nothingSaid, oneSession, quietHour, wholeSpace } from '../src/observability/talk/worlds.testkit';
import { installActiveStyle } from '../src/theme/style-store';
import { GateApp } from '../src/views/GateApp';

/**
 * OBSERVE IN A REAL BROWSER, over the shipping shell. What jsdom cannot say about these pages is what a chart looks
 * like, whether a phone scrolls sideways, and whether the list, the band and the page line up; `capture-observe.mjs`
 * asks that here. The telemetry answers are test data (`telemetry.testkit.ts`): the numbers on these pictures were made
 * up, and nothing that ships can reach them.
 *
 *   ?role=   member | space-admin | server-admin (default)   who is looking
 *   ?state=  live (default)
 *            first-day   the day this ships: no curve is older than two hours, no early restart has a reason
 *            gaps        what the server could not count: two restarts, two parts of a tool's tokens, the last two days,
 *                        and two days of one model. And a loop that has not run yet
 *            busy        more sessions than one read gives: the newest 500 of 1,300
 *            empty       a new Space: nothing ran, nothing is switched on
 *            failing     the server answers nothing
 *   ?telemetry=off         a build without the dashboard: the graph has its panel to itself, as before there was one
 *   ?talk=   session (default)  one lead with 46 helpers and 560 messages, about ten of them in the last hour
 *            space       a day of 100 sessions with 400 helpers and 5,000 messages, one session closed to the reader
 *            long        the last message is as long as tm8 keeps one
 *            quiet       the last word was six hours ago
 *            empty       nobody has said anything
 *            failing     the server answers nothing
 *            old         a server that does not have the operations yet
 */
const params = new URLSearchParams(window.location.search);
const role = params.get('role') ?? 'server-admin';
const state = params.get('state') ?? 'live';
const serverAdmin = role === 'server-admin';

const none: Answers = telemetry({
  overview: overview({
    sessions: { started: 0, results: counts(), byDay: [] },
    restarts: [], tasks: { working: 0, withLiveAgent: 0 }, loops: { on: 0, neverRan: 0, failing: 0 }, dearestChat: null, machine: machine({ load: { value: 0.4, missing: null }, swapUsedBytes: { value: 0, missing: null } }),
  }),
  sessions: sessionList([]),
  usage: usage({ totals: [], byModel: [], byTeammate: [], loops: [], chat: null, sessionsNotRead: 0, limitsSeen: 0, loginsFailed: 0 }),
  delivery: { ...telemetry().delivery, pullRequests: [], loops: [], doneTasks: { total: 0, allTicked: 0, someOpen: 0, noCriteria: 0 }, leadTime: { ...telemetry().delivery.leadTime, pullRequests: 0, buildHours: missing(), openHours: missing() } },
  security: { ...telemetry().security, stops: [], refusals: [], approvals: [], connectorCalls: { days: telemetry().security.connectorCalls.days, succeeded: series(Array(15).fill(0)), failed: series(Array(15).fill(0)), refused: series(Array(15).fill(0)) } },
});
const firstDay: Answers = telemetry({
  overview: overview({ machine: machine({ swapUsedBytes: missing(), swapTotalBytes: missing(), waitingPercent: missing() }) }),
  session: sessionDetail({ tools: null, launch: null }),
  server: server({ machine: machine({ swapUsedBytes: missing(), swapTotalBytes: missing(), waitingPercent: missing() }) }, 88),
});
const BUSY = 13;
const often = (c: TelemetryResultCounts) => Object.fromEntries(Object.entries(c).map(([result, n]) => [result, n * BUSY])) as unknown as TelemetryResultCounts;
const usual = overview().sessions;
const { byWork, byModel } = sessionList();
const some = sessions().filter((s) => s.result !== 'live');
const busy: Answers = telemetry({
  overview: overview({
    sessions: { started: usual.started * BUSY, results: often(usual.results), byDay: usual.byDay.map((d) => ({ ...d, results: often(d.results) })) },
    restarts: restarts().map((r) => ({ ...r, sessionsEnded: known(r.sessionsEnded.value! * BUSY) })),
  }),
  sessions: {
    ...sessionList(Array.from({ length: 500 }, (_, i) => {
      const s = some[i % some.length]!;
      const start = NOW - (i + 1) * 11 * 60_000;
      return session({ title: s.title, work: s.work, model: s.model, result: s.result, startedAt: iso(start), endedAt: iso(Math.min(NOW, start + (12 + ((i * 31) % 190)) * 60_000)) });
    })),
    // The read counts all of them in its groups. Only the list stops at five hundred.
    started: usual.started * BUSY, byWork: byWork.map((g) => ({ ...g, results: often(g.results) })), byModel: byModel.map((g) => ({ ...g, results: often(g.results) })),
  },
});
const uncounted = restarts().map((r, i) => (i === 1 || i === 9 ? { ...r, sessionsEnded: missing() } : r));
const all = usage();
const partial = { counting: 'codex' as const, tokens: { value: { input: 402_000, cacheRead: 7_610_000, cacheWrite: null, output: null }, missing: null }, costUsd: missing('not_reported') };
const work = telemetry().delivery;
const gaps: Answers = telemetry({
  delivery: { ...work, loops: [...work.loops, { ...work.loops.find((l) => l.state === 'fine')!, loop: { id: 'new', title: 'Monthly report' }, lastRunAt: null, recent: { runs: 0, finished: 0, failed: 0 } }] },
  overview: overview({ restarts: uncounted }),
  server: server({ restarts: uncounted }),
  usage: usage({
    byModel: all.byModel.map((m, k) => ({ ...m, tokens: series(m.tokens.values.map((v, i) => (i > 12 || (k === 1 && (i === 8 || i === 9)) ? null : v))) })),
    chat: { ...all.chat!, ...partial, answers: all.chat!.answers.map((a) => ({ ...a, failed: false, costUsd: missing('not_reported') })) }, byTeammate: all.byTeammate.map((t, i) => (i === 3 ? { ...t, ...partial } : t)),
  }),
});
const STATES: Readonly<Record<string, Answers>> = { empty: none, 'first-day': firstDay, gaps, busy };
const answers = STATES[state] ?? telemetry();
const forRole: Answers = serverAdmin ? answers : { ...answers, overview: { ...answers.overview, machine: null, restarts: state === 'empty' ? [] : restarts(false) }, alerts: alerts({}, false) };

const seam = createFixtureSeam();
const identity = seam.identity.bind(seam);
seam.identity = async () => {
  const who = await identity();
  return { ...who, isNodeAdmin: serverAdmin, isOwner: serverAdmin, memberships: who.memberships.map((m) => ({ ...m, role: role === 'member' ? 'member' : 'admin' })) };
};
if (params.get('telemetry') !== 'off') seam.telemetry = state === 'failing'
  ? Object.fromEntries(Object.keys(telemetryPort()).map((k) => [k, async () => { throw new Error('the node did not answer within 30000ms'); }])) as unknown as ReturnType<typeof telemetryPort>
  : telemetryPort(forRole, [...(serverAdmin ? [] : ['server' as const]), ...(role === 'member' ? ['security' as const] : [])]);

/* What agents say to each other. A press of `window.say(n)` lets the newest conversation go on, as if it were live. */
const WORLDS = { session: oneSession, space: wholeSpace, long: longText, quiet: quietHour, empty: nothingSaid } as const;
const talkState = params.get('talk') ?? 'session';
const world = { ...(WORLDS[talkState as keyof typeof WORLDS] ?? oneSession)(NOW), now: Date.now };
const talk = talkPort(world);
const refusing = (error: Error): TalkPort => new Proxy(talk, { get: (port, name: keyof TalkPort) => (name === 'onSaid' ? port.onSaid : async () => { throw error; }) });
seam.talk = talkState === 'failing' ? refusing(new Error('the node did not answer within 15000ms')) : talkState === 'old' ? refusing(new CollabError('not_implemented', 'talk.pairs is not implemented')) : talk;
const say = (n = 1) => { for (let i = 0; i < n; i++) { const { from, to } = world.messages.at(-1)!; talk.say(message(to!, from, Date.now(), { summary: `One more word, number ${world.messages.length}` })); } };

// A script that watches the page can make something happen in the Space: `seam.commands.createEntity(…)`.
Object.assign(window, { seam, say });
if (!location.hash) location.hash = `#/s/${FIXTURE_SPACE_ID}/observe/overview`;
installActiveStyle();
createRoot(document.getElementById('root')!).render(<GateApp seam={seam} />);
