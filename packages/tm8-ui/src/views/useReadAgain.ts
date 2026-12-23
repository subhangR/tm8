import { useEffect, useRef } from 'react';

/** How long a failed read waits for its next try. */
export const READ_AGAIN_MS = 5_000;

/**
 * WHAT COULD NOT BE READ IS READ AGAIN, by itself, for as long as it is `needed` and on the screen: every five seconds,
 * and at once when the browser says that the network is back.
 */
export function useReadAgain(needed: boolean, read: () => void): void {
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    if (!needed) return;
    const again = () => readRef.current();
    const timer = setInterval(again, READ_AGAIN_MS);
    window.addEventListener('online', again);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', again);
    };
  }, [needed]);
}
