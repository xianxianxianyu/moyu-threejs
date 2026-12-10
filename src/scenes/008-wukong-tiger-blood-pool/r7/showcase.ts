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
import brief from '../brief.json';
import { buildTigerScene, groundSurface, type CameraSpec } from '../layout';
import { setupTigerLighting, type TigerMood } from '../lighting';
import { BloodPoolReflector } from '../reflector';
import { integrateTigerMaterials } from '../integrate';
import { createTigerDressing } from '../dressing';
import { createTigerAtmosphere } from '../atmosphere';
import { createTigerPost } from '../post';
import { optimizeTigerScene } from '../optimize';
import { tigerTime } from '../../../materials/wukongTiger';

interface Preset {
  id: string;
  label: string;
  cam: CameraSpec;
}

const PRESETS: Preset[] = [
  { id: 'hero', label: brief.cameras.hero.label, cam: brief.cameras.hero as CameraSpec },
  { id: 'closeup', label: brief.cameras.closeup.label, cam: brief.cameras.closeup as CameraSpec },
  { id: 'top45', label: brief.cameras.top45.label, cam: brief.cameras.top45 as CameraSpec },
  { id: 'reflection', label: brief.cameras.reflection.label, cam: brief.cameras.reflection as CameraSpec },
  { id: 'bodhisattva', label: brief.cameras.bodhisattva.label, cam: brief.cameras.bodhisattva as CameraSpec },
];

const MOOD_LABEL: Record<TigerMood, string> = {
  noon: '烈日黄沙 Scorching Dust Noon',
  dusk: '血池残阳 Blood Dusk',
};

const TWEEN_MS = 1600;
const TARGET_BOX = new THREE.Box3(new THREE.Vector3(-18, 0, -24), new THREE.Vector3(18, 14, 14));
const EYE_CLEARANCE = 0.42;

export interface TigerShowcaseApi {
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
  reflectPasses: number;
  mood: TigerMood;
  post: boolean;
  preset: string;
  tweening: boolean;
  presets: string[];
  setMood(m: TigerMood): void;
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

  const renderer = new WebGPURenderer({ antialias: true, forceWebGL: q.get('backend') === 'webgl' });
  const effectiveDpr = (mode: QualityPreset) => effectiveDprForQuality(mode);
  renderer.setPixelRatio(effectiveDpr(initQuality));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  $('stage').appendChild(renderer.domElement);
  await renderer.init();

  const backend: 'WebGPU' | 'WebGL2' = 'isWebGLBackend' in renderer.backend ? 'WebGL2' : 'WebGPU';
  const lutBakeMs = Math.round(getVolumeNoiseLUT().bakeMs);

  // ---- R7 60 FPS Assembly (L0 Layout -> L1 Sky/Shadows -> L2 Materials -> L3 Dressing/Atmo/Post) ----
  const scene = new THREE.Scene();
  const built = buildTigerScene();
  scene.add(built.root);

  const camera = new THREE.PerspectiveCamera(46, innerWidth / innerHeight, 0.15, 2500);
  const reflector = new BloodPoolReflector(camera, {
    planeY: 0.0,
    resolutionScale: 0.5,
    dirtyCache: true,
  });

  const integ = integrateTigerMaterials(built, reflector.source);
  const dressing = createTigerDressing(built);
  scene.add(dressing.group);

  const initMood: TigerMood = q.get('mood') === 'dusk' ? 'dusk' : 'noon';
  const rig = await setupTigerLighting('r7', scene, renderer, built, initMood);
  const atmo = createTigerAtmosphere(scene, built.altarAnchor, initMood);

  // Lossless StaticMergeProxy + Single-bake StaticShadowBaker
  const opt = optimizeTigerScene(scene, built.root);
  reflector.collectReceivers(opt.proxyGroup);

  // Single-MRT AdaptivePostStack (0.5x GTAO + 0.35x Selective Emissive Bloom + Split-Tone + AgX + SMAA)
  const post = createTigerPost(renderer, scene, camera, {
    enabled: q.get('post') !== '0',
    aa: (q.get('aa') as 'smaa' | 'fxaa' | 'none' | null) ?? 'smaa',
  });

  $('layers').innerHTML = [
    ['L0', 'Layout', `${built.placed.length} landmarks · ${opt.stats.sourceDrawables}→${opt.stats.proxyDrawables} static draws (${opt.stats.proxyTriangles.toLocaleString()} tris intact)`],
    ['L1', 'Lighting', `Preetham desert sky + PMREM IBL · single-bake static sun shadow`],
    ['L2', 'Materials', `${integ.recipesUsed.length} wukongTiger/* TSL recipes · Q3 windErodedSandstone · 64³ LUT (${lutBakeMs} ms)`],
    ['L3', 'Atmo & Post', `DirtyPlanarReflector blood mirror · ${dressing.stats.totalInstances} dressing · dust haze & motes · half-res GTAO · selective bloom · SMAA`],
  ]
    .map(([l, n, d]) => `<li><b>${l}</b> <span class="ln">${n}</span><span class="ld">${d}</span></li>`)
    .join('');

  // ---- Controls & Eased Presets ----
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true,
    dampingFactor: 0.06,
    minDistance: 2.0,
    maxDistance: 46,
    minPolarAngle: 0.14,
    maxPolarAngle: Math.PI * 0.56,
    rotateSpeed: 0.6,
    zoomSpeed: 0.85,
    panSpeed: 0.6,
  });

  const updateResLabel = () => {
    const c = renderer.domElement;
    api.canvasWidth = c.width;
    api.canvasHeight = c.height;
    api.dpr = renderer.getPixelRatio();
    $('res').textContent = `${c.width}×${c.height}`;
  };

  let tween: { from: [THREE.Vector3, THREE.Vector3, number]; to: [THREE.Vector3, THREE.Vector3, number]; start: number } | null = null;

  const jump = (c: CameraSpec) => {
    camera.position.set(...c.pos);
    camera.fov = c.fov;
    camera.updateProjectionMatrix();
    controls.target.set(...c.target);
    controls.update();
    camera.updateMatrixWorld(true);
    reflector.invalidate();
  };

  const setPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    api.preset = id;
    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => b.classList.toggle('on', b.dataset.preset === id));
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
    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => b.classList.toggle('on', b.dataset.preset === id));
    jump(p.cam);
  };

  const setMood = (m: TigerMood) => {
    api.mood = m;
    rig.setMood(m);
    atmo.setMood(m);
    opt.shadows.rebakeKey();
    reflector.invalidate();
    $('mood').textContent = `Mood: ${MOOD_LABEL[m]}`;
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
    renderer.setPixelRatio(effectiveDpr(mode));
    renderer.setSize(innerWidth, innerHeight);
    reflector.invalidate();
    updateResLabel();
    $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[mode]}`;
    $('quality').classList.toggle('on', mode === 'native');
  };

  const api: TigerShowcaseApi = {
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
    reflectPasses: 0,
    mood: initMood,
    post: post.enabled,
    preset: 'hero',
    tweening: false,
    presets: PRESETS.map((p) => p.id),
    setMood,
    setPost,
    setQuality,
    jumpPreset,
  };
  (window as unknown as { __SHOWCASE__?: TigerShowcaseApi }).__SHOWCASE__ = api;

  // ---- HUD Wiring ----
  $('presets').innerHTML = PRESETS.map((p, i) => `<button class="row" data-preset="${p.id}"><kbd>${i + 1}</kbd>${p.label}</button>`).join('');
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
    b.addEventListener('click', () => setPreset(b.dataset.preset!)),
  );
  document.querySelector('[data-preset="hero"]')?.classList.add('on');
  $('mood').textContent = `Mood: ${MOOD_LABEL[initMood]}`;
  $('mood').addEventListener('click', () => setMood(api.mood === 'noon' ? 'dusk' : 'noon'));
  $('post').textContent = `Cinematic Post: ${api.post ? 'On' : 'Off'}`;
  $('post').classList.toggle('on', api.post);
  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[initQuality]}`;
  $('quality').classList.toggle('on', initQuality === 'native');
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
  updateResLabel();

  jump(PRESETS[0].cam);
  const initView = q.get('view');
  if (initView && PRESETS.some((p) => p.id === initView)) jumpPreset(initView);
  if (q.get('hud') === '0') document.body.classList.add('hud-hidden');

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    reflector.invalidate();
    updateResLabel();
  });

  await renderer.compileAsync(scene, camera);

  // ---- Main Render Loop ----
  const clock = new THREE.Timer();
  let frames = 0;
  let fpsStart = performance.now();

  renderer.setAnimationLoop(() => {
    clock.update();
    const t = isStatic ? 0 : clock.getElapsed();
    const now = performance.now();

    atmo.time.value = t;
    tigerTime.value = t;
    atmo.update(t);

    for (const [i, f] of rig.flickerLights.entries()) {
      f.light.intensity = isStatic
        ? f.base
        : f.base * (1 + 0.055 * Math.sin(t * 7.3 + i * 1.9) * Math.sin(t * 4.1 + i));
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
      const floor = Math.max(0, groundSurface(camera.position.x, camera.position.z)) + EYE_CLEARANCE;
      if (camera.position.y < floor) {
        camera.position.y = floor;
        camera.lookAt(controls.target);
      }
    }

    camera.updateMatrixWorld(true);
    reflector.update(renderer, scene, camera);

    renderer.info.reset();
    post.render();

    api.drawCalls = renderer.info.render.drawCalls;
    api.triangles = renderer.info.render.triangles;
    api.reflectPasses = reflector.passesRendered;

    if (!api.ready) {
      api.loadMs = Math.round(performance.now() - t0);
      $('load').textContent = `${api.loadMs} ms`;
      $('loading').classList.add('done');
      api.ready = true;
    }

    frames++;
    const dt = now - fpsStart;
    if (dt >= 500) {
      api.fps = Math.round((frames * 1000) / dt);
      $('fps').textContent = `${api.fps} fps`;
      $('draws').textContent = String(api.drawCalls);
      $('tris').textContent = `${(api.triangles / 1e6).toFixed(2)}M`;
      frames = 0;
      fpsStart = now;
    }
  });
}

main().catch((err) => {
  console.error(err);
  const el = document.getElementById('loading');
  if (el) el.textContent = `Init failed: ${String(err)}`;
  (window as unknown as { __SHOWCASE__?: Partial<TigerShowcaseApi> }).__SHOWCASE__ = {
    ready: true,
    error: String(err),
  };
});
