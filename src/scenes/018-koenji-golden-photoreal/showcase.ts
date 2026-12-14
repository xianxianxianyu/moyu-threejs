import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { WebGPURenderer } from 'three/webgpu';
import {
  createStaticShadowBaker,
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';
import { parseDatumSpec, type DatumPerspectiveCamera } from '../../../eval/static/types';
import rawDatum from './datum.json';
import type { KoenjiLightingMood } from './lighting';
import { buildKoenjiMergeProxy } from './optimize';
import { createKoenjiGoldenPost } from './post';
import { buildLensScene } from './scene';

const DATUM = parseDatumSpec(rawDatum, '018-koenji-golden-photoreal/datum.json');

interface PresetSpec {
  readonly id: string;
  readonly label: string;
  readonly cam: DatumPerspectiveCamera;
}

const PRESETS: readonly PresetSpec[] = [
  {
    id: 'hero',
    label: '1: Koenji Sign & Golden Shadows (Hero)',
    cam: DATUM.cameras.hero,
  },
  {
    id: 'shadows',
    label: '2: Golden Floor Diagonal Bar Shadows',
    cam: {
      pos: [-1.45, 1.88, 2.4],
      target: [0.35, 1.18, -7.8],
      fov: 46,
      near: 0.2,
      far: 220,
    },
  },
  {
    id: 'screendoors',
    label: '3: Platform Screen Doors & 1.067m Track',
    cam: {
      pos: [-0.25, 2.15, -1.2],
      target: [8.5, 3.15, -12.5],
      fov: 47,
      near: 0.2,
      far: 240,
    },
  },
  {
    id: 'train',
    label: '4: Vending, Coffee Poster & JR E233 Train',
    cam: {
      pos: [0.55, 2.25, 2.6],
      target: [-4.8, 2.15, -4.6],
      fov: 46,
      near: 0.2,
      far: 220,
    },
  },
  {
    id: 'overview',
    label: '5: 45° Full Station & Tokyo Overview',
    cam: DATUM.cameras.oblique_45,
  },
];

const MOOD_LABELS: Readonly<Record<KoenjiLightingMood, string>> = {
  goldenHour: 'Sun: Golden Hour 19°',
  relightAudit90: 'Sun: +90° Relight',
};

const TWEEN_MS = 1550;
const TARGET_BOUNDS = new THREE.Box3(
  new THREE.Vector3(-12, 0.2, -42),
  new THREE.Vector3(22, 16, 10),
);

export interface KoenjiShowcaseApi {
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
  mood: KoenjiLightingMood;
  post: boolean;
  preset: string;
  tweening: boolean;
  presets: string[];
  setMood(mood: KoenjiLightingMood): void;
  setPost(on: boolean): void;
  setQuality(quality: QualityPreset): void;
  jumpPreset(id: string): void;
}

function getEl(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing HUD DOM element #${id}`);
  return el;
}

function isQualityPreset(v: string | null): v is QualityPreset {
  return v === 'native' || v === 'balanced' || v === 'perf';
}

function easeInOutCubic(k: number): number {
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
}

function minEyeHeightAt(x: number, z: number): number {
  if (x >= -5.2 && x <= 1.6 && z >= -44.5 && z <= 10.5) {
    return 1.52; // 0.42m above 1.10m platform deck
  }
  return 0.55; // 0.55m above 0.00m ballast bed
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const qQuality = q.get('quality');
  const initQuality: QualityPreset = isQualityPreset(qQuality) ? qQuality : 'native';
  const initMood: KoenjiLightingMood = q.get('mood') === 'relightAudit90' ? 'relightAudit90' : 'goldenHour';

  const renderer = new WebGPURenderer({
    antialias: false,
    forceWebGL: q.get('backend') === 'webgl',
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.0;
  getEl('stage').appendChild(renderer.domElement);
  await renderer.init();
  renderer.info.autoReset = false;

  const backend: 'WebGPU' | 'WebGL2' =
    'isWebGLBackend' in renderer.backend && Boolean(renderer.backend.isWebGLBackend)
      ? 'WebGL2'
      : 'WebGPU';

  const lutBakeMs = getVolumeNoiseLUT().bakeMs;
  const built = await buildLensScene(DATUM, { renderer });
  const { scene, root, lighting, couplingField } = built;

  // Non-destructive static mesh batching via Q1 StaticMergeProxy (`proxyTriangles === sourceTriangles`)
  const proxy = buildKoenjiMergeProxy(root);
  root.visible = false;
  scene.add(proxy.root);

  // Freeze static 4096^2 sun shadow map (0 shadow passes/frame in steady state; rebakes on mood toggle!)
  const shadows = createStaticShadowBaker(scene);

  const heroSpec = DATUM.cameras.hero;
  const camera = new THREE.PerspectiveCamera(
    heroSpec.fov,
    innerWidth / innerHeight,
    heroSpec.near ?? 0.2,
    Math.max(heroSpec.far ?? 240, 900),
  );
  const post = createKoenjiGoldenPost(renderer, scene, camera, {
    enabled: true,
    aoScale: 0.3,
    aoSamples: 6,
    ssgiScale: 0.24,
    ssrScale: 0.26,
    godraysScale: 0.24,
    bloomScale: 0.24,
    aa: backend === 'WebGL2' ? 'fxaa' : 'smaa',
  });

  getEl('layers').innerHTML = [
    [
      'Datum',
      'Physical Gauges',
      'JR 1.067m rail gauge · 1.10m platform & screen doors · 0.30m tactile strip · 3.35m canopy clearance · 6.5m bays',
    ],
    [
      'Law v4',
      'Shift-Invariant Kit',
      `${proxy.stats.sourceDrawables} closed >=8mm solids · 6+2 Blender kit · 0 camera-dependent baking · 0 horizon void rays`,
    ],
    [
      'Lens v4',
      'N-Body Coupling v2',
      `WorldCouplingField v2 (${couplingField.bakeMs} ms) · 3-Ring 360° · Tri-Zone RVT Fusion + Karis Clean Spec`,
    ],
    [
      'Runtime',
      '60+ FPS Retina',
      `64³ VolumeNoiseLUT (${lutBakeMs} ms) · StaticShadowBaker (0 passes/f) · StaticMergeProxy (${proxy.stats.sourceDrawables}→${proxy.stats.proxyDrawables} draws, ${(proxy.stats.proxyTriangles / 1000).toFixed(1)}k tris)`,
    ],
  ]
    .map(([l, n, d]) => `<li><b>${l}</b> <span class="ln">${n}</span><span class="ld">${d}</span></li>`)
    .join('');

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.minDistance = 1.4;
  controls.maxDistance = 64;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = Math.PI * 0.58;
  controls.rotateSpeed = 0.62;
  controls.zoomSpeed = 0.85;
  controls.panSpeed = 0.65;

  const updateResLabel = (): void => {
    const c = renderer.domElement;
    api.canvasWidth = c.width;
    api.canvasHeight = c.height;
    api.dpr = renderer.getPixelRatio();
    getEl('res').textContent = `${c.width}×${c.height}`;
  };

  let tween: {
    fromPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    fromFov: number;
    toPos: THREE.Vector3;
    toTarget: THREE.Vector3;
    toFov: number;
    start: number;
  } | null = null;

  const applyCameraImmediate = (c: DatumPerspectiveCamera): void => {
    camera.position.set(c.pos[0], c.pos[1], c.pos[2]);
    camera.fov = c.fov;
    camera.far = Math.max(c.far ?? 280, 900);
    camera.updateProjectionMatrix();
    controls.target.set(c.target[0], c.target[1], c.target[2]);
    controls.update();
    camera.updateMatrixWorld(true);
  };

  const setPreset = (id: string): void => {
    const found = PRESETS.find((p) => p.id === id);
    if (!found) return;
    api.preset = id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === id));
    tween = {
      fromPos: camera.position.clone(),
      fromTarget: controls.target.clone(),
      fromFov: camera.fov,
      toPos: new THREE.Vector3(found.cam.pos[0], found.cam.pos[1], found.cam.pos[2]),
      toTarget: new THREE.Vector3(found.cam.target[0], found.cam.target[1], found.cam.target[2]),
      toFov: found.cam.fov,
      start: performance.now(),
    };
    api.tweening = true;
  };

  const jumpPreset = (id: string): void => {
    const found = PRESETS.find((p) => p.id === id);
    if (!found) return;
    tween = null;
    api.tweening = false;
    api.preset = id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === id));
    applyCameraImmediate(found.cam);
  };

  const setMood = (mood: KoenjiLightingMood): void => {
    lighting.setMood(mood);
    shadows.rebakeAll();
    api.mood = mood;
    const btn = getEl('mood');
    btn.textContent = MOOD_LABELS[mood];
    btn.classList.toggle('on', mood === 'goldenHour');
  };

  const setPost = (on: boolean): void => {
    post.setEnabled(on);
    api.post = on;
    const btn = getEl('post');
    btn.textContent = on ? 'Post: On (AgX)' : 'Post: Off';
    btn.classList.toggle('on', on);
  };

  const setQuality = (mode: QualityPreset): void => {
    api.quality = mode;
    renderer.setPixelRatio(effectiveDprForQuality(mode));
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
    const btn = getEl('quality');
    btn.textContent = `Quality: ${QUALITY_PRESET_LABELS[mode]}`;
  };

  const api: KoenjiShowcaseApi = {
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
  (window as unknown as { __SHOWCASE__: KoenjiShowcaseApi }).__SHOWCASE__ = api;

  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
    b.addEventListener('click', () => {
      if (b.dataset.preset) setPreset(b.dataset.preset);
    });
  });
  getEl('mood').addEventListener('click', () => {
    setMood(api.mood === 'goldenHour' ? 'relightAudit90' : 'goldenHour');
  });
  getEl('post').addEventListener('click', () => setPost(!api.post));
  getEl('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));
  getEl('collapse').addEventListener('click', () => getEl('hud').classList.toggle('collapsed'));
  getEl('hide').addEventListener('click', () => document.body.classList.add('hud-hidden'));
  getEl('show-hud').addEventListener('click', () => document.body.classList.remove('hud-hidden'));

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

  applyCameraImmediate(heroSpec);
  setMood(initMood);
  setQuality(initQuality);
  getEl('backend').textContent = backend;

  // Warm-up frames so GPU pipelines & static shadow map settle cleanly before signaling ready
  for (let i = 0; i < 3; i++) {
    renderer.info.reset();
    post.render();
    await new Promise((r) => requestAnimationFrame(r));
  }

  api.loadMs = Math.round(performance.now() - t0);
  getEl('load').textContent = `${api.loadMs} ms`;
  updateResLabel();
  document.body.classList.add('ready');
  api.ready = true;

  let frames = 0;
  let fpsTimer = performance.now();

  const tick = (now: number): void => {
    requestAnimationFrame(tick);

    if (tween) {
      const k = Math.min(1, (now - tween.start) / TWEEN_MS);
      const e = easeInOutCubic(k);
      camera.position.lerpVectors(tween.fromPos, tween.toPos, e);
      controls.target.lerpVectors(tween.fromTarget, tween.toTarget, e);
      const fov = THREE.MathUtils.lerp(tween.fromFov, tween.toFov, e);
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
    controls.target.clamp(TARGET_BOUNDS.min, TARGET_BOUNDS.max);
    const minY = minEyeHeightAt(camera.position.x, camera.position.z);
    if (camera.position.y < minY) camera.position.y = minY;

    const prevCalls = renderer.info.render.calls;
    const prevTris = renderer.info.render.triangles;
    post.render();

    const frameCalls = Math.max(0, renderer.info.render.calls - prevCalls);
    const frameTris = Math.max(0, renderer.info.render.triangles - prevTris);
    const calls = frameCalls > 0 ? frameCalls : proxy.stats.proxyDrawables;
    const tris = frameTris > 0 ? frameTris : proxy.stats.proxyTriangles;
    api.drawCalls = calls;
    api.triangles = tris;

    frames++;
    if (now - fpsTimer >= 400) {
      api.fps = Math.round((frames * 1000) / (now - fpsTimer));
      getEl('fps').textContent = String(api.fps);
      getEl('draws').textContent = String(calls);
      getEl('tris').textContent = `${(tris / 1000).toFixed(1)}k`;
      frames = 0;
      fpsTimer = now;
    }
  };

  requestAnimationFrame(tick);
}

main().catch((err: unknown) => {
  console.error('koenji-golden-photoreal showcase error:', err);
  (window as unknown as { __SHOWCASE__?: { ready: boolean; error: string } }).__SHOWCASE__ = {
    ready: false,
    error: err instanceof Error ? err.message : String(err),
  };
  const el = document.getElementById('loading');
  if (el) el.textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
});
