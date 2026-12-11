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
  type ArticulatedJointStateSnapshot,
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
import { loadArticulatedFerrariRig } from '@/assets/hypercar12r/carContract';
import ferrariAoUrl from '@/assets/hypercar12r/textures/ferrari_ao.png?url';
import { getPhotorealSurfaceTextures } from '@/scenes/014-automotive-photoreal-benchmark/surfaceTextures';
import { createPhotorealCarMaterials } from '@/scenes/014-automotive-photoreal-benchmark/carMaterials';
import { buildDualEnvironments } from '@/scenes/014-automotive-photoreal-benchmark/environments';
import { setupPhotorealLighting } from '@/scenes/014-automotive-photoreal-benchmark/lighting';
import {
  PhotorealDrivingController,
  type DriveKeyState,
} from '@/scenes/014-automotive-photoreal-benchmark/drivingController';
import {
  ASSEMBLY_CAMERA_ORDER,
  ASSEMBLY_CAMERAS,
  type AssemblyCameraId,
  type AssemblyEnvId,
} from '../brief';
import { createAssemblyHotspots } from '../hotspots';

const TWEEN_MS = 1050;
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

export interface FerrariIndustrialShowcaseApi {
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
  rigidClusterCount: number;
  mood: AssemblyEnvId;
  environment: AssemblyEnvId;
  swatch: PaintSwatchId;
  post: boolean;
  preset: AssemblyCameraId;
  presets: AssemblyCameraId[];
  driveMode: boolean;
  explodeFactor: number;
  hotspotsVisible: boolean;
  readonly telemetry: VehicleTelemetry;
  getJointStates(): ArticulatedJointStateSnapshot[];
  setJoint(id: string, normalized01: number, immediate?: boolean): void;
  toggleJoint(id: string): void;
  openAll(immediate?: boolean): void;
  closeAll(immediate?: boolean): void;
  setExplode(factor01: number, immediate?: boolean): void;
  setHotspotsVisible(on: boolean): void;
  setForceAirbrake(on: boolean): void;
  setPhysicsFrozen(on: boolean): void;
  setMood(env: AssemblyEnvId): void;
  setEnvironment(env: AssemblyEnvId): void;
  setSwatch(id: PaintSwatchId): void;
  setLightState(patch: Partial<VehicleLightsTelemetry>): void;
  setBrakeTemp(norm01: number | null): void;
  setDriveMode(on: boolean): void;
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
  const hudHiddenByUrl = q.get('hud') === '0';
  if (hudHiddenByUrl) {
    document.body.classList.add('hud-hidden', 'hud-url-hidden');
  }

  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityPreset;
  const initEnv = (q.get('env') === 'sunset' ? 'sunset' : 'studio') as AssemblyEnvId;
  const qPreset = q.get('preset') as AssemblyCameraId | null;
  const initPreset: AssemblyCameraId = qPreset && qPreset in ASSEMBLY_CAMERAS ? qPreset : 'hero';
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
  const initCam = ASSEMBLY_CAMERAS[initPreset];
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

  // Load Level 2 Surgically Articulated MIT Ferrari 458 Spider GLB + Q2 IndustrialAssemblyManifest (`joints.json`)
  const { rig: car, manifest } = await loadArticulatedFerrariRig();
  const carMats = createPhotorealCarMaterials(initSwatch);
  carMats.bindToCar(car);
  carMats.setEnvironmentTuning(initEnv);
  scene.add(car.root);

  // Q1 BakedContactShadow: MIT ferrari_ao.png + 4 steering-aware pitch-black tire contact pockets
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

  // Level 1 + Level 2 Unified 480 Hz Driving Controller + ArticulatedRigSolver bound to `joints.json`!
  const driver = new PhotorealDrivingController(car, contactShadow, 'supercarRoad');
  driver.solver.bindIndustrialAssembly(manifest);
  scene.add(driver.smokeMesh);

  // Interactive 3D Raycast Hotspots (hovering metallic pins on Door L/R, Frunk, V8 Engine Deck, Active Wing)
  const hotspots = createAssemblyHotspots(driver.solver, car.root, manifest.joints, $('hotspotTip'));
  car.root.add(hotspots.root);
  let hotspotsUserEnabled = !hudHiddenByUrl && !isStatic;
  hotspots.setVisible(hotspotsUserEnabled);

  // Build Dual Museum Environments (GT7 Concrete Studio + Drivable 1,031m Sunset Coastal Highway Loop)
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
  reflector.collectReceivers(envProxiesRoot);

  // Q1 AutomotiveStudioIBL (CC0 Poly Haven Studio + Sunset HDRIs) + StaticShadowBaker
  const lighting = await setupPhotorealLighting(scene, renderer, initEnv);

  // Q1 AdaptivePostStack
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

  // Smooth 360° OrbitControls
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.maxPolarAngle = THREE.MathUtils.degToRad(87.5);
  controls.minPolarAngle = THREE.MathUtils.degToRad(8);
  controls.minDistance = 0.45;
  controls.maxDistance = 20.0;
  controls.target.set(...initCam.target);
  controls.update();

  // State
  let activeEnv: AssemblyEnvId = initEnv;
  let activeSwatch: PaintSwatchId = initSwatch;
  let activePreset: AssemblyCameraId = initPreset;
  let activeQuality: QualityPreset = initQuality;
  let driveMode = false;
  let forceAirbrake = false;
  let physicsFrozen = false;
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

  // Pointer click vs orbit-drag discrimination for 3D Raycast Hotspots
  let downX = 0;
  let downY = 0;
  renderer.domElement.addEventListener('pointerdown', (e) => {
    downX = e.clientX;
    downY = e.clientY;
  });
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (driveMode || !hotspotsUserEnabled) return;
    hotspots.onPointerMove(e.clientX, e.clientY, camera, renderer.domElement);
  });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (driveMode || !hotspotsUserEnabled) return;
    const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
    if (dist <= 6) {
      const clicked = hotspots.onClick(e.clientX, e.clientY, camera, renderer.domElement);
      if (clicked) {
        syncAssemblyUi();
        reflector.invalidate();
      }
    }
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

  // Build 7 Curated Camera Preset Buttons
  const presetList = $('presetList');
  const presetBtns = new Map<AssemblyCameraId, HTMLButtonElement>();
  for (const pId of ASSEMBLY_CAMERA_ORDER) {
    const spec = ASSEMBLY_CAMERAS[pId];
    const btn = document.createElement('button');
    btn.className = pId === activePreset ? 'active' : '';
    btn.innerHTML = `<span>${spec.label}</span><span class="fov">${spec.fov}°</span>`;
    btn.addEventListener('click', () => animateToPreset(pId));
    presetList.appendChild(btn);
    presetBtns.set(pId, btn);
  }

  $('stClusters').textContent = String(manifest.rigidClusters.length);

  const applyRigNow = () => {
    const ack = driver.solver.apply(driver.telemetry, driver.carPos, driver.carYaw);
    contactShadow.updateFromTelemetry(driver.telemetry, driver.carPos, driver.carYaw);
    contactShadow.updateWheelSteer(ack.fl, ack.fr);
    lighting.rebakeShadow();
    reflector.invalidate();
  };

  const syncAssemblyUi = () => {
    const s = driver.solver;
    $('btnDoorL').classList.toggle('active', s.getJointTarget('doorL') > 0.5);
    $('btnDoorR').classList.toggle('active', s.getJointTarget('doorR') > 0.5);
    $('btnHood').classList.toggle('active', s.getJointTarget('hood') > 0.5);
    $('btnEngineDeck').classList.toggle('active', s.getJointTarget('engineDeck') > 0.5);
    $('btnWing').classList.toggle('active-red', s.getJointTarget('wingActive') > 0.2);

    const exPct = Math.round(s.getExplodeTarget() * 100);
    $<HTMLInputElement>('explodeSlider').value = String(exPct);
    $('explodeVal').textContent = `${exPct}%`;
    $('btnExplode75').classList.toggle('active', Math.abs(exPct - 75) <= 2);

    const wingDeg = Math.round((driver.telemetry.aeroWingAngleRad * 180) / Math.PI);
    $('telWingDeg').textContent = wingDeg >= 36 ? `${wingDeg}° AIRBRK` : `${wingDeg}°`;
    $('telWingDeg').style.color = wingDeg >= 36 ? '#ff646d' : wingDeg >= 10 ? '#f7d99b' : '#eef2f8';
    $('pipAero').className = `pip${wingDeg >= 36 ? ' on-red' : wingDeg >= 10 ? ' on-amber' : ''}`;

    api.explodeFactor = s.getExplodeValue();
  };

  const updateBadges = () => {
    $('badgeBackend').textContent = backend;
    const dpr = renderer.getPixelRatio();
    $('badgeDpr').textContent = `${dpr.toFixed(1)}× DPR`;
    $('badgeLens').textContent = driveMode ? `Chase ${Math.round(camera.fov)}°` : `${Math.round(camera.fov)}° Lens`;
    const modeBadge = $('badgeMode');
    modeBadge.textContent = driveMode
      ? '480 Hz Active Aero'
      : driver.solver.getExplodeValue() > 0.05
        ? 'Exploded View'
        : activeEnv === 'studio'
          ? 'Assembly Studio'
          : 'Sunset Highway';
    modeBadge.classList.toggle('drive', driveMode);
    $('quality').textContent = QUALITY_PRESET_LABELS[activeQuality].replace('Native Retina ', 'Native ');
  };

  const syncLightConsoleUi = () => {
    const l = driver.telemetry.lights;
    $('btnDrl').classList.toggle('active', l.drl);
    $('btnLowBeam').classList.toggle('active', l.lowBeam);
    $('btnBrakeTest').classList.toggle('active-red', l.brake);
    $('btnHazard').classList.toggle('active-amber', l.hazard);
    $('btnTurnLeft').classList.toggle('active-amber', l.leftTurn && !l.hazard);
    $('btnTurnRight').classList.toggle('active-amber', l.rightTurn && !l.hazard);
    $('pipDrl').className = `pip${l.drl ? ' on-white' : ''}`;
    $('pipLow').className = `pip${l.lowBeam ? ' on-white' : ''}`;
    $('pipBrk').className = `pip${l.brake ? ' on-red' : ''}`;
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
    syncLightConsoleUi();
    syncAssemblyUi();
  };

  const setJoint = (id: string, normalized01: number, immediate = false) => {
    if (immediate) {
      driver.solver.setJointValue(id, normalized01);
      if (id === 'wingActive') {
        const snap = driver.solver.getJointSnapshots().find((x) => x.id === 'wingActive');
        if (snap) driver.telemetry.aeroWingAngleRad = (snap.angleDeg * Math.PI) / 180;
      }
      applyRigNow();
    } else {
      driver.solver.setJointTarget(id, normalized01);
    }
    syncAssemblyUi();
  };

  const toggleJoint = (id: string) => {
    driver.solver.toggleJoint(id);
    syncAssemblyUi();
  };

  const openAll = (immediate = false) => {
    driver.solver.openAllJoints(true);
    if (immediate) {
      driver.solver.snapAllSprings(driver.telemetry);
      applyRigNow();
    }
    syncAssemblyUi();
  };

  const closeAll = (immediate = false) => {
    forceAirbrake = false;
    driver.solver.closeAllJoints();
    if (immediate) {
      driver.solver.snapAllSprings(driver.telemetry);
      applyRigNow();
    }
    syncAssemblyUi();
  };

  const setExplode = (factor01: number, immediate = false) => {
    if (immediate) {
      driver.solver.snapExplode(factor01, driver.telemetry);
      applyRigNow();
    } else {
      driver.solver.setExplodeTarget(factor01);
    }
    syncAssemblyUi();
    updateBadges();
  };

  const setHotspotsVisible = (on: boolean) => {
    hotspotsUserEnabled = on;
    hotspots.setVisible(on && !driveMode && !hudHiddenByUrl);
    $('btnHotspots').classList.toggle('active', on);
    $('btnHotspots').textContent = `3D Pins: ${on ? 'On' : 'Off'}`;
    api.hotspotsVisible = on;
  };

  const setBrakeTempUi = (norm01: number | null) => {
    driver.setManualBrakeTemp(norm01);
    const activeNorm = norm01 ?? 0;
    const tempC = Math.round(brakeTempNormToCelsius(activeNorm));
    carMats.setBrakeTemp(activeNorm);
    $<HTMLInputElement>('brakeTempSlider').value = String(Math.min(880, Math.max(60, tempC)));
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
    hotspots.setVisible(hotspotsUserEnabled && !on && !hudHiddenByUrl);
    $('btnDrive').classList.toggle('active-red', on);
    $('btnDrive').textContent = on ? 'Exit Drive (M)' : 'Drive Mode (M)';
    if (on) {
      driver.updateChaseCamera(camera, 0.016, true);
      reflector.invalidate();
    } else {
      controls.update();
    }
    updateBadges();
  };

  const resetCar = () => {
    forceAirbrake = false;
    driver.resetToHeroSpawn();
    driver.solver.closeAllJoints();
    driver.solver.snapExplode(0, driver.telemetry);
    driver.solver.snapAllSprings(driver.telemetry);
    applyRigNow();
    carMats.updateLights(driver.telemetry.lights);
    carMats.setBrakeTemp(driver.getManualBrakeTemp() ?? 0);
    lighting.followCar(driver.carPos, activeEnv);
    if (driveMode) {
      driver.updateChaseCamera(camera, 0.016, true);
    } else {
      jumpPreset(activePreset);
    }
    syncTelemetryStripUi(driver.getManualBrakeTemp() ?? 0);
  };

  const setEnvironment = (env: AssemblyEnvId) => {
    const prevEnv = activeEnv;
    activeEnv = env;
    if (env === 'studio' && driveMode) {
      driveMode = false;
      api.driveMode = false;
      controls.enabled = true;
      hotspots.setVisible(hotspotsUserEnabled && !hudHiddenByUrl);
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

  const applyPresetUi = (id: AssemblyCameraId) => {
    activePreset = id;
    for (const [k, btn] of presetBtns) btn.classList.toggle('active', k === id);
    api.preset = id;
  };

  const animateToPreset = (id: AssemblyCameraId) => {
    if (driveMode) setDriveMode(false);
    const spec = ASSEMBLY_CAMERAS[id];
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
    if (!(id in ASSEMBLY_CAMERAS)) return;
    if (driveMode) setDriveMode(false);
    const pId = id as AssemblyCameraId;
    const spec = ASSEMBLY_CAMERAS[pId];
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
  $('btnDoorL').addEventListener('click', () => toggleJoint('doorL'));
  $('btnDoorR').addEventListener('click', () => toggleJoint('doorR'));
  $('btnHood').addEventListener('click', () => toggleJoint('hood'));
  $('btnEngineDeck').addEventListener('click', () => toggleJoint('engineDeck'));
  $('btnWing').addEventListener('click', () => toggleJoint('wingActive'));
  $('btnOpenAll').addEventListener('click', () => openAll(false));
  $('btnCloseAll').addEventListener('click', () => closeAll(false));

  $<HTMLInputElement>('explodeSlider').addEventListener('input', (e) => {
    const pct = Number((e.target as HTMLInputElement).value);
    setExplode(pct / 100, false);
  });
  $('btnExplode75').addEventListener('click', () => {
    const cur = driver.solver.getExplodeTarget();
    setExplode(cur > 0.4 ? 0 : 0.75, false);
  });
  $('btnHotspots').addEventListener('click', () => setHotspotsVisible(!hotspotsUserEnabled));

  $('mood').addEventListener('click', () => setEnvironment(activeEnv === 'studio' ? 'sunset' : 'studio'));
  $('btnEnvStudio').addEventListener('click', () => setEnvironment('studio'));
  $('btnEnvSunset').addEventListener('click', () => setEnvironment('sunset'));
  $('btnDrive').addEventListener('click', () => setDriveMode(!driveMode));
  $('btnReset').addEventListener('click', () => resetCar());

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
    const camKeys: Record<string, AssemblyCameraId> = {
      '1': 'hero',
      '2': 'engine',
      '3': 'exploded',
      '4': 'wheel',
      '5': 'headlight',
      '6': 'rear',
      '7': 'driver',
    };
    if (e.key in camKeys) animateToPreset(camKeys[e.key]);
    else if (e.key.toLowerCase() === 'o') {
      const anyOpen = driver.solver.getJointTarget('doorL') > 0.5 || driver.solver.getJointTarget('engineDeck') > 0.5;
      if (anyOpen) closeAll(false);
      else openAll(false);
    } else if (e.key.toLowerCase() === 'x') {
      setExplode(driver.solver.getExplodeTarget() > 0.4 ? 0 : 0.75, false);
    } else if (e.key.toLowerCase() === 'm') setDriveMode(!driveMode);
    else if (e.key.toLowerCase() === 'r') resetCar();
    else if (e.key.toLowerCase() === 'e') setEnvironment(activeEnv === 'studio' ? 'sunset' : 'studio');
    else if (e.key.toLowerCase() === 'f') setLightState({ hazard: !driver.telemetry.lights.hazard });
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

  // Expose L4 verification & Level 2 Industrial Assembly Automation API
  const api: FerrariIndustrialShowcaseApi = {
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
    rigidClusterCount: manifest.rigidClusters.length,
    mood: activeEnv,
    environment: activeEnv,
    swatch: activeSwatch,
    post: true,
    preset: activePreset,
    presets: [...ASSEMBLY_CAMERA_ORDER],
    driveMode,
    explodeFactor: 0,
    hotspotsVisible: hotspotsUserEnabled,
    telemetry: driver.telemetry,
    getJointStates: () => driver.solver.getJointSnapshots(),
    setJoint,
    toggleJoint,
    openAll,
    closeAll,
    setExplode,
    setHotspotsVisible,
    setForceAirbrake(on: boolean) {
      forceAirbrake = on;
      driver.solver.stepSprings(0.5, driver.telemetry, { driveMode, forceAirbrake });
      driver.solver.snapAllSprings(driver.telemetry);
      applyRigNow();
      syncAssemblyUi();
    },
    setPhysicsFrozen(on: boolean) {
      physicsFrozen = on;
    },
    setMood(env) {
      setEnvironment(env === 'sunset' ? 'sunset' : 'studio');
    },
    setEnvironment,
    setSwatch,
    setLightState,
    setBrakeTemp: setBrakeTempUi,
    setDriveMode,
    resetCar,
    stepScriptedDrive(durationSec, input, opts) {
      if (activeEnv !== 'sunset') setEnvironment('sunset');
      driver.stepScripted(durationSec, input, opts);
      // Step active aero / drive safety springs across the same scripted duration
      const subN = Math.max(1, Math.round(durationSec * 60));
      for (let i = 0; i < subN; i++) {
        driver.solver.stepSprings(1 / 60, driver.telemetry, { driveMode: true, forceAirbrake });
      }
      const ack = driver.solver.apply(driver.telemetry, driver.carPos, driver.carYaw);
      contactShadow.updateFromTelemetry(driver.telemetry, driver.carPos, driver.carYaw);
      contactShadow.updateWheelSteer(ack.fl, ack.fr);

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
        driver.updateChaseCamera(camera, 0.016, true);
      }
      reflector.invalidate();
    },
    setPost,
    setQuality,
    jumpPreset,
  };
  (window as unknown as { __SHOWCASE__: FerrariIndustrialShowcaseApi }).__SHOWCASE__ = api;

  // Initial UI sync & warm render
  setEnvironment(initEnv);
  setSwatch(initSwatch);
  carMats.updateLights(driver.telemetry.lights);
  syncTelemetryStripUi(0);
  updateBadges();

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
      camera.fov = tween.fromFov + (tween.toFov - tween.fromFov) * e;
      camera.updateProjectionMatrix();
      if (k >= 1) tween = null;
      updateBadges();
    }

    const res = driver.update({
      dtSec: dt,
      env: activeEnv,
      keys,
      driveMode,
      rollingDemo: false,
      isStatic: isStatic || physicsFrozen,
    });

    // Step Level 2 critically-damped joint & exploded-view springs + active aero!
    const springsMoved = !(isStatic || physicsFrozen)
      ? driver.solver.stepSprings(dt, driver.telemetry, { driveMode, forceAirbrake })
      : false;

    if (springsMoved) {
      const ack = driver.solver.apply(driver.telemetry, driver.carPos, driver.carYaw);
      contactShadow.updateFromTelemetry(driver.telemetry, driver.carPos, driver.carYaw);
      contactShadow.updateWheelSteer(ack.fl, ack.fr);
      lighting.rebakeShadow();
      reflector.invalidate();
    }

    if (res.moved || res.opticsChanged) {
      carMats.setBrakeTemp(res.peakBrakeTemp);
      carMats.updateLights(driver.telemetry.lights);
    }
    if (res.moved) {
      lighting.followCar(driver.carPos, activeEnv);
      reflector.invalidate();
    }

    if (driveMode) {
      driver.updateChaseCamera(camera, dt, false);
    } else {
      controls.update();
    }

    // Update pulsing 3D metallic hotspot pins (hidden during drive/hud=0)
    hotspots.update(now * 0.001, driver.solver, camera);
    camera.updateMatrixWorld(true);

    const prevCalls = renderer.info.render.calls;
    renderer.info.reset();
    reflector.update(renderer, scene, camera);
    post.render();

    const frameCalls =
      renderer.info.render.calls >= prevCalls
        ? renderer.info.render.calls - prevCalls
        : renderer.info.render.calls;
    const dc = frameCalls > 0 ? frameCalls : renderer.info.render.calls;
    const tris = renderer.info.render.triangles;
    api.drawCalls = dc;
    api.triangles = tris;
    api.reflectPasses = reflector.passesRendered;

    fpsAccum += dt;
    fpsFrames++;
    uiAccum += dt;
    if (fpsAccum >= 0.4) {
      api.fps = Math.round(fpsFrames / fpsAccum);
      $('stFps').textContent = String(api.fps);
      $('stDraws').textContent = String(dc);
      $('stTris').textContent = `${Math.round(tris / 1000)}k`;
      fpsAccum = 0;
      fpsFrames = 0;
    }
    if (uiAccum >= 0.08) {
      syncTelemetryStripUi(res.peakBrakeTemp);
      if (springsMoved) updateBadges();
      uiAccum = 0;
    }
  };

  requestAnimationFrame(animate);
}

main().catch((err) => {
  console.error('015 Ferrari Industrial Assembly showcase failed:', err);
  (window as unknown as { __SHOWCASE__?: { ready: boolean; error: string } }).__SHOWCASE__ = {
    ready: false,
    error: err instanceof Error ? err.message : String(err),
  };
  const loading = document.getElementById('loading');
  if (loading) {
    loading.innerHTML = `<div style="color:#ff8080;font:13px monospace;padding:24px;">Error: ${String(err)}</div>`;
  }
});
