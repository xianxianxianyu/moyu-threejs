import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  buildStaticMergeProxy,
  createAdaptivePostStack,
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';
import {
  getClothWeaveTextures,
  getHairStrandAtlas,
  getIrisAtlasTextures,
  getOrBakeReliefMaps,
  getSkinMicroPoreTexture,
} from '@/styles/photoreal-ornate/ops';
import {
  GREAT_SAGE_STANCES,
  HERO_CAMERA_ORDER,
  HERO_CAMERAS,
  LIGHTING_ENV_LABELS,
  LIGHTING_ENV_ORDER,
  STANCE_ORDER,
  type HeroCameraId,
  type LightingEnvId,
  type StanceId,
} from '../brief';
import { setupGreatSageLighting } from '../lighting';
import { buildGreatSageTempleStage } from '../templeStage';
import { loadWukongGreatSage } from '../greatSageLoader';

const TWEEN_MS = 950;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface GreatSageShowcaseApi {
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
  mood: LightingEnvId;
  stance: StanceId;
  explode: number;
  wind: number;
  lookAt: boolean;
  post: boolean;
  preset: HeroCameraId;
  presets: HeroCameraId[];
  setMood(env: string): void;
  setStance(id: StanceId): void;
  setExplode(factor: number): void;
  setWind(strength: number): void;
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
  const qPreset = q.get('preset') as HeroCameraId | null;
  const initPreset: HeroCameraId = qPreset && qPreset in HERO_CAMERAS ? qPreset : 'hero';
  const qEnv = q.get('env') as LightingEnvId | null;
  const initEnv: LightingEnvId = qEnv && qEnv in LIGHTING_ENV_LABELS ? qEnv : 'shrine-studio';
  const qStance = q.get('stance') as StanceId | null;
  const initStance: StanceId =
    qStance && qStance in GREAT_SAGE_STANCES
      ? qStance
      : HERO_CAMERAS[initPreset].stanceHint ?? 'hero-idle';
  const qExplode = q.get('explode');
  const initExplode =
    qExplode !== null
      ? Math.max(0, Math.min(1, Number.parseFloat(qExplode) || 0))
      : HERO_CAMERAS[initPreset].explodeHint ?? 0;
  const qWind = q.get('wind');
  const initWind = qWind !== null ? Math.max(0, Math.min(2.5, Number.parseFloat(qWind) || 0)) : 0.95;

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

  // Pre-warm Q1 LUT & Q3 startup-baked optical atlases (zero shader stalls!)
  getVolumeNoiseLUT();
  getSkinMicroPoreTexture();
  getHairStrandAtlas();
  getClothWeaveTextures();
  getIrisAtlasTextures('wukong-fiery-gold');
  getOrBakeReliefMaps('dragonCloud');
  getOrBakeReliefMaps('dragonScale');
  getOrBakeReliefMaps('lotusCloud');
  getOrBakeReliefMaps('shaftEngraving');

  const scene = new THREE.Scene();
  const initCam = HERO_CAMERAS[initPreset];
  const camera = new THREE.PerspectiveCamera(initCam.fov, innerWidth / innerHeight, 0.04, 80);
  camera.position.set(...initCam.pos);
  camera.lookAt(...initCam.target);
  camera.updateMatrixWorld(true);

  // Carved dark-stone Temple Lotus Pedestal batched via Q1 StaticMergeProxy + Q1 BakedContactShadow + Embers
  const stage = await buildGreatSageTempleStage();
  const stageProxy = buildStaticMergeProxy(stage.staticRoot, {
    keepAttributes: ['position', 'normal', 'uv', 'aOcc'],
  });
  scene.add(stageProxy.root);
  scene.add(stage.dynamicRoot);

  // Dual Museum Lighting Environments (CC0 Poly Haven HDRIs via Q1 AutomotiveStudioIBL + StaticShadowBaker)
  const lighting = await setupGreatSageLighting(scene, renderer, initEnv);

  // Load 1.80m Great Sage Hero + Phase A Fiery Golden Eyes + Wave 1 Jingubang + Q1 CharacterRigSolver
  const hero = await loadWukongGreatSage(lighting.getVectors(), initStance, isStatic);
  scene.add(hero.root);

  if (initExplode > 0) {
    hero.setArmorExplode(initExplode, true);
  }
  hero.setWindStrength(initWind);
  lighting.rebakeShadow();

  // Q1 AdaptivePostStack: 0.5x GTAO, selective emissive bloom (makes Fiery Golden Eyes & incense embers glow!), AgX, SMAA
  const post = createAdaptivePostStack(renderer, scene, camera, {
    enabled: true,
    toggleMode: 'bypass',
    ao: {
      enabled: true,
      resolutionScale: 0.5,
      samples: 8,
      radius: 0.22,
      thickness: 0.42,
      scale: 1.0,
      strength: 0.42,
      litOnly: true,
    },
    bloom: {
      enabled: true,
      resolutionScale: 0.35,
      strength: 0.24,
      radius: 0.38,
      threshold: 0.96,
    },
    grade: {
      mode: 'weighted',
      shadowTint: '#d6dff0',
      highlightTint: '#fff3df',
      amount: 0.08,
      shadowBoost: 1.02,
      highlightBoost: 1.06,
      lumaRange: [0.04, 0.80],
      saturation: 1.05,
      contrast: 1.05,
    },
    vignette: {
      strength: 0.28,
      shape: 'widescreen',
      inner: 0.52,
      outer: 1.45,
      scale: 1.24,
    },
    aa: 'smaa',
  });

  // Smooth 360° OrbitControls clamped safely above the lotus pedestal deck
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.minDistance = 0.28;
  controls.maxDistance = 8.5;
  controls.maxPolarAngle = THREE.MathUtils.degToRad(89);
  controls.minPolarAngle = THREE.MathUtils.degToRad(8);
  controls.target.set(...initCam.target);
  controls.update();

  // Interactive State
  let activeEnv: LightingEnvId = initEnv;
  let activeStance: StanceId = initStance;
  let activePreset: HeroCameraId = initPreset;
  let activeQuality: QualityPreset = initQuality;
  let activeExplode = initExplode;
  let activeWind = initWind;
  let lookAtEnabled = true;
  let pointerActive = false;
  let pointerNdcX = 0;
  let pointerNdcY = 0;
  let shadowRebakePending = false;
  let shadowRebakeTimer = 0;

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

  // Build HUD button groups
  const stanceBar = $('stanceBar');
  const stanceBtns = new Map<StanceId, HTMLButtonElement>();
  for (const sId of STANCE_ORDER) {
    const spec = GREAT_SAGE_STANCES[sId];
    const btn = document.createElement('button');
    btn.className = `center${sId === activeStance ? ' active' : ''}`;
    btn.title = spec.subtitle;
    btn.textContent = spec.shortLabel;
    btn.addEventListener('click', () => setStance(sId));
    stanceBar.appendChild(btn);
    stanceBtns.set(sId, btn);
  }

  const envBar = $('envBar');
  const envBtns = new Map<LightingEnvId, HTMLButtonElement>();
  for (const eId of LIGHTING_ENV_ORDER) {
    const btn = document.createElement('button');
    btn.className = `center${eId === activeEnv ? ' active' : ''}`;
    btn.textContent = LIGHTING_ENV_LABELS[eId];
    btn.addEventListener('click', () => setLightingEnv(eId));
    envBar.appendChild(btn);
    envBtns.set(eId, btn);
  }

  const presetList = $('presetList');
  const presetBtns = new Map<HeroCameraId, HTMLButtonElement>();
  for (const pId of HERO_CAMERA_ORDER) {
    const spec = HERO_CAMERAS[pId];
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
    $('badgeStance').textContent = GREAT_SAGE_STANCES[activeStance].shortLabel;
    $('stanceHint').textContent = GREAT_SAGE_STANCES[activeStance].label.match(/\(([^)]+)\)/)?.[1] ?? '';
    $('quality').textContent = QUALITY_PRESET_LABELS[activeQuality].replace('Native Retina ', 'Native ');
  };

  const scheduleShadowRebake = (delaySec = 0.42) => {
    shadowRebakePending = true;
    shadowRebakeTimer = delaySec;
  };

  const setLightingEnv = (env: LightingEnvId) => {
    if (!(env in LIGHTING_ENV_LABELS)) return;
    activeEnv = env;
    const vecs = lighting.setEnv(env);
    hero.syncLights(vecs);
    stage.contactShadow.setOpacity(env === 'thunderclap-dawn' ? 0.78 : 0.88);
    for (const [k, btn] of envBtns) btn.classList.toggle('active', k === env);
    api.mood = env;
  };

  const setStance = (id: StanceId, immediate = false) => {
    if (!(id in GREAT_SAGE_STANCES)) return;
    activeStance = id;
    hero.setStance(id, immediate);
    for (const [k, btn] of stanceBtns) btn.classList.toggle('active', k === id);
    api.stance = id;
    updateBadges();
    if (immediate) {
      lighting.rebakeShadow();
    } else {
      scheduleShadowRebake(0.45);
    }
  };

  const setExplode = (factor: number, immediate = false) => {
    const f = Math.max(0, Math.min(1, factor));
    activeExplode = f;
    hero.setArmorExplode(f, immediate);
    ($<HTMLInputElement>('slExplode')).value = String(Math.round(f * 100));
    $('valExplode').textContent = `${Math.round(f * 100)}%`;
    $('btnExplode75').classList.toggle('active', f >= 0.55);
    $('btnAssemble').classList.toggle('active', f < 0.05);
    api.explode = f;
    if (immediate) {
      lighting.rebakeShadow();
    } else {
      scheduleShadowRebake(0.45);
    }
  };

  const setWind = (strength: number) => {
    const w = Math.max(0, Math.min(2.5, strength));
    activeWind = w;
    hero.setWindStrength(w);
    ($<HTMLInputElement>('slWind')).value = String(Math.round(w * 100));
    $('valWind').textContent = w.toFixed(2);
    api.wind = w;
  };

  const setLookAt = (on: boolean) => {
    lookAtEnabled = on;
    hero.rigSolver.setLookAtEnabled(on);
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

  const applyPresetUi = (id: HeroCameraId) => {
    activePreset = id;
    for (const [k, btn] of presetBtns) btn.classList.toggle('active', k === id);
    api.preset = id;
  };

  const animateToPreset = (id: HeroCameraId) => {
    const spec = HERO_CAMERAS[id];
    if (spec.explodeHint !== undefined) {
      setExplode(spec.explodeHint, false);
    } else if (activeExplode > 0 && id !== 'exploded') {
      setExplode(0, false);
    }
    if (spec.stanceHint) {
      setStance(spec.stanceHint, false);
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
    if (!(id in HERO_CAMERAS)) return;
    const pId = id as HeroCameraId;
    const spec = HERO_CAMERAS[pId];
    if (spec.explodeHint !== undefined) {
      setExplode(spec.explodeHint, true);
    } else if (activeExplode > 0 && pId !== 'exploded') {
      setExplode(0, true);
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
    if (lookAtEnabled) {
      hero.rigSolver.setWorldTarget(camera.position);
      hero.rigSolver.snapToTarget();
    }
    lighting.rebakeShadow();
  };

  // Wire HUD interactions
  $('mood').addEventListener('click', () => {
    setLightingEnv(activeEnv === 'shrine-studio' ? 'thunderclap-dawn' : 'shrine-studio');
  });
  $('slExplode').addEventListener('input', (e) => setExplode(Number((e.target as HTMLInputElement).value) / 100));
  $('btnExplode75').addEventListener('click', () => setExplode(0.75));
  $('btnAssemble').addEventListener('click', () => setExplode(0.0));
  $('slWind').addEventListener('input', (e) => setWind(Number((e.target as HTMLInputElement).value) / 100));
  $('btnLookAt').addEventListener('click', () => setLookAt(!lookAtEnabled));
  $('post').addEventListener('click', () => setPost(!post.enabled));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(activeQuality)));
  $('hide').addEventListener('click', () => document.body.classList.toggle('hud-hidden'));

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const k = e.key.toLowerCase();
    if (k === '1') animateToPreset('hero');
    else if (k === '2') animateToPreset('macro-face');
    else if (k === '3') animateToPreset('macro-armor');
    else if (k === '4') animateToPreset('exploded');
    else if (k === '5') animateToPreset('rear-plumes');
    else if (k === 'q') setStance('hero-idle');
    else if (k === 'w') setStance('shoulder-staff');
    else if (k === 'e') setStance('smash-stance');
    else if (k === 'r') setStance('portrait-gaze');
    else if (k === 'x') setExplode(activeExplode >= 0.4 ? 0.0 : 0.75);
    else if (k === 'l') setLightingEnv(activeEnv === 'shrine-studio' ? 'thunderclap-dawn' : 'shrine-studio');
    else if (k === 'h') document.body.classList.toggle('hud-hidden');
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

  // Expose L4 verification API (`window.__SHOWCASE__`)
  const api: GreatSageShowcaseApi = {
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
    mood: activeEnv,
    stance: activeStance,
    explode: activeExplode,
    wind: activeWind,
    lookAt: lookAtEnabled,
    post: true,
    preset: activePreset,
    presets: [...HERO_CAMERA_ORDER],
    setMood(env) {
      if (env === 'shrine-studio' || env === 'thunderclap-dawn') {
        setLightingEnv(env);
      } else {
        setLightingEnv(activeEnv === 'shrine-studio' ? 'thunderclap-dawn' : 'shrine-studio');
      }
    },
    setStance(id) {
      setStance(id, true);
    },
    setExplode(factor) {
      setExplode(factor, true);
    },
    setWind,
    setLookAt,
    setPost,
    setQuality,
    jumpPreset,
  };
  (window as unknown as { __SHOWCASE__: GreatSageShowcaseApi }).__SHOWCASE__ = api;

  // Initial sync & warm frame render
  setExplode(initExplode, true);
  setWind(initWind);
  setLightingEnv(initEnv);
  updateBadges();

  hero.rigSolver.setWorldTarget(camera.position);
  hero.rigSolver.snapToTarget();
  hero.update(0.016);
  lighting.rebakeShadow();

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

    if (lookAtEnabled) {
      if (pointerActive && !isStatic) {
        hero.rigSolver.setPointerTarget(pointerNdcX * 0.85, pointerNdcY * 0.85);
      } else {
        hero.rigSolver.setWorldTarget(camera.position);
      }
    }

    hero.update(dt);
    stage.update(dt, isStatic);

    if (shadowRebakePending) {
      shadowRebakeTimer -= dt;
      if (shadowRebakeTimer <= 0) {
        shadowRebakePending = false;
        lighting.rebakeShadow();
      }
    }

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
  console.error('Great Sage Hero showcase init failed:', err);
  const api = (window as unknown as { __SHOWCASE__?: Partial<GreatSageShowcaseApi> }).__SHOWCASE__;
  if (api) api.error = String(err);
  const el = document.getElementById('loading');
  if (el) el.innerHTML = `<div style="color:#ff8080;font-size:13px;padding:16px;">Init error: ${String(err)}</div>`;
});
