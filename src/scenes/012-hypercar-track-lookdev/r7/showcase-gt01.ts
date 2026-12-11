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
import { loadMoyuGt01Rig } from '@/assets/hypercar12r/moyuGt01Rig';
import { BRIEF, type CameraSpec } from '../brief';
import { buildHypercarSceneWithCar } from '../sceneCore';
import { setupHypercarLighting } from '../lighting';
import { createTrackReflector } from '../reflector';
import { createHypercarPost } from '../post';
import { buildCircuitProxy } from '../optimize';
import { VehiclePhysicsController, type DriveControlsInput } from '../vehiclePhysics';

interface Preset {
  id: string;
  label: string;
  cam: CameraSpec;
}

const REAR_CAM: CameraSpec = {
  label: 'Rear 3/4 Swan-Neck Wing & Diffuser',
  pos: [-3.95, 1.38, 4.35],
  target: [0.0, 0.56, 0.15],
  fov: 38,
};

const PRESETS: Preset[] = [
  { id: 'hero', label: BRIEF.cameras.hero.label, cam: BRIEF.cameras.hero },
  { id: 'rear', label: REAR_CAM.label, cam: REAR_CAM },
  { id: 'wheel', label: BRIEF.cameras.wheel.label, cam: BRIEF.cameras.wheel },
  { id: 'hood', label: BRIEF.cameras.hood.label, cam: BRIEF.cameras.hood },
  { id: 'chase', label: BRIEF.cameras.chase.label, cam: BRIEF.cameras.chase },
  { id: 'overview', label: BRIEF.cameras.overview.label, cam: BRIEF.cameras.overview },
];

const TWEEN_MS = 1400;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

export interface MoyuGt01ShowcaseApi {
  ready: boolean;
  error?: string;
  backend: 'WebGPU' | 'WebGL2';
  vehicle: 'moyu-gt01-apex';
  quality: QualityPreset;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  lutBakeMs: number;
  loadMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  reflectPasses: number;
  mood: HypercarStyleMode;
  style: HypercarStyleMode;
  physicsPreset: string;
  swatch: PaintSwatchId;
  driveMode: boolean;
  speedKmh: number;
  gear: string;
  rpm: number;
  tyreTempC: number;
  brakeTempC: number;
  post: boolean;
  preset: string;
  tweening: boolean;
  presets: string[];
  setMood(m: HypercarStyleMode): void;
  setStyle(s: HypercarStyleMode): void;
  setSwatch(sw: PaintSwatchId): void;
  setDriveMode(on: boolean): void;
  setPost(on: boolean): void;
  setQuality(q: QualityPreset): void;
  jumpPreset(id: string): void;
  resetGrid(): void;
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const isStatic = q.get('static') === '1';
  const hideHudInit = q.get('hud') === '0';
  if (hideHudInit) document.body.classList.add('hud-hidden');

  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityPreset;
  const initStyle = (['wetNeon', 'daylightGp', 'grittyRally', 'animeCel'].includes(q.get('style') ?? '')
    ? q.get('style')
    : 'wetNeon') as HypercarStyleMode;
  const qSwatch = q.get('swatch') ?? '';
  const initSwatch = (qSwatch in AUTOMOTIVE_PAINT_SWATCHES ? qSwatch : 'rossoCorsa') as PaintSwatchId;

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

  const lutBakeMs = getVolumeNoiseLUT().bakeMs;
  const autoTexMs =
    getAutomotiveFlakeTextures().bakeMs +
    getCarbonFiberWeaveTextures().bakeMs +
    getBrakeRotorTextures().bakeMs +
    getRubberTreadTextures().bakeMs;
  const grittyTexMs = getGrittyMicroTextures().bakeMs;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(BRIEF.cameras.hero.fov, innerWidth / innerHeight, 0.08, 1200);
  camera.position.set(...BRIEF.cameras.hero.pos);
  camera.lookAt(...BRIEF.cameras.hero.target);
  camera.updateMatrixWorld(true);

  const reflector = createTrackReflector(camera, { dirtyCache: true });

  // 100% Original MIT Blender 5.3 SubD Hypercar (ZERO third-party assets bundled!)
  const gt01Car = await loadMoyuGt01Rig();
  const built = buildHypercarSceneWithCar({
    car: gt01Car,
    round: 'r7',
    style: initStyle,
    swatch: initSwatch,
    reflectionSource: reflector.source,
  });

  scene.add(built.car.root);
  scene.add(built.circuit.root);
  scene.add(built.dressingGroup);

  const rig = await setupHypercarLighting(scene, renderer, initStyle);
  built.switcher.setSunDirection(rig.getSunDirection());

  const proxy = buildCircuitProxy(built.circuit.root);
  built.circuit.root.visible = false;
  scene.add(proxy.root);
  reflector.collectReceivers(proxy.root);

  const physics = new VehiclePhysicsController(built.car, built.circuit, initStyle);
  scene.add(physics.smokeMesh);
  $('presetPhysVal').textContent = physics.telemetry.presetLabel;

  built.car.updateKinematics({
    steerAngle: -0.14,
    wheelSpinRad: 0.15,
    pitchRad: 0,
    rollRad: 0,
    heaveMeters: 0,
  });

  const post = createHypercarPost(renderer, scene, camera, { enabled: true });

  $('layers').innerHTML = [
    [
      'Q1',
      'VehiclePhysics6DOF + Runtime Core',
      `480 Hz Pacejka 6-DOF (4 presets, thermal brake/tyre) · 64³ VolumeNoiseLUT (${lutBakeMs} ms) · StaticMergeProxy (${proxy.stats.sourceDrawables}→${proxy.stats.proxyDrawables} draws)`,
    ],
    [
      'Q3',
      'Automotive + Cross-Style Ops',
      `512² startup maps (${autoTexMs} ms): Flake, 2×2 Carbon, Thermal Rotor, Tread · Gritty (${grittyTexMs} ms) · Anime Cel`,
    ],
    [
      'Q4',
      'Moyu GT-01 Apex (Blender 5.3 SubD)',
      `100% original MIT SubD L2 (${(built.car.triangleCount / 1000).toFixed(1)}k tris, 0 third-party, 0 net) · 240m×150m GP circuit`,
    ],
    [
      'L4',
      'AdaptivePostStack + file:// Ship',
      `Single-MRT 0.5× GTAO · 0.35× selective bloom · AgX · SMAA · Default Native Retina 2.0×`,
    ],
  ]
    .map(([l, n, d]) => `<li><b>${l}</b> <span class="ln">${n}</span><span class="ld">${d}</span></li>`)
    .join('');

  $('backendBadge').textContent = backend;

  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true,
    dampingFactor: 0.06,
    minDistance: 1.45,
    maxDistance: 120,
    minPolarAngle: 0.08,
    maxPolarAngle: Math.PI * 0.485,
    rotateSpeed: 0.65,
    zoomSpeed: 0.85,
    panSpeed: 0.65,
  });

  let driveMode = false;
  let hasDriven = false;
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

  const updateResLabel = () => {
    const c = renderer.domElement;
    api.canvasWidth = c.width;
    api.canvasHeight = c.height;
    api.dpr = renderer.getPixelRatio();
    $('res').textContent = `${c.width}×${c.height}`;
  };

  const resolvePresetWorld = (cam: CameraSpec, id: string): { pos: THREE.Vector3; target: THREE.Vector3; fov: number } => {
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

  const setDriveMode = (on: boolean) => {
    driveMode = on;
    api.driveMode = on;
    controls.enabled = !on;
    tween = null;
    api.tweening = false;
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

  const jumpPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    setDriveMode(false);
    tween = null;
    api.tweening = false;
    api.preset = id;
    $('presetTag').textContent = id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === id));

    const resolved = resolvePresetWorld(p.cam, id);
    camera.position.copy(resolved.pos);
    camera.fov = resolved.fov;
    camera.updateProjectionMatrix();
    controls.target.copy(resolved.target);
    controls.update();
    camera.updateMatrixWorld(true);
    reflector.invalidate();
  };

  const setPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    if (id === 'chase' && driveMode) return;
    setDriveMode(false);
    api.preset = id;
    $('presetTag').textContent = id;
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === id));
    const resolved = resolvePresetWorld(p.cam, id);
    tween = {
      from: [camera.position.clone(), controls.target.clone(), camera.fov],
      to: [resolved.pos, resolved.target, resolved.fov],
      start: performance.now(),
    };
    api.tweening = true;
  };

  const setStyle = (mode: HypercarStyleMode) => {
    built.switcher.setStyle(mode);
    rig.setStyle(mode);
    physics.setStyleMode(mode);
    built.switcher.setSunDirection(rig.getSunDirection());
    reflector.invalidate();
    api.style = mode;
    api.mood = mode;
    api.physicsPreset = physics.telemetry.preset;
    $('presetPhysVal').textContent = physics.telemetry.presetLabel;
    document
      .querySelectorAll<HTMLButtonElement>('[data-style]')
      .forEach((b) => b.classList.toggle('on', b.dataset.style === mode));
    const moodBtn = $('mood');
    moodBtn.textContent = HYPERCAR_STYLE_LABELS[mode];
    moodBtn.classList.toggle('on', mode === 'wetNeon');
  };

  const setSwatch = (sw: PaintSwatchId) => {
    built.switcher.setSwatch(sw);
    reflector.invalidate();
    api.swatch = sw;
    $('swatchName').textContent = AUTOMOTIVE_PAINT_SWATCHES[sw].label;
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
    $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[mode]}`;
  };

  const resetGrid = () => {
    physics.resetToGrid();
    rig.followCarShadow(physics.pos);
    if (!driveMode) {
      built.car.updateKinematics({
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

  const api: MoyuGt01ShowcaseApi = {
    ready: false,
    backend,
    vehicle: 'moyu-gt01-apex',
    quality: initQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    lutBakeMs,
    loadMs: 0,
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    reflectPasses: 0,
    mood: initStyle,
    style: initStyle,
    physicsPreset: physics.telemetry.preset,
    swatch: initSwatch,
    driveMode: false,
    speedKmh: 0,
    gear: 'N',
    rpm: 1250,
    tyreTempC: 58,
    brakeTempC: 60,
    post: true,
    preset: 'hero',
    tweening: false,
    presets: PRESETS.map((p) => p.id),
    setMood: setStyle,
    setStyle,
    setSwatch,
    setDriveMode,
    setPost,
    setQuality,
    jumpPreset,
    resetGrid,
  };
  (window as unknown as { __SHOWCASE__: MoyuGt01ShowcaseApi }).__SHOWCASE__ = api;

  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
    b.addEventListener('click', () => setPreset(b.dataset.preset!));
  });
  document.querySelectorAll<HTMLButtonElement>('[data-style]').forEach((b) => {
    b.addEventListener('click', () => setStyle(b.dataset.style as HypercarStyleMode));
  });
  document.querySelectorAll<HTMLButtonElement>('[data-swatch]').forEach((b) => {
    b.addEventListener('click', () => setSwatch(b.dataset.swatch as PaintSwatchId));
  });

  $('mood').addEventListener('click', () => {
    setStyle(api.style === 'wetNeon' ? 'daylightGp' : 'wetNeon');
  });
  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));
  $('driveBtn').addEventListener('click', () => setDriveMode(!driveMode));
  $('resetBtn').addEventListener('click', () => resetGrid());

  const toggleHud = () => document.body.classList.toggle('hud-hidden');
  $('hide').addEventListener('click', toggleHud);
  $('showHudBtn').addEventListener('click', toggleHud);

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
    else if (e.key >= '1' && e.key <= '6') {
      const idx = Number(e.key) - 1;
      if (PRESETS[idx]) setPreset(PRESETS[idx].id);
    }
  });
  window.addEventListener('keyup', (e) => {
    setDriveKey(e.code, false);
  });

  controls.addEventListener('start', () => {
    tween = null;
    api.tweening = false;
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
        rig.followCarShadow(physics.pos);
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
      const dist = THREE.MathUtils.lerp(5.45, 6.65, speedFrac);
      const height = THREE.MathUtils.lerp(1.78, 2.08, speedFrac);

      chaseTargetCam.copy(physics.pos).addScaledVector(chaseForward, -dist);
      chaseTargetCam.y = height;
      camera.position.lerp(chaseTargetCam, Math.min(1, dt * 8.5));

      chaseLookAt.copy(physics.pos).addScaledVector(chaseForward, 10.0);
      chaseLookAt.y = 0.85;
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
      if (k >= 1) {
        tween = null;
        api.tweening = false;
      }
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
      $('refl').textContent = String(api.reflectPasses);
      fpsFrames = 0;
      fpsTimer = now;
    }
  }

  requestAnimationFrame(frame);
}

main().catch((err) => {
  console.error('Moyu GT-01 showcase boot failed:', err);
  (window as unknown as { __SHOWCASE__?: Partial<MoyuGt01ShowcaseApi> }).__SHOWCASE__ = {
    ready: false,
    error: String(err),
  };
});
