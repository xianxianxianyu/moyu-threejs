import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  createAdaptivePostStack,
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';
import {
  buildMedicineGourdScene,
  PROP_CAMERAS,
  type CameraSpec,
  type PropMood,
} from './scene';

const MOOD_LABEL: Record<PropMood, string> = {
  studio: 'Museum Studio',
  candlelit: 'Candlelit Apothecary',
};

const TWEEN_MS = 1200;
const TARGET_BOX = new THREE.Box3(new THREE.Vector3(-0.22, 0.02, -0.22), new THREE.Vector3(0.22, 0.36, 0.22));
const MIN_EYE_Y = 0.035;

export interface PropShowcaseApi {
  ready: boolean;
  error?: string;
  backend: 'WebGPU' | 'WebGL2';
  quality: QualityPreset;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  lutBakeMs: number;
  atlasBakeMs: number;
  loadMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  mood: PropMood;
  spin: boolean;
  post: boolean;
  preset: string;
  tweening: boolean;
  presets: string[];
  setMood(m: PropMood): void;
  setSpin(on: boolean): void;
  setPost(on: boolean): void;
  setQuality(q: QualityPreset): void;
  jumpPreset(id: string): void;
  setTurntableAngle(rad: number): void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

async function main() {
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
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.info.autoReset = false;
  $('stage').appendChild(renderer.domElement);

  await renderer.init();
  const backend: 'WebGPU' | 'WebGL2' = 'isWebGLBackend' in renderer.backend ? 'WebGL2' : 'WebGPU';

  // Pre-warm Q1 64^3 3D VolumeNoiseLUT at startup
  const lutBakeMs = Math.round(getVolumeNoiseLUT().bakeMs * 10) / 10;

  // Build scene (L2 hero gourd + Q3 porcelainGlazeGilt / ebonyCloudInlay + Q1 StaticShadowBaker)
  const built = buildMedicineGourdScene(renderer);
  const { scene, turntable } = built;

  const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.02, 25);

  // Q1 AdaptivePostStack: half-res GTAO (0.5x, 8 samples) + selective bloom + subtle split-tone AgX grade + vignette + SMAA
  const post = createAdaptivePostStack(renderer, scene, camera, {
    enabled: true,
    ao: {
      enabled: true,
      resolutionScale: 0.5,
      samples: 8,
      radius: 0.085,
      strength: 0.68,
      thickness: 0.45,
      scale: 1.0,
      litOnly: true,
    },
    bloom: {
      enabled: true,
      resolutionScale: 0.35,
      strength: 0.22,
      radius: 0.35,
      threshold: 0.92,
    },
    grade: {
      shadowTint: '#b8c8e8',
      highlightTint: '#fff3df',
      mode: 'weighted',
      amount: 0.16,
      shadowBoost: 1.15,
      highlightBoost: 1.08,
      lumaRange: [0.04, 0.65],
      saturation: 1.06,
      contrast: 1.05,
    },
    vignette: {
      strength: 0.34,
      shape: 'widescreen',
      inner: 0.48,
      outer: 1.28,
      scale: 1.18,
    },
    aa: 'smaa',
    toggleMode: 'bypass',
  });

  // Populate architecture breakdown inside HUD
  const recipes = new Set<string>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (m?.name) recipes.add(m.name);
  });
  $('layers').innerHTML = [
    ['Q1', 'Runtime Core', `VolumeNoiseLUT (${lutBakeMs} ms) · StaticShadowBaker · AdaptivePostStack · Mikkelsen bumpNormal · bakeOcc`],
    ['Q3', 'Style Ops', `porcelainGlazeGilt + ebonyCloudInlay (${built.atlasBakeMs} ms 1024×512 bake) · antiqueBronzePatina`],
    ['Q4', 'Hero Prop', `Medicine Sage Gourd (药师青花葫芦) · 8 TSL materials (${recipes.size} total) · 12-rib fluted jade · 28-strand silk tassel`],
  ]
    .map(([l, n, d]) => `<li><b>${l}</b> <span class="ln">${n}</span><span class="ld">${d}</span></li>`)
    .join('');

  // Camera controls
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true,
    dampingFactor: 0.065,
    minDistance: 0.20,
    maxDistance: 1.65,
    minPolarAngle: 0.12,
    maxPolarAngle: Math.PI * 0.52,
    rotateSpeed: 0.65,
    zoomSpeed: 0.85,
    panSpeed: 0.55,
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
  };

  const setPreset = (id: string) => {
    const p = PROP_CAMERAS.find((x) => x.id === id);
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
    const p = PROP_CAMERAS.find((x) => x.id === id);
    if (!p) return;
    tween = null;
    controls.enabled = true;
    api.tweening = false;
    api.preset = id;
    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => b.classList.toggle('on', b.dataset.preset === id));
    jump(p.cam);
  };

  const setMood = (m: PropMood) => {
    api.mood = m;
    built.setMood(m);
    $('mood').textContent = `Mood: ${MOOD_LABEL[m]}`;
    $('mood').classList.toggle('on', m === 'candlelit');
    document.body.dataset.mood = m;
  };

  const setSpin = (on: boolean) => {
    api.spin = on;
    $('spin').textContent = `Turntable Spin: ${on ? 'On' : 'Off'}`;
    $('spin').classList.toggle('on', on);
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
    updateResLabel();
    $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[mode]}`;
    $('quality').classList.toggle('on', mode === 'native');
  };

  const setTurntableAngle = (rad: number) => {
    turntable.rotation.y = rad;
  };

  const api: PropShowcaseApi = {
    ready: false,
    backend,
    quality: initQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    lutBakeMs,
    atlasBakeMs: built.atlasBakeMs,
    loadMs: 0,
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    mood: 'studio',
    spin: !isStatic,
    post: true,
    preset: 'hero',
    tweening: false,
    presets: PROP_CAMERAS.map((p) => p.id),
    setMood,
    setSpin,
    setPost,
    setQuality,
    jumpPreset,
    setTurntableAngle,
  };
  (window as unknown as { __SHOWCASE__?: PropShowcaseApi }).__SHOWCASE__ = api;

  // HUD bindings
  $('presets').innerHTML = PROP_CAMERAS.map(
    (p, i) => `<button class="row" data-preset="${p.id}"><kbd>${i + 1}</kbd>${p.label.replace(/^\d+\.\s*/, '')}</button>`,
  ).join('');
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
    b.addEventListener('click', () => setPreset(b.dataset.preset!)),
  );
  document.querySelector('[data-preset="hero"]')?.classList.add('on');

  $('mood').addEventListener('click', () => setMood(api.mood === 'studio' ? 'candlelit' : 'studio'));
  $('spin').addEventListener('click', () => setSpin(!api.spin));
  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));
  $('collapse').addEventListener('click', () => $('hud').classList.toggle('collapsed'));
  const toggleHud = () => document.body.classList.toggle('hud-hidden');
  $('hide').addEventListener('click', toggleHud);
  $('show').addEventListener('click', toggleHud);

  addEventListener('keydown', (e) => {
    const p = PROP_CAMERAS[Number(e.key) - 1];
    if (p) setPreset(p.id);
    else if (e.key === 'h' || e.key === 'H') toggleHud();
    else if (e.key === ' ') {
      e.preventDefault();
      setSpin(!api.spin);
    }
  });

  $('backend').textContent = backend;
  $('backend').classList.add(backend === 'WebGPU' ? 'gpu' : 'gl');
  setSpin(api.spin);
  $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[initQuality]}`;
  $('quality').classList.toggle('on', initQuality === 'native');
  updateResLabel();

  // Initial URL overrides
  jump(PROP_CAMERAS[0].cam);
  const initView = q.get('view');
  if (initView && PROP_CAMERAS.some((p) => p.id === initView)) jumpPreset(initView);
  if (q.get('mood') === 'candlelit') setMood('candlelit');
  if (q.get('spin') === '0') setSpin(false);
  if (q.get('hud') === '0') document.body.classList.add('hud-hidden', 'hud-none');

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
  });

  await renderer.compileAsync(scene, camera);

  // Frame loop
  const timer = new THREE.Timer();
  let frames = 0;
  let fpsStart = performance.now();

  renderer.setAnimationLoop(() => {
    timer.update();
    const dt = Math.min(timer.getDelta(), 0.05);
    const t = isStatic ? 0 : timer.getElapsed();
    const now = performance.now();

    built.update(t, dt, api.spin, isStatic);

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
      if (camera.position.y < MIN_EYE_Y) {
        camera.position.y = MIN_EYE_Y;
        camera.lookAt(controls.target);
      }
    }

    renderer.info.reset();
    post.render();
    api.drawCalls = renderer.info.render.drawCalls;
    api.triangles = renderer.info.render.triangles;

    frames++;
    if (now - fpsStart >= 500) {
      api.fps = Math.round((frames * 1000) / (now - fpsStart));
      frames = 0;
      fpsStart = now;
      $('fps').textContent = String(api.fps);
      $('draws').textContent = String(api.drawCalls);
      $('tris').textContent = `${(api.triangles / 1e3).toFixed(1)} K`;
    }
    if (!api.ready) {
      api.ready = true;
      api.loadMs = Math.round(performance.now() - t0);
      $('load').textContent = `${(api.loadMs / 1000).toFixed(2)} s`;
      document.body.classList.add('ready');
    }
  });
}

main().catch((e) => {
  console.error('[prop-wukong-medicine-gourd] bootstrap failed', e);
  const w = window as unknown as { __SHOWCASE__?: Partial<PropShowcaseApi> };
  w.__SHOWCASE__ = { ...(w.__SHOWCASE__ ?? {}), ready: false, error: (e as Error).message };
  $('loading').textContent = `Failed to start: ${(e as Error).message}`;
});
