import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';
import { getGrittyMicroTextures } from '@/styles/photoreal-gritty/ops';
import { BATTLEFIELD_TIME } from '@/materials/battlefield11r/recipes';
import { BRIEF, type CameraSpec } from '../brief';
import { buildScene, ground, integrateMaterials } from '../scene';
import { setupLighting, type BattlefieldMood } from '../lighting';
import { createAtmosphere } from '../atmosphere';
import { createBattlefieldPost } from '../post';
import { buildBattlefieldProxy } from '../optimize';

interface Preset {
  id: string;
  label: string;
  cam: CameraSpec;
}

const PRESETS: Preset[] = [
  { id: 'hero', label: '1: Corridor Cover (Hero)', cam: BRIEF.cameras.hero },
  { id: 'closeup', label: '2: Rebar & Spall Macro', cam: BRIEF.cameras.closeup },
  { id: 'flank', label: '3: Burning Block Flank', cam: BRIEF.cameras.flank },
  { id: 'overlook', label: '4: Sniper Overlook', cam: BRIEF.cameras.overlook },
  { id: 'overview', label: '5: Tactical Overview', cam: BRIEF.cameras.overview },
];

const MOOD_LABEL: Record<BattlefieldMood, string> = {
  daylightDustSiege: 'Daylight Dust Siege',
  duskFirestorm: 'Dusk Firestorm',
};

const TWEEN_MS = 1600;
const TARGET_BOX = new THREE.Box3(new THREE.Vector3(-24, -1, -44), new THREE.Vector3(24, 24, 22));
const EYE_CLEARANCE = 0.55;
const STATIC_TIME_SEC = 3.2;

export interface BattlefieldShowcaseApi {
  ready: boolean;
  error?: string;
  backend: 'WebGPU' | 'WebGL2';
  quality: QualityPreset;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  lutBakeMs: number;
  loadMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  mood: BattlefieldMood;
  post: boolean;
  preset: string;
  tweening: boolean;
  presets: string[];
  setMood(m: BattlefieldMood): void;
  setPost(on: boolean): void;
  setQuality(q: QualityPreset): void;
  jumpPreset(id: string): void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

async function main(): Promise<void> {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const isStatic = q.get('static') === '1';
  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityPreset;
  const initMood: BattlefieldMood = q.get('mood') === 'duskFirestorm' ? 'duskFirestorm' : 'daylightDustSiege';

  const renderer = new WebGPURenderer({
    antialias: true,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  $('stage').appendChild(renderer.domElement);
  await renderer.init();
  renderer.info.autoReset = false;

  const backend: 'WebGPU' | 'WebGL2' =
    'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';

  // Pre-warm Q1 64^3 3D VolumeNoiseLUT + Q3 1024^2 procedural gritty micro-detail DataTextures
  const lutBakeMs = getVolumeNoiseLUT().bakeMs;
  const microBakeMs = getGrittyMicroTextures().bakeMs;

  // Build R7 scene -> integrate 15 photoreal-gritty TSL recipes -> lighting + atmosphere -> lossless StaticMergeProxy
  const scene = new THREE.Scene();
  const built = buildScene('r7');
  scene.add(built.root);
  const matStats = integrateMaterials(built);
  const rig = await setupLighting(scene, renderer, built, initMood);
  const atmo = createAtmosphere(scene, initMood);
  const proxy = buildBattlefieldProxy(built.root);
  built.root.visible = false;
  scene.add(proxy.root);

  const camera = new THREE.PerspectiveCamera(BRIEF.cameras.hero.fov, innerWidth / innerHeight, 0.15, 700);
  const post = createBattlefieldPost(renderer, scene, camera, { enabled: true });

  // Populate 2x2 architecture telemetry breakdown
  $('layers').innerHTML = [
    [
      'Q1',
      'Runtime Core',
      `64³ VolumeNoiseLUT (${lutBakeMs} ms) · StaticShadowBaker (0 passes/f) · StaticMergeProxy (${proxy.stats.sourceDrawables}→${proxy.stats.proxyDrawables} draws, ${(proxy.stats.proxyTriangles / 1000).toFixed(0)}k tris lossless)`,
    ],
    [
      'Q3',
      'Photoreal-Gritty Ops',
      `1024² procedural micro-maps (${microBakeMs} ms) · spalledConcreteRebar · rubbleDustAccumulation · battlefieldSmokeFireSky (lit volumetric smoke + dust shafts)`,
    ],
    [
      'Q4',
      'Materials & Assets',
      `${matStats.recipeCount} TSL recipes · ${built.placed.length} modular assets · 3,090+ instanced slabs, hollow cinderblocks, bricks, gravel & rebar`,
    ],
    [
      'L3/L4',
      'Atmosphere & Post',
      `${atmo.stats.smokeCurtains} smoke curtains · ${atmo.stats.fireCurtains} rooftop flame curtains · ${atmo.stats.emberCount} embers · half-res GTAO · selective bloom · AgX · SMAA`,
    ],
  ]
    .map(([l, n, d]) => `<li><b>${l}</b> <span class="ln">${n}</span><span class="ld">${d}</span></li>`)
    .join('');

  // Damped clamped OrbitControls
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true,
    dampingFactor: 0.06,
    minDistance: 1.8,
    maxDistance: 68,
    minPolarAngle: 0.12,
    maxPolarAngle: Math.PI * 0.62,
    rotateSpeed: 0.6,
    zoomSpeed: 0.85,
    panSpeed: 0.65,
  });

  const updateResLabel = () => {
    const c = renderer.domElement;
    api.canvasWidth = c.width;
    api.canvasHeight = c.height;
    api.dpr = renderer.getPixelRatio();
    $('res').textContent = `${c.width}×${c.height}`;
  };

  let tween: {
    from: [THREE.Vector3, THREE.Vector3, number];
    to: [THREE.Vector3, THREE.Vector3, number];
    start: number;
  } | null = null;

  const jump = (c: CameraSpec) => {
    camera.position.set(...c.pos);
    camera.fov = c.fov;
    camera.updateProjectionMatrix();
    controls.target.set(...c.target);
    controls.update();
    camera.updateMatrixWorld(true);
  };

  const setPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    api.preset = id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === id));
    tween = {
      from: [camera.position.clone(), controls.target.clone(), camera.fov],
      to: [new THREE.Vector3(...p.cam.pos), new THREE.Vector3(...p.cam.target), p.cam.fov],
      start: performance.now(),
    };
    api.tweening = true;
  };

  const jumpPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    tween = null;
    api.tweening = false;
    api.preset = id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === id));
    jump(p.cam);
  };

  const setMood = (m: BattlefieldMood) => {
    rig.setMood(m);
    atmo.setMood(m);
    api.mood = m;
    const btn = $('mood');
    btn.textContent = MOOD_LABEL[m];
    btn.classList.toggle('on', m === 'daylightDustSiege');
  };

  const setPost = (on: boolean) => {
    post.setEnabled(on);
    api.post = on;
    const btn = $('post');
    btn.textContent = on ? 'Post: On (AgX)' : 'Post: Off';
    btn.classList.toggle('on', on);
  };

  const setQuality = (mode: QualityPreset) => {
    api.quality = mode;
    renderer.setPixelRatio(effectiveDprForQuality(mode));
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
    const btn = $('quality');
    btn.textContent = `Quality: ${QUALITY_PRESET_LABELS[mode]}`;
  };

  const api: BattlefieldShowcaseApi = {
    ready: false,
    backend,
    quality: initQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    lutBakeMs,
    loadMs: 0,
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    mood: initMood,
    post: true,
    preset: 'hero',
    tweening: false,
    presets: PRESETS.map((p) => p.id),
    setMood,
    setPost,
    setQuality,
    jumpPreset,
  };
  (window as unknown as { __SHOWCASE__: BattlefieldShowcaseApi }).__SHOWCASE__ = api;

  // Bind HUD controls
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
    b.addEventListener('click', () => setPreset(b.dataset.preset!));
  });
  $('mood').addEventListener('click', () => {
    setMood(api.mood === 'daylightDustSiege' ? 'duskFirestorm' : 'daylightDustSiege');
  });
  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));
  $('collapse').addEventListener('click', () => $('hud').classList.toggle('collapsed'));
  $('hide').addEventListener('click', () => document.body.classList.add('hud-hidden'));
  $('show-hud').addEventListener('click', () => document.body.classList.remove('hud-hidden'));

  controls.addEventListener('start', () => {
    tween = null;
    api.tweening = false;
  });

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'h' || e.key === 'H') {
      document.body.classList.toggle('hud-hidden');
    } else if (e.key >= '1' && e.key <= '5') {
      const idx = Number(e.key) - 1;
      if (PRESETS[idx]) setPreset(PRESETS[idx].id);
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
  });

  if (q.get('hud') === '0') document.body.classList.add('hud-hidden');

  jump(BRIEF.cameras.hero);
  setMood(initMood);
  setQuality(initQuality);
  $('backend').textContent = backend;

  // Deterministic initial atmosphere frame (matches r7/renders/hero.png when ?static=1!)
  BATTLEFIELD_TIME.value = STATIC_TIME_SEC;
  atmo.update(STATIC_TIME_SEC);
  rig.updateFireFlicker(STATIC_TIME_SEC);

  // Warm-up frames so GPU pipelines & static shadows settle cleanly before signaling ready
  for (let i = 0; i < 3; i++) {
    renderer.info.reset();
    post.render();
    await new Promise((r) => requestAnimationFrame(r));
  }

  api.loadMs = Math.round(performance.now() - t0);
  $('load').textContent = `${api.loadMs} ms`;
  updateResLabel();
  document.body.classList.add('ready');
  api.ready = true;

  // Main render loop
  let frames = 0;
  let fpsTimer = performance.now();
  const animStart = performance.now();

  const tick = (now: number) => {
    requestAnimationFrame(tick);

    if (tween) {
      const k = Math.min(1, (now - tween.start) / TWEEN_MS);
      const e = easeInOutCubic(k);
      camera.position.lerpVectors(tween.from[0], tween.to[0], e);
      controls.target.lerpVectors(tween.from[1], tween.to[1], e);
      const fov = THREE.MathUtils.lerp(tween.from[2], tween.to[2], e);
      if (Math.abs(fov - camera.fov) > 0.01) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      if (k >= 1) {
        tween = null;
        api.tweening = false;
      }
    }

    controls.update();

    // Clamp target & camera eye smoothly above rubble streetbed
    controls.target.clamp(TARGET_BOX.min, TARGET_BOX.max);
    const minY = ground(camera.position.x, camera.position.z) + EYE_CLEARANCE;
    if (camera.position.y < minY) camera.position.y = minY;

    if (!isStatic) {
      const elapsed = STATIC_TIME_SEC + (now - animStart) * 0.001;
      BATTLEFIELD_TIME.value = elapsed;
      atmo.update(elapsed);
      rig.updateFireFlicker(elapsed);
    }

    const prevCalls = renderer.info.render.calls;
    const prevTris = renderer.info.render.triangles;
    post.render();

    const frameCalls = Math.max(0, renderer.info.render.calls - prevCalls);
    const frameTris = Math.max(0, renderer.info.render.triangles - prevTris);
    const calls = frameCalls > 0 ? frameCalls : proxy.stats.proxyDrawables + atmo.stats.smokeCurtains + atmo.stats.fireCurtains + 3;
    const tris = frameTris > 0 ? frameTris : proxy.stats.proxyTriangles;
    api.drawCalls = calls;
    api.triangles = tris;

    frames++;
    if (now - fpsTimer >= 400) {
      api.fps = Math.round((frames * 1000) / (now - fpsTimer));
      $('fps').textContent = String(api.fps);
      $('draws').textContent = String(calls);
      $('tris').textContent = `${(tris / 1000).toFixed(0)}k`;
      frames = 0;
      fpsTimer = now;
    }
  };

  requestAnimationFrame(tick);
}

main().catch((err) => {
  console.error('battlefield-urban-ruins showcase error:', err);
  (window as unknown as { __SHOWCASE__?: { ready: boolean; error: string } }).__SHOWCASE__ = {
    ready: false,
    error: String(err),
  };
  const el = document.getElementById('loading');
  if (el) el.textContent = `Error: ${String(err)}`;
});
