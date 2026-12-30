/** WHERE THE WORDS OF THESE PAGES LEAD, and what can be done from them: the shell hands the verbs in. */
import { createContext, useContext } from 'react';
import type { NeedsYouDoors } from '../attention';
import type { AgentsPage } from '../routes/types';

export interface WorkDoors {
  /** Opens a session, a task, a form or a pull request where this shell opens that kind. */
  openEntity(id: string, kind: string): void;
  openPage(page: AgentsPage, sessionId?: string): void;
  /** The page of Observe that tells a session step by step. Absent: this server has no Observe. */
  openSteps?: ((sessionId: string) => void) | undefined;
  /** What a question leads to, as on Needs you. */
  requests: NeedsYouDoors;
  /** Starts an agent that is over again, with what it had. */
  bringBack(sessionId: string): Promise<unknown>;
  /** Marks the work of one that was cut off as stopped. */
  letGo(sessionId: string): Promise<unknown>;
}
export const Doors = createContext<WorkDoors | null>(null);
export const useDoors = (): WorkDoors => useContext(Doors)!;
