/** WHERE THE WORDS OF THESE PAGES LEAD: the shell hands the doors in. */
import { createContext, useContext } from 'react';

export interface WorkDoors {
  /** Opens a session, a task, a form or a pull request where this shell opens that kind. */
  openEntity(id: string, kind: string): void;
}
export const Doors = createContext<WorkDoors | null>(null);
export const useDoors = (): WorkDoors => useContext(Doors)!;
