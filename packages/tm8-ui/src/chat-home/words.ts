/**
 * THE CHAT'S OWN WORDS.
 *
 * Words more than one screen says are in `domain/words.ts`. What stands here is said
 * in the chat alone, in one place, so that a test can hold all of it to the word list.
 */
import type { LaunchModelEffort } from '@tm8/contract';
import { EFFORT_LABELS } from '../domain/launch';
import { WORDS } from '../domain/words';

export const CHAT_WORDS = {
  model: 'Model',
  allModels: (count: number) => `All ${String(count)} models`,
  shortList: 'Short list',
  findModel: 'Find a model',
  noSuchModel: 'No model by that name.',
  noModel: 'No model can run here yet.',
  addLogin: 'Add a login',
  noLogin: 'No login yet',
  notInstalled: 'Not installed on this server',
  notOffered: 'No longer in tm8’s list',
  addedByYou: 'Added by you',
  modelSettings: 'Names and settings of models',
  saving: 'Saving',
  fromNextMessage: 'Applies from the next message',
  sendsWhenSaved: 'Your message goes out as soon as the change is saved.',
  close: 'Close',
  wait: 'Wait',
  showChoices: 'Show the choices',
  add: 'Add',
  addToMessage: 'Add to your message',
  goesWithIt: 'Goes with your message',
  picture: 'Picture',
  file: 'File',
  fileOrPicture: 'File or picture',
  fromThisSpace: 'Something from this space',
  skill: 'Skill',
  skills: 'Skills',
  findSkill: 'Find a skill',
  noSkills: 'This space has no skills yet.',
  connectors: 'Connectors',
  on: (count: number) => (count === 0 ? 'None on' : `${String(count)} on`),
  connectorCount: (count: number) => (count === 1 ? '1 connector' : `${String(count)} connectors`),
  reconnect: 'one needs to be connected again',
  noConnectorsHere: 'This server has no connectors for chats.',
  connectorsOfChatUnread: 'The connectors of this chat could not be read. Open the chat again to see them.',
  connectorsUnread: 'The connectors could not be read.',
  sendWithoutConnectors: 'You can still send. The agent then gets the connectors this space usually gives.',
  readingConnectors: 'Reading the connectors',
  connectorsNextMessage: 'Counts from your next message. The answer being written keeps what it started with.',
  connectorsNotSaved: 'The change was not saved. The connectors are as they were.',
  usualConnectors: (aboutSomething: boolean) => (aboutSomething ? 'Use the usual ones for this' : 'Use the usual ones of this space'),
  uploading: 'Uploading',
  uploadFailed: 'The upload did not work.',
  tryAgain: WORDS.tryAgain,
  thisChat: 'This chat',
  whatShouldItDo: (who: string | null) => (who ? `What should ${who} do?` : 'What should it do?'),
  whatItDoes: 'What it does',
  opening: 'Opening',
  describeIt: 'Describe it in your own words',
  messageTo: (who: string | null) => (who ? `Message ${who}` : 'Write a message'),
  sending: 'Sending',
  starting: 'Starting',
  stoppedEarly: 'Stopped before it was finished.',
  send: 'Send',
  sendKey: 'Send (Enter)',
  stopAnswer: 'Stop this answer',
  stopAnswerKey: 'Stop this answer (Esc)',
  answering: (who: string | null) => `${who ?? 'The agent'} is answering`,
  cannotStop: 'This server cannot stop an answer. It ends by itself.',
  fileNotReady: 'A file is not stored yet. Wait for it, try it again, or take it out.',
  readingTeammates: 'Reading the teammates of this space',
  noTeammateYet: 'This space has no teammate yet. Add one to start a chat.',
  openingChat: 'Opening this chat',
  openingChats: 'Opening your chats',
  chatUnread: 'This chat could not be opened.',
  chatsUnread: 'Your chats could not be read.',
  earlier: 'Earlier messages',
  readingEarlier: 'Reading earlier messages',
  earlierUnread: 'The earlier messages could not be read.',
  stillStarting: 'This chat is still starting.',
  craftWay: 'Craft always works this way.',
  setAtStart: 'Set when this chat started. A new chat can have others.',
  project: 'Project',
  noProjectMeans: 'An empty folder of its own',
  projectFixed: 'Set when this chat started. A new chat can work in another project.',
  projectsUnread: 'The projects could not be read. The chat starts without one.',
  keepWithIt: 'Keep something with this chat',
  helpers: 'Who can help',
  helpersMeans: (who: string | null) => `${who ?? 'The agent'} can give them parts of the work. Without a pick, it chooses by itself.`,
  itsOwnModel: 'Its own model',
  itChooses: (who: string | null) => (who ? `${who} chooses` : 'It chooses'),
  noTeammate: 'An agent without a teammate',
  alwaysPossible: 'Always possible',
  andMore: (first: string, more: number) => `${first} and ${String(more)} more`,
  addHelper: 'Add an agent without a teammate',
  addNamed: (name: string) => `Add ${name}`,
  removeNamed: (name: string) => `Remove ${name}`,
  effortOf: (name: string) => `Effort of ${name}`,
  modelOf: (name: string) => `Model of ${name}`,
  findTeammate: 'Find a teammate',
  noSuchTeammate: 'No teammate by that name.',
  findEntry: 'Find something in this space',
  searching: 'Searching',
  searchFailed: 'The search did not work. Type again to try once more.',
  nothingFound: 'Nothing by these words.',
  alreadyHere: 'Already here',
  madeHere: 'Made here',
  notAnswered: 'Not answered',
  causeUnread: 'tm8 could not read why.',
  from: 'from',
  entry: 'Entry',
  entryUnread: 'tm8 could not read this entry.',
  onlyOneType: 'Only one type',
  briefToAgent: 'What the agent was told about the agents it may start',
  putBack: 'Put it back in the box',
  details: 'Details',
  usage: 'Usage',
  cost: 'Cost',
  tokensRead: 'Tokens read',
  tokensFromCache: 'Tokens from the cache',
  tokensIntoCache: 'Tokens into the cache',
  tokensWritten: 'Tokens written',
} as const;

/** What an agent shows instead of telling it: a drawing, a graph, code, a file (`ExplanationToolCard`). */
export const SHOWN_WORDS = {
  diagram: 'Drawing',
  graph: 'Graph',
  code: 'Code',
  example: 'An example, not code of the project',
  file: 'File',
  asText: 'As text',
  notAsText: 'Hide the text',
  whole: 'Show all of it',
  less: 'Show less',
  show: 'Show',
  hide: 'Hide',
  copy: 'Copy',
  copied: 'Copied',
  notCopied: 'Could not copy',
  lines: (from: number, to: number, of: number) => `lines ${String(from)} to ${String(to)} of ${String(of)}`,
  stored: 'Solid line: a link in tm8',
  told: 'Dashed line: the agent’s own explanation',
  checking: 'Dotted line: being checked',
  idea: 'Idea',
  saysAgent: ', says the agent',
  isChecked: ', being checked',
  graphMeans: (title: string, entries: number, links: number) => `${title}. ${String(entries)} entries and ${String(links)} links.`,
  linkMeans: { persisted: (word: string) => `Stored in tm8: ${word}`, inferred: (word: string) => `The agent’s own explanation: ${word}`, pending: (word: string) => `Being checked: ${word}` },
  opens: (name: string) => `Open ${name}`,
  saving: 'Saving the file',
  readingCode: 'Reading the code',
  readingFile: 'Reading the file',
  preparing: 'Preparing it',
  notSaved: 'The file could not be saved.',
  notPrepared: 'This could not be shown.',
  nothingToShow: 'There is nothing to show here.',
  noPreview: 'No picture of it here. Download the file to open it.',
  unreadable: 'This file cannot be read here.',
  download: 'Download',
  downloadNamed: (name: string) => `Download ${name}`,
  detailsOf: (name: string) => `Details of ${name}`,
} as const;

/** Jev in a new chat (`new-chat-jev`): what it suggests, and why a suggestion cannot be taken. */
export const JEV_WORDS = {
  title: 'What Jev suggests for this chat: the model, what it does, who answers, skills and entries. Nothing changes until you apply it.',
  note: 'What you apply goes with your first message.',
  noOpenAi: 'You have no OpenAI login, so an OpenAI model cannot run this chat.',
  openAiLeftOut: 'You have no OpenAI login, so OpenAI’s models were left out.',
  cannotRun: 'This server cannot run the model Jev suggests.',
  oneMoment: 'One moment, this space is being read.',
  nothingToGoBy: 'Jev cannot be asked here: tm8 found no main channel of this space to go by.',
  notYet: 'Jev has not answered yet.',
  noWay: 'Jev has no suggestion for this.',
  already: 'This chat already works this way.',
  apply: 'Apply',
  applied: 'Applied',
  applyAgain: 'Apply again',
  undo: 'Undo',
  changedSince: 'Applied, then changed by you.',
} as const;

/** The logins a chat can run on, for the list and for the row that shows the choice. */
export const LOGIN_WORDS = {
  auto: { word: 'Automatic', means: 'Yours first, then the space’s, then this server’s' },
  onlyYours: { word: 'Automatic', means: 'Your own login; this model takes no other' },
  member: { word: 'Mine', means: 'Always my own login' },
  space: { word: 'This space’s', means: 'The login everybody here can use' },
  node: { word: 'This server’s', means: 'If this space allows it' },
  gone: { word: 'The login it had', means: 'Removed, or no longer shared with you' },
  tooOld: 'This server is too old to change a chat’s login. It needs an update.',
  unread: 'The logins of this space could not be read. Close this and open it again.',
} as const;

/** The card before a chat about an entry, when its usual teammate or model is missing (`NewChatSettings`). */
export const SET_WORDS = {
  title: 'How this chat starts',
  noModel: (about: string) => `Chats about ${about} have a set teammate, and no set model.`,
  noTeammate: (about: string) => `Chats about ${about} have a set model, and no set teammate.`,
  gone: (about: string) => `What was set for chats about ${about} is not there any more.`,
  choose: 'Choose',
  chooseFirst: 'Choose who answers and a model first.',
  always: (about: string) => `Use this for every chat about ${about}`,
  notSaved: 'It could not be set for every chat. Untick the box to start this one alone.',
  start: 'Start the chat',
} as const;

/** What this chat made: the line above the box and its list (`CreatedHereStrip`). */
export const MADE_WORDS = {
  title: 'Made here',
  count: (n: number) => `${String(n)} made here`,
  nothing: 'Nothing was made here yet',
  working: (n: number) => `${String(n)} working`,
  waiting: (n: number) => (n === 1 ? '1 needs you' : `${String(n)} need you`),
  find: 'Find in this list',
  under: (n: number) => `${String(n)} under it`,
  type: 'Type',
  allTypes: 'All types',
  state: 'State',
  anyState: 'Any state',
  stillWorking: 'Still working',
  finished: 'Finished',
  nothingMatches: 'Nothing here matches.',
  showAll: (n: number) => `Show all ${String(n)}`,
  fold: (title: string) => `Hide what is under ${title}`,
  unfold: (title: string) => `Show what is under ${title}`,
  unfoldAll: 'Hold Alt to open everything under it',
  from: (agent: string) => `made by ${agent}`,
  kept: 'kept with this chat',
  keep: 'Keep something from this space with this chat',
  notKept: 'It could not be kept here.',
  letGo: 'Take out',
  letGoOf: (title: string) => `Take ${title} out of this chat`,
  letGoMeans: 'It stays in the space.',
  more: 'More',
  moreFor: (title: string) => `More about ${title}`,
  reading: 'Reading its last words',
  unread: 'Its last words could not be read.',
  saidNothing: 'It has not written anything yet.',
  messageTo: (title: string) => `Message ${title}`,
  writeFirst: 'Write something first.',
  send: 'Send',
  sent: 'Sent.',
  notSent: 'Your message was not sent. It is still here.',
  stop: 'Stop this agent',
  stopping: 'It is being stopped.',
  notStopped: 'It could not be stopped. It goes on.',
} as const;

/** The agents a new "Split the work" chat may start (`CrewPanel`). */
export const CREW_WORDS = {
  title: 'Agents it may start',
  none: (who: string | null) => `Nobody is set: ${who ?? 'the agent'} chooses who does what.`,
  add: 'Add an agent',
  full: (max: number) => `At most ${String(max)}.`,
  nobody: 'This space has no teammate yet.',
  agent: (n: number) => `Agent ${String(n)}`,
  more: 'More',
  remove: (n: number) => `Remove agent ${String(n)}`,
  mayDo: 'What they may do without asking',
  sameAsAll: 'Like all of them',
  skills: 'Skills',
  connectors: 'Connectors',
  memories: 'Memories',
  memory: 'A memory',
  findMemory: 'Find a memory',
  noneHere: 'This space has none.',
  extra: 'What else it should know',
  told: (who: string | null) => `What ${who ?? 'the agent'} is told with your first message`,
  moreThanTheOthers: 'More than you allow all of them',
} as const;

/** The words of an effort stop are the app's own; the two ends of the line say which way it goes. */
export const effortWord = (effort: LaunchModelEffort): string => EFFORT_LABELS[effort];
export const EFFORT_ENDS = WORDS.effortEnds;

/**
 * WHAT A CHAT'S AGENT IS ASKED TO DO, and what it may do in that way of working.
 *
 * `may` is a promise, so it says only what the server keeps. Every chat runs
 * without asking (`--permission-mode bypassPermissions`, packages/execution
 * ClaudeHeadlessAdapter.ts); only `plan` is held back, to reading and writing
 * its plan (packages/mcp/src/modes.ts).
 */
export interface WayWords {
  readonly word: string;
  /** After the teammate's name: "Forge talks it through". */
  readonly does: string;
  /** Where one word has to do: the box on a phone. */
  readonly one: string;
  readonly may: string;
}

export const WAYS: Readonly<Record<'work' | 'plan' | 'talk' | 'split', WayWords>> = {
  work: { word: WORDS.ways.work, does: 'does the work', one: 'Work', may: 'Changes files and entries without asking.' },
  plan: { word: WORDS.ways.plan, does: 'only plans', one: 'Plan', may: 'Writes a plan. Changes nothing else.' },
  talk: { word: WORDS.ways.talk, does: 'talks it through', one: 'Talk', may: 'Answers. May change things without asking.' },
  split: { word: WORDS.ways.split, does: 'splits the work', one: 'Split', may: 'Starts agents without asking, and follows them.' },
};
