/** THE FLAT DRAWINGS: robots, desks, trees, the symbol of each place, and the ground they stand on. The ground serves both views. */
import type { BotCompany } from '../../bots/resolve';
import { drawClock, drawMailbox, drawPlatform, drawThing } from './camp-drawings';
import { drawDesk } from './desk-drawings';
import type { Clock, FreshKind } from './extras';
import type { Kind } from './kinds';
import { PLACES, type Mood, type TownPlace, type Work } from './model';
import { rowOf, type Land, type Pack } from './land';
import { darker, lighter, mix, rgb, type Paint } from './paint';
import { drawParcel, drawSign, type Sign } from './signs';
import type { PullState } from './status';
import { box, disc, line, poly, ring, type Ctx } from './strokes';

/** Width and height are of the land. Its foot is in the middle of the lower edge. */
export interface Picture { canvas: HTMLCanvasElement; w: number; h: number }

const SHARP = 26;

/** The hat says what kind of work it does. Its colour is the model's, like the body. */
const HAT: Readonly<Record<Work, (g: Ctx, c: string, d: string) => void>> = {
  lead: (g, c, d) => { box(g, c, -.46, -2.16, .92, .34, .1); box(g, d, -.6, -1.88, 1.2, .13, .06); },
  find: (g, c, d) => { box(g, c, -.36, -2.18, .72, .36, .14); box(g, d, -.74, -1.88, 1.48, .13, .06); },
  design: (g, c, d) => { g.save(); g.rotate(-.06); disc(g, c, .04, -1.94, .62, .34); disc(g, d, .14, -2.16, .08); g.restore(); },
  build: (g, c, d) => { g.fillStyle = c; g.beginPath(); g.arc(0, -1.8, .5, Math.PI, 0); g.fill(); box(g, d, -.66, -1.87, 1.32, .13, .06); box(g, d, -.07, -2.34, .14, .5, .06); },
  check: (g, c, d) => { g.fillStyle = c; g.beginPath(); g.arc(0, -1.8, .48, Math.PI, 0); g.fill(); box(g, d, .1, -1.92, .78, .13, .06); },
  words: (g, c, d) => { box(g, c, -.44, -2.03, .88, .22, .08); line(g, d, .1, [.3, -1.95], [.64, -2.55]); },
};

export function drawings(paint: Paint) {
  const c = paint.of, WOOD = c('wood'), CREAM = c('cream'), INK = c('ink'), SLATE = c('slate'), GOLD = c('gold'), PAPER = c('paper'), METAL = c('metal'), BRICK = c('brick');
  const made = new Map<string, Picture>();
  const picture = (key: string, w: number, h: number, draw: (g: Ctx) => void): Picture => {
    const had = made.get(key);
    if (had) return had;
    const canvas = document.createElement('canvas'), g = canvas.getContext('2d')!;
    canvas.width = w * SHARP;
    canvas.height = h * SHARP;
    g.scale(SHARP, SHARP);
    g.translate(w / 2, h);
    g.lineCap = g.lineJoin = 'round';
    draw(g);
    const done = { canvas, w, h };
    made.set(key, done);
    return done;
  };

  const SYMBOL: Readonly<Record<TownPlace, (g: Ctx) => void>> = {
    plan: (g) => {
      for (const x of [-2.5, 2.5]) line(g, darker(WOOD), .34, [x, -.1], [x, -5.4]);
      box(g, WOOD, -3, -5.7, 6, 4, .2);
      box(g, CREAM, -2.75, -5.45, 5.5, 3.5, .1);
      const notes: [number, number, string][] = [[-2.4, -5.1, 'note'], [-1.1, -5.15, 'note'], [.25, -5.1, 'note-2'], [1.5, -5.15, 'note'], [-2.3, -3.6, 'note-3'], [-1, -3.55, 'note'], [.3, -3.6, 'note']];
      for (const [x, y, note] of notes) { box(g, c(note), x, y, 1, 1.15, .06); line(g, darker(c(note), .4), .08, [x + .2, y + .4], [x + .8, y + .4]); line(g, darker(c(note), .4), .08, [x + .2, y + .7], [x + .6, y + .7]); }
    },
    find: (g) => {
      box(g, CREAM, -2.3, -2.7, 4.6, 2.6, .15); box(g, darker(CREAM, .1), -2.3, -.6, 4.6, .5, .1); box(g, darker(WOOD), -.45, -1.7, .9, 1.55, .3);
      g.fillStyle = SLATE; g.beginPath(); g.arc(0, -2.7, 2.4, Math.PI, 0); g.fill();
      g.save(); g.translate(.3, -3.7); g.rotate(-.7); box(g, INK, -.2, -.62, 3.5, 1.24, .15); box(g, GOLD, 2.6, -.76, .5, 1.52, .1); disc(g, c('note-3'), 3.3, 0, .55); g.restore();
      box(g, darker(SLATE), -2.6, -2.9, 5.2, .4, .15);
    },
    design: (g) => {
      g.save(); g.translate(.5, -2.4); g.rotate(.2); box(g, GOLD, -.5, -4.6, 1, 4.8, .05); box(g, darker(GOLD, .12), .12, -4.6, .38, 4.8, .05); poly(g, c('peach'), [-.5, -4.55], [.5, -4.55], [0, -5.8]); poly(g, INK, [-.17, -5.36], [.17, -5.36], [0, -5.85]); g.restore();
      g.save(); g.translate(-.7, -2.4); g.rotate(-.24); box(g, darker(WOOD, .1), -.22, -3.6, .44, 3.8, .1); box(g, METAL, -.32, -4, .64, .6, .05); disc(g, c('rose'), 0, -4.6, .42, 1.6); g.restore();
      poly(g, SLATE, [-1.6, -2.6], [1.6, -2.6], [1.25, -.1], [-1.25, -.1]); box(g, lighter(SLATE, .18), -1.8, -2.95, 3.6, .55, .15);
    },
    build: (g) => {
      box(g, METAL, -2.4, -.5, 2.4, .42, .08);
      for (const x of [-1.6, -.8]) line(g, GOLD, .26, [x, -.5], [x, -7]);
      for (let i = 0; i < 8; i += 1) line(g, GOLD, .14, [i % 2 ? -1.6 : -.8, -.5 - i * .8], [i % 2 ? -.8 : -1.6, -1.3 - i * .8]);
      box(g, darker(GOLD, .1), -3.4, -7.3, 6.9, .42, .08); poly(g, GOLD, [-1.7, -7.2], [-.7, -7.2], [-1.2, -8.4]);
      line(g, INK, .08, [-1.2, -8.35], [3.2, -7.3]); line(g, INK, .08, [-1.2, -8.35], [-3.2, -7.3]); box(g, SLATE, -3.5, -7, 1.1, .9, .08); box(g, CREAM, -1.75, -6.9, 1.1, .9, .1); line(g, INK, .09, [2.4, -6.9], [2.4, -3.7]);
      box(g, BRICK, 1.6, -3.7, 1.6, .9, .06); box(g, BRICK, .7, -.75, 1.5, .65, .05); box(g, lighter(BRICK, .15), 2.25, -.75, 1.3, .65, .05); box(g, lighter(BRICK, .15), 1.4, -1.42, 1.5, .65, .05);
    },
    test: (g) => {
      g.globalAlpha = .75; poly(g, PAPER, [-.65, -5.6], [.65, -5.6], [.65, -3.7], [2.5, -.5], [-2.5, -.5]); g.globalAlpha = 1;
      poly(g, c('flask'), [-1.35, -2.4], [1.35, -2.4], [2.35, -.65], [-2.35, -.65]); disc(g, c('bubble'), 0, -2.4, 1.35, .2);
      for (const [x, y, r] of [[-.6, -1.5, .28], [.7, -1.2, .2], [.15, -1.95, .16]] as const) disc(g, lighter(c('bubble'), .5), x, y, r);
      line(g, SLATE, .22, [-.65, -5.5], [-.65, -3.7], [-2.5, -.5], [2.5, -.5], [.65, -3.7], [.65, -5.5]); box(g, SLATE, -1, -5.95, 2, .5, .2); disc(g, c('bubble'), .1, -6.7, .3); disc(g, c('bubble'), -.4, -7.4, .2);
    },
    review: (g) => {
      line(g, darker(WOOD), .8, [1.4, -2.5], [2.9, -.5]); line(g, WOOD, .5, [1.4, -2.5], [2.9, -.5]); disc(g, lighter(c('note-3'), .55), -.4, -4.4, 2.4); ring(g, SLATE, .55, -.4, -4.4, 2.4);
      line(g, c('tick'), .62, [-1.55, -4.4], [-.7, -3.5], [.85, -5.4]); box(g, c('stone'), -2.4, -.7, 5.8, .6, .15); line(g, SLATE, .4, [-.4, -2], [-.4, -.7]);
    },
    done: (g) => {
      box(g, c('stone'), -1.7, -1.1, 3.4, 1, .12); box(g, lighter(c('stone'), .3), -1.3, -1.7, 2.6, .65, .1); line(g, GOLD, .5, [0, -1.8], [0, -2.9]); box(g, GOLD, -.8, -2.1, 1.6, .4, .1);
      for (const x of [-1.5, 1.5]) ring(g, darker(GOLD, .12), .36, x, -4.6, .75);
      g.fillStyle = GOLD; g.beginPath(); g.moveTo(-1.6, -5.8); g.lineTo(1.6, -5.8); g.bezierCurveTo(1.6, -3.6, .8, -2.8, 0, -2.8); g.bezierCurveTo(-.8, -2.8, -1.6, -3.6, -1.6, -5.8); g.fill();
      box(g, lighter(GOLD, .3), -1.75, -6.05, 3.5, .42, .2); line(g, PAPER, .3, [-.6, -4.6], [-.15, -4.1], [.65, -5]);
    },
    docs: (g) => {
      const book = (colour: string, x: number, y: number, w: number, h: number) => { box(g, c(colour), x, y, w, h, .18); box(g, PAPER, x + w - .85, y + .2, .7, h - .4, .06); line(g, METAL, .06, [x + w - .8, y + h / 2], [x + w - .2, y + h / 2]); };
      book('book', -2.9, -1.4, 5.8, 1.3); book('book-2', -2.5, -2.65, 5.2, 1.2); book('book-3', -2.8, -3.95, 5.3, 1.25);
      poly(g, PAPER, [0, -4.3], [-2.4, -4.75], [-2.4, -6.3], [0, -5.75]); poly(g, CREAM, [0, -4.3], [2.4, -4.75], [2.4, -6.3], [0, -5.75]);
      for (const s of [-1, 1]) { line(g, INK, .14, [0, -4.25], [s * 2.45, -4.7]); for (let i = 0; i < 3; i += 1) line(g, METAL, .08, [s * .4, -5.4 + i * .35], [s * 2, -5.75 + i * .35]); }
    },
  };

  return {
    robot: (company: BotCompany, work: Work, mood: Mood | 'rests', step: 0 | 1, pack: Pack = null) => picture(`robot ${company} ${work} ${mood} ${step} ${pack}`, 2, 3, (g) => {
      const colour = paint.company(company), deep = darker(colour, .28), y = step ? .06 : 0;
      g.translate(0, -.08);
      if (pack) { box(g, c('trunk'), pack === 'full' ? -.66 : -.53, -1.2 + y, pack === 'full' ? 1.32 : 1.06, pack === 'full' ? .86 : .62, .2); if (pack === 'full') line(g, c('leaf'), .26, [-.62, -1.24 + y], [.62, -1.24 + y]); }
      for (const s of [-1, 1]) line(g, INK, .2, [s * .2, -.5], [s * .2 + s * step * .12, -.1]);
      for (const s of [-1, 1]) if (mood === 'asks') line(g, deep, .2, [s * .42, -.95], [s * .74, -1.42]); else line(g, deep, .2, [s * .44, -.95], [s * .56, -.55 + s * step * .1]);
      box(g, colour, -.42, -1.12 + y, .84, .74, .24); if (pack) for (const s of [-1, 1]) line(g, darker(c('trunk'), .2), .09, [s * .22, -1.02 + y], [s * .22, -.5 + y]); box(g, CREAM, -.52, -1.88 + y, 1.04, .82, .26); box(g, INK, -.4, -1.7 + y, .8, .46, .16);
      const eye = c(mood === 'asks' ? 'eye-asks' : mood === 'works' || mood === 'waits' ? 'eye' : 'eye-off');
      for (const s of [-1, 1]) if (mood === 'rests' || mood === 'quiet' || mood === 'broke') line(g, eye, .08, [s * .24, -1.47 + y], [s * .1, -1.47 + y]); else disc(g, eye, s * .17, -1.47 + y, .09);
      HAT[work](g, colour, deep);
    }),
    desk: (kind: Kind, open: boolean) => picture(`desk ${kind} ${open}`, 3, 3.1, (g) => drawDesk(g, kind, open, paint)),
    sign: (sign: Sign) => picture(`sign ${sign}`, 1.6, 2, (g) => drawSign(g, sign, paint)),
    parcel: (state: PullState) => picture(`parcel ${state}`, 1.8, 1.5, (g) => drawParcel(g, state, paint)),
    thing: (what: FreshKind | 'letter') => picture(`thing ${what}`, 1.8, 1.5, (g) => drawThing[what](g, paint)),
    platform: () => picture('platform', 6.8, 3.6, (g) => drawPlatform(g, paint)),
    mailbox: (letters: number, long: boolean) => picture(`mail ${Math.min(letters, 5)} ${long}`, 2.4, 2.8, (g) => drawMailbox(g, letters, long, paint)),
    clock: (state: Clock, turn: number) => picture(`clock ${state} ${turn}`, 2.4, 4.8, (g) => drawClock(g, state, turn / 24, paint)),
    flag: (company: BotCompany) => picture(`flag ${company}`, 3.6, 6, (g) => { line(g, c('trunk'), .17, [0, -.1], [0, -5.6]); disc(g, GOLD, 0, -5.7, .2); box(g, paint.company(company), .08, -5.45, 1.6, 1.05, .1); }),
    sprout: (kind: number) => picture(`sprout ${kind}`, 2, 2.6, (g) => { const leaf = darker(c(['leaf', 'leaf-2', 'leaf'][kind]!), .12); line(g, c('trunk'), .2, [0, -.1], [0, -.9]); disc(g, leaf, 0, -1.45, .78, 1.05); disc(g, lighter(leaf, .18), -.2, -1.72, .4); }),
    tree: (kind: number) => picture(`tree ${kind}`, 3.4, 4.2, (g) => {
      line(g, c('trunk'), .3, [0, -.1], [0, -1.3]);
      if (kind === 2) { for (let i = 0; i < 3; i += 1) poly(g, lighter(c('leaf-3'), i % 2 ? .08 : 0), [-1.15 + i * .25, -.95 - i * .85], [1.15 - i * .25, -.95 - i * .85], [0, -2.5 - i * .75]); return; }
      const leaf = c(kind ? 'leaf-2' : 'leaf'); disc(g, leaf, 0, -2.2, 1.35, 1.1); disc(g, lighter(leaf, .14), -.4, -2.7, .7);
    }),
    books: (count: number) => picture(`books ${count}`, 2, 2.4, (g) => { const all = ['book', 'book-2', 'book-3', 'metal', 'stone'].map(c); for (let i = 0; i < count; i += 1) { const o = ((i % 2) - .5) * .14; box(g, all[(i + count) % 5]!, -.7 + o, -.42 - i * .36, 1.4, .34, .07); box(g, PAPER, .42 + o, -.36 - i * .36, .24, .22, .03); } }),
    fire: (flicker: 0 | 1) => picture(`fire ${flicker}`, 3, 3, (g) => {
      for (let i = 0; i < 7; i += 1) disc(g, c('stone'), -1.1 + i * .37, -.35 + Math.sin((i / 6) * Math.PI) * .25, .22);
      line(g, darker(c('trunk'), .1), .28, [-.6, -.35], [.6, -.6]); line(g, c('trunk'), .28, [.6, -.35], [-.6, -.6]);
      poly(g, c('fire'), [-.62, -.6], [-.3 - flicker * .1, -1.5], [-.05, -1.2], [.1 + flicker * .12, -2.3], [.35, -1.4], [.62, -.6]); poly(g, c('note'), [-.32, -.6], [-.08, -1.2], [.06 + flicker * .05, -1.6], [.32, -.6]);
    }),
    symbol: (place: TownPlace) => picture(`symbol ${place}`, 8, 9, SYMBOL[place]),
  };
}
export type Drawings = ReturnType<typeof drawings>;

/** The land with its beach, its round road and its places, as one picture. `x` and `z` are its corner. */
export function groundOf(land: Land, paint: Paint, sharp: number): Picture & { x: number; z: number } {
  const edge = 13, { box: b } = land, k = sharp, x0 = b.x0 - edge, z0 = b.z0 - edge;
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d')!, w = Math.round((b.x1 + edge - x0) * k), h = Math.round((b.z1 + edge - z0) * k);
  canvas.width = w;
  canvas.height = h;
  const image = g.createImageData(w, h), to = image.data;
  /* How far the water is, is asked on a coarse net and read off between its knots. */
  const net = Math.max(3, Math.round(k * .6)), cols = Math.ceil(w / net) + 2, far = new Float32Array(cols * (Math.ceil(h / net) + 2));
  for (let i = 0; i < far.length; i += 1) far[i] = land.shore(((i % cols) * net) / k + x0, (Math.trunc(i / cols) * net) / k + z0);
  const grass = rgb(paint.of('grass')), other = rgb(paint.of('grass-2')), sand = rgb(paint.of('sand')), shallow = rgb(paint.of('shallow')), foam = rgb(paint.of('foam'));
  for (let y = 0, p = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, p += 4) {
    const a = x / net, c = y / net, i = Math.trunc(a), j = Math.trunc(c), s = a - i, t = c - j, o = j * cols + i;
    const d = (far[o]! * (1 - s) + far[o + 1]! * s) * (1 - t) + (far[o + cols]! * (1 - s) + far[o + cols + 1]! * s) * t;
    if (d > 10) continue;
    const colour = d > .5 ? shallow : d > 0 ? foam : d > -2 ? sand : Math.sin((x / k) * .16 + 1) + Math.sin((y / k) * .19) > .25 ? grass : other;
    to[p] = colour[0]!;
    to[p + 1] = colour[1]!;
    to[p + 2] = colour[2]!;
    to[p + 3] = d > .5 ? 200 * (1 - (d - .5) / 9.5) ** 1.6 : 255;
  }
  g.putImageData(image, 0, 0);
  g.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
  g.lineCap = g.lineJoin = 'round';
  const way = (colour: string, width: number) => {
    line(g, colour, width, ...land.road, land.road[0]!);
    for (const place of PLACES) { const c = land.centres[place]; line(g, colour, width, c.gate, [c.x, c.z]); }
    for (const place of ['plan', 'test'] as const) line(g, colour, width, [0, 0], land.centres[place].gate);
  };
  way(paint.of('way-edge'), 3.1);
  way(paint.of('way'), 2.5);
  for (const place of PLACES) {
    const { x, z, r } = land.centres[place];
    disc(g, paint.of('way-edge'), x, z, r + .3);
    disc(g, paint.of(place === 'done' ? 'wood-floor' : 'yard'), x, z, r);
    if (place === 'done') continue;
    g.strokeStyle = paint.of('yard-line');
    g.lineWidth = .14;
    for (let row = 0; row < land.rows[place]; row += 1) { g.beginPath(); g.arc(x, z, rowOf(place, row).r + .1, Math.PI / 2 - 2.1, Math.PI / 2 + 2.1); g.stroke(); }
  }
  disc(g, paint.of('way-edge'), 0, 0, land.camp + .3);
  disc(g, mix(paint.of('yard'), paint.of('sand'), .2), 0, 0, land.camp);
  return { canvas, w: w / k, h: h / k, x: x0, z: z0 };
}
