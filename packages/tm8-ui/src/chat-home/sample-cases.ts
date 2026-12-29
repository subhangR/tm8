/**
 * THE CHAT'S SAMPLE CASES: one switch that puts the sample chats into a state
 * that is hard to reach by hand, for pictures and for whoever checks the screen.
 *
 * In a browser that runs on sample data:
 *   localStorage.setItem('tm8.sample.chat', 'refused')   then reload
 *
 * Never read by a real server's port: only the sample port is wrapped.
 *
 *   refused     the server refuses a change: this person has no DeepSeek login
 *   not-yours   somebody else started these chats
 *   old-server  the server has no operation that changes a chat's model
 *   saving      a change takes six seconds
 *   no-answer   a change is never answered (the transport gives up)
 *   deleted     the chat was deleted while it was open
 *   changed     the settings were changed in another window a moment ago
 *   used-up     the last answer stopped: the account is used up, the end is known
 *   used-up-no-end   the same, and the provider did not say until when
 *   login-failed     the last answer stopped: the login no longer works
 *   restart          a restart of tm8 cut the last answer
 *   shown            the last answer shows a drawing, a graph, code and a file, and made and changed things
 *   long             long names everywhere, sixty messages, and an answer with a wide table and long lines
 */
import { CollabError, type ActorSummary, type EntityId } from '@tm8/contract';
import type { ChatHomePort, ChatStopKind, ChatThreadDetail, ChatTurn, ChatTurnItem, ChatTurnPart } from './types';

export const SAMPLE_CASE_KEY = 'tm8.sample.chat';

export const SAMPLE_CASES = [
  'refused', 'not-yours', 'old-server', 'saving', 'no-answer', 'deleted', 'changed',
  'used-up', 'used-up-no-end', 'login-failed', 'restart', 'shown', 'long',
] as const;
export type SampleCase = (typeof SAMPLE_CASES)[number];

export function sampleCase(): SampleCase | null {
  try {
    const value = globalThis.localStorage?.getItem(SAMPLE_CASE_KEY);
    return SAMPLE_CASES.find((entry) => entry === value) ?? null;
  } catch {
    return null;
  }
}

const STARTER: ActorSummary = {
  id: '019f0000-0000-7000-8000-0000000000aa', kind: 'member', displayName: 'Maya', avatar: null, isAgent: false,
};
const ME: ActorSummary = {
  id: '019f0000-0000-7000-8000-000000000001', kind: 'member', displayName: 'You', avatar: null, isAgent: false,
};
const FORGE: ActorSummary = {
  id: '019f0000-0000-7000-8000-000000000002', kind: 'team_member', displayName: 'Forge', avatar: null, isAgent: true,
};

/** Three days from now at 13:00 UTC. */
export function sampleLimitEnd(now = Date.now()): string {
  const end = new Date(now + 3 * 24 * 60 * 60 * 1000);
  end.setUTCHours(13, 0, 0, 0);
  return end.toISOString();
}

/** The provider's own sentence, built from the same time so the two agree. */
export function sampleLimitSentence(endsAt: string | null): string {
  if (!endsAt) return "You've hit your weekly limit";
  // The provider writes its dates in English and in UTC, whoever reads them.
  const end = new Date(endsAt);
  const day = `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][end.getUTCMonth()]!} ${String(end.getUTCDate())}`;
  return `You've hit your weekly limit · resets ${day}, 1pm (UTC)`;
}

/** How the answers of a case stop; null for a case in which they do not. */
export function stopOf(which: SampleCase | null): { kind: ChatStopKind; endsAt: string | null } | null {
  switch (which) {
    case 'used-up': return { kind: 'provider_limit', endsAt: sampleLimitEnd() };
    case 'used-up-no-end': return { kind: 'provider_limit', endsAt: null };
    case 'login-failed': return { kind: 'login_failed', endsAt: null };
    case 'restart': return { kind: 'restart', endsAt: null };
    default: return null;
  }
}

/** An answer that stopped, as the server stores it: the parts, and the facts it adds. */
export function stoppedAnswer(kind: ChatStopKind, endsAt: string | null): Pick<ChatTurn, 'body' | 'parts' | 'stoppedBy' | 'stoppedSaid' | 'limitEndsAt' | 'cameBackAt'> {
  const said = kind === 'provider_limit' ? sampleLimitSentence(endsAt) : kind === 'login_failed' ? 'Login expired · Please run /login' : null;
  return {
    body: said ?? 'Agent turn in progress.',
    parts: [
      ...(said ? [{ seq: 0, kind: 'text' as const, text: said, itemId: 'limit/0', revision: 1, operation: 'replace' as const }] : []),
      { seq: 1, kind: 'error', message: said ? 'Claude reported a turn error' : 'Lost runtime ownership' },
      { seq: 2, kind: 'done', reason: 'error' },
    ],
    stoppedBy: kind,
    ...(said ? { stoppedSaid: said } : { cameBackAt: new Date().toISOString() }),
    ...(endsAt ? { limitEndsAt: endsAt } : {}),
  };
}

/** A question and the answer that stopped. */
function stoppedTurns({ kind, endsAt }: { kind: ChatStopKind; endsAt: string | null }): ChatTurn[] {
  const asked = new Date(Date.now() - 4 * 60 * 1000).toISOString();
  return [
    {
      messageId: `sample-${kind}-question` as EntityId, role: 'user', author: ME, createdAt: asked,
      body: 'Check lane 2 and tell me what is left before we ship.', parts: [],
    },
    {
      messageId: `sample-${kind}-answer` as EntityId, role: 'assistant', author: FORGE,
      createdAt: new Date(Date.parse(asked) + 6000).toISOString(),
      ...stoppedAnswer(kind, endsAt),
    },
  ];
}

/** An answer with everything an agent can show and do in one. The calls are the ones a runtime stores. */
function shownTurns(): ChatTurn[] {
  const asked = new Date(Date.now() - 9 * 60 * 1000).toISOString();
  const parts: ChatTurnPart[] = [];
  const add = (part: ChatTurnItem) => { parts.push({ ...part, seq: parts.length }); };
  const text = (words: string) => add({ kind: 'text', text: words, itemId: `shown/${String(parts.length)}`, revision: 1, operation: 'replace' });
  const call = (name: string, args: unknown, content: unknown, isError = false) => {
    const toolCallId = `shown-${String(parts.length)}`;
    add({ kind: 'tool_call', toolCallId, name, args, state: isError ? 'error' : 'completed' });
    add({ kind: 'tool_result', toolCallId, content, ...(isError ? { isError: true } : {}) });
  };
  const id = (n: number) => `019f0000-0000-7000-8009-${String(n).padStart(12, '0')}`;
  text('I read the open work first, then looked at how a new account gets its first space.');
  call('mcp__tm8__tm8_read', { operation: 'entities.list', query: { kind: 'task' } }, { items: [
    { id: id(1), kind: 'task', title: 'First space for a new account', state: { kind: 'task', status: 'working' } },
    { id: id(2), kind: 'task', title: 'Say what a login is for', state: { kind: 'task', status: 'open' } },
    { id: id(3), kind: 'doc', title: 'How people start' },
  ] });
  call('Bash', { command: 'bun test signup', description: 'Test the sign-up' }, 'Exit code 1', true);
  call('Edit', { file_path: 'packages/web/src/signup/steps.ts', old_string: "const steps = ['name', 'space'];\nexport default steps;", new_string: "const steps = ['name', 'space', 'login'];\nexport default steps;" }, 'ok');
  call('Bash', { command: 'bun test signup', description: 'Test the sign-up' }, 'ok');
  text('The step for the login was missing. This is the way a person takes now:');
  const shows = { schemaVersion: 'tm8.mcp.result.v1' };
  call('mcp__tm8__explain_diagram', {}, { ...shows, tool: 'explain_diagram', presentation: 'mermaid', title: 'From the first page to the first agent', source: 'flowchart LR\n  A[Name] --> B[Space]\n  B --> C[Login]\n  C --> D[First agent]' });
  call('mcp__tm8__explain_graph', {}, {
    ...shows, tool: 'explain_graph', presentation: 'focused_graph', title: 'What depends on it', focusNodeId: 'a',
    nodes: [
      { id: 'a', label: 'First space for a new account', entityId: id(1), kind: 'task' },
      { id: 'b', label: 'Say what a login is for', entityId: id(2), kind: 'task' },
      { id: 'c', label: 'How people start', entityId: id(3), kind: 'doc' },
      { id: 'd', label: 'Fewer questions at the start' },
    ],
    edges: [
      { from: 'a', to: 'b', label: 'depends on', basis: 'persisted', edgeId: id(11), relationshipType: 'depends_on' },
      { from: 'c', to: 'a', label: 'describes', basis: 'persisted', edgeId: id(12), relationshipType: 'relates_to' },
      { from: 'a', to: 'd', label: 'leads to', basis: 'inferred' },
    ],
    caption: 'The doc still names only two steps.',
  });
  call('mcp__tm8__explain_code', {}, {
    ...shows, tool: 'explain_code', presentation: 'code', sourceKind: 'repository', title: 'The steps of the sign-up', path: 'packages/web/src/signup/steps.ts', language: 'typescript',
    code: "const steps = ['name', 'space', 'login'];\nexport default steps;", startLine: 4, endLine: 5, totalLines: 21,
    highlights: [{ startLine: 4, endLine: 4, label: 'The login is new.', tone: 'focus' }],
  });
  call('mcp__tm8__file_create', { name: 'sign-up.pdf' }, { tool: 'file_create', name: 'sign-up.pdf', mimeType: 'application/pdf', fileEntityId: id(20), sizeBytes: 48_200 });
  call('mcp__tm8__tm8_act', { operation: 'entities.create', body: { kind: 'task', title: 'Write the new step into the doc' } }, { entity: { id: id(4), kind: 'task', title: 'Write the new step into the doc', state: { kind: 'task', status: 'open' } } });
  call('mcp__tm8__tm8_act', { operation: 'entities.commands.complete', params: { id: id(1) }, body: {} }, { ok: true });
  text('The first task is done, and one is left: the doc has to name the new step.');
  add({ kind: 'usage', usage: { input_tokens: 1204, cache_read_tokens: 38_400, output_tokens: 2210, total_cost_usd: 0.42, model: 'claude-opus-5-5' } });
  add({ kind: 'done', reason: 'success' });
  return [
    { messageId: 'sample-shown-question' as EntityId, role: 'user', author: ME, createdAt: asked, body: 'Why do new people get stuck before their first agent?', parts: [] },
    { messageId: 'sample-shown-answer' as EntityId, role: 'assistant', author: FORGE, createdAt: new Date(Date.parse(asked) + 7000).toISOString(), body: '', parts },
  ];
}

/** Names as long as people really give them; the model has the longest name in tm8's list. */
const LONG = {
  title: 'Find out why new people stop before their first agent, and write down what has to change before the spring release',
  teammate: 'Shop pages · Builder and proofreader',
  project: 'The shop, its app for the drivers and the pages for partners',
  model: 'kimi-k2.7-code-highspeed',
};
const WIDE = `Seven of the eleven steps are done. The rest:

| Step | Who does it | Since | Where it waits | What it needs | Until when |
|---|---|---|---|---|---|
| Read the answers of last week | Shop pages · Builder and proofreader | Monday | The list of open questions | Two more answers from the shop | Thursday |
| Write the first page again | Maya | Tuesday | Donaudampfschifffahrtsgesellschaftskapitän | A picture of the new door | Friday |

It is described at https://example.com/a/very/long/address/that/nobody/would/type/by/hand/and/that/does/not/break/anywhere?with=a&long=question

\`\`\`
npm run build -- --filter=shop --filter=drivers --filter=partners --output-folder=/srv/pages/of/the/shop/and/its/partners --quiet
\`\`\``;

/** The same few messages twenty times over, an hour apart, and a wide answer at the end. */
function longThread(thread: ChatThreadDetail): ChatThreadDetail {
  const named = (author: ActorSummary): ActorSummary => (author.isAgent ? { ...author, displayName: LONG.teammate } : author);
  const turns = Array.from({ length: 20 }, (_, round) => thread.turns.map((turn) => ({
    ...turn,
    messageId: `${turn.messageId}-${String(round)}` as EntityId,
    createdAt: new Date(Date.parse(turn.createdAt) + round * 3_600_000).toISOString(),
    ...(turn.author ? { author: named(turn.author) } : {}),
  }))).flat();
  const wide: ChatTurn = {
    messageId: 'sample-wide' as EntityId, role: 'assistant', author: named(FORGE), createdAt: new Date(Date.now() - 120_000).toISOString(), body: WIDE,
    parts: [{ seq: 0, kind: 'text', text: WIDE, itemId: 'wide/0', revision: 1, operation: 'replace' }, { seq: 1, kind: 'done', reason: 'success' }],
  };
  return {
    ...thread,
    summary: {
      ...thread.summary, title: LONG.title, state: 'idle',
      config: { ...thread.summary.config, teammateLabel: LONG.teammate, model: LONG.model },
    },
    turns: [...turns, wide],
  };
}

/** The threads a case starts from. */
export function sampleThreads(threads: readonly ChatThreadDetail[], which: SampleCase | null): readonly ChatThreadDetail[] {
  if (which === null) return threads;
  if (which === 'not-yours') {
    return threads.map((thread) => ({
      ...thread,
      summary: { ...thread.summary, startedBy: STARTER, config: { ...thread.summary.config, canSetModel: false } },
    }));
  }
  if (which === 'long') return threads.map(longThread);
  const stop = stopOf(which);
  if (stop || which === 'shown') {
    const turns = stop ? stoppedTurns(stop) : shownTurns();
    return threads.map((thread) => ({
      ...thread,
      summary: { ...thread.summary, state: 'idle' },
      turns: [...thread.turns, ...turns],
    }));
  }
  return threads.map((thread) => ({ ...thread, summary: { ...thread.summary, state: 'idle' } }));
}

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** What a server of today answers beyond the test port: projects, the logins of the space, a change of the login. */
const fullPort = (port: ChatHomePort): ChatHomePort => ({
  ...port,
  listProjects: async () => [
    { id: 'sample-project-website' as EntityId, name: 'Website' },
    { id: 'sample-project-phone' as EntityId, name: 'Phone app' },
  ],
  credentialOptions: async (_space, model) => (model?.startsWith('claude') ? [{ id: 'sample-login-studio', label: 'Studio account' }] : []),
  setCredentials: async ({ credentialSelection }) => credentialSelection,
});

/** The port a case answers with. Everything it does not name behaves as the sample port does. */
export function samplePort(basic: ChatHomePort, which: SampleCase | null): ChatHomePort {
  const port = which === 'old-server' ? basic : fullPort(basic);
  if (which === null) return port;
  const refuse = (error: CollabError): NonNullable<ChatHomePort['setModel']> => async () => { throw error; };
  switch (which) {
    case 'refused':
      return {
        ...port,
        setModel: refuse(new CollabError('conflict', 'Connect your DeepSeek key in Settings → Agent logins.')),
      };
    case 'old-server':
      return {
        ...port,
        setModel: async (input) => {
          throw new CollabError('not_found', `no operation bound to POST /v2/chats/${input.chatId}/model`);
        },
      };
    case 'saving':
      return {
        ...port,
        setModel: async (input) => { await wait(6000); return port.setModel!(input); },
      };
    case 'no-answer':
      return {
        ...port,
        setModel: async () => {
          await wait(1500);
          throw new CollabError('upstream_unavailable', 'the tm8 node did not answer within 15000ms');
        },
      };
    case 'deleted':
      return {
        ...port,
        setModel: refuse(new CollabError('not_found', 'chat not found for this identity')),
        readChatFacts: async () => ({ exists: false }),
      };
    case 'changed':
      return {
        ...port,
        setModel: refuse(new CollabError('version_conflict', 'chat configuration revision conflict', { details: { sqlstate: '40001' } })),
      };
    case 'long':
      return {
        ...port,
        listTeammates: async (spaceId) => (await port.listTeammates(spaceId)).map((mate, i) => (i === 0 ? { ...mate, label: LONG.teammate } : mate)),
        listProjects: async () => [{ id: 'sample-project-long' as EntityId, name: LONG.project }],
      };
    default:
      return port;
  }
}
