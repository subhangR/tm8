/**
 * THE LIVE HOME WITH SAMPLE AGENTS, to look at a busy day without having one.
 * Nobody here exists. /home-dev.html?n=18&theme=dark&ask=1
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { AgentsBoard, BoardSession, EntityId } from '@tm8/contract';
import { workReads } from './agents-board';
import type { Doing, DoingNow } from './agents-board/port';
import { AttentionProvider } from './attention';
import { CrewPanel, type CrewPanelProps } from './chat-home/composer/CrewPanel';
import { newCrewWorker } from './chat-home/composer/composer-model';
import './chat-home/chat-home.css';
import { publishTeammateLooks } from './bots/directory';
import { Home, type HomePort } from './home';
import './styles/tokens.css';
import './styles/canvas-extra.css';
import './styles/app.css';
import './kit/kit.css';
import './styles/factory.css';

const query = new URLSearchParams(location.search);
if (query.get('theme') === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
const many = Number(query.get('n') ?? 16), asks = Number(query.get('ask') ?? 1), shape = query.get('shape') === 'phone' ? 'phone' : 'desk';

const TEAM: [string, string][] = [
  ['Developer', 'claude-opus-5-6'], ['Designer', 'claude-sonnet-5-6'], ['Reviewer', 'gpt-6.2-sol'], ['Researcher', 'gemini-4-neon-medium'], ['Writer', 'claude-sonnet-5-6'], ['Tester', 'kimi-k2.7'],
  ['Planner', 'claude-opus-5-6'], ['Data analyst', 'deepseek-v4-pro'], ['Support', 'claude-haiku-5-5'], ['Security', 'gpt-6.1-terra'], ['Musician', 'grok-4.5'], ['Chef', 'claude-sonnet-5-6'], ['Coordinator', 'claude-opus-5-6'], ['Translator', 'gemini-helium-medium'],
];
const PROJECTS = ['Website', 'Phone app', 'Order service', 'Research', 'Help centre'];
const STEPS = ['Reads the checkout page', 'Writes the order form', 'Runs the tests', 'Looks for a smaller picture', 'Opens a pull request', 'Compares three price lists', 'Edits the welcome text', 'Waits for the build', 'Searches the help pages', 'Draws the new icon set'];
const WORK = ['Checkout page', 'Order form', 'Login tests', 'Price list', 'Welcome text', 'Icon set', 'Search box', 'Weekly report', 'Photo upload', 'Invoice layout'];
const id = (group: number, n: number) => `00000000-0000-4000-9000-${String(group * 1_000_000 + n).padStart(12, '0')}`;
const earlier = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/* &team=40 adds so many more. */
const MORE = ['Penetration Tester', 'Frontend Developer', 'Backend Engineer', 'Data Engineer', 'UI Designer', 'Cloud Engineer', 'Game Designer', 'SEO Specialist', 'Sales Coach', 'Product Manager', 'Tax Strategist', 'Threat Analyst', 'Mobile App Builder', 'Code Reviewer', 'Video Editor', 'Database Engineer', 'Network Engineer', 'Level Designer', 'Copywriter', 'Customer Support'];
for (let n = 0; n < Number(query.get('team') ?? 0); n++) TEAM.push([`Agency · ${MORE[n % MORE.length]!}${n >= MORE.length ? ` ${Math.floor(n / MORE.length) + 1}` : ''}`, TEAM[n % 14]![1]]);
publishTeammateLooks(new Map(TEAM.map(([name, model], n) => [id(6, n), { name, model, avatar: null }])));
const sessions = Array.from({ length: many }, (_, n): BoardSession => {
  const [name, model] = TEAM[(n * 5) % 14]!, project = Math.floor((n * n) % 11 / 2.3) % PROJECTS.length;
  return {
    id: id(5, n), title: WORK[n % WORK.length]!, teammate: { id: id(6, (n * 5) % 14), title: name }, model, agentTool: 'claude-code', project: { id: id(8, project), title: PROJECTS[project]! },
    status: n % 6 === 4 ? 'idle' : 'running', statusSince: earlier(n % 6 === 4 ? 25 : 2), outcome: 'open', endedKind: null, startedAt: earlier(n === 1 || n === 2 ? 1 : 30 + n), endedAt: null, task: null, tasks: 0,
    ask: n < asks ? { id: id(3, n), entityId: id(4, n), entityKind: 'form', words: 'Should the old prices stay until Friday?', person: null, at: earlier(6), toMerge: false } : null, asks: n < asks ? 1 : 0, pullRequests: [], pulls: 0,
  };
});
const board = (): AgentsBoard => ({ spaceId: id(1, 1), readAt: earlier(0), since: earlier(10_000), sessions, total: sessions.length, ended: 0 }) as AgentsBoard;
let tick = 0;
const steps = (): DoingNow => Object.assign(new Map<string, Doing>(sessions.map((s, n) => [s.id, { step: { words: STEPS[(n + tick) % STEPS.length]!, at: earlier((n + tick) % 9) }, helpers: n % 5 === 0 ? 2 : 0, saidAt: earlier(12) }])), {
  chats: many > 3 ? [{ id: id(9, 1), title: 'Ideas for the shop window', teammate: { id: id(6, 12), title: 'Coordinator' }, model: 'claude-opus-5-6' }] : [],
  talked: many > 6 ? [[3, 5, 'Do customers pay online or at the counter?', 2], [0, 6, 'The price list is ready to read', 5]].map(([a, b, about, at]) => ({ a: id(5, a as number), b: id(5, b as number), aName: sessions[a as number]!.teammate!.title, bName: sessions[b as number]!.teammate!.title, at: earlier(at as number), count: 4, about: about as string })) : [],
});
const never = () => Promise.reject(new Error('Sample page'));
const agents = workReads({
  board: async () => board(), doing: async () => { tick += 1; return steps(); }, pullRequests: never, pullRequest: never, conversation: never, files: never, find: never, inside: never, launched: async () => new Map(many > 3 ? [[id(5, 2), id(5, 0)]] : []), onTalk: (said) => { const beat = setInterval(said, 5_000); return () => clearInterval(beat); },
  onMoved: () => () => clearTimeout(0), onStep: (stepped) => { const beat = setInterval(stepped, 5_000); return () => clearInterval(beat); },
}, 'sample');
const say = (...what: unknown[]) => console.log(...what);
const port: HomePort = {
  agents, who: 'sample', viewerId: id(1, 2), refusal: null, runner: { name: 'Developer', model: 'Opus 5.6', place: 'Website' },
  doors: { openEntity: say, openView: say, memberName: () => null, openSession: say, openPullRequest: say, openAgents: () => say('agents') },
  begin: async (as, words) => { say(as, words); return as === 'agent' ? { said: 'Launched. The agent is starting.', agent: { id: crypto.randomUUID() as EntityId, name: words } } : { said: null }; },
};
/* &crew=2 opens the box with that many helpers in it. */
function SampleChat() {
  const mates = TEAM.map(([label], n) => ({ id: id(6, n) as EntityId, label }));
  const models = [{ model: 'claude-opus-5-6', label: 'Opus 5.6', agentTool: 'claude-code', efforts: ['medium', 'high'] }] as unknown as CrewPanelProps['models'];
  const [crew, setCrew] = useState<CrewPanelProps['crew']>({ workers: mates.slice(0, Number(query.get('crew')) - 1).map((one) => newCrewWorker({ teammateId: one.id, model: 'claude-opus-5-6', effort: 'high' })) });
  return <div className="hm-box" style={{ padding: 16 }}><textarea rows={3} style={{ width: '100%', border: 0, background: 'none' }} placeholder="Describe a task" /><CrewPanel crew={crew} onChange={setCrew} teammates={mates} models={models} permission="auto" policy={undefined} /></div>;
}
const waits = Array.from({ length: asks }, (_, n) => ({
  id: id(3, n), spaceId: id(1, 1), entityId: id(4, n), rootId: id(4, n), status: 'open', level: 'blocking', reason: 'Should the old prices stay until Friday?', points: 40, version: 1, assigneeId: null,
  requestedBy: { id: id(6, 0), kind: 'team_member', displayName: 'Developer', avatar: null, isAgent: true }, acknowledgedBy: null, resolvedBy: null, resolutionNote: null, acknowledgedAt: null, resolvedAt: null, createdAt: earlier(6), updatedAt: earlier(6),
}));
const seam = {
  attentionRequests: async ({ status }: { status: string }) => ({ items: status === 'open' ? waits : [], nextCursor: null }),
  onEvent: () => () => clearTimeout(0), onResync: () => () => clearTimeout(0), entity: async () => ({ title: 'Price list', state: { kind: 'task' } }),
  commands: { resolveAttention: never, updateAttentionRequest: never, postMessage: never, attentionV2: {} },
} as never;
createRoot(document.getElementById('root')!).render(
  <AttentionProvider seam={seam} spaceId={id(1, 1) as never} viewerId={id(1, 2) as never}><div className="cv2-root" style={{ height: '100dvh', overflow: 'auto' }}><Home shape={shape} port={port} {...(query.get('crew') ? { chat: <SampleChat /> } : {})} /></div></AttentionProvider>,
);
