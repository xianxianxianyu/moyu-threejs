import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  brakeTempNormToCelsius,
  buildStaticMergeProxy,
  celsiusToBrakeTempNorm,
  createAdaptivePostStack,
  createBakedContactShadow,
  DirtyPlanarReflector,
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type HandlingPresetId,
  type QualityPreset,
  type VehicleControlInput,
  type VehicleLightsTelemetry,
  type VehicleTelemetry,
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
import { PhotorealDrivingController, type DriveKeyState } from '../drivingController';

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
  driveMode: boolean;
  driveCam: 'chase' | 'driver';
  handlingPreset: HandlingPresetId;
  readonly telemetry: VehicleTelemetry;
  setMood(env: PhotorealEnvId): void;
  setEnvironment(env: PhotorealEnvId): void;
  setSwatch(id: PaintSwatchId): void;
  setLights(on: boolean): void;
  setLightState(patch: Partial<VehicleLightsTelemetry>): void;
  setBrakeTemp(norm01: number | null): void;
  triggerBounce(): void;
  setRolling(on: boolean): void;
  setDriveMode(on: boolean): void;
  setDriveCam(mode: 'chase' | 'driver'): void;
  setHandlingPreset(preset: HandlingPresetId): void;
  resetCar(): void;
  stepScriptedDrive(durationSec: number, input: Readonly<VehicleControlInput>, opts?: { forceSmoke?: boolean }): void;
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
  const camera = new THREE.PerspectiveCamera(initCam.fov, innerWidth / innerHeight, 0.08, 1200);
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

  // Load 359K-tri MIT Ferrari 458 Spider + bind upgraded Q3 automotive optics & thermal brake materials
  const car = await loadStandardFerrariRig();
  const carMats = createPhotorealCarMaterials(initSwatch);
  carMats.bindToCar(car);
  carMats.setEnvironmentTuning(initEnv);
  scene.add(car.root);

  // Q1 BakedContactShadow: MIT ferrari_ao.png + 4 precision steering-aware pitch-black tire contact pockets!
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
  scene.add(contactShadow.root);

  // Level 1 Unified Q1 VehiclePhysics6DOF (480 Hz) + VehicleTelemetry + ArticulatedRigSolver + Dynamic Contact AO
  const driver = new PhotorealDrivingController(car, contactShadow, 'supercarRoad');
  scene.add(driver.smokeMesh);

  // Build Dual Zero-Roblox Environments (GT7 Concrete Studio + Drivable 1,031m Sunset Coastal Highway Loop)
  const envs = buildDualEnvironments({
    texture: reflector.texture,
    spread: 0.01,
    taps: 3,
    strength: 1.0,
  });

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

  // Smooth 360° OrbitControls clamped cleanly above ground
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.maxPolarAngle = THREE.MathUtils.degToRad(87.5);
  controls.minPolarAngle = THREE.MathUtils.degToRad(10);
  controls.minDistance = 0.45;
  controls.maxDistance = 18.0;
  controls.target.set(...initCam.target);
  controls.update();

  // State
  let activeEnv: PhotorealEnvId = initEnv;
  let activeSwatch: PaintSwatchId = initSwatch;
  let activePreset: PhotorealCameraId = initPreset;
  let activeQuality: QualityPreset = initQuality;
  let rolling = false;
  let driveMode = false;
  let driveCam: 'chase' | 'driver' = 'chase';
  let tween: {
    startMs: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    fromFov: number;
    toFov: number;
  } | null = null;

  const keys: DriveKeyState = {
    throttle: false,
    brake: false,
    left: false,
    right: false,
    handbrake: false,
  };

  const tmpCamPos = new THREE.Vector3();
  const tmpCamTarget = new THREE.Vector3();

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

  // Build 6 Curated Camera Preset Buttons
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
    $('badgeLens').textContent = driveMode
      ? driveCam === 'driver'
        ? 'Cockpit 54°'
        : `Chase ${Math.round(camera.fov)}°`
      : `${Math.round(camera.fov)}° Lens`;
    const modeBadge = $('badgeMode');
    modeBadge.textContent = driveMode ? '480 Hz Drive' : activeEnv === 'studio' ? 'Studio Scapes' : 'Sunset Scapes';
    modeBadge.classList.toggle('drive', driveMode);
    $('quality').textContent = QUALITY_PRESET_LABELS[activeQuality].replace('Native Retina ', 'Native ');
  };

  const syncLightConsoleUi = () => {
    const l = driver.telemetry.lights;
    const masterOn = l.drl || l.lowBeam;
    api.lightsOn = masterOn;

    $('btnLights').classList.toggle('active', masterOn);
    $('btnLights').textContent = `Master: ${masterOn ? 'On' : 'Off'}`;
    $('btnDrl').classList.toggle('active', l.drl);
    $('btnLowBeam').classList.toggle('active', l.lowBeam);
    $('btnBrakeTest').classList.toggle('active-red', l.brake);
    $('btnHazard').classList.toggle('active-amber', l.hazard);
    $('btnTurnLeft').classList.toggle('active-amber', l.leftTurn && !l.hazard);
    $('btnTurnRight').classList.toggle('active-amber', l.rightTurn && !l.hazard);

    const blinkOn = l.blinkPhase < 0.52;
    $('pipDrl').className = `pip${l.drl ? ' on-white' : ''}`;
    $('pipLow').className = `pip${l.lowBeam ? ' on-white' : ''}`;
    $('pipBrk').className = `pip${l.brake ? ' on-red' : ''}`;
    $('pipL').className = `pip${(l.hazard || l.leftTurn) && blinkOn ? ' on-amber' : ''}`;
    $('pipR').className = `pip${(l.hazard || l.rightTurn) && blinkOn ? ' on-amber' : ''}`;
  };

  const syncTelemetryStripUi = (peakBrakeNorm: number) => {
    const t = driver.telemetry;
    $('telSpeed').textContent = String(Math.round(t.speedKmh));
    $('telGear').textContent = t.gear;
    $('telRpm').textContent = String(Math.round(t.rpm));
    const maxRpm = driver.sim.getConfig().redlineRpm;
    const rpmPct = Math.max(8, Math.min(100, (t.rpm / maxRpm) * 100));
    $('telRpmFill').style.width = `${rpmPct.toFixed(1)}%`;

    const brakeC = Math.round(brakeTempNormToCelsius(peakBrakeNorm));
    const telBrakeEl = $('telBrakeC');
    telBrakeEl.textContent = `${brakeC}°C`;
    telBrakeEl.style.color = brakeC >= 400 ? '#ff7c28' : '#eef2f8';

    $('telG').textContent = `${t.longG >= 0 ? '+' : ''}${t.longG.toFixed(1)} / ${t.latG >= 0 ? '+' : ''}${t.latG.toFixed(1)}`;
    syncLightConsoleUi();
  };

  const setBrakeTempUi = (norm01: number | null) => {
    driver.setManualBrakeTemp(norm01);
    const activeNorm = norm01 ?? 0;
    const tempC = Math.round(brakeTempNormToCelsius(activeNorm));
    carMats.setBrakeTemp(activeNorm);
    const slider = $<HTMLInputElement>('brakeTempSlider');
    slider.value = String(Math.min(880, Math.max(60, tempC)));
    const lbl = $('brakeTempVal');
    lbl.textContent = norm01 === null ? 'Auto' : `${tempC}°C`;
    lbl.classList.toggle('hot', tempC >= 400);
    syncTelemetryStripUi(activeNorm);
    reflector.invalidate();
  };

  const setDriveMode = (on: boolean) => {
    if (on && activeEnv !== 'sunset') {
      setEnvironment('sunset');
    }
    driveMode = on;
    api.driveMode = on;
    controls.enabled = !on;
    tween = null;
    $('btnDrive').classList.toggle('active-red', on);
    $('btnDrive').textContent = on ? 'Exit Drive (M)' : 'Drive Mode (M)';
    if (on) {
      if (driveCam === 'chase') {
        driver.updateChaseCamera(camera, 0.016, true);
      } else {
        applyDriverCockpitCamera();
      }
      reflector.invalidate();
    } else {
      controls.update();
    }
    updateBadges();
  };

  const setDriveCam = (mode: 'chase' | 'driver') => {
    driveCam = mode;
    api.driveCam = mode;
    $('btnDriveCam').textContent = mode === 'chase' ? 'Cam: Chase (C)' : 'Cam: Cockpit (C)';
    $('btnDriveCam').classList.toggle('active', mode === 'driver');
    if (driveMode) {
      if (mode === 'chase') driver.updateChaseCamera(camera, 0.016, true);
      else applyDriverCockpitCamera();
      reflector.invalidate();
    }
    updateBadges();
  };

  const setHandlingPreset = (preset: HandlingPresetId) => {
    driver.setHandlingPreset(preset);
    api.handlingPreset = preset;
    $('physLabel').textContent = preset === 'gt3Track' ? 'GT3 Track' : 'Supercar Road';
    $('btnPhysTune').classList.toggle('active', preset === 'gt3Track');
  };

  const applyDriverCockpitCamera = () => {
    const spec = PHOTOREAL_CAMERAS.driver;
    driver.resolveLocalCamera(spec.pos, spec.target, tmpCamPos, tmpCamTarget, true);
    camera.fov = spec.fov;
    camera.updateProjectionMatrix();
    camera.position.copy(tmpCamPos);
    camera.lookAt(tmpCamTarget);
    controls.target.copy(tmpCamTarget);
    camera.updateMatrixWorld(true);
  };

  const resetCar = () => {
    driver.resetToHeroSpawn();
    carMats.updateLights(driver.telemetry.lights);
    carMats.setBrakeTemp(driver.getManualBrakeTemp() ?? 0);
    lighting.followCar(driver.carPos, activeEnv);
    if (driveMode) {
      if (driveCam === 'chase') driver.updateChaseCamera(camera, 0.016, true);
      else applyDriverCockpitCamera();
    } else {
      jumpPreset(activePreset);
    }
    syncTelemetryStripUi(driver.getManualBrakeTemp() ?? 0);
    reflector.invalidate();
  };

  const setEnvironment = (env: PhotorealEnvId) => {
    const prevEnv = activeEnv;
    activeEnv = env;
    if (env === 'studio' && driveMode) {
      driveMode = false;
      api.driveMode = false;
      controls.enabled = true;
      $('btnDrive').classList.remove('active-red');
      $('btnDrive').textContent = 'Drive Mode (M)';
    }
    if (env === 'studio' && prevEnv === 'sunset' && driver.isDrivingActive) {
      driver.resetToHeroSpawn();
      jumpPreset('hero');
    }

    studioProxy.root.visible = env === 'studio';
    sunsetProxy.root.visible = env === 'sunset';
    carMats.setEnvironmentTuning(env);
    carMats.updateLights(driver.telemetry.lights);
    lighting.setEnvironment(env);
    lighting.followCar(driver.carPos, env);
    contactShadow.setOpacity(env === 'studio' ? 1.12 : 1.05);
    contactShadow.updateFromTelemetry(driver.telemetry, driver.carPos, driver.carYaw);
    reflector.invalidate();

    $('btnEnvStudio').classList.toggle('active', env === 'studio');
    $('btnEnvSunset').classList.toggle('active', env === 'sunset');
    $('mood').textContent = env === 'studio' ? 'Studio HDRI ⇄' : 'Sunset HDRI ⇄';
    api.mood = env;
    api.environment = env;
    updateBadges();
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

  const setLightState = (patch: Partial<VehicleLightsTelemetry>) => {
    const l = driver.telemetry.lights;
    if (patch.drl !== undefined) l.drl = patch.drl;
    if (patch.lowBeam !== undefined) l.lowBeam = patch.lowBeam;
    if (patch.brake !== undefined) driver.setManualBrakeLight(patch.brake);
    if (patch.hazard !== undefined) {
      l.hazard = patch.hazard;
      if (patch.hazard) {
        l.leftTurn = false;
        l.rightTurn = false;
      }
    }
    if (patch.leftTurn !== undefined) {
      l.leftTurn = patch.leftTurn;
      if (patch.leftTurn) {
        l.rightTurn = false;
        l.hazard = false;
      }
    }
    if (patch.rightTurn !== undefined) {
      l.rightTurn = patch.rightTurn;
      if (patch.rightTurn) {
        l.leftTurn = false;
        l.hazard = false;
      }
    }
    if (patch.blinkPhase !== undefined) l.blinkPhase = patch.blinkPhase;

    carMats.updateLights(l);
    syncLightConsoleUi();
    reflector.invalidate();
  };

  const setLights = (on: boolean) => {
    setLightState({ drl: on, lowBeam: on });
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
    if (driveMode) setDriveMode(false);
    const spec = PHOTOREAL_CAMERAS[id];
    driver.resolveLocalCamera(spec.pos, spec.target, tmpCamPos, tmpCamTarget, id === 'driver');
    applyPresetUi(id);
    tween = {
      startMs: performance.now(),
      fromPos: camera.position.clone(),
      toPos: tmpCamPos.clone(),
      fromTarget: controls.target.clone(),
      toTarget: tmpCamTarget.clone(),
      fromFov: camera.fov,
      toFov: spec.fov,
    };
  };

  const jumpPreset = (id: string) => {
    if (!(id in PHOTOREAL_CAMERAS)) return;
    if (driveMode) setDriveMode(false);
    const pId = id as PhotorealCameraId;
    const spec = PHOTOREAL_CAMERAS[pId];
    driver.resolveLocalCamera(spec.pos, spec.target, tmpCamPos, tmpCamTarget, pId === 'driver');
    tween = null;
    camera.fov = spec.fov;
    camera.updateProjectionMatrix();
    camera.position.copy(tmpCamPos);
    controls.target.copy(tmpCamTarget);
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
  $('btnDrive').addEventListener('click', () => setDriveMode(!driveMode));
  $('btnDriveCam').addEventListener('click', () => setDriveCam(driveCam === 'chase' ? 'driver' : 'chase'));
  $('btnPhysTune').addEventListener('click', () =>
    setHandlingPreset(driver.getHandlingPreset() === 'supercarRoad' ? 'gt3Track' : 'supercarRoad'),
  );
  $('btnReset').addEventListener('click', () => resetCar());

  $('btnLights').addEventListener('click', () => setLights(!(driver.telemetry.lights.drl || driver.telemetry.lights.lowBeam)));
  $('btnDrl').addEventListener('click', () => setLightState({ drl: !driver.telemetry.lights.drl }));
  $('btnLowBeam').addEventListener('click', () => setLightState({ lowBeam: !driver.telemetry.lights.lowBeam }));
  $('btnBrakeTest').addEventListener('click', () => setLightState({ brake: !driver.telemetry.lights.brake }));
  $('btnHazard').addEventListener('click', () => setLightState({ hazard: !driver.telemetry.lights.hazard }));
  $('btnTurnLeft').addEventListener('click', () => setLightState({ leftTurn: !driver.telemetry.lights.leftTurn }));
  $('btnTurnRight').addEventListener('click', () => setLightState({ rightTurn: !driver.telemetry.lights.rightTurn }));

  $<HTMLInputElement>('brakeTempSlider').addEventListener('input', (e) => {
    const degC = Number((e.target as HTMLInputElement).value);
    if (degC <= 65) setBrakeTempUi(null);
    else setBrakeTempUi(celsiusToBrakeTempNorm(degC));
  });

  $('btnBounce').addEventListener('click', () => {
    driver.triggerSuspensionBounce();
    reflector.invalidate();
  });
  $('btnRolling').addEventListener('click', () => setRolling(!rolling));
  $('post').addEventListener('click', () => setPost(!post.enabled));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(activeQuality)));
  $('hide').addEventListener('click', () => document.body.classList.toggle('hud-hidden'));

  const handleDriveKey = (e: KeyboardEvent, down: boolean): boolean => {
    const k = e.key.toLowerCase();
    let matched = false;
    if (k === 'w' || e.key === 'ArrowUp') { keys.throttle = down; matched = true; }
    else if (k === 's' || e.key === 'ArrowDown') { keys.brake = down; matched = true; }
    else if (k === 'a' || e.key === 'ArrowLeft') { keys.left = down; matched = true; }
    else if (k === 'd' || e.key === 'ArrowRight') { keys.right = down; matched = true; }
    else if (e.code === 'Space') { keys.handbrake = down; matched = true; }
    if (matched && down && activeEnv === 'sunset' && !driveMode) {
      setDriveMode(true);
    }
    return matched;
  };

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (handleDriveKey(e, true)) {
      if (e.code === 'Space' || e.key.startsWith('Arrow')) e.preventDefault();
      return;
    }
    if (e.key === '1') animateToPreset('hero');
    else if (e.key === '2') animateToPreset('rear');
    else if (e.key === '3') animateToPreset('headlight');
    else if (e.key === '4') animateToPreset('wheel');
    else if (e.key === '5') animateToPreset('cockpit');
    else if (e.key === '6') animateToPreset('driver');
    else if (e.key.toLowerCase() === 'm') setDriveMode(!driveMode);
    else if (e.key.toLowerCase() === 'c') setDriveCam(driveCam === 'chase' ? 'driver' : 'chase');
    else if (e.key.toLowerCase() === 'r') resetCar();
    else if (e.key.toLowerCase() === 'e') setEnvironment(activeEnv === 'studio' ? 'sunset' : 'studio');
    else if (e.key.toLowerCase() === 'l') setLights(!(driver.telemetry.lights.drl || driver.telemetry.lights.lowBeam));
    else if (e.key.toLowerCase() === 'f' || e.key === 'H') setLightState({ hazard: !driver.telemetry.lights.hazard });
    else if (e.key === 'h') document.body.classList.toggle('hud-hidden');
  });

  window.addEventListener('keyup', (e) => {
    handleDriveKey(e, false);
  });

  window.addEventListener('blur', () => {
    keys.throttle = false;
    keys.brake = false;
    keys.left = false;
    keys.right = false;
    keys.handbrake = false;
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

  // Expose L4 verification & Level 1 automation API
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
    lightsOn: true,
    rolling,
    post: true,
    preset: activePreset,
    presets: [...PHOTOREAL_CAMERA_ORDER],
    driveMode,
    driveCam,
    handlingPreset: driver.getHandlingPreset(),
    telemetry: driver.telemetry,
    setMood(env) {
      setEnvironment(env === 'sunset' ? 'sunset' : 'studio');
    },
    setEnvironment,
    setSwatch,
    setLights,
    setLightState,
    setBrakeTemp: setBrakeTempUi,
    triggerBounce() {
      driver.triggerSuspensionBounce();
      reflector.invalidate();
    },
    setRolling,
    setDriveMode,
    setDriveCam,
    setHandlingPreset,
    resetCar,
    stepScriptedDrive(durationSec, input, opts) {
      if (activeEnv !== 'sunset') setEnvironment('sunset');
      driver.stepScripted(durationSec, input, opts);
      const peakB = Math.max(
        driver.telemetry.brakeTemp[0],
        driver.telemetry.brakeTemp[1],
        driver.telemetry.brakeTemp[2],
        driver.telemetry.brakeTemp[3],
      );
      carMats.setBrakeTemp(peakB);
      carMats.updateLights(driver.telemetry.lights);
      lighting.followCar(driver.carPos, activeEnv);
      syncTelemetryStripUi(peakB);
      if (driveMode) {
        if (driveCam === 'chase') driver.updateChaseCamera(camera, 0.016, true);
        else applyDriverCockpitCamera();
      }
      reflector.invalidate();
    },
    setPost,
    setQuality,
    jumpPreset,
  };
  (window as unknown as { __SHOWCASE__: PhotorealShowcaseApi }).__SHOWCASE__ = api;

  // Initial UI sync & warm render
  setEnvironment(initEnv);
  setSwatch(initSwatch);
  carMats.updateLights(driver.telemetry.lights);
  syncTelemetryStripUi(0);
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
  let uiAccum = 0;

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

    const stepRes = driver.update({
      dtSec: dt,
      env: activeEnv,
      keys,
      driveMode,
      rollingDemo: rolling,
      isStatic,
    });

    if (stepRes.moved || stepRes.opticsChanged) {
      carMats.updateLights(driver.telemetry.lights);
      carMats.setBrakeTemp(stepRes.peakBrakeTemp);
      if (stepRes.moved) {
        lighting.followCar(driver.carPos, activeEnv);
      }
      reflector.invalidate();
    }

    if (driveMode) {
      if (driveCam === 'chase') {
        driver.updateChaseCamera(camera, dt, false);
      } else {
        applyDriverCockpitCamera();
      }
    } else {
      controls.update();
    }
    camera.updateMatrixWorld(true);

    const prevCalls = renderer.info.render.calls;
    renderer.info.reset();
    reflector.update(renderer, scene, camera);
    post.render();

    const frameCalls =
      renderer.info.render.calls >= prevCalls
        ? renderer.info.render.calls - prevCalls
        : renderer.info.render.calls;
    api.drawCalls = frameCalls > 0 ? frameCalls : renderer.info.render.calls;
    api.triangles = renderer.info.render.triangles;
    api.reflectPasses = reflector.passesRendered;

    uiAccum += dt;
    if ((stepRes.moved || stepRes.opticsChanged) && uiAccum >= 0.08) {
      syncTelemetryStripUi(stepRes.peakBrakeTemp);
      if (driveMode) updateBadges();
      uiAccum = 0;
    }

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
