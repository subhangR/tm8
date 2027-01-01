/**
 * THE BOT CHARACTERS: 48 jobs in 8 head shapes, drawn from one list of parts.
 *
 * Both drawings read this file: `BotDrawing` (flat SVG) and `bot-model` (a real
 * three.js model), so a teammate is the same character in 2D and in 3D and a new
 * job is one entry here.
 *
 * Units: a head is about 2 wide and centred on 0,0; y goes up. The parts are what
 * sits ON the head, and their base is y = 0. Colours are names, never values: the
 * values are the `--pn-bot-*` tokens in `styles/canvas-extra.css`.
 *
 * HOW A BOT READS. Head shape: the kind of work. The thing on top: the job. Shell
 * colour and eyes: whose model it runs on (`resolve.ts`). Neck rings and size: the
 * model's tier. The lit ring: the effort. These are our own marks, not logos.
 */
export type Point = readonly [number, number];
export type Paint =
  | 'cream' | 'ink' | 'red' | 'yellow' | 'blue' | 'green' | 'pink' | 'wood' | 'steel'
  | 'glass' | 'gold' | 'shade' | 'sky' | 'mint' | 'leaf' | 'air';
export type FamilyId = 'lead' | 'build' | 'check' | 'data' | 'make' | 'ops' | 'words' | 'help';
export type EyeShape = 'pill' | 'round' | 'diamond' | 'slant' | 'smile' | 'half' | 'dash';

interface PartBase {
  c: Paint;
  /** Towards the viewer. */
  z?: number;
  /** Turn, in radians. */
  r?: number;
  /** Drawn in one of the two only: 2 = flat, 3 = model. */
  only?: 2 | 3;
}
/** One solid in 3D and one shape in 2D. */
export type BotPart =
  /** Box, centred. */
  | (PartBase & { k: 'B'; x: number; y: number; w: number; h: number; d: number; rad?: number; ry?: number })
  /** Upright cylinder, centred. `rt`: a different top radius. */
  | (Omit<PartBase, 'r'> & { k: 'Y'; x: number; y: number; r: number; h: number; rt?: number; sz?: number })
  /** Disc facing the viewer. */
  | (Omit<PartBase, 'r'> & { k: 'D'; x: number; y: number; r: number; t: number; alpha?: number })
  /** Ball, or a dome with `half`. */
  | (Omit<PartBase, 'r'> & { k: 'S'; x: number; y: number; r: number; sy?: number; sz?: number; half?: boolean })
  /** Ring facing the viewer. `a`: from and to, in radians. */
  | (Omit<PartBase, 'r'> & { k: 'T'; x: number; y: number; r: number; t: number; a?: readonly [number, number]; sy?: number })
  /** Rod through points. */
  | (PartBase & { k: 'L'; pts: readonly Point[]; t: number; bend?: number })
  /** Cut-out with a thickness. */
  | (PartBase & { k: 'P'; pts: readonly Point[]; d: number; alpha?: number });

export interface Family {
  id: FamilyId;
  name: string;
  shape: string;
  pts: readonly Point[];
  /** Half depth. */
  d: number;
  /** How boxy the shape is when puffed up. */
  p: number;
  /** Visor: half width, half height, y. */
  face: readonly [number, number, number];
}
export interface BotJob {
  fam: FamilyId;
  id: string;
  name: string;
  does: string;
  parts: readonly BotPart[];
  /** One of the teammates every space starts with. */
  house?: boolean;
  /** Worn over the head, so the flat drawing puts it in front. */
  front?: boolean;
  /** Worn round the head: placed from its centre, and it replaces the ears. */
  head?: boolean;
  /** Lift and tilt of everything on top. */
  y?: number;
  rz?: number;
}

/* ---- outlines ---- */
const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 24): Point[] => Array.from({ length: n + 1 }, (_, i): Point => { const a = a0 + (a1 - a0) * i / n; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
const sup = (a: number, b: number, n: number, k = 96): Point[] => Array.from({ length: k }, (_, i): Point => { const t = i / k * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t); return [a * Math.sign(c) * Math.abs(c) ** (2 / n), b * Math.sign(s) * Math.abs(s) ** (2 / n)]; });
/** A polygon with every corner rounded; r may be one number or one per corner. */
export function soft(pts: readonly Point[], r: number | readonly number[] = .06, n = 8): Point[] {
  const out: Point[] = [], N = pts.length;
  pts.forEach((p, i) => {
    const a = pts[(i + N - 1) % N]!, b = pts[(i + 1) % N]!, rr = typeof r === 'number' ? r : r[i]!;
    const da = Math.hypot(a[0] - p[0], a[1] - p[1]), db = Math.hypot(b[0] - p[0], b[1] - p[1]), d = Math.min(rr, da / 2, db / 2);
    const s = [p[0] + (a[0] - p[0]) / da * d, p[1] + (a[1] - p[1]) / da * d], e = [p[0] + (b[0] - p[0]) / db * d, p[1] + (b[1] - p[1]) / db * d];
    for (let k = 0; k <= n; k++) { const t = k / n, u = 1 - t; out.push([u * u * s[0] + 2 * u * t * p[0] + t * t * e[0], u * u * s[1] + 2 * u * t * p[1] + t * t * e[1]]); }
  });
  return out;
}
/** Straight edges get in-between points, so both drawings can measure the outline anywhere. */
const dense = (pts: readonly Point[]): Point[] => pts.flatMap((p, i) => {
  const q = pts[(i + 1) % pts.length]!, n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / .05));
  return Array.from({ length: n }, (_, k): Point => [p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]);
});
const poly = (n: number, R: number, rot = 0): Point[] => Array.from({ length: n }, (_, i): Point => { const a = rot + i / n * 2 * Math.PI; return [R * Math.cos(a), R * Math.sin(a)]; });

/* Family = head shape. d = half depth, p = how boxy the puff is, face = visor half width, half height, y. */
export const FAMILIES: readonly Family[] = [
  { id: 'lead', name: 'Run the crew', shape: 'arch', pts: dense(soft([[-1, -.86], [1, -.86], [1, .1], [.72, .82], [0, 1.02], [-.72, .82], [-1, .1]], [.38, .38, .5, .5, .8, .5, .5], 12)), d: .84, p: 2.8, face: [.7, .4, -.12] },
  { id: 'build', name: 'Build', shape: 'square', pts: dense(sup(1, .92, 5.5)), d: .84, p: 4, face: [.72, .42, -.02] },
  { id: 'check', name: 'Check', shape: 'ball', pts: dense(sup(1, 1, 2)), d: .95, p: 2.05, face: [.68, .41, 0] },
  { id: 'data', name: 'Data and structure', shape: 'hexagon', pts: dense(soft(poly(6, 1.12, 0), .3, 12)), d: .8, p: 3.4, face: [.68, .4, 0] },
  { id: 'make', name: 'Design and media', shape: 'leaf', pts: dense(soft([[-1, -.95], [1, -.95], [1, .95], [-1, .95]], [.3, 1, .3, 1], 16)), d: .84, p: 3, face: [.66, .4, 0] },
  { id: 'ops', name: 'Ship and run', shape: 'capsule', pts: dense(sup(1.2, .78, 3)), d: .78, p: 2.8, face: [.8, .37, 0] },
  { id: 'words', name: 'Words and growth', shape: 'speech bubble', pts: dense(soft([[-.5, -.8], [-.92, -1.14], [-1.02, -.5], [-1.02, .82], [1.02, .82], [1.02, -.8]], [.12, .1, .3, .42, .42, .42], 12)), d: .74, p: 3.6, face: [.72, .4, .06] },
  { id: 'help', name: 'Help and knowledge', shape: 'gumdrop', pts: dense(soft([[-1.24, -.88], [1.24, -.88], [.42, 1.06], [-.42, 1.06]], [.5, .5, .5, .5], 14)), d: .8, p: 2.7, face: [.62, .37, -.22] },
];

/* One eye, drawn round 0,0; the other is its mirror image. */
export const EYES: Readonly<Record<EyeShape, readonly Point[]>> = {
  pill: sup(.095, .2, 4, 40), round: sup(.155, .155, 2, 40), diamond: soft([[0, .22], [.165, 0], [0, -.22], [-.165, 0]], .05, 5),
  slant: sup(.08, .22, 4, 40).map(([x, y]): Point => [x * Math.cos(.6) + y * Math.sin(.6), -x * Math.sin(.6) + y * Math.cos(.6)]),
  smile: [...arc(0, -.1, .2, .24, 0, Math.PI, 20), ...arc(0, -.1, .1, .125, Math.PI, 0, 20)],
  dash: sup(.17, .06, 4, 40),
  half: soft([...arc(0, -.11, .19, .25, 0, Math.PI, 18)], .03, 2),
};

/* ---- topper parts. Each is one solid in 3D and one shape in 2D. ---- */
const B = (x: number, y: number, w: number, h: number, d: number, c: Paint, o: Partial<Extract<BotPart, { k: 'B' }>> = {}): BotPart => ({ k: 'B', x, y, w, h, d, c, ...o });      // box, centred
const Y = (x: number, y: number, r: number, h: number, c: Paint, o: Partial<Extract<BotPart, { k: 'Y' }>> = {}): BotPart => ({ k: 'Y', x, y, r, h, c, ...o });            // upright cylinder, centred; rt = top radius
const D = (x: number, y: number, r: number, t: number, c: Paint, o: Partial<Extract<BotPart, { k: 'D' }>> = {}): BotPart => ({ k: 'D', x, y, r, t, c, ...o });            // disc facing front
const S = (x: number, y: number, r: number, c: Paint, o: Partial<Extract<BotPart, { k: 'S' }>> = {}): BotPart => ({ k: 'S', x, y, r, c, ...o });                  // ball; sy, sz squash; half = dome
const T = (x: number, y: number, r: number, t: number, c: Paint, o: Partial<Extract<BotPart, { k: 'T' }>> = {}): BotPart => ({ k: 'T', x, y, r, t, c, ...o });            // ring facing front; a = [start, end]
const L = (pts: readonly Point[], t: number, c: Paint, o: Partial<Extract<BotPart, { k: 'L' }>> = {}): BotPart => ({ k: 'L', pts, t, c, ...o });                    // rod through points
const P = (pts: readonly Point[], d: number, c: Paint, { raw, rad, ...o }: Partial<Extract<BotPart, { k: 'P' }>> & { raw?: boolean; rad?: number } = {}): BotPart => ({ k: 'P', pts: raw ? pts : soft(pts, rad ?? .05), d, c, ...o }); // cut-out
const PI = Math.PI;
const [cream, ink, red, yellow, blue, green, pink, wood, steel, glass, gold, shade, sky] =
  ['cream', 'ink', 'red', 'yellow', 'blue', 'green', 'pink', 'wood', 'steel', 'glass', 'gold', 'shade', 'sky'] as const;
const gear = (n: number, r1: number, r2: number): Point[] => Array.from({ length: n * 4 }, (_, i): Point => { const a = (i - .5) / (n * 4) * 2 * PI + (i % 2 ? .04 : -.04), r = i % 4 < 2 ? r2 : r1; return [r * Math.cos(a), .52 + r * Math.sin(a)]; });
const mini = (x: number, y: number, c: Paint): BotPart[] => [B(x, y, .46, .4, .4, c, { rad: .13 }), B(x, y, .3, .17, .06, ink, { rad: .07, z: .19 }), D(x - .07, y, .035, .03, cream, { z: .23 }), D(x + .07, y, .035, .03, cream, { z: .23 })];

const R = (fam: FamilyId, id: string, name: string, does: string, parts: ReadonlyArray<BotPart | BotPart[]>, o: Partial<BotJob> = {}): BotJob => ({ fam, id, name, does, parts: parts.flat(), ...o });
export const JOBS: readonly BotJob[] = [
  // Run the crew
  R('lead', 'coordinator', 'Coordinator', 'Splits the work and keeps everyone moving', [
    P([[-.62, -.02], [.62, -.02], [.72, .62], [.34, .3], [0, .78], [-.34, .3], [-.72, .62]], .34, gold, { rad: .05 }), S(-.72, .66, .1, red), S(.72, .66, .1, red), S(0, .84, .12, red), B(0, .07, 1.24, .13, .4, yellow, { rad: .05 })], { house: true }),
  R('lead', 'dispatcher', 'Dispatcher', 'Sends each job to the right teammate', [
    L([[0, -.05], [.02, .3]], .05, steel), P([[-.78, .52], [.82, .98], [.22, .12], [.0, .4]], .12, 'air'), P([[.0, .4], [.82, .98], [-.08, .1]], .2, blue, { z: .02 })], { house: true }),
  R('lead', 'planner', 'Planner', 'Turns a goal into dated steps', [
    B(0, .46, 1, .84, .2, cream, { rad: .1 }), B(0, .8, 1.02, .24, .24, red, { rad: .08 }), Y(-.26, .94, .05, .22, ink), Y(.26, .94, .05, .22, ink),
    ...([[-.27, .48], [0, .48], [.27, .48], [-.27, .22], [0, .22]] as Point[]).map(([x, y], i) => B(x, y, .16, .15, .05, i === 3 ? blue : shade, { z: .1, rad: .03 }))]),
  R('lead', 'product', 'Product manager', 'Decides what gets built, and why', [
    L([[0, -.05], [0, 1.05]], .07, wood), P([[-.42, .72], [.4, .72], [.62, .87], [.4, 1.02], [-.42, 1.02]], .16, yellow, { z: .05 }), P([[.42, .3], [-.4, .3], [-.62, .45], [-.4, .6], [.42, .6]], .16, blue, { z: .05 })]),
  R('lead', 'teammate-manager', 'Teammate manager', 'Sets up teammates and their skills', [mini(-.33, .16, yellow), mini(.33, .16, blue), mini(0, .56, pink)], { house: true }),
  R('lead', 'programme-lead', 'Programme lead', 'Owns the outcome across projects', [
    L([[-.34, -.08], [-.34, 1.12]], .055, cream), P([[-.32, 1.06], [.0, .98], [.28, 1.08], [.62, .98], [.62, .46], [.28, .56], [0, .46], [-.32, .54]], .1, red, { rad: .12 }), S(-.34, 1.16, .09, gold)]),
  // Build
  R('build', 'worker', 'Worker', 'Takes a task and finishes it', [
    S(0, .02, .74, yellow, { half: true, sy: .86, sz: .95 }), Y(0, .03, .92, .1, yellow, { sz: .92 }), B(0, .4, .24, .56, .9, gold, { rad: .1 }), B(0, .09, 1.5, .08, .1, ink, { z: .72, rad: .03, only: 2 })], { house: true, front: true }),
  R('build', 'frontend', 'Front-end developer', 'Builds the screens people use', [
    B(0, .5, 1.16, .88, .18, cream, { rad: .1 }), B(0, .84, 1.18, .22, .22, ink, { rad: .08 }), D(-.44, .84, .05, .04, red, { z: .11 }), D(-.29, .84, .05, .04, yellow, { z: .11 }), D(-.14, .84, .05, .04, green, { z: .11 }), B(-.27, .4, .44, .48, .06, blue, { z: .09, rad: .05 }), B(.26, .53, .42, .2, .06, yellow, { z: .09, rad: .05 }), B(.26, .27, .42, .2, .06, pink, { z: .09, rad: .05 })]),
  R('build', 'backend', 'Back-end developer', 'Builds what runs behind the screens', [
    ...[.14, .43, .72].flatMap((y, i) => [B(0, y, 1.02, .25, .56, i % 2 ? steel : cream, { rad: .07 }), D(.36, y, .055, .04, green, { z: .29 }), D(.2, y, .055, .04, i === 1 ? red : green, { z: .29 }), B(-.24, y, .36, .06, .03, ink, { z: .29, rad: .02 })])]),
  R('build', 'mobile', 'Mobile developer', 'Builds the phone apps', [
    B(0, .56, .64, 1.1, .18, ink, { rad: .13 }), B(0, .58, .5, .86, .04, blue, { z: .09, rad: .06 }), B(-.1, .76, .18, .18, .04, yellow, { z: .12, rad: .05 }), B(.12, .76, .18, .18, .04, cream, { z: .12, rad: .05 }), B(0, .44, .38, .28, .04, cream, { z: .12, rad: .05 })]),
  R('build', 'integrator', 'Integrator', 'Connects tm8 to other tools', [
    L([[0, -.05], [0, .25]], .08, ink), B(0, .42, .74, .44, .5, cream, { rad: .13 }), B(0, .24, .5, .16, .4, blue, { rad: .06 }), B(-.18, .8, .12, .4, .08, steel, { rad: .03 }), B(.18, .8, .12, .4, .08, steel, { rad: .03 })]),
  R('build', 'crafter', 'Crafter', 'Makes pages, plans and stories', [
    B(-.31, .26, .54, .54, .54, red, { rad: .08 }), S(.32, .26, .3, blue), P([[-.36, .56], [.36, .56], [0, 1.1]], .5, yellow, { rad: .08 })], { house: true }),
  // Check
  R('check', 'reviewer', 'Reviewer', 'Reads the work and says what to fix', [
    L([[.2, .3], [.5, -.08]], .1, wood), D(-.06, .62, .38, .05, glass, { alpha: .6 }), T(-.06, .62, .39, .085, ink), L([[-.26, .7], [-.12, .84]], .03, cream, { z: .06 })], { house: true }),
  R('check', 'tester', 'Tester', 'Tries it until it breaks', [
    P([[-.16, 1], [.16, 1], [.16, .62], [.52, .06], [.44, -.04], [-.44, -.04], [-.52, .06], [-.16, .62]], .36, glass, { rad: .08, alpha: .55 }), P([[-.33, .36], [.33, .36], [.5, .08], [.42, .0], [-.42, .0], [-.5, .08]], .4, green, { rad: .06, z: .005 }), B(0, 1.02, .44, .11, .42, cream, { rad: .05 }), D(-.1, .22, .06, .04, cream, { z: .22 }), D(.14, .14, .045, .04, cream, { z: .22 })]),
  R('check', 'debugger', 'Debugger', 'Finds the cause and fixes it', [
    ...[-1, 1].flatMap(s => [L([[s * .3, .3], [s * .62, .42]], .035, ink), L([[s * .3, .16], [s * .66, .12]], .035, ink), L([[s * .1, .7], [s * .26, .98]], .03, ink), S(s * .27, 1, .06, ink)]),
    S(0, .66, .24, ink), S(0, .26, .47, red, { sy: .92 }), B(0, .27, .05, .84, .05, ink, { z: .45, rad: .02 }), D(-.2, .36, .09, .04, ink, { z: .42 }), D(.2, .36, .09, .04, ink, { z: .42 }), D(-.2, .1, .07, .04, ink, { z: .41 }), D(.2, .1, .07, .04, ink, { z: .41 })]),
  R('check', 'security', 'Security auditor', 'Looks for ways in, and closes them', [
    T(0, .56, .27, .075, steel, { a: [0, PI] }), L([[-.27, .4], [-.27, .57]], .075, steel), L([[.27, .4], [.27, .57]], .075, steel), B(0, .26, .84, .58, .4, yellow, { rad: .12 }), D(0, .32, .09, .04, ink, { z: .21 }), B(0, .19, .08, .2, .04, ink, { z: .21, rad: .03 })]),
  R('check', 'verifier', 'Acceptance checker', 'Confirms it does what was asked', [
    D(0, .5, .52, .24, green), D(0, .5, .42, .06, 'mint', { z: .12 }), L([[-.22, .5], [-.05, .32], [.26, .68]], .065, cream, { z: .18 })]),
  R('check', 'performance', 'Speed tuner', 'Makes slow things fast', [
    B(0, 1.02, .22, .16, .16, red, { rad: .04 }), D(0, .47, .46, .2, cream), T(0, .47, .46, .075, ink), L([[0, .47], [.2, .7]], .04, red, { z: .13 }), D(0, .47, .07, .05, ink, { z: .14 }), ...[0, 1, 2, 3].map(i => D(.32 * Math.cos(i * PI / 2), .47 + .32 * Math.sin(i * PI / 2), .035, .03, ink, { z: .11 }))]),
  // Data and structure
  R('data', 'graph-architect', 'Graph architect', 'Shapes how work links together', [
    L([[-.46, .2], [0, .88]], .05, ink), L([[.46, .2], [0, .88]], .05, ink), L([[-.46, .2], [.46, .2]], .05, ink), S(-.46, .2, .22, yellow), S(.46, .2, .22, pink), S(0, .88, .24, green)], { house: true }),
  R('data', 'architect', 'System architect', 'Draws the plan before the build', [
    L([[0, .92], [-.4, -.02]], .065, steel), L([[0, .92], [.4, -.02]], .065, blue), T(0, .92, .5, .035, cream, { a: [PI * 1.33, PI * 1.67], z: .06 }), D(0, .92, .15, .2, yellow), Y(0, 1.12, .05, .2, ink)]),
  R('data', 'data-engineer', 'Data engineer', 'Moves data where it is needed', [
    L([[-.4, -.02], [-.4, .62], [.4, .62], [.4, .36]], .17, green, { bend: .22 }), Y(-.4, .1, .25, .14, cream), Y(.4, .36, .25, .14, cream), S(.4, .1, .12, blue, { sy: 1.25 })]),
  R('data', 'analyst', 'Data analyst', 'Finds the answer in the numbers', [
    B(-.38, .22, .3, .46, .34, yellow, { rad: .06 }), B(0, .38, .3, .78, .34, pink, { rad: .06 }), B(.38, .56, .3, 1.14, .34, green, { rad: .06 })]),
  R('data', 'database', 'Database keeper', 'Keeps the records safe and quick', [
    ...[.13, .43, .73].flatMap((y, i) => [Y(0, y, .5, .26, i === 1 ? cream : blue), D(.24, y, .045, .03, i === 1 ? ink : cream, { z: .46 })])]),
  R('data', 'evaluator', 'AI evaluator', 'Scores how good the answers are', [
    D(0, .52, .52, .16, red), D(0, .52, .37, .05, cream, { z: .08 }), D(0, .52, .2, .05, red, { z: .11 }), L([[.02, .54], [.5, .98]], .035, ink, { z: .2 }), P([[.42, .9], [.6, .92], [.74, 1.1], [.54, 1.1]], .1, yellow, { z: .2, rad: .03 })]),
  // Design and media
  R('make', 'designer', 'Designer', 'Shapes how it looks and works', [
    B(0, .5, .3, .7, .3, yellow, { rad: .05 }), B(0, .5, .1, .7, .32, gold, { rad: .02 }), Y(0, 1.0, .17, .3, cream, { rt: .06 }), Y(0, 1.17, .06, .1, ink, { rt: .01 }), B(0, .14, .32, .1, .32, steel, { rad: .02 }), B(0, .02, .3, .18, .3, pink, { rad: .07 })], { rz: -.5 }),
  R('make', 'ux-researcher', 'UX researcher', 'Learns what people really need', [
    P([[-.34, 1.08], [-.34, .1], [-.1, .3], [.06, -.06], [.24, .02], [.1, .37], [.42, .4]], .2, yellow, { rad: .05 })]),
  R('make', 'illustrator', 'Illustrator', 'Draws pictures and characters', [
    S(.08, .14, .84, red, { sy: .36, sz: .9 }), B(-.02, -.02, 1.12, .14, .9, ink, { rad: .07, only: 3 }), L([[.12, .4], [.18, .6]], .06, red)], { rz: -.14, front: true }),
  R('make', 'image-maker', 'Image maker', 'Makes photos and graphics', [
    B(0, .36, 1.08, .64, .36, cream, { rad: .12 }), B(0, .72, .4, .16, .3, ink, { rad: .05 }), B(0, .2, 1.1, .2, .37, red, { rad: .03 }), D(0, .36, .27, .3, ink, { z: .12 }), D(0, .36, .18, .06, blue, { z: .3 }), D(-.06, .42, .05, .03, cream, { z: .34 }), D(.4, .55, .055, .04, yellow, { z: .18 })]),
  R('make', 'video-editor', 'Video editor', 'Cuts and finishes video', [
    B(0, .28, 1.1, .58, .2, ink, { rad: .07 }), P([[-.14, .12], [-.14, .44], [.18, .28]], .06, cream, { z: .11, rad: .04 }), B(.03, .74, 1.12, .2, .2, cream, { rad: .04, r: .2 }), ...[-.36, 0, .36].map(x => B(.03 + x * Math.cos(.2), .74 + x * Math.sin(.2), .15, .2, .22, ink, { r: .2 - .35, rad: .01 }))]),
  R('make', 'modeller', '3D modeller', 'Builds models and scenes', (() => { const q = poly(6, .5, PI / 2).map(([x, y]): Point => [x, y + .55]), m: Point = [0, .55]; return [...q.map((p, i) => L([p, q[(i + 1) % 6]!], .045, cream)), ...[1, 3, 5].map(i => L([q[i]!, m], .045, cream, { z: .1 })), ...q.map((p, i) => S(p[0], p[1], .085, i % 2 ? yellow : pink)), S(0, .55, .1, blue, { z: .12 })]; })()),
  // Ship and run
  R('ops', 'devops', 'DevOps engineer', 'Keeps the build and deploy running', [P(gear(8, .4, .55), .26, steel, { rad: .03 }), D(0, .52, .22, .3, yellow), D(0, .52, .1, .34, ink)]),
  R('ops', 'release', 'Release engineer', 'Gets it out of the door', [
    P([[-.1, -.02], [.1, -.02], [0, -.26]], .16, yellow, { rad: .03, z: -.05 }), P([[-.24, .3], [-.56, -.02], [-.24, .06]], .12, red), P([[.24, .3], [.56, -.02], [.24, .06]], .12, red), P([[-.26, .02], [.26, .02], [.3, .5], [.16, .9], [0, 1.14], [-.16, .9], [-.3, .5]], .42, cream, { rad: .1 }), P([[-.19, .84], [.19, .84], [.1, 1.02], [0, 1.18], [-.1, 1.02]], .36, red, { rad: .04, z: .01 }), D(0, .54, .14, .05, blue, { z: .24 })], { y: .16 }),
  R('ops', 'incident', 'Incident responder', 'First on the scene when it breaks', [
    S(0, .2, .4, red, { half: true, sy: 1.15 }), Y(0, .12, .54, .22, ink), L([[-.58, .56], [-.8, .68]], .045, yellow), L([[.58, .56], [.8, .68]], .045, yellow), L([[-.34, .86], [-.48, 1.06]], .045, yellow), L([[.34, .86], [.48, 1.06]], .045, yellow)]),
  R('ops', 'monitor', 'Watchkeeper', 'Watches the systems day and night', [
    L([[0, -.05], [0, .4]], .07, steel), P(arc(0, .62, .56, .56, PI, 2 * PI, 24), .24, blue, { raw: true, r: .5 }), L([[-.02, .58], [-.26, 1.0]], .04, ink, { z: .02 }), S(-.27, 1.02, .1, red)]),
  R('ops', 'cost', 'Cost keeper', 'Watches what every run costs', [
    Y(-.22, .1, .36, .17, gold), Y(-.18, .28, .36, .17, yellow), Y(-.24, .46, .36, .17, gold), D(.36, .4, .4, .16, yellow, { z: .2 }), T(.36, .4, .3, .035, gold, { z: .29 }), B(.36, .4, .09, .3, .05, gold, { z: .29, rad: .03 })]),
  R('ops', 'infra', 'Infrastructure engineer', 'Runs the servers and the cloud', [
    S(-.46, .28, .3, sky), S(.48, .26, .28, sky), S(.02, .46, .42, sky), S(.24, .2, .28, sky), S(-.2, .18, .28, sky)]),
  // Words and growth
  R('words', 'writer', 'Writer', 'Writes the first draft', [
    P([[.04, .1], [.34, .3], [.46, .7], [.34, 1.2], [.02, .98], [-.18, .6], [-.12, .28]], .1, pink, { rad: .14 }), L([[-.12, -.1], [.02, .3], [.24, .96]], .035, ink, { z: .06 }), L([[.13, .62], [.38, .74]], .02, red, { z: .06 })]),
  R('words', 'editor', 'Editor', 'Cuts and tightens the words', [
    L([[-.2, .3], [.26, 1.12]], .065, steel), L([[.2, .3], [-.26, 1.12]], .065, cream, { z: .06 }), T(-.3, .17, .18, .065, red), T(.3, .17, .18, .065, red), D(0, .66, .07, .12, ink, { z: .1 })]),
  R('words', 'translator', 'Translator', 'Says it in another language', [
    P([[-.76, .5], [-.76, 1.02], [.12, 1.02], [.12, .5], [-.36, .5], [-.52, .32], [-.54, .5]], .18, yellow, { rad: .09 }), L([[-.48, .62], [-.32, .92], [-.16, .62]], .035, ink, { z: .11 }), L([[-.42, .72], [-.22, .72]], .03, ink, { z: .11 }), P([[-.16, .16], [-.16, .66], [.76, .66], [.76, .16], [.56, .16], [.5, -.02], [.34, .16]], .18, blue, { rad: .09, z: .2 }), L([[.12, .5], [.48, .5]], .032, cream, { z: .31 }), L([[.3, .58], [.3, .5], [.14, .26]], .032, cream, { z: .31 }), L([[.22, .4], [.46, .26]], .032, cream, { z: .31 })]),
  R('words', 'marketer', 'Marketer', 'Gets the word out', [
    B(-.2, .16, .16, .4, .16, ink, { r: .15, rad: .05 }), P([[-.2, .34], [-.2, .72], [.48, 1.04], [.48, .02]], .42, red, { rad: .05 }), B(-.36, .53, .34, .4, .4, cream, { rad: .1 }), B(.52, .53, .1, 1.1, .5, cream, { rad: .05 }), T(.56, .53, .3, .04, yellow, { a: [-.6, .6], z: .02 })]),
  R('words', 'sales', 'Sales writer', 'Writes offers and follow-ups', [
    P([[-.3, .02], [.44, .02], [.44, .72], [.07, 1.08], [-.3, .72]], .16, green, { rad: .1 }), D(.07, .8, .09, .2, cream), L([[-.12, .46], [.26, .46]], .035, cream, { z: .1 }), L([[-.12, .28], [.14, .28]], .035, cream, { z: .1 })], { rz: -.3 }),
  R('words', 'growth', 'Growth lead', 'Finds what brings people in', [
    L([[0, -.05], [0, .55]], .06, green), P([[0, .42], [.18, .82], [.68, .92], [.56, .5]], .12, 'leaf', { rad: .16 }), P([[0, .3], [-.16, .64], [-.6, .72], [-.5, .34]], .12, green, { rad: .16 }), S(0, -.02, .34, wood, { sy: .4 })]),
  // Help and knowledge
  R('help', 'helper', 'TM8 helper', 'Answers questions about tm8', [
    T(0, .5, .36, .16, cream), ...[0, 1, 2, 3].map(i => T(0, .5, .36, .175, red, { a: [i * PI / 2 + .45, i * PI / 2 + 1.12] }))], { house: true }),
  R('help', 'dreamer', 'Dreamer', 'Thinks ahead while the crew rests', [
    P([[-.58, .06], [.58, .06], [.42, .62], [.62, .84], [.98, .5], [.86, 1.02], [.34, 1.12], [-.22, .78]], .5, blue, { rad: .16 }), S(.96, .42, .17, cream), B(0, .05, 1.3, .24, .8, cream, { rad: .12 }), D(-.12, .5, .06, .05, yellow, { z: .26 }), D(.2, .78, .06, .05, yellow, { z: .26 }), D(.18, .36, .05, .05, yellow, { z: .26 })], { house: true, front: true }),
  R('help', 'researcher', 'Researcher', 'Reads widely and brings back facts', [
    L([[0, .5], [-.3, -.06]], .045, wood), L([[0, .5], [.3, -.06]], .045, wood), B(-.24, .56, .5, .24, .24, ink, { r: .35, rad: .05 }), B(.18, .71, .5, .34, .34, blue, { r: .35, rad: .05 }), B(.44, .81, .12, .42, .42, yellow, { r: .35, rad: .04 })]),
  R('help', 'librarian', 'Librarian', 'Keeps memories and files in order', [
    P([[0, .08], [-.72, .24], [-.72, .88], [0, .72]], .12, blue, { rad: .04 }), P([[0, .08], [.72, .24], [.72, .88], [0, .72]], .12, blue, { rad: .04 }), P([[0, .18], [-.62, .32], [-.62, .96], [0, .8]], .14, cream, { rad: .04, z: .05 }), P([[0, .18], [.62, .32], [.62, .96], [0, .8]], .14, cream, { rad: .04, z: .05 }),
    ...[-1, 1].flatMap(s => [.66, .5].map(y => L([[s * .14, y - .02], [s * .48, y + .06]], .025, shade, { z: .14 })))]),
  R('help', 'tutor', 'Tutor', 'Explains it until it makes sense', [
    B(0, .1, .84, .32, .7, ink, { rad: .1 }), B(0, .34, 1.12, .09, 1.12, ink, { ry: PI / 4, rad: .03, only: 3 }), P([[-.92, .36], [0, .62], [.92, .36], [0, .1]], .1, ink, { rad: .04, only: 2, z: .5 }), L([[.02, .4], [.62, .36], [.62, .02]], .035, yellow, { z: .42 }), S(.62, -.02, .09, yellow, { z: .42 }), D(0, .4, .06, .05, yellow, { z: .02, only: 3 }), D(0, .37, .06, .05, yellow, { z: .6, only: 2 })], { front: true }),
  R('help', 'support', 'Support agent', 'Looks after customers', [
    T(0, 0, 1.0, .09, ink, { a: [.02, PI - .02], sy: 1.24 }), B(-.98, -.12, .3, .56, .5, yellow, { rad: .13 }), B(.98, -.12, .3, .56, .5, yellow, { rad: .13 }), L([[.98, -.38], [.92, -.7], [.5, -.78]], .045, ink, { z: .78 }), S(.46, -.78, .1, red, { z: .8 })], { head: true }),
];

/** Nobody's bot: a head with nothing on it, for a run that no teammate is recorded for. It is not one to pick. */
export const PLAIN = 'plain';
const NOBODY = R('build', PLAIN, 'No teammate', 'Works without a teammate', []);
export const jobOf = (id: string): BotJob | undefined => JOBS.find((job) => job.id === id) ?? (id === PLAIN ? NOBODY : undefined);
export const familyOf = (id: FamilyId): Family => FAMILIES.find((family) => family.id === id)!;
/** Where the top of the head is, above its middle. */
export const topOf = (f: Family): number => Math.max(...f.pts.filter((p) => Math.abs(p[0]) < .15).map((p) => p[1]));
/** How far out the head is at the height of the visor. */
export const sideOf = (f: Family): number => Math.max(...f.pts.filter((p) => Math.abs(p[1] - f.face[2]) < .12).map((p) => p[0]));
/** The underside that the neck hangs from; a speech bubble's tail does not count. */
export const underOf = (f: Family): number => (f.id === 'words' ? .8 : -Math.min(...f.pts.map((p) => p[1])));
