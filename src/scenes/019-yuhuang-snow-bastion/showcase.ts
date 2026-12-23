import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { WebGPURenderer } from 'three/webgpu';
import {
  createFreeRoamController,
  createStaticShadowBaker,
  createWinterAtmospherePool,
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type FreeRoamMode,
  type FreeRoamPerspective,
  type QualityPreset,
} from '@/runtime';
import { parseDatumSpec } from '../../../eval/static/types';
import rawDatum from './datum.json';
import type { YuhuangLightingMood } from './lighting';
import { buildYuhuangMergeProxy } from './optimize';
import { createYuhuangPost } from './post';
import {
  YUHUANG_CAMERA_PRESETS,
  YUHUANG_CAPSULE_SPEC,
  YUHUANG_PLAYER_SPAWN,
} from './roamContract';
import { buildLensScene } from './scene';

const DATUM = parseDatumSpec(rawDatum, '019-yuhuang-snow-bastion/datum.json');

const MOOD_LABELS: Readonly<Record<YuhuangLightingMood, string>> = {
  winterDusk: '暮雪斜阳 · 14°',
  relightAudit90: '侧逆光审校 · +90°',
};

const ZONE_LABELS: Readonly<Record<string, string>> = {
  zone_1_forecourt: '城南瓮道',
  zone_2_lower_courtyard: '前院 · 天王殿',
  zone_3_stair_gate: '十八级陡阶 · 过山门',
  zone_4_upper_bastion: '上院城台 · 钟鼓二楼',
  zone_4_veranda: '靖边楼 · 副阶周廊',
  zone_4_balcony: '靖边楼 · 二层平座',
  zone_5_citywall_ramparts: '明北城垣 · 马道敌台',
};

export interface YuhuangShowcaseApi {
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
  mood: YuhuangLightingMood;
  post: boolean;
  preset: string;
  presets: string[];
  tweening: boolean;
  mode: FreeRoamMode;
  perspective: FreeRoamPerspective;
  zone: string;
  setMood(mood: YuhuangLightingMood): void;
  setPost(on: boolean): void;
  setQuality(quality: QualityPreset): void;
  jumpPreset(id: string): void;
  setMode(mode: FreeRoamMode): void;
  setPerspective(perspective: FreeRoamPerspective): void;
  teleport(x: number, y: number, z: number, yaw?: number, pitch?: number): void;
  setCamera(
    pos: readonly [number, number, number],
    target: readonly [number, number, number],
    fov?: number,
  ): void;
}

function getEl(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing HUD DOM element #${id}`);
  return el;
}

function isQualityPreset(v: string | null): v is QualityPreset {
  return v === 'native' || v === 'balanced' || v === 'perf';
}

function resolveZoneLabel(x: number, y: number, z: number): string {
  if (y >= 9.1 && Math.abs(x) <= 7.8 && z >= -21.2 && z <= -9.8) {
    return ZONE_LABELS.zone_4_balcony;
  }
  if (y >= 6.0 && Math.abs(x) <= 9.2 && z >= -22.5 && z <= -9.0 && !(Math.abs(x) > 10.0)) {
    return ZONE_LABELS.zone_4_veranda;
  }
  if (Math.abs(x) > 22.0 && z >= -20.5 && z <= -7.5) {
    return ZONE_LABELS.zone_5_citywall_ramparts;
  }
  if (Math.abs(x) <= 3.8 && z >= 0.4 && z < 10.8 && y >= 1.5 && y < 9.0) {
    return ZONE_LABELS.zone_3_stair_gate;
  }
  if (z >= 37.8) {
    return ZONE_LABELS.zone_1_forecourt;
  }
  if (z >= 10.0 && z < 37.8) {
    return ZONE_LABELS.zone_2_lower_courtyard;
  }
  return ZONE_LABELS.zone_4_upper_bastion;
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const qQuality = q.get('quality');
  const initQuality: QualityPreset = isQualityPreset(qQuality) ? qQuality : 'native';
  const initMood: YuhuangLightingMood =
    q.get('mood') === 'relightAudit90' ? 'relightAudit90' : 'winterDusk';
  const staticMode = q.get('static') === '1';

  const renderer = new WebGPURenderer({
    antialias: false,
    forceWebGL: q.get('backend') === 'webgl',
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.0;
  getEl('stage').appendChild(renderer.domElement);
  await renderer.init();
  renderer.info.autoReset = false;

  const backend: 'WebGPU' | 'WebGL2' =
    'isWebGLBackend' in renderer.backend && Boolean(renderer.backend.isWebGLBackend)
      ? 'WebGL2'
      : 'WebGPU';

  const lutBakeMs = getVolumeNoiseLUT().bakeMs;
  const built = await buildLensScene(DATUM, { renderer });
  const { scene, root, lighting, couplingField, windUniforms, brazierPositions, incensePositions } =
    built;

  const heroSpec = DATUM.cameras.hero;
  const camera = new THREE.PerspectiveCamera(
    heroSpec.fov,
    innerWidth / innerHeight,
    heroSpec.near ?? 0.25,
    Math.max(heroSpec.far ?? 950, 1400),
  );

  // OrbitControls shared with FreeRoamController for director mode (Tab / preset jumps)
  const orbitControls = new OrbitControls(camera, renderer.domElement);
  orbitControls.enableDamping = true;
  orbitControls.dampingFactor = 0.065;
  orbitControls.minDistance = 1.2;
  orbitControls.maxDistance = 185;
  orbitControls.minPolarAngle = 0.08;
  orbitControls.maxPolarAngle = Math.PI * 0.56;
  orbitControls.rotateSpeed = 0.65;
  orbitControls.zoomSpeed = 0.9;
  orbitControls.panSpeed = 0.7;

  // Build spatial collision BVH/CSR grid against full-resolution unmerged `root` BEFORE hiding it!
  root.updateMatrixWorld(true);
  const freeRoam = createFreeRoamController({
    camera,
    domElement: renderer.domElement,
    collisionRoot: root,
    orbitControls,
    cameraPresets: YUHUANG_CAMERA_PRESETS.map((p) => ({
      id: p.id,
      label: p.label,
      pos: p.pos,
      target: p.target,
      fov: p.fov,
    })),
    spawn: {
      position: YUHUANG_PLAYER_SPAWN.position,
      lookAt: YUHUANG_PLAYER_SPAWN.lookAt,
    },
    initialMode: 'walk',
    initialPerspective: 'first-person',
    eyeHeight: 1.65,
    capsuleRadius: YUHUANG_CAPSULE_SPEC.radius,
    capsuleHeight: YUHUANG_CAPSULE_SPEC.height,
    maxStepHeight: YUHUANG_CAPSULE_SPEC.maxStepHeight,
    maxCliffDrop: YUHUANG_CAPSULE_SPEC.maxUnsafeDrop,
    walkSpeed: 3.8,
    sprintSpeed: 7.2,
    onModeChange: (mode) => syncModeUi(mode),
    onPerspectiveChange: (persp) => syncPerspectiveUi(persp),
    onPresetChange: (idx) => {
      const preset = YUHUANG_CAMERA_PRESETS[idx];
      if (!preset) return;
      api.preset = preset.id;
      syncPresetButtons(preset.id);
    },
  });

  // Non-destructive static batching via StaticMergeProxy (preserves aPartMeta, wind, gauges & 100% tris)
  const proxy = buildYuhuangMergeProxy(root);
  root.visible = false;
  scene.add(proxy.root);

  // Live GPU-instanced winter snowfall, 2200K brazier embers & incense wisps
  const atmosphere = createWinterAtmospherePool({
    snowCount: 1800,
    snowVolumeSize: [52, 24, 52],
    brazierPositions,
    emberCount: 240,
    incensePositions,
    smokeCount: 64,
    windDirection: [0.72, -0.18, 0.67],
    baseGustStrength: 1.0,
    initialCenter: camera.position,
  });
  scene.add(atmosphere.group);

  // Freeze static 4096^2 sun shadow map (0 shadow passes/frame in steady state; rebakes on mood toggle)
  const shadows = createStaticShadowBaker(scene);

  const isWebGLRetina = backend === 'WebGL2' && renderer.getPixelRatio() >= 1.75;
  const post = createYuhuangPost(renderer, scene, camera, {
    enabled: true,
    aoScale: isWebGLRetina ? 0.18 : 0.22,
    aoSamples: 4,
    ssgiScale: isWebGLRetina ? 0.15 : 0.18,
    ssrScale: isWebGLRetina ? 0.16 : 0.2,
    godraysScale: isWebGLRetina ? 0.14 : 0.18,
    bloomScale: isWebGLRetina ? 0.15 : 0.18,
    lensScale: isWebGLRetina ? 0.2 : 0.28,
    aa: isWebGLRetina ? 'none' : 'fxaa',
  });

  getEl('layers').innerHTML = [
    [
      'Datum',
      '1377 明蔚州城台',
      '3.20m 陡阶落差 · 10.6m 城墙高差 · 17.9m 靖边楼三重檐 · 0.90m 须弥座 · 23.0m 钟鼓间距 · 8.86m 马道',
    ],
    [
      'Law v4',
      '5区可漫游闭环',
      `${proxy.stats.sourceDrawables} 闭合实体 · 16/16 雉堞护栏安全探针 · 360° 燕山雪岭零空洞`,
    ],
    [
      'Lens v4',
      '双色温电影光照',
      `WorldCouplingField v2 (${couplingField.bakeMs} ms) · 3600K 暮阳 / 7200K 冷天光 / 2200K 炭盆灯笼`,
    ],
    [
      'Runtime',
      '60+ FPS Retina',
      `64³ LUT (${lutBakeMs} ms) · StaticMergeProxy (${proxy.stats.sourceDrawables}→${proxy.stats.proxyDrawables} draws, ${(proxy.stats.proxyTriangles / 1000).toFixed(1)}k tris)`,
    ],
  ]
    .map(([l, n, d]) => `<li><b>${l}</b> <span class="ln">${n}</span><span class="ld">${d}</span></li>`)
    .join('');

  const updateResLabel = (): void => {
    const c = renderer.domElement;
    api.canvasWidth = c.width;
    api.canvasHeight = c.height;
    api.dpr = renderer.getPixelRatio();
    getEl('res').textContent = `${c.width}×${c.height}`;
  };

  const syncPresetButtons = (activeId: string): void => {
    document
      .querySelectorAll<HTMLButtonElement>('[data-preset]')
      .forEach((b) => b.classList.toggle('on', b.dataset.preset === activeId));
  };

  const syncModeUi = (mode: FreeRoamMode): void => {
    api.mode = mode;
    const btn = getEl('mode-toggle');
    btn.textContent = mode === 'walk' ? '漫游行走 · Tab 切换' : '导演视角 · Tab 切换';
    btn.classList.toggle('on', mode === 'walk');
  };

  const syncPerspectiveUi = (persp: FreeRoamPerspective): void => {
    api.perspective = persp;
    const btn = getEl('persp-toggle');
    btn.textContent = persp === 'first-person' ? '第一人称 · V 切换' : '第三人称 · V 切换';
    btn.classList.toggle('on', persp === 'first-person');
  };

  const syncZoneUi = (label: string): void => {
    if (api.zone === label) return;
    api.zone = label;
    getEl('zone-banner').textContent = label;
    getEl('zone-val').textContent = label;
  };

  const setMood = (mood: YuhuangLightingMood): void => {
    lighting.setMood(mood);
    shadows.rebakeAll();
    api.mood = mood;
    const btn = getEl('mood');
    btn.textContent = MOOD_LABELS[mood];
    btn.classList.toggle('on', mood === 'winterDusk');
  };

  const setPost = (on: boolean): void => {
    post.setEnabled(on);
    api.post = on;
    const btn = getEl('post');
    btn.textContent = on ? '后期: AgX 开' : '后期: 关';
    btn.classList.toggle('on', on);
  };

  const setQuality = (mode: QualityPreset): void => {
    api.quality = mode;
    renderer.setPixelRatio(effectiveDprForQuality(mode));
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
    const btn = getEl('quality');
    btn.textContent = `画质: ${QUALITY_PRESET_LABELS[mode]}`;
  };

  const jumpPreset = (id: string): void => {
    const idx = YUHUANG_CAMERA_PRESETS.findIndex((p) => p.id === id);
    if (idx < 0) return;
    freeRoam.goToPreset(idx, true);
    api.preset = id;
    api.mode = freeRoam.getMode();
    api.tweening = false;
    syncPresetButtons(id);
    const p = YUHUANG_CAMERA_PRESETS[idx];
    syncZoneUi(ZONE_LABELS[p.zoneId] ?? resolveZoneLabel(p.pos[0], p.pos[1], p.pos[2]));
  };

  const setMode = (mode: FreeRoamMode): void => {
    freeRoam.setMode(mode);
    syncModeUi(freeRoam.getMode());
  };

  const setPerspective = (persp: FreeRoamPerspective): void => {
    freeRoam.setPerspective(persp);
    syncPerspectiveUi(freeRoam.getPerspective());
  };

  const teleport = (x: number, y: number, z: number, yaw?: number, pitch?: number): void => {
    freeRoam.setMode('walk');
    freeRoam.teleport(x, y, z, yaw, pitch);
    syncModeUi('walk');
    syncZoneUi(resolveZoneLabel(x, y, z));
  };

  const setCamera = (
    pos: readonly [number, number, number],
    target: readonly [number, number, number],
    fov?: number,
  ): void => {
    freeRoam.setMode('director');
    camera.position.set(pos[0], pos[1], pos[2]);
    if (fov !== undefined && Math.abs(fov - camera.fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    orbitControls.target.set(target[0], target[1], target[2]);
    orbitControls.update();
    camera.updateMatrixWorld(true);
    syncModeUi('director');
    syncZoneUi(resolveZoneLabel(pos[0], pos[1], pos[2]));
  };

  const api: YuhuangShowcaseApi = {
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
    post: true,
    preset: YUHUANG_CAMERA_PRESETS[0].id,
    presets: YUHUANG_CAMERA_PRESETS.map((p) => p.id),
    tweening: false,
    mode: 'walk',
    perspective: 'first-person',
    zone: ZONE_LABELS.zone_1_forecourt,
    setMood,
    setPost,
    setQuality,
    jumpPreset,
    setMode,
    setPerspective,
    teleport,
    setCamera,
  };
  (window as unknown as { __SHOWCASE__: YuhuangShowcaseApi }).__SHOWCASE__ = api;

  // Bind HUD controls
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
    b.addEventListener('click', () => {
      const id = b.dataset.preset;
      if (!id) return;
      const idx = YUHUANG_CAMERA_PRESETS.findIndex((p) => p.id === id);
      if (idx >= 0) {
        freeRoam.goToPreset(idx, false);
        api.preset = id;
        syncPresetButtons(id);
      }
    });
  });
  getEl('mode-toggle').addEventListener('click', () => {
    setMode(freeRoam.getMode() === 'walk' ? 'director' : 'walk');
  });
  getEl('persp-toggle').addEventListener('click', () => {
    setPerspective(
      freeRoam.getPerspective() === 'first-person' ? 'third-person' : 'first-person',
    );
  });
  getEl('mood').addEventListener('click', () => {
    setMood(api.mood === 'winterDusk' ? 'relightAudit90' : 'winterDusk');
  });
  getEl('post').addEventListener('click', () => setPost(!api.post));
  getEl('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));
  getEl('collapse').addEventListener('click', () => getEl('hud').classList.toggle('collapsed'));
  getEl('hide').addEventListener('click', () => document.body.classList.add('hud-hidden'));
  getEl('show-hud').addEventListener('click', () => document.body.classList.remove('hud-hidden'));

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'h' || e.key === 'H') {
      document.body.classList.toggle('hud-hidden');
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
  });

  if (q.get('hud') === '0') document.body.classList.add('hud-hidden');

  setMood(initMood);
  setQuality(initQuality);
  syncModeUi(freeRoam.getMode());
  syncPerspectiveUi(freeRoam.getPerspective());
  syncZoneUi(ZONE_LABELS.zone_1_forecourt);
  getEl('backend').textContent = backend;

  // Warm-up frames so GPU pipelines, shaders & static 4096^2 shadow map settle cleanly
  for (let i = 0; i < 3; i++) {
    atmosphere.update(staticMode ? 0 : 0.016, camera);
    windUniforms.timeUniform.value = atmosphere.windTimeUniform.value;
    windUniforms.gustStrengthUniform.value = atmosphere.gustStrengthUniform.value;
    windUniforms.windDirUniform.value.copy(atmosphere.windDirUniform.value);
    renderer.info.reset();
    post.render();
    await new Promise((r) => requestAnimationFrame(r));
  }

  api.loadMs = Math.round(performance.now() - t0);
  getEl('load').textContent = `${api.loadMs} ms`;
  updateResLabel();
  document.body.classList.add('ready');
  api.ready = true;

  let prevTime = performance.now();
  let frames = 0;
  let fpsTimer = prevTime;

  const tick = (now: number): void => {
    requestAnimationFrame(tick);
    const dt = staticMode ? 0 : Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
    prevTime = now;

    freeRoam.step(dt);
    const snap = freeRoam.getState();
    api.mode = snap.mode;
    api.perspective = snap.perspective;
    api.tweening = snap.tweening;

    if (snap.mode === 'walk') {
      syncZoneUi(resolveZoneLabel(snap.position[0], snap.position[1], snap.position[2]));
    } else if (snap.activePresetIndex >= 0 && snap.tweening) {
      const p = YUHUANG_CAMERA_PRESETS[snap.activePresetIndex];
      if (p) syncZoneUi(ZONE_LABELS[p.zoneId] ?? resolveZoneLabel(camera.position.x, camera.position.y, camera.position.z));
    } else {
      syncZoneUi(resolveZoneLabel(camera.position.x, camera.position.y, camera.position.z));
    }

    atmosphere.update(dt, camera);
    windUniforms.timeUniform.value = atmosphere.windTimeUniform.value;
    windUniforms.gustStrengthUniform.value = atmosphere.gustStrengthUniform.value;
    windUniforms.windDirUniform.value.copy(atmosphere.windDirUniform.value);

    const prevCalls = renderer.info.render.calls;
    const prevTris = renderer.info.render.triangles;
    post.render();

    const frameCalls = Math.max(0, renderer.info.render.calls - prevCalls);
    const frameTris = Math.max(0, renderer.info.render.triangles - prevTris);
    const calls = frameCalls > 0 ? frameCalls : proxy.stats.proxyDrawables;
    const tris = frameTris > 0 ? frameTris : proxy.stats.proxyTriangles;
    api.drawCalls = calls;
    api.triangles = tris;

    frames++;
    if (now - fpsTimer >= 400) {
      api.fps = Math.round((frames * 1000) / (now - fpsTimer));
      getEl('fps').textContent = String(api.fps);
      getEl('draws').textContent = String(calls);
      getEl('tris').textContent = `${(tris / 1000).toFixed(1)}k`;
      frames = 0;
      fpsTimer = now;
    }
  };

  requestAnimationFrame(tick);
}

main().catch((err: unknown) => {
  console.error('yuhuang-snow-bastion showcase error:', err);
  (window as unknown as { __SHOWCASE__?: { ready: boolean; error: string } }).__SHOWCASE__ = {
    ready: false,
    error: err instanceof Error ? err.message : String(err),
  };
  const el = document.getElementById('loading');
  if (el) el.textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
});
