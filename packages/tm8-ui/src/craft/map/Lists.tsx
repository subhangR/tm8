/**
 * THE TWO LISTS under the drawing: every connection by its number, and every part. They are the drawing in words, and whole
 * where the drawing has to shorten. Picking a row picks the same thing on the drawing, and the other way round. Each list says
 * what the view asks about: what flows, which door, who may use it, where it runs.
 */
import type { ReactNode } from 'react';
import type { ArchitecturePart, ArchitectureViewId } from '@tm8/contract';
import { CheckMark, GUARD_ICON, Icon, MapSection, Num, PickList, rowProps, type Picking } from './Bits';
import { NOT_WRITTEN, WORDS, linkLine, marksOf, nameIn, samePick, whereOf, type MapNow, type Pick } from './map-view';

const LINK_HEAD: Record<ArchitectureViewId, string> = { system: 'What flows', network: 'How it connects', security: 'Who may use it', infrastructure: 'What flows' };
const PART_HEADS: Record<ArchitectureViewId, readonly string[]> = {
  system: ['What it does'], network: ['Listens on', 'Open to'], security: ['Who it lets in', 'What it holds'], infrastructure: ['Where it runs', 'How it ships', 'The way back'],
};
function cellsOf({ does, network, security, infrastructure }: ArchitecturePart, view: ArchitectureViewId): (string | null)[] {
  if (view === 'system') return [does];
  if (view === 'network') return [network.listens, network.open && WORDS.open[network.open]];
  if (view === 'security') return [security.letsIn, security.holds];
  return [infrastructure.runs, [infrastructure.change && `${WORDS.change[infrastructure.change]}.`, infrastructure.ships].filter(Boolean).join(' ') || null, infrastructure.back];
}

/** One list with its column heads. The heads are for the eye: every row reads out whole. */
function List({ title, count, heads, children }: { title: string; count: number; heads: readonly string[]; children: ReactNode }) {
  return (
    <MapSection title={title} count={count}>
      <div className="cr-map-sched" data-cols={heads.length}>
        <div className="cr-map-heads" aria-hidden><span />{heads.map((head) => <span key={head}>{head}</span>)}</div>
        {children}
      </div>
    </MapSection>
  );
}
const Cell = ({ head, text, children }: { head: string; text: string | null; children?: ReactNode }) => (
  <span className="cr-map-cell" data-label={head} data-missing={text === null || undefined}>{children}{text ?? NOT_WRITTEN}</span>
);

export function Lists({ view, map, ...picking }: { view: ArchitectureViewId; map: MapNow } & Picking) {
  const marks = marksOf(map);
  const connections = (
    <List key="connections" title="Connections" count={map.connections.length} heads={['From and to', LINK_HEAD[view]]}>
      <PickList label="Connections, by number">
        {map.connections.map((one) => {
          const pick: Pick = { kind: 'link', n: one.n };
          const guard = view === 'security' ? one.security.guard : null;
          return (
            <li key={one.n}>
              <button className="cr-map-row" {...rowProps(pick, picking)}>
                <span className="cr-map-row-lead"><Num n={one.n} on={samePick(picking.picked, pick)} /><span className="cr-map-sr">Connection {one.n}: </span></span>
                <span className="cr-map-row-name">{nameIn(map, one.from)} <span className="cr-map-to">to</span> {nameIn(map, one.to)}</span>
                <Cell head={LINK_HEAD[view]} text={linkLine(one, view)}>
                  {guard ? <span className="cr-map-guard" title={WORDS.guard[guard]}><Icon name={GUARD_ICON[guard]} /><span className="cr-map-sr">{WORDS.guard[guard]}: </span></span> : null}
                </Cell>
              </button>
            </li>
          );
        })}
      </PickList>
    </List>
  );
  const heads = PART_HEADS[view];
  const parts = (
    <List key="parts" title="Parts" count={map.parts.length} heads={['Part', ...heads]}>
      <PickList label="Parts">
        {map.parts.map((part) => (
          <li key={part.id}>
            <button className="cr-map-row" {...rowProps({ kind: 'part', id: part.id }, picking)}>
              <span className="cr-map-row-lead">{marks.has(part.id) ? <><CheckMark problem /><span className="cr-map-sr">Problem: </span></> : null}</span>
              <span className="cr-map-row-name">{part.name}<span className="cr-map-row-where">{whereOf(map, part.place)}</span></span>
              {cellsOf(part, view).map((text, i) => <Cell key={heads[i]} head={heads[i]!} text={text} />)}
            </button>
          </li>
        ))}
      </PickList>
    </List>
  );
  return <div className="cr-map-scheds">{view === 'infrastructure' ? [parts, connections] : [connections, parts]}</div>;
}
