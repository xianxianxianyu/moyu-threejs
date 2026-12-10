import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  QUALITY_PRESET_LABELS,
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  type QualityPreset,
} from '@/runtime';
import { purpleCloudWindTime } from '@/materials/wukongPurpleCloud/recipes';
import { getAutumnSprigAtlas } from '@/styles/photoreal-ornate/ops/autumnSubsurfaceFoliage';
import { terrainHeight } from '@/assets/wukongPurpleCloud/courtyardTerrain';
import { BRIEF, assemblePurpleCloudRuntime, type CameraSpec } from '../scene';
import { createPurpleCloudPost } from '../post';
import type { PurpleCloudMood } from '../atmosphere';

interface PresetDef {
  id: string;
  label: string;
  cam: CameraSpec;
}

const CAMS = BRIEF.cameras as unknown as Record<string, CameraSpec>;

const PRESETS: PresetDef[] = [
  { id: 'hero', label: '金秋古树全景 / Hero Courtyard', cam: CAMS.hero },
  { id: 'closeup', label: '古观飞檐斗拱 / Pavilion Eaves', cam: CAMS.closeup },
  { id: 'top45', label: '紫云庭院鸟瞰 / Courtyard 45°', cam: CAMS.top45 },
  { id: 'overview', label: '群峰秋林远眺 / Valley Overview', cam: CAMS.overview },
  { id: 'veranda', label: '古树倒影仰望 / Canopy & Spring', cam: CAMS.veranda },
];

const MOOD_LABELS: Record<PurpleCloudMood, string> = {
  goldenSun: '金秋晨光 Golden Autumn Sun',
  crimsonDusk: '暮霞紫云 Crimson Dusk Mist',
};

const TWEEN_MS = 1600;
const TARGET_BOX = new THREE.Box3(new THREE.Vector3(-12, 0.2, -14), new THREE.Vector3(12, 8.5, 10));
const EYE_CLEARANCE = 0.42;

export interface PurpleCloudShowcaseApi {
  ready: boolean;
  error?: string;
  backend: 'WebGPU' | 'WebGL2';
  quality: QualityPreset;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  lutBakeMs: number;
  sprigBakeMs: number;
  loadMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  reflectPasses: number;
  mood: PurpleCloudMood;
  post: boolean;
  preset: string;
  tweening: boolean;
  presets: string[];
  setMood(m: PurpleCloudMood): void;
  setPost(on: boolean): void;
  setQuality(q: QualityPreset): void;
  jumpPreset(id: string): void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

async function main() {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const isStatic = q.get('static') === '1';
  if (q.get('hud') === '0') document.body.classList.add('hud-hidden');

  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityPreset;
  const initMood: PurpleCloudMood = q.get('mood') === 'crimsonDusk' ? 'crimsonDusk' : 'goldenSun';

  const renderer = new WebGPURenderer({
    antialias: true,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  $('stage').appendChild(renderer.domElement);
  await renderer.init();

  const backend: 'WebGPU' | 'WebGL2' =
    'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';

  // Pre-warm Q1 64^3 3D volume noise LUT + Q3 512x512 multi-leaf autumn sprig atlas
  const lutBakeMs = getVolumeNoiseLUT().bakeMs;
  const sprigBakeMs = getAutumnSprigAtlas().bakeMs;

  const camera = new THREE.PerspectiveCamera(PRESETS[0].cam.fov, innerWidth / innerHeight, 0.1, 2500);
  camera.position.set(...PRESETS[0].cam.pos);
  camera.lookAt(...PRESETS[0].cam.target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);

  const rt = await assemblePurpleCloudRuntime('r7', renderer, camera, initMood);
  const post = createPurpleCloudPost(renderer, rt.scene, camera, {
    enabled: q.get('post') !== '0',
    aoScale: Number(q.get('aoScale') ?? 0.42),
    aoSamples: Number(q.get('aoSamples') ?? 6),
    aoOff: q.get('aoOff') === '1',
    bloomScale: Number(q.get('bloomScale') ?? 0.35),
    bloomOff: q.get('bloomOff') === '1',
    aa: (q.get('aa') as 'smaa' | 'fxaa' | 'none' | null) ?? 'fxaa',
  });

  // Populate 4-layer architecture breakdown in HUD
  const ms = rt.built.mergeStats;
  const dr = rt.built.dressing;
  $('catalog').innerHTML = [
    [
      'L1 / Q1',
      `VolumeNoiseLUT (${lutBakeMs}ms) · StaticShadowBaker (0 shadow/f) · StaticMergeProxy (${ms?.sourceDrawables ?? 0}→${ms?.proxyDrawables ?? 0} draws) · DirtyPlanarReflector · AdaptivePostStack`,
    ],
    [
      'L2 / Q3',
      `autumnSubsurfaceFoliage (512² 68-leaf sprig ${sprigBakeMs}ms, backlit SSS) + microMineralGrit, crevicePatinaPolish, worldMossAccumulation, organicGrainStretch`,
    ],
    [
      'L3 / Q4',
      `${rt.built.placed.length} placed assets · 17 TSL PBR recipes · ${(dr?.fallenLeaves ?? 0) + (dr?.roofLeaves ?? 0)} fallen leaves · ${dr?.pebbles ?? 0} pebbles · ${dr?.ferns ?? 0} ferns · drifting leaves & gorge mist`,
    ],
    ['L4', `Single-file offline HTML · ${backend} active · Native Retina 2.0× default`],
  ]
    .map(([layer, desc]) => `<li><b>${layer}</b>: ${desc}</li>`)
    .join('');

  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true,
    dampingFactor: 0.06,
    minDistance: 2.0,
    maxDistance: 42.0,
    minPolarAngle: 0.14,
    maxPolarAngle: Math.PI * 0.58,
    rotateSpeed: 0.62,
    zoomSpeed: 0.8,
    panSpeed: 0.6,
  });
  controls.target.set(...PRESETS[0].cam.target);
  controls.update();

  let tween: {
    from: [THREE.Vector3, THREE.Vector3, number];
    to: [THREE.Vector3, THREE.Vector3, number];
    start: number;
  } | null = null;

  const updateResLabel = () => {
    const c = renderer.domElement;
    api.canvasWidth = c.width;
    api.canvasHeight = c.height;
    api.dpr = renderer.getPixelRatio();
    $('res').textContent = `${c.width}×${c.height}`;
  };

  const jumpCam = (cam: CameraSpec) => {
    camera.position.set(...cam.pos);
    camera.fov = cam.fov;
    camera.updateProjectionMatrix();
    controls.target.set(...cam.target);
    controls.update();
    camera.updateMatrixWorld(true);
    rt.reflector?.invalidate();
  };

  const setPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    api.preset = id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('active', b.dataset.preset === id));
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
      .forEach((b) => b.classList.toggle('active', b.dataset.preset === id));
    jumpCam(p.cam);
  };

  const setMood = (m: PurpleCloudMood) => {
    api.mood = m;
    rt.rig.setMood(m);
    rt.atmosphere?.setMood(m);
    rt.shadows?.rebakeKey();
    rt.reflector?.invalidate();
    $('mood').textContent = `Mood: ${MOOD_LABELS[m]}`;
    $('mood').classList.toggle('active', m === 'goldenSun');
  };

  const setPost = (on: boolean) => {
    api.post = on;
    post.setEnabled(on);
    $('post').textContent = `Cinematic Post: ${on ? 'On' : 'Off'}`;
    $('post').classList.toggle('active', on);
  };

  const setQuality = (mode: QualityPreset) => {
    api.quality = mode;
    renderer.setPixelRatio(effectiveDprForQuality(mode));
    renderer.setSize(innerWidth, innerHeight);
    rt.reflector?.invalidate();
    updateResLabel();
    $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[mode]}`;
    $('quality').classList.toggle('active', mode === 'native');
  };

  const api: PurpleCloudShowcaseApi = {
    ready: false,
    backend,
    quality: initQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    lutBakeMs,
    sprigBakeMs,
    loadMs: 0,
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    reflectPasses: 0,
    mood: initMood,
    post: post.enabled,
    preset: PRESETS[0].id,
    tweening: false,
    presets: PRESETS.map((p) => p.id),
    setMood,
    setPost,
    setQuality,
    jumpPreset,
  };
  (window as unknown as { __SHOWCASE__?: PurpleCloudShowcaseApi }).__SHOWCASE__ = api;

  // Wire HUD buttons & hotkeys
  $('backend').textContent = backend;
  $('presets').innerHTML = PRESETS.map(
    (p, idx) => `<button class="btn${idx === 0 ? ' active' : ''}" data-preset="${p.id}" type="button"><kbd>${idx + 1}</kbd>${p.label}</button>`,
  ).join('');
  document
    .querySelectorAll<HTMLButtonElement>('[data-preset]')
    .forEach((btn) => btn.addEventListener('click', () => setPreset(btn.dataset.preset!)));

  $('mood').textContent = `Mood: ${MOOD_LABELS[initMood]}`;
  $('mood').addEventListener('click', () => setMood(api.mood === 'goldenSun' ? 'crimsonDusk' : 'goldenSun'));
  $('post').textContent = `Cinematic Post: ${api.post ? 'On' : 'Off'}`;
  $('post').classList.toggle('active', api.post);
  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[initQuality]}`;
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));

  const toggleHud = () => document.body.classList.toggle('hud-hidden');
  $('hide').addEventListener('click', toggleHud);

  addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'h' || e.key === 'H') toggleHud();
    const n = Number(e.key);
    if (n >= 1 && n <= PRESETS.length) setPreset(PRESETS[n - 1].id);
  });

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    rt.reflector?.invalidate();
    updateResLabel();
  });

  // Pre-compile shaders & warm-up render
  await renderer.compileAsync(rt.scene, camera);
  rt.reflector?.invalidate();
  rt.reflector?.update(renderer, rt.scene, camera);
  post.render();
  updateResLabel();
  api.loadMs = Math.round(performance.now() - t0);
  $('load').textContent = `${api.loadMs}ms`;
  api.ready = true;

  // Animation & telemetry loop
  let frames = 0;
  let fpsTimer = performance.now();
  const animStart = performance.now();

  renderer.setAnimationLoop(() => {
    const now = performance.now();

    // Update eased preset tween or damped OrbitControls
    if (tween) {
      const u = Math.min(1, (now - tween.start) / TWEEN_MS);
      const k = easeInOutCubic(u);
      camera.position.lerpVectors(tween.from[0], tween.to[0], k);
      controls.target.lerpVectors(tween.from[1], tween.to[1], k);
      camera.fov = THREE.MathUtils.lerp(tween.from[2], tween.to[2], k);
      camera.updateProjectionMatrix();
      if (u >= 1) {
        tween = null;
        controls.enabled = true;
        api.tweening = false;
      }
    } else {
      controls.update();
    }

    // Clamp target inside courtyard valley & enforce terrain eye clearance
    controls.target.clamp(TARGET_BOX.min, TARGET_BOX.max);
    const minEyeY = terrainHeight(camera.position.x, camera.position.z) + EYE_CLEARANCE;
    if (camera.position.y < minEyeY) camera.position.y = minEyeY;
    camera.updateMatrixWorld();

    // Live gentle procedural motion (0 when ?static=1 for bit-exact parity)
    const tSec = isStatic ? 0 : (now - animStart) * 0.001;
    purpleCloudWindTime.value = tSec;
    rt.atmosphere?.update(tSec);

    renderer.info.reset();
    rt.reflector?.update(renderer, rt.scene, camera);
    post.render();

    api.drawCalls = renderer.info.render.drawCalls;
    api.triangles = renderer.info.render.triangles;
    api.reflectPasses = rt.reflector?.passesRendered ?? 0;

    frames++;
    const dt = now - fpsTimer;
    if (dt >= 500) {
      api.fps = Math.round((frames * 1000) / dt);
      $('fps').textContent = String(api.fps);
      $('draws').textContent = String(api.drawCalls);
      $('tris').textContent = `${Math.round(api.triangles / 1000)}k`;
      frames = 0;
      fpsTimer = now;
    }
  });
}

main().catch((err) => {
  console.error(err);
  (window as unknown as { __SHOWCASE__?: { ready: boolean; error: string } }).__SHOWCASE__ = {
    ready: false,
    error: err instanceof Error ? err.message : String(err),
  };
});
