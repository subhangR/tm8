import { useState } from 'react';

/**
 * THE COMMIT A PAGE SHOWED WHEN IT WAS OPENED, for as long as it stays on that
 * entity. A merge lands one commit, so when the branch moves meanwhile the
 * person looks at the new one before the button is for it.
 *
 * Set DURING RENDER, like the panel's other per-entity state: an effect would
 * paint one frame in which the page has seen the wrong commit. The first commit
 * tm8 reads of a pull request is not a move, and a detail that is loading again
 * (`id` null) is still the same page.
 */
export function useSeenCommit(id: string | null, head: string | null): [seen: string | null, look: () => void] {
  const [seen, setSeen] = useState({ id, head });
  if (id !== null && (seen.id !== id || (seen.head === null && head !== null))) setSeen({ id, head });
  return [seen.id === id ? seen.head : head, () => setSeen({ id, head })];
}
