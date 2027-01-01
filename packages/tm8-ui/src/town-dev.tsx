/**
 * THE TOWN WITH SAMPLE AGENTS, to look at a busy sea without having one, and to measure it. Nobody here exists.
 * /town-dev.html?isles=20&each=14&mode=3d&theme=dark&finish=clay, and with page=1 as the page of Symphony shows it.
 */
import { createRoot } from 'react-dom/client';
import type { BoardSession } from '@tm8/contract';
import { workReads } from './agents-board';
import { publishTeammateLooks } from './bots/directory';
import { JOBS } from './bots/characters';
import { setBotFinish } from './bots/finish-store';
import type { SymphonyTask } from './symphony/symphony-model';
import { townOf } from './symphony/town/model';
import { openScene, type Mode } from './symphony/town/scene';
import { Town, type TownProps } from './symphony/town/Town';
import './styles/tokens.css';
import './styles/canvas-extra.css';
import './styles/app.css';
import './kit/kit.css';
import './symphony/symphony.css';
import './symphony/town/town.css';

const query = new URLSearchParams(location.search), number = (key: string, or: number) => Number(query.get(key) ?? or);
if (query.get('theme') === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
if (query.get('finish')) setBotFinish(query.get('finish') === 'clay' ? 'clay' : 'toy');
const MODELS = ['claude-opus-5-6', 'gpt-6.2-sol', 'claude-sonnet-5-6', 'gemini-4-neon-medium', 'claude-fable-5-1', 'grok-4.5', 'kimi-k2.7', 'deepseek-v4-pro', 'claude-haiku-5-5', 'gpt-6.1-terra', 'nobody-knows-it'];
const TITLES = ['Fix the seat map', 'Test the sign in', 'Redesign the empty pages', 'Research map libraries', 'Write the guide', 'Plan the release', 'Build the order form'];
const id = (group: number, n: number) => `00000000-0000-4000-9000-${String(group * 1_000_000 + n).padStart(12, '0')}`;
const now = Date.now(), earlier = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

const isles = number('isles', 1), each = number('each', 14), rest = number('rest', 8), from = number('from', 0);
const facts = Array.from({ length: isles }, (_, at) => {
  const mates = Array.from({ length: each + rest }, (_, n) => { const k = at * 7 + n + from; return { id: id(6, at * 1_000 + n), name: JOBS[k % JOBS.length]!.name, model: MODELS[(k + Math.floor(k / JOBS.length)) % MODELS.length]!, avatar: n % 5 === 4 ? `bot:${JOBS[(k * 3) % JOBS.length]!.id}` : null, memories: [0, 6, 40][n % 3]! }; });
  /* One that hands out the work, one that gives advice, and one that tidies memories. None of them has a task. */
  const jobs = ['Dispatcher', 'Helper', 'Dreamer'].map((name, n) => ({ id: id(6, at * 1_000 + 900 + n), name, model: MODELS[n * 2]!, avatar: null, memories: n * 9, mode: n === 0 ? 'dispatcher' : 'worker' }));
  mates.push(...jobs);
  const sessions = Array.from({ length: each }, (_, n): BoardSession => ({
    id: id(5, at * 1_000 + n), title: n % 11 === 6 ? 'Move the old orders' : TITLES[n % TITLES.length]!, teammate: n % 13 === 12 ? null : { id: mates[n]!.id, title: mates[n]!.name }, model: mates[n]!.model, agentTool: 'claude-code', project: null,
    /* One in eleven broke off. */
    ...(n % 11 === 6 ? { status: 'failed', endedKind: 'crashed', endedAt: earlier(20) } : { status: n % 6 === 4 ? 'idle' : 'running', endedKind: null, endedAt: null }), statusSince: earlier(n % 6 === 4 ? 25 : 2), outcome: 'open', startedAt: earlier(30 + n),
    task: { id: id(7, at * 1_000 + n), title: '', status: 'in_progress' } as never, tasks: 1,
    ask: n % 7 === 2 ? { id: id(3, n), entityId: id(4, n), entityKind: 'form', words: 'Should it stay?', person: null, at: earlier(6), toMerge: false } : null, asks: n % 7 === 2 ? 1 : 0, pullRequests: [], pulls: 0,
  }));
  jobs.forEach((mate, n) => sessions.push({ ...sessions[0]!, id: id(5, at * 1_000 + 900 + n), title: mate.name, teammate: { id: mate.id, title: mate.name }, model: mate.model, task: null, tasks: 0, ask: null, asks: 0 }));
  const tasks = Array.from({ length: each + 16 }, (_, n): SymphonyTask => ({
    id: id(7, at * 1_000 + n) as never, title: TITLES[n % TITLES.length]!, parentId: null, status: n < each ? 'in_progress' : n % 2 ? 'open' : 'done', activityAt: earlier(n), session: null,
    group: n < each ? (n % 7 === 2 ? 'needs' : 'working') : n % 2 ? 'resting' : 'done', word: 'Working', made: 1, points: { done: n % 4, of: 4 },
  }));
  const launchedBy = new Map(sessions.map((s, n) => [s.id as string, n > 0 && n < 5 ? (sessions[0]!.id as string) : n > 4 && n < 9 ? id(5, at * 1_000 + 900) : n === each + 1 ? (sessions[0]!.id as string) : null]));
  const steps = new Map(sessions.map((s, n) => [s.id as string, { step: { words: 'Runs the tests', at: earlier(1) }, helpers: n % 9 === 7 ? 4 : 0 }]));
  const looks = new Map(mates.map((mate) => [mate.id, mate]));
  const all = new Map(tasks.map((t) => [t.id as string, t]));
  return { id: id(1, at), name: `Space ${at + 1}`, mates, sessions, steps, launchedBy, looks, tasks: all, town: townOf({ tasks: all, sessions, doing: steps, launchedBy, now, looks } as Parameters<typeof townOf>[0]) };
});

const host = document.getElementById('root')!;
if (query.get('page') === '1') showPage(); else showScene();

function showScene() {
  host.className = 'dt-map';
  host.style.cssText = 'position:fixed;inset:0;overflow:hidden';
  const scene = openScene(host, { onPick: (picked) => scene.mark(picked), onPlace: () => undefined, onCamp: () => undefined }, { still: query.get('still') === '1' });
  void scene.setMode((query.get('mode') ?? '3d') as Mode).then((done) => { scene.show(facts); Object.assign(window, { town: { scene, done, facts, ready: true } }); });
}

/** The whole page, with a server that knows these Spaces and nothing else. */
function showPage() {
  host.style.cssText = 'position:fixed;inset:0;display:flex';
  localStorage.setItem('tm8.symphony.town.v1', query.get('mode') ?? '3d');
  const of = (spaceId: string) => facts.find((one) => one.id === spaceId)!, here = facts[0]!, none = { items: [], nextCursor: null };
  const rows = (spaceId: string, kinds: readonly string[] = []) => {
    const one = of(spaceId);
    if (kinds[0] === 'team_member') return one.mates.map(({ id: key, name, model, avatar }) => ({ id: key, kind: 'team_member', title: name, state: { kind: 'team_member', model, avatar } }));
    if (kinds[0] === 'work_session') return one.sessions.map((s) => ({ id: s.id, kind: 'work_session', title: s.title, state: { kind: 'work_session', launchedBy: one.launchedBy.get(s.id) ?? null } }));
    return kinds[0] === 'task' ? [...one.tasks.values()].map((t) => ({ id: t.id, kind: 'task', title: t.title, parentId: null, activityAt: t.activityAt, updatedAt: t.activityAt, createdAt: t.activityAt, state: { kind: 'task', status: t.status }, counts: {} })) : [];
  };
  const answers = {
    commands: { workBoard: { board: async (spaceId: string) => ({ sessions: of(spaceId).sessions }) } }, onEvent: () => () => undefined,
    query: async ({ spaceId, kinds }: { spaceId: string; kinds?: string[] }) => ({ page: { ...none, items: rows(spaceId, kinds) } }),
  };
  const seam = new Proxy(answers, { get: (all, key) => (key in all ? all[key as keyof typeof all] : async () => ({ ...none, page: none })) });
  const never = () => Promise.reject(new Error('Sample page')), idle = () => () => undefined;
  const reads = workReads({ board: never, pullRequests: never, pullRequest: never, conversation: never, files: never, find: never, inside: never, launched: never, said: never, doing: async () => here.steps, onMoved: idle, onStep: idle, onTalk: idle }, here.id);
  publishTeammateLooks(here.looks);
  const props = {
    data: { seam, spaceId: here.id, nodeKey: 'sample', spaces: facts.map(({ id: key, name }) => ({ id: key, name })), launch: { teammates: here.mates } },
    here: { tasks: here.tasks, ready: true, failed: false, later: [], tree: { roots: [] }, busyOn: () => false, load: async () => undefined, more: async () => undefined },
    sessions: here.sessions, reads, spaceName: here.name, onOpenTask: () => undefined, onPeek: () => undefined, onNew: () => undefined,
  } as unknown as TownProps;
  createRoot(host).render(<div className="cv2-root dk" style={{ position: 'absolute', inset: 0, display: 'flex' }}><Town {...props} /></div>);
}
