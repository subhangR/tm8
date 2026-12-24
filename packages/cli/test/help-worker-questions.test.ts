/**
 * `tm8 help --query`: questions a coordinator asks ABOUT a worker.
 *
 * Scored, a question about a session was answered with a write on something else: "what did my
 * worker say" answered `bridge work` and "is the worker done" answered `task complete`, whose
 * example completes a task. A coordinator that ran it would have closed a task to find out whether
 * a worker had finished. These pin the answers: a question reads, waiting waits, telling sends, and
 * the commands that complete or stop something still answer the queries that ask for that.
 */
import { describe, expect, it } from 'vitest';
import { searchHelp } from '../src/discovery/help.js';
import { COMMAND_PATHS } from '../src/discovery/operations.js';
import { INTENT_ROUTES, matchIntent, queryWords } from '../src/discovery/search.js';

const first = (query: string): string | undefined => searchHelp(query).matches[0]?.command ?? undefined;

/** Commands that change something: never the first answer to a question. */
const WRITES = ['task complete', 'session complete', 'session terminate', 'session spawn', 'bridge work', 'task transition', 'loop stop'];

describe('help --query: what a worker said is its transcript', () => {
  const queries = [
    'what did my worker say',
    'what did the worker say',
    'what did the agent say',
    'read what a session said',
    'tell me what the worker said',
    'what is my worker doing',
    'how is my worker doing',
    'see what the worker did',
    'what has my worker done so far',
    'what did the worker report',
    'what did my sub agent say',
    'worker output',
    'worker progress',
    'session logs',
    'show me the worker log',
  ];
  for (const q of queries) {
    it(`"${q}" answers session transcript`, () => {
      expect(matchIntent(q)?.intent, q).toBe('read what a session said (its transcript)');
      expect(first(q), q).toBe('session transcript');
    });
  }

  it('the example carries the id placeholder and where the ids come from', () => {
    const top = searchHelp('what did my worker say').matches[0];
    expect(top?.example).toContain('tm8 session transcript <work-session-id>');
    expect(top?.example).toContain('tm8 session list --mine');
  });

  it('the commands a session RAN are still its journal, and what it was TOLD is its launch', () => {
    expect(first('what commands did the session run')).toBe('session journal');
    expect(first('session journal')).toBe('session journal');
    expect(first('what was the session told')).toBe('session launch');
    expect(first('what was the worker told')).toBe('session launch');
    expect(first("read the worker's prompt")).toBe('session launch');
  });
});

describe('help --query: asking whether a worker is done reads, it never completes', () => {
  const queries = [
    'is the worker done',
    'is my worker finished',
    'are my workers done',
    'is my subagent done',
    'did the worker finish',
    'did my agent finish',
    'has the session completed',
    'is the session done',
    'check if the worker is done',
    'check whether the session finished',
    'when is the worker done',
    'when will the worker finish',
    'how do I know when the worker is done',
    'can you tell me if the worker finished',
    'worker status',
    'agent status',
  ];
  for (const q of queries) {
    it(`"${q}" answers session list`, () => {
      expect(matchIntent(q)?.intent, q).toBe('is a session done or still running');
      expect(first(q), q).toBe('session list');
      expect(WRITES, q).not.toContain(first(q));
    });
  }

  it('the example says which fact means done', () => {
    const top = searchHelp('is the worker done').matches[0];
    expect(top?.example).toContain('tm8 session list --mine');
    expect(top?.example).toContain('outcome is the work');
    expect(top?.example).toContain('completed');
  });

  it("a question about a worker's TASK reads the task", () => {
    for (const q of ["is the worker's task done", 'did the worker complete its task']) {
      expect(first(q), q).toBe('task show');
    }
  });
});

describe('help --query: telling tm8 to finish something still answers the command that does', () => {
  const kept: ReadonlyArray<readonly [string, string]> = [
    ['complete the session', 'session complete'],
    ['complete my session', 'session complete'],
    ['how do I complete the session', 'session complete'],
    ['finish the session', 'session complete'],
    ['mark the session done', 'session complete'],
    ['I am done with the session', 'session complete'],
    ['session is complete', 'session complete'],
    ['complete the task', 'task complete'],
    ['mark the task done', 'task complete'],
    ['the task is done', 'task complete'],
    ['when the session is done complete the task', 'task complete'],
    ['stop the session', 'session terminate'],
    ['list sessions', 'session list'],
    ['which sessions are running', 'session list'],
    ['is the session still running', 'session list'],
    ['who spawned me', 'session tree'],
    ['show the agent graph', 'session tree'],
    ['list sessions launched by me', 'session tree'],
    ['spawn mode', 'session spawn'],
    ['delegate a task', 'session spawn'],
    ['spawn a sub agent', 'session spawn'],
    ['reply to the coordinator', 'message send'],
    ['post my result to the coordinator', 'message send'],
    ['read a session transcript', 'session transcript'],
    ['what tasks are open', 'task list'],
    ['agents', 'teammate list'],
    ['list teammates', 'teammate list'],
    ['wait for the form', 'form wait'],
    ['container logs', 'container logs'],
  ];
  for (const [q, command] of kept) {
    it(`"${q}" still answers ${command}`, () => {
      expect(first(q), q).toBe(command);
    });
  }
});

describe('help --query: waiting for, telling, completing and stopping a worker', () => {
  it('waiting is the blocking event watch on that session, then the list', () => {
    for (const q of ['wait for the worker', 'wait for my workers to finish', 'wait until the session is done', 'how do I wait for a worker']) {
      const matches = searchHelp(q).matches;
      expect(matches[0]?.command, q).toBe('event watch');
      expect(matches[0]?.example, q).toContain('tm8 event watch --entity <work-session-id> --until-match --timeout <seconds>');
    }
  });

  it('telling a worker something sends it a message', () => {
    for (const q of [
      'message the worker',
      'prompt the worker',
      'send the worker a follow up',
      'follow up with the worker',
      'how do I message a worker',
      'tell the worker to stop',
      'tell the worker to finish',
      'tell the worker what the coordinator said',
    ]) {
      const top = searchHelp(q).matches[0];
      expect(top?.command, q).toBe('message send');
      expect(top?.example, q).toContain('tm8 message send --to <work-session-id>');
    }
  });

  it('completing a named worker is its session, never a task', () => {
    for (const q of ['complete the worker', 'finish the worker']) {
      const top = searchHelp(q).matches[0];
      expect(top?.command, q).toBe('session complete');
      expect(top?.example, q).toContain('tm8 session complete <work-session-id>');
    }
  });

  it('a plain stop of a worker is session terminate; anything more than the stop is not', () => {
    for (const q of ['stop the worker', 'kill the worker', 'terminate the worker']) {
      expect(first(q), q).toBe('session terminate');
    }
    expect(matchIntent('stop the worker from posting')?.intent).not.toBe('stop a worker');
  });

  it('"sub agents" is one word: the sessions a session launched, not the Teammate roster', () => {
    expect(queryWords('list my sub agents')).toContain('sub-agents');
    for (const q of ['sub agents', 'my sub agents', 'list my sub agents', 'sub-agents', 'subagents']) {
      expect(first(q), q).toBe('session tree');
    }
  });
});

describe('the worker routes name commands that exist, with placeholders and no real ids', () => {
  const WORKER_INTENTS = [
    'tell a worker something (follow up)',
    'read what a session said (its transcript)',
    'wait for a session',
    "is a worker's task done (read the task)",
    'is a session done or still running',
    'read what a session was told at spawn',
    "complete a worker's session",
    'stop a worker',
  ];
  const paths = new Set(COMMAND_PATHS.map((p) => p.join(' ')));

  it('every worker route is in the table once', () => {
    for (const intent of WORKER_INTENTS) {
      expect(INTENT_ROUTES.filter((r) => r.intent === intent), intent).toHaveLength(1);
    }
  });

  for (const intent of WORKER_INTENTS) {
    it(`"${intent}" candidates are real commands`, () => {
      const route = INTENT_ROUTES.find((r) => r.intent === intent);
      for (const candidate of route?.candidates ?? []) {
        expect(paths.has(candidate.path.join(' ')), candidate.path.join(' ')).toBe(true);
        expect(candidate.example.startsWith(`tm8 ${candidate.path.join(' ')}`), candidate.example).toBe(true);
        expect(candidate.example).not.toMatch(/\b(ent|tsk|msg|ws|spc)_[a-z0-9]{3,}/i);
      }
    });
  }
});
