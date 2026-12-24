/**
 * THE TWO SWITCHES OF AN OBSERVE PAGE: show where every panel's numbers come from, and show the table behind every
 * chart. They are kept while you move between the pages, so one press checks all of them. Not kept over a reload.
 */
import { createStore, useStore } from 'zustand';

export interface View { sources: boolean; numbers: boolean }

const view = createStore<View>()(() => ({ sources: false, numbers: false }));
export const useView = (): View => useStore(view);
export const setView = (change: Partial<View>): void => view.setState(change);
