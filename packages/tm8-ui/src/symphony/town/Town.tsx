/**
 * THE SPACE AS A TOWN: every task stands in the place where it is being worked on, with the agents at their desks. Who asks
 * for the person has a purple mark over it. A press shows what something is, how far it is and what happens right now, and
 * from there its task opens. In 3D or flat, as the person likes.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BoardSession, EntityId, SpaceId } from '@tm8/contract';
import { past } from '../../agents-board/agents';
import { useWork, type WorkReads } from '../../agents-board/reads';
import { modelWords } from '../../bots/resolve';
import { browserStorage } from '../../data/browser-store';
import { launchedByOf } from '../../domain';
import { useNow } from '../../kit/time';
import { useLastWords } from '../../transcript/last-words';
import type { GateData } from '../../views/useGateData';
import { readOutputs, useOutputs } from '../outputs';
import { Icon, IconButton, Outputs } from '../parts';
import { RobotOf } from '../Robot';
import type { SpaceTasks } from '../space-tasks';
import { PLACE, percent, standsIn, teamOf, townOf, type Far, type Town as TheTown, type TownAgent, type TownPlace, type TownSpot } from './model';
import { openScene, type Mode, type TownScene } from './scene';
import './town.css';

const MODE_KEY = 'tm8.symphony.town.v1';
const keptMode = (): Mode => { try { return browserStorage()?.getItem(MODE_KEY) === '2d' ? '2d' : '3d'; } catch { return '3d'; } };
/** At most so many ids go into one read. */
const IDS = 100;
/** Up to this width what was picked lies below and not beside (`town.css`). */
const NARROW = 620;

/** Who started each of these sessions. It never changes, so each is asked for once. */
function useLaunchers({ seam, spaceId }: GateData, sessions: readonly BoardSession[]): ReadonlyMap<string, string | null> {
  const [known, setKnown] = useState<ReadonlyMap<string, string | null>>(new Map());
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const fresh = sessions.map((s) => s.id as EntityId).filter((id) => !asked.current.has(id));
    for (let i = 0; i < fresh.length; i += IDS) {
      const ids = fresh.slice(i, i + IDS);
      for (const id of ids) asked.current.add(id);
      seam.query({ spaceId: spaceId as SpaceId, kinds: ['work_session'], filters: { idIn: ids }, sort: 'activityAt_desc', limit: IDS })
        .then(({ page }) => setKnown((now) => new Map([...now, ...page.items.map((e) => [e.id as string, launchedByOf(e.state)] as const)])), () => { for (const id of ids) asked.current.delete(id); });
    }
  }, [seam, spaceId, sessions]);
  return known;
}

/** What is open beside the map: a list, or one thing that was picked. */
type Beside = { list: TownPlace | 'working' | 'needs' } | { picked: string } | null;

export interface TownProps {
  data: GateData;
  here: SpaceTasks;
  sessions: readonly BoardSession[];
  reads: WorkReads;
  spaceName: string;
  onOpenTask(id: EntityId): void;
  /** Shows something in a dialog, over the town. */
  onPeek(id: EntityId, kind?: string): void;
  onNew(): void;
}

export function Town({ data, here, sessions, reads, spaceName, onOpenTask, onPeek, onNew }: TownProps) {
  const now = useNow();
  const steps = useWork(reads.doing, null, reads.onStep).data;
  const launchedBy = useLaunchers(data, sessions);
  const before = useRef<TheTown | null>(null);
  const town = useMemo(() => { before.current = townOf({ tasks: here.tasks, sessions, doing: steps, launchedBy, now, before: before.current }); return before.current; }, [here.tasks, sessions, steps, launchedBy, now]);
  const { teammates } = data.launch;
  const [beside, setBeside] = useState<Beside>(null);
  const [mode, setMode] = useState<Mode>('2d');
  const [told, tell] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<TownScene | null>(null);

  const turnTo = useCallback(async (to: Mode, kept = true) => {
    const done = await scene.current?.setMode(to);
    if (done === undefined) return;
    if (!done) { if (kept) tell('This browser cannot draw it in 3D, so it stays flat.'); return; }
    tell(null);
    setMode(to);
    if (kept) try { browserStorage()?.setItem(MODE_KEY, to); } catch { /* Private mode: it lasts as long as the page. */ }
  }, []);
  useEffect(() => {
    const box = host.current;
    if (!box) return undefined;
    try {
      scene.current = openScene(box, { onPick: (id) => setBeside(id ? { picked: id } : null), onPlace: (place) => setBeside({ list: place }) }, { still: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false });
    } catch { return undefined; /* No canvas here. The lists say the same. */ }
    if (keptMode() === '3d') void turnTo('3d', false);
    return () => { scene.current?.dispose(); scene.current = null; };
  }, [turnTo]);
  const ready = here.ready;
  useEffect(() => { if (ready) scene.current?.show(town, teammates); }, [town, teammates, ready]);

  const chosen = beside && 'picked' in beside ? beside.picked : null;
  useEffect(() => { scene.current?.mark(chosen); }, [chosen]);
  const show = useCallback((id: string) => setBeside({ picked: id }), []);
  /* What lies beside the map covers a part of it. What was picked is brought into the rest. */
  const shape = !beside ? 'none' : 'list' in beside ? 'list' : 'one';
  const cover = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const side = cover.current?.querySelector<HTMLElement>('.dt-side'), wide = (cover.current?.clientWidth ?? 0) > NARROW;
    scene.current?.cover({ right: side && wide ? side.offsetWidth + 12 : 0, bottom: side && !wide ? side.offsetHeight + 8 : 0 });
    if (chosen) scene.current?.go(chosen);
  }, [shape, chosen]);
  useEffect(() => {
    if (!beside) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('.dk-dialog')) setBeside(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [beside]);

  const working = [...town.agents.values()];
  const needs = [...town.spots.values()].filter((spot) => spot.asks);
  const agent = chosen ? town.agents.get(chosen) ?? town.agents.get(town.spots.get(chosen)?.agents[0] ?? '') ?? null : null;
  const spot = chosen ? town.spots.get(chosen) ?? (agent ? town.spots.get(agent.spot) ?? null : null) : null;
  const list = beside && 'list' in beside ? beside.list : null;

  return (
    <div ref={cover} className="dt" data-testid="symphony-town">
      <div ref={host} className="dt-map" role="img" aria-label={`${spaceName} as a town. ${working.length} working, ${needs.length} waiting for you. The same is in the lists above it.`} />
      <header className="dt-top">
        <h1>{spaceName}</h1>
        <button type="button" className="dt-chip" aria-pressed={list === 'working'} onClick={() => setBeside(list === 'working' ? null : { list: 'working' })} data-testid="town-working"><strong>{working.length}</strong> working</button>
        {needs.length > 0 ? <button type="button" className="dt-chip" data-asks="" aria-pressed={list === 'needs'} onClick={() => setBeside(list === 'needs' ? null : { list: 'needs' })} data-testid="town-needs"><strong>{needs.length}</strong> {needs.length === 1 ? 'needs' : 'need'} you</button> : null}
        <span className="dk-gap" />
        <button type="button" className="dt-chip" onClick={onNew}><Icon art="plus" size={14} />New task</button>
      </header>
      {!ready ? <p className="dt-told" role="status">{here.failed ? 'The tasks could not be read.' : 'Reading the tasks.'}</p> : told ? <p className="dt-told" role="status">{told}</p> : null}
      <div className="dt-tools">
        <div className="dt-switch" role="group" aria-label="How it is drawn">{(['3d', '2d'] as const).map((one) => <button key={one} type="button" aria-pressed={mode === one} onClick={() => void turnTo(one)} data-testid={`town-${one}`}>{one.toUpperCase()}</button>)}</div>
        <IconButton art="plus" label="Closer" onPress={() => scene.current?.zoom(1.4)} />
        <IconButton art="minus" label="Further away" onPress={() => scene.current?.zoom(1 / 1.4)} />
        <IconButton art="whole" label="The whole town" onPress={() => { setBeside(null); scene.current?.home(); }} />
      </div>
      {list ? (
        <Beside title={list === 'working' ? 'Working' : list === 'needs' ? 'Needs you' : PLACE[list].name} says={list === 'working' || list === 'needs' ? null : PLACE[list].says} onClose={() => setBeside(null)}>
          {list === 'working' ? <Rows town={town} all={working.map((one) => ({ key: one.id, spot: town.spots.get(one.spot)!, agent: one }))} none="Nobody works at the moment." onPick={show} />
            : <Rows town={town} all={(list === 'needs' ? needs : standsIn(town, list)).map((one) => ({ key: one.id, spot: one, agent: town.agents.get(one.agents[0] ?? '') ?? null }))} none={list === 'docs' ? null : 'Nothing is here.'} onPick={show} />}
          {list === 'docs' ? <Shelf data={data} onPeek={onPeek} /> : null}
        </Beside>
      ) : spot ? (
        <Beside title={spot.title} says={null} onClose={() => setBeside(null)}>
          <Look key={spot.id + (agent?.id ?? '')} data={data} town={town} spot={spot} agent={agent} reads={reads} now={now} onPick={show} onOpenTask={onOpenTask} onPeek={onPeek} />
        </Beside>
      ) : null}
    </div>
  );
}

function Beside({ title, says, onClose, children }: { title: string; says: string | null; onClose(): void; children: ReactNode }) {
  return (
    <aside className="dt-side" aria-label={title} data-testid="town-side">
      <div className="dt-side__head"><h2>{title}</h2><IconButton art="close" label="Close" onPress={onClose} tag="town-close" /></div>
      {says ? <p className="dk-quiet">{says}</p> : null}
      {children}
    </aside>
  );
}

const Bar = ({ far }: { far: Far }) => <span className="dt-bar" role="img" aria-label={`${percent(far)}% done`}><i style={{ width: `${percent(far)}%` }} /></span>;

function Rows({ town, all, none, onPick }: { town: TheTown; all: readonly { key: string; spot: TownSpot; agent: TownAgent | null }[]; none: string | null; onPick(id: string): void }) {
  const [limit, setLimit] = useState(40);
  if (all.length === 0) return none ? <p className="dk-quiet">{none}</p> : null;
  const sorted = [...all].sort((a, b) => Number(b.spot.asks) - Number(a.spot.asks) || Number(b.agent !== null) - Number(a.agent !== null));
  return (
    <>
      <ul className="dt-rows">
        {sorted.slice(0, limit).map(({ key, spot, agent }) => (
          <li key={key}>
            <button type="button" onClick={() => onPick(key)} data-testid="town-row">
              <RobotOf session={agent?.session ?? spot.task?.session ?? null} size={22} />
              <span className="dt-rows__words">
                <span className="dk-row__title">{spot.title}</span>
                <span className="dk-quiet dk-row__title" data-asks={spot.asks || undefined}>{[agent ? town.nicks.get(agent.id) : null, agent ? agent.now : spot.task?.word].filter(Boolean).join(' · ')}</span>
                {spot.far && spot.task?.group !== 'done' ? <span className="dt-far"><Bar far={spot.far} /><span>{percent(spot.far)}%</span></span> : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {sorted.length > limit ? <button type="button" className="dk-more" onClick={() => setLimit(limit + 40)}>{sorted.length - limit} more</button> : null}
    </>
  );
}

/** The last docs and artifacts of the Space. */
function Shelf({ data, onPeek }: Pick<TownProps, 'data' | 'onPeek'>) {
  const { seam } = data, spaceId = data.spaceId as SpaceId;
  const read = useCallback(() => seam.query({ spaceId, kinds: ['doc', 'artifact'], sort: 'activityAt_desc', limit: 50 }).then((r) => r.page.items), [seam, spaceId]);
  const all = useOutputs(seam, read, '', spaceId, data.kept);
  if (!all) return <p className="dk-quiet" role="status">Reading.</p>;
  return all.length === 0 ? <p className="dk-quiet">No docs yet.</p> : <Outputs small all={all} data={data} onOpen={(e) => onPeek(e.id, e.kind)} />;
}

/** One task, or a session without one: how far, what now, with whom, what it made and what was said last. */
function Look({ data, town, spot, agent, reads, now, onPick, onOpenTask, onPeek }: Pick<TownProps, 'data' | 'reads' | 'onOpenTask' | 'onPeek'> & { town: TheTown; spot: TownSpot; agent: TownAgent | null; now: number; onPick(id: string): void }) {
  const { seam } = data, spaceId = data.spaceId as SpaceId, { task, far } = spot;
  const session = agent?.session ?? task?.session ?? null, sessionId = (session?.id ?? null) as EntityId | null, taskId = task?.id ?? null;
  const team = agent ? teamOf(town, agent.id) : null, lead = agent?.lead ? town.agents.get(agent.lead) : null;
  const started = agent ? [...town.agents.values()].filter((one) => one.lead === agent.id) : [];
  const read = useCallback(() => (taskId ? readOutputs(seam, spaceId, taskId, sessionId) : Promise.resolve([])), [seam, spaceId, taskId, sessionId]);
  const made = useOutputs(seam, read, [taskId, sessionId].filter(Boolean).join(' '), spaceId, data.kept);
  const { words } = useLastWords(seam, sessionId, agent !== null);
  const nick = agent ? town.nicks.get(agent.id) : undefined;
  return (
    <div className="dt-look">
      {session ? (
        <p className="dt-who"><RobotOf session={session} size={48} /><span><strong>{nick ?? session.teammate?.title ?? 'A session'}</strong><span className="dk-quiet">{[nick ? session.teammate?.title : null, modelWords(session.model)].filter(Boolean).join(', ')}</span></span></p>
      ) : null}
      <dl>
        <div data-asks={spot.asks || undefined}><dt>State</dt><dd>{task?.word ?? (agent?.mood === 'asks' ? 'Asks you' : agent?.mood === 'quiet' ? 'Quiet' : 'Working')}</dd></div>
        {agent ? <div><dt>Now</dt><dd>{agent.now}</dd></div> : null}
        {far ? <div><dt>Done</dt><dd className="dt-far"><Bar far={far} /><span>{percent(far)}%, {far.done} of {far.of} {far.what}</span></dd></div> : null}
      </dl>
      {lead ? <p>Started by <button type="button" className="dk-link" onClick={() => onPick(lead.id)}>{town.nicks.get(lead.id) ?? lead.name}</button></p> : null}
      {started.length > 0 && team ? (
        <section><h3>Its team</h3><ul className="dt-team">{started.map((one) => <li key={one.id}><button type="button" onClick={() => onPick(one.id)}><RobotOf session={one.session} size={22} /><span className="dk-row__title">{town.nicks.get(one.id) ?? one.name}</span><span className="dk-quiet dk-row__title">{one.now}</span></button></li>)}</ul></section>
      ) : null}
      {agent && agent.helpers > 0 ? <Helpers reads={reads} sessionId={agent.id} /> : null}
      {words ? <section><h3>Said last{words.at ? <span className="dk-quiet"> {past(Date.parse(words.at), now)}</span> : null}</h3><p className="dt-said">{words.text.trim().slice(0, 400)}</p></section> : null}
      {made && made.length > 0 ? <section><h3>What it made</h3><Outputs small all={made} data={data} onOpen={(e) => onPeek(e.id, e.kind)} /></section> : null}
      <p className="dt-acts">
        {task ? <button type="button" className="dk-btn dk-btn--main" onClick={() => onOpenTask(task.id)} data-testid="town-open">Open the task</button> : null}
        {sessionId && !task ? <button type="button" className="dk-btn dk-btn--main" onClick={() => onPeek(sessionId, 'work_session')} data-testid="town-open">Open the session</button> : null}
      </p>
    </div>
  );
}

/** The helpers that work inside one session, each with its last step. */
function Helpers({ reads, sessionId }: { reads: WorkReads; sessionId: string }) {
  const helpers = useWork(reads.inside, sessionId, reads.onStep).data?.helpers;
  if (!helpers || helpers.length === 0) return null;
  return <section><h3>Helpers inside</h3><ul className="dt-helpers">{helpers.map((one) => <li key={one.key}><strong>{one.name ?? 'A helper'}</strong> <span className="dk-quiet">{one.step?.words ?? 'Working'}</span></li>)}</ul></section>;
}
