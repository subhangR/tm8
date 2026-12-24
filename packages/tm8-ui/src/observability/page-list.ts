/**
 * THE PAGES OF OBSERVE: their names, the question each one answers, and who may see it. The list beside a page, the
 * list a phone starts from and the pages themselves all read this one table.
 */
import { OBSERVE_PAGES, type ObservePage } from '../routes/types';

export interface PageInfo {
  title: string;
  asks: string;
  /** Who sees it. Absent: every member of the Space. The server decides again on every read. */
  only?: 'space-admin' | 'server-admin';
}

const PAGES: Readonly<Record<ObservePage, PageInfo>> = {
  overview: { title: 'Overview', asks: 'Is anything wrong, and what should I look at first?' },
  talk: { title: 'Talk', asks: 'Which agents talk to each other, what do they say, and how does it end?' },
  agents: { title: 'Agents', asks: 'What are my agents doing, and how do they behave?' },
  agent: { title: 'One agent', asks: 'What happened in this session, step by step?' },
  tokens: { title: 'Tokens and cost', asks: 'What am I spending, on what, and am I near a limit?' },
  server: { title: 'Server', asks: 'Is the machine healthy, and what did each restart cost?', only: 'server-admin' },
  delivery: { title: 'Delivery', asks: 'Is work moving, and where does it stop?' },
  security: { title: 'Security', asks: 'Who did what, what was refused, and which logins stopped working?', only: 'space-admin' },
  alerts: { title: 'Alerts', asks: 'What should interrupt me, and what should not?' },
};
export const pageOf = (page: ObservePage): PageInfo => PAGES[page];
export const GRAPH = { title: 'Graph', asks: 'How is all the work connected?' };

/** A page of the mode: one of these, or the graph. */
export type ObservePlace = ObservePage | 'graph';

/** What this person is, as far as is known. Null: not known yet, so the server's answer decides. */
export interface ObserveAccess { spaceAdmin: boolean | null; serverAdmin: boolean | null }

const holds = (page: ObservePage, access: ObserveAccess): boolean | null => {
  const { only } = PAGES[page];
  return only === undefined ? true : only === 'server-admin' ? access.serverAdmin : access.spaceAdmin;
};
/** Known not to be allowed. The page then says so in words, and asks the server for nothing. */
export const isRefused = (page: ObservePage, access: ObserveAccess): boolean => holds(page, access) === false;
/** The pages to list, and to lead to: those this person is known to be allowed. */
export const mayOpen = (page: ObservePage, access: ObserveAccess): boolean => holds(page, access) === true;
export const listedPages = (access: ObserveAccess): ObservePage[] => OBSERVE_PAGES.filter((page) => mayOpen(page, access));

export const REFUSAL: Readonly<Record<NonNullable<PageInfo['only']>, { who: string; why: string }>> = {
  'server-admin': {
    who: 'Only server admins can see this page.',
    why: 'It is about the machine that runs every Space, not about this Space. Ask someone who runs this tm8 server.',
  },
  'space-admin': {
    who: 'Only admins of this Space can see this page.',
    why: 'It says which logins stopped working and who asked to approve what. Ask an admin of this Space.',
  },
};
