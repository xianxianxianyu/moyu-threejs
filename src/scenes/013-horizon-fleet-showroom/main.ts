import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';
import {
  AUTOMOTIVE_PAINT_SWATCHES,
  getAutomotiveFlakeTextures,
  getBrakeRotorTextures,
  getCarbonFiberWeaveTextures,
  getRubberTreadTextures,
  type PaintSwatchId,
} from '@/styles/photoreal-cinematic/ops';
import { getGrittyMicroTextures } from '@/styles/photoreal-gritty/ops';
import {
  HYPERCAR_STYLE_LABELS,
  type HypercarStyleMode,
} from '@/materials/hypercar12r/styleSwitcher';
import {
  loadStandardCarRigFromUrl,
  type StandardCarRig,
} from '@/assets/hypercar12r/carRigCore';
import vehicleManifestJson from '@/assets/vehicles/manifest.json';
import {
  VEHICLE_FAMILIES,
  type VehicleCatalogEntry,
  type VehicleCatalogManifest,
  type VehicleFamily,
} from '@/assets/vehicles/contract/vehicleSchema';
import { BRIEF, type CameraSpec } from '@/scenes/012-hypercar-track-lookdev/brief';
import { buildHypercarSceneWithCar } from '@/scenes/012-hypercar-track-lookdev/sceneCore';
import { setupHypercarLighting } from '@/scenes/012-hypercar-track-lookdev/lighting';
import { createTrackReflector } from '@/scenes/012-hypercar-track-lookdev/reflector';
import { createHypercarPost } from '@/scenes/012-hypercar-track-lookdev/post';
import { buildCircuitProxy } from '@/scenes/012-hypercar-track-lookdev/optimize';
import {
  VehiclePhysicsController,
  type DriveControlsInput,
} from '@/scenes/012-hypercar-track-lookdev/vehiclePhysics';

const MANIFEST = vehicleManifestJson as unknown as VehicleCatalogManifest;
const VEHICLES = MANIFEST.vehicles;
const FAMILY_META_MAP = new Map(VEHICLE_FAMILIES.map((f) => [f.id, f]));

type SwatchChoice = 'factory' | PaintSwatchId;
type CameraPresetId = 'hero' | 'rear' | 'wheel' | 'chase' | 'overview';
type FamilyFilter = 'all' | VehicleFamily;

const PRESET_IDS: readonly CameraPresetId[] = ['hero', 'rear', 'wheel', 'chase', 'overview'];
const TWEEN_MS = 1100;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

function vehicleAssetUrl(v: VehicleCatalogEntry, rel: string): string {
  return `./vehicles/${v.family}/${v.id}/${rel}`;
}

export interface HorizonFleetShowcaseApi {
  ready: boolean;
  loading: boolean;
  error?: string;
  backend: 'WebGPU' | 'WebGL2';
  totalVehicles: number;
  vehicle: string;
  vehicleName: string;
  family: VehicleFamily;
  familyFilter: FamilyFilter;
  loadedVehicles: string[];
  quality: QualityPreset;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  lutBakeMs: number;
  loadMs: number;
  lastSwapMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  reflectPasses: number;
  style: HypercarStyleMode;
  swatch: SwatchChoice;
  physicsPreset: string;
  physicsMassKg: number;
  physicsPeakTorqueNm: number;
  driveMode: boolean;
  speedKmh: number;
  gear: string;
  rpm: number;
  tyreTempC: number;
  brakeTempC: number;
  post: boolean;
  preset: CameraPresetId;
  presets: readonly CameraPresetId[];
  selectVehicle(id: string): Promise<void>;
  setFamilyFilter(fam: FamilyFilter): void;
  setStyle(mode: HypercarStyleMode): void;
  setSwatch(sw: SwatchChoice): void;
  setDriveMode(on: boolean): void;
  setPost(on: boolean): void;
  setQuality(q: QualityPreset): void;
  jumpPreset(id: CameraPresetId): void;
  resetGrid(): void;
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const isStatic = q.get('static') === '1';
  if (q.get('hud') === '0') document.body.classList.add('hud-hidden');

  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityPreset;

  const initCarId = q.get('car') ?? 'moyu-gt01-apex';
  let activeVehicle: VehicleCatalogEntry =
    VEHICLES.find((v) => v.id === initCarId) ?? VEHICLES[0];

  const initStyle = (['wetNeon', 'daylightGp', 'grittyRally', 'animeCel'].includes(q.get('style') ?? '')
    ? q.get('style')
    : activeVehicle.defaultStyle) as HypercarStyleMode;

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

  // Startup LUT + Q3 texture prewarm (zero runtime noise loops)
  const lutBakeMs = getVolumeNoiseLUT().bakeMs;
  getAutomotiveFlakeTextures();
  getCarbonFiberWeaveTextures();
  getBrakeRotorTextures();
  getRubberTreadTextures();
  getGrittyMicroTextures();

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, innerWidth / innerHeight, 0.08, 1200);
  camera.position.set(...BRIEF.cameras.hero.pos);
  camera.lookAt(...BRIEF.cameras.hero.target);
  camera.updateMatrixWorld(true);

  const reflector = createTrackReflector(camera, { dirtyCache: true });

  // In-memory StandardCarRig cache: load each car's ~1.0-1.5 MB GLB lazily on demand!
  const rigCache = new Map<string, StandardCarRig>();

  const loadVehicleRig = async (entry: VehicleCatalogEntry): Promise<StandardCarRig> => {
    const cached = rigCache.get(entry.id);
    if (cached) return cached;
    const rig = await loadStandardCarRigFromUrl({
      modelId: entry.id,
      glbUrl: vehicleAssetUrl(entry, 'model.glb'),
      steerSpinAxis: new THREE.Vector3(...entry.steerSpinAxis),
    });
    rigCache.set(entry.id, rig);
    return rig;
  };

  let activeRig = await loadVehicleRig(activeVehicle);

  const built = buildHypercarSceneWithCar({
    car: activeRig,
    round: 'r7',
    style: initStyle,
    swatch: 'rossoCorsa',
    reflectionSource: reflector.source,
  });

  // Keep underbody contact shadow detachable so we can move & scale it cleanly onto whichever car is active
  const underbodyShadow = built.underbodyShadow;
  const syncShadowScale = (rig: StandardCarRig) => {
    const [w, , l] = rig.realDims;
    underbodyShadow.scale.set(Math.max(0.75, w / 2.02), 1, Math.max(0.72, l / 4.55));
    if (underbodyShadow.parent !== rig.root) {
      underbodyShadow.removeFromParent();
      rig.root.add(underbodyShadow);
    }
  };
  syncShadowScale(activeRig);

  scene.add(activeRig.root);
  scene.add(built.circuit.root);
  scene.add(built.dressingGroup);

  const lightingRig = await setupHypercarLighting(scene, renderer, initStyle);
  built.switcher.setSunDirection(lightingRig.getSunDirection());

  const proxy = buildCircuitProxy(built.circuit.root);
  built.circuit.root.visible = false;
  scene.add(proxy.root);
  reflector.collectReceivers(proxy.root);

  const physics = new VehiclePhysicsController(activeRig, built.circuit, initStyle);
  scene.add(physics.smokeMesh);

  const applyVehiclePhysicsProfile = (entry: VehicleCatalogEntry, styleMode: HypercarStyleMode) => {
    physics.setVehiclePhysics(
      entry.physicsPreset,
      entry.physicsOverrides,
      `${entry.physicsPreset} · ${entry.drivetrain.toUpperCase()}`,
    );
    physics.setSurfaceWetnessForStyle(styleMode);
  };
  applyVehiclePhysicsProfile(activeVehicle, initStyle);

  // Apply active car's factory paint immediately
  built.switcher.setCustomPaint(activeVehicle.defaultPaint);

  activeRig.updateKinematics({
    steerAngle: -0.14,
    wheelSpinRad: 0.15,
    pitchRad: 0,
    rollRad: 0,
    heaveMeters: 0,
  });

  const post = createHypercarPost(renderer, scene, camera, { enabled: true });

  $('backendBadge').textContent = backend;

  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true,
    dampingFactor: 0.06,
    minDistance: 1.4,
    maxDistance: 120,
    minPolarAngle: 0.08,
    maxPolarAngle: Math.PI * 0.485,
    rotateSpeed: 0.65,
    zoomSpeed: 0.85,
    panSpeed: 0.65,
  });

  let currentStyle: HypercarStyleMode = initStyle;
  let currentSwatch: SwatchChoice = 'factory';
  let currentFilter: FamilyFilter = 'all';
  let driveMode = false;
  let hasDriven = false;
  let swapSequence = 0;
  let tween: {
    from: [THREE.Vector3, THREE.Vector3, number];
    to: [THREE.Vector3, THREE.Vector3, number];
    start: number;
  } | null = null;

  const keys: DriveControlsInput = {
    throttle: false,
    brake: false,
    left: false,
    right: false,
    handbrake: false,
  };

  /** Adaptive camera framing tuned to each vehicle's real bounding box (3.5m Kei up to 5.7m 6x6 Rig!). */
  const buildCameraSpecForCar = (id: CameraPresetId, rig: StandardCarRig): CameraSpec => {
    const [w, h, l] = rig.realDims;
    const span = Math.max(l * 0.56, w * 1.15, h * 1.38);
    if (id === 'hero') {
      const dist = Math.max(3.85, span * 2.15);
      return {
        label: 'Hero 3/4',
        pos: [dist * 0.72, Math.max(1.24, h * 0.84 + 0.42), -dist * 0.78],
        target: [0, h * 0.43, 0.04],
        fov: 36,
      };
    }
    if (id === 'rear') {
      const dist = Math.max(3.85, span * 2.18);
      return {
        label: 'Rear 3/4',
        pos: [-dist * 0.74, Math.max(1.28, h * 0.88 + 0.44), dist * 0.78],
        target: [0, h * 0.45, 0.08],
        fov: 37,
      };
    }
    if (id === 'wheel') {
      const fr = rig.wheels.fr;
      const hub = fr.mount.position;
      const r = Math.max(0.30, fr.radius);
      return {
        label: 'Wheel Macro',
        pos: [hub.x + r * 3.1, hub.y + r * 0.22, hub.z - r * 1.15],
        target: [hub.x, hub.y, hub.z],
        fov: 34,
      };
    }
    if (id === 'chase') {
      return {
        label: 'Chase Cam',
        pos: [0, Math.max(1.85, h * 1.35 + 0.35), Math.max(5.4, l * 1.24)],
        target: [0, Math.max(0.75, h * 0.58), -6.0],
        fov: 50,
      };
    }
    return BRIEF.cameras.overview;
  };

  const resolvePresetWorld = (id: CameraPresetId): { pos: THREE.Vector3; target: THREE.Vector3; fov: number } => {
    const cam = buildCameraSpecForCar(id, activeRig);
    if (id === 'overview') {
      return {
        pos: new THREE.Vector3(...cam.pos),
        target: new THREE.Vector3(...cam.target),
        fov: cam.fov,
      };
    }
    const carPos = physics.pos;
    const rotY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), physics.heading);
    const pos = new THREE.Vector3(...cam.pos).applyQuaternion(rotY).add(carPos);
    const target = new THREE.Vector3(...cam.target).applyQuaternion(rotY).add(carPos);
    return { pos, target, fov: cam.fov };
  };

  const updateResLabel = () => {
    const c = renderer.domElement;
    api.canvasWidth = c.width;
    api.canvasHeight = c.height;
    api.dpr = renderer.getPixelRatio();
    $('res').textContent = `${c.width}×${c.height}`;
  };

  const syncCarCardUI = (entry: VehicleCatalogEntry) => {
    const fam = FAMILY_META_MAP.get(entry.family);
    $('carName').textContent = entry.name;
    const famEl = $('carFamily');
    famEl.textContent = fam?.shortLabel ?? entry.family;
    if (fam) {
      famEl.style.borderColor = fam.accentHex;
      famEl.style.background = `${fam.accentHex}29`;
      famEl.style.color = '#ffffff';
    }
    $('carTagline').textContent = entry.tagline;
    $('specDrive').textContent = entry.drivetrain.toUpperCase();
    $('specPower').textContent = `${entry.powerHp} HP`;
    $('specMass').textContent = `${entry.massKg} kg`;
    $('specTris').textContent = `${(entry.triangles / 1000).toFixed(1)}k`;
    $('factorySwatchDot').style.background = entry.defaultPaint.baseHex;
    $('cacheCount').textContent = `${rigCache.size}/${VEHICLES.length}`;
    const cfg = physics.sim.getConfig();
    $('physPresetVal').textContent = `${entry.physicsPreset} · ${cfg.driveLayout.toUpperCase()}`;
    $('physSpecVal').textContent = `${Math.round(cfg.massKg)}kg · ${Math.round(cfg.peakTorqueNm)}Nm`;
    $('swatchName').textContent =
      currentSwatch === 'factory'
        ? entry.defaultPaint.name
        : AUTOMOTIVE_PAINT_SWATCHES[currentSwatch].label;

    document.querySelectorAll<HTMLButtonElement>('.v-card').forEach((card) => {
      const id = card.dataset.car ?? '';
      card.classList.toggle('on', id === entry.id);
      card.classList.toggle('cached', rigCache.has(id));
    });
  };

  const setDriveMode = (on: boolean) => {
    driveMode = on;
    api.driveMode = on;
    controls.enabled = !on;
    tween = null;
    $('driveBtn').classList.toggle('drive-on', on);
    $('driveBtn').textContent = on ? 'Garage / Orbit (M)' : 'Drive Mode (M)';
    $('modeBadge').textContent = on ? '6-DOF Chase Drive' : 'Garage / Orbit';
    if (on) {
      hasDriven = true;
      api.preset = 'chase';
      $('presetTag').textContent = 'chase';
      document
        .querySelectorAll<HTMLButtonElement>('[data-preset]')
        .forEach((b) => b.classList.toggle('on', b.dataset.preset === 'chase'));
    }
  };

  const jumpPreset = (id: CameraPresetId) => {
    setDriveMode(false);
    tween = null;
    api.preset = id;
    $('presetTag').textContent = id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === id));

    const resolved = resolvePresetWorld(id);
    camera.position.copy(resolved.pos);
    camera.fov = resolved.fov;
    camera.updateProjectionMatrix();
    controls.target.copy(resolved.target);
    controls.update();
    camera.updateMatrixWorld(true);
    reflector.invalidate();
  };

  const setPreset = (id: CameraPresetId) => {
    if (id === 'chase' && driveMode) return;
    setDriveMode(false);
    api.preset = id;
    $('presetTag').textContent = id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === id));
    const resolved = resolvePresetWorld(id);
    tween = {
      from: [camera.position.clone(), controls.target.clone(), camera.fov],
      to: [resolved.pos, resolved.target, resolved.fov],
      start: performance.now(),
    };
  };

  const setStyle = (mode: HypercarStyleMode) => {
    currentStyle = mode;
    built.switcher.setStyle(mode);
    lightingRig.setStyle(mode);
    physics.setSurfaceWetnessForStyle(mode);
    built.switcher.setSunDirection(lightingRig.getSunDirection());
    reflector.invalidate();
    api.style = mode;
    $('styleLabel').textContent = HYPERCAR_STYLE_LABELS[mode];
    document
      .querySelectorAll<HTMLButtonElement>('[data-style]')
      .forEach((b) => b.classList.toggle('on', b.dataset.style === mode));
  };

  const setSwatch = (sw: SwatchChoice) => {
    currentSwatch = sw;
    api.swatch = sw;
    if (sw === 'factory') {
      built.switcher.setCustomPaint(activeVehicle.defaultPaint);
      $('swatchName').textContent = activeVehicle.defaultPaint.name;
    } else {
      built.switcher.setSwatch(sw);
      $('swatchName').textContent = AUTOMOTIVE_PAINT_SWATCHES[sw].label;
    }
    reflector.invalidate();
    document
      .querySelectorAll<HTMLButtonElement>('[data-swatch]')
      .forEach((b) => b.classList.toggle('on', b.dataset.swatch === sw));
  };

  const setPost = (on: boolean) => {
    post.setEnabled(on);
    api.post = on;
    const btn = $('post');
    btn.textContent = on ? 'Post: On (AgX)' : 'Post: Off';
    btn.classList.toggle('on', on);
  };

  const setQuality = (mode: QualityPreset) => {
    api.quality = mode;
    renderer.setPixelRatio(effectiveDprForQuality(mode));
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
    reflector.invalidate();
    $('quality').textContent = `DPR: ${QUALITY_PRESET_LABELS[mode]}`;
  };

  const selectVehicle = async (id: string): Promise<void> => {
    const nextEntry = VEHICLES.find((v) => v.id === id);
    if (!nextEntry) throw new Error(`Unknown vehicle id: ${id}`);

    const seq = ++swapSequence;
    const swapStart = performance.now();
    const wasCached = rigCache.has(id);

    api.loading = true;
    if (!wasCached) {
      $('swapToastText').textContent = `Loading ${nextEntry.name} (${(nextEntry.glbBytes / 1024 / 1024).toFixed(2)} MB)...`;
      $('swapToast').classList.add('show');
    }

    try {
      const nextRig = await loadVehicleRig(nextEntry);
      if (seq !== swapSequence) return;

      // Detach previous car from scene (stays warm in rigCache!)
      if (activeRig !== nextRig) {
        activeRig.root.removeFromParent();
        scene.add(nextRig.root);
        activeRig = nextRig;
      }
      activeVehicle = nextEntry;

      // Bind all 15 Q3 TSL material slots for the active style + factory default paint!
      built.switcher.setCarRig(nextRig);
      currentSwatch = 'factory';
      api.swatch = 'factory';
      built.switcher.setCustomPaint(nextEntry.defaultPaint);
      document
        .querySelectorAll<HTMLButtonElement>('[data-swatch]')
        .forEach((b) => b.classList.toggle('on', b.dataset.swatch === 'factory'));

      syncShadowScale(nextRig);

      // Reconfigure Q1 VehiclePhysics6DOF live with this vehicle's preset + overrides!
      physics.setCarRig(nextRig);
      applyVehiclePhysicsProfile(nextEntry, currentStyle);

      if (!driveMode && !hasDriven) {
        nextRig.updateKinematics({
          steerAngle: -0.14,
          wheelSpinRad: 0.15,
          pitchRad: 0,
          rollRad: 0,
          heaveMeters: 0,
        });
      }

      const cfg = physics.sim.getConfig();
      api.vehicle = nextEntry.id;
      api.vehicleName = nextEntry.name;
      api.family = nextEntry.family;
      api.loadedVehicles = Array.from(rigCache.keys());
      api.physicsPreset = cfg.id;
      api.physicsMassKg = cfg.massKg;
      api.physicsPeakTorqueNm = cfg.peakTorqueNm;
      api.lastSwapMs = Math.round(performance.now() - swapStart);

      syncCarCardUI(nextEntry);

      if (!driveMode) {
        jumpPreset(api.preset);
      } else {
        reflector.invalidate();
      }
    } finally {
      if (seq === swapSequence) {
        api.loading = false;
        $('swapToast').classList.remove('show');
      }
    }
  };

  const renderGarageCards = (filter: FamilyFilter) => {
    currentFilter = filter;
    api.familyFilter = filter;
    const filtered = filter === 'all' ? VEHICLES : VEHICLES.filter((v) => v.family === filter);
    $('fleetCountLabel').textContent = `Showing ${filtered.length} / ${VEHICLES.length} vehicles`;

    document.querySelectorAll<HTMLButtonElement>('.fam-tab').forEach((btn) => {
      btn.classList.toggle('on', btn.dataset.fam === filter);
    });

    const strip = $('fleetStrip');
    strip.innerHTML = '';
    for (const v of filtered) {
      const fam = FAMILY_META_MAP.get(v.family);
      const btn = document.createElement('button');
      btn.className = 'v-card';
      btn.dataset.car = v.id;
      if (v.id === activeVehicle.id) btn.classList.add('on');
      if (rigCache.has(v.id)) btn.classList.add('cached');
      btn.innerHTML = `
        <div class="v-thumb">
          <img src="${vehicleAssetUrl(v, 'thumbs/hero.png')}" alt="${v.name}" loading="lazy" />
          <span class="v-accent" style="background:${fam?.accentHex ?? '#22e8ff'}"></span>
          <span class="v-dt">${v.drivetrain.toUpperCase()}</span>
          <span class="v-cached" title="Cached in memory"></span>
        </div>
        <div class="v-info">
          <div class="v-name">${v.name}</div>
          <div class="v-sub">
            <span>${v.powerHp} HP · ${v.massKg}kg</span>
            <span>${(v.triangles / 1000).toFixed(0)}k</span>
          </div>
        </div>`;
      btn.addEventListener('click', () => {
        void selectVehicle(v.id);
      });
      strip.appendChild(btn);
    }
  };

  const buildFamilyTabs = () => {
    const tabs = $('famTabs');
    tabs.innerHTML = '';
    const allBtn = document.createElement('button');
    allBtn.className = 'fam-tab on';
    allBtn.dataset.fam = 'all';
    allBtn.textContent = `All ${VEHICLES.length}`;
    allBtn.addEventListener('click', () => renderGarageCards('all'));
    tabs.appendChild(allBtn);

    for (const fam of VEHICLE_FAMILIES) {
      const count = MANIFEST.familyCounts[fam.id] ?? 0;
      const b = document.createElement('button');
      b.className = 'fam-tab';
      b.dataset.fam = fam.id;
      b.innerHTML = `<span class="dot" style="background:${fam.accentHex}"></span>${fam.shortLabel} (${count})`;
      b.addEventListener('click', () => renderGarageCards(fam.id));
      tabs.appendChild(b);
    }
  };

  const resetGrid = () => {
    physics.resetToGrid();
    lightingRig.followCarShadow(physics.pos);
    if (!driveMode) {
      activeRig.updateKinematics({
        steerAngle: -0.14,
        wheelSpinRad: 0.15,
        pitchRad: 0,
        rollRad: 0,
        heaveMeters: 0,
      });
      hasDriven = false;
      jumpPreset('hero');
    } else {
      reflector.invalidate();
    }
  };

  const cfgInit = physics.sim.getConfig();
  const api: HorizonFleetShowcaseApi = {
    ready: false,
    loading: false,
    backend,
    totalVehicles: VEHICLES.length,
    vehicle: activeVehicle.id,
    vehicleName: activeVehicle.name,
    family: activeVehicle.family,
    familyFilter: 'all',
    loadedVehicles: Array.from(rigCache.keys()),
    quality: initQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    lutBakeMs,
    loadMs: 0,
    lastSwapMs: 0,
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    reflectPasses: 0,
    style: initStyle,
    swatch: 'factory',
    physicsPreset: cfgInit.id,
    physicsMassKg: cfgInit.massKg,
    physicsPeakTorqueNm: cfgInit.peakTorqueNm,
    driveMode: false,
    speedKmh: 0,
    gear: 'N',
    rpm: cfgInit.idleRpm,
    tyreTempC: 58,
    brakeTempC: 60,
    post: true,
    preset: 'hero',
    presets: PRESET_IDS,
    selectVehicle,
    setFamilyFilter: renderGarageCards,
    setStyle,
    setSwatch,
    setDriveMode,
    setPost,
    setQuality,
    jumpPreset,
    resetGrid,
  };
  (window as unknown as { __SHOWCASE__: HorizonFleetShowcaseApi }).__SHOWCASE__ = api;

  buildFamilyTabs();
  renderGarageCards('all');
  syncCarCardUI(activeVehicle);

  // Wire HUD controls
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
    b.addEventListener('click', () => setPreset(b.dataset.preset as CameraPresetId));
  });
  document.querySelectorAll<HTMLButtonElement>('[data-style]').forEach((b) => {
    b.addEventListener('click', () => setStyle(b.dataset.style as HypercarStyleMode));
  });
  document.querySelectorAll<HTMLButtonElement>('[data-swatch]').forEach((b) => {
    b.addEventListener('click', () => setSwatch(b.dataset.swatch as SwatchChoice));
  });
  $('styleLabel').textContent = HYPERCAR_STYLE_LABELS[initStyle];
  document
    .querySelectorAll<HTMLButtonElement>('[data-style]')
    .forEach((b) => b.classList.toggle('on', b.dataset.style === initStyle));

  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));
  $('driveBtn').addEventListener('click', () => setDriveMode(!driveMode));
  $('resetBtn').addEventListener('click', () => resetGrid());

  const toggleHud = () => document.body.classList.toggle('hud-hidden');
  $('hide').addEventListener('click', toggleHud);
  $('showHudBtn').addEventListener('click', toggleHud);

  const cycleVehicle = (delta: number) => {
    const list = currentFilter === 'all' ? VEHICLES : VEHICLES.filter((v) => v.family === currentFilter);
    const idx = Math.max(0, list.findIndex((v) => v.id === activeVehicle.id));
    const next = list[(idx + delta + list.length) % list.length];
    if (next) void selectVehicle(next.id);
  };

  const setDriveKey = (code: string, down: boolean): boolean => {
    switch (code) {
      case 'KeyW':
      case 'ArrowUp':
        keys.throttle = down;
        return true;
      case 'KeyS':
      case 'ArrowDown':
        keys.brake = down;
        return true;
      case 'KeyA':
      case 'ArrowLeft':
        keys.left = down;
        return true;
      case 'KeyD':
      case 'ArrowRight':
        keys.right = down;
        return true;
      case 'Space':
        keys.handbrake = down;
        return true;
      default:
        return false;
    }
  };

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (setDriveKey(e.code, true)) {
      e.preventDefault();
      if (!driveMode && !isStatic) setDriveMode(true);
      return;
    }
    if (e.key === 'h' || e.key === 'H') toggleHud();
    else if (e.key === 'm' || e.key === 'M') setDriveMode(!driveMode);
    else if (e.key === 'r' || e.key === 'R') resetGrid();
    else if (e.key === '[') cycleVehicle(-1);
    else if (e.key === ']') cycleVehicle(1);
    else if (e.key >= '1' && e.key <= '5') {
      const id = PRESET_IDS[Number(e.key) - 1];
      if (id) setPreset(id);
    }
  });
  window.addEventListener('keyup', (e) => {
    setDriveKey(e.code, false);
  });

  controls.addEventListener('start', () => {
    tween = null;
  });

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
    reflector.invalidate();
  });

  jumpPreset('hero');
  updateResLabel();

  reflector.update(renderer, scene, camera);
  post.render();

  api.loadMs = Math.round(performance.now() - t0);
  $('load').textContent = `${api.loadMs} ms`;
  api.ready = true;

  const chaseTargetCam = new THREE.Vector3();
  const chaseLookAt = new THREE.Vector3();
  const chaseForward = new THREE.Vector3();
  const smoothedLookAt = new THREE.Vector3(0, 0.85, -10);

  let prevTime = performance.now();
  let fpsFrames = 0;
  let fpsTimer = prevTime;

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - prevTime) / 1000);
    prevTime = now;

    if (!isStatic && (driveMode || hasDriven)) {
      physics.update(
        dt,
        driveMode ? keys : { throttle: false, brake: false, left: false, right: false, handbrake: false },
        built.materials.brakeFlare,
        built.materials.brakeRotorTemp,
      );
      if (physics.telemetry.movedSinceLastFrame) {
        lightingRig.followCarShadow(physics.pos);
        reflector.invalidate();
      }
      api.speedKmh = physics.telemetry.speedKmh;
      api.gear = physics.telemetry.gear;
      api.rpm = physics.telemetry.rpm;
      api.tyreTempC = physics.telemetry.tyreTempC;
      api.brakeTempC = physics.telemetry.brakeTempC;
      $('speedVal').textContent = String(physics.telemetry.speedKmh);
      $('gearVal').textContent = physics.telemetry.gear;
      $('rpmVal').textContent = `${physics.telemetry.rpm} RPM`;
      $('rpmFill').style.width = `${Math.min(100, Math.max(8, (physics.telemetry.rpm / physics.telemetry.maxRpm) * 100)).toFixed(1)}%`;
      $('lapVal').textContent = `LAP ${physics.telemetry.lapCount} · ${Math.round(physics.telemetry.lapProgress * 100)}%`;
      $('thermalVal').textContent = `${physics.telemetry.tyreTempC}° / ${physics.telemetry.brakeTempC}°C`;
      $('gMeterVal').textContent = `${physics.telemetry.longG.toFixed(1)} / ${physics.telemetry.latG.toFixed(1)}g`;
    }

    if (driveMode) {
      physics.getForwardDir(chaseForward);
      const speedFrac = Math.min(1, physics.telemetry.speedMs / 70);
      const [, ch, cl] = activeRig.realDims;
      const dist = THREE.MathUtils.lerp(Math.max(5.2, cl * 1.18), Math.max(6.4, cl * 1.44), speedFrac);
      const height = THREE.MathUtils.lerp(Math.max(1.75, ch * 1.32 + 0.3), Math.max(2.05, ch * 1.48 + 0.4), speedFrac);

      chaseTargetCam.copy(physics.pos).addScaledVector(chaseForward, -dist);
      chaseTargetCam.y = height;
      camera.position.lerp(chaseTargetCam, Math.min(1, dt * 8.5));

      chaseLookAt.copy(physics.pos).addScaledVector(chaseForward, 10.0);
      chaseLookAt.y = Math.max(0.82, ch * 0.56);
      smoothedLookAt.lerp(chaseLookAt, Math.min(1, dt * 11.0));
      camera.lookAt(smoothedLookAt);

      const targetFov = THREE.MathUtils.lerp(50, 66, speedFrac);
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6.0);
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld();
    } else if (tween) {
      const k = Math.min(1, (now - tween.start) / TWEEN_MS);
      const e = easeInOutCubic(k);
      camera.position.lerpVectors(tween.from[0], tween.to[0], e);
      controls.target.lerpVectors(tween.from[1], tween.to[1], e);
      const fov = THREE.MathUtils.lerp(tween.from[2], tween.to[2], e);
      if (Math.abs(camera.fov - fov) > 0.02) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      controls.update();
      if (k >= 1) tween = null;
    } else {
      controls.update();
      if (camera.position.y < 0.28) camera.position.y = 0.28;
    }

    const callsBefore = renderer.info.render.calls;
    renderer.info.reset();
    reflector.update(renderer, scene, camera);
    post.render();

    api.reflectPasses = reflector.passesRendered;
    const callsAfter = renderer.info.render.calls;
    api.drawCalls = callsAfter >= callsBefore ? Math.max(1, callsAfter - callsBefore) : callsAfter;
    api.triangles = renderer.info.render.triangles;

    fpsFrames++;
    if (now - fpsTimer >= 400) {
      api.fps = Math.round((fpsFrames * 1000) / (now - fpsTimer));
      $('fps').textContent = String(api.fps);
      $('draws').textContent = String(api.drawCalls);
      $('tris').textContent = `${(api.triangles / 1e6).toFixed(2)}M`;
      fpsFrames = 0;
      fpsTimer = now;
    }
  }

  requestAnimationFrame(frame);
}

main().catch((err) => {
  console.error('Horizon Fleet Showroom boot failed:', err);
  (window as unknown as { __SHOWCASE__?: Partial<HorizonFleetShowcaseApi> }).__SHOWCASE__ = {
    ready: false,
    error: String(err),
  };
});
