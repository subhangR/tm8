/**
 * THE SIDE COLUMN of the map. With nothing picked it holds what tm8 checked and what the view adds: what listens, the places,
 * the threats. A check or a threat opens in its place in the list, so the next one is one press away. With a part or a
 * connection picked it holds everything that is written about it, in all four views.
 */
import { useState, type ReactNode } from 'react';
import { ARCHITECTURE_VIEWS, INTERNET, type ArchitectureCheck, type ArchitectureExtra, type ArchitectureViewId } from '@tm8/contract';
import { CheckMark, CheckWord, GUARD_ICON, Icon, MapSection, Num, PickList, rowProps, type Picking } from './Bits';
import { NOT_WRITTEN, WORDS, byUrgency, linkIn, linkTitle, linksAt, nameIn, partIn, samePick, tally, threatsOf, viewName, whereOf, type MapNow, type Pick } from './map-view';

interface Shared extends Picking { map: MapNow; view: ArchitectureViewId }

/* ----------------------------------------------------------------- checks */

export function Checks({ map, view, ...picking }: Shared) {
  const [open, setOpen] = useState(false);
  const sorted = byUrgency(map.checks);
  const isPicked = (check: ArchitectureCheck) => samePick(picking.picked, { kind: 'check', id: check.id });
  /* What is wrong is always there, and so are the checks of this view. What passed in the others is one press away. */
  const near = sorted.filter((check) => check.problems.length > 0 || check.view === view || isPicked(check));
  const away = sorted.length - near.length;
  return (
    <MapSection title="What tm8 checks on this map" note={`${tally(map.checks)}. It goes by what is written here, not by what runs.`}>
      <PickList label="Checks">
        {(open ? sorted : near).map((check) => {
          const problem = check.problems.length > 0;
          return (
            <li key={check.id} data-open={isPicked(check) || undefined}>
              <button className="cr-map-check" data-problem={problem || undefined} aria-expanded={isPicked(check)} {...rowProps({ kind: 'check', id: check.id }, picking)}>
                <CheckMark problem={problem} />
                <span className="cr-map-check-text">{check.text}</span>
                <span className="cr-map-check-meta"><CheckWord problem={problem} /><span>{viewName(check.view)}</span></span>
              </button>
              {problem ? <ul className="cr-map-why">{check.problems.map((one, i) => <li key={i}>{one.says}</li>)}</ul> : null}
              {isPicked(check) ? <PointsAt map={map} check={check} onPick={picking.onPick} /> : null}
            </li>
          );
        })}
      </PickList>
      {away > 0 ? (
        <button type="button" className="cr-map-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'up' : 'down'} />
          {open ? 'Hide what passed in the other views' : `Show the ${away} that passed in ${away === 1 ? 'another view' : 'the other views'}`}
        </button>
      ) : null}
    </MapSection>
  );
}

/** The parts and connections a check is about, to go on from. */
function PointsAt({ map, check, onPick }: { map: MapNow; check: ArchitectureCheck; onPick(pick: Pick): void }) {
  const problem = check.problems.length > 0;
  const parts = problem ? [...new Set(check.problems.flatMap((one) => one.parts))] : check.parts;
  const links = problem ? [...new Set(check.problems.flatMap((one) => one.connections))] : check.connections;
  if (parts.length + links.length === 0) return null;
  /* A check of every part or connection says so: a chip for each would only repeat the lists. */
  const all = !problem && (parts.length === 0 || parts.length === map.parts.length) && (links.length === 0 || links.length === map.connections.length);
  return (
    <div className="cr-map-open">
      <p className="cr-map-open-k">It is about</p>
      {all ? <p>{[parts.length ? `all ${parts.length} parts` : '', links.length ? `all ${links.length} connections` : ''].filter(Boolean).join(' and ')}</p> : (
        <ul className="cr-map-chips">
          {parts.map((id) => <li key={id}><button type="button" className="cr-map-chip" onClick={() => onPick({ kind: 'part', id })}>{nameIn(map, id)}</button></li>)}
          {links.map((n) => <li key={n}><button type="button" className="cr-map-chip" aria-label={`Connection ${n}`} onClick={() => onPick({ kind: 'link', n })}><Num n={n} /></button></li>)}
        </ul>
      )}
    </div>
  );
}

/* ---------------------------------------------------- what each view adds */

/** What is written about the places, whole: the drawing has room for the hint of the outermost ones only. `all`: also where nothing is. */
function Places({ map, all }: { map: MapNow; all?: boolean }) {
  const places = [...(all || map.parts.some((part) => part.place === INTERNET) ? [{ id: INTERNET, within: null, ...map.ground }] : []), ...map.places]
    .filter((place) => all || place.hint !== null || place.extra.length > 0);
  if (places.length === 0) return null;
  return (
    <MapSection title="The places">
      <dl className="cr-map-dl">
        {places.map((place) => (
          <div key={place.id}>
            <dt>{place.within === null ? place.name : `${place.name}, in ${whereOf(map, place.within)}`}</dt>
            <dd data-missing={place.hint === null || undefined}>{place.hint ?? NOT_WRITTEN}</dd>
            <Extra extra={place.extra} />
          </div>
        ))}
      </dl>
    </MapSection>
  );
}

export function ViewNotes({ map, view, onOpenInfrastructure, ...picking }: Shared & { onOpenInfrastructure?: (() => void) | undefined }) {
  if (view === 'system') return <Places map={map} />;
  if (view === 'network') {
    const listening = map.parts.filter((part) => part.network.open === 'internet' || part.network.open === 'inside');
    const silent = map.parts.filter((part) => part.network.open === null).length;
    return (
      <>
        <MapSection title="What listens" note={silent > 0 ? `${silent} of ${map.parts.length} parts do not say what they are open to.` : 'Every other part says that it is open to nothing.'}>
          <PickList label="Parts that listen">
            {listening.map((part) => (
              <li key={part.id}>
                <button className="cr-map-pair" {...rowProps({ kind: 'part', id: part.id }, picking)}>
                  <span className="cr-map-pair-a">{part.name}</span>
                  <span className="cr-map-pair-b">{part.network.listens ?? NOT_WRITTEN}</span>
                  {part.network.open === 'internet' ? <span className="cr-map-pair-b">{WORDS.openSays}</span> : null}
                </button>
              </li>
            ))}
          </PickList>
        </MapSection>
        {/* Who can reach a place is what this view asks, so a place that says nothing is named. */}
        <Places map={map} all />
      </>
    );
  }
  if (view === 'security') {
    return (
      <MapSection title="Threats and answers" note={map.threats.length > 0 ? 'Pick a threat to light up the connections it is about.' : 'Nobody has written a threat yet.'}>
        <PickList label="Threats">
          {map.threats.map((threat) => {
            const on = samePick(picking.picked, { kind: 'threat', id: threat.id });
            return (
              <li key={threat.id} data-open={on || undefined}>
                <button className="cr-map-threat" aria-expanded={on} {...rowProps({ kind: 'threat', id: threat.id }, picking)}>
                  <span className="cr-map-threat-q">{threat.name}</span>
                  <span className="cr-map-nums">{threat.connections.map((n) => <Num key={n} n={n} on={on} />)}<span className="cr-map-sr">{threat.connections.length ? `Connections ${threat.connections.join(' and ')}` : ''}</span></span>
                  <span className="cr-map-threat-a">{threat.answer ?? 'No answer yet'}</span>
                </button>
                <Extra extra={threat.extra} />
                {on && threat.connections.length > 0 ? (
                  <div className="cr-map-open">
                    <p className="cr-map-open-k">{threat.connections.length === 1 ? 'The connection it is about' : 'The connections it is about'}</p>
                    <ul className="cr-map-list">
                      {threat.connections.map((n) => <li key={n}><button type="button" className="cr-map-mini" onClick={() => picking.onPick({ kind: 'link', n })}><Num n={n} /><span>{linkTitle(map, linkIn(map, n)!)}</span></button></li>)}
                    </ul>
                  </div>
                ) : null}
              </li>
            );
          })}
        </PickList>
      </MapSection>
    );
  }
  return view === 'infrastructure' && onOpenInfrastructure ? (
    <MapSection title="Staging, backup and cost" note="They are on a page of their own, with the way back step by step.">
      <button type="button" className="cr-map-a" onClick={onOpenInfrastructure}>Open Infrastructure and cost</button>
    </MapSection>
  ) : null;
}

/* ------------------------------------------- a picked part or connection */

function Group({ view, now, onView, children }: { view: ArchitectureViewId; now: ArchitectureViewId; onView(view: ArchitectureViewId): void; children: ReactNode }) {
  const here = view === now;
  return (
    <div className="cr-map-group" data-here={here || undefined}>
      <button type="button" className="cr-map-group-name" aria-current={here || undefined} title={here ? 'The map shows this view now' : `Show the map in the ${viewName(view)} view`} onClick={() => onView(view)}>{viewName(view)}</button>
      <dl className="cr-map-dl cr-map-dl--cols">{children}</dl>
    </div>
  );
}
const Fact = ({ label, text, children }: { label: string; text?: string | null; children?: ReactNode }) => (
  <div><dt>{label}</dt><dd data-missing={(text === null && !children) || undefined}>{children ?? text ?? NOT_WRITTEN}</dd></div>
);
/** What is written and has no place of its own on the map: an approval covers it too. */
function Extra({ extra }: { extra: readonly ArchitectureExtra[] }) {
  if (extra.length === 0) return null;
  return (
    <div className="cr-map-group">
      <p className="cr-map-group-name">Also written here</p>
      <dl className="cr-map-dl cr-map-dl--cols">{extra.map((one) => <Fact key={one.name} label={one.name} text={one.value} />)}</dl>
    </div>
  );
}

export function FactsOf({ pick, view, map, onView, onClose, ...picking }: {
  pick: Extract<Pick, { kind: 'part' | 'link' }>; view: ArchitectureViewId; map: MapNow; onView(view: ArchitectureViewId): void; onClose(): void;
} & Picking) {
  const close = <button type="button" className="cr-map-close" aria-label="Close and show the checks" title="Close" onClick={onClose}><Icon name="cross" /></button>;
  const groups = (facts: Record<ArchitectureViewId, ReactNode>) => ARCHITECTURE_VIEWS.map(({ id }) => <Group key={id} view={id} now={view} onView={onView}>{facts[id]}</Group>);

  if (pick.kind === 'part') {
    const part = partIn(map, pick.id)!;
    const wrong = map.checks.flatMap((check) => check.problems.filter((one) => one.parts.includes(part.id)).map((one) => ({ check, says: one.says })));
    const { network, security, infrastructure } = part;
    return (
      <div className="cr-map-facts">
        <div className="cr-map-facts-head"><div><h3>{part.name}</h3><p>{whereOf(map, part.place)}</p></div>{close}</div>
        {wrong.map(({ check, says }, i) => <button key={i} type="button" className="cr-map-flag" onClick={() => picking.onPick({ kind: 'check', id: check.id })}><CheckMark problem /><span>{says}</span></button>)}
        {groups({
          system: <><Fact label="Does" text={part.does} /><Fact label="Kind" text={WORDS.is[part.is]} /></>,
          network: <><Fact label="Listens on" text={network.listens} /><Fact label="Open to" text={network.open && WORDS.open[network.open]} /></>,
          security: <><Fact label="Lets in" text={security.letsIn} /><Fact label="Holds" text={security.holds} /></>,
          infrastructure: <><Fact label="Runs in" text={infrastructure.runs} /><Fact label="Ships as" text={infrastructure.ships} /><Fact label="Way back" text={infrastructure.back} /><Fact label="This craft" text={infrastructure.change && WORDS.change[infrastructure.change]} /></>,
        })}
        <Extra extra={part.extra} />
        {linksAt(map, part.id).length > 0 ? (
          <div className="cr-map-group">
            <p className="cr-map-group-name">Its connections</p>
            <PickList label={`Connections of ${part.name}`}>
              {linksAt(map, part.id).map((one) => (
                <li key={one.n}><button className="cr-map-mini" {...rowProps({ kind: 'link', n: one.n }, picking)}><Num n={one.n} /><span>{one.from === part.id ? `To ${nameIn(map, one.to)}` : `From ${nameIn(map, one.from)}`}</span></button></li>
              ))}
            </PickList>
          </div>
        ) : null}
      </div>
    );
  }

  const one = linkIn(map, pick.n)!;
  const threats = threatsOf(map, one.n);
  const { network, security } = one;
  return (
    <div className="cr-map-facts">
      <div className="cr-map-facts-head"><h3><Num n={one.n} on /><span><span className="cr-map-sr">Connection {one.n}: </span>{linkTitle(map, one)}</span></h3>{close}</div>
      {groups({
        system: <Fact label="Flows" text={one.flows} />,
        network: <><Fact label="How" text={network.how} /><Fact label="Port" text={network.port} /><Fact label="Path" text={one.crosses && WORDS.crosses[one.crosses]} /></>,
        security: (
          <>
            <Fact label="Who" text={security.who} />
            <Fact label="Guard" text={null}>{security.guard ? <span className="cr-map-guard"><Icon name={GUARD_ICON[security.guard]} />{WORDS.guard[security.guard]}</span> : null}</Fact>
            {threats.length > 0 ? <Fact label={threats.length === 1 ? 'Threat' : 'Threats'}>{threats.map((threat) => <span key={threat.id} className="cr-map-line-of">{threat.name}</span>)}</Fact> : null}
          </>
        ),
        infrastructure: <>{[one.from, one.to].map((id, i) => <Fact key={id} label={i ? 'To' : 'From'} text={partIn(map, id)!.infrastructure.runs} />)}</>,
      })}
      <Extra extra={one.extra} />
      <div className="cr-map-group">
        <p className="cr-map-group-name">Its two ends</p>
        <PickList label={`The two ends of connection ${one.n}`}>
          {[one.from, one.to].map((id, i) => <li key={id}><button className="cr-map-mini" {...rowProps({ kind: 'part', id }, picking)}><span className="cr-map-mini-k">{i ? 'To' : 'From'}</span><span>{nameIn(map, id)}</span></button></li>)}
        </PickList>
      </div>
    </div>
  );
}
