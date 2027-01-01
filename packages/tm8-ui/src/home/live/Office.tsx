/**
 * THE OFFICE: the 3D floor, and over it in HTML everybody who is there, so that each
 * can be reached with the keyboard, read out and opened. A few say at a time what
 * they do; the others say it when they are pointed at.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useBotFinish } from '../../bots/finish-store';
import { subscribeStyle } from '../../theme/style-store';
import type { Crew, Person } from './crew';
import type { OfficeScene, Plan, Seat, Spot } from './office-scene';

const TALK_MS = 7_000;
/** So many of the lines between two say what they are about. */
const NOTES = 1;
const BUBBLE = { w: 216, h: 74 };
/** Smaller than this, names would stand over each other. */
const NAMES_FROM = 36;
/** The least height of the floor. With a tall box the page grows, and the box does not cover the office. */
const FLOOR_MIN = 270;

const seatOf = ({ id, who, mood, helpers, look, fresh }: Person): Seat => ({ id, who, mood, helpers, look, fresh });
const planOf = (crew: Crew): Plan => ({
  rooms: crew.rooms.length > 0 ? crew.rooms.map(({ key, name, people, more }) => ({ key, name: more > 0 ? `${name} +${more}` : name, seats: people.map(seatOf) })) : [{ key: 'free', name: 'Free desks', seats: [] }],
  corners: crew.corners.map(({ key, name, people }) => ({ key, name, seats: people.map(seatOf) })),
});

export function Office({ crew, small = false, onOpen, onNo3d }: { crew: Crew; /** In a card of its own, with nothing over it. */ small?: boolean; onOpen(person: Person): void; onNo3d(): void }) {
  const finish = useBotFinish();
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<OfficeScene | null>(null);
  const tags = useRef(new Map<string, HTMLElement>());
  const spots = useRef<ReadonlyMap<string, Spot>>(new Map());
  const [look, setLook] = useState(0);
  useEffect(() => { let on = true; const stop = subscribeStyle(() => requestAnimationFrame(() => { if (on) setLook((n) => n + 1); })); return () => { on = false; stop(); }; }, []);

  const people = useMemo(() => [...crew.rooms.flatMap((room) => room.people), ...crew.lounge], [crew]);
  const key = useMemo(() => JSON.stringify(planOf(crew)), [crew]);
  const latest = useRef({ key, onNo3d });
  latest.current = { key, onNo3d };

  const [talking, setTalking] = useState<readonly string[]>([]);
  const turn = useRef(0);
  const settled = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(settled.current), []);
  const choose = useCallback(() => {
    const box = host.current;
    if (!box || spots.current.size === 0) return;
    const placed = (from: Iterable<Element>) => [...from].map((one) => {
      const [a, b] = [one.getBoundingClientRect(), box.getBoundingClientRect()];
      return { l: a.left - b.left, r: a.right - b.left, t: a.top - b.top, b: a.bottom - b.top };
    });
    const taken = placed(box.closest('.lv')?.querySelectorAll('[data-over-office]') ?? []);
    /* Who started and who talks is said there already. Only a question goes before it. */
    const labels = placed(box.parentElement?.querySelectorAll('.of-on[data-label], .of-note > span') ?? []);
    const now = order.current, from = turn.current % Math.max(1, now.rest.length);
    const next: string[] = [];
    for (const id of [...now.asks, ...now.rest.slice(from), ...now.rest.slice(0, from)]) {
      const at = spots.current.get(id);
      if (!at || next.length >= Math.max(2, Math.round(box.clientWidth / 300))) continue;
      const me = { l: at.x - BUBBLE.w / 2, r: at.x + BUBBLE.w / 2, t: at.y - BUBBLE.h, b: at.y };
      if (me.l < 4 || me.r > box.clientWidth - 4 || me.t < 4 || [...taken, ...(now.asks.includes(id) ? [] : labels)].some((one) => me.l < one.r + 6 && me.r > one.l - 6 && me.t < one.b + 6 && me.b > one.t - 6)) continue;
      /* It may hide one other, and not a crowd. */
      const hides = [...spots.current].filter(([other, { x, y, foot }]) => other !== id && x > me.l && x < me.r && y + foot > me.t * 2 && (y + foot) / 2 < me.b).length;
      if (hides > 1 && !now.asks.includes(id)) continue;
      taken.push(me);
      next.push(id);
    }
    setTalking((had) => (had.join() === next.join() ? had : next));
  }, []);
  const order = useRef<{ asks: string[]; rest: string[] }>({ asks: [], rest: [] });
  order.current = { asks: people.filter(({ mood }) => mood === 'ask').map(({ id }) => id), rest: [...people].filter(({ mood }) => mood === 'work' || mood === 'start').sort((a, b) => b.at - a.at).map(({ id }) => id) };
  const who = `${order.current.asks.join()}|${[...order.current.rest].sort().join()}`;
  useEffect(() => { const soon = setTimeout(choose, 900); const again = setInterval(() => { turn.current += 1; choose(); }, TALK_MS); return () => { clearTimeout(soon); clearInterval(again); }; }, [choose, who]);

  /* A line goes from head to head, in an arc over who stands between. */
  const lines = useRef(new Map<string, { path: SVGPathElement | null; note: HTMLElement | null }>());
  const links = useRef(crew.links);
  links.current = crew.links;
  const line = (id: string) => { const had = lines.current.get(id) ?? { path: null, note: null }; lines.current.set(id, had); return had; };
  const put = useCallback(() => {
    for (const { key: id, a, b } of links.current) {
      const from = spots.current.get(a), to = spots.current.get(b), drawn = lines.current.get(id);
      for (const one of [drawn?.path, drawn?.note]) if (one) one.style.visibility = from && to ? 'visible' : 'hidden';
      if (!from || !to || !drawn) continue;
      const [x1, y1, x2, y2] = [from.x, from.y + (from.foot - from.y) * 0.3, to.x, to.y + (to.foot - to.y) * 0.3];
      const top = Math.min(y1, y2) - Math.min(90, 26 + Math.hypot(x2 - x1, y2 - y1) * 0.22);
      drawn.path?.setAttribute('d', `M${x1.toFixed(1)} ${y1.toFixed(1)} Q${((x1 + x2) / 2).toFixed(1)} ${top.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`);
      if (drawn.note) drawn.note.style.transform = `translate(${((x1 + x2) / 2).toFixed(1)}px, ${((y1 + 2 * top + y2) / 4).toFixed(1)}px)`;
    }
    for (const [id, tag] of tags.current) {
      const at = spots.current.get(id);
      tag.style.visibility = at ? 'visible' : 'hidden';
      if (at) { tag.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`; tag.style.setProperty('--high', `${(at.foot - at.y).toFixed(1)}px`); }
    }
  }, []);
  /* Somebody new has a place before there is a tag to put there. */
  useLayoutEffect(put);

  useEffect(() => {
    const box = host.current;
    if (!box) return undefined;
    let gone = false, watch: ResizeObserver | null = null;
    void import('./office-scene').then(({ openOffice }) => {
      if (gone) return;
      const opened = openOffice(box, {
        still: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, small, finish,
        onPlaced: (next, unit) => {
          spots.current = next;
          /* Who spoke may stand somewhere else now, so who speaks is chosen again when everybody has arrived. */
          clearTimeout(settled.current);
          settled.current = setTimeout(choose, 220);
          box.parentElement?.style.setProperty('--unit', `${unit.toFixed(1)}px`);
          box.parentElement?.toggleAttribute('data-names', unit >= NAMES_FROM);
          put();
        },
      });
      scene.current = opened;
      opened.set(JSON.parse(latest.current.key) as Plan);
      const page = box.closest<HTMLElement>('.lv'), edges = [...(page?.querySelectorAll<HTMLElement>('[data-edge]') ?? [])];
      const fit = () => {
        if (!box.clientWidth || !box.clientHeight) return;
        if (small) { opened.resize(box.clientWidth, box.clientHeight, { top: 46, right: 4, bottom: 4, left: 4 }); return; }
        /* The floor is drawn in what is left: the box under it can be one line or a whole form. */
        const all = box.getBoundingClientRect(), insets = { top: 20, right: 14, bottom: 20, left: 14 };
        for (const one of edges) {
          const r = one.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (one.dataset.edge === 'top') insets.top = r.bottom - all.top + 44;
          else if (one.dataset.edge === 'bottom') insets.bottom = all.bottom - r.top + 26;
          else if (getComputedStyle(one).getPropertyValue('--beside').trim() === '1') insets.right = all.right - r.left + 10;
        }
        page?.style.setProperty('--head', `${Math.round(insets.top - 44)}px`);
        page?.style.setProperty('--foot', `${Math.round(insets.bottom - 16)}px`);
        page?.style.setProperty('--need', `${Math.round(insets.top + insets.bottom + FLOOR_MIN)}px`);
        opened.resize(box.clientWidth, box.clientHeight, insets);
      };
      watch = new ResizeObserver(fit);
      watch.observe(box);
      edges.forEach((one) => watch!.observe(one));
      fit();
    }).catch(() => { if (!gone) latest.current.onNo3d(); });
    return () => { gone = true; watch?.disconnect(); scene.current?.dispose(); scene.current = null; };
  }, [finish, look, put, small, choose]);
  useEffect(() => { scene.current?.set(JSON.parse(key) as Plan); }, [key]);

  return (
    <div className="of" data-testid="home-office">
      <div className="of-floor" ref={host} aria-hidden="true" />
      {small ? null : (
        <>
          <svg className="of-links" aria-hidden="true">
            {crew.links.map(({ key: id, kind }) => (
              <g key={id} data-kind={kind}>
                <path id={`of-${id}`} ref={(path) => { line(id).path = path; }} />
                <circle r="4.5"><animateMotion dur={kind === 'start' ? '1.5s' : '2.4s'} repeatCount="indefinite" keyPoints={kind === 'start' ? '0;1' : '0;1;0'} keyTimes={kind === 'start' ? '0;1' : '0;0.5;1'} calcMode="linear"><mpath href={`#of-${id}`} /></animateMotion></circle>
              </g>
            ))}
          </svg>
          {crew.links.filter(({ kind, words }) => kind === 'talk' && words).slice(0, NOTES).map(({ key: id, words }) => ( <p key={id} className="of-note" data-label=""  ref={(note) => { line(id).note = note; }}><span>{words}</span></p>))}
        </>
      )}
      <ul className="of-people" aria-label="Everybody in the office">
        {people.map((one) => (
          <li key={one.id} ref={(tag) => { if (tag) tags.current.set(one.id, tag); else tags.current.delete(one.id); }} className="of-one" data-mood={one.mood} data-fresh={one.fresh || undefined} data-says={talking.includes(one.id) || undefined}>
            <button type="button" className="of-hit" onClick={() => onOpen(one)} aria-label={`${one.name}. ${one.words}`}>
              {one.fresh ? <span className="of-on" data-new="" data-label=""><i /><span>{one.by ? `Started by ${one.by}` : 'Just started'}</span></span> : one.mood === 'work' ? <span className="of-on"><i /><i /><i /></span> : null}
              <span className="of-says">
                <strong>{one.name}</strong>
                <span className="of-says__words">{one.words}</span>
                <span className="of-says__more">{[one.about, one.by ? `started by ${one.by}` : '', one.when, one.helpers > 0 ? `${one.helpers} ${one.helpers === 1 ? 'helper' : 'helpers'}` : ''].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="of-name">{one.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
