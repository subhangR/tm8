/**
 * PAGES READ BESIDE EACH OTHER. Each is one read, so what stands on the screen and the version beside it belong together: a
 * person approves the version they see.
 *
 * They follow the craft. When it names a newer version of a page (`CraftProductState`, live by `useCraft`), that page is read
 * again. Until then the old text stays, with its own version.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { EntityDetail, EntityId } from '@tm8/contract';
import type { Seam } from '../../data/seam';

export interface PagesRead {
  /** The page as it was read; null when it could not be; undefined while it is read, or when nothing is written on it. */
  of(id: EntityId | null): EntityDetail | null | undefined;
  /** Read all of them again. What is there stays until the answer comes. */
  again(): void;
}

export function usePages(seam: Pick<Seam, 'entity'>, wanted: readonly { id: EntityId | null; version: number | null }[]): PagesRead {
  const [held, setHeld] = useState<ReadonlyMap<string, EntityDetail | null>>(new Map());
  /** The pages that need no new read, by the version they were read at. */
  const good = useRef(new Map<string, number>());
  const [asked, setAsked] = useState(0);
  const key = wanted.map(({ id, version }) => (id && version !== null ? `${id}@${version}` : '')).join();
  useEffect(() => {
    let live = true;
    for (const pair of key.split(',').filter(Boolean)) {
      const [id, version] = pair.split('@') as [EntityId, string];
      if ((good.current.get(id) ?? 0) >= Number(version)) continue;
      seam.entity(id).then((page) => {
        if (!live) return;
        good.current.set(id, page.version);
        setHeld((was) => new Map(was).set(id, page));
      }, () => {
        /* A page that was there stays when it cannot be read again. */
        if (live) setHeld((was) => (was.get(id) ? was : new Map(was).set(id, null)));
      });
    }
    return () => { live = false; };
  }, [seam, key, asked]);

  return {
    of: (id) => (id === null ? undefined : held.get(id)),
    again: useCallback(() => {
      good.current.clear();
      setAsked((n) => n + 1);
    }, []),
  };
}
