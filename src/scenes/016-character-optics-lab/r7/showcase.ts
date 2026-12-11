import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  buildStaticMergeProxy,
  createAdaptivePostStack,
  createCharacterRigSolver,
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';
import {
  CLOTH_PRESET_ORDER,
  CLOTH_PRESETS,
  getClothWeaveTextures,
  getHairStrandAtlas,
  getIrisAtlasTextures,
  getOrBakeReliefMaps,
  getSkinMicroPoreTexture,
  HAIR_FUR_PRESET_ORDER,
  HAIR_FUR_PRESETS,
  IRIS_PRESET_ORDER,
  IRIS_PRESETS,
  type ClothPresetId,
  type HairFurPresetId,
  type IrisPresetId,
} from '@/styles/photoreal-ornate/ops';
import {
  LIGHTING_RIG_LABELS,
  LIGHTING_RIG_ORDER,
  OPTICS_CAMERA_ORDER,
  OPTICS_CAMERAS,
  type DisplayModeId,
  type LightingRigId,
  type OpticsCameraId,
} from '../brief';
import { setupCharacterLighting } from '../lighting';
import { buildPortraitStudioEnvironment } from '../studio';
import { loadPortraitOpticsBust } from '../bustLoader';
import { buildFourSpecimenOpticsBench } from '../opticsBench';

const TWEEN_MS = 950;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface CharacterOpticsShowcaseApi {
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
  mood: LightingRigId;
  mode: DisplayModeId;
  irisPreset: IrisPresetId;
  hairPreset: HairFurPresetId;
  clothPreset: ClothPresetId;
  lookAt: boolean;
  post: boolean;
  preset: OpticsCameraId;
  presets: OpticsCameraId[];
  setMood(rig: string): void;
  setMode(mode: DisplayModeId): void;
  setIrisPreset(id: IrisPresetId): void;
  setHairPreset(id: HairFurPresetId): void;
  setClothPreset(id: ClothPresetId): void;
  setSkinParams(opts: { sss?: number; backlight?: number; oiliness?: number }): void;
  setLookAt(on: boolean): void;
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
  const qPreset = q.get('preset') as OpticsCameraId | null;
  const initPreset: OpticsCameraId = qPreset && qPreset in OPTICS_CAMERAS ? qPreset : 'portrait';
  const initMode: DisplayModeId =
    q.get('mode') === 'bench' ? 'bench' : OPTICS_CAMERAS[initPreset].mode;
  const qRig = q.get('rig') as LightingRigId | null;
  const initRig: LightingRigId =
    qRig && qRig in LIGHTING_RIG_LABELS
      ? qRig
      : OPTICS_CAMERAS[initPreset].lightingHint ?? 'rembrandt';
  const qIris = q.get('iris') as IrisPresetId | null;
  const initIris: IrisPresetId = qIris && qIris in IRIS_PRESETS ? qIris : 'human-hazel';
  const qHair = q.get('hair') as HairFurPresetId | null;
  const initHair: HairFurPresetId = qHair && qHair in HAIR_FUR_PRESETS ? qHair : 'human-silk';
  const qCloth = q.get('cloth') as ClothPresetId | null;
  const initCloth: ClothPresetId = qCloth && qCloth in CLOTH_PRESETS ? qCloth : 'imperial-silk';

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

  // Pre-warm Q1 LUT & Q3 startup-baked optical textures (zero runtime shader-noise stalls!)
  getVolumeNoiseLUT();
  getSkinMicroPoreTexture();
  getHairStrandAtlas();
  getClothWeaveTextures();
  getIrisAtlasTextures(initIris);
  getOrBakeReliefMaps('dragonCloud');
  getOrBakeReliefMaps('dragonScale');

  const scene = new THREE.Scene();
  const initCam = OPTICS_CAMERAS[initPreset];
  const camera = new THREE.PerspectiveCamera(initCam.fov, innerWidth / innerHeight, 0.03, 60);
  camera.position.set(...initCam.pos);
  camera.lookAt(...initCam.target);
  camera.updateMatrixWorld(true);

  // Dark Brutalist Portrait Gallery Studio batched via Q1 StaticMergeProxy
  const rawStudio = buildPortraitStudioEnvironment();
  const studioProxy = buildStaticMergeProxy(rawStudio);
  scene.add(studioProxy.root);

  // CC0 Poly Haven HDRI + 3-Point Photographic Portrait Lighting Rig + StaticShadowBaker
  const lighting = await setupCharacterLighting(scene, renderer, initRig);
  const initVectors = lighting.getVectors();

  // Mode 1: Scanned Photorealistic Portrait Bust (Skin SSS + 3-Layer Eyes + Hair Cards + Silk + Gold Pauldron)
  const bust = await loadPortraitOpticsBust(initVectors, {
    irisPreset: initIris,
    hairPreset: initHair,
    clothPreset: initCloth,
  });
  scene.add(bust.root);

  // Mode 2: 4-Specimen Floating Museum Calibration Bench
  const bench = buildFourSpecimenOpticsBench(initVectors, {
    irisPreset: initIris,
    hairPreset: initHair,
    clothPreset: initCloth,
  });
  scene.add(bench.root);

  bust.root.visible = initMode === 'bust';
  bench.root.visible = initMode === 'bench';
  lighting.rebakeShadow();

  // Q1 CharacterRigSolver: Live Smooth Eye & Head Look-At (±24° yaw / ±16° pitch) + Bench Wind Chain!
  const bustRigSolver = createCharacterRigSolver({
    eyeL: bust.eyeL.eyeball,
    eyeR: bust.eyeR.eyeball,
    limits: { maxYawDeg: 24, maxPitchDeg: 16, eyeSmoothRate: 9.0 },
    enableMicroLife: !isStatic,
  });
  bustRigSolver.setStaticMode(isStatic);

  const benchRigSolver = createCharacterRigSolver({
    eyeL: bench.eyeSpecimen.eyeball,
    limits: { maxYawDeg: 24, maxPitchDeg: 16, eyeSmoothRate: 9.0 },
    enableMicroLife: !isStatic,
  });
  benchRigSolver.setStaticMode(isStatic);
  benchRigSolver.addWindChain({
    id: 'benchHairSwatch',
    nodes: bench.windChainNodes,
    stiffness: 34,
    damping: 6.4,
    gravity: 0.02,
    windSensitivity: 0.25,
    maxAngleRad: 0.14,
    flutterHz: 0.9,
  });
  benchRigSolver.setWind(new THREE.Vector3(0.7, 0.0, -0.7).normalize(), isStatic ? 0.0 : 0.45);

  // Q1 AdaptivePostStack: subtle 0.5x GTAO, restrained specular/iris-ember bloom, neutral portrait AgX, SMAA
  const post = createAdaptivePostStack(renderer, scene, camera, {
    enabled: true,
    toggleMode: 'bypass',
    ao: {
      enabled: true,
      resolutionScale: 0.5,
      samples: 8,
      radius: 0.12,
      thickness: 0.28,
      scale: 1.0,
      strength: 0.36,
      litOnly: true,
    },
    bloom: {
      enabled: true,
      resolutionScale: 0.35,
      strength: 0.16,
      radius: 0.32,
      threshold: 1.08,
    },
    grade: {
      mode: 'weighted',
      shadowTint: '#d8e2f2',
      highlightTint: '#fff6ea',
      amount: 0.07,
      shadowBoost: 1.01,
      highlightBoost: 1.04,
      lumaRange: [0.04, 0.78],
      saturation: 1.03,
      contrast: 1.04,
    },
    vignette: {
      strength: 0.24,
      shape: 'widescreen',
      inner: 0.54,
      outer: 1.42,
      scale: 1.24,
    },
    aa: 'smaa',
  });

  // Smooth 360° OrbitControls clamped safely above the studio deck
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.minDistance = 0.19;
  controls.maxDistance = 3.2;
  controls.maxPolarAngle = THREE.MathUtils.degToRad(88);
  controls.minPolarAngle = THREE.MathUtils.degToRad(10);
  controls.target.set(...initCam.target);
  controls.update();

  // State
  let activeMode: DisplayModeId = initMode;
  let activeRig: LightingRigId = initRig;
  let activeIris: IrisPresetId = initIris;
  let activeHair: HairFurPresetId = initHair;
  let activeCloth: ClothPresetId = initCloth;
  let activePreset: OpticsCameraId = initPreset;
  let activeQuality: QualityPreset = initQuality;
  let lookAtEnabled = true;
  let pointerActive = false;
  let pointerNdcX = 0;
  let pointerNdcY = 0;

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

  window.addEventListener('pointermove', (e) => {
    pointerActive = true;
    pointerNdcX = (e.clientX / Math.max(1, innerWidth)) * 2 - 1;
    pointerNdcY = -((e.clientY / Math.max(1, innerHeight)) * 2 - 1);
  });

  // Build HUD button groups dynamically
  const lightingBar = $('lightingBar');
  const rigBtns = new Map<LightingRigId, HTMLButtonElement>();
  const shortRigLabel: Record<LightingRigId, string> = {
    rembrandt: 'Rembrandt',
    backlit: 'Backlit SSS',
    softbox: 'Softbox',
  };
  for (const rId of LIGHTING_RIG_ORDER) {
    const btn = document.createElement('button');
    btn.className = `center${rId === activeRig ? ' active' : ''}`;
    btn.title = LIGHTING_RIG_LABELS[rId];
    btn.textContent = shortRigLabel[rId];
    btn.addEventListener('click', () => setLightingRig(rId));
    lightingBar.appendChild(btn);
    rigBtns.set(rId, btn);
  }

  const irisBar = $('irisBar');
  const irisBtns = new Map<IrisPresetId, HTMLButtonElement>();
  for (const iId of IRIS_PRESET_ORDER) {
    const btn = document.createElement('button');
    btn.className = `center${iId === activeIris ? ' active' : ''}`;
    btn.textContent = IRIS_PRESETS[iId].label;
    btn.addEventListener('click', () => setIrisPreset(iId));
    irisBar.appendChild(btn);
    irisBtns.set(iId, btn);
  }

  const hairBar = $('hairBar');
  const hairBtns = new Map<HairFurPresetId, HTMLButtonElement>();
  for (const hId of HAIR_FUR_PRESET_ORDER) {
    const btn = document.createElement('button');
    btn.className = `center${hId === activeHair ? ' active' : ''}`;
    btn.textContent = HAIR_FUR_PRESETS[hId].label;
    btn.addEventListener('click', () => setHairPreset(hId));
    hairBar.appendChild(btn);
    hairBtns.set(hId, btn);
  }

  const clothBar = $('clothBar');
  const clothBtns = new Map<ClothPresetId, HTMLButtonElement>();
  for (const cId of CLOTH_PRESET_ORDER) {
    const btn = document.createElement('button');
    btn.className = `center${cId === activeCloth ? ' active' : ''}`;
    btn.textContent = CLOTH_PRESETS[cId].label.replace('Imperial ', '').replace('Coarse ', '').replace(' Cape', '');
    btn.title = CLOTH_PRESETS[cId].label;
    btn.addEventListener('click', () => setClothPreset(cId));
    clothBar.appendChild(btn);
    clothBtns.set(cId, btn);
  }

  const presetList = $('presetList');
  const presetBtns = new Map<OpticsCameraId, HTMLButtonElement>();
  for (const pId of OPTICS_CAMERA_ORDER) {
    const spec = OPTICS_CAMERAS[pId];
    const btn = document.createElement('button');
    btn.className = pId === activePreset ? 'active' : '';
    btn.innerHTML = `<span>${spec.label}</span><span class="fov">${spec.fov}°</span>`;
    btn.addEventListener('click', () => animateToPreset(pId));
    presetList.appendChild(btn);
    presetBtns.set(pId, btn);
  }

  const updateBadges = () => {
    $('badgeBackend').textContent = backend;
    $('badgeDpr').textContent = `${renderer.getPixelRatio().toFixed(1)}× DPR`;
    const eqMm = Math.round(24 / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5))));
    $('badgeLens').textContent = `${eqMm}mm · ${Math.round(camera.fov)}°`;
    $('badgeMode').textContent = activeMode === 'bust' ? 'Portrait Bust' : '4-Specimen Bench';
    $('quality').textContent = QUALITY_PRESET_LABELS[activeQuality].replace('Native Retina ', 'Native ');
  };

  const setMode = (mode: DisplayModeId, autoCamera = false) => {
    activeMode = mode;
    bust.root.visible = mode === 'bust';
    bench.root.visible = mode === 'bench';
    lighting.rebakeShadow();
    $('btnModeBust').classList.toggle('active', mode === 'bust');
    $('btnModeBench').classList.toggle('active', mode === 'bench');
    api.mode = mode;
    updateBadges();
    if (autoCamera) {
      animateToPreset(mode === 'bench' ? 'bench' : 'portrait');
    }
  };

  const setLightingRig = (rig: LightingRigId) => {
    if (!(rig in LIGHTING_RIG_LABELS)) return;
    activeRig = rig;
    const vecs = lighting.setRig(rig);
    bust.syncLights(vecs);
    bench.syncLights(vecs);
    for (const [k, btn] of rigBtns) btn.classList.toggle('active', k === rig);
    api.mood = rig;
  };

  const setIrisPreset = (id: IrisPresetId) => {
    if (!(id in IRIS_PRESETS)) return;
    activeIris = id;
    bust.setIrisPreset(id);
    bench.setIrisPreset(id);
    $('irisLabel').textContent = IRIS_PRESETS[id].label;
    for (const [k, btn] of irisBtns) btn.classList.toggle('active', k === id);
    api.irisPreset = id;
  };

  const setHairPreset = (id: HairFurPresetId) => {
    if (!(id in HAIR_FUR_PRESETS)) return;
    activeHair = id;
    bust.setHairPreset(id);
    bench.setHairPreset(id);
    $('hairLabel').textContent = HAIR_FUR_PRESETS[id].label;
    for (const [k, btn] of hairBtns) btn.classList.toggle('active', k === id);
    api.hairPreset = id;
  };

  const setClothPreset = (id: ClothPresetId) => {
    if (!(id in CLOTH_PRESETS)) return;
    activeCloth = id;
    bust.setClothPreset(id);
    bench.setClothPreset(id);
    $('clothLabel').textContent = CLOTH_PRESETS[id].label;
    for (const [k, btn] of clothBtns) btn.classList.toggle('active', k === id);
    api.clothPreset = id;
  };

  const setSkinParams = (p: { sss?: number; backlight?: number; oiliness?: number }) => {
    if (p.sss !== undefined) {
      bust.skin.uniforms.uSSSStrength.value = p.sss;
      bench.skinSpecimen.uniforms.uSSSStrength.value = p.sss * 1.12;
      ($<HTMLInputElement>('slSss')).value = String(Math.round(p.sss * 100));
      $('valSss').textContent = p.sss.toFixed(2);
    }
    if (p.backlight !== undefined) {
      bust.skin.uniforms.uBacklightPower.value = p.backlight;
      bench.skinSpecimen.uniforms.uBacklightPower.value = p.backlight * 1.15;
      ($<HTMLInputElement>('slBack')).value = String(Math.round(p.backlight * 100));
      $('valBack').textContent = p.backlight.toFixed(2);
    }
    if (p.oiliness !== undefined) {
      bust.skin.uniforms.uOiliness.value = p.oiliness;
      bench.skinSpecimen.uniforms.uOiliness.value = p.oiliness;
      ($<HTMLInputElement>('slOil')).value = String(Math.round(p.oiliness * 100));
      $('valOil').textContent = p.oiliness.toFixed(2);
    }
  };

  const setLookAt = (on: boolean) => {
    lookAtEnabled = on;
    bustRigSolver.setLookAtEnabled(on);
    benchRigSolver.setLookAtEnabled(on);
    $('btnLookAt').classList.toggle('active', on);
    $('btnLookAt').textContent = `Eye Look-At: ${on ? 'On' : 'Off'}`;
    api.lookAt = on;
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
    updateBadges();
    api.quality = next;
    api.dpr = renderer.getPixelRatio();
    api.canvasWidth = renderer.domElement.width;
    api.canvasHeight = renderer.domElement.height;
  };

  const applyPresetUi = (id: OpticsCameraId) => {
    activePreset = id;
    for (const [k, btn] of presetBtns) btn.classList.toggle('active', k === id);
    api.preset = id;
  };

  const animateToPreset = (id: OpticsCameraId) => {
    const spec = OPTICS_CAMERAS[id];
    if (spec.mode !== activeMode) {
      setMode(spec.mode, false);
    }
    if (spec.lightingHint) {
      setLightingRig(spec.lightingHint);
    }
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
    if (!(id in OPTICS_CAMERAS)) return;
    const pId = id as OpticsCameraId;
    const spec = OPTICS_CAMERAS[pId];
    if (spec.mode !== activeMode) {
      setMode(spec.mode, false);
    }
    if (spec.lightingHint) {
      setLightingRig(spec.lightingHint);
    }
    tween = null;
    camera.fov = spec.fov;
    camera.updateProjectionMatrix();
    camera.position.set(...spec.pos);
    controls.target.set(...spec.target);
    controls.update();
    camera.updateMatrixWorld(true);
    applyPresetUi(pId);
    updateBadges();
    // Aim eyes smoothly toward the portrait camera immediately on jump!
    if (lookAtEnabled) {
      bustRigSolver.setWorldTarget(camera.position);
      bustRigSolver.snapToTarget();
      benchRigSolver.setWorldTarget(camera.position);
      benchRigSolver.snapToTarget();
    }
  };

  // Wire HUD controls
  $('btnModeBust').addEventListener('click', () => setMode('bust', true));
  $('btnModeBench').addEventListener('click', () => setMode('bench', true));
  $('mood').addEventListener('click', () => {
    setLightingRig(activeRig === 'backlit' ? 'rembrandt' : 'backlit');
  });
  $('slSss').addEventListener('input', (e) => setSkinParams({ sss: Number((e.target as HTMLInputElement).value) / 100 }));
  $('slBack').addEventListener('input', (e) => setSkinParams({ backlight: Number((e.target as HTMLInputElement).value) / 100 }));
  $('slOil').addEventListener('input', (e) => setSkinParams({ oiliness: Number((e.target as HTMLInputElement).value) / 100 }));
  $('btnLookAt').addEventListener('click', () => setLookAt(!lookAtEnabled));
  $('post').addEventListener('click', () => setPost(!post.enabled));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(activeQuality)));
  $('hide').addEventListener('click', () => document.body.classList.toggle('hud-hidden'));

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === '1') animateToPreset('portrait');
    else if (e.key === '2') animateToPreset('macro-eye');
    else if (e.key === '3') animateToPreset('macro-sss');
    else if (e.key === '4') animateToPreset('macro-cloth');
    else if (e.key === '5') animateToPreset('bench');
    else if (e.key.toLowerCase() === 'l') {
      const idx = LIGHTING_RIG_ORDER.indexOf(activeRig);
      setLightingRig(LIGHTING_RIG_ORDER[(idx + 1) % LIGHTING_RIG_ORDER.length]);
    } else if (e.key.toLowerCase() === 'm') {
      setMode(activeMode === 'bust' ? 'bench' : 'bust', true);
    } else if (e.key.toLowerCase() === 'e') {
      setLookAt(!lookAtEnabled);
    } else if (e.key.toLowerCase() === 'h') {
      document.body.classList.toggle('hud-hidden');
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(effectiveDprForQuality(activeQuality));
    renderer.setSize(innerWidth, innerHeight);
    api.dpr = renderer.getPixelRatio();
    api.canvasWidth = renderer.domElement.width;
    api.canvasHeight = renderer.domElement.height;
  });

  // Expose standard L4 verification API
  const api: CharacterOpticsShowcaseApi = {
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
    mood: activeRig,
    mode: activeMode,
    irisPreset: activeIris,
    hairPreset: activeHair,
    clothPreset: activeCloth,
    lookAt: lookAtEnabled,
    post: true,
    preset: activePreset,
    presets: [...OPTICS_CAMERA_ORDER],
    setMood(rig) {
      if (rig === 'rembrandt' || rig === 'backlit' || rig === 'softbox') {
        setLightingRig(rig);
      } else {
        const idx = LIGHTING_RIG_ORDER.indexOf(activeRig);
        setLightingRig(LIGHTING_RIG_ORDER[(idx + 1) % LIGHTING_RIG_ORDER.length]);
      }
    },
    setMode(m) {
      setMode(m, false);
    },
    setIrisPreset,
    setHairPreset,
    setClothPreset,
    setSkinParams,
    setLookAt,
    setPost,
    setQuality,
    jumpPreset,
  };
  (window as unknown as { __SHOWCASE__: CharacterOpticsShowcaseApi }).__SHOWCASE__ = api;

  // Initial sync & warm frame render
  setIrisPreset(initIris);
  setHairPreset(initHair);
  setClothPreset(initCloth);
  setLightingRig(initRig);
  updateBadges();

  // Default eye look-at aims right into the portrait lens for a captivating, alive portrait gaze!
  bustRigSolver.setWorldTarget(camera.position);
  bustRigSolver.snapToTarget();
  benchRigSolver.setWorldTarget(camera.position);
  benchRigSolver.snapToTarget();

  post.render();
  api.loadMs = Math.round(performance.now() - t0);
  api.ready = true;
  $('loading').classList.add('done');

  // Main render loop (60+ FPS Native Retina)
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
      if (k >= 1) {
        tween = null;
        updateBadges();
      }
    }

    controls.update();

    // Update biological Eye Look-At (pointer when mouse moves, otherwise natural portrait lens contact!)
    if (lookAtEnabled) {
      if (pointerActive && !isStatic) {
        bustRigSolver.setPointerTarget(pointerNdcX * 0.85, pointerNdcY * 0.85);
        benchRigSolver.setPointerTarget(pointerNdcX * 0.85, pointerNdcY * 0.85);
      } else {
        bustRigSolver.setWorldTarget(camera.position);
        benchRigSolver.setWorldTarget(camera.position);
      }
    }
    bustRigSolver.update(dt);
    benchRigSolver.update(dt);

    const prevCalls = renderer.info.render.calls;
    renderer.info.reset();
    post.render();

    const frameCalls =
      renderer.info.render.calls >= prevCalls
        ? renderer.info.render.calls - prevCalls
        : renderer.info.render.calls;
    const drawCalls = frameCalls > 0 ? frameCalls : renderer.info.render.calls;
    const triangles = renderer.info.render.triangles;
    api.drawCalls = drawCalls;
    api.triangles = triangles;

    fpsAccum += dt;
    fpsFrames++;
    uiAccum += dt;
    if (fpsAccum >= 0.4) {
      api.fps = Math.round(fpsFrames / fpsAccum);
      fpsAccum = 0;
      fpsFrames = 0;
    }
    if (uiAccum >= 0.25) {
      uiAccum = 0;
      $('stFps').textContent = api.fps > 0 ? String(api.fps) : '--';
      $('stDraws').textContent = String(drawCalls);
      $('stTris').textContent = `${(triangles / 1000).toFixed(1)}k`;
    }
  };

  requestAnimationFrame(animate);
}

main().catch((err) => {
  console.error('Character Optics Lab init failed:', err);
  const api = (window as unknown as { __SHOWCASE__?: Partial<CharacterOpticsShowcaseApi> }).__SHOWCASE__;
  if (api) api.error = String(err);
  const el = document.getElementById('loading');
  if (el) el.innerHTML = `<div style="color:#ff8080;font-size:13px;padding:16px;">Init error: ${String(err)}</div>`;
});
