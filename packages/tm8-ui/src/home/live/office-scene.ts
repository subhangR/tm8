/**
 * THE OFFICE FLOOR IN 3D: a room for each project, a desk for each agent, and the
 * lounge for who is free. Loaded only when the office is on screen.
 *
 * It draws and it moves, and decides nothing: who is where comes in as a plan.
 * What is said about somebody is HTML over it, placed by `onPlaced`. Every colour
 * is a token. Thirty pictures a second are enough, and none are drawn out of sight.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildBot } from '../../bots/bot-model';
import type { BotFinish } from '../../bots/finish-store';
import type { Look, Mood } from './crew';

export interface Seat { id: string; who: string; mood: Mood; helpers: number; look: Look; /** It started a moment ago. */ fresh: boolean }
export interface Plan { rooms: readonly { key: string; name: string; seats: readonly Seat[] }[]; /** Where those without work stand, each trade by itself. */ corners: readonly { key: string; name: string; seats: readonly Seat[] }[] }
export interface Insets { top: number; right: number; bottom: number; left: number }
export interface Spot { x: number; y: number; foot: number }
export interface OfficeScene { set(plan: Plan): void; resize(width: number, height: number, insets: Insets): void; dispose(): void }

const YAW = .7, PITCH = .56, FRAME_MS = 32;
const STEP_X = 2.45, STEP_Z = 2.35, HIGH = 2.1, GAP = .9, BOT = .62, HEAD = 1.46;
const ROOM_COLOURS = 6;
const UP = new THREE.Vector3(0, 1, 0);

interface Box { w: number; d: number; cols: number }
interface Placed extends Box { x: number; z: number }
interface Figure { seat: Seat; group: THREE.Group; bot: THREE.Group; hands: THREE.Mesh[]; to: THREE.Vector3; size: number; leaves: boolean; phase: number; turn: number }

const deskRoom = (n: number): Box => { const cols = n <= 1 ? 2 : n <= 4 ? 2 : 3; return { cols, w: cols * STEP_X + .7, d: Math.max(1, Math.ceil(Math.max(n, 2) / cols)) * STEP_Z + .95 }; };
/** Four stand round a table. More have a lounge with a sofa. */
const ROUND = 4;
const cornerRoom = (n: number): Box => (n <= ROUND ? { cols: 2, w: 5.6, d: 4.9 } : { cols: 4, w: 8.6, d: 3.6 + Math.ceil(n / 4) * 1.95 });

/** Rooms fill columns from the front, each where there is most room left. So the busiest stands where no wall is before it. */
function columns(boxes: readonly Box[], cols: number): Placed[] {
  const wide = Array<number>(cols).fill(0), deep = Array<number>(cols).fill(0), where = boxes.map((box) => {
    const c = deep.indexOf(Math.min(...deep)), z = deep[c]!;
    wide[c] = Math.max(wide[c]!, box.w);
    deep[c] = z + box.d + GAP;
    return { c, z };
  });
  const from = wide.map((_, c) => wide.slice(0, c).reduce((sum, w) => sum + w + GAP, 0));
  const w = wide.reduce((sum, one) => sum + one + GAP, -GAP), d = Math.max(...deep) - GAP;
  return boxes.map((box, i) => ({ ...box, w: wide[where[i]!.c]!, x: w / 2 - from[where[i]!.c]! - wide[where[i]!.c]! / 2, z: d / 2 - where[i]!.z - box.d / 2 }));
}

/** Throws when the browser has no WebGL. */
export function openOffice(host: HTMLElement, { still, small, finish, onPlaced }: {
  still: boolean; /** On a phone: fewer pictures a second. */ small: boolean; finish: BotFinish; onPlaced(spots: ReadonlyMap<string, Spot>, unit: number): void;
}): OfficeScene {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  host.appendChild(renderer.domElement);

  const tokens = getComputedStyle(host);
  const office = (name: string) => tokens.getPropertyValue(`--pn-office-${name}`).trim() || 'gray';
  const botColour = (name: string) => tokens.getPropertyValue(`--pn-bot-${name}`).trim() || 'gray';
  const day = Number(office('light')) || 1;

  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 200);
  const towards = new THREE.Vector3(Math.sin(YAW) * Math.cos(PITCH), Math.sin(PITCH), Math.cos(YAW) * Math.cos(PITCH));
  camera.position.copy(towards).multiplyScalar(80);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const env = new RoomEnvironment(), pmrem = new THREE.PMREMGenerator(renderer), light = pmrem.fromScene(env, .04);
  scene.environment = light.texture;
  scene.environmentIntensity = .62 * day;
  env.dispose();
  pmrem.dispose();
  const sun = new THREE.DirectionalLight(office('sun'), 2.1 * day);
  sun.position.set(-14, 26, 16);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 6;
  sun.shadow.bias = -.0006;
  sun.shadow.normalBias = .04;
  scene.add(sun, sun.target, new THREE.HemisphereLight(office('air'), office('wall'), .95 * day));

  const kept: { dispose(): void }[] = [light, sun];
  const keep = <T extends { dispose(): void }>(one: T): T => { kept.push(one); return one; };
  const paints = new Map<string, THREE.MeshStandardMaterial>();
  const paint = (name: string, glow = 0): THREE.MeshStandardMaterial => {
    const key = `${name}/${glow}`;
    let found = paints.get(key);
    if (!found) {
      found = keep(new THREE.MeshStandardMaterial({ color: office(name), roughness: .78, ...(glow ? { emissive: office(name), emissiveIntensity: glow } : {}) }));
      paints.set(key, found);
    }
    return found;
  };

  /* ---- bots: each kind is built once, and drawn with one mesh for each material */
  const kinds = new Map<string, { parts: { geometry: THREE.BufferGeometry; material: THREE.Material }[]; hand: THREE.Material }>();
  const plain = (source: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry => {
    const one = new THREE.BufferGeometry(), count = source.attributes.position!.count;
    one.setAttribute('position', source.attributes.position!.clone());
    one.setAttribute('normal', source.attributes.normal!.clone());
    one.setIndex(source.index ? source.index.clone() : Array.from({ length: count }, (_, i) => i));
    return one.applyMatrix4(matrix);
  };
  const kindOf = ({ job, company, tier }: Look) => {
    const key = `${job}/${company}/${tier}`;
    const had = kinds.get(key);
    if (had) return had;
    const model = keep(buildBot({ job, company, tier, effort: 0, finish }, botColour));
    model.root.updateMatrixWorld(true);
    const by = new Map<THREE.Material, THREE.BufferGeometry[]>();
    model.root.traverse((one) => {
      if (!(one instanceof THREE.Mesh)) return;
      const material = one.material as THREE.Material;
      by.set(material, [...(by.get(material) ?? []), plain(one.geometry as THREE.BufferGeometry, one.matrixWorld)]);
    });
    const parts = [...by].map(([material, all]) => {
      const geometry = keep(mergeGeometries(all));
      all.forEach((one) => one.dispose());
      return { geometry, material };
    });
    const made = { parts, hand: keep(new THREE.MeshStandardMaterial({ color: botColour(`${company}-deep`), roughness: .5 })) };
    kinds.set(key, made);
    return made;
  };
  const botOf = (look: Look): THREE.Group => {
    const group = new THREE.Group();
    for (const { geometry, material } of kindOf(look).parts) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = !material.transparent;
      group.add(mesh);
    }
    group.scale.setScalar(BOT);
    return group;
  };

  /* ---- furniture: what stands still is one mesh for each colour */
  let floor = new THREE.Group(), floorMade: { dispose(): void }[] = [];
  const ball = keep(new THREE.SphereGeometry(.1, 16, 12));
  const ringShape = keep(new THREE.RingGeometry(.7, .78, 56).rotateX(-Math.PI / 2));
  const beamShape = keep(new THREE.CylinderGeometry(.5, .95, 4.2, 40, 1, true));
  const beamPaint = keep(new THREE.MeshBasicMaterial({ color: office('on'), transparent: true, opacity: .2, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
  const rings = { work: paint('on', .5), start: paint('on', .9), ask: paint('ask', .9), quiet: paint('off'), free: paint('off') } satisfies Record<Mood, THREE.Material>;
  const at = (x: number, y: number, z: number, turn = 0) => new THREE.Matrix4().makeRotationY(turn).setPosition(x, y, z);

  const buildFloor = (plan: Plan, placed: readonly Placed[]) => {
    scene.remove(floor);
    floorMade.forEach((one) => one.dispose());
    floorMade = [];
    floor = new THREE.Group();
    const heaps = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const put = (material: THREE.Material, shape: THREE.BufferGeometry, matrix: THREE.Matrix4) => {
      heaps.set(material, [...(heaps.get(material) ?? []), plain(shape, matrix)]);
      shape.dispose();
    };
    const block = (name: string, w: number, h: number, d: number, x: number, y: number, z: number, glow = 0, round = .06) =>
      put(paint(name, glow), new RoundedBoxGeometry(w, h, d, 3, Math.min(round, w / 2.05, h / 2.05, d / 2.05)), at(x, y, z));
    const round = (name: string, r: number, h: number, x: number, y: number, z: number, top = r) => put(paint(name), new THREE.CylinderGeometry(top, r, h, 28), at(x, y, z));
    const plant = (x: number, z: number, size = 1) => {
      round('pot', .2 * size, .36 * size, x, .2 * size, z, .26 * size);
      for (let i = 0; i < 7; i++) {
        const turn = i / 7 * Math.PI * 2, leaf = new THREE.SphereGeometry(.2 * size, 12, 8).scale(.55, 1.7, .3);
        put(paint('leaf'), leaf, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(.5, turn, 0, 'YXZ')).setPosition(x + Math.sin(turn) * .16 * size, .72 * size, z + Math.cos(turn) * .16 * size));
      }
      put(paint('leaf'), new THREE.SphereGeometry(.2 * size, 12, 8).scale(.6, 1.8, .6), at(x, .86 * size, z));
    };
    const sign = (words: string, w: number, x: number, z: number) => {
      const canvas = document.createElement('canvas'), pen = canvas.getContext('2d');
      if (!pen) return;
      const tall = 128;
      canvas.width = Math.round(tall * w / .62);
      canvas.height = tall;
      pen.font = `650 78px ${tokens.fontFamily || 'sans-serif'}`;
      pen.fillStyle = office('ink');
      pen.textBaseline = 'middle';
      let said = words;
      while (said.length > 2 && pen.measureText(said).width > canvas.width - 8) said = `${said.slice(0, -2).trimEnd()}…`;
      pen.fillText(said, 4, tall / 2);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: .72, toneMapped: false }), shape = new THREE.PlaneGeometry(w, .62);
      const mesh = new THREE.Mesh(shape, material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, .06, z);
      floor.add(mesh);
      floorMade.push(texture, material, shape);
    };

    placed.forEach(({ x, z, w, d, cols }, i) => {
      const room = plan.rooms[i], corner = plan.corners[i - plan.rooms.length], left = x - w / 2, back = z - d / 2, colour = room || plan.corners.length > 1 ? `room-${i % ROOM_COLOURS + 1}` : 'lounge';
      block('base', w + .24, .3, d + .24, x, -.2, z, 0, .14);
      block(colour, w, .12, d, x, -.02, z, 0, .05);
      block('wall', w + .2, HIGH, .16, x, HIGH / 2, back - .02, 0, .07);
      block('wall', .16, HIGH, d + .2, left - .02, HIGH / 2, z, 0, .07);
      /* On the floor at the front, where nobody stands before it. */
      sign(room?.name ?? corner?.name ?? '', w - .6, x + .05, z + d / 2 - .42);
      /* Daylight on the left wall. */
      const panes = Math.max(1, Math.floor(d / 1.9));
      for (let n = 0; n < panes; n++) block('glass', .05, 1.02, 1.3, left + .07, 1.14, z - d / 2 + (n + .5) * d / panes, .35, .02);
      if (room) {
        const seats = Math.max(room.seats.length, 2);
        for (let n = 0; n < seats; n++) {
          const [dx, dz] = deskAt({ x, z, w, d, cols }, n, seats), mood = room.seats[n]?.mood;
          block('desk', 1.75, .09, .86, dx, .76, dz + .3, 0, .04);
          for (const sx of [-.72, .72]) block('wood', .09, .74, .6, dx + sx, .37, dz + .3, 0, .03);
          block('lid', .74, .035, .46, dx, .82, dz + .28, 0, .015);
          put(paint('lid'), new RoundedBoxGeometry(.74, .48, .035, 3, .016), new THREE.Matrix4().makeRotationX(.24).setPosition(dx, 1.04, dz + .55));
          put(mood === 'ask' ? paint('ask', 1.3) : mood === 'work' || mood === 'start' ? paint('on', 1.2) : paint('off'), new THREE.CircleGeometry(.085, 24), new THREE.Matrix4().makeRotationX(.24).setPosition(dx, 1.04, dz + .572));
          if (n % 3 === 1) round('sofa', .07, .15, dx + .62, .88, dz + .22);
          if (n % 4 === 2) { block('room-4', .32, .06, .24, dx - .6, .83, dz + .26, 0, .01); block('room-3', .28, .05, .22, dx - .58, .885, dz + .25, 0, .01); }
        }
        plant(x + w / 2 - .36, back + .42, 1.05);
        if (w > 7) { block('wood', 1.3, .07, .26, left + .95, .62, back + .22); block('wood', 1.3, .07, .26, left + .95, .22, back + .22); for (let b = 0; b < 6; b++) block(`room-${b % ROOM_COLOURS + 1}`, .12, .3, .2, left + .45 + b * .17, .8, back + .22, 0, .015); }
      } else if ((corner?.seats.length ?? 0) <= ROUND) {
        /* A table to stand at, and a screen on the wall behind it. */
        put(paint('base'), new THREE.CylinderGeometry(1.95, 1.95, .03, 56), at(x + .1, .055, z - .1));
        round('desk', .82, .08, x + .1, .98, z - .1);
        round('metal', .08, .92, x + .1, .5, z - .1);
        round('metal', .42, .05, x + .1, .09, z - .1);
        block('lid', .5, .03, .34, x - .1, 1.04, z - .2, 0, .012);
        round('pot', .07, .14, x + .45, 1.09, z + .05);
        block('lid', 2.5, 1.15, .08, x + .1, 1.24, back + .12, 0, .05);
        block('glass', 2.3, .96, .03, x + .1, 1.24, back + .175, .28, .02);
        for (let n = 0; n < 4; n++) block(`room-${n + 1}`, .26, .2 + (n * 7 % 4) * .15, .02, x - .62 + n * .46, .9 + (n * 7 % 4) * .075, back + .2, .25, .02);
        plant(x + w / 2 - .42, back + .46, 1.15);
      } else {
        const rug = new THREE.CylinderGeometry(1.5, 1.5, .03, 56);
        put(paint('room-5'), rug, at(left + 2.1, .055, back + 1.75));
        block('sofa', .8, .42, 2.1, left + .6, .3, back + 1.75, 0, .16);
        block('sofa', .26, .86, 2.1, left + .3, .5, back + 1.75, 0, .12);
        for (const s of [-1, 1]) block('sofa', .8, .6, .24, left + .6, .38, back + 1.75 + s * 1.02, 0, .11);
        round('wood', .5, .07, left + 2.1, .46, back + 1.75);
        round('metal', .07, .4, left + 2.1, .24, back + 1.75);
        round('pot', .08, .14, left + 2.2, .57, back + 1.65);
        block('desk', 2.5, .95, .62, x + 1.75, .5, back + .48, 0, .06);
        block('metal', .5, .55, .4, x + 1.2, 1.24, back + .46, 0, .08);
        block('ask', .1, .05, .03, x + 1.2, 1.36, back + .675, 1);
        for (let c = 0; c < 4; c++) round(`room-${c + 1}`, .07, .14, x + 1.85 + c * .22, 1.05, back + .5);
        plant(x + w / 2 - .4, back + 1.35, 1.35);
        plant(left + .42, back + .42, .95);
      }
    });
    for (const [material, all] of heaps) {
      const geometry = mergeGeometries(all), mesh = new THREE.Mesh(geometry, material);
      all.forEach((one) => one.dispose());
      mesh.castShadow = mesh.receiveShadow = true;
      floor.add(mesh);
      floorMade.push(geometry);
    }
    scene.add(floor);
  };

  const deskAt = ({ x, z, d, cols }: Placed, n: number, seats: number): [number, number] => {
    const row = Math.floor(n / cols), inRow = Math.min(cols, seats - row * cols);
    return [x + .1 + (n % cols - (inRow - 1) / 2) * STEP_X, z - d / 2 + 1.3 + row * STEP_Z];
  };
  const standAt = ({ x, z, d, cols }: Placed, n: number, seats: number): [number, number] => {
    if (seats <= ROUND) return [x + .1 + (n % 2 ? 1.5 : -1.5), z - .1 + (n < 2 ? -.72 : 1.02)];
    const row = Math.floor(n / cols);
    return [x + (n % cols - (cols - 1) / 2) * 1.95 + (row % 2 ? .5 : -.2), z - d / 2 + 3.5 + row * 1.95];
  };

  /* ---- who is there */
  const figures = new Map<string, Figure>();
  let plan: Plan = { rooms: [], corners: [] }, shape = '', size = { w: 0, h: 0 }, insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  let inColumns = 0, floorPlan: readonly Placed[] = [], unit = 1, moving = true, frame = 0, last = 0;

  /** How large the floor can be drawn in what the page leaves free, and its middle as the camera sees it. */
  const fit = (rooms: readonly Placed[]) => {
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const box = { l: Infinity, r: -Infinity, b: Infinity, t: -Infinity };
    for (const room of rooms) for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [-.35, HIGH]) {
      /* There is no wall at the front corner. */
      if (y > 0 && sx > 0 && sz > 0) continue;
      const x = room.x + sx * (room.w / 2 + .2), z = room.z + sz * (room.d / 2 + .2);
      const p = new THREE.Vector3(x, y, z), px = p.dot(right), py = p.dot(up);
      box.l = Math.min(box.l, px); box.r = Math.max(box.r, px); box.b = Math.min(box.b, py); box.t = Math.max(box.t, py);
    }
    const wide = Math.max(60, size.w - insets.left - insets.right), high = Math.max(60, size.h - insets.top - insets.bottom);
    return { scale: Math.min(wide / (box.r - box.l), high / (box.t - box.b), 104), cx: (box.l + box.r) / 2, cy: (box.b + box.t) / 2, wide, high };
  };
  const look = () => {
    if (!size.w || !size.h || floorPlan.length === 0) return;
    const { scale, cx, cy, wide, high } = fit(floorPlan);
    unit = scale;
    camera.left = cx - (insets.left + wide / 2) / scale;
    camera.right = camera.left + size.w / scale;
    camera.top = cy + (insets.top + high / 2) / scale;
    camera.bottom = camera.top - size.h / scale;
    camera.updateProjectionMatrix();
  };
  const tell = () => {
    const spots = new Map<string, Spot>(), p = new THREE.Vector3();
    const px = (y: number, of: Figure) => { p.copy(of.group.position).addScaledVector(UP, y).project(camera); return [(p.x + 1) / 2 * size.w, (1 - p.y) / 2 * size.h] as const; };
    for (const [id, one] of figures) {
      if (one.leaves) continue;
      const [x, y] = px(HEAD + 1, one), [, foot] = px(one.seat.mood === 'free' ? .3 : .5, one);
      spots.set(id, { x, y, foot });
    }
    onPlaced(spots, unit);
  };

  const enter = (seat: Seat, to: THREE.Vector3, from: THREE.Vector3 | undefined): Figure => {
    const group = new THREE.Group(), bot = botOf(seat.look), hands: THREE.Mesh[] = [];
    group.add(bot);
    bot.position.y = HEAD;
    const ring = new THREE.Mesh(ringShape, rings[seat.mood]);
    ring.position.y = .05;
    ring.name = 'ring';
    group.add(ring);
    for (const s of [-1, 1]) {
      const hand = new THREE.Mesh(ball, kindOf(seat.look).hand);
      hand.position.set(s * .26, .92, .5);
      hand.castShadow = true;
      group.add(hand);
      hands.push(hand);
    }
    for (let n = 0; n < Math.min(3, seat.helpers); n++) {
      const small = botOf({ ...seat.look, job: 'worker', tier: 1 });
      small.scale.setScalar(.2);
      small.position.set(.98, .34 + (n % 2) * .05, -.15 + n * .4);
      small.rotation.y = YAW;
      small.name = 'helper';
      group.add(small);
    }
    /* Light falls on who has just started. */
    if (seat.fresh) {
      const beam = new THREE.Mesh(beamShape, beamPaint);
      beam.position.y = 2.1;
      beam.name = 'beam';
      group.add(beam);
    }
    group.position.copy(from ?? to);
    const start = from || still ? 1 : .01;
    group.scale.setScalar(start);
    scene.add(group);
    let hash = 0;
    for (const c of seat.id) hash = (hash * 31 + c.charCodeAt(0)) % 997;
    return { seat, group, bot, hands, to, size: start, leaves: false, phase: hash / 997 * Math.PI * 2, turn: YAW * .72 };
  };
  const sameSeat = (a: Seat, b: Seat) => a.look.job === b.look.job && a.look.company === b.look.company && a.look.tier === b.look.tier && Math.min(3, a.helpers) === Math.min(3, b.helpers) && a.fresh === b.fresh;

  const arrange = () => {
    const boxes = [...plan.rooms.map(({ seats }) => deskRoom(seats.length)), ...plan.corners.map(({ seats }) => cornerRoom(seats.length))];
    if (boxes.length === 0) return;
    const ways = [1, 2, 3, 4].filter((n) => n <= boxes.length).map((n) => { const placed = columns(boxes, n); return { n, placed, scale: fit(placed).scale }; });
    const largest = ways.reduce((a, b) => (b.scale > a.scale ? b : a)), before = ways.find(({ n }) => n === inColumns);
    /* Rooms stay where they are until another way is clearly larger. */
    const best = before && before.scale * 1.15 > largest.scale ? before : largest;
    inColumns = best.n;
    floorPlan = best.placed;
    const now = JSON.stringify([best.placed, plan.corners.map(({ name }) => name), plan.rooms.map(({ name, seats }) => [name, seats.map(({ mood }) => mood)])]);
    if (now !== shape) {
      shape = now;
      buildFloor(plan, best.placed);
      const reach = Math.max(...best.placed.map(({ x, z, w, d }) => Math.hypot(Math.abs(x) + w / 2, Math.abs(z) + d / 2))) + 2;
      Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 80 });
      sun.shadow.camera.updateProjectionMatrix();
    }
    const spots = new Map<string, { seat: Seat; to: THREE.Vector3 }>();
    plan.rooms.forEach(({ seats }, i) => seats.forEach((seat, n) => { const [x, z] = deskAt(best.placed[i]!, n, Math.max(seats.length, 2)); spots.set(seat.id, { seat, to: new THREE.Vector3(x, 0, z - .42) }); }));
    plan.corners.forEach(({ seats }, i) => seats.forEach((seat, n) => { const [x, z] = standAt(best.placed[plan.rooms.length + i]!, n, seats.length); spots.set(seat.id, { seat, to: new THREE.Vector3(x, 0, z) }); }));

    /* Whoever takes up work walks over from the lounge, and back to it when it is done. */
    const lastSeen = new Map([...figures.values()].map(({ seat, group }) => [seat.who, group.position.clone()]));
    const stillThere = new Set([...spots.values()].map(({ seat }) => seat.who));
    for (const [id, one] of figures) {
      if (spots.has(id)) continue;
      if (stillThere.has(one.seat.who)) { scene.remove(one.group); figures.delete(id); } else one.leaves = true;
    }
    for (const [id, { seat, to }] of spots) {
      const had = figures.get(id);
      if (had && sameSeat(had.seat, seat)) {
        if (had.seat.mood !== seat.mood) (had.group.getObjectByName('ring') as THREE.Mesh).material = rings[seat.mood];
        Object.assign(had, { seat, to, leaves: false });
      } else {
        if (had) scene.remove(had.group);
        figures.set(id, enter(seat, to, had?.group.position.clone() ?? lastSeen.get(seat.who)));
      }
    }
    moving = true;
  };

  /* ---- what moves */
  const pose = (one: Figure, now: number) => {
    const t = now / 1000, { mood } = one.seat, k = one.phase, { bot, hands } = one, walks = one.group.position.distanceTo(one.to) > .05;
    const typing = mood === 'work' && !walks, hands_ = mood === 'work' || mood === 'start' || mood === 'ask';
    /* Work comes in bursts: a look at the screen, then some typing. */
    const burst = typing && Math.sin(t * .6 + k) > -.35;
    bot.position.y = HEAD + (walks ? Math.abs(Math.sin(t * 9)) * .14 : mood === 'ask' ? Math.max(0, Math.sin(t * 3 + k)) * .17 : mood === 'quiet' ? -.08 + Math.sin(t * 1.1 + k) * .018 : Math.sin(t * 1.9 + k) * .03);
    bot.rotation.set(mood === 'quiet' ? .3 : burst ? .1 : 0, one.turn + (mood === 'free' ? Math.sin(t * .45 + k) * .55 : mood === 'work' ? Math.sin(t * .5 + k) * .14 : 0), mood === 'ask' ? Math.sin(t * 6 + k) * .05 : 0);
    hands.forEach((hand, n) => {
      const s = n ? 1 : -1;
      hand.visible = hands_;
      if (mood === 'ask' && n === 1) hand.position.set(.82 + Math.sin(t * 8 + k) * .07, 2.02, .12);
      else hand.position.set(s * .26, .93 + (burst ? Math.max(0, Math.sin(t * 15 + k + n * Math.PI)) * .07 : 0), .5);
    });
    one.group.children.forEach((child, n) => {
      if (child.name === 'helper') child.position.y = .36 + Math.abs(Math.sin(t * 3 + n + k)) * .07;
      /* The ring of who works breathes. */
      if (child.name === 'ring') child.scale.setScalar(one.seat.fresh ? 1 + (t * .9 + k) % 1 * .45 : mood === 'work' ? 1.04 + Math.sin(t * 2.4 + k) * .07 : 1);
      if (child.name === 'beam') child.scale.set(1 + Math.sin(t * 3) * .06, 1, 1 + Math.sin(t * 3) * .06);
    });
  };
  const draw = (now: number) => {
    const step = Math.min(.1, (now - last) / 1000);
    last = now;
    let moved = false;
    for (const [id, one] of figures) {
      const goal = one.leaves ? 0 : 1, { position } = one.group;
      if (still) { one.size = goal; position.copy(one.to); } else {
        if (Math.abs(one.size - goal) > .004) { one.size += (goal - one.size) * Math.min(1, step * 7); moved = true; } else one.size = goal;
        const far = position.distanceTo(one.to);
        if (far > .01) { position.lerp(one.to, Math.min(1, step * Math.max(2.4, 3.2 / Math.max(far, .4)) * .55)); moved = true; } else position.copy(one.to);
      }
      if (one.size < .02 && one.leaves) { scene.remove(one.group); figures.delete(id); continue; }
      one.group.scale.setScalar(Math.max(.01, one.size));
      pose(one, still ? 0 : now);
    }
    if (moving || moved) { renderer.shadowMap.needsUpdate = true; tell(); }
    moving = moved;
    renderer.render(scene, camera);
  };
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    if (now - last >= (small ? FRAME_MS * 1.5 : FRAME_MS)) draw(now);
  };
  const seen = still ? null : new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(frame);
    if (entry?.isIntersecting) { last = performance.now(); frame = requestAnimationFrame(loop); }
  });
  seen?.observe(host);

  return {
    set(next) { plan = next; if (size.w) { arrange(); look(); if (still) draw(performance.now()); } },
    resize(w, h, room) {
      size = { w, h };
      insets = room;
      renderer.setSize(w, h, false);
      arrange();
      look();
      moving = true;
      draw(performance.now());
    },
    dispose() {
      cancelAnimationFrame(frame);
      seen?.disconnect();
      floorMade.forEach((one) => one.dispose());
      kept.forEach((one) => one.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
