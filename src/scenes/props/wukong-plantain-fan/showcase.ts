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
  buildPlantainFanStudio,
  CAMERA_PRESETS,
  type CameraPreset,
  type StudioMood,
} from './scene';

const MOOD_LABELS: Record<StudioMood, string> = {
  moonlit: 'Cool Moonlit Gallery',
  ember: 'Warm Ember Backlight',
};

const TWEEN_MS = 1350;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface PlantainFanShowcaseApi {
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
  mood: StudioMood;
  spin: boolean;
  post: boolean;
  preset: string;
  presets: string[];
  tweening: boolean;
  setMood(m: StudioMood): void;
  setSpin(on: boolean): void;
  setPost(on: boolean): void;
  setQuality(q: QualityPreset): void;
  jumpPreset(id: string): void;
  setTurntableYaw(rad: number): void;
}

async function main() {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const isStatic = q.get('static') === '1';
  const hideHudInit = q.get('hud') === '0';
  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityPreset;
  const initMood = (q.get('mood') === 'ember' ? 'ember' : 'moonlit') as StudioMood;
  const initPreset = q.get('preset') ?? 'hero';

  if (hideHudInit) {
    document.body.classList.add('hud-hidden', 'no-hud-ui');
  }

  const renderer = new WebGPURenderer({
    antialias: true,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.info.autoReset = false;
  document.getElementById('stage')!.appendChild(renderer.domElement);

  await renderer.init();
  const backend: 'WebGPU' | 'WebGL2' = 'isWebGLBackend' in renderer.backend ? 'WebGL2' : 'WebGPU';

  // Pre-warm Q1 64³ VolumeNoiseLUT once at startup
  const lutBakeMs = Math.round(getVolumeNoiseLUT().bakeMs);

  // Build studio + hero prop
  const studio = buildPlantainFanStudio(renderer);
  const { scene, fan, turntable } = studio;

  const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.04, 24);

  // Q1 AdaptivePostStack: half-res GTAO + selective emissive bloom + split-tone grade + AgX + vignette + SMAA
  const post = createAdaptivePostStack(renderer, scene, camera, {
    enabled: true,
    ao: {
      enabled: true,
      resolutionScale: 0.5,
      samples: 8,
      radius: 0.16,
      strength: 0.55,
      thickness: 0.28,
      scale: 1.0,
      litOnly: true,
    },
    bloom: {
      enabled: true,
      resolutionScale: 0.35,
      strength: 0.44,
      radius: 0.46,
      threshold: 0.58,
    },
    grade: {
      shadowTint: '#141923',
      highlightTint: '#fff7ee',
      mode: 'weighted',
      amount: 0.24,
      shadowBoost: 1.9,
      highlightBoost: 1.35,
      lumaRange: [0.03, 0.55],
      saturation: 1.08,
      contrast: 1.06,
    },
    vignette: {
      strength: 0.38,
      shape: 'radial',
      inner: 0.36,
      outer: 1.05,
      scale: 1.35,
    },
    aa: 'smaa',
    toggleMode: 'bypass',
  });

  // OrbitControls for 360° inspection
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.minDistance = 0.26;
  controls.maxDistance = 2.6;
  controls.enablePan = true;
  controls.panSpeed = 0.65;
  controls.rotateSpeed = 0.72;
  controls.zoomSpeed = 0.85;

  let tween: {
    fromPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    fromFov: number;
    toPos: THREE.Vector3;
    toTarget: THREE.Vector3;
    toFov: number;
    start: number;
  } | null = null;

  const applyCam = (p: CameraPreset) => {
    camera.position.set(...p.pos);
    camera.fov = p.fov;
    camera.updateProjectionMatrix();
    controls.target.set(...p.target);
    controls.update();
    camera.updateMatrixWorld(true);
  };

  const syncPresetButtons = (id: string) => {
    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === id);
    });
  };

  const jumpPreset = (id: string) => {
    const p = CAMERA_PRESETS.find((x) => x.id === id) ?? CAMERA_PRESETS[0];
    tween = null;
    controls.enabled = true;
    api.tweening = false;
    api.preset = p.id;
    syncPresetButtons(p.id);
    applyCam(p);
  };

  const easeToPreset = (id: string) => {
    const p = CAMERA_PRESETS.find((x) => x.id === id) ?? CAMERA_PRESETS[0];
    api.preset = p.id;
    syncPresetButtons(p.id);
    tween = {
      fromPos: camera.position.clone(),
      fromTarget: controls.target.clone(),
      fromFov: camera.fov,
      toPos: new THREE.Vector3(...p.pos),
      toTarget: new THREE.Vector3(...p.target),
      toFov: p.fov,
      start: performance.now(),
    };
    controls.enabled = false;
    api.tweening = true;
  };

  const updateResBadge = () => {
    const c = renderer.domElement;
    api.canvasWidth = c.width;
    api.canvasHeight = c.height;
    api.dpr = renderer.getPixelRatio();
    $('res').textContent = `${c.width}×${c.height}`;
  };

  const setMood = (m: StudioMood) => {
    api.mood = m;
    studio.setMood(m);
    $('mood').textContent = `Mood: ${MOOD_LABELS[m]}`;
    $('mood').classList.toggle('active', m === 'ember');
    document.body.dataset.mood = m;
  };

  const setSpin = (on: boolean) => {
    api.spin = on;
    $('spin').textContent = `Turntable Spin: ${on ? 'On' : 'Off'}`;
    $('spin').classList.toggle('active', on);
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
    renderer.setSize(window.innerWidth, window.innerHeight);
    updateResBadge();
    $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[mode]}`;
    $('quality').classList.toggle('active', mode === 'native');
  };

  const setTurntableYaw = (rad: number) => {
    turntable.rotation.y = rad;
  };

  const api: PlantainFanShowcaseApi = {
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
    spin: !isStatic && q.get('spin') === '1',
    post: true,
    preset: initPreset,
    presets: CAMERA_PRESETS.map((p) => p.id),
    tweening: false,
    setMood,
    setSpin,
    setPost,
    setQuality,
    jumpPreset,
    setTurntableYaw,
  };
  (window as unknown as { __SHOWCASE__?: PlantainFanShowcaseApi }).__SHOWCASE__ = api;

  // ---- Wire HUD Controls ----
  $('presets').innerHTML = CAMERA_PRESETS.map(
    (p, i) => `<button class="btn" type="button" data-preset="${p.id}"><kbd>${i + 1}</kbd> ${p.label}</button>`,
  ).join('');
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
    b.addEventListener('click', () => easeToPreset(b.dataset.preset!));
  });

  $('mood').addEventListener('click', () => setMood(api.mood === 'moonlit' ? 'ember' : 'moonlit'));
  $('spin').addEventListener('click', () => setSpin(!api.spin));
  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));
  $('collapse').addEventListener('click', () => $('hud').classList.toggle('collapsed'));
  const toggleHud = () => document.body.classList.toggle('hud-hidden');
  $('hide').addEventListener('click', toggleHud);

  // Keyboard shortcuts: 1-4 presets, H HUD, M mood, Space spin
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const key = e.key.toLowerCase();
    if (key === 'h') {
      toggleHud();
    } else if (key === 'm') {
      setMood(api.mood === 'moonlit' ? 'ember' : 'moonlit');
    } else if (key === ' ') {
      e.preventDefault();
      setSpin(!api.spin);
    } else {
      const idx = Number(key) - 1;
      if (idx >= 0 && idx < CAMERA_PRESETS.length) {
        easeToPreset(CAMERA_PRESETS[idx].id);
      }
    }
  });

  // Pause auto-spin while user drags orbit controls
  controls.addEventListener('start', () => {
    if (tween) {
      tween = null;
      controls.enabled = true;
      api.tweening = false;
    }
  });

  // Architecture breakdown in HUD
  $('backend').textContent = backend;
  $('catalog').innerHTML = [
    `<li><b>Q1 Runtime</b>: VolumeNoiseLUT (64³ · ${lutBakeMs} ms) · StaticShadowBaker · AdaptivePostStack (0.5× GTAO + 0.35× Bloom + SMAA) · bumpNormal · bakeOcc</li>`,
    `<li><b>Q3 Style Op</b>: <code>iridescentMembrane</code> (thin-film cos interference + dendritic veins + frosted crystal sparkle)</li>`,
    `<li><b>L2 Hero Asset</b>: <code>wukong7r/plantainFan</code> (${fan.realDims.join('×')} m · ${fan.triangleCount.toLocaleString()} tris · instanced emerald inlays)</li>`,
    `<li><b>L2 Materials</b>: 8 procedural TSL recipes (chased silver, oxidized silver, gnarled silver-bronze, emerald jade, iridescent membrane, gilded wire, silk tassel, ivory)</li>`,
  ].join('');

  // Apply initial states
  setMood(initMood);
  setSpin(api.spin);
  setPost(true);
  setQuality(initQuality);
  jumpPreset(initPreset);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    updateResBadge();
  });

  await renderer.compileAsync(scene, camera);

  // First warm-up render so telemetry & ready state are truthful
  studio.update(0, 0, false);
  renderer.info.reset();
  post.render();
  api.loadMs = Math.round(performance.now() - t0);
  $('load').textContent = `${api.loadMs} ms`;
  api.ready = true;

  let prevTs = performance.now();
  let animSec = 0;
  let fpsFrames = 0;
  let fpsWindowStart = prevTs;

  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - prevTs) / 1000);
    prevTs = now;

    if (tween) {
      const k = Math.min(1, (now - tween.start) / TWEEN_MS);
      const e = easeInOutCubic(k);
      camera.position.lerpVectors(tween.fromPos, tween.toPos, e);
      controls.target.lerpVectors(tween.fromTarget, tween.toTarget, e);
      camera.fov = THREE.MathUtils.lerp(tween.fromFov, tween.toFov, e);
      camera.updateProjectionMatrix();
      controls.update();
      if (k >= 1) {
        tween = null;
        controls.enabled = true;
        api.tweening = false;
      }
    } else {
      controls.update();
    }

    if (!isStatic) {
      animSec += dt;
      studio.update(animSec, dt, api.spin);
    }

    renderer.info.reset();
    post.render();

    api.drawCalls = renderer.info.render.drawCalls;
    api.triangles = renderer.info.render.triangles;

    fpsFrames++;
    const elapsed = now - fpsWindowStart;
    if (elapsed >= 450) {
      api.fps = Math.round((fpsFrames * 1000) / elapsed);
      $('fps').textContent = String(api.fps);
      $('draws').textContent = String(api.drawCalls);
      $('tris').textContent = `${(api.triangles / 1000).toFixed(1)}k`;
      fpsFrames = 0;
      fpsWindowStart = now;
    }
  });
}

main().catch((err) => {
  console.error(err);
  const api = (window as unknown as { __SHOWCASE__?: { error?: string } }).__SHOWCASE__;
  if (api) api.error = err instanceof Error ? err.message : String(err);
  else (window as unknown as { __SHOWCASE__?: { error?: string } }).__SHOWCASE__ = {
    error: err instanceof Error ? err.message : String(err),
  };
});
