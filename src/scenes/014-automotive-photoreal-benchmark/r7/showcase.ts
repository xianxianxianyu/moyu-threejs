import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  buildStaticMergeProxy,
  createAdaptivePostStack,
  createBakedContactShadow,
  DirtyPlanarReflector,
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';
import {
  AUTOMOTIVE_PAINT_SWATCHES,
  FERRARI_OEM_SWATCH_ORDER,
  getAutomotiveFlakeTextures,
  getBrakeRotorTextures,
  getCarbonFiberWeaveTextures,
  getRubberTreadTextures,
  type PaintSwatchId,
} from '@/styles/photoreal-cinematic/ops';
import { loadStandardFerrariRig } from '@/assets/hypercar12r/carContract';
import ferrariAoUrl from '@/assets/hypercar12r/textures/ferrari_ao.png?url';
import {
  PHOTOREAL_CAMERA_ORDER,
  PHOTOREAL_CAMERAS,
  type PhotorealCameraId,
  type PhotorealEnvId,
} from '../brief';
import { getPhotorealSurfaceTextures } from '../surfaceTextures';
import { createPhotorealCarMaterials } from '../carMaterials';
import { buildDualEnvironments } from '../environments';
import { setupPhotorealLighting } from '../lighting';

const TWEEN_MS = 1150;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const SWATCH_CHIP_HEX: Readonly<Record<PaintSwatchId, string>> = {
  rossoCorsa: '#c21018',
  grigioSilverstone: '#5a626d',
  bluTourDeFrance: '#103582',
  neroDaytona: '#171a20',
  gialloModena: '#e5a90c',
  midnightSapphire: '#0a3a8c',
  gunmetalTitanium: '#434a54',
  solarGold: '#e09a12',
  glacierPearl: '#dfe7ee',
};

export interface PhotorealShowcaseApi {
  ready: boolean;
  error?: string;
  backend: 'WebGPU' | 'WebGL2';
  quality: QualityPreset;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  loadMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  reflectPasses: number;
  mood: PhotorealEnvId;
  environment: PhotorealEnvId;
  swatch: PaintSwatchId;
  lightsOn: boolean;
  rolling: boolean;
  post: boolean;
  preset: PhotorealCameraId;
  presets: PhotorealCameraId[];
  setMood(env: PhotorealEnvId): void;
  setEnvironment(env: PhotorealEnvId): void;
  setSwatch(id: PaintSwatchId): void;
  setLights(on: boolean): void;
  setRolling(on: boolean): void;
  setPost(on: boolean): void;
  setQuality(q: QualityPreset): void;
  jumpPreset(id: string): void;
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const isStatic = q.get('static') === '1';
  if (q.get('hud') === '0') {
    document.body.classList.add('hud-hidden', 'hud-url-hidden');
  }

  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityPreset;
  const initEnv = (q.get('env') === 'sunset' ? 'sunset' : 'studio') as PhotorealEnvId;
  const qPreset = q.get('preset') as PhotorealCameraId | null;
  const initPreset: PhotorealCameraId = qPreset && qPreset in PHOTOREAL_CAMERAS ? qPreset : 'hero';
  const qSwatch = q.get('swatch') as PaintSwatchId | null;
  const initSwatch: PaintSwatchId = qSwatch && qSwatch in AUTOMOTIVE_PAINT_SWATCHES ? qSwatch : 'rossoCorsa';

  const renderer = new WebGPURenderer({
    antialias: true,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  $('stage').appendChild(renderer.domElement);
  await renderer.init();
  renderer.info.autoReset = false;

  const backend: 'WebGPU' | 'WebGL2' =
    'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';

  // Pre-warm Q1 VolumeNoiseLUT + Q3 512² automotive textures + 1024² concrete/asphalt surface textures
  getVolumeNoiseLUT();
  getAutomotiveFlakeTextures();
  getCarbonFiberWeaveTextures();
  getBrakeRotorTextures();
  getRubberTreadTextures();
  getPhotorealSurfaceTextures();

  const scene = new THREE.Scene();
  const initCam = PHOTOREAL_CAMERAS[initPreset];
  const camera = new THREE.PerspectiveCamera(initCam.fov, innerWidth / innerHeight, 0.08, 950);
  camera.position.set(...initCam.pos);
  camera.lookAt(...initCam.target);
  camera.updateMatrixWorld(true);

  // Q1 DirtyPlanarReflector (camera-dirty cached: 0 reflection passes while stationary, 0 feedback draws!)
  const reflector = new DirtyPlanarReflector(camera, {
    planeY: 0,
    resolutionScale: 0.45,
    dirtyCache: true,
    idleRefreshFrames: 0,
    motionStride: 1,
  });

  // Load 359K-tri MIT Ferrari 458 Spider + bind upgraded Q3 automotive optics materials
  const car = await loadStandardFerrariRig();
  const carMats = createPhotorealCarMaterials(initSwatch);
  carMats.bindToCar(car);
  carMats.setEnvironmentTuning(initEnv);

  // Authentic GT7 photography stance: front wheels turned slightly -13.5 deg toward the Hero 3/4 lens!
  const heroSteerRad = -0.235;
  car.updateKinematics({
    steerAngle: heroSteerRad,
    wheelSpinRad: 0.12,
    pitchRad: 0,
    rollRad: 0,
    heaveMeters: 0,
  });
  scene.add(car.root);

  // Q1 BakedContactShadow: MIT ferrari_ao.png + 4 precision steering-aware pitch-black tire contact pockets!
  // Linear-HDR tuned curve (gamma 0.44, opacity 1.12) keeps contact shadows genuinely pitch-black under AgX!
  const contactShadow = await createBakedContactShadow({
    aoTextureUrl: ferrariAoUrl,
    width: 2.66,
    length: 5.34,
    centerZ: 0.0,
    yOffset: 0.0022,
    opacity: 1.12,
    gamma: 0.44,
    tirePocketOpacity: 1.08,
    wheels: [
      { id: 'fl', x: car.wheels.fl.mount.position.x, z: car.wheels.fl.mount.position.z, width: 0.29, patchLength: 0.29 },
      { id: 'fr', x: car.wheels.fr.mount.position.x, z: car.wheels.fr.mount.position.z, width: 0.29, patchLength: 0.29 },
      { id: 'rl', x: car.wheels.rl.mount.position.x, z: car.wheels.rl.mount.position.z, width: 0.33, patchLength: 0.31 },
      { id: 'rr', x: car.wheels.rr.mount.position.x, z: car.wheels.rr.mount.position.z, width: 0.33, patchLength: 0.31 },
    ],
  });
  contactShadow.updateWheelSteer(
    car.wheels.fl.steerPivot.rotation.y,
    car.wheels.fr.steerPivot.rotation.y,
  );
  scene.add(contactShadow.root);

  // Build Dual Zero-Roblox Environments (GT7 Concrete Studio + Sunset Coastal Highway) & batch via StaticMergeProxy
  const envs = buildDualEnvironments({
    texture: reflector.texture,
    spread: 0.01,
    taps: 3,
    strength: 1.0,
  });

  // Make both visible during StaticMergeProxy baking, then toggle merged proxies cleanly
  envs.studioRoot.visible = true;
  envs.sunsetRoot.visible = true;
  const studioProxy = buildStaticMergeProxy(envs.studioRoot);
  const sunsetProxy = buildStaticMergeProxy(envs.sunsetRoot);

  const envProxiesRoot = new THREE.Group();
  envProxiesRoot.name = 'merged_env_proxies';
  envProxiesRoot.add(studioProxy.root);
  envProxiesRoot.add(sunsetProxy.root);
  scene.add(envProxiesRoot);

  studioProxy.root.visible = initEnv === 'studio';
  sunsetProxy.root.visible = initEnv === 'sunset';

  // Register reflective floors on merged proxy (0 WebGL2 feedback draws!)
  reflector.collectReceivers(envProxiesRoot);

  // Q1 AutomotiveStudioIBL (CC0 Poly Haven Studio + Sunset HDRIs) + StaticShadowBaker
  const lighting = await setupPhotorealLighting(scene, renderer, initEnv);

  // Q1 AdaptivePostStack: subtle 0.5x GTAO, restrained glare bloom, neutral photographic AgX, subtle vignette & SMAA
  const post = createAdaptivePostStack(renderer, scene, camera, {
    enabled: true,
    toggleMode: 'bypass',
    ao: {
      enabled: true,
      resolutionScale: 0.5,
      samples: 8,
      radius: 0.36,
      thickness: 0.70,
      scale: 1.0,
      strength: 0.42,
      litOnly: true,
    },
    bloom: {
      enabled: true,
      resolutionScale: 0.35,
      strength: 0.22,
      radius: 0.38,
      threshold: 0.94,
    },
    grade: {
      mode: 'weighted',
      shadowTint: '#dde6f5',
      highlightTint: '#fff5e6',
      amount: 0.10,
      shadowBoost: 1.02,
      highlightBoost: 1.06,
      lumaRange: [0.04, 0.72],
      saturation: 1.05,
      contrast: 1.05,
    },
    vignette: {
      strength: 0.22,
      shape: 'widescreen',
      inner: 0.52,
      outer: 1.38,
      scale: 1.24,
    },
    aa: 'smaa',
  });

  // Smooth 360° OrbitControls clamped cleanly above ground (maxPolarAngle = 87.5 deg)
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.maxPolarAngle = THREE.MathUtils.degToRad(87.5);
  controls.minPolarAngle = THREE.MathUtils.degToRad(12);
  controls.minDistance = 1.35;
  controls.maxDistance = 11.2;
  controls.target.set(...initCam.target);
  controls.update();

  // State
  let activeEnv: PhotorealEnvId = initEnv;
  let activeSwatch: PaintSwatchId = initSwatch;
  let activePreset: PhotorealCameraId = initPreset;
  let activeQuality: QualityPreset = initQuality;
  let lightsOn = true;
  let rolling = false;
  let wheelSpin = 0.12;
  let tween: {
    startMs: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    fromFov: number;
    toFov: number;
  } | null = null;

  controls.addEventListener('start', () => {
    tween = null;
  });

  // Build Swatch Buttons
  const swatchBar = $('swatchBar');
  const swatchBtns = new Map<PaintSwatchId, HTMLButtonElement>();
  for (const swId of FERRARI_OEM_SWATCH_ORDER) {
    const spec = AUTOMOTIVE_PAINT_SWATCHES[swId];
    const btn = document.createElement('button');
    btn.className = `sw${swId === activeSwatch ? ' active' : ''}`;
    btn.title = spec.label;
    btn.style.background = `radial-gradient(circle at 32% 28%, ${spec.flakeTintHex} 0%, ${SWATCH_CHIP_HEX[swId]} 48%, ${spec.flopHex} 100%)`;
    btn.addEventListener('click', () => setSwatch(swId));
    swatchBar.appendChild(btn);
    swatchBtns.set(swId, btn);
  }

  // Build Camera Preset Buttons
  const presetList = $('presetList');
  const presetBtns = new Map<PhotorealCameraId, HTMLButtonElement>();
  for (const pId of PHOTOREAL_CAMERA_ORDER) {
    const spec = PHOTOREAL_CAMERAS[pId];
    const btn = document.createElement('button');
    btn.className = pId === activePreset ? 'active' : '';
    btn.innerHTML = `<span>${spec.label}</span><span class="fov">${spec.fov}°</span>`;
    btn.addEventListener('click', () => animateToPreset(pId));
    presetList.appendChild(btn);
    presetBtns.set(pId, btn);
  }

  const updateBadges = () => {
    $('badgeBackend').textContent = backend;
    const dpr = renderer.getPixelRatio();
    $('badgeDpr').textContent = `${dpr.toFixed(1)}× DPR`;
    $('badgeLens').textContent = `${Math.round(camera.fov)}° Telephoto`;
    $('quality').textContent = QUALITY_PRESET_LABELS[activeQuality].replace('Native Retina ', 'Native ');
  };

  const setEnvironment = (env: PhotorealEnvId) => {
    activeEnv = env;
    studioProxy.root.visible = env === 'studio';
    sunsetProxy.root.visible = env === 'sunset';
    carMats.setEnvironmentTuning(env);
    lighting.setEnvironment(env);
    contactShadow.setOpacity(env === 'studio' ? 1.12 : 1.05);
    reflector.invalidate();

    $('btnEnvStudio').classList.toggle('active', env === 'studio');
    $('btnEnvSunset').classList.toggle('active', env === 'sunset');
    $('mood').textContent = env === 'studio' ? 'Studio HDRI ⇄' : 'Sunset HDRI ⇄';
    api.mood = env;
    api.environment = env;
  };

  const setSwatch = (id: PaintSwatchId) => {
    if (!(id in AUTOMOTIVE_PAINT_SWATCHES)) return;
    activeSwatch = id;
    carMats.paintUniforms.applySwatch(id);
    $('swatchLabel').textContent = AUTOMOTIVE_PAINT_SWATCHES[id].label;
    for (const [k, btn] of swatchBtns) btn.classList.toggle('active', k === id);
    reflector.invalidate();
    api.swatch = id;
  };

  const setLights = (on: boolean) => {
    lightsOn = on;
    carMats.opticsPack.setLightsEnabled(on);
    $('btnLights').classList.toggle('active', on);
    $('btnLights').textContent = `DRL / Lights: ${on ? 'On' : 'Off'}`;
    reflector.invalidate();
    api.lightsOn = on;
  };

  const setRolling = (on: boolean) => {
    rolling = on;
    $('btnRolling').classList.toggle('active', on);
    $('btnRolling').textContent = `Rolling: ${on ? 'On' : 'Off'}`;
    api.rolling = on;
  };

  const setPost = (on: boolean) => {
    post.setEnabled(on);
    $('post').classList.toggle('active', on);
    $('post').textContent = `AgX Post: ${on ? 'On' : 'Off'}`;
    api.post = on;
  };

  const setQuality = (next: QualityPreset) => {
    activeQuality = next;
    renderer.setPixelRatio(effectiveDprForQuality(next));
    renderer.setSize(innerWidth, innerHeight);
    reflector.invalidate();
    updateBadges();
    api.quality = next;
    api.dpr = renderer.getPixelRatio();
    api.canvasWidth = renderer.domElement.width;
    api.canvasHeight = renderer.domElement.height;
  };

  const applyPresetUi = (id: PhotorealCameraId) => {
    activePreset = id;
    for (const [k, btn] of presetBtns) btn.classList.toggle('active', k === id);
    api.preset = id;
  };

  const animateToPreset = (id: PhotorealCameraId) => {
    const spec = PHOTOREAL_CAMERAS[id];
    applyPresetUi(id);
    tween = {
      startMs: performance.now(),
      fromPos: camera.position.clone(),
      toPos: new THREE.Vector3(...spec.pos),
      fromTarget: controls.target.clone(),
      toTarget: new THREE.Vector3(...spec.target),
      fromFov: camera.fov,
      toFov: spec.fov,
    };
  };

  const jumpPreset = (id: string) => {
    if (!(id in PHOTOREAL_CAMERAS)) return;
    const pId = id as PhotorealCameraId;
    const spec = PHOTOREAL_CAMERAS[pId];
    tween = null;
    camera.fov = spec.fov;
    camera.updateProjectionMatrix();
    camera.position.set(...spec.pos);
    controls.target.set(...spec.target);
    controls.update();
    camera.updateMatrixWorld(true);
    applyPresetUi(pId);
    updateBadges();
    reflector.invalidate();
  };

  // Wire UI Events
  $('mood').addEventListener('click', () => setEnvironment(activeEnv === 'studio' ? 'sunset' : 'studio'));
  $('btnEnvStudio').addEventListener('click', () => setEnvironment('studio'));
  $('btnEnvSunset').addEventListener('click', () => setEnvironment('sunset'));
  $('btnLights').addEventListener('click', () => setLights(!lightsOn));
  $('btnRolling').addEventListener('click', () => setRolling(!rolling));
  $('post').addEventListener('click', () => setPost(!post.enabled));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(activeQuality)));
  $('hide').addEventListener('click', () => document.body.classList.toggle('hud-hidden'));

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === '1') animateToPreset('hero');
    else if (e.key === '2') animateToPreset('rear');
    else if (e.key === '3') animateToPreset('headlight');
    else if (e.key === '4') animateToPreset('wheel');
    else if (e.key === '5') animateToPreset('cockpit');
    else if (e.key.toLowerCase() === 'e') setEnvironment(activeEnv === 'studio' ? 'sunset' : 'studio');
    else if (e.key.toLowerCase() === 'l') setLights(!lightsOn);
    else if (e.key.toLowerCase() === 'r') setRolling(!rolling);
    else if (e.key.toLowerCase() === 'h') document.body.classList.toggle('hud-hidden');
  });

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(effectiveDprForQuality(activeQuality));
    renderer.setSize(innerWidth, innerHeight);
    reflector.invalidate();
    api.dpr = renderer.getPixelRatio();
    api.canvasWidth = renderer.domElement.width;
    api.canvasHeight = renderer.domElement.height;
  });

  // Expose L4 verification & automation API
  const api: PhotorealShowcaseApi = {
    ready: false,
    backend,
    quality: activeQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    loadMs: 0,
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    reflectPasses: 0,
    mood: activeEnv,
    environment: activeEnv,
    swatch: activeSwatch,
    lightsOn,
    rolling,
    post: true,
    preset: activePreset,
    presets: [...PHOTOREAL_CAMERA_ORDER],
    setMood(env) {
      setEnvironment(env === 'sunset' ? 'sunset' : 'studio');
    },
    setEnvironment,
    setSwatch,
    setLights,
    setRolling,
    setPost,
    setQuality,
    jumpPreset,
  };
  (window as unknown as { __SHOWCASE__: PhotorealShowcaseApi }).__SHOWCASE__ = api;

  // Initial UI sync & warm render
  setEnvironment(initEnv);
  setSwatch(initSwatch);
  updateBadges();

  // Warmup bake (shadow + reflection + first frame)
  reflector.update(renderer, scene, camera);
  post.render();

  api.loadMs = Math.round(performance.now() - t0);
  api.ready = true;
  $('loading').classList.add('done');

  // Main render loop
  let prevMs = performance.now();
  let fpsAccum = 0;
  let fpsFrames = 0;
  let orbitAngle = 0;

  const animate = (now: number) => {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, Math.max(0.001, (now - prevMs) * 0.001));
    prevMs = now;

    if (tween) {
      const k = Math.min(1, (now - tween.startMs) / TWEEN_MS);
      const e = easeInOutCubic(k);
      camera.position.lerpVectors(tween.fromPos, tween.toPos, e);
      controls.target.lerpVectors(tween.fromTarget, tween.toTarget, e);
      camera.fov = THREE.MathUtils.lerp(tween.fromFov, tween.toFov, e);
      camera.updateProjectionMatrix();
      updateBadges();
      if (k >= 1) tween = null;
    }

    if (rolling && !isStatic) {
      wheelSpin -= dt * 3.8;
      orbitAngle += dt * 0.22;
      const steer = Math.sin(orbitAngle * 1.4) * 0.16;
      car.updateKinematics({
        steerAngle: steer,
        wheelSpinRad: wheelSpin,
        pitchRad: 0,
        rollRad: 0,
        heaveMeters: 0,
      });
      contactShadow.updateWheelSteer(
        car.wheels.fl.steerPivot.rotation.y,
        car.wheels.fr.steerPivot.rotation.y,
      );
      reflector.invalidate();
    }

    controls.update();
    camera.updateMatrixWorld(true);

    const prevCalls = renderer.info.render.calls;
    renderer.info.reset();
    reflector.update(renderer, scene, camera);
    post.render();

    const frameCalls = renderer.info.render.calls >= prevCalls
      ? renderer.info.render.calls - prevCalls
      : renderer.info.render.calls;
    api.drawCalls = frameCalls > 0 ? frameCalls : renderer.info.render.calls;
    api.triangles = renderer.info.render.triangles;
    api.reflectPasses = reflector.passesRendered;

    fpsAccum += dt;
    fpsFrames++;
    if (fpsAccum >= 0.45) {
      const fps = Math.round(fpsFrames / fpsAccum);
      api.fps = fps;
      $('stFps').textContent = String(fps);
      $('stDraws').textContent = String(api.drawCalls);
      $('stTris').textContent = `${(api.triangles / 1000).toFixed(0)}k`;
      fpsAccum = 0;
      fpsFrames = 0;
    }
  };

  requestAnimationFrame(animate);
}

main().catch((err) => {
  console.error('014 Photoreal Showcase failed:', err);
  const w = window as unknown as { __SHOWCASE__?: { ready: boolean; error?: string } };
  w.__SHOWCASE__ = { ready: false, error: err instanceof Error ? err.message : String(err) };
  const el = document.getElementById('loading');
  if (el) el.innerHTML = `<div style="color:#ff6b72;font-size:13px;padding:16px;">${String(err)}</div>`;
});
