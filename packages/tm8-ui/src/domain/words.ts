/**
 * THE WORD LIST (28 December 2026).
 *
 * One word for one thing, the same on every screen. A screen takes its words from here and spells none of the retired
 * ones itself: `retiredWordsIn` names what a text still has of them, and each part of the app holds its own screens to it
 * in a test (`src/shell/frame-words.test.tsx` does it for the bar, the top, the home, the search and the phone).
 *
 * TO ADD A WORD: one line in `WORD_TABLE` with the reason, and the word where it is used. Two words for one thing are the
 * fault this file exists to end, so a new row retires the old word everywhere, or it is not added.
 */
import type { KindConfig } from './types';

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

export interface WordRow {
  /** What stood on the screens before. */
  readonly was: readonly string[];
  /** What a person reads now. */
  readonly use: string;
  readonly why: string;
  /** Finds the old word in a text; absent where the old word is also an everyday one and only a person can tell. */
  readonly old?: RegExp;
}

export const WORD_TABLE: readonly WordRow[] = [
  { was: ['Session', 'Work session'], use: 'Agent', why: 'People start agents, not sessions.', old: /\b(?:work )?sessions?\b/i },
  { was: ['New session', 'Spawn', 'Launch', 'Run, on an entry'], use: 'Start an agent', why: 'It says what happens. In the card that it opens the button is "Start".', old: /\b(?:spawn(?:s|ed|ing)?|launch(?:es|ed|ing)?)\b/i },
  { was: ['Worktree'], use: 'Its own copy of the project', why: 'That is what it is. In a list: project copy.', old: /\bworktrees?\b/i },
  { was: ['Access mode', 'Auto', 'fullAccess'], use: 'What it may do without asking', why: 'The question the person answers, not the setting that holds it.', old: /\b(?:access mode|full ?access)\b/i },
  { was: ['Reasoning effort'], use: 'Effort', why: 'Its two ends are quick and thorough.', old: /\breasoning effort\b/i },
  { was: ['Credential'], use: 'Login', why: 'What a person has with Anthropic, OpenAI or GitHub.', old: /\bcredentials?\b/i },
  { was: ['Node'], use: 'This server', why: 'One machine runs tm8 for you.', old: /\bnodes?\b/i },
  { was: ['Kind', 'Kinds'], use: 'Type', why: 'The everyday word.', old: /\bkinds?\b/i },
  { was: ['Harness', 'Agent tool', 'Meta Harness'], use: 'Tool', why: 'Claude Code and Codex are tools. Mostly the word can go.', old: /\bharness(?:es)?\b/i },
  { was: ['Stale', 'Unverified', 'record: running'], use: 'Checking', why: 'tm8 does not know yet, and says so. The reason is one press away.', old: /\b(?:stale|unverified|record:)/i },
  { was: ['Spawning'], use: 'Starting', why: 'The everyday word.' },
  { was: ['Entity', 'Entities'], use: 'Entry', why: 'Said only where no better name is known: a task is a task.', old: /\bentit(?:y|ies)\b/i },
  { was: ['Command palette'], use: 'Search', why: 'It is where you look for something.', old: /\bpalette\b/i },
  { was: ['Rail', 'Sidebar', 'Navigator'], use: 'Bar', why: 'One name for it in the few places that speak of it.', old: /\b(?:rail|navigator)\b/i },
  { was: ['Worker, in a chat and in a start'], use: 'Do the work', why: 'What it is asked to do, not a post it holds.' },
  { was: ['Planner, in a chat'], use: 'Make a plan', why: 'It writes a plan and changes nothing.', old: /\bplanner\b/i },
  { was: ['Coordinator, in a chat'], use: 'Talk it through', why: 'It answers and thinks along; it does not start others by itself.', old: /\bcoordinators?\b/i },
  { was: ['Dispatcher, in a chat', 'Coordinator, in a start'], use: 'Split the work', why: 'Two names for one thing today: it cuts the work up and gives the parts to agents of its own.' },
  { was: ['Dispatcher, in a start'], use: 'Pass it on', why: 'It picks the teammate who does it, and does nothing itself.', old: /\bdispatch(?:er|ers|ed|ing)?\b/i },
  { was: ['Scratch'], use: 'No project', why: 'An empty folder of its own is what having no project means.', old: /\bscratch\b/i },
  { was: ['Runs as'], use: 'Who answers', why: 'The teammate behind a chat. In a start: who does it.', old: /\bruns as\b/i },
  { was: ['Worktrees'], use: 'Project copies', why: 'The same thing where it is a type in a list.' },
  { was: ['Work', 'Workspace'], use: 'Home', why: 'The first screen. "Work" said nothing about what is on it.' },
  { was: ['Files, the screen'], use: 'File browser', why: 'The type Files and the screen Files stood side by side under one name.' },
  { was: ['Artifact'], use: 'Artifact', why: 'Kept: the team says it every day, and "page" already means a page of a craft.' },
  { was: ['Teammate', 'Space', 'Craft', 'Observe', 'Needs you'], use: 'the same', why: 'Kept: plain already, or a name.' },
];

/** The retired words a text still has, as they stand in it. */
export function retiredWordsIn(text: string): string[] {
  return WORD_TABLE.flatMap(({ old }) => {
    const found = old?.exec(text);
    return found ? [found[0]] : [];
  });
}

/** What a name was called before, so that Search finds it for whoever still types the old word. */
export function oldNamesOf(name: string): string[] {
  const now = name.toLowerCase();
  return WORD_TABLE.flatMap(({ was, use }) => (now.includes(use.toLowerCase()) ? was : []));
}

// ---------------------------------------------------------------------------
// The names of types
// ---------------------------------------------------------------------------

export interface TypeWords {
  readonly one: string;
  readonly many: string;
}

/** The type an agent is stored as. The screens ask for it by this name and not by its own. */
export const AGENT_TYPE = 'work_session';

/** What a person calls this type. The registry holds the names; `words.test.ts` keeps retired ones out of it. */
export function typeWords(config: Pick<KindConfig, 'label' | 'labelPlural'>): TypeWords {
  return { one: config.label, many: config.labelPlural };
}

// ---------------------------------------------------------------------------
// The states of an agent
// ---------------------------------------------------------------------------

/**
 * WHAT A ROW CAN SHOW. The five states an agent can be in (`AgentState`, session-outcome.ts), and `checking`, which is
 * not a sixth: tm8 does not know yet. `unfinished` holds an agent that a person
 * stopped, and one that broke and is nobody's question any more; the word of its row says which.
 */
export type ShownState = 'working' | 'needs-you' | 'idle' | 'done' | 'unfinished' | 'checking';

/**
 * How a state is coloured: `run` it moves, `wait` it asks, `trouble` it broke, `quiet` it rests. The tone below is a
 * state's usual one. An agent that broke is drawn in `trouble` whichever state it is in, with the word of its fault.
 */
export type StateTone = 'run' | 'wait' | 'trouble' | 'quiet';

export const AGENT_STATE_WORDS: Readonly<Record<ShownState, { readonly word: string; readonly tone: StateTone }>> = {
  working: { word: 'Working', tone: 'run' },
  'needs-you': { word: 'Needs you', tone: 'wait' },
  idle: { word: 'Idle', tone: 'quiet' },
  done: { word: 'Done', tone: 'quiet' },
  unfinished: { word: 'Did not finish', tone: 'quiet' },
  checking: { word: 'Checking', tone: 'quiet' },
};

// ---------------------------------------------------------------------------
// The states of a task
// ---------------------------------------------------------------------------

/**
 * WHERE A TASK STANDS, in every list, on every page, in the chat and on the phone. "Working" is an agent's word: a task at
 * work is in progress, whoever works on it. Only what stops it is coloured.
 */
export const TASK_STATE_WORDS: Readonly<Record<string, { readonly word: string; readonly tone: StateTone }>> = {
  open: { word: 'To do', tone: 'quiet' },
  /** Somebody has it, and has not begun. */
  pulled: { word: 'Picked up', tone: 'quiet' },
  working: { word: 'In progress', tone: 'quiet' },
  in_review: { word: 'In review', tone: 'quiet' },
  blocked: { word: 'Blocked', tone: 'trouble' },
  done: { word: 'Done', tone: 'quiet' },
  cancelled: { word: 'Cancelled', tone: 'quiet' },
};

/** The four groups the lists have as tabs, and the boards as columns. */
export const TASK_GROUP_WORDS = { to_do: 'To do', in_progress: 'In progress', done: 'Done', cancelled: 'Cancelled' } as const;

/** A space may have states of its own: they are shown by their own name. None at all is a task nobody has begun. */
export function taskStateWord(status: string | null | undefined): { readonly word: string; readonly tone: StateTone } {
  if (!status) return TASK_STATE_WORDS.open!;
  const own = status.replace(/[_-]+/g, ' ');
  return TASK_STATE_WORDS[status] ?? { word: own.charAt(0).toUpperCase() + own.slice(1), tone: 'quiet' };
}

// ---------------------------------------------------------------------------
// Words more than one screen says
// ---------------------------------------------------------------------------

export const WORDS = {
  home: 'Home',
  needsYou: 'Needs you',
  /** The list of the agents' page. "Needs you" alone is the place on the bar, which holds more than agents. */
  agentsNeedYou: 'Agents that need you',
  agents: 'Agents',
  more: 'More',
  /** What can be done with an open entry, in the strip beside it. "More" is the last place of the bar. */
  actions: 'Actions',
  search: 'Search',
  new: 'New',
  settings: 'Settings',
  startAgent: 'Start an agent',
  working: 'Working',
  ended: 'Ended',
  /** The list Needs you with nothing in it. One line, on every screen that shows it. */
  nothingWaits: 'Nothing is waiting for you.',
  /** The choices of a start, as labels. */
  ownCopy: 'Its own copy of the project',
  mayDo: 'What it may do without asking',
  effort: 'Effort',
  effortEnds: ['Quick', 'Thorough'] as const,
  login: 'Login',
  /** What an agent or a chat is asked to do. By what it means: today "Coordinator" is `talk` in a chat and `split` in a start. */
  ways: { work: 'Do the work', plan: 'Make a plan', talk: 'Talk it through', split: 'Split the work', passOn: 'Pass it on' },
  /** What a person does with an agent: on the strip beside it, in its rows and in its dialogs. */
  agentVerbs: { done: 'Mark done', stop: 'Stop', again: 'Start again', lost: 'Count as lost', letGo: 'Let it go' },
  /** Why one of them cannot be pressed now. */
  agentNot: {
    runs: 'This agent does not run, so there is nothing to act on.',
    ended: 'This agent has already ended.',
    open: 'This agent has not ended, so there is nothing to start again.',
    checking: 'tm8 is checking whether this agent runs. Until it knows, nothing can be done with it.',
  },
  noProject: 'No project',
  whoAnswers: 'Who answers',
  whoDoesIt: 'Who does it',
  thisServer: 'This server',
  tryAgain: 'Try again',
} as const;
