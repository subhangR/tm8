/**
 * THE FLAT BOT. Same parts as the 3D model, drawn as SVG.
 *
 * TWO DETAILS. `small` is the head alone with a heavier line, for the 15–32px
 * avatars, where rings would be a smudge: the job and the company still read at 20.
 * `full` adds the neck rings (tier) and the lit ring (effort), and needs 48px.
 */
import { memo, useId } from 'react';
import { EYES, familyOf, jobOf, sideOf, topOf, underOf, type BotPart, type Point } from './characters';
import { useBotFinish, type BotFinish } from './finish-store';
import { COMPANY, type BotCompany, type BotEffort, type BotTier } from './resolve';

const n = (value: number) => +(value * 100).toFixed(1);
const closed = (pts: readonly Point[]) => `M${pts.map(([x, y]) => `${n(x)} ${n(-y)}`).join('L')}Z`;
const paint = (name: string) => `var(--pn-bot-${name})`;
/** Glossy bots are inked; clay ones have no ink, only a darker rim of the part's own colour. */
const edgeOf = (glossy: boolean) => (name: string) => (glossy ? paint('outline') : `color-mix(in oklab, ${paint(name)} 72%, black)`);
type Edge = ReturnType<typeof edgeOf>;
const DEG = 180 / Math.PI;

/** A rod, with its bends rounded when it has a bend. */
function rod(pts: readonly Point[], bend = 0): string {
  const at = ([x, y]: Point) => `${n(x)} ${n(-y)}`;
  if (!bend || pts.length < 3) return `M${pts.map(at).join('L')}`;
  const toward = (p: Point, q: Point): Point => {
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]), k = Math.min(bend, length / 2) / length;
    return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
  };
  const bends = pts.slice(1, -1).map((p, i) => `L${at(toward(p, pts[i]!))}Q${at(p)} ${at(toward(p, pts[i + 2]!))}`);
  return `M${at(pts[0]!)}${bends.join('')}L${at(pts[pts.length - 1]!)}`;
}

function Part({ part: p, width: w, edge }: { part: BotPart; width: number; edge: Edge }) {
  const line = { fill: paint(p.c), stroke: edge(p.c), strokeWidth: w, strokeLinejoin: 'round' as const };
  /* Marks printed on something (a screen, a dot) have no outline of their own. */
  const printed = { fill: paint(p.c) };
  switch (p.k) {
    case 'B':
      return <rect x={n(p.x - p.w / 2)} y={n(-p.y - p.h / 2)} width={n(p.w)} height={n(p.h)} rx={n(Math.min(p.rad ?? .04, p.w / 2, p.h / 2))}
        transform={p.r ? `rotate(${(-p.r * DEG).toFixed(1)} ${n(p.x)} ${n(-p.y)})` : undefined} {...(p.d < .07 ? printed : line)} />;
    case 'Y':
      return p.rt === undefined
        ? <rect x={n(p.x - p.r)} y={n(-p.y - p.h / 2)} width={n(2 * p.r)} height={n(p.h)} rx={n(Math.min(.06, p.h / 2, p.r))} {...line} />
        : <path d={closed([[p.x - p.r, p.y - p.h / 2], [p.x + p.r, p.y - p.h / 2], [p.x + p.rt, p.y + p.h / 2], [p.x - p.rt, p.y + p.h / 2]])} {...line} />;
    case 'D':
      return <circle cx={n(p.x)} cy={n(-p.y)} r={n(p.r)} {...(p.r < .13 ? printed : line)} />;
    case 'S': {
      const ry = p.r * (p.sy ?? 1);
      return p.half
        ? <path d={`M${n(p.x - p.r)} ${n(-p.y)}A${n(p.r)} ${n(ry)} 0 0 1 ${n(p.x + p.r)} ${n(-p.y)}Z`} {...line} />
        : <ellipse cx={n(p.x)} cy={n(-p.y)} rx={n(p.r)} ry={n(ry)} {...line} />;
    }
    case 'P': {
      const cx = p.pts.reduce((sum, q) => sum + q[0], 0) / p.pts.length, cy = p.pts.reduce((sum, q) => sum + q[1], 0) / p.pts.length;
      return <path d={closed(p.pts)} transform={p.r ? `rotate(${(-p.r * DEG).toFixed(1)} ${n(cx)} ${n(-cy)})` : undefined} {...(p.d < .07 ? printed : line)} />;
    }
    case 'T':
    case 'L': {
      let d: string;
      if (p.k === 'L') d = rod(p.pts, p.bend);
      else {
        const ry = p.r * (p.sy ?? 1);
        const at = (t: number) => `${n(p.x + p.r * Math.cos(t))} ${n(-p.y - ry * Math.sin(t))}`;
        d = p.a
          ? `M${at(p.a[0])}A${n(p.r)} ${n(ry)} 0 ${p.a[1] - p.a[0] > Math.PI ? 1 : 0} 0 ${at(p.a[1])}`
          : `M${n(p.x - p.r)} ${n(-p.y)}a${n(p.r)} ${n(ry)} 0 1 0 ${n(2 * p.r)} 0a${n(p.r)} ${n(ry)} 0 1 0 ${n(-2 * p.r)} 0Z`;
      }
      const rodLine = { d, fill: 'none', strokeLinejoin: 'round' as const, strokeLinecap: p.k === 'T' && p.a ? 'butt' as const : 'round' as const };
      return (
        <>
          {p.t >= .045 && p.c !== 'ink' ? <path {...rodLine} stroke={edge(p.c)} strokeWidth={n(p.t * 2) + w * 2} /> : null}
          <path {...rodLine} stroke={paint(p.c)} strokeWidth={n(p.t * 2)} />
        </>
      );
    }
  }
}

/** How high a part reaches above the base it stands on. */
function reachOf(p: BotPart): number {
  if (p.k === 'P' || p.k === 'L') return Math.max(...p.pts.map((q) => q[1])) + (p.k === 'L' ? p.t : 0);
  if (p.k === 'B' || p.k === 'Y') return p.y + p.h / 2;
  return p.y + p.r * (p.k === 'S' ? p.sy ?? 1 : 1) + (p.k === 'T' ? p.t : 0);
}

export const SCALE: Readonly<Record<BotTier, number>> = { 1: .84, 2: .92, 3: 1, 4: 1.07 };
const SHINE_X: Readonly<Record<string, number>> = { help: -.2, lead: -.34, check: -.36, make: -.3, data: -.34 };

export interface BotDrawingProps {
  job: string;
  company: BotCompany;
  tier?: BotTier;
  effort?: BotEffort;
  detail?: 'small' | 'full';
  finish?: BotFinish;
  className?: string;
}

/** Decorative by itself: whoever draws it says who it is. */
export const BotDrawing = memo(function BotDrawing({ job: jobId, company, tier = 2, effort = 0, detail = 'full', finish, className }: BotDrawingProps) {
  const clip = useId();
  const chosen = useBotFinish();
  const glossy = (finish ?? chosen) === 'toy';
  const edge = edgeOf(glossy);
  const job = jobOf(jobId) ?? jobOf('worker')!;
  const fam = familyOf(job.fam);
  const small = detail === 'small';
  const w = small ? 9 : 5;
  const [a, b, faceY] = fam.face;
  const crown = topOf(fam);
  const under = underOf(fam);
  const parts = job.parts.filter((p) => p.only !== 3).map((p, i) => ({ p, i })).sort((x, y) => (x.p.z ?? 0) - (y.p.z ?? 0) || x.i - y.i);
  const lift = job.head ? 0 : crown - .05 + (job.y ?? 0);
  const topper = (
    <g transform={`translate(0 ${n(-lift)})${job.rz ? ` rotate(${(-job.rz * DEG).toFixed(1)})` : ''}`}>
      {parts.map(({ p, i }) => <Part key={i} part={p} width={w * .8} edge={edge} />)}
    </g>
  );
  const eyeScale = small ? 1.35 : 1.12;
  const eye = (s: 1 | -1) => (
    <path d={closed(EYES[COMPANY[company].eye].map(([x, y]): Point => [s * (a * .46 + x * eyeScale), faceY + y * eyeScale]))} fill={paint(`${company}-glow`)} />
  );
  const side = sideOf(fam);
  const ear = (s: 1 | -1) => (
    <rect x={n(s * (side + .04) - .12)} y={n(-faceY - .22)} width={24} height={44} rx={10} fill={paint(`${company}-deep`)} stroke={edge(`${company}-deep`)} strokeWidth={w} />
  );
  const body = closed(fam.pts);

  let box = '-160 -252 320 462';
  if (small) {
    /* Head and topper fill the tile whatever their proportions. */
    const high = job.head ? 133 : n(lift + Math.max(0, ...parts.map(({ p }) => reachOf(p))));
    const height = high + n(under) + 24, side_ = Math.max(height, 262);
    box = [-side_ / 2, -high - 12 - (side_ - height) / 2, side_, side_].map((v) => +v.toFixed(1)).join(' ');
  }

  return (
    <svg className={className} viewBox={box} aria-hidden focusable="false" data-bot={job.id} data-bot-company={company} data-bot-tier={tier} data-bot-effort={effort}>
      {!small && effort > 0 ? Array.from({ length: 6 }, (_, i) => {
        const at = (k: number) => { const t = Math.PI - (i + k) * Math.PI / 6; return `${(118 * Math.cos(t)).toFixed(1)} ${(172 + 27 * Math.sin(t)).toFixed(1)}`; };
        const d = `M${at(.1)}A118 27 0 0 0 ${at(.9)}`;
        return (
          <g key={i} fill="none" strokeLinecap="round">
            <path d={d} stroke={edge(i < effort ? 'light' : 'light-off')} strokeWidth={19} />
            <path d={d} stroke={paint(i < effort ? 'light' : 'light-off')} strokeWidth={11} />
          </g>
        );
      }) : null}
      <g transform={small ? undefined : `translate(0 ${((1 - SCALE[tier]) * 60).toFixed(1)}) scale(${SCALE[tier]})`}>
        {small ? null : Array.from({ length: tier }, (_, k) => {
          const i = tier - 1 - k, half = .6 - i * .1;
          return <rect key={i} x={n(-half)} y={n(under + .06 + i * .155)} width={n(half * 2)} height={15} rx={7.5} fill={paint(tier === 4 ? 'ring-top' : `${company}-deep`)} stroke={edge(tier === 4 ? 'ring-top' : `${company}-deep`)} strokeWidth={w * .8} />;
        })}
        {job.head ? null : <>{ear(-1)}{ear(1)}</>}
        {job.front ? null : topper}
        <path d={body} fill={paint(company)} stroke={small ? edge(company) : undefined} strokeWidth={w} />
        {small ? null : (
          <>
            <clipPath id={clip}><path d={body} /></clipPath>
            <g clipPath={`url(#${clip})`}>
              <path d={body} fill={paint(`${company}-deep`)} fillOpacity={.45} />
              <path d={body} fill={paint(company)} transform="translate(-7 -13)" />
              {glossy ? (
                <rect x={n(SHINE_X[fam.id] ?? -.5) - 26} y={n(.15 - crown)} width={46} height={13} rx={6.5} fill="white" fillOpacity={.5}
                  transform={`rotate(${fam.id === 'help' ? -24 : -12} ${n(SHINE_X[fam.id] ?? -.5)} ${n(.2 - crown)})`} />
              ) : null}
            </g>
            <path d={body} fill="none" stroke={edge(company)} strokeWidth={w} />
          </>
        )}
        <rect x={n(-a)} y={n(-faceY - b)} width={n(2 * a)} height={n(2 * b)} rx={n(b * .86)} fill={paint('visor')} stroke={edge('visor')} strokeWidth={w * .6} />
        {!small && glossy ? (
          <path d={`M${n(-a * .72)} ${n(-faceY - b * .62)}Q${n(-a * .3)} ${n(-faceY - b * .84)} ${n(a * .1)} ${n(-faceY - b * .8)}`} fill="none" stroke="white" strokeOpacity={.22} strokeWidth={7} strokeLinecap="round" />
        ) : null}
        {eye(-1)}{eye(1)}
        {job.front ? topper : null}
      </g>
    </svg>
  );
});
