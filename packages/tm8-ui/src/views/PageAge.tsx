/**
 * A PAGE THAT IS OLDER THAN WHAT TM8 KNOWS OF, SAYS SO. A save was announced, or a craft names a newer version, and the
 * read of the new text failed: what is on the screen is an earlier one. It is read again by itself, and Retry does it
 * now. Which pages stood here like that is kept at once, before anything is said: no yes is taken for a text this
 * screen never showed (`craft/CraftApprovalBox`).
 */
import { useEffect, useState } from 'react';
import { createStore } from 'zustand/vanilla';
import { useContentBehind } from '../panels/detail/freshness';
import type { GateData } from './useGateData';
import { useReadAgain } from './useReadAgain';
import './page-age.css';

/** A save is read within a second, and nothing is said about that second. */
const SAY_AFTER_MS = 1_000;

/** The pages that were last on this screen in an older version than tm8 knows of. */
export const olderPages = createStore<{ ids: readonly string[] }>()(() => ({ ids: [] }));

export function pageStoodHere(id: string, older: boolean): void {
  const { ids } = olderPages.getState();
  if (ids.includes(id) !== older) olderPages.setState({ ids: older ? [...ids, id] : ids.filter((one) => one !== id) });
}

/** `older` is null while there is nothing of the page on the screen. */
export function PageAge({ id, older, read }: { id: string; older: boolean | null; read(): void }) {
  useReadAgain(older === true, read);
  useEffect(() => {
    if (older !== null) pageStoodHere(id, older);
  }, [id, older]);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!older) {
      setLate(false);
      return;
    }
    const timer = setTimeout(() => setLate(true), SAY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [older]);
  if (!older || !late) return null;
  return (
    <div className="page-age" role="status" data-testid="page-age">
      <p>This is an older version.</p>
      <button type="button" className="pn-btn" onClick={read}>Retry</button>
    </div>
  );
}

/** Over a page the app shows as an entity: the store knows when the text it holds is behind. */
export function EntityPageAge({ data, id }: { data: Pick<GateData, 'detailOf' | 'refetchDetail'>; id: string }) {
  const behind = useContentBehind(id);
  return <PageAge id={id} older={data.detailOf(id) ? behind : null} read={() => data.refetchDetail(id)} />;
}
