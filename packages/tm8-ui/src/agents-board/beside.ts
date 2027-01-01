/** A host that has room beside the page of a pull request: its parts and its files are listed there, and the page itself is only what one reads. Undefined: no such host. Null: the place is not there yet. */
import { createContext, useContext } from 'react';

export const Beside = createContext<HTMLElement | null | undefined>(undefined);
export const useBeside = (): HTMLElement | null | undefined => useContext(Beside);
