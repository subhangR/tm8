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
import { createFixtureSeam, FIXTURE_SPACE_ID } from '../src/data/fixtures/seam-fixture';
import { alerts, machine, missing, overview, restarts, series, server, sessionDetail, sessionList, telemetry, telemetryPort, usage, type Answers } from '../src/observability/telemetry.testkit';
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
 *            empty       a new Space: nothing ran, nothing is switched on
 *            failing     the server answers nothing
 */
const params = new URLSearchParams(window.location.search);
const role = params.get('role') ?? 'server-admin';
const state = params.get('state') ?? 'live';
const serverAdmin = role === 'server-admin';

const none: Answers = telemetry({
  overview: overview({
    sessions: { started: 0, results: sessionList([]).byWork[0]?.results ?? { finished: 0, restart: 0, stopped: 0, crashed: 0, login_revoked: 0, live: 0, never_launched: 0, unknown: 0 }, byDay: [] },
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
const answers = state === 'empty' ? none : state === 'first-day' ? firstDay : telemetry();
const forRole: Answers = serverAdmin ? answers : { ...answers, overview: { ...answers.overview, machine: null, restarts: state === 'empty' ? [] : restarts(false) }, alerts: alerts({}, false) };

const seam = createFixtureSeam();
const identity = seam.identity.bind(seam);
seam.identity = async () => {
  const who = await identity();
  return { ...who, isNodeAdmin: serverAdmin, isOwner: serverAdmin, memberships: who.memberships.map((m) => ({ ...m, role: role === 'member' ? 'member' : 'admin' })) };
};
seam.telemetry = state === 'failing'
  ? Object.fromEntries(Object.keys(telemetryPort()).map((k) => [k, async () => { throw new Error('the node did not answer within 30000ms'); }])) as unknown as ReturnType<typeof telemetryPort>
  : telemetryPort(forRole, [...(serverAdmin ? [] : ['server' as const]), ...(role === 'member' ? ['security' as const] : [])]);

if (!location.hash) location.hash = `#/s/${FIXTURE_SPACE_ID}/observe/overview`;
installActiveStyle();
createRoot(document.getElementById('root')!).render(<GateApp seam={seam} />);
