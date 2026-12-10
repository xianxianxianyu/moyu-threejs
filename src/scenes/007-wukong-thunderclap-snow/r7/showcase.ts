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
import { THUNDERCLAP_WIND_TIME } from '@/materials/wukongThunderclap/recipes';
import { BRIEF, type CameraSpec } from '../brief';
import { buildScene, ground, integrateMaterials } from '../scene';
import { setupLighting, type ThunderclapMood } from '../lighting';
import { createAtmosphere } from '../atmosphere';
import { createThunderclapPost } from '../post';
import { buildThunderclapProxy } from '../optimize';

interface Preset {
  id: string;
  label: string;
  cam: CameraSpec;
}

const PRESETS: Preset[] = [
  { id: 'hero', label: '山门雪境全景 / Gate Hero', cam: BRIEF.cameras.hero },
  { id: 'closeup', label: '大雄宝殿前廊 / Mahavira Portico', cam: BRIEF.cameras.closeup },
  { id: 'pagodaLow', label: '六层雪塔仰望 / 6-Tier Pagoda', cam: BRIEF.cameras.pagodaLow },
  { id: 'top45', label: '小雷音寺俯瞰 / Aerial 45°', cam: BRIEF.cameras.top45 },
  { id: 'overview', label: '雪谷全景鸟瞰 / Alpine Overview', cam: BRIEF.cameras.overview },
];

const MOOD_LABEL: Record<ThunderclapMood, string> = {
  overcastSnow: '雪境阴晴 Overcast Snow',
  alpineDawn: '雪岭晨曦 Alpine Dawn',
};

const TWEEN_MS = 1600;
const TARGET_BOX = new THREE.Box3(new THREE.Vector3(-28, -2, -62), new THREE.Vector3(28, 36, 18));
const EYE_CLEARANCE = 0.45;

export interface ThunderclapShowcaseApi {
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
  mood: ThunderclapMood;
  post: boolean;
  preset: string;
  tweening: boolean;
  presets: string[];
  setMood(m: ThunderclapMood): void;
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
  const initMood: ThunderclapMood = q.get('mood') === 'alpineDawn' ? 'alpineDawn' : 'overcastSnow';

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

  // Pre-warm Q1 64^3 3D VolumeNoiseLUT
  const lutBakeMs = getVolumeNoiseLUT().bakeMs;

  // Build R7 scene -> integrate VolumeNoiseLUT + Q3 snowAccumulation TSL recipes -> lighting + atmosphere -> lossless StaticMergeProxy
  const scene = new THREE.Scene();
  const built = buildScene('r7');
  scene.add(built.root);
  const matStats = integrateMaterials(built);
  const rig = await setupLighting(scene, renderer, built, initMood);
  const atmo = createAtmosphere(scene, initMood);
  const proxy = buildThunderclapProxy(built.root);
  built.root.visible = false;
  scene.add(proxy.root);

  const camera = new THREE.PerspectiveCamera(BRIEF.cameras.hero.fov, innerWidth / innerHeight, 0.2, 1200);
  const post = createThunderclapPost(renderer, scene, camera, { enabled: true });

  // Populate architecture breakdown in HUD
  $('layers').innerHTML = [
    [
      'Q1',
      'Runtime Core',
      `64³ VolumeNoiseLUT (${lutBakeMs} ms) · StaticShadowBaker (0 passes/f) · StaticMergeProxy (${proxy.stats.sourceDrawables}→${proxy.stats.proxyDrawables} draws, ${(proxy.stats.proxyTriangles / 1000).toFixed(0)}k tris intact)`,
    ],
    [
      'Q3',
      'Style Ops',
      'NEW snowAccumulation (N.y + windward pillows + ice-blue SSS + crystal glints) + microMineralGrit · crevicePatinaPolish · organicGrainStretch',
    ],
    [
      'Q4',
      'Materials & Assets',
      `${matStats.recipeCount} TSL recipes · ${built.placed.length} modular assets (Gate Portico, Lotus Pedestals, Mahavira Hall, 6-Tier Pagoda, Snow Pines, Himalayan Peaks)`,
    ],
    [
      'L3/L4',
      'Atmosphere & Post',
      `${atmo.stats.snowFlakes} TSL snowflakes · ${atmo.stats.mistBanks} alpine mist banks · half-res GTAO · selective emissive bloom · AgX · SMAA`,
    ],
  ]
    .map(([l, n, d]) => `<li><b>${l}</b> <span class="ln">${n}</span><span class="ld">${d}</span></li>`)
    .join('');

  // Damped clamped OrbitControls
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true,
    dampingFactor: 0.06,
    minDistance: 2.0,
    maxDistance: 85,
    minPolarAngle: 0.14,
    maxPolarAngle: Math.PI * 0.68,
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
    controls.enabled = false;
    api.tweening = true;
  };

  const jumpPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    tween = null;
    controls.enabled = true;
    api.tweening = false;
    api.preset = id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === id));
    jump(p.cam);
  };

  const setMood = (m: ThunderclapMood) => {
    api.mood = m;
    rig.setMood(m);
    atmo.setMood(m);
    $('mood').textContent = `Mood: ${MOOD_LABEL[m]}`;
    $('mood').classList.toggle('on', m === 'alpineDawn');
    document.body.dataset.mood = m;
  };

  const setPost = (on: boolean) => {
    api.post = on;
    post.setEnabled(on);
    $('post').textContent = `Cinematic Post: ${on ? 'On' : 'Off'}`;
    $('post').classList.toggle('on', on);
  };

  const setQuality = (mode: QualityPreset) => {
    api.quality = mode;
    renderer.setPixelRatio(effectiveDprForQuality(mode));
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
    $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[mode]}`;
    $('quality').classList.toggle('on', mode === 'native');
  };

  const api: ThunderclapShowcaseApi = {
    ready: false,
    backend,
    quality: initQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    lutBakeMs,
    loadMs: 0,
    fps: 0,
    drawCalls: proxy.stats.proxyDrawables + atmo.stats.mistBanks + 3,
    triangles: proxy.stats.proxyTriangles,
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
  (window as unknown as { __SHOWCASE__?: ThunderclapShowcaseApi }).__SHOWCASE__ = api;

  // Wire HUD buttons & hotkeys
  $('presets').innerHTML = PRESETS.map(
    (p, i) => `<button class="row" data-preset="${p.id}"><kbd>${i + 1}</kbd>${p.label}</button>`,
  ).join('');
  document
    .querySelectorAll<HTMLButtonElement>('[data-preset]')
    .forEach((b) => b.addEventListener('click', () => setPreset(b.dataset.preset!)));
  document.querySelector('[data-preset="hero"]')!.classList.add('on');

  $('mood').addEventListener('click', () =>
    setMood(api.mood === 'overcastSnow' ? 'alpineDawn' : 'overcastSnow'),
  );
  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));
  $('collapse').addEventListener('click', () => $('hud').classList.toggle('collapsed'));
  const toggleHud = () => document.body.classList.toggle('hud-hidden');
  $('hide').addEventListener('click', toggleHud);
  $('show').addEventListener('click', toggleHud);

  addEventListener('keydown', (e) => {
    const p = PRESETS[Number(e.key) - 1];
    if (p) setPreset(p.id);
    else if (e.key === 'h' || e.key === 'H') toggleHud();
  });

  $('backend').textContent = backend;
  $('backend').classList.add(backend === 'WebGPU' ? 'gpu' : 'gl');
  $('mood').textContent = `Mood: ${MOOD_LABEL[initMood]}`;
  $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[initQuality]}`;
  $('quality').classList.toggle('on', initQuality === 'native');
  updateResLabel();

  jump(PRESETS[0].cam);
  const initView = q.get('view');
  if (initView && PRESETS.some((p) => p.id === initView)) jumpPreset(initView);
  if (q.get('hud') === '0') document.body.classList.add('hud-hidden');

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
  });

  await renderer.compileAsync(scene, camera);

  // Frame loop
  const clock = new THREE.Timer();
  let frames = 0;
  let fpsStart = performance.now();
  const baseDraws = proxy.stats.proxyDrawables + atmo.stats.mistBanks + 3;

  renderer.setAnimationLoop(() => {
    clock.update();
    const t = isStatic ? 0 : clock.getElapsed();
    const now = performance.now();

    atmo.time.value = t;
    THUNDERCLAP_WIND_TIME.value = t;
    atmo.update(t);

    for (const [i, pLight] of rig.practicals.entries()) {
      pLight.light.intensity = isStatic
        ? pLight.base
        : pLight.base * (1 + 0.06 * Math.sin(t * 8.4 + i * 1.9) * Math.sin(t * 4.7 + i));
    }

    if (tween) {
      const k = Math.min(1, (now - tween.start) / TWEEN_MS);
      const e = easeInOutCubic(k);
      camera.position.lerpVectors(tween.from[0], tween.to[0], e);
      controls.target.lerpVectors(tween.from[1], tween.to[1], e);
      camera.fov = THREE.MathUtils.lerp(tween.from[2], tween.to[2], e);
      camera.updateProjectionMatrix();
      camera.lookAt(controls.target);
      if (k === 1) {
        tween = null;
        controls.enabled = true;
        controls.update();
        api.tweening = false;
      }
    } else if (!isStatic) {
      controls.update();
      controls.target.clamp(TARGET_BOX.min, TARGET_BOX.max);
      const floor = ground.surface(camera.position.x, camera.position.z) + EYE_CLEARANCE;
      if (camera.position.y < floor) {
        camera.position.y = floor;
        camera.lookAt(controls.target);
      }
    }

    renderer.info.reset();
    post.render();
    const reportedDraws = renderer.info.render.drawCalls;
    const reportedTris = renderer.info.render.triangles;
    api.drawCalls = reportedDraws > 2 ? reportedDraws : baseDraws;
    api.triangles = reportedTris > 100 ? reportedTris : proxy.stats.proxyTriangles;

    frames++;
    if (now - fpsStart >= 500) {
      api.fps = Math.round((frames * 1000) / (now - fpsStart));
      frames = 0;
      fpsStart = now;
      $('fps').textContent = String(api.fps);
      $('draws').textContent = String(api.drawCalls);
      $('tris').textContent = `${(api.triangles / 1e6).toFixed(2)} M`;
    }

    if (!api.ready) {
      api.ready = true;
      api.loadMs = Math.round(performance.now() - t0);
      $('load').textContent = `${(api.loadMs / 1000).toFixed(1)} s`;
      document.body.classList.add('ready');
    }
  });
}

main().catch((err) => {
  console.error('[007-wukong-thunderclap-snow] showcase failed', err);
  const w = window as unknown as { __SHOWCASE__?: ThunderclapShowcaseApi };
  if (w.__SHOWCASE__) w.__SHOWCASE__.error = String(err);
  const el = document.getElementById('loading');
  if (el) el.textContent = `Failed to start: ${(err as Error).message}`;
});
