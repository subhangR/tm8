/**
 * THE TOWN ON THE SCREEN: a view of the land, the camera over it, what is under the pointer, and the names that lie on it. It
 * runs by itself once it is open. The page around it tells it what the town is, and hears what was pressed.
 */
import { subscribeBotFinish } from '../../bots/finish-store';
import { FRESH_MAX } from './extras';
import { PLACE, PLACES, standsIn, type TownPlace } from './model';
import { paintOf } from './paint';
import { TASK_STATE, restWords } from './status';
import { openFlatView } from './flat-view';
import { Sea, type Isle, type IsleFacts } from './sea';
import { STRAIGHT, type Camera, type Marks, type TownView } from './view';

export type Mode = '2d' | '3d';
export interface SceneDoors {
  /** An agent, a desk or a tree was pressed, or nothing. */
  onPick(id: string | null): void;
  onPlace(place: TownPlace, isle: string): void;
  /** The platform with what is new, or the clock. */
  onCamp(what: 'new' | 'clock', isle: string): void;
}
export interface TownScene {
  /** The islands, the one of the Space the person is in first. */
  show(isles: readonly IsleFacts[]): void;
  mark(id: string | null): void;
  /** Brings something into sight. */
  go(id: string): void;
  /** False: this browser cannot draw it, and the view stays as it was. */
  setMode(mode: Mode): Promise<boolean>;
  /** All of the sea, or one island. */
  home(isle?: string): void;
  zoom(by: number): void;
  /** How much of the edges the page covers, in pixels. */
  cover(edges: Partial<Record<'top' | 'right' | 'bottom', number>>): void;
  dispose(): void;
}

const NEAREST = 46;
/** From further away an island is one thing to press, with its name over it. */
const FAR = 3.6;
const cut = (words: string, max: number): string => (words.length > max ? `${words.slice(0, max - 1).trimEnd()}…` : words);

interface Tag { el: HTMLElement; said: string; w: number; h: number; x: number; y: number; frame: number }

export function openScene(host: HTMLElement, doors: SceneDoors, { still }: { still: boolean }): TownScene {
  const sea = new Sea(Math.min(1.7, Math.max(.4, (host.clientWidth || 1) / (host.clientHeight || 1)))), { isles } = sea, camera: Camera = { x: 0, z: 0, zoom: 6, ...STRAIGHT }, goal = { x: 0, z: 0, zoom: 6, on: false }, marks: Marks = { over: null, picked: null, place: null, isle: null };
  const covered = { top: 30, right: 0, bottom: 0 }, tags = document.createElement('div');
  tags.className = 'dt-tags';
  tags.setAttribute('aria-hidden', 'true');
  let paint = paintOf(host), view: TownView = openFlatView(host, isles, camera, paint), W = host.clientWidth || 1, H = host.clientHeight || 1, whole = true, ready = false, closed = false;
  host.append(tags);

  /* ------------------------------------------------------------ the camera */
  const nearest = (zoom: number): number => Math.min(NEAREST, Math.max(Math.min(3, (W / (sea.box.x1 - sea.box.x0)) * .7), zoom));
  const jump = () => { camera.x = goal.x; camera.z = goal.z; camera.zoom = goal.zoom; goal.on = false; };
  const flat = (): number => (view.flat ? .86 : Math.sin(camera.tilt));
  /** Puts a point in the middle of what the page leaves free. */
  const fly = (x: number, z: number, zoom: number) => {
    goal.zoom = nearest(zoom);
    const turn = view.flat ? 0 : camera.turn, c = Math.cos(turn), s = Math.sin(turn), right = covered.right / 2 / goal.zoom, down = (covered.bottom - covered.top) / 2 / goal.zoom / flat();
    goal.x = x + right * c + down * s;
    goal.z = z - right * s + down * c;
    goal.on = true;
    if (still) jump();
  };
  const home = (at?: 'once', isle?: string) => {
    const one = isle === undefined ? null : sea.boxOf(isle);
    whole = one === null;
    if (!view.flat) Object.assign(camera, STRAIGHT);
    const { x0, x1, z0, z1 } = one ?? sea.box;
    /* In 3D the near shore is larger than the middle. */
    fly((x0 + x1) / 2, (z0 + z1) / 2, (view.flat ? 1 : .94) * Math.min(20, (W - covered.right) / (x1 - x0 + 1), (H - covered.top - covered.bottom) / (z1 - z0 + 1) / flat()));
    if (at === 'once') jump();
  };
  const zoomAt = (px: number, py: number, by: number) => {
    const from = view.ground(px, py);
    camera.zoom = nearest(camera.zoom * by);
    const to = view.ground(px, py);
    camera.x += from[0] - to[0];
    camera.z += from[1] - to[1];
    goal.on = whole = false;
  };
  const go = (id: string) => {
    const at = sea.where(id);
    if (!at) return;
    whole = goal.on = false;
    const [x, y] = view.project(at.x, 1, at.z);
    if (camera.zoom > 10 && x > 60 && x < W - covered.right - 60 && y > covered.top + 60 && y < H - covered.bottom - 50) return;
    fly(at.x, at.z, Math.max(camera.zoom, 15));
  };

  /* ------------------------------------------------ what is under the pointer */
  const pick = (px: number, py: number): { id: string } | { camp: 'new' | 'clock'; isle: string } | { place: TownPlace; isle: string } | { place: null; isle: string } | null => {
    const on = view.ground(px, py), under = sea.isleAt(...on);
    if (isles.length > 1 && camera.zoom < FAR) return under ? { place: null, isle: under.id } : null;
    let best: string | null = null, near = Infinity;
    const test = (id: string, x: number, height: number, z: number, r: number, least: number, weight: number) => {
      const at = view.project(x, height, z), d = Math.hypot(at[0] - px, at[1] - py) / Math.max(least, r * camera.zoom);
      if (d < 1 && d * weight < near) { near = d * weight; best = id; }
    };
    if (camera.zoom > 4.5) {
      for (const { land, x: ox, z: oz } of isles) {
        for (const [id, walker] of land.walkers) if (!walker.gone) test(id, walker.x + ox, 1.6 * walker.size, walker.z + oz, 1.3 * walker.size, 11, .5);
        /* A mailbox belongs to its coordinator, and a robot that broke off to its desk. */
        for (const team of land.town?.teams ?? []) { const box = land.mailboxAt(team.head); if (box) test(team.head, box[0] + ox, 1.2, box[1] + oz, .9, 9, .6); }
        for (const { x, z, spot } of land.desks()) test(spot.id, x + ox, .8, z + oz, spot.place === 'done' ? 1 : 1.6, 8, 1);
      }
    }
    if (best) return { id: best };
    if (!under) return null;
    const x = on[0] - under.x, z = on[1] - under.z, [fx, fz] = under.land.platform(), [cx, cz] = under.land.clockAt(), clock = view.project(cx + under.x, 2, cz + under.z);
    if (under.land.pile.length > 0 && Math.abs(x - fx) < 3.5 && Math.abs(z - fz) < 2.4) return { camp: 'new', isle: under.id };
    if (under.land.clock && Math.hypot(clock[0] - px, clock[1] - py) < Math.max(10, 1.8 * camera.zoom)) return { camp: 'clock', isle: under.id };
    const team = camera.zoom > 4.5 ? under.land.teamAt(x, z) : null, place = under.land.placeAt(x, z);
    return team ? { id: team } : place ? { place, isle: under.id } : null;
  };
  const pointers = new Map<number, { x: number; y: number }>();
  let moved = 0, turning = false, pinch: { far: number; x: number; y: number } | null = null;
  /* The app is drawn a little larger than its pixels, so a place on the screen is asked for as a share of the box. */
  const spot = (event: MouseEvent): { x: number; y: number } => { const box = host.getBoundingClientRect(); return { x: ((event.clientX - box.left) / (box.width || 1)) * W, y: ((event.clientY - box.top) / (box.height || 1)) * H }; };
  const onDown = (event: PointerEvent) => {
    try { host.setPointerCapture(event.pointerId); } catch { /* It is gone already. */ }
    pointers.set(event.pointerId, spot(event));
    if (pointers.size === 1) { moved = 0; turning = event.button === 2 || event.shiftKey; }
    pinch = null;
  };
  const onMove = (event: PointerEvent) => {
    const had = pointers.get(event.pointerId), at = spot(event);
    if (!had) {
      const on = event.pointerType === 'touch' ? null : pick(at.x, at.y);
      marks.over = on && 'id' in on ? on.id : null;
      marks.place = on && 'place' in on ? on.place : null;
      marks.isle = on && 'isle' in on ? on.isle : null;
      host.classList.toggle('dt-on', on !== null);
      return;
    }
    const dx = at.x - had.x, dy = at.y - had.y;
    had.x = at.x;
    had.y = at.y;
    moved += Math.abs(dx) + Math.abs(dy);
    if (moved < 5) return;
    goal.on = whole = false;
    if (pointers.size === 1) { if (turning && view.turn) view.turn(dx, dy); else view.drag(dx, dy); return; }
    const [a, b] = [...pointers.values()] as [typeof at, typeof at], far = Math.hypot(a.x - b.x, a.y - b.y), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
    if (pinch) { zoomAt(x, y, far / (pinch.far || 1)); view.drag(x - pinch.x, y - pinch.y); }
    pinch = { far, x, y };
  };
  const onUp = (event: PointerEvent) => {
    const had = pointers.delete(event.pointerId);
    pinch = null;
    if (pointers.size > 0 || !had || event.type !== 'pointerup' || moved >= 6 || turning) return;
    const at = spot(event), on = pick(at.x, at.y);
    if (!on) doors.onPick(null); else if ('id' in on) doors.onPick(on.id); else if ('camp' in on) doors.onCamp(on.camp, on.isle); else if (on.place !== null) doors.onPlace(on.place, on.isle); else home(undefined, on.isle);
  };
  const onLeave = () => { marks.over = marks.place = marks.isle = null; };
  const onWheel = (event: WheelEvent) => { event.preventDefault(); const { x, y } = spot(event), by = event.deltaY * (event.deltaMode ? 18 : 1); zoomAt(x, y, Math.exp(-Math.max(-120, Math.min(120, by)) * (event.ctrlKey ? .01 : .0022))); };
  const onMenu = (event: MouseEvent) => event.preventDefault();
  const listeners = [['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp], ['pointerleave', onLeave], ['contextmenu', onMenu]] as const;
  for (const [type, hear] of listeners) host.addEventListener(type, hear as EventListener);
  host.addEventListener('wheel', onWheel, { passive: false });

  /* -------------------------------------------------- the names on the land */
  const named = new Map<string, Tag>();
  let frame = 0;
  /** `words` are the lines of the tag. `bar` is how far something is, in percent. */
  const tag = (key: string, kind: string, words: { title?: string; count?: number | string; note?: string; bar?: number }, x: number, y: number): Tag => {
    let one = named.get(key);
    if (!one) { one = { el: document.createElement('div'), said: '', w: 0, h: 0, x: 0, y: 0, frame: 0 }; tags.append(one.el); named.set(key, one); }
    const said = `${kind}|${JSON.stringify(words)}`;
    if (one.said !== said) {
      one.said = said;
      one.el.className = `dt-tag dt-tag--${kind}`;
      one.el.replaceChildren();
      const line = (name: string, text: string) => { const el = document.createElement(name); el.textContent = text; one!.el.append(el); return el; };
      if (words.title) line('span', words.title);
      if (words.count !== undefined) line('em', String(words.count));
      if (words.bar !== undefined) { const bar = line('i', ''), full = document.createElement('i'); full.style.width = `${words.bar}%`; bar.append(full); }
      if (words.note) line('small', words.note);
      one.w = one.el.offsetWidth;
      one.h = one.el.offsetHeight;
    }
    one.frame = frame;
    one.x = x - one.w / 2;
    one.y = y;
    return one;
  };
  const name = () => {
    frame += 1;
    const z = camera.zoom, taken: Tag[] = [], far = isles.length > 1 && z < FAR;
    /* The first one to ask for a piece of the screen has it. */
    const place = (one: Tag, always = false) => {
      const off = one.x > W || one.x + one.w < 0 || one.y > H || one.y + one.h < 0;
      const hidden = off || (!always && taken.some((t) => one.x < t.x + t.w + 2 && one.x + one.w + 2 > t.x && one.y < t.y + t.h + 2 && one.y + one.h + 2 > t.y));
      one.el.style.visibility = hidden ? 'hidden' : '';
      if (hidden) return;
      one.el.style.transform = `translate(${Math.round(one.x)}px,${Math.round(one.y)}px)`;
      taken.push(one);
    };
    /* Each island says whose it is, over its far shore. From far away that is all it says. */
    if (isles.length > 1) for (const isle of isles) {
      const { land: { town, box }, x: ox, z: oz } = isle;
      if (!town) continue;
      const [x, y] = view.project(ox + (box.x0 + box.x1) / 2, 0, oz + box.z0 + 3), asks = [...town.spots.values()].filter((spot) => spot.asks).length;
      const one = tag(`isle ${isle.id}`, asks > 0 ? 'isle dt-tag--waits' : 'isle', { title: cut(isle.name, W < 500 ? 16 : 28), note: [town.agents.size > 0 ? `${town.agents.size} working` : '', asks > 0 ? `${asks} ${asks === 1 ? 'needs' : 'need'} you` : ''].filter(Boolean).join(', ') }, x, y);
      one.y -= one.h;
      /* Its name stays whole at the edge, as long as the island is in sight. */
      if (x > 0 && x < W) one.x = Math.max(4, Math.min(W - one.w - 4, one.x));
      place(one, true);
    }
    if (!far) for (const isle of isles) nameIsle(isle, place);
    for (const [key, one] of named) if (one.frame !== frame) { one.el.remove(); named.delete(key); }
  };
  const nameIsle = ({ id: isle, land, x: ox, z: oz }: Isle, place: (one: Tag, always?: boolean) => void) => {
    const { town } = land, z = camera.zoom, sel = marks.picked;
    if (!town) return;
    const over = (height: number, x: number, at: number) => view.project(x + ox, height, at + oz);
    for (const [id, walker] of land.walkers) if (walker.agent.mood === 'asks' && !walker.gone) {
      const [x, y] = over(4.9 * walker.size, walker.x, walker.z), one = tag(`asks ${id}`, 'asks', z > 15 ? { title: '?', note: walker.agent.asksYou ? 'Needs you' : walker.agent.word } : { title: '?' }, x, y);
      one.y -= one.h;
      place(one, true);
    }
    for (const spot of town.spots.values()) if (spot.asks && spot.agents.length === 0 && z > 4.5) {
      const at = land.spotAt(spot.id);
      if (!at) continue;
      const [x, y] = over(1.6, at[0], at[1]), one = tag(`asks ${spot.id}`, 'asks', { title: '?' }, x, y);
      one.y -= one.h;
      place(one, true);
    }
    for (const one of PLACES) {
      const c = land.centres[one], [x, y] = over(0, c.x, c.z + c.r - .4), count = one === 'docs' && town.made > 0 ? town.made : standsIn(town, one).length, plate = tag(`place ${isle} ${one}`, z < 5 ? 'place dt-tag--small' : 'place', { title: PLACE[one].name, ...(count ? { count } : {}) }, x, y);
      plate.y -= plate.h / 2;
      place(plate, true);
    }
    if (z >= 6) { const [x, y] = over(0, 0, land.camp - .3), one = tag(`camp ${isle}`, 'camp', { title: 'Camp', ...(land.free ? { note: `${land.free} free` } : {}) }, x, y); one.y -= one.h * .7; place(one); }
    const fresh = land.extras.fresh.length;
    if (fresh > 0 && z >= 4.5) { const [fx, fz] = land.platform(), [x, y] = over(0, fx, fz + 2.1); place(tag(`new ${isle}`, z < 9 ? 'new dt-tag--small' : 'new', { title: 'New for you', count: fresh >= FRESH_MAX ? `${FRESH_MAX - 1}+` : fresh }, x, y)); }
    if (land.post && z >= 6) { const [px, pz] = land.postAt(), [x, y] = over(0, px, pz + 1.7); place(tag(`post ${isle}`, z < 9 ? 'new dt-tag--small' : 'new', { title: 'Post office' }, x, y)); }
    if (z >= 5) for (const team of town.teams) { const round = land.roundAt(team.head); if (!round) continue; const [x, y] = over(0, round.x, round.z + round.r - .2), one = tag(`team ${team.head}`, 'team', { title: team.nick, count: team.kids.length + 1, ...(team.todo > 0 && z > 9 ? { note: `${team.todo} not started` } : {}) }, x, y); one.y -= one.h / 2; place(one); }

    /* Under a desk: who or what, how far, and from close by what is going on. */
    const close = z >= 13, jobs: { first: number; draw(): void }[] = [];
    for (const { x, z: at, spot, team } of land.desks()) {
      const on = spot.id === sel || spot.agents.includes(sel ?? '') || spot.id === marks.over || spot.agents.includes(marks.over ?? '');
      if (!on && (!close || (team ? z < 18 : spot.place === 'done' && z < 24))) continue;
      const agent = town.agents.get(spot.agents[0] ?? ''), nick = team && agent ? town.nicks.get(agent.id) : undefined;
      const words = { title: on ? cut(spot.title, 60) : nick ?? cut(spot.title, z > 22 ? 34 : 20), ...(spot.far && spot.place !== 'done' ? { bar: spot.far.percent } : {}), ...(agent && (on || z > (team ? 32 : 24)) ? { note: cut(nick && !on ? spot.title : [agent.now, on && spot.rest !== null ? restWords(spot.rest) : ''].filter(Boolean).join(', '), 60) } : on && spot.place !== 'done' ? { note: spot.broke?.word ?? TASK_STATE[spot.state].name } : {}) };
      const [px, py] = over(0, x, at + (spot.place === 'done' ? .5 : .75));
      if (px < -80 || px > W + 80 || py < 0 || py > H) continue;
      jobs.push({ first: on ? 0 : agent ? 1 : 2, draw: () => place(tag(`job ${spot.id}`, on ? 'job dt-tag--on' : 'job', words, px, py + 3), on) });
    }
    for (const { x, z: at, spot } of land.others()) {
      const agent = town.agents.get(spot.agents[0]!)!, on = [sel, marks.over].some((id) => id === spot.id || id === agent.id);
      if (!on && !close) continue;
      const [px, py] = over(0, x, at + (spot.seat === 'post' ? 2.5 : .5));
      if (px < -80 || px > W + 80 || py < 0 || py > H) continue;
      jobs.push({ first: on ? 0 : 1, draw: () => place(tag(`job ${spot.id}`, on ? 'job dt-tag--on' : 'job', { title: cut(agent.name, on ? 60 : 20), ...(on || z > 24 ? { note: cut(agent.now, 60) } : {}) }, px, py + 3), on) });
    }
    jobs.sort((a, b) => a.first - b.first);
    for (const job of jobs) job.draw();
    /* Where many rest, their names would lie over the heads of those in front, until one is close enough. */
    if (z >= (land.resting.length > 8 ? 20 : 13)) for (const { mate, x, z: at } of land.resting) { const [px, py] = over(0, x, at + .3); place(tag(`mate ${mate.id}`, 'mate', { title: cut(mate.name, 16) }, px, py + 2)); }
  };

  /* -------------------------------------------------------------- the clock */
  let last = 0, handle = 0;
  const tick = (now: number) => {
    handle = requestAnimationFrame(tick);
    const seconds = Math.min(.1, (now - last) / 1000 || 0);
    last = now;
    if (!ready || W < 2 || H < 2) return;
    for (const { land } of isles) { if (still) land.arrive(); else land.step(seconds); }
    if (goal.on) {
      const k = 1 - Math.exp(-seconds * 5.5);
      camera.x += (goal.x - camera.x) * k;
      camera.z += (goal.z - camera.z) * k;
      camera.zoom *= (goal.zoom / camera.zoom) ** k;
      if (Math.abs(goal.x - camera.x) + Math.abs(goal.z - camera.z) < .02 && Math.abs(goal.zoom / camera.zoom - 1) < .002) goal.on = false;
    }
    view.render(still ? 0 : seconds, marks);
    name();
  };
  const fit = () => { W = host.clientWidth || 1; H = host.clientHeight || 1; view.resize(W, H); if (whole && ready) home('once'); };
  const size = new ResizeObserver(fit);
  size.observe(host);
  const repaint = () => { paint = paintOf(host); view.paint(paint); }, theme = new MutationObserver(repaint), unheard = subscribeBotFinish(repaint);
  for (let at: Element | null = host; at; at = at.parentElement) theme.observe(at, { attributes: true, attributeFilter: ['data-theme', 'data-tm8-foundation'] });
  view.resize(W, H);
  handle = requestAnimationFrame(tick);

  return {
    show(all) {
      const { shape } = sea;
      sea.settle(all);
      if (marks.over && !sea.where(marks.over)) marks.over = null;
      if (!ready) { ready = true; home('once'); } else if (whole && sea.shape !== shape) home();
    },
    mark(id) { marks.picked = id; },
    go,
    async setMode(mode) {
      if ((mode === '2d') === view.flat) return true;
      try {
        const open = mode === '2d' ? openFlatView : (await import('./deep-view')).openDeepView;
        if (closed) return false;
        const next = open(host, isles, camera, paint);
        view.dispose();
        view = next;
        host.append(tags);
        Object.assign(camera, STRAIGHT);
        view.resize(W, H);
        if (whole && ready) home('once');
        return true;
      } catch { return false; }
    },
    home: (isle) => home(undefined, isle),
    zoom: (by) => zoomAt((W - covered.right) / 2, H / 2, by),
    cover(edges) { Object.assign(covered, edges); if (whole && ready) home(); },
    dispose() {
      closed = true;
      cancelAnimationFrame(handle);
      size.disconnect();
      theme.disconnect();
      unheard();
      for (const [type, hear] of listeners) host.removeEventListener(type, hear as EventListener);
      host.removeEventListener('wheel', onWheel);
      view.dispose();
      tags.remove();
    },
  };
}
