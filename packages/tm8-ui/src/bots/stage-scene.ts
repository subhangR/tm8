/** The lit little stage a bot stands on: one renderer, one bot, turned by hand. */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildBot, type BotModel, type BotModelLook } from './bot-model';

export interface BotScene {
  show(look: BotModelLook): void;
  /** Radians the viewer has turned it by. */
  turn(by: number): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

/** Throws when the browser has no WebGL; the caller keeps the flat drawing then. */
export function openBotScene(host: HTMLElement, { still }: { still: boolean }): BotScene {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(24, 1, .1, 50);
  camera.position.set(0, 2, 11.2);
  camera.lookAt(0, .16, 0);
  const room = new RoomEnvironment(), pmrem = new THREE.PMREMGenerator(renderer), light = pmrem.fromScene(room, .04);
  scene.environment = light.texture;
  scene.environmentIntensity = .75;
  room.dispose();
  pmrem.dispose();
  const key = new THREE.DirectionalLight('white', 2);
  key.position.set(-3, 5, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -2.5, right: 2.5, top: 2.6, bottom: -2.5 });
  key.shadow.radius = 5;
  key.shadow.bias = -.0008;
  key.shadow.normalBias = .03;
  scene.add(key);

  const tokens = getComputedStyle(host);
  const colour = (name: string) => tokens.getPropertyValue(`--pn-bot-${name}`).trim() || 'gray';

  let bot: BotModel | null = null, yaw = -.42, frame = 0;
  const draw = (now: number) => {
    if (!bot) return;
    bot.root.rotation.y = yaw + (still ? 0 : Math.sin(now / 1400) * .14);
    bot.head.position.y = bot.rest + (still ? 0 : Math.sin(now / 700) * .03);
    renderer.render(scene, camera);
  };
  const loop = (now: number) => { draw(now); frame = requestAnimationFrame(loop); };
  /* A stage scrolled out of sight, or one that holds still, costs nothing. */
  const seen = still ? null : new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(frame);
    if (entry?.isIntersecting) frame = requestAnimationFrame(loop);
  });
  seen?.observe(host);

  return {
    show(look) {
      const next = buildBot(look, colour);
      if (bot) { scene.remove(bot.root); bot.dispose(); }
      bot = next;
      scene.add(bot.root);
      draw(performance.now());
    },
    turn(by) { yaw += by; if (still) draw(0); },
    resize(width, height) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      draw(performance.now());
    },
    dispose() {
      cancelAnimationFrame(frame);
      seen?.disconnect();
      if (bot) bot.dispose();
      light.dispose();
      key.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
