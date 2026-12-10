/**
 * 006 Shinkai Coastal Anime — R7 Standalone 60 FPS Interactive Showcase.
 * Bundled into a single zero-network HTML file via `vite.anime-6r-showcase.config.ts`.
 *
 * Uses the unified L1 Runtime Acceleration Core (`@/runtime`):
 * - VolumeNoiseLUT (64^3 3D Perlin + Worley LUTs)
 * - StaticMergeProxy (lossless static mesh merge with 24 m spatial chunking)
 * - StaticShadowBaker (single-bake directional shadows; rebakes on mood toggle)
 * - DirtyPlanarReflector (camera-dirty wet boardwalk & terrace puddle reflections; 0 idle passes)
 * - AdaptivePostStack (single-MRT half-res GTAO + 0.35x highlight/rainbow bloom + split-tone + AgX + SMAA)
 */
import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import ds from '@/design-system/anime-6r.json';
import assetManifest from '@/assets/manifest.json';
import materialManifest from '@/materials/manifest.json';
import { MaterialLibrary } from '@/assets/anime6r/materials';
import type { Slot, SlotSpec } from '@/assets/anime6r/materials';
import {
  buildAnimeRecipe,
  ANIME_TIME,
  ANIME_SUN_DIR,
  ANIME_SUNSET_MIX,
} from '@/materials/anime6r/recipes';
import {
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';
import { brief } from '../layout';
import { buildModularWorld } from '../modular';
import { coastalAfternoonRig, dirFrom } from '../lighting';
import { BoardwalkReflector } from '../reflector';
import { installShinkaiAtmosphere } from '../atmosphere';
import { ShinkaiPost } from '../post';
import { buildAnimeRenderProxy, enableAnimeProxyLayers } from '../optimize';

type MoodId = 'rainbow' | 'sunset';

interface Preset {
  id: string;
  label: string;
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

const C = brief.cameras;
const PRESETS: Preset[] = [
  {
    id: 'hero',
    label: '1 · Rainbow Boardwalk Hero',
    pos: C.hero.pos as Preset['pos'],
    target: C.hero.target as Preset['target'],
    fov: C.hero.fov,
  },
  {
    id: 'closeup',
    label: '2 · Sunlit Terrace & AC Closeup',
    pos: C.closeup.pos as Preset['pos'],
    target: C.closeup.target as Preset['target'],
    fov: C.closeup.fov,
  },
  {
    id: 'railing',
    label: '3 · Seaside Railing & Ocean Glint',
    pos: [-1.5, 3.65, 2.8],
    target: [-14.0, 2.2, -32.0],
    fov: 50,
  },
  {
    id: 'aerial',
    label: '4 · Coastal Bay Aerial 45°',
    pos: C.top45.pos as Preset['pos'],
    target: C.top45.target as Preset['target'],
    fov: C.top45.fov,
  },
  {
    id: 'skyward',
    label: '5 · Poles & Skyward Rainbow',
    pos: [-0.2, 3.6, -2.5],
    target: [-6.5, 16.5, -36.0],
    fov: 56,
  },
];

export interface AnimeShowcaseState {
  ready: boolean;
  error?: string;
  backend: string;
  quality: QualityPreset;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  lutBakeMs: number;
  fps: number;
  frames: number;
  loadMs: number;
  preset: string;
  presets: string[];
  transitioning: boolean;
  mood: MoodId;
  post: boolean;
  hud: boolean;
  drawCalls: number;
  triangles: number;
  reflectPasses: number;
  setQuality(mode: QualityPreset): void;
  setPost(on: boolean): void;
  setMood(mode: MoodId): void;
  jumpPreset(id: string): void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function fillCatalog(proxyStats: { sourceDrawables: number; proxyDrawables: number; sourceTriangles: number; proxyTriangles: number }) {
  const assets = Object.entries(assetManifest as unknown as Record<string, { status?: string; version?: string | number }>)
    .filter(([k]) => k.startsWith('anime6r/'));
  const mats = Object.entries(materialManifest as Record<string, { lookdev?: { status?: string } }>)
    .filter(([k]) => k.startsWith('anime6r/'));
  const inv = brief.inventory;
  const el = document.getElementById('catalog');
  if (!el) return;
  el.innerHTML = `
    <li><b>L1 · Runtime Core</b>: 64³ VolumeNoiseLUT, StaticMergeProxy (${proxyStats.sourceDrawables}→${proxyStats.proxyDrawables} draws, lossless ${(proxyStats.proxyTriangles / 1000).toFixed(1)}k tris), StaticShadowBaker, DirtyPlanarReflector, Single-MRT AdaptivePostStack</li>
    <li><b>L2 · Style & Materials</b>: <code>anime-painterly</code> profile · ${mats.length} LUT-backed TSL recipes (<span class="ok">${mats.filter(([, m]) => m.lookdev?.status === 'verified').length}/${mats.length} verified</span>), zero external textures</li>
    <li><b>L2 · Modular Assets</b>: <span class="ok">${assets.filter(([, a]) => a.status === 'promoted').length}/${assets.length} promoted</span> (${assets.map(([k]) => k.slice(8)).join(', ')})</li>
    <li><b>L3 · Scene 006</b>: ${inv.buildings} stepped coastal buildings, ${inv.railings} tubular railings, ${inv.poles} utility poles + catenary wires, ${inv.foliage} normal-transferred foliage clusters + 1,800 feathered brush tufts, 12 cumulus cloud banks, double rainbow & 9 soaring seabirds</li>`;
}

async function main() {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityPreset;
  const initMood: MoodId = q.get('mood') === 'sunset' ? 'sunset' : 'rainbow';
  const staticMode = q.get('static') === '1';
  const hideHudInit = q.get('hud') === '0';

  if (hideHudInit) {
    document.body.classList.add('hud-hidden');
  }

  const lutBakeMs = Math.round(getVolumeNoiseLUT().bakeMs);

  const renderer = new THREE.WebGPURenderer({
    antialias: true,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.body.prepend(renderer.domElement);
  await renderer.init();

  const backend =
    'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';
  $('backend').textContent = backend;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const p0 = PRESETS[0];
  const camera = new THREE.PerspectiveCamera(p0.fov, window.innerWidth / window.innerHeight, 0.25, 4500);
  camera.position.set(...p0.pos);
  enableAnimeProxyLayers(camera);

  const scene = new THREE.Scene();
  const cfg = ds.lighting.coastalAfternoon;
  const sunDir = initMood === 'sunset' ? dirFrom(268, 13) : dirFrom(cfg.sun.azimuthDeg, cfg.sun.elevationDeg);
  ANIME_SUN_DIR.value.copy(sunDir);
  ANIME_SUNSET_MIX.value = initMood === 'sunset' ? 1 : 0;

  // Camera-dirty planar reflector for wet boardwalk & terrace puddles (0 idle passes!)
  const reflector = new BoardwalkReflector(camera, { dirtyCache: true, resolutionScale: 0.42 });

  const lib = new MaterialLibrary('pbr', (_slot: Slot, spec: SlotSpec) => {
    const built = buildAnimeRecipe(
      spec.recipe,
      { albedo: spec.albedo, params: spec.params },
      { sunDir, reflection: reflector.source, useDynamicSun: true },
    );
    return {
      material: built.material,
      recipeId: built.recipe.id,
      layers: built.layers,
      normalWrites: built.normalWrites,
    };
  });

  const world = buildModularWorld(brief, lib);
  const proxy = buildAnimeRenderProxy(world);
  scene.add(proxy.root);
  reflector.collectReceivers(proxy.root);
  fillCatalog(proxy.stats);

  const rig = coastalAfternoonRig(scene, renderer, { sunset: initMood === 'sunset' });
  const atm = installShinkaiAtmosphere(scene, { sunset: initMood === 'sunset' });
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = initMood === 'sunset' ? cfg.exposure * 0.96 : cfg.exposure;

  const post = new ShinkaiPost(renderer, scene, camera, { ao: true, aoSamples: 8, bloomScale: 0.35 });

  // OrbitControls with gentle damping & walkable-surface eye-clearance clamps
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.minDistance = 2.0;
  controls.maxDistance = 260;
  controls.maxPolarAngle = Math.PI * 0.72;
  controls.target.set(...p0.target);
  controls.update();

  let flight: { from: Preset; to: Preset; t: number } | undefined;
  const presetBtns = new Map<string, HTMLButtonElement>();

  const clampCamera = () => {
    const x = camera.position.x;
    const z = camera.position.z;
    // Keep eye cleanly above ocean, lower boardwalk, or upper concrete terrace
    let minY = 1.1;
    if (x > -2.5 && x < 1.5 && z < 15 && z > -58) minY = 2.85;
    else if (x >= 1.5 && x < 14 && z < 11 && z > -56) minY = 4.05;
    if (camera.position.y < minY) camera.position.y = minY;
    if (camera.position.x > 42) camera.position.x = 42;
  };

  const jumpPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    flight = undefined;
    state.transitioning = false;
    state.preset = p.id;
    camera.position.set(...p.pos);
    camera.fov = p.fov;
    camera.updateProjectionMatrix();
    controls.target.set(...p.target);
    controls.update();
    camera.updateMatrixWorld(true);
    reflector.invalidate();
    for (const [pid, b] of presetBtns) b.classList.toggle('active', pid === p.id);
  };

  const flyTo = (p: Preset) => {
    flight = {
      from: {
        id: state.preset,
        label: '',
        pos: [camera.position.x, camera.position.y, camera.position.z],
        target: [controls.target.x, controls.target.y, controls.target.z],
        fov: camera.fov,
      },
      to: p,
      t: 0,
    };
    state.transitioning = true;
    state.preset = p.id;
    for (const [pid, b] of presetBtns) b.classList.toggle('active', pid === p.id);
  };

  const moodBtn = $<HTMLButtonElement>('mood');
  const setMood = (mode: MoodId) => {
    state.mood = mode;
    const isSunset = mode === 'sunset';
    const d = isSunset ? dirFrom(268, 13) : dirFrom(cfg.sun.azimuthDeg, cfg.sun.elevationDeg);
    ANIME_SUN_DIR.value.copy(d);
    ANIME_SUNSET_MIX.value = isSunset ? 1 : 0;
    rig.applyMood(mode, renderer);
    atm.setMood(mode);
    renderer.toneMappingExposure = isSunset ? cfg.exposure * 0.96 : cfg.exposure;
    reflector.invalidate();
    moodBtn.textContent = isSunset ? 'Mood: Golden Hour Sunset' : 'Mood: After-Rain Rainbow';
    moodBtn.classList.toggle('active', isSunset);
  };

  const postBtn = $<HTMLButtonElement>('post');
  const setPost = (on: boolean) => {
    state.post = on;
    post.setEnabled(on);
    postBtn.textContent = `Cinematic Post: ${on ? 'On' : 'Off'}`;
    postBtn.classList.toggle('active', on);
  };

  const qualityBtn = $<HTMLButtonElement>('quality');
  const syncQualityUi = () => {
    state.dpr = renderer.getPixelRatio();
    state.canvasWidth = renderer.domElement.width;
    state.canvasHeight = renderer.domElement.height;
    qualityBtn.textContent = `Quality: ${QUALITY_PRESET_LABELS[state.quality]}`;
    qualityBtn.classList.toggle('active', state.quality === 'native');
  };

  const setQuality = (mode: QualityPreset) => {
    state.quality = mode;
    renderer.setPixelRatio(effectiveDprForQuality(mode));
    renderer.setSize(window.innerWidth, window.innerHeight);
    reflector.invalidate();
    syncQualityUi();
  };

  const state: AnimeShowcaseState = {
    ready: false,
    backend,
    quality: initQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    lutBakeMs,
    fps: 0,
    frames: 0,
    loadMs: 0,
    preset: 'hero',
    presets: PRESETS.map((p) => p.id),
    transitioning: false,
    mood: initMood,
    post: true,
    hud: !hideHudInit,
    drawCalls: 0,
    triangles: 0,
    reflectPasses: 0,
    setQuality,
    setPost,
    setMood,
    jumpPreset,
  };
  (window as unknown as { __SHOWCASE__?: AnimeShowcaseState }).__SHOWCASE__ = state;
  syncQualityUi();

  // Build camera preset buttons
  const presetsWrap = $('presets');
  for (const p of PRESETS) {
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.dataset.preset = p.id;
    btn.textContent = p.label;
    if (p.id === state.preset) btn.classList.add('active');
    btn.addEventListener('click', () => flyTo(p));
    presetsWrap.appendChild(btn);
    presetBtns.set(p.id, btn);
  }

  // Wire HUD controls
  moodBtn.textContent = initMood === 'sunset' ? 'Mood: Golden Hour Sunset' : 'Mood: After-Rain Rainbow';
  moodBtn.addEventListener('click', () => setMood(state.mood === 'rainbow' ? 'sunset' : 'rainbow'));
  postBtn.addEventListener('click', () => setPost(!state.post));
  qualityBtn.addEventListener('click', () => setQuality(nextQualityPreset(state.quality)));

  const hideBtn = $<HTMLButtonElement>('hide');
  const toggleHud = () => {
    state.hud = !state.hud;
    document.body.classList.toggle('hud-hidden', !state.hud);
    hideBtn.textContent = state.hud ? 'Hide HUD (H)' : 'Show HUD (H)';
  };
  hideBtn.addEventListener('click', toggleHud);

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const k = e.key.toLowerCase();
    if (k === 'h') toggleHud();
    else if (k >= '1' && k <= '5') {
      const idx = Number(k) - 1;
      if (PRESETS[idx]) flyTo(PRESETS[idx]);
    }
  });

  controls.addEventListener('start', () => {
    flight = undefined;
    state.transitioning = false;
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(effectiveDprForQuality(state.quality));
    renderer.setSize(window.innerWidth, window.innerHeight);
    reflector.invalidate();
    syncQualityUi();
  });

  await renderer.compileAsync(scene, camera);

  // Initial warm render
  reflector.update(renderer, scene, camera);
  post.render();

  state.loadMs = Math.round(performance.now() - t0);
  $('load').textContent = `${state.loadMs} ms`;
  state.ready = true;

  let prevMs = performance.now();
  let fpsAccum = 0;
  let fpsFrames = 0;
  let elapsed = 0;

  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min((now - prevMs) / 1000, 0.1);
    prevMs = now;

    if (!staticMode) {
      elapsed += dt;
      ANIME_TIME.value = elapsed;
      atm.update(elapsed);
    }

    if (flight) {
      flight.t = Math.min(1, flight.t + dt / 1.6);
      const u = flight.t;
      const e = u * u * u * (u * (u * 6 - 15) + 10);
      camera.position.set(
        THREE.MathUtils.lerp(flight.from.pos[0], flight.to.pos[0], e),
        THREE.MathUtils.lerp(flight.from.pos[1], flight.to.pos[1], e),
        THREE.MathUtils.lerp(flight.from.pos[2], flight.to.pos[2], e),
      );
      controls.target.set(
        THREE.MathUtils.lerp(flight.from.target[0], flight.to.target[0], e),
        THREE.MathUtils.lerp(flight.from.target[1], flight.to.target[1], e),
        THREE.MathUtils.lerp(flight.from.target[2], flight.to.target[2], e),
      );
      camera.fov = THREE.MathUtils.lerp(flight.from.fov, flight.to.fov, e);
      camera.updateProjectionMatrix();
      if (flight.t >= 1) {
        flight = undefined;
        state.transitioning = false;
      }
    }

    controls.update();
    clampCamera();
    camera.updateMatrixWorld(true);

    reflector.update(renderer, scene, camera);
    post.render();

    state.frames++;
    state.drawCalls = renderer.info.render.drawCalls;
    state.triangles = renderer.info.render.triangles;
    state.reflectPasses = reflector.stats.passes;

    fpsAccum += dt;
    fpsFrames++;
    if (fpsAccum >= 0.4) {
      state.fps = Math.round(fpsFrames / fpsAccum);
      $('fps').textContent = `${state.fps}`;
      $('draws').textContent = `${state.drawCalls}`;
      $('tris').textContent = `${(state.triangles / 1000).toFixed(1)}k`;
      fpsAccum = 0;
      fpsFrames = 0;
    }
  });
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
  const w = window as unknown as { __SHOWCASE__?: AnimeShowcaseState };
  if (w.__SHOWCASE__) w.__SHOWCASE__.error = msg;
  console.error(err);
});
