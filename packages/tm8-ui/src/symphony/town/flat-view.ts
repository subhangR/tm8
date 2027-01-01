/** THE TOWN FROM ABOVE, drawn flat on a canvas. It works in every browser. */
import type { BotLook } from '../../bots/resolve';
import { drawings, groundOf, NECK, type Drawings, type Picture, type Stance } from './drawings';
import { PLACES, scatter, teamAt } from './model';
import type { Isle } from './sea';
import { HELPERS, pilesOf, type Marks, type OpenView } from './view';

const SQUASH = .86;

export const openFlatView: OpenView = (host, isles, camera, firstPaint) => {
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d');
  if (!g) throw new Error('This browser draws no canvas.');
  canvas.className = 'dt-world';
  host.append(canvas);
  let W = 1, H = 1, density = 1, time = 0, paint = firstPaint, art: Drawings = drawings(paint);
  const grounds = new Map<string, { shape: number; sharp: number; on: Picture & { x: number; z: number } }>();
  /** Where the island that is being drawn lies. Between two of them: nowhere, and a point is one of the sea. */
  let ox = 0, oz = 0;
  const X = (x: number) => (x + ox - camera.x) * camera.zoom + W / 2, Y = (z: number) => (z + oz - camera.z) * camera.zoom * SQUASH + H / 2;

  const groundFor = ({ id, land }: Isle) => {
    const sharp = Math.min(11, 1700 / Math.sqrt(Math.max(1, isles.length / 2)) / (land.box.x1 - land.box.x0)), had = grounds.get(id);
    /* A little less sharp is not worth another one. */
    if (had && had.shape === land.shape && sharp / had.sharp > .6 && sharp / had.sharp < 1.5) return had.on;
    const on = groundOf(land, paint, sharp);
    grounds.set(id, { shape: land.shape, sharp, on });
    return on;
  };

  const render = (seconds: number, marks: Marks) => {
    time += seconds;
    g.setTransform(density, 0, 0, density, 0, 0);
    g.fillStyle = paint.of('water');
    g.fillRect(0, 0, W, H);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    for (const isle of isles) {
      const { box } = isle.land, top = camera.zoom * 6;
      ox = isle.x;
      oz = isle.z;
      if (X(box.x1) > -top && X(box.x0) < W + top && Y(box.z1) > -top && Y(box.z0) < H + top) draw(isle, marks);
    }
    ox = oz = 0;
    for (const id of grounds.keys()) if (!isles.some((isle) => isle.id === id)) grounds.delete(id);
    if (paint.night) { g.globalAlpha = .18; g.fillStyle = paint.of('ink'); g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
  };

  const draw = (isle: Isle, { over, picked, place, isle: on }: Marks) => {
    const { land } = isle, { town } = land, s = camera.zoom, under = on === isle.id ? place : null;
    if (!town) return;
    const ground = groundFor(isle);
    g.drawImage(ground.canvas, X(ground.x), Y(ground.z), ground.w * s, ground.h * s * SQUASH);

    const seen = (x: number, z: number, r: number): boolean => { const px = X(x), py = Y(z), q = r * s; return px > -q && px < W + q && py > -q && py < H + q; };
    const oval = (x: number, z: number, r: number, squash = SQUASH) => { g.beginPath(); g.ellipse(X(x), Y(z), r * s, r * s * squash, 0, 0, 7); };
    const put = (p: Picture, x: number, z: number, size = 1) => { const w = p.w * s * size, h = p.h * s * size; g.drawImage(p.canvas, X(x) - w / 2, Y(z) - h, w, h); };
    const shade = (x: number, z: number, r: number) => { g.globalAlpha = .16; g.fillStyle = paint.of('ink'); oval(x, z, r, .42); g.fill(); g.globalAlpha = 1; };
    const mark = (x: number, z: number, r: number, squash = .76, colour = 'paper') => { g.strokeStyle = paint.of(colour); g.lineWidth = Math.max(2, .15 * s); oval(x, z, r, squash); g.stroke(); };
    const bot = (look: BotLook, stance: Stance, shut: boolean, x: number, z: number, size: number, step: 0 | 1, nod = 0) => {
      const head = art.head(look, stance === 'asks' ? 'asks' : shut ? 'shut' : 'own', s * size > 13);
      put(art.body(look.company, stance, step), x, z, size);
      if (head) { const w = head.w * s * size, h = head.h * s * size; g.drawImage(head.canvas, X(x) - w / 2, Y(z) - (NECK - (stance === 'rests' ? .2 : 0) - head.drop - nod) * s * size - h, w, h); }
    };
    /* What stands further down the screen is in front, so it is drawn last. */
    const standing: { z: number; draw(): void }[] = [];
    const stand = (z: number, draw: () => void) => standing.push({ z, draw });

    for (const place of PLACES) {
      const { x, z, r } = land.centres[place];
      if (!seen(x, z, r + 6)) continue;
      if (under === place) mark(x, z, r, SQUASH);
      stand(z + 1.6, () => { shade(x, z + 1.5, 3); put(art.symbol(place), x, z + 1.8, .96); });
    }
    for (const { angle, books } of pilesOf(town.made)) { const c = land.centres.docs, x = c.x + Math.sin(angle) * 5.4, z = c.z + Math.cos(angle) * 5.4; stand(z, () => put(art.books(books), x, z)); }
    stand(.7, () => { shade(0, .6, 1.4); put(art.fire(Math.trunc((time * 5) % 2) as 0 | 1), 0, .8); });
    for (const tree of land.trees) if (seen(tree.x, tree.z, 4)) stand(tree.z, () => put(art.tree(tree.kind), tree.x, tree.z, .75 + tree.size * .3));

    for (const team of town.teams) {
      const head = town.agents.get(team.head)!, round = land.roundAt(team.head), up = head.lead ? land.memberAt(head.lead) : null;
      if (!round) continue;
      const { x, z, r } = round;
      if (up) { g.strokeStyle = paint.of('foam'); g.lineWidth = Math.max(2, .22 * s); g.setLineDash([.6 * s, .6 * s]); g.beginPath(); g.moveTo(X(up[0]), Y(up[1])); g.lineTo(X(x), Y(z)); g.stroke(); g.setLineDash([]); }
      if (!seen(x, z, r + 2)) continue;
      const lit = [over, picked].some((id) => id !== null && (id === team.head || team.kids.includes(id) || (town.spots.has(id) && teamAt(town, town.spots.get(id)!) === team)));
      g.fillStyle = paint.of(lit ? 'paper' : 'round-edge'); oval(x, z, r); g.fill();
      g.fillStyle = paint.of('round'); oval(x, z, r - .3); g.fill();
      g.strokeStyle = g.fillStyle = paint.of('spoke');
      g.lineWidth = Math.max(1, .16 * s);
      g.beginPath();
      for (const kid of team.kids) { const at = land.memberAt(kid); if (at) { g.moveTo(X(x), Y(z)); g.lineTo(X(at[0]), Y(at[1])); } }
      g.stroke();
      oval(x, z, 1.35); g.fill();
      stand(z - .1, () => put(art.flag(head.look.company), x, z - .3));
    }
    for (const { x, z, spot, team } of land.desks()) {
      if (!seen(x, z, 4)) continue;
      const tree = spot.place === 'done', marked = picked === spot.id || over === spot.id;
      stand(z + .5, () => {
        if (marked) mark(x, z, tree ? 1.1 : 1.75, .76, team && !paint.night ? 'ink' : 'paper');
        if (tree) { shade(x, z + .3, .7); put(art.sprout(scatter(spot.id) % 3), x, z + .4); return; }
        shade(x, z + .55, 1.25);
        put(art.desk(spot.agents.length > 0), x, z + .6, team ? .92 : 1);
      });
    }
    for (const walker of land.walkers.values()) {
      const { agent, x, z, size, moving, age } = walker;
      if (!seen(x, z, 3)) continue;
      const mood = moving ? 'walks' : agent.mood, step = (moving ? Math.trunc(time * 8) % 2 : mood === 'quiet' ? 0 : Math.trunc(age * 3) % 2) as 0 | 1;
      stand(z, () => {
        shade(x, z, .5 * size);
        if (picked === agent.id || over === agent.id) mark(x, z, .85 * size, .7);
        bot(agent.look, mood === 'quiet' ? 'stands' : mood, mood === 'quiet', x, z - (mood === 'asks' ? Math.abs(Math.sin(time * 4)) * .35 : 0), 1.25 * size, step, mood === 'quiet' ? .05 : 0);
      });
      if (!moving && !walker.gone) HELPERS.slice(0, agent.helpers).forEach(([dx, dz], n) => stand(z + dz * size, () => bot(agent.look, 'works', false, x + dx * size, z + dz * size, .62 * size, (Math.trunc(age * 3 + n) % 2) as 0 | 1)));
    }
    for (const { look, x, z } of land.resting) if (seen(x, z, 3)) stand(z, () => { shade(x, z, .5); bot(look, 'rests', true, x, z, 1.1, 0); });

    standing.sort((a, b) => a.z - b.z);
    for (const one of standing) one.draw();
  };

  return {
    flat: true, render,
    resize(width, height) { W = width; H = height; density = Math.min(2, window.devicePixelRatio || 1); canvas.width = W * density; canvas.height = H * density; },
    paint(next) { paint = next; art = drawings(next); grounds.clear(); },
    project: (x, height, z) => [X(x), Y(z) - height * camera.zoom * .8],
    ground: (px, py) => [(px - W / 2) / camera.zoom + camera.x, (py - H / 2) / camera.zoom / SQUASH + camera.z],
    drag(dx, dy) { camera.x -= dx / camera.zoom; camera.z -= dy / camera.zoom / SQUASH; },
    dispose() { canvas.remove(); },
  };
};
