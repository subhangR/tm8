/** One drawn mark per sort of work, on VectorIcon's 16×16 grid, by the step
 *  classifier's category (`turn-steps.ts`). Decorative: the words beside it
 *  say the same. */
const TERMINAL = ['M2.5 3.5h11v9h-11z', 'M5 6.5 6.8 8 5 9.5', 'M8.5 10h2.5'];
const FILE = ['M4 2.5h5l3 3v8H4z', 'M9 2.5v3h3'];
const SEARCH = ['M7 2.8a4.2 4.2 0 1 0 0 8.4a4.2 4.2 0 0 0 0-8.4z', 'm10.1 10.1 3.2 3.2'];
const GLOBE = ['M8 2.3a5.7 5.7 0 1 0 0 11.4A5.7 5.7 0 0 0 8 2.3z', 'M2.3 8h11.4', 'M8 2.3c3.2 3.4 3.2 8 0 11.4c-3.2-3.4-3.2-8 0-11.4z'];
const PENCIL = ['m10.8 2.9 2.3 2.3-7.4 7.4-2.9.6.6-2.9z'];
const GRAPH = ['M4 2.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 0 0 0-3z', 'M12 6.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 0 0 0-3z', 'M4 10.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 0 0 0-3z', 'M5.4 4.6 10.6 7.4', 'M5.4 11.4 10.6 8.6'];
const BRANCH = ['M5 5.5v5', 'M5 2.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 0 0 0-3z', 'M5 10.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 0 0 0-3z', 'M11 2.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 0 0 0-3z', 'M11 5.5c0 3-6 1.5-6 5'];
const BOOK = ['M3 3h3.5C7.4 3 8 3.6 8 4.5v8.5c0-.8-.6-1.3-1.5-1.3H3z', 'M13 3H9.5C8.6 3 8 3.6 8 4.5V13c0-.8.6-1.3 1.5-1.3H13z'];
const LIST = ['m2.5 4.5 1 1 1.8-2', 'M8 4.5h5.5', 'm2.5 10.5 1 1 1.8-2', 'M8 10.5h5.5'];
const PERSON = ['M8 2.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z', 'M3 13.5c.5-5 9.5-5 10 0'];
const MESSAGE = ['M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z'];
const DOT = ['M8 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z'];

const BY_CATEGORY: Readonly<Record<string, readonly string[]>> = {
  command: TERMINAL, python: TERMINAL, test: TERMINAL, build: TERMINAL, input: TERMINAL, container: TERMINAL,
  'file-read': FILE, 'list-files': FILE, 'file-create': FILE, 'view-image': FILE, image: FILE,
  'file-edit': PENCIL, 'entity-edit': PENCIL, 'memory-write': PENCIL,
  'code-search': SEARCH, 'space-search': SEARCH, 'memory-search': SEARCH, tools: SEARCH,
  'web-fetch': GLOBE, 'web-search': GLOBE,
  git: BRANCH, 'git-pr': BRANCH,
  skill: BOOK, skills: BOOK, guide: BOOK, overview: BOOK,
  plan: LIST, tasks: LIST, tick: LIST, status: LIST,
  delegate: PERSON, wait: PERSON, spawn: PERSON, dispatch: PERSON, resume: PERSON,
  'session-read': PERSON, 'session-list': PERSON, 'session-stop': PERSON,
  'session-message': MESSAGE, message: MESSAGE, 'message-read': MESSAGE,
  'graph-read': GRAPH, 'graph-write': GRAPH, link: GRAPH, 'entity-move': GRAPH,
};

export const CHEVRON = ['m6 4 4 4-4 4'];
export const CROSS = ['m4.5 4.5 7 7', 'm11.5 4.5-7 7'];
export const STOP = ['M5 5h6v6H5z'];

export function stepIcon(category: string): readonly string[] {
  return Object.hasOwn(BY_CATEGORY, category) ? BY_CATEGORY[category]! : DOT;
}
