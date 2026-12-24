/**
 * CUT OFF THIS WEEK: the agents whose process ended with their work open, and that nothing took the place of. One line for
 * each name, however often it happened, and two things a person can do: bring it back, or let it go.
 */
import { useCallback, useMemo, useState } from 'react';
import { agentState, cutOffBy, type AgentsBoard, type BoardSession } from '@tm8/contract';
import { count } from '../observability/words';
import { past, cutOffOf, overAt, type CutOff } from './agents';
import { Answer, Door, Key } from './parts';
import { useDoors } from './view';

/** "it crashed", "it did not start". */
export const whyCutOff = (s: BoardSession): string => (agentState(s).key === 'unstarted' ? 'it did not start' : cutOffBy(s));

type Act = 'back' | 'gone';
/**
 * What the person pressed, one agent after the other. `busy`: what is on its way. `refused`: what the server said about an
 * agent. What it did is in the next read, which is asked for at once.
 */
export function useActs(readAgain: () => void) {
  const { bringBack, letGo } = useDoors();
  const [busy, setBusy] = useState<{ act: Act; ids: readonly string[] } | null>(null);
  const [refused, setRefused] = useState<Readonly<Record<string, string>>>({});
  const act = useCallback(async (what: Act, all: readonly BoardSession[]) => {
    setRefused({});
    let left = all.map((s) => s.id);
    for (const id of left) {
      setBusy({ act: what, ids: left });
      try { await (what === 'back' ? bringBack(id) : letGo(id)); } catch (error) {
        const said = error instanceof Error ? error.message : String(error);
        setRefused((was) => ({ ...was, [id]: said }));
      }
      left = left.filter((other) => other !== id);
    }
    setBusy(null);
    readAgain();
  }, [bringBack, letGo, readAgain]);
  return { busy, refused, act };
}
type Acts = ReturnType<typeof useActs>;

export function CutOffView({ data, now, readAgain }: { data: AgentsBoard; now: number; readAgain(): void }) {
  const cut = useMemo(() => cutOffOf(data, now), [data, now]);
  const acts = useActs(readAgain);
  const all = cut.flatMap(({ sessions }) => sessions);
  if (all.length === 0) return <Answer from="list" says={['No agent is cut off.']} />;
  const its = all.length === 1 ? 'its' : 'their';
  return (
    <>
      <Answer from="list" says={[`${count(all.length, 'agent')}${cut.length < all.length ? ` under ${count(cut.length, 'name')}` : ''} ended with ${its} work open, and nothing took ${its} place.`]}>
        {all.length > 1 ? <LetAllGo all={all} {...acts} /> : null}
      </Answer>
      <ul className="ab-cut" aria-label="Agents that were cut off">
        {cut.map((one) => <Row key={one.sessions[0]!.id} cut={one} now={now} {...acts} />)}
      </ul>
    </>
  );
}

/** There is no way back for all of them at once, so it is asked once more, in place. */
function LetAllGo({ all, busy, act }: { all: readonly BoardSession[] } & Acts) {
  const [asked, ask] = useState(false);
  if (!asked) return <Key off={busy !== null} press={() => ask(true)}>Let all {all.length} go</Key>;
  return (
    <span className="ab-keys">
      <span>Mark all {all.length} as stopped?</span>
      <Key press={() => { ask(false); void act('gone', all); }}>Let them go</Key>
      <Key look="quiet" press={() => ask(false)}>Keep them</Key>
    </span>
  );
}

function Row({ cut: { name, sessions }, now, busy, refused, act }: { cut: CutOff; now: number } & Acts) {
  const { openPage } = useDoors();
  const last = sessions[0]!;
  const said = sessions.map(({ id }) => refused[id]).find(Boolean);
  return (
    <li>
      <div>
        <Door open={() => openPage('agent', last.id)}>{name}</Door>
        <span className="ab-line__sub">{sessions.length > 1 ? `${sessions.length} times, the last ` : ''}{past(overAt(last), now)}: {whyCutOff(last)}</span>
        {said ? <span className="ab-refused" role="alert">{said}</span> : null}
      </div>
      {busy && sessions.some(({ id }) => busy.ids.includes(id)) ? <span className="ab-note" role="status">{ON_ITS_WAY[busy.act]}</span> : (
        <span className="ab-keys">
          {/* The last one goes on. Then the others under its name are not asked about any more. */}
          <Key off={busy !== null} label={`Bring back ${name}`} press={() => void act('back', [last])}>Bring back</Key>
          <Key look="quiet" off={busy !== null} label={`Let go ${name}`} press={() => void act('gone', sessions)}>Let go</Key>
        </span>
      )}
    </li>
  );
}
export const ON_ITS_WAY: Readonly<Record<Act, string>> = { back: 'Starting again…', gone: 'Letting go…' };
