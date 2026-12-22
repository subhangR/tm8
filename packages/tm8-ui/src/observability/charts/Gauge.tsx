/**
 * GAUGE: one reading against its limit, right now.
 * Use it only for a present value with a real ceiling: memory in use, load against cores.
 * The words under it say what the number is. With no reading it draws an empty dashed arc and says so.
 */
import { NOT_RECORDED, cx, hue, type Hue } from './core';

export interface GaugeProps {
  /** How much of the arc is filled, from 0 to 1. More than 1 fills it. `null`: there is no reading. */
  part: number | null;
  /** The reading: "52%", "8.9". With none, why there is none: "Not reported". Empty: "Not recorded". */
  big: string;
  /** What it is: "16.3 of 31.3 GB". */
  small: string;
  hue: Hue;
}

const SIZE = 132;
const R = SIZE / 2 - 9;
const START = Math.PI * 0.75;
const SWEEP = Math.PI * 1.5;

function arc(to: number): string {
  const c = SIZE / 2;
  const at = (t: number) => `${(c + R * Math.cos(t)).toFixed(2)} ${(c + R * Math.sin(t)).toFixed(2)}`;
  const sweep = SWEEP * to;
  return `M${at(START)}A${R} ${R} 0 ${sweep > Math.PI ? 1 : 0} 1 ${at(START + sweep)}`;
}

export function Gauge({ part, big, small, hue: h }: GaugeProps) {
  const why = big || NOT_RECORDED;
  const middle = { x: SIZE / 2, y: SIZE / 2 + 4, dy: '0.35em', textAnchor: 'middle' as const };
  return (
    <figure className="ob-gauge" role="img" aria-label={part === null ? `${small}: ${why.toLowerCase()}` : `${big} ${small}`}>
      <svg className="ob-svg" width={SIZE} height={SIZE - 18} viewBox={`0 0 ${SIZE} ${SIZE - 18}`} aria-hidden="true" focusable="false">
        <path className={cx('ob-gauge__track', part === null && 'is-void')} d={arc(1)} />
        {part !== null && <path className={cx('ob-gauge__value', hue(h))} d={arc(Math.max(0.012, Math.min(1, part)))} />}
        {part === null
          ? <text className="ob-l is-quiet" {...middle}>{why}</text>
          : <text className="ob-gauge__big" {...middle}>{big}</text>}
      </svg>
      <figcaption>{small}</figcaption>
    </figure>
  );
}
