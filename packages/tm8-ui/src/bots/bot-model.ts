/**
 * THE 3D BOT: a real three.js model built from the same parts as `BotDrawing`.
 * Loaded only when a stage is on screen, so three.js stays out of the main chunk.
 *
 * A head is its flat outline PUFFED UP: each outline point is pushed in and forward
 * along a superellipse, which is why the two drawings always share a silhouette.
 * `front(x, y)` is the same formula read backwards, and it is what lets the visor and
 * the eyes lie on a curved face.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EYES, familyOf, jobOf, sideOf, topOf, underOf, type BotPart, type Family, type Point } from './characters';
import type { BotFinish } from './finish-store';
import { COMPANY, type BotCompany, type BotEffort, type BotTier } from './resolve';

export interface BotModelLook { job: string; company: BotCompany; tier: BotTier; effort: BotEffort; finish: BotFinish }
export interface BotModel {
  root: THREE.Group;
  head: THREE.Group;
  /** Where the head rests, for a hover that comes back to it. */
  rest: number;
  dispose(): void;
}

const SHELL: Readonly<Record<BotFinish, THREE.MeshPhysicalMaterialParameters>> = {
  toy: { roughness: .28, clearcoat: .9, clearcoatRoughness: .18 },
  clay: { roughness: .92 },
};
const PART: Readonly<Record<BotFinish, THREE.MeshPhysicalMaterialParameters>> = {
  toy: { roughness: .38, clearcoat: .5, clearcoatRoughness: .25 },
  clay: { roughness: .95 },
};
const SIZE: Readonly<Record<BotTier, number>> = { 1: .84, 2: .92, 3: 1, 4: 1.07 };
const TAU = Math.PI * 2;
const lathe = (pts: readonly Point[], around: number) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), around);

/** How far the outline reaches from the centre, by angle. */
function reach(pts: readonly Point[], steps: number): number[] {
  return Array.from({ length: steps }, (_, i) => {
    const c = Math.cos(i / steps * TAU), s = Math.sin(i / steps * TAU);
    let best = 0;
    pts.forEach((a, k) => {
      const b = pts[(k + 1) % pts.length]!, ex = b[0] - a[0], ey = b[1] - a[1], den = c * ey - s * ex;
      if (Math.abs(den) < 1e-9) return;
      const far = (a[0] * ey - a[1] * ex) / den, along = (a[0] * s - a[1] * c) / den;
      if (far > 0 && along >= -1e-6 && along <= 1 + 1e-6) best = Math.max(best, far);
    });
    return best;
  });
}

function rings(pos: number[], around: number, steps: number): THREE.BufferGeometry {
  const index: number[] = [];
  for (let j = 0; j < steps; j++) {
    for (let i = 0; i < around; i++) {
      const a = j * around + i, b = j * around + (i + 1) % around;
      index.push(a, a + around, b, b, a + around, b + around);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  /* The middle is a ring of points on one spot, whose own normals are noise. */
  for (let i = 0; i < around; i++) geometry.attributes.normal!.setXYZ(i, 0, 0, 1);
  return geometry;
}

type Front = (x: number, y: number) => number;

function shell(f: Family): { geometry: THREE.BufferGeometry; front: Front } {
  const around = 120, steps = 30, out = reach(f.pts, around), pos: number[] = [];
  for (let j = 0; j <= steps; j++) {
    const a = j / steps * Math.PI, r = Math.sin(a) ** (2 / f.p), z = f.d * Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** (2 / f.p);
    for (let i = 0; i < around; i++) pos.push(r * out[i]! * Math.cos(i / around * TAU), r * out[i]! * Math.sin(i / around * TAU), z);
  }
  const geometry = rings(pos, around, steps);
  for (let i = 0; i < around; i++) geometry.attributes.normal!.setXYZ(steps * around + i, 0, 0, -1);
  const front: Front = (x, y) => {
    const t = (Math.atan2(y, x) + TAU) % TAU / TAU * around, i = Math.floor(t) % around, k = t - Math.floor(t);
    const r = Math.min(.999, Math.hypot(x, y) / (out[i]! * (1 - k) + out[(i + 1) % around]! * k));
    return f.d * (1 - r ** f.p) ** (1 / f.p);
  };
  return { geometry, front };
}

/** A skin lying on the shell, raised by `lift` and tucked in at its edge. */
function skin(edge: readonly Point[], cy: number, front: Front, lift: (r: number) => number): THREE.BufferGeometry {
  const steps = 14, pos: number[] = [];
  for (let j = 0; j <= steps; j++) {
    const r = Math.sin(j / steps * Math.PI / 2);
    for (const [x, y] of edge) pos.push(x * r, cy + y * r, front(x * r, cy + y * r) + lift(r));
  }
  return rings(pos, edge.length, steps);
}

function cutOut(pts: readonly Point[], depth: number): THREE.ExtrudeGeometry {
  const area = pts.reduce((sum, a, i) => { const b = pts[(i + 1) % pts.length]!; return sum + a[0] * b[1] - b[0] * a[1]; }, 0);
  const shape = new THREE.Shape((area < 0 ? [...pts].reverse() : pts).map(([x, y]) => new THREE.Vector2(x, y)));
  const bevel = Math.min(.05, depth * .3), flat = Math.max(.01, depth - 2 * bevel);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: flat, bevelEnabled: true, bevelSize: bevel * .8, bevelOffset: -bevel * .8, bevelThickness: bevel, bevelSegments: 4 });
  geometry.translate(0, 0, -flat / 2);
  return geometry;
}

function rodPath(pts: readonly Point[], bend = .04): THREE.CurvePath<THREE.Vector3> {
  const v = pts.map(([x, y]) => new THREE.Vector3(x, y, 0)), path = new THREE.CurvePath<THREE.Vector3>();
  let from = v[0]!;
  for (let i = 1; i < v.length - 1; i++) {
    const at = v[i]!;
    const near = (to: THREE.Vector3) => at.clone().add(to.clone().sub(at).setLength(Math.min(bend, at.distanceTo(to) / 2)));
    const a = near(v[i - 1]!), b = near(v[i + 1]!);
    if (from.distanceTo(a) > 1e-4) path.add(new THREE.LineCurve3(from, a));
    path.add(new THREE.QuadraticBezierCurve3(a, at, b));
    from = b;
  }
  path.add(new THREE.LineCurve3(from, v[v.length - 1]!));
  return path;
}

/**
 * `colour(name)` answers a `--pn-bot-*` token as a colour string: §14 keeps raw
 * colours out of source, and three.js cannot read a CSS variable.
 */
export function buildBot(look: BotModelLook, colour: (name: string) => string): BotModel {
  const job = jobOf(look.job) ?? jobOf('worker')!, fam = familyOf(job.fam);
  const made: { dispose(): void }[] = [];
  const mats = new Map<string, THREE.MeshPhysicalMaterial>();
  const mat = (name: string, props: THREE.MeshPhysicalMaterialParameters, key: string) => {
    const id = `${key}/${name}`;
    let found = mats.get(id);
    if (!found) { found = new THREE.MeshPhysicalMaterial({ color: colour(name), ...props }); mats.set(id, found); made.push(found); }
    return found;
  };
  const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, shadow = true) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = shadow;
    parent.add(mesh);
    made.push(geometry);
    return mesh;
  };

  const root = new THREE.Group(), head = new THREE.Group(), topper = new THREE.Group();
  root.name = job.id;
  root.add(head);

  // The head, its visor and its eyes.
  const { geometry, front } = shell(fam);
  add(head, geometry, mat(look.company, SHELL[look.finish], 'shell'));
  const [a, b, faceY] = fam.face, box = 3.4;
  const edge = Array.from({ length: 72 }, (_, i): Point => {
    const c = Math.cos(i / 72 * TAU), s = Math.sin(i / 72 * TAU);
    return [a * Math.sign(c) * Math.abs(c) ** (2 / box), b * Math.sign(s) * Math.abs(s) ** (2 / box)];
  });
  const lift = (r: number) => .075 * (1 - r ** 6) - .012;
  add(head, skin(edge, faceY, front, lift), mat('visor', { roughness: .12, clearcoat: 1, clearcoatRoughness: .06 }, 'visor'));
  const glow = mat(`${look.company}-glow`, { emissive: colour(`${look.company}-glow`), emissiveIntensity: .9, roughness: .5 }, 'eye');
  for (const s of [-1, 1]) {
    const eye = cutOut(EYES[COMPANY[look.company].eye].map(([x, y]): Point => [s * x * 1.12, y * 1.12]), .1);
    const at = eye.attributes.position!;
    for (let i = 0; i < at.count; i++) {
      const x = s * a * .46 + at.getX(i), y = faceY + at.getY(i);
      at.setXYZ(i, x, y, front(x, y) + lift(Math.min(1, Math.max(Math.abs(x) / a, Math.abs(y - faceY) / b))) + at.getZ(i));
    }
    eye.computeVertexNormals();
    add(head, eye, glow, 0, 0, 0, false);
  }
  if (!job.head) {
    for (const s of [-1, 1]) {
      const ear = add(head, lathe([[0, -.12], [.2, -.12], [.24, -.08], [.24, .06], [.18, .12], [0, .12]], 40), mat(`${look.company}-deep`, SHELL[look.finish], 'shell'), s * (sideOf(fam) + .02), faceY);
      ear.rotation.z = -s * Math.PI / 2;
    }
  }

  // What it wears.
  const wear = (p: BotPart) => {
    const clear = (p.k === 'D' || p.k === 'P') && p.alpha !== undefined;
    const m = clear
      ? mat(p.c, { roughness: .08, clearcoat: 1, transparent: true, opacity: p.alpha!, side: THREE.DoubleSide }, 'glass')
      : mat(p.c, { ...PART[look.finish], ...(p.k === 'S' && p.half ? { side: THREE.DoubleSide } : {}) }, p.k === 'S' && p.half ? 'dome' : 'part');
    const z = p.z ?? 0;
    switch (p.k) {
      case 'B': {
        const mesh = add(topper, new RoundedBoxGeometry(p.w, p.h, p.d, 4, Math.min(p.rad ?? .04, p.w / 2.01, p.h / 2.01, p.d / 2.01)), m, p.x, p.y, z);
        mesh.rotation.set(0, p.ry ?? 0, p.r ?? 0);
        break;
      }
      case 'Y': {
        const top = p.rt ?? p.r, e = p.rt === undefined ? Math.min(.05, p.h / 2.2, p.r / 2) : .012, h = p.h / 2;
        const mesh = add(topper, lathe([[0, -h], [p.r - e, -h], [p.r, -h + e], [top, h - e], [Math.max(0, top - e), h], [0, h]], 48), m, p.x, p.y, z);
        mesh.scale.z = p.sz ?? 1;
        break;
      }
      case 'D': {
        const e = Math.min(.03, p.t / 2.5), h = p.t / 2;
        const mesh = add(topper, lathe([[0, -h], [p.r - e, -h], [p.r, -h + e], [p.r, h - e], [p.r - e, h], [0, h]], 40), m, p.x, p.y, z, !clear);
        mesh.rotation.x = Math.PI / 2;
        break;
      }
      case 'S': {
        const mesh = add(topper, new THREE.SphereGeometry(p.r, 40, 24, 0, TAU, 0, p.half ? Math.PI / 2 : Math.PI), m, p.x, p.y, z);
        mesh.scale.set(1, p.sy ?? 1, p.sz ?? 1);
        break;
      }
      case 'T': {
        const [from, to] = p.a ?? [0, TAU], holder = new THREE.Group();
        holder.scale.y = p.sy ?? 1;
        topper.add(holder);
        add(holder, new THREE.TorusGeometry(p.r, p.t, 16, 56, to - from), m, p.x, p.y, z).rotation.z = from;
        break;
      }
      case 'L':
        add(topper, new THREE.TubeGeometry(rodPath(p.pts, p.bend), Math.max(8, p.pts.length * 10), p.t, 12), m, 0, 0, z);
        for (const end of [p.pts[0]!, p.pts[p.pts.length - 1]!]) add(topper, new THREE.SphereGeometry(p.t, 12, 8), m, end[0], end[1], z);
        break;
      case 'P': {
        const cx = p.pts.reduce((sum, q) => sum + q[0], 0) / p.pts.length, cy = p.pts.reduce((sum, q) => sum + q[1], 0) / p.pts.length;
        const flat = cutOut(p.pts, p.d);
        flat.translate(-cx, -cy, 0);
        add(topper, flat, m, cx, cy, z, !clear).rotation.z = p.r ?? 0;
        break;
      }
    }
  };
  job.parts.filter((p) => p.only !== 2).forEach(wear);
  topper.position.y = job.head ? 0 : topOf(fam) - .05 + (job.y ?? 0);
  topper.rotation.z = job.rz ?? 0;
  head.add(topper);

  // Tier: neck rings, gold at the top, and size.
  const ring = look.tier === 4
    ? mat('ring-top', { roughness: .28, metalness: look.finish === 'toy' ? .55 : 0, clearcoat: look.finish === 'toy' ? .6 : 0 }, 'ring')
    : mat(`${look.company}-deep`, SHELL[look.finish], 'shell');
  for (let i = 0; i < look.tier; i++) {
    const r = .53 - i * .1, y = -underOf(fam) - .07 - i * .155;
    add(head, new THREE.TorusGeometry(r - .005, .075, 14, 48), ring, 0, y).rotation.x = Math.PI / 2;
    add(head, new THREE.CylinderGeometry(r, r, .1, 40), ring, 0, y);
  }
  const size = SIZE[look.tier], rest = -(1 - size) * .6;
  head.scale.setScalar(size);
  head.position.y = rest;

  // Effort: the lit part of the ring underneath.
  if (look.effort > 0) {
    const on = mat('light', { emissive: colour('light'), emissiveIntensity: .35, roughness: .4 }, 'on'), off = mat('light-off', { roughness: .7 }, 'off');
    const gap = .1, length = Math.PI / 3 - 2 * gap;
    for (let i = 0; i < 6; i++) {
      const m = i < look.effort ? on : off;
      const light = add(root, new THREE.TorusGeometry(1.02, .065, 12, 20, length), m, 0, -1.86);
      light.rotation.set(Math.PI / 2, 0, Math.PI - (i + 1) * Math.PI / 3 + gap);
      for (const end of [0, length]) add(light, new THREE.SphereGeometry(.065, 10, 8), m, 1.02 * Math.cos(end), 1.02 * Math.sin(end));
    }
  }
  return { root, head, rest, dispose: () => { for (const thing of made) thing.dispose(); } };
}
