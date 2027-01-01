/** THE SOLIDS OF THE TOWN: the symbol of each place, desks, trees and the parts of a robot, each put together from simple shapes into one. */
import * as THREE from 'three';
import { campSolids } from './camp-solids';
import { furnish } from './desk-solids';
import type { Kind } from './kinds';
import type { TownPlace, Work } from './model';
import { darker, lighter, type Paint } from './paint';
import { parcelSolid, signSolid } from './sign-solids';
import type { Sign } from './signs';
import type { PullState } from './status';

type Spot3 = readonly [number, number, number];
interface Heap { position: number[]; normal: number[]; color: number[] }
const heap = (): Heap => ({ position: [], normal: [], color: [] });

/** Collects shapes into one. What is added while `glow` is on does not ask for light. */
export class Solid {
  lit = heap();
  glowing = heap();
  glow = false;

  add(shape: THREE.BufferGeometry, colour: string, [x, y, z]: Spot3, [rx, ry, rz]: Spot3 = [0, 0, 0]): this {
    const flat = shape.index ? shape.toNonIndexed() : shape, c = new THREE.Color(colour), to = this.glow ? this.glowing : this.lit;
    flat.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));
    const at = flat.attributes.position!.array, n = flat.attributes.normal!.array;
    for (let i = 0; i < at.length; i += 3) { to.position.push(at[i]!, at[i + 1]!, at[i + 2]!); to.normal.push(n[i]!, n[i + 1]!, n[i + 2]!); to.color.push(c.r, c.g, c.b); }
    shape.dispose();
    flat.dispose();
    return this;
  }
  /** Boxes, rods and cones stand on `y`. */
  box(c: string, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): this { return this.add(new THREE.BoxGeometry(w, h, d), c, [x, y + h / 2, z], [rx, ry, rz]); }
  rod(c: string, top: number, foot: number, h: number, x: number, y: number, z: number, sides = 10, rx = 0, rz = 0): this { return this.add(new THREE.CylinderGeometry(top, foot, h, sides), c, [x, y + h / 2, z], [rx, 0, rz]); }
  ball(c: string, r: number, x: number, y: number, z: number, detail = 1, squash = 1, deep = 1): this { const shape = new THREE.IcosahedronGeometry(r, detail); shape.scale(1, squash, deep); return this.add(shape, c, [x, y, z]); }
  dome(c: string, r: number, x: number, y: number, z: number, sides = 22): this { return this.add(new THREE.SphereGeometry(r, sides, 9, 0, 6.29, 0, 1.571), c, [x, y, z]); }
  cone(c: string, r: number, h: number, x: number, y: number, z: number, sides = 8, rz = 0, ry = 0): this { return this.add(new THREE.ConeGeometry(r, h, sides), c, [x, y, z], [0, ry, rz]); }
  ring(c: string, r: number, thick: number, x: number, y: number, z: number, rx = 0): this { return this.add(new THREE.TorusGeometry(r, thick, 8, 28), c, [x, y, z], [rx, 0, 0]); }
  turned(c: string, outline: readonly (readonly [number, number])[]): this { return this.add(new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 22), c, [0, 0, 0]); }
  bar(c: string, r: number, a: Spot3, b: Spot3): this {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b), along = to.clone().sub(from), length = along.length();
    const turn = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.normalize())), mid = from.add(to).multiplyScalar(.5);
    return this.add(new THREE.CylinderGeometry(r, r, length, 8), c, [mid.x, mid.y, mid.z], [turn.x, turn.y, turn.z]);
  }
  tick(c: string, x: number, y: number, z: number, s: number): this { return this.bar(c, .24 * s, [x - 1.1 * s, y, z], [x - .3 * s, y - .85 * s, z]).bar(c, .24 * s, [x - .3 * s, y - .85 * s, z], [x + 1.2 * s, y + .95 * s, z]); }
}

const WHITE = new THREE.Color('white');
function shapeOf(from: Heap): THREE.BufferGeometry {
  const shape = new THREE.BufferGeometry();
  for (const key of ['position', 'normal', 'color'] as const) shape.setAttribute(key, new THREE.Float32BufferAttribute(from[key], 3));
  return shape;
}

/** One solid drawn at many places in one go: `begin`, then `add` for each, then `end`. */
export class Pool {
  private parts: { shape: THREE.BufferGeometry; material: THREE.Material; mesh: THREE.InstancedMesh | null }[];
  private room = 0;
  private count = 0;
  constructor(solid: Solid, private scene: THREE.Scene, lit: THREE.Material, glowing: THREE.Material) {
    this.parts = ([[solid.lit, lit], [solid.glowing, glowing]] as const).filter(([from]) => from.position.length > 0).map(([from, material]) => ({ shape: shapeOf(from), material, mesh: null }));
    this.grow(16, lit);
  }
  private grow(room: number, lit?: THREE.Material): void {
    for (const part of this.parts) {
      const old = part.mesh, mesh = new THREE.InstancedMesh(part.shape, part.material, room), light = old ? old.receiveShadow : part.material === lit;
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = light;
      mesh.setColorAt(0, WHITE);
      if (old) { mesh.instanceMatrix.array.set(old.instanceMatrix.array); mesh.instanceColor!.array.set(old.instanceColor!.array); this.scene.remove(old); old.dispose(); }
      part.mesh = mesh;
      this.scene.add(mesh);
    }
    this.room = room;
  }
  begin(): void { this.count = 0; }
  add(at: THREE.Matrix4, colour: THREE.Color = WHITE): void {
    if (this.count >= this.room) this.grow(this.room * 2);
    for (const { mesh } of this.parts) { mesh!.setMatrixAt(this.count, at); mesh!.setColorAt(this.count, colour); }
    this.count += 1;
  }
  end(): void { for (const { mesh } of this.parts) { mesh!.count = this.count; mesh!.visible = this.count > 0; mesh!.instanceMatrix.needsUpdate = true; mesh!.instanceColor!.needsUpdate = true; } }
  dispose(): void { for (const { mesh, shape } of this.parts) { this.scene.remove(mesh!); mesh!.dispose(); shape.dispose(); } }
}

export function solidsOf(paint: Paint) {
  const c = paint.of, WOOD = c('wood'), CREAM = c('cream'), INK = c('ink'), SLATE = c('slate'), GOLD = c('gold'), PAPER = c('paper'), METAL = c('metal'), BRICK = c('brick'), STONE = c('stone'), D = darker, L = lighter;
  const one = (build: (s: Solid) => unknown): Solid => { const s = new Solid(); build(s); return s; };
  const SYMBOL: Readonly<Record<TownPlace, (s: Solid) => void>> = {
    plan: (s) => {
      for (const x of [-2.5, 2.5]) s.rod(D(WOOD), .2, .24, 5.6, x, 0, 0, 8);
      s.box(WOOD, 6, 4, .3, 0, 1.7, 0).box(CREAM, 5.5, 3.5, .12, 0, 1.95, .16);
      const notes: [number, number, string][] = [[-1.9, 4.2, 'note'], [-.6, 4.1, 'note'], [.75, 4.2, 'note-2'], [2, 4.1, 'note'], [-1.8, 2.6, 'note-3'], [-.5, 2.7, 'note'], [.8, 2.6, 'note']];
      notes.forEach(([x, y, note], i) => s.box(c(note), .98, 1.12, .07, x, y - .1, .24, 0, 0, ((i % 3) - 1) * .05));
      s.box(SLATE, 6.8, .3, 1.5, 0, 5.7, 0);
    },
    find: (s) => {
      s.rod(CREAM, 2.3, 2.45, 2.6, 0, 0, 0, 22).rod(D(CREAM, .1), 2.6, 2.6, .35, 0, 0, 0, 22).box(D(WOOD), 1, 1.6, .2, 0, .1, 2.36).rod(D(SLATE), 2.55, 2.55, .32, 0, 2.6, 0, 22).dome(SLATE, 2.4, 0, 2.9, 0);
      s.bar(INK, .62, [.2, 3.7, .3], [2.6, 5.7, 1.5]).bar(GOLD, .74, [2.35, 5.5, 1.38], [2.7, 5.8, 1.55]);
      s.glow = true;
      s.bar(L(c('note-3'), .3), .52, [2.66, 5.76, 1.53], [2.76, 5.84, 1.58]);
    },
    design: (s) => {
      s.turned(SLATE, [[0, 0], [1.25, 0], [1.7, 2.5], [1.95, 2.5], [1.95, 3], [1.5, 3], [1.4, 2.4], [0, 2.4]]);
      s.bar(GOLD, .5, [.3, 2, 0], [1.35, 6.4, 0]).cone(c('peach'), .5, 1.15, 1.48, 6.93, 0, 8, -.235).cone(INK, .2, .46, 1.57, 7.3, 0, 8, -.235);
      s.bar(D(WOOD, .1), .2, [-.35, 2, .1], [-1.25, 5.7, .1]).bar(METAL, .3, [-1.22, 5.6, .1], [-1.36, 6.2, .1]).ball(c('rose'), .46, -1.5, 6.75, .1, 1, 1.5).bar(CREAM, .16, [.1, 2, -.6], [-.1, 5.2, -1]);
    },
    build: (s) => {
      s.box(METAL, 2.4, .4, 2.4, -1, 0, 0);
      for (const x of [-1.5, -.5]) for (const z of [-.5, .5]) s.box(GOLD, .16, 7, .16, x, .4, z);
      for (let i = 0; i < 7; i += 1) s.bar(GOLD, .06, [-1.5, .5 + i, .5], [-.5, 1.5 + i, .5]).bar(GOLD, .06, [-.5, .5 + i, -.5], [-.5, 1.5 + i, .5]).bar(GOLD, .06, [-1.5, .5 + i, .5], [-1.5, 1.5 + i, -.5]);
      s.box(D(GOLD, .1), 7.2, .36, .7, .1, 7.4, 0).box(CREAM, 1.1, 1, 1.1, -1, 6.6, .7).cone(GOLD, .6, 1.4, -1, 8.4, 0, 4, 0, .78).bar(INK, .05, [-1, 9, 0], [3.4, 7.75, 0]).bar(INK, .05, [-1, 9, 0], [-3.3, 7.75, 0]).box(SLATE, 1.1, 1, 1, -3, 6.7, 0).bar(INK, .05, [2.7, 7.4, 0], [2.7, 4, 0]);
      s.box(BRICK, 1.6, .9, 1.1, 2.7, 3.1, 0).box(BRICK, 1.5, .65, .9, 1.7, 0, .4).box(L(BRICK, .15), 1.4, .65, .9, 3.3, 0, .4).box(L(BRICK, .15), 1.5, .65, .9, 2.4, .66, .4);
    },
    test: (s) => {
      const glass = L(c('note-3'), .55);
      s.turned(L(glass, .4), [[0, .1], [2.5, .1], [2.45, .5], [2.35, .6]]).turned(c('flask'), [[2.35, .55], [1.35, 2.5], [0, 2.5]]).turned(c('bubble'), [[0, 2.53], [1.32, 2.53]]).ring(SLATE, 2.45, .14, 0, .3, 0, Math.PI / 2);
      for (let i = 0; i < 6; i += 1) { const a = (i / 6) * 6.283 + .5, x = Math.sin(a), z = Math.cos(a); s.bar(glass, .07, [x * 1.35, 2.5, z * 1.35], [x * .68, 3.8, z * .68]).bar(glass, .07, [x * .68, 3.8, z * .68], [x * .68, 5.7, z * .68]); }
      s.ring(glass, .68, .09, 0, 3.8, 0, Math.PI / 2).ring(SLATE, .8, .2, 0, 5.75, 0, Math.PI / 2).ball(c('bubble'), .34, .1, 6.6, 0).ball(c('bubble'), .22, -.35, 7.3, .1);
      for (const [x, y, z, r] of [[-.9, 1.4, 1.5, .24], [.8, 1.1, 1.75, .18], [.1, 1.9, 1.35, .16]] as const) s.ball(L(c('bubble'), .5), r, x, y, z);
    },
    review: (s) => {
      s.box(STONE, 5, .5, 2, .2, 0, 0).rod(SLATE, .24, .3, 1.8, -.4, .4, 0, 8).ring(SLATE, 2.3, .32, -.4, 4.4, 0).rod(L(c('note-3'), .55), 2.15, 2.15, .12, -.4, 4.34, 0, 28, Math.PI / 2).bar(D(WOOD), .42, [1.35, 2.7, 0], [3, .9, 0]);
      s.tick(c('tick'), -.4, 4.4, .22, .95).tick(c('tick'), -.4, 4.4, -.22, .95);
    },
    done: (s) => {
      s.rod(STONE, 1.7, 1.85, .9, 0, 0, 0, 18).rod(L(STONE, .3), 1.25, 1.35, .6, 0, .9, 0, 18);
      s.turned(GOLD, [[0, 1.5], [.85, 1.5], [.8, 1.8], [.26, 2.05], [.26, 2.7], [.9, 3.1], [1.5, 4.1], [1.68, 5.6], [1.45, 5.6], [1.2, 4.2], [0, 3.4]]).ring(L(GOLD, .3), 1.6, .13, 0, 5.62, 0, Math.PI / 2);
      for (const x of [-1.75, 1.75]) s.ring(D(GOLD, .1), .75, .16, x, 4.6, 0);
      s.tick(PAPER, 0, 4.6, 1.42, .55);
    },
    docs: (s) => {
      const book = (colour: string, w: number, h: number, d: number, y: number, ry: number) => s.box(c(colour), w, h, d, 0, y, 0, ry).box(PAPER, w - .5, h - .36, d + .02, Math.cos(ry) * .3, y + .18, -Math.sin(ry) * .3, ry).box(PAPER, .1, h - .36, d - .5, (Math.cos(ry) * w) / 2, y + .18, (-Math.sin(ry) * w) / 2, ry);
      book('book', 5.4, 1.2, 3.8, 0, .06); book('book-2', 4.9, 1.1, 3.5, 1.2, -.09); book('book-3', 5, 1.15, 3.6, 2.3, .1);
      for (const x of [-1, 1]) s.box(INK, 2.5, .12, 3, x * 1.2, 3.75, 0, 0, .35, x * .22).box(PAPER, 2.3, .3, 2.8, x * 1.18, 3.85, .02, 0, .35, x * .22);
    },
  };

  const grey = (t: number) => D(PAPER, t), y = 1.66;
  return {
    symbol: (place: TownPlace) => one(SYMBOL[place]),
    desk: (kind: Kind, open: boolean) => one((s) => furnish(s, kind, open, paint)),
    sign: (sign: Sign) => one((s) => signSolid(s, sign, paint)),
    parcel: (state: PullState) => one((s) => parcelSolid(s, state, paint)),
    round: () => one((s) => s.rod(c('round-edge'), 1, 1, .07, 0, 0, 0, 56).rod(c('round'), .965, .965, .1, 0, 0, 0, 56)),
    podium: () => one((s) => s.rod(c('round-edge'), 1.35, 1.45, .36, 0, 0, 0, 28).rod(c('spoke'), 1.25, 1.25, .38, 0, 0, 0, 28)),
    pole: () => one((s) => s.rod(c('trunk'), .07, .09, 5.9, 0, 0, 0, 8).ball(GOLD, .16, 0, 5.9, 0)),
    flag: () => one((s) => s.box(PAPER, 1.7, 1, .07, .9, 4.75, 0)),
    spoke: () => one((s) => s.box(c('spoke'), 1, .03, .2, .5, 0, 0)),
    rope: () => one((s) => s.box(c('foam'), 1, .05, .24, .5, 0, 0)),
    sprout: (kind: number) => one((s) => { const leaf = D(c(['leaf', 'leaf-2', 'leaf'][kind]!), .12); s.rod(c('trunk'), .1, .15, .7, 0, 0, 0, 6).ball(leaf, .82, 0, 1.3, 0, 1, 1.1).ball(L(leaf, .12), .45, .3, 1.8, .22); }),
    tree: (kind: number) => one((s) => {
      const leaf = c(['leaf', 'leaf-2', 'leaf-3'][kind]!);
      s.rod(c('trunk'), .13, .19, .9, 0, 0, 0, 6);
      if (kind === 2) for (let i = 0; i < 3; i += 1) s.rod(i % 2 ? leaf : D(leaf, .08), .05, 1.05 - i * .24, 1.05, 0, .6 + i * .68, 0, 8); else s.ball(leaf, 1, 0, 1.65, 0, 1, 1.1).ball(L(leaf, .1), .56, .4, 2.2, .2);
    }),
    books: (count: number) => one((s) => { const all = ['book', 'book-2', 'book-3', 'metal', 'stone'].map(c); for (let i = 0; i < count; i += 1) { const turn = ((i % 3) - 1) * .2; s.box(all[(i + count) % 5]!, 1.3, .3, .95, 0, i * .31, 0, turn).box(PAPER, 1.2, .18, .97, .08, i * .31 + .06, 0, turn); } }),
    camp: () => one((s) => { for (let i = 0; i < 9; i += 1) { const a = (i / 9) * 6.283; s.ball(STONE, .34, Math.sin(a) * 1.25, .12, Math.cos(a) * 1.25, 1, .75); } s.bar(D(c('trunk'), .1), .17, [-.75, .18, .3], [.7, .5, -.3]).bar(c('trunk'), .17, [.75, .18, .3], [-.7, .5, -.3]); }),
    flame: () => one((s) => { s.glow = true; s.cone(c('fire'), .55, 1.7, 0, 1.1, 0, 7).cone(c('note'), .34, 1.15, 0, .95, .22, 7).cone(c('fire'), .3, 1, .38, .8, -.1, 6); }),
    ...campSolids(one, paint),
    /** Each part is a pool of its own, so every robot can move. What is white or grey takes the colour of the model. */
    robot: {
      body: () => one((s) => s.rod(PAPER, .3, .38, .62, 0, .34, 0).box(grey(.35), .42, .34, .16, 0, .48, -.36)),
      head: () => one((s) => s.box(CREAM, .86, .66, .66, 0, 1, 0).box(INK, .7, .4, .06, 0, 1.12, .32).rod(STONE, .08, .08, .94, 0, .88, 0, 8, 0, Math.PI / 2)),
      eyes: () => one((s) => { s.glow = true; s.box(PAPER, .13, .16, .04, -.16, 1.25, .36).box(PAPER, .13, .16, .04, .16, 1.25, .36); }),
      arm: () => one((s) => s.rod(grey(.15), .08, .08, .4, 0, -.4, 0, 6).ball(grey(.38), .11, 0, -.4, 0, 0)),
      leg: () => one((s) => s.rod(SLATE, .09, .09, .3, 0, -.3, 0, 6).ball(INK, .12, 0, -.3, 0, 0)),
      pack: () => one((s) => { const bag = c('trunk'); s.box(bag, .68, .6, .3, 0, .42, -.5); for (const x of [-.2, .2]) s.box(D(bag, .2), .08, .56, .05, x, .42, .3); }),
      'pack-full': () => one((s) => { const bag = c('trunk'); s.box(bag, .98, .8, .46, 0, .36, -.58).box(D(bag, .15), .5, .3, .2, 0, .4, -.86).bar(c('leaf'), .17, [-.62, 1.16, -.5], [.62, 1.16, -.5]); for (const x of [-.2, .2]) s.box(D(bag, .2), .08, .56, .05, x, .42, .3); }),
      lead: () => one((s) => s.rod(PAPER, .46, .38, .3, 0, y, 0, 14).rod(grey(.7), .47, .47, .08, 0, y, 0, 14).box(grey(.7), .62, .06, .34, 0, y, .46)),
      build: () => one((s) => s.dome(PAPER, .45, 0, y, 0, 14).rod(grey(.15), .6, .6, .07, 0, y, .04, 16).box(PAPER, .13, .1, .84, 0, y + .39, 0)),
      design: () => one((s) => s.rod(PAPER, .42, .56, .2, .08, y, 0, 14, 0, .14).ball(grey(.7), .07, .08, y + .24, 0, 0)),
      words: () => one((s) => s.rod(PAPER, .4, .45, .16, 0, y, 0, 14).box(PAPER, .07, .8, .2, .38, y + .08, 0, 0, 0, -.4)),
      check: () => one((s) => s.dome(PAPER, .44, 0, y, 0, 14).box(grey(.15), .62, .07, .5, 0, y, .52)),
      find: () => one((s) => s.rod(PAPER, .32, .38, .34, 0, y, 0, 12).rod(PAPER, .7, .7, .06, 0, y, 0, 18).rod(grey(.7), .39, .39, .09, 0, y + .06, 0, 12)),
    } satisfies Record<'body' | 'head' | 'eyes' | 'arm' | 'leg' | 'pack' | 'pack-full' | Work, () => Solid>,
  };
}
