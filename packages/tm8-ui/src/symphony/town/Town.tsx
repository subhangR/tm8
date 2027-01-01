/**
 * THE SPACES AS TOWNS, each on an island of its own in one sea: the one the person is in, and every other one where something
 * goes on. Every task stands in the place where it is being worked on, with the agents at their desks. Who asks
 * for the person has a purple mark over it. A press shows what something is, how far it is and what happens right now, and
 * from there its task opens. In 3D or flat, as the person likes.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BoardSession, EntityId, SpaceId } from '@tm8/contract';
import { past } from '../../agents-board/agents';
import { useWork, type WorkReads } from '../../agents-board/reads';
import { modelWords } from '../../bots/resolve';
import { browserStorage } from '../../data/browser-store';
import { useNow } from '../../kit/time';
import { useLastWords } from '../../transcript/last-words';
import type { GateData } from '../../views/useGateData';
import { readOutputs, useKept } from '../outputs';
import { Icon, IconButton, Outputs } from '../parts';
import { RobotOf } from '../Robot';
import type { SpaceTasks } from '../space-tasks';
import { FarSpace, useLaunchers, type IsleOf } from './FarSpace';
import { Desks } from './Desks';
import { KIND, type Kind } from './kinds';
import { PLACE, percent, standsIn, teamOf, townOf, type Town as TheTown, type TownAgent, type TownPlace, type TownSpot } from './model';
import { Progress } from './Progress';
import type { IsleFacts } from './sea';
import { TaskList } from './TaskList';
import { openScene, type Mode, type TownScene } from './scene';
import './town.css';

const MODE_KEY = 'tm8.symphony.town.v1';
const TASKS_KEY = 'tm8.symphony.town.tasks.v1';
/** The list of tasks stands beside the map until the person closes it. */
const keptTasks = (): boolean => { try { return browserStorage()?.getItem(TASKS_KEY) !== '0'; } catch { return true; } };
const QUIET_KEY = 'tm8.symphony.town.quiet.v1';
const keptQuiet = (): boolean => { try { return browserStorage()?.getItem(QUIET_KEY) === '1'; } catch { return false; } };
const keptMode = (): Mode => { try { return browserStorage()?.getItem(MODE_KEY) === '2d' ? '2d' : '3d'; } catch { return '3d'; } };
/** Up to this width what was picked lies below and not beside (`town.css`). */
const NARROW = 620;

/** More names than these do not fit over the map, and are in a list. */
const NAMES = 5;

/** What is open beside the map: a list, or one thing that was picked. */
type Beside = { list: 'tasks' | 'working' | 'needs' | 'desks' } | { kind: Kind } | { list: TownPlace; isle: string } | { picked: string } | null;

export interface TownProps {
  data: GateData;
  here: SpaceTasks;
  sessions: readonly BoardSession[];
  reads: WorkReads;
  spaceName: string;
  onOpenTask(id: EntityId, spaceId: SpaceId): void;
  /** Shows something in a dialog, over the town. */
  onPeek(id: EntityId, kind: string | undefined, spaceId: SpaceId): void;
  onNew(): void;
}

export function Town({ data, here, sessions, reads, spaceName, onOpenTask, onPeek, onNew }: TownProps) {
  const now = useNow();
  const steps = useWork(reads.doing, null, reads.onStep).data;
  const spaceId = data.spaceId as SpaceId;
  const launchedBy = useLaunchers(data.seam, spaceId, sessions);
  const before = useRef<TheTown | null>(null);
  const town = useMemo(() => { before.current = townOf({ tasks: here.tasks, sessions, doing: steps, launchedBy, now, before: before.current }); return before.current; }, [here.tasks, sessions, steps, launchedBy, now]);
  const { teammates } = data.launch;
  const { ready } = here;
  /* The other Spaces read themselves, and say what stands on their islands. */
  const [away, setAway] = useState<ReadonlyMap<string, IsleOf>>(new Map());
  const onIsle = useCallback((id: SpaceId, isle: IsleOf | null) => setAway((was) => { const next = new Map(was); if (isle) next.set(id, isle); else next.delete(id); return next; }), []);
  /* Where nothing goes on there is no island, until the person wants those too. */
  const [active, setActive] = useState<ReadonlyMap<string, boolean>>(new Map());
  const onActive = useCallback((id: SpaceId, is: boolean) => setActive((was) => (was.get(id) === is ? was : new Map(was).set(id, is))), []);
  const [quiet, setQuiet] = useState(keptQuiet);
  const still = data.spaces.filter(({ id }) => id !== spaceId && active.get(id) === false).length;
  const turnQuiet = () => { setQuiet(!quiet); scene.current?.home(); try { browserStorage()?.setItem(QUIET_KEY, quiet ? '0' : '1'); } catch { /* Private mode: it lasts as long as the page. */ } };
  const isles = useMemo<IsleOf[]>(() => [...(ready ? [{ spaceId, name: spaceName, town, mates: teammates, here }] : []), ...data.spaces.flatMap(({ id }) => (id !== spaceId && away.has(id) ? [away.get(id)!] : []))], [ready, spaceId, spaceName, town, teammates, here, data.spaces, away]);
  const several = isles.length > 1;
  const [beside, setBeside] = useState<Beside>(null);
  /* On a narrow screen the list would lie over the map, so it waits for its button there. */
  const [tasksOpen, setTasksOpen] = useState(false);
  const openTasks = useCallback((open: boolean) => { setTasksOpen(open); setBeside(open ? { list: 'tasks' } : null); try { browserStorage()?.setItem(TASKS_KEY, open ? '1' : '0'); } catch { /* Private mode: it lasts as long as the page. */ } }, []);
  /** What lay over the list of tasks is closed, and that is there again. */
  const back = useCallback(() => setBeside(tasksOpen ? { list: 'tasks' } : null), [tasksOpen]);
  const goBack = useRef(back);
  goBack.current = back;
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
      scene.current = openScene(box, { onPick: (id) => { if (id) setBeside({ picked: id }); else goBack.current(); }, onPlace: (place, isle) => setBeside({ list: place, isle }) }, { still: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false });
    } catch { return undefined; /* No canvas here. The lists say the same. */ }
    if (keptMode() === '3d') void turnTo('3d', false);
    return () => { scene.current?.dispose(); scene.current = null; };
  }, [turnTo]);
  useEffect(() => { if (isles.length > 0) scene.current?.show(isles.map(({ spaceId: id, name, town: one, mates }): IsleFacts => ({ id, name, town: one, mates }))); }, [isles]);

  const chosen = beside && 'picked' in beside ? beside.picked : null;
  useEffect(() => { scene.current?.mark(chosen); }, [chosen]);
  const show = useCallback((id: string) => setBeside({ picked: id }), []);
  /* What lies beside the map covers a part of it. What was picked is brought into the rest. */
  useEffect(() => { if ((cover.current?.clientWidth ?? 0) > NARROW && keptTasks()) { setTasksOpen(true); setBeside({ list: 'tasks' }); } }, []);
  const shape = !beside ? 'none' : 'list' in beside ? beside.list : 'kind' in beside ? beside.kind : 'one';
  const cover = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const side = cover.current?.querySelector<HTMLElement>('.dt-side'), wide = (cover.current?.clientWidth ?? 0) > NARROW;
    scene.current?.cover({ right: side && wide ? side.offsetWidth + 12 : 0, bottom: side && !wide ? side.offsetHeight + 8 : 0 });
    if (chosen) scene.current?.go(chosen);
  }, [shape, chosen]);
  const list = beside && 'list' in beside ? beside.list : null, isTasks = list === 'tasks';
  useEffect(() => {
    if (!beside) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('.dk-dialog')) { if (isTasks) openTasks(false); else back(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [beside, isTasks, back, openTasks]);

  const working = isles.flatMap((isle) => [...isle.town.agents.values()].map((one): Line => ({ key: one.id, isle, spot: isle.town.spots.get(one.spot)!, agent: one })));
  const standing = (isle: IsleOf, all: readonly TownSpot[]): Line[] => all.map((one) => ({ key: one.id, isle, spot: one, agent: isle.town.agents.get(one.agents[0] ?? '') ?? null }));
  const needs = isles.flatMap((isle) => standing(isle, [...isle.town.spots.values()].filter((spot) => spot.asks)));
  const kind = beside && 'kind' in beside ? beside.kind : null;
  const ofKind = (one: Kind): Line[] => isles.flatMap((isle) => standing(isle, [...isle.town.spots.values()].filter((spot) => spot.kind === one && spot.place !== 'done')));
  const on = chosen ? isles.find((isle) => isle.town.agents.has(chosen) || isle.town.spots.has(chosen)) ?? null : null;
  const agent = chosen && on ? on.town.agents.get(chosen) ?? on.town.agents.get(on.town.spots.get(chosen)?.agents[0] ?? '') ?? null : null;
  const spot = chosen && on ? on.town.spots.get(chosen) ?? (agent ? on.town.spots.get(agent.spot) ?? null : null) : null;
  const place = beside && 'isle' in beside ? { name: beside.list, isle: isles.find((isle) => isle.spaceId === beside.isle) ?? null } : null;

  return (
    <div ref={cover} className="dt" data-testid="symphony-town">
      <div ref={host} className="dt-map" role="img" aria-label={`${several ? `${isles.length} Spaces, each as a town` : `${spaceName} as a town`}. ${working.length} working, ${needs.length} waiting for you. The same is in the lists above it.`} />
      <header className="dt-top">
        {several ? <h1 className="dk-sr">Town</h1> : <h1>{spaceName}</h1>}
        {isles.length > NAMES ? (
          <select className="dt-chip dt-pickisle" aria-label="Go to a Space" value="" onChange={(event) => { back(); scene.current?.home(event.target.value || undefined); }} data-testid="town-isle-pick">
            <option value="">{isles.length} Spaces</option>
            {isles.map((isle) => <option key={isle.spaceId} value={isle.spaceId}>{isle.name}</option>)}
          </select>
        ) : several ? <div className="dt-isles" role="group" aria-label="Go to a Space">{isles.map((isle) => <button key={isle.spaceId} type="button" onClick={() => { back(); scene.current?.home(isle.spaceId); }} data-testid="town-isle" data-space={isle.spaceId}>{isle.name}</button>)}</div> : null}
        <button type="button" className="dt-chip" aria-pressed={list === 'working'} onClick={() => (list === 'working' ? back() : setBeside({ list: 'working' }))} data-testid="town-working"><strong>{working.length}</strong> working</button>
        {needs.length > 0 ? <button type="button" className="dt-chip" data-asks="" aria-pressed={list === 'needs'} onClick={() => (list === 'needs' ? back() : setBeside({ list: 'needs' }))} data-testid="town-needs"><strong>{needs.length}</strong> {needs.length === 1 ? 'needs' : 'need'} you</button> : null}
        {still > 0 ? <button type="button" className="dt-chip dt-chip--quiet" aria-pressed={quiet} title="Spaces where nothing went on for a day" onClick={turnQuiet} data-testid="town-quiet">{quiet ? `Hide ${still} quiet` : `${still} quiet ${still === 1 ? 'Space' : 'Spaces'}`}</button> : null}
        <span className="dk-gap" />
        <button type="button" className="dt-chip" onClick={onNew}><Icon art="plus" size={14} />New task</button>
        <button type="button" className="dt-chip" aria-pressed={isTasks} onClick={() => openTasks(!isTasks)} data-testid="town-tasks"><Icon art="details" size={14} />Tasks</button>
      </header>
      {!ready ? <p className="dt-told" role="status">{here.failed ? 'The tasks could not be read.' : 'Reading the tasks.'}</p> : told ? <p className="dt-told" role="status">{told}</p> : null}
      <div className="dt-tools">
        <div className="dt-switch" role="group" aria-label="How it is drawn">{(['3d', '2d'] as const).map((one) => <button key={one} type="button" aria-pressed={mode === one} onClick={() => void turnTo(one)} data-testid={`town-${one}`}>{one.toUpperCase()}</button>)}</div>
        <IconButton art="plus" label="Closer" onPress={() => scene.current?.zoom(1.4)} />
        <IconButton art="minus" label="Further away" onPress={() => scene.current?.zoom(1 / 1.4)} />
        <IconButton art="whole" label={several ? 'All islands' : 'The whole town'} onPress={() => { back(); scene.current?.home(); }} />
        <IconButton art="ask" label="What the desks mean" onPress={() => (list === 'desks' ? back() : setBeside({ list: 'desks' }))} tag="town-desks" />
      </div>
      {isTasks ? (
        <Beside title="Tasks" says={null} onClose={() => openTasks(false)}><TaskList isles={isles} data={data} onPick={show} onPeek={onPeek} /></Beside>
      ) : list === 'desks' ? (
        <Beside title="Desks" says="The robot is who works. What stands on the desk is the kind of work." onClose={back}><Desks count={(one) => ofKind(one).length} onPick={(one) => setBeside({ kind: one })} /></Beside>
      ) : kind ? (
        <Beside title={KIND[kind].name} says={`${KIND[kind].thing} on the desk.`} onClose={() => setBeside({ list: 'desks' })}><Rows named={several} all={ofKind(kind)} none="Nothing of this kind at the moment." onPick={show} /></Beside>
      ) : list ? (
        <Beside title={place ? PLACE[place.name].name : list === 'working' ? 'Working' : 'Needs you'} says={place ? [several ? `In ${place.isle?.name ?? 'a Space that went quiet'}.` : '', PLACE[place.name].says].filter(Boolean).join(' ') : null} onClose={back}>
          {place ? <Rows all={place.isle ? standing(place.isle, standsIn(place.isle.town, place.name)) : []} none={place.name === 'docs' ? null : 'Nothing is here.'} onPick={show} />
            : <Rows named={several} all={list === 'working' ? working : needs} none={list === 'working' ? 'Nobody works at the moment.' : 'Nothing waits for you.'} onPick={show} />}
          {place?.name === 'docs' && place.isle ? <Shelf key={place.isle.spaceId} data={data} spaceId={place.isle.spaceId} onPeek={onPeek} /> : null}
        </Beside>
      ) : spot && on ? (
        <Beside title={spot.title} says={null} onClose={back}>
          <Look key={spot.id + (agent?.id ?? '')} data={data} isle={on} named={several} spot={spot} agent={agent} reads={reads} now={now} onPick={show} onOpenTask={onOpenTask} onPeek={onPeek} />
        </Beside>
      ) : null}
      {data.spaces.map(({ id, name }) => (id === spaceId ? null : <FarSpace key={id} data={data} spaceId={id} name={name} now={now} quiet={quiet} onIsle={onIsle} onActive={onActive} />))}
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

interface Line { key: string; isle: IsleOf; spot: TownSpot; agent: TownAgent | null }

/** `named`: each says in which Space it is. */
function Rows({ all, none, named = false, onPick }: { all: readonly Line[]; none: string | null; named?: boolean; onPick(id: string): void }) {
  const [limit, setLimit] = useState(40);
  if (all.length === 0) return none ? <p className="dk-quiet">{none}</p> : null;
  const sorted = [...all].sort((a, b) => Number(b.spot.asks) - Number(a.spot.asks) || Number(b.agent !== null) - Number(a.agent !== null));
  return (
    <>
      <ul className="dt-rows">
        {sorted.slice(0, limit).map(({ key, isle, spot, agent }) => (
          <li key={key}>
            <button type="button" onClick={() => onPick(key)} data-testid="town-row">
              <RobotOf session={agent?.session ?? spot.task?.session ?? null} size={22} />
              <span className="dt-rows__words">
                <span className="dk-row__title">{spot.title}</span>
                <span className="dk-quiet dk-row__title" data-asks={spot.asks || undefined}>{[named ? isle.name : null, agent ? isle.town.nicks.get(agent.id) : null, agent ? agent.now : spot.task?.word].filter(Boolean).join(' · ')}</span>
                {spot.far && spot.task?.group !== 'done' ? <span className="dt-far"><Progress far={spot.far} /><span>{percent(spot.far)}%</span></span> : null}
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
function Shelf({ data, spaceId, onPeek }: Pick<TownProps, 'data' | 'onPeek'> & { spaceId: SpaceId }) {
  const { seam } = data;
  const read = useCallback(() => seam.query({ spaceId, kinds: ['doc', 'artifact'], sort: 'activityAt_desc', limit: 50 }).then((r) => r.page.items), [seam, spaceId]);
  const all = useKept(seam, read, '');
  if (!all) return <p className="dk-quiet" role="status">Reading.</p>;
  return all.length === 0 ? <p className="dk-quiet">No docs yet.</p> : <Outputs small all={all} data={data} onOpen={(e) => onPeek(e.id, e.kind, spaceId)} />;
}

/** One task, or a session without one: how far, what now, with whom, what it made and what was said last. */
function Look({ data, isle, named, spot, agent, reads, now, onPick, onOpenTask, onPeek }: Pick<TownProps, 'data' | 'reads' | 'onOpenTask' | 'onPeek'> & { isle: IsleOf; named: boolean; spot: TownSpot; agent: TownAgent | null; now: number; onPick(id: string): void }) {
  const { seam } = data, { town, spaceId } = isle, { task, far } = spot;
  const session = agent?.session ?? task?.session ?? null, sessionId = (session?.id ?? null) as EntityId | null, taskId = task?.id ?? null;
  const team = agent ? teamOf(town, agent.id) : null, lead = agent?.lead ? town.agents.get(agent.lead) : null;
  const started = agent ? [...town.agents.values()].filter((one) => one.lead === agent.id) : [];
  const read = useCallback(() => (taskId ? readOutputs(seam, spaceId, taskId, sessionId) : Promise.resolve([])), [seam, spaceId, taskId, sessionId]);
  const made = useKept(seam, read, [taskId, sessionId].filter(Boolean).join(' '));
  const { words } = useLastWords(seam, sessionId, agent !== null);
  const nick = agent ? town.nicks.get(agent.id) : undefined;
  return (
    <div className="dt-look">
      {session ? (
        <p className="dt-who"><RobotOf session={session} size={48} /><span><strong>{nick ?? session.teammate?.title ?? 'A session'}</strong><span className="dk-quiet">{[nick ? session.teammate?.title : null, modelWords(session.model)].filter(Boolean).join(', ')}</span></span></p>
      ) : null}
      <dl>
        {named ? <div><dt>Space</dt><dd>{isle.name}</dd></div> : null}
        <div data-asks={spot.asks || undefined}><dt>State</dt><dd>{task?.word ?? (agent?.mood === 'asks' ? 'Asks you' : agent?.mood === 'quiet' ? 'Quiet' : 'Working')}</dd></div>
        {spot.kind !== 'other' ? <div><dt>Work</dt><dd>{KIND[spot.kind].name}</dd></div> : null}
        {agent ? <div><dt>Now</dt><dd>{agent.now}</dd></div> : null}
        {far ? <div><dt>Done</dt><dd className="dt-far"><Progress far={far} /><span>{percent(far)}%, {far.done} of {far.of} {far.what}</span></dd></div> : null}
      </dl>
      {lead ? <p>Started by <button type="button" className="dk-link" onClick={() => onPick(lead.id)}>{town.nicks.get(lead.id) ?? lead.name}</button></p> : null}
      {started.length > 0 && team ? (
        <section><h3>Its team</h3><ul className="dt-team">{started.map((one) => <li key={one.id}><button type="button" onClick={() => onPick(one.id)}><RobotOf session={one.session} size={22} /><span className="dk-row__title">{town.nicks.get(one.id) ?? one.name}</span><span className="dk-quiet dk-row__title">{one.now}</span></button></li>)}</ul></section>
      ) : null}
      {agent && agent.helpers > 0 ? <Helpers reads={reads} sessionId={agent.id} /> : null}
      {words ? <section><h3>Said last{words.at ? <span className="dk-quiet"> {past(Date.parse(words.at), now)}</span> : null}</h3><p className="dt-said">{words.text.trim().slice(0, 400)}</p></section> : null}
      {made && made.length > 0 ? <section><h3>What it made</h3><Outputs small all={made} data={data} onOpen={(e) => onPeek(e.id, e.kind, spaceId)} /></section> : null}
      <p className="dt-acts">
        {task ? <button type="button" className="dk-btn dk-btn--main" onClick={() => onOpenTask(task.id, spaceId)} data-testid="town-open">Open the task</button> : null}
        {sessionId && !task ? <button type="button" className="dk-btn dk-btn--main" onClick={() => onPeek(sessionId, 'work_session', spaceId)} data-testid="town-open">Open the session</button> : null}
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
