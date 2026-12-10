import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  createAdaptivePostStack,
  createStaticShadowBaker,
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';
import {
  buildWindTamerScene,
  ORB_CENTER_Y,
  WIND_TAMER_MOOD_LABELS,
  WIND_TAMER_PRESETS,
  type CameraPresetSpec,
  type WindTamerMood,
} from './scene';

const TWEEN_MS = 1100;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface WindTamerShowcaseApi {
  ready: boolean;
  error?: string;
  backend: 'WebGPU' | 'WebGL2';
  quality: QualityPreset;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  lutBakeMs: number;
  filigreeBakeMs: number;
  loadMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  mood: WindTamerMood;
  spin: boolean;
  post: boolean;
  preset: string;
  tweening: boolean;
  presets: string[];
  setMood(m: WindTamerMood): void;
  setSpin(on: boolean): void;
  setPost(on: boolean): void;
  setQuality(q: QualityPreset): void;
  jumpPreset(id: string): void;
}

async function main() {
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
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  $('stage').appendChild(renderer.domElement);
  await renderer.init();

  const backend: 'WebGPU' | 'WebGL2' = 'isWebGLBackend' in renderer.backend ? 'WebGL2' : 'WebGPU';
  const lutBakeMs = getVolumeNoiseLUT().bakeMs;

  const built = buildWindTamerScene(renderer);
  const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.05, 60);

  // Q1 StaticShadowBaker: single-bake static shadow map (0 shadow passes/frame steady state)
  const shadows = createStaticShadowBaker(built.scene);

  // Q1 AdaptivePostStack: half-res GTAO (0.5×) + selective emissive bloom (0.35×) + split-tone AgX + vignette + SMAA
  const post = createAdaptivePostStack(renderer, built.scene, camera, {
    enabled: true,
    toggleMode: 'bypass',
    ao: {
      enabled: true,
      resolutionScale: 0.5,
      samples: 8,
      radius: 0.16,
      strength: 0.78,
      thickness: 0.28,
      litOnly: true,
    },
    bloom: {
      enabled: true,
      resolutionScale: 0.35,
      strength: 0.48,
      radius: 0.45,
      threshold: 0.55,
    },
    grade: {
      mode: 'weighted',
      shadowTint: '#7a8ea8',
      highlightTint: '#fff6e8',
      amount: 0.22,
      shadowBoost: 1.55,
      highlightBoost: 1.25,
      lumaRange: [0.02, 0.55],
      saturation: 1.06,
      contrast: 1.08,
    },
    vignette: {
      strength: 0.42,
      shape: 'radial',
      inner: 0.38,
      outer: 0.98,
    },
    aa: 'smaa',
  });

  // ---- OrbitControls ----
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true,
    dampingFactor: 0.06,
    minDistance: 0.34,
    maxDistance: 2.8,
    minPolarAngle: 0.12,
    maxPolarAngle: Math.PI * 0.86,
    rotateSpeed: 0.7,
    zoomSpeed: 0.85,
    panSpeed: 0.5,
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

  const jump = (c: CameraPresetSpec) => {
    camera.position.set(...c.pos);
    camera.fov = c.fov;
    camera.updateProjectionMatrix();
    controls.target.set(...c.target);
    controls.update();
    camera.updateMatrixWorld(true);
  };

  const setPreset = (id: string) => {
    const p = WIND_TAMER_PRESETS.find((x) => x.id === id) ?? WIND_TAMER_PRESETS[0];
    api.preset = p.id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === p.id));
    tween = {
      from: [camera.position.clone(), controls.target.clone(), camera.fov],
      to: [new THREE.Vector3(...p.pos), new THREE.Vector3(...p.target), p.fov],
      start: performance.now(),
    };
    controls.enabled = false;
    api.tweening = true;
  };

  const jumpPreset = (id: string) => {
    const p = WIND_TAMER_PRESETS.find((x) => x.id === id) ?? WIND_TAMER_PRESETS[0];
    tween = null;
    controls.enabled = true;
    api.tweening = false;
    api.preset = p.id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === p.id));
    jump(p);
  };

  const setMood = (m: WindTamerMood) => {
    api.mood = m;
    built.setMood(m);
    shadows.rebakeKey();
    $('mood').textContent = `Mood: ${WIND_TAMER_MOOD_LABELS[m]}`;
    $('mood').classList.toggle('on', m === 'shrine');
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

  const api: WindTamerShowcaseApi = {
    ready: false,
    backend,
    quality: initQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    lutBakeMs,
    filigreeBakeMs: built.mats.pack.bakeMs,
    loadMs: 0,
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    mood: 'silver',
    spin: q.get('spin') === '1',
    post: true,
    preset: 'hero',
    tweening: false,
    presets: WIND_TAMER_PRESETS.map((p) => p.id),
    setMood,
    setSpin,
    setPost,
    setQuality,
    jumpPreset,
  };
  (window as unknown as { __SHOWCASE__?: WindTamerShowcaseApi }).__SHOWCASE__ = api;

  // ---- HUD wiring ----
  $('presets').innerHTML = WIND_TAMER_PRESETS.map(
    (p, i) => `<button class="row" data-preset="${p.id}"><kbd>${i + 1}</kbd>${p.label}</button>`,
  ).join('');
  document
    .querySelectorAll<HTMLButtonElement>('[data-preset]')
    .forEach((b) => b.addEventListener('click', () => setPreset(b.dataset.preset!)));
  document.querySelector('[data-preset="hero"]')?.classList.add('on');

  $('mood').addEventListener('click', () => setMood(api.mood === 'silver' ? 'shrine' : 'silver'));
  $('spin').addEventListener('click', () => setSpin(!api.spin));
  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));
  $('collapse').addEventListener('click', () => $('hud').classList.toggle('collapsed'));

  const toggleHud = () => document.body.classList.toggle('hud-hidden');
  $('hide').addEventListener('click', toggleHud);
  $('show').addEventListener('click', toggleHud);

  addEventListener('keydown', (e) => {
    const p = WIND_TAMER_PRESETS[Number(e.key) - 1];
    if (p) setPreset(p.id);
    else if (e.key === 'h' || e.key === 'H') toggleHud();
    else if (e.code === 'Space') {
      e.preventDefault();
      setSpin(!api.spin);
    }
  });

  $('layers').innerHTML = [
    [
      'Q1',
      'Runtime Core',
      `64³ VolumeNoiseLUT (${lutBakeMs} ms) · StaticShadowBaker · AdaptivePostStack (0.5× GTAO, 0.35× bloom, AgX, SMAA)`,
    ],
    [
      'Q3',
      'filigreeOpenworkRelief',
      `${built.mats.pack.width}×${built.mats.pack.height} SDF atlas (${built.mats.pack.bakeMs} ms) · pierced Tang vine scrolls, double 回纹 belt, 4 seal medallions & 4 cracked-ice portals`,
    ],
    [
      'L2',
      'Hollow Hero Prop',
      `${built.rig.stats.meshes} parts · ${built.rig.stats.triangles.toLocaleString()} tris · 3-shell real thickness, dual gimbal rings, glowing Wind Core & articulated silver chain`,
    ],
    [
      'L3',
      'Museum Studio',
      `Procedural strip-light PMREM · ${built.lightsCount} studio lights · Silver Rim ↔ Amber Shrine Glow`,
    ],
  ]
    .map(([l, n, d]) => `<li><b>${l}</b> <span class="ln">${n}</span><span class="ld">${d}</span></li>`)
    .join('');

  $('backend').textContent = backend;
  $('backend').classList.add(backend === 'WebGPU' ? 'gpu' : 'gl');
  $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[initQuality]}`;
  $('quality').classList.toggle('on', initQuality === 'native');
  setSpin(api.spin);
  updateResLabel();

  jump(WIND_TAMER_PRESETS[0]);
  const initView = q.get('view');
  if (initView && WIND_TAMER_PRESETS.some((p) => p.id === initView)) jumpPreset(initView);
  if (q.get('mood') === 'shrine') setMood('shrine');
  if (q.get('hud') === '0') {
    document.body.classList.add('hud-hidden', 'hud-off');
  }

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
  });

  await renderer.compileAsync(built.scene, camera);

  const TARGET_MIN = new THREE.Vector3(-0.35, 0.08, -0.35);
  const TARGET_MAX = new THREE.Vector3(0.35, ORB_CENTER_Y + 0.45, 0.35);

  const clock = new THREE.Timer();
  let frames = 0;
  let fpsStart = performance.now();

  renderer.setAnimationLoop(() => {
    clock.update();
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = isStatic ? 0 : clock.getElapsed();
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
      controls.target.clamp(TARGET_MIN, TARGET_MAX);
    }

    renderer.info.reset();
    post.render();

    if (!api.ready) {
      api.ready = true;
      api.loadMs = Math.round(now - t0);
      $('load').textContent = `${api.loadMs} ms`;
      document.body.classList.add('ready');
    }

    api.drawCalls = renderer.info.render.drawCalls;
    api.triangles = renderer.info.render.triangles;
    frames++;
    if (now - fpsStart >= 500) {
      api.fps = Math.round((frames * 1000) / (now - fpsStart));
      $('fps').textContent = String(api.fps);
      $('draws').textContent = String(api.drawCalls);
      $('tris').textContent =
        api.triangles >= 1000 ? `${(api.triangles / 1000).toFixed(1)}k` : String(api.triangles);
      frames = 0;
      fpsStart = now;
    }
  });
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  (window as unknown as { __SHOWCASE__?: { ready: boolean; error: string } }).__SHOWCASE__ = {
    ready: false,
    error: msg,
  };
  const el = document.getElementById('loading');
  if (el) el.textContent = `Error: ${msg}`;
  console.error(err);
});
