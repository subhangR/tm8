/**
 * THE PLACES: what stands on the bar, what is one press further in More, and where the door of every screen is
 * (28 December 2026).
 *
 * THE BAR HOLDS SIX PLACES AND MORE. Home and Needs you are always there. The other four are types, the first four of
 * the person's own pins (`railStore.pins`): Chats, Tasks, Agents and Docs until they choose otherwise. So the bar has
 * a floor that never moves and a middle that is theirs, and it cannot grow past six however many pins a device holds.
 * What does not fit is in More, which has every type there is, by group.
 *
 * `SCREEN_DOORS` is total over the screens the address grammar knows. A screen added to `routes/types.ts` without a
 * door here does not compile, and `places.test.ts` checks that the doors named here are really drawn.
 */
import type { EntityKind, MenuViewRef } from '@tm8/contract';
import type { NavView } from '../routes/types';
import { CRAFT_KIND } from './craft';
import { homeRailGroups, homeRailPinnedKinds } from './home-rail';
import { VIEW_ART, type KindArt } from './kind-art';
import type { KindConfig } from './types';
import { AGENT_TYPE, typeWords, WORDS } from './words';

// ---------------------------------------------------------------------------
// The bar
// ---------------------------------------------------------------------------

/** The type Home lists by what was touched last. The screens ask for it by this name and not by its own. */
export const TASK_TYPE = 'task';

/** How many types stand on the bar between Needs you and More. */
export const BAR_TYPES = 4;
/** On a phone Home, Needs you and More leave room for two. */
export const PHONE_BAR_TYPES = 2;
/** What the phone's New makes beside an agent and a chat. A terminal and a drawing need more room than it has. */
export const PHONE_NEW_TYPES = ['task', 'doc'] as const satisfies readonly EntityKind[];

/** The types on the bar, in the person's own order. */
export function barTypes(pins: readonly string[], room: number = BAR_TYPES): KindConfig[] {
  return homeRailPinnedKinds(pins).slice(0, room);
}

/** Is this the type agents are stored as? Its place opens the agents' own page where the server has one. */
export function isAgentType(kind: string): boolean {
  return kind === AGENT_TYPE;
}

/**
 * The list of that type, beside the agents' own page: it keeps its address, and is called by what it has over the page.
 * "Agents" means the page and nothing else, on the bar and in Search.
 */
export const AGENT_LIST_NAME = 'Filter all agents';

// ---------------------------------------------------------------------------
// More
// ---------------------------------------------------------------------------

/** A screen that is not the list of a type. */
export interface PlaceScreen {
  readonly id: 'craft' | 'observe' | 'inbox' | 'messages' | 'files' | 'git' | 'help' | 'settings';
  readonly label: string;
  readonly art: KindArt;
  readonly view: NavView;
}

/** The screens in More, the ones people work in first. */
export const MORE_SCREENS: readonly PlaceScreen[] = [
  { id: 'craft', label: 'Craft', art: VIEW_ART.craft, view: { view: 'craft' } },
  { id: 'observe', label: 'Observe', art: VIEW_ART.graph, view: { view: 'observe', page: 'overview' } },
  { id: 'inbox', label: 'Inbox', art: VIEW_ART.inbox, view: { view: 'inbox' } },
  { id: 'messages', label: 'Messages', art: VIEW_ART.messages, view: { view: 'messages' } },
  { id: 'files', label: 'File browser', art: VIEW_ART.files, view: { view: 'files' } },
  { id: 'git', label: 'Git', art: VIEW_ART.git, view: { view: 'git' } },
  { id: 'help', label: 'Help', art: VIEW_ART.help, view: { view: 'help', plate: null } },
  { id: 'settings', label: WORDS.settings, art: VIEW_ART.settings, view: { view: 'settings', section: null } },
];

export interface TypeGroup {
  readonly id: string;
  readonly label: string;
  readonly types: readonly KindConfig[];
}

/**
 * Every type that is not on the bar, by the groups the app has always had. A craft is a screen above, not a list, so
 * its type is not here a second time.
 */
export function moreTypes(onBar: readonly KindConfig[]): TypeGroup[] {
  const taken = new Set([...onBar.map((config) => config.kind), CRAFT_KIND]);
  return homeRailGroups()
    .map((group) => ({ id: group.id, label: group.label, types: group.kinds.filter((config) => !taken.has(config.kind)) }))
    .filter((group) => group.types.length > 0);
}

// ---------------------------------------------------------------------------
// Every screen's door
// ---------------------------------------------------------------------------

/**
 * The ways into a screen.
 *   bar      one press on the bar
 *   more     More on the bar, then its row
 *   search   Search in the top, by its name
 *   new      New in the top
 *   account  the person at the foot of the bar
 *   thing    pressing the thing itself: its row in a list, a mention, a link
 *   moved    the address answers with another screen, named in `note`
 *   none     no build has this screen; the address says so
 */
export type Door = 'bar' | 'more' | 'search' | 'new' | 'account' | 'thing' | 'moved' | 'none';

export interface ScreenDoor {
  readonly name: string;
  readonly doors: readonly Door[];
  readonly note?: string;
}

export const SCREEN_DOORS: Readonly<Record<NavView['view'], ScreenDoor>> = {
  home: { name: WORDS.home, doors: ['bar', 'search'], note: 'On the laptop the open tabs are the same address with ?tab=.' },
  tabs: { name: 'An open tab', doors: ['thing', 'new', 'search'], note: 'The tabs stand in the top.' },
  needsYou: { name: WORDS.needsYou, doors: ['bar', 'search'] },
  kind: { name: 'The list of a type', doors: ['bar', 'more', 'search'], note: 'Four on the bar, all of them in More.' },
  agents: { name: WORDS.agents, doors: ['bar', 'search'], note: 'Its other pages lead on from there; the pull requests are in Search too.' },
  entity: { name: 'One entry', doors: ['thing', 'search'] },
  newSession: { name: WORDS.startAgent, doors: ['new', 'search'], note: 'The same box is on Home.' },
  craft: { name: 'Craft', doors: ['more', 'search'] },
  observe: { name: 'Observe', doors: ['more', 'search'] },
  graph: { name: 'Graph', doors: ['search'], note: 'A page of Observe, in its list.' },
  inbox: { name: 'Inbox', doors: ['more', 'search', 'account'] },
  messages: { name: 'Messages', doors: ['more', 'search'] },
  files: { name: 'File browser', doors: ['more', 'search'] },
  git: { name: 'Git', doors: ['more', 'search'] },
  help: { name: 'Help', doors: ['more', 'search'] },
  settings: { name: WORDS.settings, doors: ['account', 'more', 'search'] },
  channels: { name: 'Channels', doors: ['more', 'search'], note: 'The list of the type.' },
  channel: { name: 'One channel', doors: ['thing', 'search'] },
  voice: { name: 'A voice room', doors: ['thing', 'search'] },
  workspace: { name: 'The old Work', doors: ['moved'], note: 'Home, with what the address named opened as tabs.' },
  board: { name: 'The old board', doors: ['moved'], note: 'Home; the tasks are on the bar.' },
  boardV2: { name: 'The second board', doors: ['moved'], note: 'Home; the tasks are on the bar.' },
  feed: { name: 'Feed', doors: ['none'], note: 'Never built. The address says so.' },
};

/**
 * The screens without a phone layout, and the nearest thing a phone does have. A page that only says "not here" leaves
 * the person standing; Home is the way on where nothing nearer exists.
 */
export const PHONE_INSTEAD: Partial<Record<MenuViewRef, { readonly label: string; readonly target: { type: 'kind'; ref: EntityKind } | { type: 'view'; ref: MenuViewRef } }>> = {
  files: { label: 'See the files as a list', target: { type: 'kind', ref: 'file' } },
  git: { label: 'See the pull requests', target: { type: 'kind', ref: 'pull_request' } },
  messages: { label: 'Open the inbox', target: { type: 'view', ref: 'inbox' } },
};

/** What the bar's place of a type is called. */
export function placeName(config: KindConfig): string {
  return typeWords(config).many;
}
