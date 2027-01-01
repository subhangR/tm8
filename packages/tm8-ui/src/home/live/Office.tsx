/**
 * THE OFFICE: the 3D floor, and over it in HTML everybody who is there, so that each
 * can be reached with the keyboard, read out and opened. A few say at a time what
 * they do; the others say it when they are pointed at.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useBotFinish } from '../../bots/finish-store';
import { subscribeStyle } from '../../theme/style-store';
import type { Crew, Person, Talk } from './crew';
import type { OfficeScene, Plan, Seat, Spot } from './office-scene';

const TALK_MS = 7_000;
const NOTE = { w: 250, h: 62 };
const BUBBLE = { w: 216, h: 74 };
/** Smaller than this, names would stand over each other. */
const NAMES_FROM = 36;
/** The least height of the floor. With a tall box the page grows, and the box does not cover the office. */
const FLOOR_MIN = 270;

const toneOf = (n: number | undefined): CSSProperties | undefined => (n ? { '--tone': `var(--pn-office-talk-${n})` } as CSSProperties : undefined);
const otherOf = ({ a, b }: Talk, one: Person): Person => (a.id === one.id ? b : a);
const seatOf = ({ id, who, mood, helpers, look, fresh }: Person): Seat => ({ id, who, mood, helpers, look, fresh });
const planOf = (crew: Crew): Plan => ({
  rooms: crew.rooms.length > 0 ? crew.rooms.map(({ key, name, people, more }) => ({ key, name: more > 0 ? `${name} +${more}` : name, seats: people.map(seatOf) })) : [{ key: 'free', name: 'Free desks', seats: [] }],
  corners: crew.corners.map(({ key, name, people }) => ({ key, name, seats: people.map(seatOf) })),
});

export function Office({ crew, focus = null, small = false, onHold, onOpen, onNo3d }: { crew: Crew; /** The conversation that is in front. Only that one says what it is about. */ focus?: string | null; onHold?(key: string | null): void; /** In a card of its own, with nothing over it. */ small?: boolean; onOpen(person: Person): void; onNo3d(): void }) {
  const finish = useBotFinish();
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<OfficeScene | null>(null);
  const tags = useRef(new Map<string, HTMLElement>()), nums = useRef(new Map<string, HTMLElement>());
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
    const labels = placed(box.parentElement?.querySelectorAll('.of-on[data-label]') ?? []);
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
  const talksOf = useMemo(() => { const by = new Map<string, Talk[]>(); for (const talk of crew.talks) for (const { id } of [talk.a, talk.b]) by.set(id, [...(by.get(id) ?? []), talk]); return by; }, [crew]);
  const spoken = crew.talks.find(({ key: id }) => id === focus), talks = crew.talks.length > 0;
  const order = useRef<{ asks: string[]; rest: string[] }>({ asks: [], rest: [] });
  order.current = { asks: people.filter(({ mood }) => mood === 'ask').map(({ id }) => id), /* While some of them talk, that is what is said. */ rest: talks ? [] : [...people].filter(({ mood }) => mood === 'work' || mood === 'start').sort((a, b) => b.at - a.at).map(({ id }) => id) };
  const who = `${order.current.asks.join()}|${[...order.current.rest].sort().join()}`;
  useEffect(() => { const soon = setTimeout(choose, 900); const again = setInterval(() => { turn.current += 1; choose(); }, TALK_MS); return () => { clearTimeout(soon); clearInterval(again); }; }, [choose, who]);

  /* A line goes from head to head, in an arc over who stands between. */
  const lines = useRef(new Map<string, { path: SVGPathElement | null }>()), note = useRef<HTMLParagraphElement>(null), room = useRef({ right: 0, top: 0 });
  const links = useRef({ all: crew.links, focus });
  links.current = { all: crew.links, focus };
  const line = (id: string) => { const had = lines.current.get(id) ?? { path: null }; lines.current.set(id, had); return had; };
  const put = useCallback(() => {
    links.current.all.forEach(({ key: id, a, b }, n) => {
      const from = spots.current.get(a), to = spots.current.get(b), drawn = lines.current.get(id);
      for (const one of [drawn?.path, id === links.current.focus ? note.current : null]) if (one) one.style.visibility = from && to ? 'visible' : 'hidden';
      if (!from || !to || !drawn) return;
      const [x1, y1, x2, y2] = [from.x, from.y + (from.foot - from.y) * 0.3, to.x, to.y + (to.foot - to.y) * 0.3];
      const top = Math.min(y1, y2) - Math.min(90, 26 + Math.hypot(x2 - x1, y2 - y1) * 0.22) - n % 3 * 14;
      drawn.path?.setAttribute('d', `M${x1.toFixed(1)} ${y1.toFixed(1)} Q${((x1 + x2) / 2).toFixed(1)} ${top.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`);
      if (id !== links.current.focus || !note.current) return;
      /* Over the heads of both, and never under the page's edge or what stands beside the floor. */
      const half = NOTE.w / 2 + 10, wide = (host.current?.clientWidth ?? 0) - room.current.right;
      const x = Math.max(half, Math.min(wide - half, (x1 + x2) / 2)), y = Math.max(room.current.top + NOTE.h, Math.min((y1 + 2 * top + y2) / 4, from.y - 30, to.y - 30));
      note.current.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    });
    for (const [id, tag] of nums.current) {
      const at = spots.current.get(id);
      tag.style.visibility = at ? 'visible' : 'hidden';
      if (at) tag.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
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
        room.current = { right: insets.right, top: insets.top - 36 };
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
    <div className="of" data-testid="home-office" data-talk={talks || undefined}>
      <div className="of-floor" ref={host} aria-hidden="true" />
      {small ? null : (
        <>
          <svg className="of-links" aria-hidden="true">
            {crew.links.map(({ key: id, kind }) => (
              <g key={id} data-kind={kind} data-on={id === focus || undefined} style={toneOf(crew.talks.find(({ key: one }) => one === id)?.n)}>
                <path id={`of-${id}`} ref={(path) => { line(id).path = path; }} />
                <circle r="4.5"><animateMotion dur={kind === 'start' ? '1.5s' : '2.4s'} repeatCount="indefinite" keyPoints={kind === 'start' ? '0;1' : '0;1;0'} keyTimes={kind === 'start' ? '0;1' : '0;0.5;1'} calcMode="linear"><mpath href={`#of-${id}`} /></animateMotion></circle>
              </g>
            ))}
          </svg>
          {spoken ? <p key={spoken.key} className="of-note" style={toneOf(spoken.n)} ref={note}><span><strong><b>{spoken.n}</b>{spoken.a.called} and {spoken.b.called}</strong><span>{spoken.words || 'They wrote to each other'}</span></span></p> : null}
        </>
      )}
      <ul className="of-people" aria-label="Everybody in the office">
        {people.map((one) => { const said = talksOf.get(one.id) ?? []; return (
          <li key={one.id} ref={(tag) => { if (tag) tags.current.set(one.id, tag); else tags.current.delete(one.id); }} className="of-one" data-mood={one.mood} data-fresh={one.fresh || undefined} data-says={talking.includes(one.id) || undefined} data-talks={said.length > 0 || undefined} data-in={said.some(({ key: id }) => id === focus) || undefined} style={toneOf((said.find(({ key: id }) => id === focus) ?? said[0])?.n)}>
            <button type="button" className="of-hit" onClick={() => onOpen(one)} {...(said[0] && onHold ? { onMouseEnter: () => onHold((said.find(({ key: id }) => id === focus) ?? said[0]!).key), onFocus: () => onHold(said[0]!.key), onMouseLeave: () => onHold(null), onBlur: () => onHold(null) } : {})} aria-label={[`${one.name}. ${one.words}`, ...said.map((talk) => `Talks with ${otherOf(talk, one).called}`)].join('. ')}>
              {said.length > 0 ? null : one.fresh ? <span className="of-on" data-new="" data-label=""><i /><span>{one.by ? `Started by ${one.by}` : 'Just started'}</span></span> : one.mood === 'work' && !talks ? <span className="of-on"><i /><i /><i /></span> : null}
              <span className="of-says">
                <strong>{one.name}</strong>
                <span className="of-says__words">{one.words}</span>
                {said.map((talk) => <span key={talk.key} className="of-says__talk" style={toneOf(talk.n)}><b>{talk.n}</b><span>With {otherOf(talk, one).called}: {talk.words || 'they wrote to each other'}</span></span>)}
                <span className="of-says__more">{[one.about, one.by ? `started by ${one.by}` : '', one.when, one.helpers > 0 ? `${one.helpers} ${one.helpers === 1 ? 'helper' : 'helpers'}` : ''].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="of-name">{said.length > 0 ? one.called : one.name}</span>
            </button>
          </li>
        ); })}
      </ul>
      {/* Over everybody, so that no name hides a number. Whoever reads with their ears has it in the button. */}
      {[...talksOf].map(([id, said]) => (
        <span key={id} className="of-nums" aria-hidden="true" ref={(tag) => { if (tag) nums.current.set(id, tag); else nums.current.delete(id); }}>
          <span>{said.map(({ key: one, n }) => <b key={one} data-on={one === focus || undefined} style={toneOf(n)}>{n}</b>)}</span>
        </span>
      ))}
    </div>
  );
}
