/**
 * Settings → Server → After a restart (480): whether the sessions a restart ended come back by themselves, and what became
 * of each. Everybody else reads on the session itself why it did not come back.
 *
 * The switch and the list are one answer, read again after a change: off also ends the wait of those that are not back yet.
 */
import { useEffect, useState } from 'react';
import type { ComeBackEntry, ComeBackView } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { relTime } from '../kit/time';
import { SectionFrame } from '../settings-space/SectionFrame';
import '../settings-credentials/space-credentials.css';

const STATES: Record<ComeBackEntry['state'], string> = { waiting: 'Waits', coming: 'Coming back', back: 'Back', not_back: 'Not back' };

export function AfterRestartSection({ port }: { port: NonNullable<Seam['comeBack']> }) {
  const [view, setView] = useState<ComeBackView>();
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const failed = (error: unknown) => setFailure(error instanceof Error ? error.message : String(error));

  useEffect(() => {
    let live = true;
    port.read().then((next) => { if (live) setView(next); }, (error) => { if (live) failed(error); });
    return () => { live = false; };
  }, [port]);

  async function change(on: boolean) {
    setBusy(true);
    setFailure(undefined);
    try {
      await port.set(on);
      setView(await port.read());
    } catch (error) {
      failed(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionFrame title="After a restart">
      <div className="set-spc set-spc--server">
        <p className="set-spc__lede">
          A restart of tm8 ends every agent that is running. With this on, tm8 starts them again by itself, a few at a time and
          when there is room: for the same person, with the same login, model and folder. What somebody stopped, or what had
          ended before, stays ended. One that does not come back can be resumed by hand, and says why.
        </p>
        {failure ? <p className="set-spc__fail set-spc__fail--refused" role="alert">{failure}</p> : null}
        {!view ? (failure ? null : <p role="status">Reading what the last restarts ended…</p>) : (
          <>
            <ul className="set-spc__list">
              <li className="set-spc__row">
                <div className="set-spc__row-head">
                  <span className="set-spc__label">Sessions come back by themselves</span>
                </div>
                <label className="set-spc__toggle">
                  <input type="checkbox" checked={view.on} disabled={busy} aria-label="Bring sessions back after a restart" onChange={() => void change(!view.on)} />
                  {view.on ? 'On' : 'Off'}
                </label>
              </li>
            </ul>
            <h3 className="set-spc__group-title" id="after-restart-list">Sessions the last restarts ended</h3>
            {view.entries.length === 0 ? <p className="set-spc__lede">No restart has ended a session yet.</p> : (
              <ul className="set-spc__list" aria-labelledby="after-restart-list">
                {view.entries.map((entry) => <Entry key={`${entry.sessionId}${entry.endedAt}`} entry={entry} />)}
              </ul>
            )}
          </>
        )}
      </div>
    </SectionFrame>
  );
}

function Entry({ entry: { title, state, reason, endedAt, settledAt, endedAgainAt } }: { entry: ComeBackEntry }) {
  const times = [
    `Ended ${relTime(endedAt)}`, state === 'back' && settledAt ? `back ${relTime(settledAt)}` : null, endedAgainAt ? `ended again ${relTime(endedAgainAt)}` : null,
  ];
  return (
    <li className="set-spc__row">
      <div className="set-spc__row-head">
        <span className="set-spc__label">{title ?? 'A session in a Space you are not in'}</span>
        <span className={`set-spc__badge set-spc__badge--${state === 'back' && !endedAgainAt ? 'active' : 'stale'}`}>{endedAgainAt ? 'Ended again' : STATES[state]}</span>
      </div>
      <div className="set-spc__meta"><span>{times.filter(Boolean).join(', ')}</span></div>
      {reason ? <p className="set-spc__fail">{reason}</p> : null}
    </li>
  );
}
