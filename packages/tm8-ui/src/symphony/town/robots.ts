/**
 * THE AGENTS IN 3D: the bot of each teammate (`src/bots`), walking, working, asking or at rest. Bots that look the same are
 * drawn in one go. How round one is goes by how large it is on the screen, and one that is out of sight is not drawn.
 */
import * as THREE from 'three';
import { crowdBody, crowdHead, crowdMaterial, JOINT, roomLight, type CrowdBody } from '../../bots/crowd';
import type { BotCompany, BotLook } from '../../bots/resolve';
import type { Mood } from './model';
import type { Paint } from './paint';
import { Pool } from './solids';

interface Head { eyeY: number; on: Pool; seen: Pool | null }

export interface Pose { x: number; y: number; z: number; dir: number; size: number; mood: Mood | 'rests'; moving: boolean; age: number; /** How high the stool is that it sits on. */ stool?: number }

/**
 * From so many pixels on, the width of a head, it has so much of its roundness. The plainest has no life in its eyes, and only
 * its body throws a shadow.
 */
const LEVELS = [{ from: 34, fine: .5 }, { from: 12, fine: .27 }, { from: 0, fine: .12 }] as const;
const FAR = LEVELS.length - 1, BUDGET = 5;
/** How large a bot is on the land, and its head on its body. */
const SIZE = 1.42, HEAD = .56;

export class Robots {
  private light: THREE.WebGLRenderTarget;
  private skin: THREE.MeshPhysicalMaterial;
  private shine = new THREE.MeshBasicMaterial({ toneMapped: false });
  private pools = new Map<string, Pool>();
  private heads = new Map<string, Head>();
  private bodies = new Map<string, Record<keyof CrowdBody, Pool>>();
  private glows = new Map<string, THREE.Color>();
  private faces = new Map<string, number>();
  private sight = new THREE.Frustum();
  private lens = 1;
  /** How long this frame has been making heads, in ms. */
  private spent = 0;
  private seconds = 0;
  private turn = 0;
  private tilt = 0;
  private eye = new THREE.Vector3();

  constructor(private scene: THREE.Scene, renderer: THREE.WebGLRenderer, private paint: Paint) {
    this.light = roomLight(renderer);
    this.skin = crowdMaterial(this.light.texture);
    this.dress(paint);
  }
  dress(paint: Paint): void {
    this.paint = paint;
    for (const pool of this.pools.values()) pool.dispose();
    for (const all of [this.pools, this.heads, this.bodies, this.glows]) all.clear();
    this.skin.envMapIntensity = paint.night ? .3 : .42;
  }

  private pool(key: string, shape: THREE.BufferGeometry, material: THREE.Material = this.skin, shadow = true): Pool {
    const one = new Pool([{ shape, material, shadow }], this.scene);
    one.begin();
    this.pools.set(key, one);
    return one;
  }
  /** Only so much time of a frame goes into new heads. Until one is there another size of it stands in, or none for a moment. */
  private head(look: BotLook, level: number): Head | undefined {
    const key = `${look.job} ${look.company} ${look.tier} `, had = this.heads.get(key + level);
    if (had) return had;
    if (this.spent > BUDGET) return LEVELS.map((_, n) => this.heads.get(key + n)).find(Boolean);
    const from = performance.now();
    const shape = crowdHead({ ...look, finish: this.paint.finish }, this.paint.bot, LEVELS[level]!.fine, HEAD, level < FAR);
    const one: Head = { eyeY: shape.eyeY, on: this.pool(`head ${key}${level}`, shape.head, this.skin, level < FAR), seen: shape.eyes && this.pool(`eyes ${key}${level}`, shape.eyes, this.shine, false) };
    this.heads.set(key + level, one);
    this.spent += performance.now() - from;
    return one;
  }
  private body(company: BotCompany, level: number): Record<keyof CrowdBody, Pool> {
    const key = `${company} ${level}`, had = this.bodies.get(key);
    if (had) return had;
    const shape = crowdBody(company, this.paint.finish, this.paint.bot, LEVELS[level]!.fine), on = (part: keyof CrowdBody) => this.pool(`${part} ${key}`, shape[part]);
    const one = { body: on('body'), arm: on('arm'), leg: on('leg'), all: on('all') };
    this.bodies.set(key, one);
    return one;
  }
  private glow(name: string, find: () => string): THREE.Color { let one = this.glows.get(name); if (!one) { one = new THREE.Color(find()); this.glows.set(name, one); } return one; }

  begin(eye: THREE.PerspectiveCamera, height: number, camera: { turn: number; tilt: number }, seconds: number): void {
    this.sight.setFromProjectionMatrix(M.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse));
    this.lens = height / (2 * Math.tan((eye.fov * Math.PI) / 360));
    this.eye.copy(eye.position);
    this.turn = camera.turn;
    this.tilt = camera.tilt;
    this.seconds = seconds;
    this.spent = 0;
    if (this.faces.size > 1_000) this.faces.clear();
    for (const one of this.pools.values()) one.begin();
  }
  end(): void { for (const one of this.pools.values()) one.end(); }

  /** Where its body stands, for what it carries. Null: it is out of sight. */
  add(id: string, look: BotLook, { x, y, z, dir, size, mood, moving, age, stool = 0 }: Pose): THREE.Matrix4 | null {
    const asks = mood === 'asks' && !moving, works = mood === 'works' && !moving, rests = mood === 'rests', broke = mood === 'broke', quiet = (mood === 'quiet' || broke) && !moving;
    /* It looks at the person, unless it walks. */
    const had = this.faces.get(id) ?? dir, want = dir + (moving ? 0 : this.turn * .7) - had, face = had + Math.atan2(Math.sin(want), Math.cos(want)) * Math.min(1, this.seconds * 9 + .001);
    this.faces.set(id, face);
    BALL.center.set(x, y + 2 * size, z);
    BALL.radius = 5 * size;
    if (!this.sight.intersectsSphere(BALL)) return null;
    const wide = (this.lens / this.eye.distanceTo(BALL.center)) * 2 * HEAD * SIZE * size, level = LEVELS.findIndex(({ from }) => wide >= from), body = this.body(look.company, level), head = this.head(look, level);
    const swing = Math.sin(age * 11) * .75, bob = moving ? Math.abs(Math.sin(age * 11)) * .06 : works ? Math.sin(age * 9) * .012 : Math.sin(age * 2) * .015;
    /* Who rests sits on the ground. */
    const sits = rests ? .2 : stool ? JOINT.hip - .04 - stool / (SIZE * size) : 0, seated = rests || stool > 0;
    BODY.compose(P.set(x, y + (asks ? Math.abs(Math.sin(age * 4)) * .4 : 0) - sits * SIZE * size, z), Q.setFromEuler(E.set(0, face, 0)), S.setScalar(SIZE * size));
    /* One that broke off lies on its side. */
    if (broke) BODY.multiply(PART.makeRotationZ(1.32)).multiply(PART.makeTranslation(.1, -.5, 0));
    if (level === FAR) body.all.add(BODY); else {
      body.body.add(at(0, bob, 0));
      for (const s of [-1, 1]) {
        body.leg.add(at(s * JOINT.leg, JOINT.hip, 0, seated ? -1.35 : moving ? -s * swing : 0, 0, seated ? s * .2 : 0));
        const up = asks && s > 0;
        body.arm.add(up ? at(JOINT.arm + .05, JOINT.shoulder + .02 + bob, .08, 0, 0, 2.5 + Math.sin(age * 9) * .2, 1.75)
          : at(s * JOINT.arm, JOINT.shoulder + bob, 0, works ? -1.15 - s * Math.sin(age * 18) * .16 : moving ? s * swing : rests ? -.6 : 0, 0, works ? -s * .12 : s * .2));
      }
    }
    if (!head) return BODY;
    /* The person looks from above, so it lifts its face to them. One that works looks at its desk now and then, and one that is quiet hangs its head. */
    const nod = moving ? -.12 : quiet ? .06 : rests ? -.2 : works ? -.44 + Math.max(0, Math.sin(age * .7)) * .26 : -.5;
    at(0, JOINT.neck + bob, 0, nod * Math.min(1, this.tilt), asks ? 0 : Math.sin(age * .5) * .08, asks ? Math.sin(age * 4) * .07 : quiet ? .09 : 0);
    head.on.add(PART);
    if (!head.seen) return BODY;
    const open = rests || broke ? .14 : quiet ? .38 : this.seconds > 0 && (age + Math.abs(x) * 3) % 4.3 < .12 ? .1 : 1;
    PART.multiply(M.makeScale(1, open, 1).setPosition(0, head.eyeY * (1 - open), open < 1 ? .012 : 0));
    head.seen.add(PART, asks ? this.glow('asks', () => this.paint.of('eye-asks')) : quiet || rests ? this.glow('off', () => this.paint.of('eye-off')) : this.glow(look.company, () => this.paint.bot(`${look.company}-glow`)));
    return BODY;
  }

  dispose(): void { for (const pool of this.pools.values()) pool.dispose(); this.light.dispose(); this.skin.dispose(); this.shine.dispose(); }
}

const P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), E = new THREE.Euler(), M = new THREE.Matrix4(), BODY = new THREE.Matrix4(), PART = new THREE.Matrix4(), BALL = new THREE.Sphere();
/** A part of the body that stands on `BODY`, turned round its joint. */
const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, long = 1): THREE.Matrix4 => PART.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S.set(1, long, 1)).premultiply(BODY);
