/** WHAT THE DESKS MEAN: one line for each kind of work, with its desk as the map draws it and how many of them there are now. */
import { useEffect, useRef } from 'react';
import { drawings } from './drawings';
import { KIND, KINDS, type Kind } from './kinds';
import { paintOf } from './paint';

export function Desks({ count, onPick }: { count(kind: Kind): number; onPick(kind: Kind): void }) {
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const art = drawings(paintOf(box.current!));
    for (const canvas of box.current!.querySelectorAll('canvas')) {
      const to = canvas.getContext('2d');
      if (!to) return; /* No canvas here. The words say the same. */
      const from = art.desk(canvas.dataset.kind as Kind, true).canvas;
      canvas.width = from.width;
      canvas.height = from.height;
      to.drawImage(from, 0, 0);
    }
  }, []);
  return (
    <ul ref={box} className="dt-desks">
      {KINDS.map((kind) => (
        <li key={kind}><button type="button" onClick={() => onPick(kind)} data-testid="town-desk"><canvas aria-hidden="true" data-kind={kind} /><span><strong>{KIND[kind].name}</strong><span className="dk-quiet">{KIND[kind].thing}</span></span><em>{count(kind)}</em></button></li>
      ))}
    </ul>
  );
}
