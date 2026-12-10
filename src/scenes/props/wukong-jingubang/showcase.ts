import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  createAdaptivePostStack,
  effectiveDprForQuality,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';
import {
  buildJingubangShowcaseScene,
  PROP_PRESETS,
  type CameraSpec,
  type PropMood,
} from './scene';

const MOOD_LABELS: Readonly<Record<PropMood, string>> = {
  gallery: '展馆冷暖主光 Gallery Key',
  torchlight: '庙堂烛火 Warm Torchlight',
};

const TWEEN_MS = 1200;

export interface JingubangShowcaseApi {
  ready: boolean;
  error?: string;
  backend: 'WebGPU' | 'WebGL2';
  quality: QualityPreset;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  lutBakeMs: number;
  reliefBakeMs: number;
  loadMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  mood: PropMood;
  spin: boolean;
  post: boolean;
  preset: string;
  presets: string[];
  tweening: boolean;
  setMood(m: PropMood): void;
  setSpin(on: boolean): void;
  setPost(on: boolean): void;
  setQuality(q: QualityPreset): void;
  jumpPreset(id: string): void;
  setTurntableAngle(radians: number): void;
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

  const renderer = new WebGPURenderer({
    antialias: true,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.info.autoReset = false;
  $('stage').appendChild(renderer.domElement);

  await renderer.init();
  const backend: 'WebGPU' | 'WebGL2' = 'isWebGLBackend' in renderer.backend ? 'WebGL2' : 'WebGPU';

  const built = buildJingubangShowcaseScene(renderer);
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.04, 80);

  // Q1 AdaptivePostStack: Half-res GTAO (prop scale) + selective warm bloom + AgX + AA (SMAA on WebGPU, 1-pass FXAA on WebGL2 for 60+ FPS Retina!)
  const post = createAdaptivePostStack(renderer, built.scene, camera, {
    enabled: true,
    ao: {
      enabled: true,
      resolutionScale: 0.5,
      samples: 8,
      radius: 0.16,
      strength: 0.9,
      thickness: 0.42,
      litOnly: true,
    },
    bloom: {
      enabled: true,
      resolutionScale: 0.35,
      strength: 0.38,
      radius: 0.45,
      threshold: 0.8,
    },
    grade: {
      mode: 'weighted',
      shadowTint: '#161c28',
      highlightTint: '#ffe8be',
      amount: 0.28,
      shadowBoost: 1.9,
      highlightBoost: 1.45,
      saturation: 1.07,
      contrast: 1.08,
    },
    vignette: {
      strength: 0.36,
      shape: 'widescreen',
      inner: 0.46,
      outer: 1.30,
    },
    aa: backend === 'WebGPU' ? 'smaa' : 'fxaa',
    toggleMode: 'bypass',
  });

  // Architecture / fidelity layer breakdown in HUD
  $('layers').innerHTML = [
    ['Q1', 'Runtime Core', `VolumeNoiseLUT (${built.lutBakeMs} ms) · StaticShadowBaker · AdaptivePostStack (0.5× GTAO · Bloom · AgX · SMAA)`],
    ['Q3', 'Ornate Craft Op', `reliefCavityGoldPolish · 1024² Ruyi Cloud + 512² Dragon Scale + 1024×512 Seal Script (${built.reliefBakeMs} ms bake)`],
    ['L2', 'Sculpted Asset', `2.10 m 如意金箍棒 · 3D coiled dragons · 4×2 openwork arches w/ studs · 24 lotus petals · ${built.meshCount} meshes`],
    ['L3', 'Museum Studio', `Procedural Softbox PMREM IBL · ${built.lightCount} lights · Gallery Key ↔ Warm Torchlight`],
  ]
    .map(([l, n, d]) => `<li><b>${l}</b> <span class="ln">${n}</span><span class="ld">${d}</span></li>`)
    .join('');

  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true,
    dampingFactor: 0.06,
    minDistance: 0.24,
    maxDistance: 6.5,
    minPolarAngle: 0.12,
    maxPolarAngle: Math.PI * 0.56,
    rotateSpeed: 0.72,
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

  const applyCam = (cam: CameraSpec) => {
    camera.position.set(...cam.pos);
    camera.fov = cam.fov;
    camera.updateProjectionMatrix();
    controls.target.set(...cam.target);
    controls.update();
    camera.updateMatrixWorld(true);
  };

  const setPreset = (id: string) => {
    const p = PROP_PRESETS.find((x) => x.id === id);
    if (!p) return;
    api.preset = id;
    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.classList.toggle('on', b.dataset.preset === id);
    });
    tween = {
      from: [camera.position.clone(), controls.target.clone(), camera.fov],
      to: [new THREE.Vector3(...p.cam.pos), new THREE.Vector3(...p.cam.target), p.cam.fov],
      start: performance.now(),
    };
    controls.enabled = false;
    api.tweening = true;
  };

  const jumpPreset = (id: string) => {
    const p = PROP_PRESETS.find((x) => x.id === id);
    if (!p) return;
    tween = null;
    controls.enabled = true;
    api.tweening = false;
    api.preset = id;
    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.classList.toggle('on', b.dataset.preset === id);
    });
    applyCam(p.cam);
  };

  const setMood = (m: PropMood) => {
    api.mood = m;
    built.setMood(m);
    $('mood').textContent = `Mood: ${MOOD_LABELS[m]}`;
    $('mood').classList.toggle('on', m === 'torchlight');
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
    renderer.setPixelRatio(effectiveDprForQuality(mode));
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
    $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[mode]}`;
    $('quality').classList.toggle('on', mode === 'native');
  };

  const setTurntableAngle = (radians: number) => {
    built.turntable.rotation.y = radians;
    built.shadows.rebakeKey();
  };

  const api: JingubangShowcaseApi = {
    ready: false,
    backend,
    quality: initQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    lutBakeMs: built.lutBakeMs,
    reliefBakeMs: built.reliefBakeMs,
    loadMs: 0,
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    mood: 'gallery',
    spin: q.get('spin') === '1',
    post: true,
    preset: PROP_PRESETS[0].id,
    presets: PROP_PRESETS.map((p) => p.id),
    tweening: false,
    setMood,
    setSpin,
    setPost,
    setQuality,
    jumpPreset,
    setTurntableAngle,
  };
  (window as unknown as { __SHOWCASE__?: JingubangShowcaseApi }).__SHOWCASE__ = api;

  // Wire HUD buttons & hotkeys
  $('presets').innerHTML = PROP_PRESETS.map(
    (p, i) => `<button class="row" data-preset="${p.id}"><kbd>${i + 1}</kbd>${p.label}</button>`,
  ).join('');
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
    b.addEventListener('click', () => setPreset(b.dataset.preset!));
  });
  document.querySelector(`[data-preset="${PROP_PRESETS[0].id}"]`)?.classList.add('on');

  $('mood').addEventListener('click', () => setMood(api.mood === 'gallery' ? 'torchlight' : 'gallery'));
  $('spin').addEventListener('click', () => setSpin(!api.spin));
  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));
  $('collapse').addEventListener('click', () => $('hud').classList.toggle('collapsed'));
  const toggleHud = () => document.body.classList.toggle('hud-hidden');
  $('hide').addEventListener('click', toggleHud);
  $('show').addEventListener('click', toggleHud);

  addEventListener('keydown', (e) => {
    const idx = Number(e.key) - 1;
    if (idx >= 0 && idx < PROP_PRESETS.length) setPreset(PROP_PRESETS[idx].id);
    else if (e.key === 'h' || e.key === 'H') toggleHud();
    else if (e.key === 't' || e.key === 'T') setSpin(!api.spin);
    else if (e.key === 'm' || e.key === 'M') setMood(api.mood === 'gallery' ? 'torchlight' : 'gallery');
  });

  $('backend').textContent = backend;
  $('backend').classList.add(backend === 'WebGPU' ? 'gpu' : 'gl');
  $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[initQuality]}`;
  $('quality').classList.toggle('on', initQuality === 'native');
  setSpin(api.spin);
  updateResLabel();

  applyCam(PROP_PRESETS[0].cam);
  const initView = q.get('view');
  if (initView && PROP_PRESETS.some((p) => p.id === initView)) jumpPreset(initView);
  if (q.get('mood') === 'torchlight') setMood('torchlight');
  if (q.get('hud') === '0') {
    document.body.classList.add('hud-hidden');
    document.body.classList.add('hud-none');
  }

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
  });

  await renderer.compileAsync(built.scene, camera);

  const timer = new THREE.Timer();
  let frames = 0;
  let fpsStart = performance.now();
  let prevElapsed = 0;

  renderer.setAnimationLoop(() => {
    timer.update();
    const elapsed = isStatic ? 0 : timer.getElapsed();
    const dt = Math.min(0.05, Math.max(0, elapsed - prevElapsed));
    prevElapsed = elapsed;
    const now = performance.now();

    built.update(elapsed, dt, api.spin, isStatic);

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
      if (camera.position.y < 0.16) {
        camera.position.y = 0.16;
        camera.lookAt(controls.target);
      }
    }

    renderer.info.reset();
    post.render();
    api.drawCalls = renderer.info.render.drawCalls;
    api.triangles = renderer.info.render.triangles;

    if (!api.ready) {
      api.loadMs = Math.round(now - t0);
      api.ready = true;
      $('load').textContent = `${api.loadMs} ms`;
      $('draws').textContent = String(api.drawCalls);
      $('tris').textContent = `${(api.triangles / 1e3).toFixed(1)}k`;
      document.body.classList.add('ready');
    }

    frames++;
    if (now - fpsStart >= 400) {
      api.fps = Math.round((frames * 1000) / (now - fpsStart));
      $('fps').textContent = `${api.fps}`;
      $('draws').textContent = String(api.drawCalls);
      $('tris').textContent = `${(api.triangles / 1e3).toFixed(1)}k`;
      frames = 0;
      fpsStart = now;
    }
  });
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  const api = (window as unknown as { __SHOWCASE__?: { error?: string } }).__SHOWCASE__;
  if (api) api.error = msg;
  else (window as unknown as { __SHOWCASE__: { ready: boolean; error: string } }).__SHOWCASE__ = { ready: false, error: msg };
  const el = document.getElementById('loading');
  if (el) el.textContent = `Init failed: ${msg}`;
  console.error(err);
});
