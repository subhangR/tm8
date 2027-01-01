/** THE SAME TOWN IN 3D, with a camera that turns. It is loaded when somebody wants it, and throws where the browser has no WebGL. */
import * as THREE from 'three';
import { groundOf } from './drawings';
import { PLACES, scatter, teamAt } from './model';
import { Robots } from './robots';
import { Pool, solidsOf, type Solid } from './solids';
import { HELPERS, pilesOf, type Marks, type OpenView } from './view';
import { LETTERS_MAX } from './camp-solids';
import { dropOf, flightAt, lieOn } from './camp';
import { Land, packOf, type Disc, type Pack } from './land';
import { isLit, signOf } from './signs';
import type { Isle } from './sea';

/** How high the land lies over the water. */
const TOP = .7;
const RINGS = 24;

export const openDeepView: OpenView = (host, isles, camera, firstPaint) => {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.domElement.className = 'dt-world';
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  /* For the robots, as on their own stage. The land keeps its colours as they are. */
  renderer.toneMapping = THREE.NeutralToneMapping;
  host.append(renderer.domElement);
  const scene = new THREE.Scene(), eye = new THREE.PerspectiveCamera(26, 1, 1, 900), sky = new THREE.HemisphereLight('white', 'white', 2), sun = new THREE.DirectionalLight('white', 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -.0006;
  sun.shadow.normalBias = .05;
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ depthWrite: false, toneMapped: false }));
  sea.position.y = -.12;
  sea.renderOrder = -2;
  scene.add(sky, sun, sun.target, sea);
  const lit = new THREE.MeshLambertMaterial({ vertexColors: true, toneMapped: false }), glowing = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), robots = new Robots(scene, renderer, firstPaint);
  const rings = new THREE.InstancedMesh(new THREE.RingGeometry(.9, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, toneMapped: false }), RINGS);
  rings.frustumCulled = false;
  rings.renderOrder = 2;
  scene.add(rings);

  let W = 1, H = 1, time = 0, paint = firstPaint, solids = solidsOf(paint), away = 1;
  type Sheet = THREE.Mesh<THREE.PlaneGeometry, THREE.MeshLambertMaterial>;
  const sheets = new Map<string, { shape: number; many: number; sheet: Sheet; x: number; z: number }>();
  /** Where the island that is being built lies. */
  let ox = 0, oz = 0;
  const pools = new Map<string, Pool>(), colours = new Map<string, THREE.Color>();
  const pool = (key: string, make: () => Solid): Pool => { let one = pools.get(key); if (!one) { one = new Pool(make().parts(lit, glowing), scene); one.begin(); pools.set(key, one); } return one; };
  const colour = (c: string): THREE.Color => { let one = colours.get(c); if (!one) { one = new THREE.Color(c); colours.set(c, one); } return one; };
  const P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), E = new THREE.Euler(), M = new THREE.Matrix4(), PART = new THREE.Matrix4();
  const at = (x: number, y: number, z: number, sx = 1, sy = sx, sz = sx, turn = 0) => M.compose(P.set(x + ox, y, z + oz), Q.setFromEuler(E.set(0, turn, 0)), S.set(sx, sy, sz));

  const dropIsle = (id: string) => { const sheet = sheets.get(id)?.sheet; if (!sheet) return; scene.remove(sheet); sheet.geometry.dispose(); sheet.material.map?.dispose(); sheet.material.dispose(); sheets.delete(id); };
  const dropAll = () => { for (const id of [...sheets.keys()]) dropIsle(id); };
  /** How many islands share the room for pictures: one, a few, or many. */
  const many = () => (isles.length <= 2 ? 1 : isles.length <= 6 ? 2 : 3);
  /** The picture of the ground on a gently rounded sheet. */
  const layIsle = ({ id, land }: Isle) => {
    dropIsle(id);
    const ground = groundOf(land, paint, Math.min(13, [2000, 1400, 1000][many() - 1]! / (land.box.x1 - land.box.x0))), picture = new THREE.CanvasTexture(ground.canvas);
    picture.colorSpace = THREE.SRGBColorSpace;
    picture.anisotropy = 8;
    const sheet = new THREE.PlaneGeometry(ground.w, ground.h, Math.ceil(ground.w / 1.6), Math.ceil(ground.h / 1.6)).rotateX(-Math.PI / 2), points = sheet.attributes.position!, cx = ground.x + ground.w / 2, cz = ground.z + ground.h / 2;
    for (let i = 0; i < points.count; i += 1) { const d = land.shore(points.getX(i) + cx, points.getZ(i) + cz); points.setY(i, d < -2 ? TOP : Math.max(-.06, TOP - ((d + 2) / 2.6) ** 1.3 * .72)); }
    sheet.computeVertexNormals();
    const isle: Sheet = new THREE.Mesh(sheet, new THREE.MeshLambertMaterial({ map: picture, transparent: true, depthWrite: false, toneMapped: false }));
    isle.receiveShadow = true;
    sheets.set(id, { shape: land.shape, many: many(), sheet: isle, x: cx, z: cz });
    isle.renderOrder = -1;
    scene.add(isle);
  };
  const dress = () => {
    const night = paint.night, water = paint.of('water');
    scene.background = new THREE.Color(water);
    sea.material.color.set(water);
    sky.color.set(night ? 'lightsteelblue' : 'white');
    sky.groundColor.set(night ? 'slategray' : paint.of('sand'));
    sky.intensity = night ? 2 : 1.55;
    sun.color.set(night ? 'lightsteelblue' : 'oldlace');
    sun.intensity = night ? 1.7 : 1.75;
  };
  dress();
  const aim = () => {
    const far = H / (2 * camera.zoom * Math.tan((eye.fov * Math.PI) / 360)), flat = Math.cos(camera.tilt) * far;
    away = far;
    eye.position.set(camera.x + Math.sin(camera.turn) * flat, Math.sin(camera.tilt) * far + TOP, camera.z + Math.cos(camera.turn) * flat);
    eye.lookAt(camera.x, TOP, camera.z);
    const reach = Math.max(160, far) * 4;
    if (Math.abs(eye.far - reach) > 20) { eye.far = reach; eye.near = Math.max(1, far * .05); eye.updateProjectionMatrix(); }
    eye.updateMatrixWorld();
  };

  /** What a teammate remembers is on its back. */
  const carry = (pack: Pack, body: THREE.Matrix4 | null) => { if (pack && body) pool(pack === 'full' ? 'pack-full' : 'pack', pack === 'full' ? solids['pack-full'] : solids.pack).add(M.copy(body)); };
  let ringed = 0;
  const ring = (on: Disc | null, size = 1) => { if (on && ringed < RINGS) { rings.setMatrixAt(ringed, at(on.x, TOP + .12, on.z, on.r * size)); ringed += 1; } };
  const render = (seconds: number, marks: Marks) => {
    time += seconds;
    for (const id of [...sheets.keys()]) if (!isles.some((isle) => isle.id === id)) dropIsle(id);
    aim();
    const reach = Math.min(200, away * .5) * 1.1, shadow = sun.shadow.camera;
    sun.position.set(camera.x - 40, 90, camera.z + 42);
    sun.target.position.set(camera.x, 0, camera.z);
    if (Math.abs(shadow.right - reach) > 6) { shadow.left = shadow.bottom = -reach; shadow.right = shadow.top = reach; shadow.near = -160; shadow.far = 360; shadow.updateProjectionMatrix(); }
    for (const one of pools.values()) one.begin();
    robots.begin(eye, H, camera, seconds);
    ringed = 0;
    for (const isle of isles) { ox = isle.x; oz = isle.z; build(isle, marks); }
    ox = oz = 0;
    for (const one of pools.values()) one.end();
    robots.end();
    rings.count = ringed;
    rings.visible = ringed > 0;
    rings.instanceMatrix.needsUpdate = true;
    renderer.render(scene, eye);
  };
  const build = (isle: Isle, { over, picked, place, isle: on }: Marks) => {
    const { land } = isle, { town } = land, under = on === isle.id ? place : null, had = sheets.get(isle.id);
    if (!town) return;
    const clockNow = Date.now();
    if (!had || had.shape !== land.shape || had.many !== many()) layIsle(isle);
    const lies = sheets.get(isle.id)!;
    lies.sheet.position.set(lies.x + ox, 0, lies.z + oz);

    for (const place of PLACES) { const { x, z, r } = land.centres[place]; pool(`symbol ${place}`, () => solids.symbol(place)).add(at(x, TOP, z, 1.12)); if (under === place) ring({ x, z, r: r + .5 }); }
    for (const { angle, books } of pilesOf(town.made)) { const c = land.centres.docs; pool(`books ${books}`, () => solids.books(books)).add(at(c.x + Math.sin(angle) * 5.4, TOP, c.z + Math.cos(angle) * 5.4, 1, 1, 1, angle)); }
    pool('camp', solids.camp).add(at(0, TOP, 0));
    pool('flame', solids.flame).add(at(0, TOP + .1, 0, 1, 1 + Math.sin(time * 9) * .1, 1, time));
    for (const tree of land.trees) pool(`tree ${tree.kind}`, () => solids.tree(tree.kind)).add(at(tree.x, TOP - .05, tree.z, 1 + tree.size * .45, 1 + tree.size * .45, 1 + tree.size * .45, tree.size * 6));
    const span = (key: 'rope' | 'spoke', a: readonly [number, number], b: readonly [number, number], y: number) => pool(key, solids[key]).add(at(a[0], y, a[1], Math.hypot(b[0] - a[0], b[1] - a[1]), 1, 1, -Math.atan2(b[1] - a[1], b[0] - a[0])));
    for (const team of town.teams) {
      const round = land.roundAt(team.head), head = town.agents.get(team.head)!, up = head.lead ? land.memberAt(head.lead) : null;
      if (!round) continue;
      const { x, z, r } = round;
      if (up) span('rope', up, [x, z], TOP + .04);
      pool('round', solids.round).add(at(x, TOP, z, r, 1, r));
      pool('podium', solids.podium).add(at(x, TOP, z));
      const box = land.mailboxAt(team.head), { letters, long } = land.mailOf(team.head, clockNow), shown = Math.min(letters, LETTERS_MAX);
      if (box) pool(`mail ${shown} ${long}`, () => solids.mailbox(shown, long)).add(at(box[0], TOP + .1, box[1], .9, .9, .9, .3));
      pool('pole', solids.pole).add(at(x, TOP, z - 1.3));
      pool('flag', solids.flag).add(at(x, TOP, z - 1.3, 1, 1, 1, Math.sin(time * 2 + x) * .18), colour(paint.bot(head.look.company)));
      for (const kid of team.kids) { const to = land.memberAt(kid); if (to) span('spoke', [x, z], to, TOP + .12); }
      if ([over, picked].some((id) => id !== null && (id === team.head || team.kids.includes(id) || (town.spots.has(id) && teamAt(town, town.spots.get(id)!) === team)))) ring(round);
    }
    const [fx, fz] = land.platform();
    if (land.pile.length > 0) pool('platform', solids.platform).add(at(fx, TOP, fz));
    for (const one of land.pile) { const { x, y, z, turn } = lieOn(one); pool(`thing ${one.what}`, () => solids.thing(one.what)).add(at(fx + x, TOP + y + dropOf(one.age), fz + z, 1, 1, 1, turn)); }
    for (const one of land.flights) { const { x, y, z } = flightAt(one); pool(`thing ${one.what}`, () => solids.thing(one.what)).add(at(x, TOP + y, z, 1.25, 1.25, 1.25, camera.turn + Math.sin(one.t * 9) * .3)); }
    if (land.clock) {
      const { clock } = land, [cx, cz] = land.clockAt();
      pool(`clock ${clock}`, () => solids.clock(clock)).add(at(cx, TOP, cz));
      const hour = new Date(clockNow), turns = [(hour.getHours() + hour.getMinutes() / 60) / 12, hour.getMinutes() / 60];
      turns.forEach((turn, i) => { PART.compose(P.set(cx + ox, TOP + 3.47, cz + oz + .25 + i * .03), Q.setFromEuler(E.set(0, 0, -turn * Math.PI * 2)), S.set(1, 1, 1)); pool(`hand ${i}`, () => solids.hand(i === 1)).add(PART); });
    }
    if (land.post) { const [px, pz] = land.postAt(), open = land.post === 'open'; pool(`post ${open}`, () => solids.post(open)).add(at(px, TOP, pz)); }
    for (const { at: [sx, sz], round } of land.stools.values()) pool('stool', solids.stool).add(at(sx, TOP + (round ? .08 : 0), sz));
    for (const to of [...new Set([over, picked])].flatMap((id) => land.sentBy(id))) span('rope', land.postAt(), to, TOP + .14);
    for (const { x, z, spot, team } of land.desks()) {
      if (spot.place === 'done') { const kind = scatter(spot.id) % 3; pool(`sprout ${kind}`, () => solids.sprout(kind)).add(at(x, TOP, z, .92 + kind * .06, .92 + kind * .06, .92 + kind * .06, kind)); continue; }
      const open = isLit(spot), kind = spot.seat === 'memories' ? spot.seat : spot.kind, sign = signOf(spot), y = TOP + (team ? .08 : 0), { broke, pull } = spot;
      pool(`desk ${kind} ${open}`, () => solids.desk(kind, open)).add(at(x, y, z + .1, team ? 1.02 : 1.12));
      if (sign) pool(`sign ${sign}`, () => solids.sign(sign)).add(at(x + .5, y + 2.95, z, 1, 1, 1, camera.turn));
      if (pull) { const [px, pz] = Land.parcel(x, z); pool(`parcel ${pull.state}`, () => solids.parcel(pull.state)).add(at(px, y, pz, 1.05)); }
      if (broke) { const [bx, bz] = Land.fallen(x, z); robots.add(broke.id, broke.look, { x: bx + ox, y: TOP + .5, z: bz + oz, dir: 0, size: .9, mood: 'broke', moving: false, age: 0 }); pool('sign bolt', () => solids.sign('bolt')).add(at(bx - .1, y + 2.2, bz, 1.1, 1.1, 1.1, camera.turn)); }
      if (spot.id === over || spot.id === picked) for (const { id } of spot.task?.waitsFor ?? []) { const to = land.spotAt(id); if (to) span('rope', [x, z], to, TOP + .14); }
    }
    for (const [id, walker] of land.walkers) {
      const { agent, x, z, size, moving, age } = walker, team = town.teams.find((one) => one.head === id || one.kids.includes(id)) ?? (moving ? undefined : town.teams.find((one) => one.head === land.stools.get(id)?.round)), stool = land.seatOf(walker);
      const pose = robots.add(id, agent.look, { x: x + ox, y: TOP + (moving || !team ? 0 : team.head === id ? .38 : .08), z: z + oz, dir: walker.dir, size, mood: agent.mood, moving, age, stool });
      carry(land.packFor(agent), pose);
      if (!moving && !walker.gone) HELPERS.slice(0, agent.helpers).forEach(([dx, dz], n) => robots.add(`${id} ${n}`, agent.look, { x: x + dx * size + ox, y: TOP + (team ? .08 : 0), z: z + dz * size + oz, dir: 0, size: .5 * size, mood: 'works', moving: false, age: age + n }));
    }
    for (const { mate, look, x, z, dir } of land.resting) carry(packOf(mate.memories), robots.add(mate.id, look, { x: x + ox, y: TOP, z: z + oz, dir, size: .9, mood: 'rests', moving: false, age: time + x }));
    if (picked) ring(land.where(picked));
    if (over && over !== picked) ring(land.where(over), .97);
  };

  const v = new THREE.Vector3(), ray = new THREE.Raycaster(), floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TOP), pointer = new THREE.Vector2();
  return {
    flat: false, render,
    resize(width, height) { W = width; H = height; renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); renderer.setSize(W, H, false); eye.aspect = W / H; eye.updateProjectionMatrix(); aim(); },
    paint(next) { paint = next; solids = solidsOf(next); for (const one of pools.values()) one.dispose(); pools.clear(); colours.clear(); robots.dress(next); dropAll(); dress(); },
    project(x, height, z) { v.set(x, height + TOP, z).project(eye); return v.z > 1 ? [-1e4, -1e4] : [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H]; },
    ground(px, py) { aim(); ray.setFromCamera(pointer.set((px / W) * 2 - 1, 1 - (py / H) * 2), eye); const on = ray.ray.intersectPlane(floor, v); return on ? [on.x, on.z] : [camera.x, camera.z]; },
    drag(dx, dy) { const s = Math.sin(camera.turn), c = Math.cos(camera.turn), right = -dx / camera.zoom, down = -dy / camera.zoom / Math.sin(camera.tilt); camera.x += right * c + down * s; camera.z += -right * s + down * c; },
    turn(dx, dy) { camera.turn -= dx * .006; camera.tilt = Math.min(1.4, Math.max(.45, camera.tilt + dy * .005)); },
    dispose() { for (const one of pools.values()) one.dispose(); robots.dispose(); dropAll(); rings.geometry.dispose(); rings.dispose(); sea.geometry.dispose(); lit.dispose(); glowing.dispose(); sun.shadow.map?.dispose(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); },
  };
};
