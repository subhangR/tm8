/** WHAT THE THINGS ON THE MAP MEAN: each kind of work with its desk, and how many of them there are now. Below them what else can be seen. */
import { useEffect, useRef } from 'react';
import { drawings, type Drawings, type Picture } from './drawings';
import { KIND, KINDS, type Kind } from './kinds';
import { paintOf } from './paint';

const SIGNS: readonly (readonly [key: string, says: string, draw: (art: Drawings) => Picture])[] = [
  ['pale', 'A pale desk: the task is not started', (art) => art.desk('other', false)],
  ['lock', 'The task is blocked, or waits for another one', (art) => art.sign('lock')],
  ['bolt', 'The agent broke off, and nobody took its place', (art) => art.sign('bolt')],
  ['late', 'The task is late, or will be', (art) => art.sign('late')],
  ['checks', 'Its pull request is being checked', (art) => art.parcel('checks')],
  ['fix', 'Its pull request needs a fix', (art) => art.parcel('fix')],
  ['ready', 'Its pull request is ready to merge', (art) => art.parcel('ready')],
  ['mail', 'Letters a coordinator has not taken yet. The flag goes up after ten minutes', (art) => art.mailbox(3, true)],
  ['new', 'New docs, artifacts and pull requests, until you open them', (art) => art.thing('picture')],
  ['pack', 'The teammate remembers things', (art) => art.bag()],
  ['post', 'The post office. A dispatcher hands each task to a teammate there', (art) => art.rack(true)],
  ['stool', 'An advisor or the Helper, beside the one it advises', (art) => art.stool()],
  ['dream', 'The Dreamer tidies memories at this desk in the Library', (art) => art.desk('memories', true)],
  ['clock', 'Work that starts by itself. A red clock: a run failed', (art) => art.clock('on', 6)],
];
const DRAW: Readonly<Record<string, (art: Drawings) => Picture>> = { ...Object.fromEntries(KINDS.map((kind) => [kind, (art: Drawings) => art.desk(kind, true)])), ...Object.fromEntries(SIGNS.map(([key, , draw]) => [`sign ${key}`, draw])) };

export function Desks({ count, onPick }: { count(kind: Kind): number; onPick(kind: Kind): void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const art = drawings(paintOf(box.current!));
    for (const canvas of box.current!.querySelectorAll('canvas')) {
      const to = canvas.getContext('2d');
      if (!to) return; /* No canvas here. The words say the same. */
      const from = DRAW[canvas.dataset.draw!]!(art).canvas;
      canvas.width = from.width;
      canvas.height = from.height;
      to.drawImage(from, 0, 0);
    }
  }, []);
  return (
    <div ref={box}>
      <ul className="dt-desks">
        {KINDS.map((kind) => (
          <li key={kind}><button type="button" onClick={() => onPick(kind)} data-testid="town-desk"><canvas aria-hidden="true" data-draw={kind} /><span><strong>{KIND[kind].name}</strong><span className="dk-quiet">{KIND[kind].thing}</span></span><em>{count(kind)}</em></button></li>
        ))}
      </ul>
      <h3>Signs</h3>
      <ul className="dt-desks dt-desks--signs">{SIGNS.map(([key, says]) => <li key={key}><canvas aria-hidden="true" data-draw={`sign ${key}`} /><span>{says}</span></li>)}</ul>
    </div>
  );
}
