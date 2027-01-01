/**
 * A BOT FOR A CROWD: the head `bot-model` builds, melted into one shape with its colours in it, so that hundreds stand
 * in one place and each look is drawn in one go. How glossy each part is goes with its colour, and one material reads
 * both. The eyes are a shape of their own, because they close and change colour. Here a bot also gets what it does not
 * have on its stage: a small body, arms to work with and legs to walk on.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildBot, PART, SHELL, type BotModelLook } from './bot-model';
import { familyOf, jobOf } from './characters';
import type { BotFinish } from './finish-store';
import type { BotCompany } from './resolve';

type Colour = (name: string) => string;

/** The room a bot is seen in: what its gloss mirrors. */
export function roomLight(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const room = new RoomEnvironment(), pmrem = new THREE.PMREMGenerator(renderer), light = pmrem.fromScene(room, .04);
  room.dispose();
  pmrem.dispose();
  return light;
}

/** One material for every part of every bot. `surface`: roughness, metalness, clearcoat and the roughness of that. */
export function crowdMaterial(light: THREE.Texture): THREE.MeshPhysicalMaterial {
  const all = new THREE.MeshPhysicalMaterial({ vertexColors: true, clearcoat: 1, envMap: light });
  /* Glass lets a part of the dots behind it through, so nothing has to be drawn from back to front. */
  all.alphaToCoverage = true;
  all.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 surface;\nvarying vec4 vSurface;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = surface;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vSurface;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurface.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat = vSurface.z;\nmaterial.clearcoatRoughness = clamp(vSurface.w + geometryRoughness, .0525, 1.);');
  };
  return all;
}

/** Many meshes as one shape, seen from `root` and moved by `by`. */
function melt(root: THREE.Object3D, take: (mesh: THREE.Mesh) => boolean, by: THREE.Matrix4): THREE.BufferGeometry {
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>[] = [];
  root.traverse((one) => { if (one instanceof THREE.Mesh && take(one)) meshes.push(one as (typeof meshes)[number]); });
  let points = 0, corners = 0;
  for (const { geometry: g } of meshes) { points += g.attributes.position!.count; corners += g.index?.count ?? g.attributes.position!.count; }
  const position = new Float32Array(points * 3), normal = new Float32Array(points * 3), color = new Uint16Array(points * 4), surface = new Uint8Array(points * 4);
  const index = points > 65_535 ? new Uint32Array(corners) : new Uint16Array(corners), v = new THREE.Vector3(), m = new THREE.Matrix4(), turn = new THREE.Matrix3();
  let p = 0, c = 0;
  for (const { geometry: g, material, matrixWorld } of meshes) {
    const at = g.attributes.position!, n = g.attributes.normal!, { r, g: green, b } = material.color, from = p;
    m.multiplyMatrices(by, matrixWorld);
    turn.getNormalMatrix(m);
    for (let i = 0; i < at.count; i += 1, p += 1) {
      v.fromBufferAttribute(at, i).applyMatrix4(m).toArray(position, p * 3);
      v.fromBufferAttribute(n, i).applyMatrix3(turn).normalize().toArray(normal, p * 3);
      color.set([r * 65_535, green * 65_535, b * 65_535, material.opacity * 65_535], p * 4);
      surface.set([material.roughness * 255, material.metalness * 255, material.clearcoat * 255, material.clearcoatRoughness * 255], p * 4);
    }
    for (let i = 0, many = g.index?.count ?? at.count; i < many; i += 1, c += 1) index[c] = from + (g.index ? g.index.getX(i) : i);
  }
  const all = new THREE.BufferGeometry();
  all.setAttribute('position', new THREE.BufferAttribute(position, 3));
  all.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  all.setAttribute('color', new THREE.BufferAttribute(color, 4, true));
  all.setAttribute('surface', new THREE.BufferAttribute(surface, 4, true));
  all.setIndex(new THREE.BufferAttribute(index, 1));
  return all;
}

/** The head stands on its lowest neck ring, at 0. `eyeY` is the middle of its eyes. Without `eyes` they are a part of the head, and stay as they are. */
export interface CrowdHead { head: THREE.BufferGeometry; eyes: THREE.BufferGeometry | null; eyeY: number }
export function crowdHead(look: Omit<BotModelLook, 'effort'>, colour: Colour, fine: number, size: number, alive = true): CrowdHead {
  const bot = buildBot({ ...look, effort: 0 }, colour, fine), own = bot.head.scale.y, eyes = new Set<THREE.Mesh>(bot.eyes);
  const lift = -(bot.foot * own + bot.rest), by = new THREE.Matrix4().makeScale(size, size, size).multiply(new THREE.Matrix4().makeTranslation(0, lift, 0));
  const made = { head: melt(bot.root, (mesh) => !alive || !eyes.has(mesh), by), eyes: alive ? melt(bot.root, (mesh) => eyes.has(mesh), by) : null, eyeY: (familyOf(jobOf(look.job)!.fam).face[2] * own + bot.rest + lift) * size };
  /* They shine in the one colour they are given. */
  for (const key of ['color', 'surface', 'normal']) made.eyes?.deleteAttribute(key);
  bot.dispose();
  return made;
}

/** Where the parts of a body meet: the height of hips, shoulders and neck, and how far legs and arms are from the middle. */
export const JOINT = { hip: .38, shoulder: .74, neck: .82, leg: .17, arm: .37 } as const;
/** `all` is the three together at rest, for one that is seen from far away. */
export interface CrowdBody { body: THREE.BufferGeometry; arm: THREE.BufferGeometry; leg: THREE.BufferGeometry; all: THREE.BufferGeometry }
export function crowdBody(company: BotCompany, finish: BotFinish, colour: Colour, fine: number): CrowdBody {
  const made: { dispose(): void }[] = [], around = (pieces: number, least: number) => Math.max(least, Math.round(pieces * fine));
  const mat = (name: string, props: THREE.MeshPhysicalMaterialParameters) => { const one = new THREE.MeshPhysicalMaterial({ color: colour(name), ...props }); made.push(one); return one; };
  const shell = mat(company, SHELL[finish]), deep = mat(`${company}-deep`, SHELL[finish]), ink = mat('ink', PART[finish]);
  const put = (to: THREE.Object3D, shape: THREE.BufferGeometry, material: THREE.Material, y: number, z = 0, sy = 1, sz = 1) => { const mesh = new THREE.Mesh(shape, material); mesh.position.set(0, y, z); mesh.scale.set(1, sy, sz); made.push(shape); to.add(mesh); };
  const ball = (r: number) => new THREE.SphereGeometry(r, around(24, 5), around(14, 3)), rod = (top: number, foot: number, h: number) => new THREE.CylinderGeometry(top, foot, h, around(20, 5), 1, true);
  const body = new THREE.Group(), arm = new THREE.Group(), leg = new THREE.Group(), all = new THREE.Group();
  const outline = ([[0, .27], [.2, .28], [.3, .34], [.34, .45], [.33, .6], [.27, .75], [.2, .83], [0, .84]] as const).map(([x, y]) => new THREE.Vector2(x, y));
  put(body, new THREE.LatheGeometry(outline, around(36, 8)), shell, 0);
  put(body, rod(.355, .355, .07), deep, .46);
  put(arm, rod(.085, .075, .34), shell, -.17);
  put(arm, ball(.09), shell, 0);
  put(arm, ball(.12), deep, -.38);
  put(leg, rod(.09, .09, .28), deep, -.14);
  put(leg, ball(.15), ink, -.3, .05, .6, 1.25);
  for (const s of [-1, 1]) {
    const left = arm.clone(), right = leg.clone();
    left.position.set(s * JOINT.arm, JOINT.shoulder, 0);
    left.rotation.z = s * .2;
    right.position.set(s * JOINT.leg, JOINT.hip, 0);
    all.add(left, right);
  }
  all.add(body.clone());
  const as = new THREE.Matrix4(), every = () => true, done = { body: melt(body, every, as), arm: melt(arm, every, as), leg: melt(leg, every, as), all: melt(all, every, as) };
  for (const one of made) one.dispose();
  return done;
}
