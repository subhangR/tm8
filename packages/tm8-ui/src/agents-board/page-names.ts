import type { AgentsPage } from '../routes/types';

/** The names of the places: in the band above them, on a phone's header and in the palette. What a page says is its heading. */
export const AGENTS_TITLE: Readonly<Record<AgentsPage, string>> = { list: 'Agents', board: 'Agents', 'cut-off': 'Agents', agent: 'Agents', 'pull-requests': 'Pull requests' };
