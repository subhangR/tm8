/**
 * WHAT HOME SHOWS, AND WHAT CAN BE DONE FROM IT. The phone and the desktop show
 * one page (`Home.tsx`), and each shell says here where a press leads in it.
 */
import type { EntityId } from '@tm8/contract';
import type { WorkReads } from '../agents-board';
import type { NeedsYouDoors } from '../attention';

/** What the words in the box become: an agent that starts on them, a task for later, a chat, or a doc of that name. */
export type Becomes = 'agent' | 'later' | 'talk' | 'page';

/** Something was made of them. */
export interface Begun {
  /** Said under the box. Null: what was made is on the screen by now, and says enough. */
  said: string | null;
  open?: (() => void) | undefined;
  /** The agent that starts. It stands in the list before the server has it there. */
  agent?: { id: EntityId; name: string } | undefined;
}

/** Whom Launch starts, and where: said before it is pressed. */
export interface Runner {
  /** Null: nobody in particular. */
  name: string | null;
  model: string | null;
  place: string;
}

export interface HomeDoors extends NeedsYouDoors {
  openSession(id: string): void;
  openPullRequest(id: string): void;
  /** The page of all agents. Absent: this server keeps none. */
  openAgents?: (() => void) | undefined;
}

export interface HomePort {
  /** The agents of this Space. Null: this server does not tell. */
  agents: WorkReads | null;
  /** The reader on their server and in this Space: when they last looked is kept under it. */
  who: string;
  /** The reader, as a member of this Space. Null: not known yet. */
  viewerId: string | null;
  doors: HomeDoors;
  runner: Runner | null;
  /** Why no agent can be started here now. */
  refusal: string | null;
  /** Throws when nothing was made of them, or not all: what went wrong is said under the box. */
  begin(as: Becomes, words: string): Promise<Begun>;
  /** The whole form for an agent, with these words in it. False: it did not open. Absent: this shell has none. */
  compose?: ((words: string) => boolean) | undefined;
}

/** The words are kept in a task, and no agent started on it. */
export class NotStarted extends Error {
  constructor(why: string, readonly openTask: () => void) {
    super(why);
  }
}
