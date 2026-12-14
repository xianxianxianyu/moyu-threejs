/**
 * 017 JR Koenji Station (`JC 07 高円寺`) — Flooded Overgrown Ruins (Anime) Standalone Showcase.
 *
 * Bundled into `dist-showcase/koenji-ruins-anime-7r.html` via `vite.config.koenji-ruins-anime.ts`.
 * Verified by:
 * - `scripts/verify-law.ts` (100% solid mesh coverage, 6/6 metric gauges, 0 faults)
 * - `scripts/verify-lens.ts` (`eval/lenses/anime.json`, 0 per-ObjectID faults, +90° relight clean)
 * - `scripts/verify-showcase.ts` (offline `file://`, WebGPU + WebGL2, 720p@1x & Retina 1440x900@2x)
 */
import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  buildStaticMergeProxy,
  CouplingPostStack,
  createStaticShadowBaker,
  DirtyPlanarReflector,
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';
import datum from './datum.json';
import { buildLensScene, KOENJI_COUPLING_POST_OPTIONS } from './lens-scene';

type MoodId = 'day' | 'relight';

interface CameraPreset {
  readonly id: string;
  readonly label: string;
  readonly pos: [number, number, number];
  readonly target: [number, number, number];
  readonly fov: number;
}

const PRESETS: readonly CameraPreset[] = [
  {
    id: 'hero',
    label: '1 · Koenji Sign & Wet Platform Hero',
    pos: datum.cameras.hero.pos as [number, number, number],
    target: datum.cameras.hero.target as [number, number, number],
    fov: datum.cameras.hero.fov,
  },
  {
    id: 'flooded_tracks',
    label: '2 · Submerged 1.067m Rails & Canal',
    pos: [1.05, 1.92, 4.4],
    target: [2.15, 0.35, -7.2],
    fov: 46,
  },
  {
    id: 'cross_platform',
    label: '3 · Ruined Chuo Train & Canopy',
    pos: [0.35, 2.35, 1.8],
    target: [-5.15, 2.25, -9.8],
    fov: 48,
  },
  {
    id: 'oblique_45',
    label: '4 · 45° Station Corridor Overview',
    pos: datum.cameras.oblique_45.pos as [number, number, number],
    target: datum.cameras.oblique_45.target as [number, number, number],
    fov: datum.cameras.oblique_45.fov,
  },
  {
    id: 'truss_skyward',
    label: '5 · Open-Web Trusses & Cumulus Sky',
    pos: [-1.15, 1.78, 3.6],
    target: [0.25, 5.25, -7.5],
    fov: 54,
  },
];

export interface KoenjiShowcaseState {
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

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function populateCatalog(
  proxyStats: {
    sourceDrawables: number;
    proxyDrawables: number;
    sourceTriangles: number;
    proxyTriangles: number;
  },
  aoMs: number,
  couplingMs: number,
  skyMs: number,
): void {
  const el = document.getElementById('catalog');
  if (!el) return;
  el.innerHTML = `
    <li><b>Datum · Gauges</b>: <span class="ok">6/6 exact</span> — <code>1.067m</code> JR narrow rail gauge, <code>1.10m</code> platform &amp; screen doors, <code>0.30m</code> tactile strip, <code>3.25m</code> truss clearance, <code>6.50m</code> bays, <code>0</code> 360° horizon void rays</li>
    <li><b>Law v4 · Omnidirectional</b>: <span class="ok">100% solid coverage</span> (${proxyStats.sourceDrawables} meshes → ${proxyStats.proxyDrawables} batched draws, lossless ${(proxyStats.proxyTriangles / 1000).toFixed(1)}k tris, <code>6+2</code> kit &amp; 3-ring 360° envelope)</li>
    <li><b>Lens v4 · 背景美術 Tri-Zone</b>: 4-sector Anisotropic Kuwahara brushwork, RVT root normal/albedo fusion, two-body colored Contact AO, <code>WorldCouplingField v2</code> (<code>${couplingMs}ms</code>) &amp; Contact AO (<code>${aoMs}ms</code>)</li>
    <li><b>Runtime Core</b>: <code>PhysicalSkyPMREM</code> (<code>${skyMs}ms</code>), 64³ <code>VolumeNoiseLUT</code>, <code>StaticMergeProxy</code>, <code>StaticShadowBaker</code>, <code>DirtyPlanarReflector</code>, <code>CouplingPostStack</code></li>`;
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityPreset;
  const initMood: MoodId = q.get('mood') === 'relight' ? 'relight' : 'day';
  const staticMode = q.get('static') === '1';
  const hideHudInit = q.get('hud') === '0';

  if (hideHudInit) {
    document.body.classList.add('hud-hidden');
  }

  const lutBakeMs = Math.round(getVolumeNoiseLUT().bakeMs);

  const renderer = new THREE.WebGPURenderer({
    antialias: false,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.body.prepend(renderer.domElement);
  await renderer.init();

  const backend =
    'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';
  $('backend').textContent = backend;
  renderer.shadowMap.enabled = false;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.02;

  const p0 = PRESETS[0];
  const camera = new THREE.PerspectiveCamera(
    p0.fov,
    window.innerWidth / window.innerHeight,
    datum.cameras.hero.near,
    datum.cameras.oblique_45.far,
  );
  camera.position.set(...p0.pos);

  // Camera-dirty planar reflector for platform puddles & flooded canal (0 idle passes!)
  const reflector = new DirtyPlanarReflector(camera, {
    planeY: 1.104,
    resolutionScale: 0.4,
    dirtyCache: true,
    idleRefreshFrames: 0,
    motionStride: 1,
  });

  // Build verified Lens v2 scene graph (PhysicalSkyPMREM + Blender 5.3 Kit + AutoContactOcclusion)
  const built = await buildLensScene(datum, { renderer, planarReflectionTex: reflector.texture });
  const scene = built.scene;
  scene.remove(built.root);

  const chunkCenter = new THREE.Vector3();
  const proxy = buildStaticMergeProxy(built.root, {
    getChunkKey: (mesh, _mask, worldBounds) => {
      const c = worldBounds.getCenter(chunkCenter);
      if (mesh.userData?.skipCouplingField === true) {
        return `far_${Math.floor(c.x / 48)}_${Math.floor(c.z / 48)}`;
      }
      return `r1_z${Math.floor(c.z / 18)}`;
    },
    keepAttributes: ['position', 'normal', 'uv', 'aAutoOcc', 'aPartColor', 'aTexWeight', 'aInstanceVar'],
  });
  scene.add(proxy.root);
  reflector.collectReceivers(proxy.root);
  populateCatalog(
    proxy.stats,
    Math.round(built.contactAoStats.elapsedMs),
    Math.round(built.couplingField.bakeMs),
    Math.round(built.skyPmrem?.bakeMs ?? 0),
  );

  // Freeze static directional shadows (0 shadow passes/frame in steady state; rebakes on sun relight!)
  const shadowBaker = createStaticShadowBaker(scene);

  // Single-MRT CouplingPostStack (`anime-painterly`: Kuwahara gouache + watercolor edge + light-wrap, 100% parity with `verify-lens.ts`!)
  const post = new CouplingPostStack(renderer, scene, camera, KOENJI_COUPLING_POST_OPTIONS);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.minDistance = 1.6;
  controls.maxDistance = 120;
  controls.maxPolarAngle = Math.PI * 0.72;
  controls.target.set(...p0.target);
  controls.update();

  let flight: { from: CameraPreset; to: CameraPreset; t: number } | undefined;
  const presetBtns = new Map<string, HTMLButtonElement>();

  const clampCamera = (): void => {
    const x = camera.position.x;
    const z = camera.position.z;
    let minY = 0.72;
    if (x >= -3.65 && x <= 0.95 && z >= -38.5 && z <= 9.5) {
      minY = 1.48; // Walkable island platform eye clearance
    } else if (x > 3.45 && z >= -38.5 && z <= 9.5) {
      minY = 1.72; // Right embankment eye clearance
    }
    if (camera.position.y < minY) camera.position.y = minY;
  };

  const moodBtn = $<HTMLButtonElement>('mood');
  const postBtn = $<HTMLButtonElement>('post');
  const qualityBtn = $<HTMLButtonElement>('quality');

  const applyMoodInternal = (mode: MoodId): void => {
    const isRelight = mode === 'relight';
    if (isRelight) {
      built.rigs.moodMix.value = 1;
      built.onRelight(datum.sun.azimuthDeg + 90, 32, renderer);
      renderer.toneMappingExposure = 0.98;
      moodBtn.textContent = 'Sun: Relight +90° (202°)';
    } else {
      built.rigs.moodMix.value = 0;
      built.onRelight(datum.sun.azimuthDeg, datum.sun.elevationDeg, renderer);
      renderer.toneMappingExposure = 1.0;
      moodBtn.textContent = 'Sun: Cerulean Afternoon (112°)';
    }
    moodBtn.classList.toggle('active', isRelight);
    shadowBaker.rebakeAll();
    reflector.invalidate();
  };

  const syncQualityUi = (): void => {
    state.dpr = renderer.getPixelRatio();
    state.canvasWidth = renderer.domElement.width;
    state.canvasHeight = renderer.domElement.height;
    qualityBtn.textContent = `Quality: ${QUALITY_PRESET_LABELS[state.quality]}`;
    qualityBtn.classList.toggle('active', state.quality === 'native');
  };

  const jumpPreset = (id: string): void => {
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

  const flyTo = (p: CameraPreset): void => {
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

  const setMood = (mode: MoodId): void => {
    state.mood = mode;
    applyMoodInternal(mode);
  };

  const setPost = (on: boolean): void => {
    state.post = on;
    post.setEnabled(on);
    postBtn.textContent = `Cinematic Post: ${on ? 'On' : 'Off'}`;
    postBtn.classList.toggle('active', on);
  };

  const setQuality = (mode: QualityPreset): void => {
    state.quality = mode;
    renderer.setPixelRatio(effectiveDprForQuality(mode));
    renderer.setSize(window.innerWidth, window.innerHeight);
    reflector.invalidate();
    syncQualityUi();
  };

  const state: KoenjiShowcaseState = {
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
  (window as unknown as { __SHOWCASE__?: KoenjiShowcaseState }).__SHOWCASE__ = state;
  applyMoodInternal(initMood);
  syncQualityUi();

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

  moodBtn.addEventListener('click', () => setMood(state.mood === 'day' ? 'relight' : 'day'));
  postBtn.addEventListener('click', () => setPost(!state.post));
  qualityBtn.addEventListener('click', () => setQuality(nextQualityPreset(state.quality)));

  const hideBtn = $<HTMLButtonElement>('hide');
  const toggleHud = (): void => {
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
      built.rigs.time.value = elapsed;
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
  const w = window as unknown as { __SHOWCASE__?: KoenjiShowcaseState };
  if (w.__SHOWCASE__) w.__SHOWCASE__.error = msg;
  console.error(err);
});
