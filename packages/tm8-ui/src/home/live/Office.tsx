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
const BUBBLE = { w: 216, h: 74 };
/** Smaller than this, names would stand over each other. */
const NAMES_FROM = 36;

const seatOf = ({ id, who, mood, helpers, look }: Person): Seat => ({ id, who, mood, helpers, look });
const planOf = (crew: Crew): Plan => ({
  rooms: crew.rooms.length > 0 ? crew.rooms.map(({ key, name, people, more }) => ({ key, name: more > 0 ? `${name} +${more}` : name, seats: people.map(seatOf) })) : [{ key: 'free', name: 'Free desks', seats: [] }],
  lounge: crew.lounge.length > 0 ? { name: 'Lounge', seats: crew.lounge.map(seatOf) } : null,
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
  const choose = useCallback(() => {
    const box = host.current;
    if (!box || spots.current.size === 0) return;
    const taken = [...(box.parentElement?.querySelectorAll('[data-over-office]') ?? [])].map((one) => {
      const [a, b] = [one.getBoundingClientRect(), box.getBoundingClientRect()];
      return { l: a.left - b.left, r: a.right - b.left, t: a.top - b.top, b: a.bottom - b.top };
    });
    const now = order.current, from = turn.current % Math.max(1, now.rest.length);
    const next: string[] = [];
    for (const id of [...now.asks, ...now.rest.slice(from), ...now.rest.slice(0, from)]) {
      const at = spots.current.get(id);
      if (!at || next.length >= Math.max(2, Math.round(box.clientWidth / 300))) continue;
      const me = { l: at.x - BUBBLE.w / 2, r: at.x + BUBBLE.w / 2, t: at.y - BUBBLE.h, b: at.y };
      if (me.l < 4 || me.r > box.clientWidth - 4 || me.t < 4 || taken.some((one) => me.l < one.r + 6 && me.r > one.l - 6 && me.t < one.b + 6 && me.b > one.t - 6)) continue;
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

  const put = useCallback(() => {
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
          box.parentElement?.style.setProperty('--unit', `${unit.toFixed(1)}px`);
          box.parentElement?.toggleAttribute('data-names', unit >= NAMES_FROM);
          put();
        },
      });
      scene.current = opened;
      opened.set(JSON.parse(latest.current.key) as Plan);
      const fit = () => {
        if (!box.clientWidth || !box.clientHeight) return;
        if (small) { opened.resize(box.clientWidth, box.clientHeight, { top: 46, right: 4, bottom: 4, left: 4 }); return; }
        /* The floor makes room for the question beside it, or under it where the page is narrow. */
        const narrow = box.clientWidth < 700, asked = needs && needs.offsetHeight > 20 ? needs : null;
        opened.resize(box.clientWidth, box.clientHeight, {
          top: narrow ? asked ? asked.offsetTop + asked.offsetHeight + 40 : 130 : 40, right: !narrow && asked ? asked.offsetWidth * .62 : 14, bottom: narrow ? 190 : 150, left: 14,
        });
      };
      const needs = box.closest('.lv')?.querySelector<HTMLElement>('.lv-needs');
      watch = new ResizeObserver(fit);
      watch.observe(box);
      if (needs) watch.observe(needs);
      fit();
    }).catch(() => { if (!gone) latest.current.onNo3d(); });
    return () => { gone = true; watch?.disconnect(); scene.current?.dispose(); scene.current = null; };
  }, [finish, look, put, small]);
  useEffect(() => { scene.current?.set(JSON.parse(key) as Plan); }, [key]);

  return (
    <div className="of" data-testid="home-office">
      <div className="of-floor" ref={host} aria-hidden="true" />
      <ul className="of-people" aria-label="Everybody in the office">
        {people.map((one) => (
          <li key={one.id} ref={(tag) => { if (tag) tags.current.set(one.id, tag); else tags.current.delete(one.id); }} className="of-one" data-mood={one.mood} data-says={talking.includes(one.id) || undefined}>
            <button type="button" className="of-hit" onClick={() => onOpen(one)} aria-label={`${one.name}. ${one.words}`}>
              <span className="of-says">
                <strong>{one.name}</strong>
                <span className="of-says__words">{one.words}</span>
                <span className="of-says__more">{[one.about, one.when, one.helpers > 0 ? `${one.helpers} ${one.helpers === 1 ? 'helper' : 'helpers'}` : ''].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="of-name">{one.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
