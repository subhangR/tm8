/**
 * HOW THE BOARD IS LOOKED AT, kept while you move between it and what it leads to. Not kept over a reload. And where its
 * words lead: the shell hands the verbs in.
 */
import { createContext, useContext } from 'react';
import { createStore, useStore } from 'zustand';
import type { AgentsPage } from '../routes/types';

export interface View { as: 'board' | 'list'; /** The id of a project, or '' for all work. */ project: string }
const view = createStore<View>()(() => ({ as: 'board', project: '' }));
export const useView = (): View => useStore(view);
export const setView = (change: Partial<View>): void => view.setState(change);

export interface WorkDoors {
  /** Opens a session, a task, a form or a pull request where this shell opens that kind. */
  openEntity(id: string, kind: string): void;
  openPage(page: AgentsPage): void;
  /** The page of Observe that tells a session step by step. Absent: this server has no Observe. */
  openSteps?: ((sessionId: string) => void) | undefined;
}
export const Doors = createContext<WorkDoors | null>(null);
export const useDoors = (): WorkDoors => useContext(Doors)!;
