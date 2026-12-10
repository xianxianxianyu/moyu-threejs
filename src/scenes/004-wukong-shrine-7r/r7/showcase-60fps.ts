import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BRIEF, type CameraSpec } from '../brief';
import { buildScene, ground, setupLighting, type Mood } from '../scene';
import { createDressing } from '../dressing';
import { createAtmosphere } from '../atmosphere';
import { assignLayers, LAYER, mergeStatic } from '../optimize';
import { windTime } from '../../../materials/wukong7r/nodes';
import {
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '../../../runtime';
import {
  applyRecipeMaterials60,
  installSingleBakeShadows,
  installSmartReflector,
  upgradeDressingMaterials60,
  type SmartReflectorHandle,
} from './integrate-60fps';
import { createPost60 } from './post-60fps';

/**
 * R7 standalone 60 FPS interactive showcase — pure algorithmic & rendering-layer optimization
 * (100% original geometry, foliage, lighting, reflections, and cinematic post preserved):
 *   Stage 1: True single-bake static shadows (0 shadow passes/frame in steady state; re-bake on mood toggle)
 *   Stage 2: Startup-baked 64^3 3D Perlin FBM & Worley volume LUTs (replaces ~40+ noise octaves/pixel)
 *   Stage 3: Half-res GTAO (0.5x, 8 samples) + scaled emissive Bloom + fast AA (Cinematic Post ON)
 *   Stage 4: Camera-dirty cached planar puddle reflector (0.35x, bounces=false)
 */

interface Preset { id: string; label: string; cam: CameraSpec }
const PRESETS: Preset[] = [
  { id: 'hero', label: '土地庙全景 / Hero', cam: BRIEF.cameras.hero },
  { id: 'censer', label: '青铜香炉与神龛 / Censer & Idol', cam: BRIEF.cameras.closeup },
  { id: 'steps', label: '古道湿阶 / Mossy Steps', cam: { pos: [0.55, 0.45, 1.3], target: [-0.15, 1.9, -4.5], fov: 46 } },
  { id: 'aerial', label: '黑风山谷俯瞰 / Aerial 45°', cam: BRIEF.cameras.top45 },
  { id: 'pine', label: '古松竹影侧望 / Pine & Bamboo', cam: { pos: [-4.4, 1.4, 4.6], target: [3.2, 4.0, -4.2], fov: 48 } },
];
const MOOD_LABEL: Record<Mood, string> = { twilight: '暮色月影 Twilight', dawn: '晨雾金光 Dawn Mist' };
type QualityMode = QualityPreset;
const QUALITY_LABEL = QUALITY_PRESET_LABELS;

const TWEEN_MS = 1600;
const TARGET_BOX = new THREE.Box3(new THREE.Vector3(-10, 0, -15), new THREE.Vector3(10, 8, 6));
const EYE_CLEARANCE = 0.35;

export interface Showcase60Api {
  ready: boolean;
  backend: 'WebGPU' | 'WebGL2';
  stage: number;
  quality: QualityMode;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  lutBakeMs: number;
  loadMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  reflectPasses: number;
  mood: Mood;
  post: boolean;
  preset: string;
  tweening: boolean;
  presets: string[];
  setMood(m: Mood): void;
  setPost(on: boolean): void;
  setQuality(q: QualityMode): void;
  jumpPreset(id: string): void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

async function main() {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const stage = Number(q.get('stage') ?? 4);
  const isStatic = q.get('static') === '1';
  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityMode;

  const renderer = new WebGPURenderer({ antialias: true, forceWebGL: q.get('backend') === 'webgl' });
  const effectiveDpr = (mode: QualityMode) => effectiveDprForQuality(mode);
  renderer.setPixelRatio(effectiveDpr(initQuality));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  $('stage').appendChild(renderer.domElement);
  await renderer.init();
  const backend = 'isWebGLBackend' in renderer.backend ? 'WebGL2' : 'WebGPU';

  // ---- Stage toggles (stage 0=baseline, 1=+shadows, 2=+3D LUT, 3=+post, 4=+smart reflector) ----
  const useSingleBakeShadows = stage >= 1;
  const useLut = stage >= 2;
  const useOptPost = stage >= 3;
  const useSmartReflect = stage >= 4;

  const lutBakeMs = useLut ? getVolumeNoiseLUT().bakeMs : 0;

  // ---- the R7 build: L0 layout -> L1 lighting -> L2 materials -> L3 atmosphere + post ----
  const scene = new THREE.Scene();
  const built = buildScene('r7');
  scene.add(built.root);

  const reflectScale = Number(q.get('reflectScale') ?? (useSmartReflect ? 0.35 : 0.5));
  const { mirror } = applyRecipeMaterials60(built, {
    useLut,
    reflectScale,
    reflectBounces: !useSmartReflect,
  });

  const dressingBuilt = createDressing(built);
  if (useLut) upgradeDressingMaterials60(dressingBuilt.group);
  const dressing = dressingBuilt.stats;

  const rig = await setupLighting('r7', 'beauty', scene, renderer, built);
  const atmo = createAtmosphere(scene, built.anchors.censerTop, built.anchors.incenseTips);
  assignLayers(built, rig.sky, { roofCastsAlcove: false });
  const merge = mergeStatic(built.root);

  const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.1, 2500);
  mirror.reflector.getVirtualCamera(camera).layers.set(LAYER.reflect);

  // Stage 1: True single-bake static shadows (0 shadow passes/frame in steady state)
  const shadows = useSingleBakeShadows ? installSingleBakeShadows(scene) : null;

  // Stage 4: Camera-dirty cached planar reflector
  const smartReflect: SmartReflectorHandle | null = useSmartReflect
    ? installSmartReflector(mirror, { idleRefreshFrames: 0, motionStride: 1 })
    : null;

  // Stage 3: Algorithmic Post-Processing (Cinematic Post ON by default)
  const aaParam = q.get('aa') as 'smaa' | 'fxaa' | 'none' | null;
  const post = createPost60(renderer, scene, camera, {
    enabled: true,
    aoScale: Number(q.get('aoScale') ?? (useOptPost ? 0.5 : 1.0)),
    aoSamples: Number(q.get('aoSamples') ?? (useOptPost ? 8 : 16)),
    aoOff: q.get('aoOff') === '1',
    bloomScale: Number(q.get('bloomScale') ?? (useOptPost ? 0.35 : 0.5)),
    bloomOff: q.get('bloomOff') === '1',
    aa: aaParam ?? 'smaa',
  });

  const recipes = new Set<string>(), fx = new Set<string>();
  let lights = 0;
  scene.traverse((o) => {
    const name = ((o as THREE.Mesh).material as THREE.Material | undefined)?.name;
    if (name?.startsWith('wukong7r/')) recipes.add(name.split(':')[0]);
    if (o.userData.fx) fx.add(o.userData.fx as string);
    if ((o as THREE.Light).isLight) lights++;
  });
  $('layers').innerHTML = [
    ['L0', 'Layout', `${built.placed.length} placed assets · ${merge.meshesBefore}→${merge.meshesAfter} static draws (100% geometry intact)`],
    ['L1', 'Lighting', `Preetham sky + PMREM IBL · ${lights} lights · single-bake static shadows`],
    ['L2', 'Materials', `${recipes.size} TSL recipes · ${useLut ? `64³ 3D volume LUT (${lutBakeMs} ms bake)` : 'procedural noise'}`],
    ['L3', 'Atmosphere & post', `height fog · ${fx.size} fx (${[...fx].join(', ')}) · ${dressing.leaves + dressing.needles + dressing.pebbles + dressing.ferns} dressing · half-res GTAO · emissive bloom · SMAA`],
  ].map(([l, n, d]) => `<li><b>${l}</b> <span class="ln">${n}</span><span class="ld">${d}</span></li>`).join('');

  // ---- camera: clamped, damped orbit + eased presets ----
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true, dampingFactor: 0.06, minDistance: 1.2, maxDistance: 38,
    minPolarAngle: 0.15, maxPolarAngle: Math.PI * 0.53, rotateSpeed: 0.6, zoomSpeed: 0.8, panSpeed: 0.6,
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
    smartReflect?.invalidate();
  };
  const setPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id)!;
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
    const p = PRESETS.find((x) => x.id === id)!;
    tween = null;
    controls.enabled = true;
    api.tweening = false;
    api.preset = id;
    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => b.classList.toggle('on', b.dataset.preset === id));
    jump(p.cam);
  };

  const setMood = (m: Mood) => {
    api.mood = m;
    rig.setMood(m);
    atmo.setMood(m);
    // Re-bake directional sun/moon shadow map on mood switch & invalidate reflection cache
    shadows?.rebakeKey();
    smartReflect?.invalidate();
    $('mood').textContent = `Mood: ${MOOD_LABEL[m]}`;
    document.body.dataset.mood = m;
  };
  const setPost = (on: boolean) => {
    api.post = on;
    post.setEnabled(on);
    $('post').textContent = `Cinematic Post: ${on ? 'On' : 'Off'}`;
    $('post').classList.toggle('on', on);
  };
  const setQuality = (mode: QualityMode) => {
    api.quality = mode;
    renderer.setPixelRatio(effectiveDpr(mode));
    renderer.setSize(innerWidth, innerHeight);
    smartReflect?.invalidate();
    updateResLabel();
    $('quality').textContent = `Quality: ${QUALITY_LABEL[mode]}`;
    $('quality').classList.toggle('on', mode === 'native');
  };

  const api: Showcase60Api = {
    ready: false, backend, stage, quality: initQuality, dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width, canvasHeight: renderer.domElement.height,
    lutBakeMs, loadMs: 0, fps: 0, drawCalls: 0, triangles: 0, reflectPasses: 0,
    mood: 'twilight', post: true, preset: 'hero', tweening: false,
    presets: PRESETS.map((p) => p.id),
    setMood, setPost, setQuality, jumpPreset,
  };
  (window as unknown as { __SHOWCASE__?: Showcase60Api }).__SHOWCASE__ = api;

  // ---- HUD wiring ----
  $('presets').innerHTML = PRESETS.map((p, i) => `<button class="row" data-preset="${p.id}"><kbd>${i + 1}</kbd>${p.label}</button>`).join('');
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => b.addEventListener('click', () => setPreset(b.dataset.preset!)));
  document.querySelector('[data-preset="hero"]')!.classList.add('on');
  $('mood').addEventListener('click', () => setMood(api.mood === 'twilight' ? 'dawn' : 'twilight'));
  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').addEventListener('click', () => {
    setQuality(nextQualityPreset(api.quality));
  });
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
  $('quality').textContent = `Quality: ${QUALITY_LABEL[initQuality]}`;
  $('quality').classList.toggle('on', initQuality === 'native');
  updateResLabel();

  jump(PRESETS[0].cam);
  const initView = q.get('view');
  if (initView && PRESETS.some((p) => p.id === initView)) jumpPreset(initView);
  if (q.get('mood') === 'dawn') setMood('dawn');
  if (q.get('hud') === '0') document.body.classList.add('hud-hidden');

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    smartReflect?.invalidate();
    updateResLabel();
  });

  await renderer.compileAsync(scene, camera);

  // ---- frame loop ----
  const clock = new THREE.Timer();
  let frames = 0, fpsStart = performance.now();
  renderer.setAnimationLoop(() => {
    clock.update();
    const t = isStatic ? 0 : clock.getElapsed();
    const now = performance.now();
    atmo.time.value = t;
    windTime.value = t;
    atmo.update(t);
    for (const [i, w] of rig.warm.entries()) {
      w.light.intensity = isStatic ? w.base : w.base * (1 + 0.07 * Math.sin(t * 9.1 + i * 1.7) * Math.sin(t * 5.3 + i));
    }

    if (tween) {
      const k = Math.min(1, (now - tween.start) / TWEEN_MS);
      const e = easeInOutCubic(k);
      camera.position.lerpVectors(tween.from[0], tween.to[0], e);
      controls.target.lerpVectors(tween.from[1], tween.to[1], e);
      camera.fov = THREE.MathUtils.lerp(tween.from[2], tween.to[2], e);
      camera.updateProjectionMatrix();
      camera.lookAt(controls.target);
      if (k === 1) { tween = null; controls.enabled = true; controls.update(); api.tweening = false; }
    } else if (!isStatic) {
      controls.update();
      controls.target.clamp(TARGET_BOX.min, TARGET_BOX.max);
      const floor = ground.surface(camera.position.x, camera.position.z) + EYE_CLEARANCE;
      if (camera.position.y < floor) { camera.position.y = floor; camera.lookAt(controls.target); }
    }

    renderer.info.reset();
    post.render();
    api.drawCalls = renderer.info.render.drawCalls;
    api.triangles = renderer.info.render.triangles;
    api.reflectPasses = smartReflect?.passesRendered ?? 0;
    frames++;
    if (now - fpsStart >= 500) {
      api.fps = Math.round((frames * 1000) / (now - fpsStart));
      frames = 0; fpsStart = now;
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

main().catch((e) => {
  console.error('[wukong-7r 60fps showcase] bootstrap failed', e);
  $('loading').textContent = `Failed to start: ${(e as Error).message}`;
});
