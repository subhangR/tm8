/** A PART OF OBSERVE, AND OF THE PAGES LIKE IT, THAT IS LOADED WHEN IT IS OPENED (`kit/part.tsx`), for a place that has its own `Suspense`. */
import type { ComponentType } from 'react';
import { THEIRS, part } from '../kit/part';

export const whenOpened = <P extends object>(what: string, load: () => Promise<ComponentType<P>>) => part(what, load, THEIRS);
