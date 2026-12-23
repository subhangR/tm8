/**
 * RUN: ordinary code, not an AI, that starts agents for an approved build plan, inside limits.
 *
 * All its shapes are here, because three sides use them: `plan.ts` and `checks.ts` read a plan before it starts, the
 * database writes `RunFacts` (482), and `decide.ts` says from them what to do next, on the server and on the screen.
 *
 * TASK, a task node of the build plan and the tm8 task made of it. BUILD, a task that changes files. TEST and REVIEW, a
 * task that judges one build and changes nothing: it names that build with `of`. TRY, one agent on one task. LANDED, a
 * task is done, its test and its review are done, and its pull request is merged.
 */
import type { ApprovalStateKey, CraftPageVersion, CraftProductState, CraftStepId } from '../craft-product.js';
import type { LaunchModelEffort } from '../launch-models.js';

/* -------------------------------------------------------------- the plan */

export interface RunPlanTask {
  key: string; title: string; hint: string | null;
  step: CraftStepId;
  /** A teammate, or a person of the Space. */
  owner: string;
  /** Folders and files it may change. Empty: it only reads. */
  files: string[];
  /** What done means. A line without a command is a person's to check. */
  done: { says: string; run: string | null }[];
  /** On a test or a review: the key of the build it judges. */
  of: string | null;
  /**
   * Keys of what has to land first: what it depends on, and who produces what it consumes. For a build also what its tests and
   * reviews wait for, where files are shared.
   */
  needs: string[];
  /** The other edges, as sentences: "Makes the doc “API spec”." */
  notes: string[];
  /** The longest chain of tasks that waits for this one, itself included. */
  chain: number;
  model: string | null; effort: LaunchModelEffort | null;
}
export interface RunPlanProblem { check: 'owners' | 'files' | 'proof'; says: string; keys: string[] }
export interface RunPlan {
  tasks: RunPlanTask[];
  problems: RunPlanProblem[];
  /** What stands in the plan and no agent gets to read, one sentence for each thing. */
  unused: string[];
}
/** The table on "Before you run": which tasks could start together. */
export interface RunGroups {
  /** `waits`: they could start too, and every place is taken. */
  groups: { n: number; starts: string[]; waits: string[] }[];
  /** They wait for each other, or for something that is never done. */
  never: string[];
}

/* ------------------------------------------------- the checks before Run */

export interface RunLimits { agents: number; tries: number; hours: number }

export type RunCheckId = 'approvals' | 'owners' | 'files' | 'proof' | 'limits';
export interface RunCheck { id: RunCheckId; state: 'pass' | 'you' | 'fail' | 'not-yet'; says: string; detail: string; keys: string[] }
export interface RunChecks {
  /** The five, always in this order. */
  checks: RunCheck[];
  /** The first that fails. */
  refused: { check: RunCheckId; says: string } | null;
  /** Lines without a command. `key` is "<task key>#<index>". */
  yours: { key: string; task: string; says: string }[];
  /** `RunPlan.unused`. A person confirms all of it with the one key `unused`. */
  unused: string[];
}

/** What the server reads of a craft before a run of it starts (`read_run_start`, 482). */
export interface RunStartSource {
  spaceId: string; craftId: string; title: string;
  /** Null: a blank craft. */
  product: CraftProductState | null;
  plan: { entityId: string; version: number; kind: string; graphType: string | null; nodes: unknown[]; edges: unknown[] } | null;
  openRun: { id: string; name: string } | null;
  projects: { id: string; name: string; trusted: boolean; repository: boolean }[];
  /** Teammates that are not deactivated, and active members. Only they can own a task. */
  people: { id: string; name: string; kind: 'team_member' | 'member'; model: string | null }[];
}
export interface RunCheckFacts {
  source: RunStartSource;
  plan: RunPlan | null;
  projectId: string | null;
  limits: RunLimits;
  /** TM8_RUN_SLOTS. */
  room: number;
  /** TM8_RUNS, and what the person asks for. */
  server: 'off' | 'watch' | 'act'; mode: 'watch' | 'act';
  /** By provider. */
  logins: Readonly<Record<string, 'plan' | 'api_key' | 'unknown'>>;
  /** Keys of `yours`, and `unused`. */
  confirmed: readonly string[];
}

/* -------------------------------------------------------- a run as it is */

export type RunTryOutcome = 'done' | 'handed_over' | 'blocked' | 'gave_back' | 'lost' | 'timed_out'
  | 'ended_by_hand' | 'no_login' | 'replaced' | 'not_started';
/** Why the run itself ended or closed a session. `done`: its work is over, or a person has to act before anybody can go on. */
export type RunEnding = 'stop' | 'time' | 'plan' | 'done' | 'lost' | 'login';

/** What the database knows of a run (`read_run`, 482): the controller decides on it, and the screen shows it. */
export interface RunFacts {
  run: {
    id: string; craftId: string; spaceId: string; name: string; number: number;
    mode: 'watch' | 'act';
    state: 'running' | 'paused' | 'stopped' | 'finished';
    stateAt: string; stateBy: string | null;
    limits: RunLimits;
    projectId: string; baseRef: string | null;
    /** Whom its agents work for. Null when that person is no longer an active member of the Space. */
    person: { id: string; name: string } | null;
    /** The "done means" lines a person took on. */
    yours: { task: string; says: string }[];
  };
  /** internal.craft_approval_states, and when each was last answered. */
  approvals: { approval: 1 | 2 | 3; state: ApprovalStateKey; answeredAt: string | null; pages: CraftPageVersion[] }[];
  /** The build plan was approved again, in other words than this run was made from. */
  newPlan: boolean;
  /** Places on this server that other runs take. */
  elsewhere: number;
  tasks: RunTaskFacts[];
  tries: RunTryFacts[];
}

export interface RunTaskFacts {
  /** run_tasks.id */
  id: string;
  /** The tm8 task. */
  taskId: string;
  plan: RunPlanTask;
  /** What `plan.owner` is. No agent starts on a member's task: that person is asked when it is their turn. */
  ownerKind: 'team_member' | 'member';
  /** The plan no longer has it. */
  dropped: boolean;
  /** `cancelled` also when somebody deleted the task: the plan still has it, so a build never lands without its test. */
  status: 'open' | 'pulled' | 'working' | 'in_review' | 'blocked' | 'done' | 'cancelled';
  /** tasks.updated_at */
  statusAt: string;
  /** When a person moved it to `working` by hand, while it is still that: it is theirs, and no agent starts on it. */
  takenAt: string | null;
  /** The last words its owner wrote on the task, 300 characters at most. */
  said: string | null;
  pulls: RunPullFacts[];
  extraTries: number;
  /** A person said: try again. */
  again: { at: string; note: string | null } | null;
  /** Live sessions at work on it that are not its open try's. One of an earlier try counts, once somebody resumed it. */
  others: number;
}

/** A pull request that a task tracks. */
export interface RunPullFacts {
  id: string; number: number;
  state: 'open' | 'draft' | 'merged' | 'closed';
  /** When its state became that, so for a merged one when it was merged. Null: nobody knows. */
  stateAt: string | null;
  branch: string | null;
  /** Its newest commit, as far as tm8 has read it. */
  head: string | null;
  /** When GitHub last answered about it, so how fresh `head` is. Null: tm8 has never read it. */
  readAt: string | null;
}

export interface RunTryFacts {
  /** Null: a session somebody started by hand, in a run that only watches. The newest on a task is judged and never settled; those before it read `replaced`. */
  id: string | null;
  runTaskId: string;
  n: number;
  /** For a test or a review: the commit it judges. Null for any other, and when tm8 did not know the head of the pull request. */
  commit: string | null;
  /** The run's limit when it began. */
  hours: number;
  startedAt: string;
  ending: RunEnding | null; endingAt: string | null;
  /** When it was last told that its time is nearly over: the newest `tell:<run task id>:<n>:time:…` in the log. */
  warnedAt: string | null;
  /** How often it was put on the come-back list after its process ended by itself. */
  broughtBack: number;
  outcome: RunTryOutcome | null; said: string | null; endedAt: string | null;
  session: RunSessionFacts | null;
}

export interface RunSessionFacts {
  id: string;
  process: 'starting' | 'alive' | 'ended' | 'unknown';
  /** It got as far as running once: work_sessions.started_at. */
  began: boolean;
  /** Whether its WORK is finished, and since when. Its process may live on. */
  outcome: 'open' | 'completed' | 'stopped'; outcomeAt: string | null;
  endedKind: string | null; endedReason: string | null; endedAt: string | null;
  /** Its terminal has been silent since: status_changed_at while the status is idle. */
  quietSince: string | null;
  /**
   * It has written since, without a pause of 10 seconds: status_changed_at while the status is running. Not yet a sign
   * of work: whoever opens the terminal makes it redraw, and the status says running for that long.
   */
  writesSince: string | null;
  /** What the list of 480 says about this ending (ended_at = exited_at). */
  comeBack: 'waiting' | 'coming' | 'not_back' | null; comeBackSays: string | null;
  /** When the list last brought it back. */
  backAt: string | null;
  /** When a person last resumed it. An agent that resumes another does not count. */
  resumedAt: string | null;
  /** The oldest open question it asked a person itself (source_session_id, no signal_key, not fyi). */
  askedAt: string | null;
  /** When a person last answered one. */
  answeredAt: string | null;
  /** Its folder on the server. Null for anyone but the controller. */
  folder: string | null;
}

/* ------------------------------------------------------ what to do next */

/** The time and the machine: what the facts of a run do not hold. */
export interface RunMoment {
  now: Date;
  /** TM8_RUN_SLOTS. */
  room: number;
  /** Why the machine takes no further agent, and since when. `lasting`: it will not pass by itself (the disk). */
  noRoom: { says: string; lasting: boolean; since: string } | null;
}

export type RunHold = 'paused' | 'stopped' | 'finished' | 'person' | 'approval' | 'plan' | 'login';
export type RunAskAbout = 'tries' | 'time' | 'blocked' | 'look' | 'by_hand' | 'yours' | 'quiet' | 'no_pull' | 'draft' | 'merge'
  | 'room' | 'login' | 'starts' | 'person' | 'plan' | 'stuck' | 'accept';

/** `tryId` is null for a session that somebody started by hand. */
export interface RunOnTry { tryId: string | null; runTaskId: string; n: number; sessionId: string | null }
export interface RunStart {
  runTaskId: string; n: number;
  why: string;
  /** What ended the try before it, or what the person wrote. */
  because: string | null;
  /** For a test or a review: the commit it judges, the head of its build's pull request. Written to the try. Null for any other, and when tm8 does not know the head. */
  commit: string | null;
  /**
   * Where its copy of the code begins: the folder of that session, or else that commit. A test or a review begins at the
   * commit it judges, and where its build's last session worked only without one. A later try begins where its own task
   * was left. Null: the main branch.
   */
  from: { sessionId: string | null; commit: string | null } | null;
}
export interface RunAsk {
  about: RunAskAbout;
  /** Both null: on the story. */
  runTaskId: string | null; pullId: string | null;
  /** To merge: the commit that was tested and reviewed. It is asked for only while that is the head. */
  commit: string | null;
  says: string; level: 'normal' | 'high'; action: 'decide' | 'review' | 'approve' | 'unblock';
  /** Since when it is so. What a person put away after that is not asked again. */
  since: string;
  /** Null: the run's person, or the craft's owner when they are gone. */
  memberId: string | null;
}
export interface RunDecision {
  hold: { by: RunHold; since: string; says: string } | null;
  /** `close`: its work is still open, so mark it and close it first. */
  settle: (RunOnTry & { outcome: RunTryOutcome; said: string; close: RunEnding | null })[];
  end: (RunOnTry & { ending: RunEnding; says: string })[];
  /** Once for each `since`: the Stop, or the moment at which its time is over. */
  tell: (RunOnTry & { about: 'stop' | 'time'; since: string; words: string })[];
  bringBack: (RunOnTry & { says: string })[];
  /** All that hold now, not only the new ones. */
  asks: RunAsk[];
  start: RunStart | null;
  waiting: { runTaskId: string; for: 'you' | 'work' | 'files' | 'slot' | 'machine' | 'hold'; says: string }[];
}

/** What to do about one open try. */
export type RunTryStep =
  | { do: 'wait'; says: string }
  | { do: 'settle'; outcome: RunTryOutcome; said: string; close: RunEnding | null }
  | { do: 'end'; ending: RunEnding; says: string }
  | { do: 'tell'; about: 'stop' | 'time'; since: string; words: string }
  | { do: 'bring_back'; says: string };
