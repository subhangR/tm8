/** THE LISTS BEHIND WHAT STANDS BY THE CAMP: what is new for the person, the letters of a coordinator, and what starts by the clock. */
import type { EntityId, EntitySummary } from '@tm8/contract';
import { past } from '../../agents-board/agents';
import { loopRowStatus, loopRowWords, loopStateOf } from '../../loops/row-facts';
import type { GateData } from '../../views/useGateData';
import { Outputs } from '../parts';
import { FRESH_KINDS, freshKind, type FreshKind, type Letter } from './extras';
import type { IsleOf } from './FarSpace';

const NAME: Readonly<Record<FreshKind, string>> = { papers: 'Docs', picture: 'Artifacts', box: 'Pull requests' };

/** Each as a look inside. One that is opened goes off the pile. */
export function Fresh({ isle, named, data, onOpen }: { isle: IsleOf; named: boolean; data: GateData; onOpen(one: EntitySummary): void }) {
  return (
    <>
      {named ? <h3 className="dt-fresh">{isle.name}</h3> : null}
      {FRESH_KINDS.map((kind) => {
        const all = isle.extras.fresh.filter((one) => freshKind(one.kind) === kind);
        return all.length === 0 ? null : <section key={kind} className="dt-fresh" aria-label={NAME[kind]}><h3>{NAME[kind]} <span className="dk-quiet">{all.length}</span></h3><Outputs small all={all} data={data} onOpen={onOpen} /></section>;
      })}
    </>
  );
}

const PURPOSE: Readonly<Record<string, string>> = { task: 'a task', question: 'a question', verdict: 'a report', progress: 'progress' };
/** The letters a coordinator has not taken yet, the newest first. */
export function Mail({ letters, now }: { letters: readonly Letter[]; now: number }) {
  return (
    <section data-testid="town-mail">
      <h3>Mailbox</h3>
      {letters.length === 0 ? <p className="dk-quiet">It has taken every letter.</p> : (
        <ul className="dt-letters">{letters.map((one) => <li key={one.id}><strong>{one.name}</strong> <span className="dk-quiet">sent {(one.purpose && PURPOSE[one.purpose]) ?? 'a letter'}, {past(one.at, now)}</span><p>{one.words}</p></li>)}</ul>
      )}
    </section>
  );
}

export function Loops({ loops, now, onOpen }: { loops: readonly EntitySummary[]; now: number; onOpen(id: EntityId): void }) {
  const rank = (one: EntitySummary): number => { const state = loopStateOf(one)!; return loopRowStatus(state, now) !== 'enabled' ? 2 : state.lastError ? 0 : 1; };
  return (
    <ul className="dt-loops">
      {[...loops].filter(loopStateOf).sort((a, b) => rank(a) - rank(b)).map((one) => (
        <li key={one.id}><button type="button" onClick={() => onOpen(one.id)} data-testid="town-loop"><span>{one.title}</span><span className="dk-quiet">{loopRowWords(one, now)}</span>{loopStateOf(one)!.lastError && rank(one) === 0 ? <span data-failed="">Its last run failed</span> : null}</button></li>
      ))}
    </ul>
  );
}
