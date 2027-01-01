/**
 * THE TOWN WITH SAMPLE AGENTS, to look at a busy sea without having one, and to measure it. Nobody here exists.
 * /town-dev.html?isles=20&each=14&mode=3d&theme=dark&finish=clay
 */
import type { BoardSession } from '@tm8/contract';
import { JOBS } from './bots/characters';
import { setBotFinish } from './bots/finish-store';
import type { SymphonyTask } from './symphony/symphony-model';
import { townOf } from './symphony/town/model';
import { openScene, type Mode } from './symphony/town/scene';
import './styles/tokens.css';
import './styles/canvas-extra.css';
import './styles/app.css';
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
  const mates = Array.from({ length: each + rest }, (_, n) => { const k = at * 7 + n + from; return { id: id(6, at * 1_000 + n), name: JOBS[k % JOBS.length]!.name, model: MODELS[(k + Math.floor(k / JOBS.length)) % MODELS.length]!, avatar: n % 5 === 4 ? `bot:${JOBS[(k * 3) % JOBS.length]!.id}` : null }; });
  const sessions = Array.from({ length: each }, (_, n): BoardSession => ({
    id: id(5, at * 1_000 + n), title: TITLES[n % TITLES.length]!, teammate: n % 13 === 12 ? null : { id: mates[n]!.id, title: mates[n]!.name }, model: mates[n]!.model, agentTool: 'claude-code', project: null,
    status: n % 6 === 4 ? 'idle' : 'running', statusSince: earlier(n % 6 === 4 ? 25 : 2), outcome: 'open', endedKind: null, startedAt: earlier(30 + n), endedAt: null,
    task: { id: id(7, at * 1_000 + n), title: '', status: 'in_progress' } as never, tasks: 1,
    ask: n % 7 === 2 ? { id: id(3, n), entityId: id(4, n), entityKind: 'form', words: 'Should it stay?', person: null, at: earlier(6), toMerge: false } : null, asks: n % 7 === 2 ? 1 : 0, pullRequests: [], pulls: 0,
  }));
  const tasks = Array.from({ length: each + 16 }, (_, n): SymphonyTask => ({
    id: id(7, at * 1_000 + n) as never, title: TITLES[n % TITLES.length]!, parentId: null, status: n < each ? 'in_progress' : n % 2 ? 'open' : 'done', activityAt: earlier(n), session: null,
    group: n < each ? (n % 7 === 2 ? 'needs' : 'working') : n % 2 ? 'resting' : 'done', word: 'Working', made: 1, points: { done: n % 4, of: 4 },
  }));
  const launchedBy = new Map(sessions.map((s, n) => [s.id as string, n > 0 && n < 5 ? (sessions[0]!.id as string) : null]));
  const steps = new Map(sessions.map((s, n) => [s.id as string, { step: { words: 'Runs the tests', at: earlier(1) }, helpers: n % 9 === 7 ? 4 : 0 }]));
  const looks = new Map(mates.map((mate) => [mate.id, mate]));
  return { id: id(1, at), name: `Space ${at + 1}`, mates, town: townOf({ tasks: new Map(tasks.map((t) => [t.id as string, t])), sessions, doing: steps, launchedBy, now, looks } as Parameters<typeof townOf>[0]) };
});

const host = document.getElementById('root')!;
host.className = 'dt-map';
host.style.cssText = 'position:fixed;inset:0;overflow:hidden';
const scene = openScene(host, { onPick: (picked) => scene.mark(picked), onPlace: () => undefined }, { still: query.get('still') === '1' });
void scene.setMode((query.get('mode') ?? '3d') as Mode).then((done) => {
  scene.show(facts);
  Object.assign(window, { town: { scene, done, facts, ready: true } });
});
