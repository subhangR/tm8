/** WHICH SPACES AND TASKS STAND OPEN IN THE BAR, kept on this device: the bar is the same one after a step into another Space. */
import { useCallback, useRef, useState } from 'react';
import { browserStorage } from '../data/browser-store';

const KEY = 'tm8.symphony.open.v1';
interface Kept { [id: string]: boolean }

function read(nodeKey: string): Kept {
  try { return (JSON.parse(browserStorage()?.getItem(`${KEY}.${nodeKey}`) ?? '{}') ?? {}) as Kept; } catch { return {}; }
}

/** `isOpen` is undefined for what the person never touched. */
export function useBarMemory(nodeKey: string): { isOpen(id: string): boolean | undefined; set(id: string, open: boolean): void } {
  const [kept, setKept] = useState(() => read(nodeKey));
  const now = useRef(kept);
  const set = useCallback((id: string, open: boolean) => {
    // The last ones touched. A task that is long gone does not stay in here for ever.
    now.current = Object.fromEntries([...Object.entries(now.current).filter(([key]) => key !== id), [id, open]].slice(-400));
    // Written here and not in the update: on the way into another Space this page is gone before an update of it runs.
    try { browserStorage()?.setItem(`${KEY}.${nodeKey}`, JSON.stringify(now.current)); } catch { /* Private mode: it lasts as long as the page. */ }
    setKept(now.current);
  }, [nodeKey]);
  return { isOpen: (id) => kept[id], set };
}
