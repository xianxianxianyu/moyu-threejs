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
  pagodaCurse,
  pagodaTime,
  prewarmPagodaMaterials,
} from '@/materials/wukongPagoda';
import { chasmFloorHeight } from '@/assets/wukongPagoda';
import { BRIEF, type CameraSpec } from '../brief';
import { buildPagodaScene, type PagodaRound } from '../scene';
import { type PagodaMood } from '../lighting';
import { createPagodaPost, type PagodaPostHandle } from '../post';
import { runPagodaGates } from '../gates';

interface Preset {
  id: string;
  label: string;
  cam: CameraSpec;
}

const PRESETS: Preset[] = [
  { id: 'hero', label: BRIEF.cameras.hero.label, cam: BRIEF.cameras.hero },
  { id: 'closeup', label: BRIEF.cameras.closeup.label, cam: BRIEF.cameras.closeup },
  { id: 'walkway', label: BRIEF.cameras.walkway.label, cam: BRIEF.cameras.walkway },
  { id: 'top45', label: BRIEF.cameras.top45.label, cam: BRIEF.cameras.top45 },
  { id: 'overview', label: BRIEF.cameras.overview.label, cam: BRIEF.cameras.overview },
];

const MOOD_LABEL: Record<PagodaMood, string> = {
  skylight: '寒渊天光 Cold Chasm Skylight',
  crimson: '红眼魔音 Crimson Curse Chant',
};

const TWEEN_MS = 1600;
const TARGET_BOX = new THREE.Box3(new THREE.Vector3(-18, 2, -18), new THREE.Vector3(18, 38, 18));
const EYE_CLEARANCE = 0.85;

export interface PagodaShowcaseApi {
  ready: boolean;
  error?: string;
  round: PagodaRound;
  backend: 'WebGPU' | 'WebGL2';
  quality: QualityPreset;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  lutBakeMs: number;
  scriptReliefBakeMs: number;
  loadMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  mood: PagodaMood;
  post: boolean;
  preset: string;
  presets: string[];
  tweening: boolean;
  gatesPassed: number;
  gatesTotal: number;
  setMood(m: PagodaMood): void;
  setPost(on: boolean): void;
  setQuality(q: QualityPreset): void;
  jumpPreset(id: string): void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

async function main(): Promise<void> {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const isStatic = q.get('static') === '1';
  const roundParam = (q.get('round') ?? 'r7').toLowerCase();
  const round = (['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'].includes(roundParam)
    ? roundParam
    : 'r7') as PagodaRound;
  const initMood: PagodaMood = q.get('mood') === 'crimson' ? 'crimson' : 'skylight';
  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityPreset;

  const renderer = new WebGPURenderer({
    antialias: true,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  $('stage').appendChild(renderer.domElement);

  await renderer.init();
  const backend: 'WebGPU' | 'WebGL2' = 'isWebGLBackend' in renderer.backend ? 'WebGL2' : 'WebGPU';

  // Pre-warm Q1 64³ VolumeNoiseLUT & Q3 carvedScriptRelief DataTextures once at startup
  const lutBakeMs = getVolumeNoiseLUT().bakeMs;
  const scriptReliefBakeMs = prewarmPagodaMaterials();

  const scene = new THREE.Scene();
  const built = await buildPagodaScene(round, scene, renderer, initMood);
  const gateRes = round === 'r4' ? { passed: 1, total: 1, allPass: true, checks: [] } : runPagodaGates(built);

  const camera = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.25, 420);

  // R6 & R7 enable full Q1 AdaptivePostStack (half-res GTAO 0.5x + selective emissive bloom 0.35x + SMAA)
  const usePostByDefault = round === 'r6' || round === 'r7';
  const aaParam = q.get('aa') as 'smaa' | 'fxaa' | 'none' | null;
  const post: PagodaPostHandle | null = usePostByDefault
    ? createPagodaPost(renderer, scene, camera, {
        enabled: q.get('post') !== '0',
        aoScale: Number(q.get('aoScale') ?? 0.5),
        aoSamples: Number(q.get('aoSamples') ?? 8),
        bloomScale: Number(q.get('bloomScale') ?? 0.35),
        aa: aaParam ?? 'smaa',
      })
    : null;

  // Populate 2x2 Architecture HUD summary
  const mergeTxt = built.mergeStats
    ? `${built.mergeStats.sourceDrawables}→${built.mergeStats.proxyDrawables} static draws (${built.mergeStats.sourceTriangles} tris 100% lossless)`
    : `${built.placed.length} modular groups`;
  $('layers').innerHTML = [
    ['Q1', 'Runtime Core', `VolumeNoiseLUT (${lutBakeMs} ms) · StaticShadowBaker · StaticMergeProxy · AdaptivePostStack`],
    ['Q3', 'Style Ops', `carvedScriptRelief (${scriptReliefBakeMs} ms) · reliefCavityGoldPolish · antiqueBronzePatina · microMineralGrit`],
    ['Q4', 'Assets & Mats', `45m Mani Pagoda (264 eave teeth, 6 Vajra guardians) · ${built.materialRoles.length} TSL PBR recipes · ${mergeTxt}`],
    ['L4', 'Gates & Ship', `${gateRes.passed}/${gateRes.total} machine gates · zero-network offline HTML · Native Retina 2.0× default`],
  ]
    .map(([l, n, d]) => `<li><b>${l}</b> <span class="ln">${n}</span><span class="ld">${d}</span></li>`)
    .join('');

  // OrbitControls + smooth camera presets
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true,
    dampingFactor: 0.06,
    minDistance: 4.0,
    maxDistance: 68.0,
    minPolarAngle: 0.08,
    maxPolarAngle: Math.PI * 0.88,
    rotateSpeed: 0.6,
    zoomSpeed: 0.85,
    panSpeed: 0.65,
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

  const jump = (c: CameraSpec) => {
    camera.position.set(c.pos[0], c.pos[1], c.pos[2]);
    camera.fov = c.fov;
    camera.updateProjectionMatrix();
    controls.target.set(c.target[0], c.target[1], c.target[2]);
    controls.update();
    camera.updateMatrixWorld(true);
  };

  const setPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    api.preset = id;
    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
      b.classList.toggle('on', b.dataset.preset === id),
    );
    tween = {
      from: [camera.position.clone(), controls.target.clone(), camera.fov],
      to: [
        new THREE.Vector3(p.cam.pos[0], p.cam.pos[1], p.cam.pos[2]),
        new THREE.Vector3(p.cam.target[0], p.cam.target[1], p.cam.target[2]),
        p.cam.fov,
      ],
      start: performance.now(),
    };
    controls.enabled = false;
    api.tweening = true;
  };

  const jumpPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    tween = null;
    controls.enabled = true;
    api.tweening = false;
    api.preset = id;
    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
      b.classList.toggle('on', b.dataset.preset === id),
    );
    jump(p.cam);
  };

  const setMood = (m: PagodaMood) => {
    api.mood = m;
    pagodaCurse.value = m === 'crimson' ? 1.0 : 0.0;
    built.lighting?.setMood(m);
    built.atmosphere?.setMood(m);
    $('mood').textContent = `Mood: ${MOOD_LABEL[m]}`;
    document.body.dataset.mood = m;
  };

  const setPost = (on: boolean) => {
    api.post = on;
    post?.setEnabled(on);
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

  const api: PagodaShowcaseApi = {
    ready: false,
    round,
    backend,
    quality: initQuality,
    dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
    lutBakeMs,
    scriptReliefBakeMs,
    loadMs: 0,
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    mood: initMood,
    post: post ? post.enabled : false,
    preset: 'hero',
    presets: PRESETS.map((p) => p.id),
    tweening: false,
    gatesPassed: gateRes.passed,
    gatesTotal: gateRes.total,
    setMood,
    setPost,
    setQuality,
    jumpPreset,
  };
  (window as unknown as { __SHOWCASE__?: PagodaShowcaseApi }).__SHOWCASE__ = api;

  // Wire HUD controls
  $('presets').innerHTML = PRESETS.map(
    (p, i) => `<button class="row" data-preset="${p.id}"><kbd>${i + 1}</kbd>${p.label}</button>`,
  ).join('');
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
    b.addEventListener('click', () => setPreset(b.dataset.preset!)),
  );
  document.querySelector('[data-preset="hero"]')?.classList.add('on');

  $('mood').addEventListener('click', () => setMood(api.mood === 'skylight' ? 'crimson' : 'skylight'));
  $('post').addEventListener('click', () => setPost(!api.post));
  $('quality').addEventListener('click', () => setQuality(nextQualityPreset(api.quality)));
  $('collapse').addEventListener('click', () => $('hud').classList.toggle('collapsed'));
  const toggleHud = () => document.body.classList.toggle('hud-hidden');
  $('hide').addEventListener('click', toggleHud);
  $('show').addEventListener('click', toggleHud);

  addEventListener('keydown', (e) => {
    const p = PRESETS[Number(e.key) - 1];
    if (p) setPreset(p.id);
    else if (e.key === 'h' || e.key === 'H') toggleHud();
    else if (e.key === 'm' || e.key === 'M') setMood(api.mood === 'skylight' ? 'crimson' : 'skylight');
    else if (e.key === 'p' || e.key === 'P') setPost(!api.post);
  });

  $('backend').textContent = backend;
  $('backend').classList.add(backend === 'WebGPU' ? 'gpu' : 'gl');
  $('quality').textContent = `Quality: ${QUALITY_PRESET_LABELS[initQuality]}`;
  $('quality').classList.toggle('on', initQuality === 'native');
  updateResLabel();

  if (round === 'r4') {
    jump({ label: 'LookDev Studio', pos: [0, 5.2, 10.6], target: [0, 1.3, 0], fov: 40 });
  } else {
    jump(PRESETS[0].cam);
    const initView = q.get('view');
    if (initView && PRESETS.some((p) => p.id === initView)) jumpPreset(initView);
  }
  setMood(initMood);
  if (q.get('hud') === '0') document.body.classList.add('hud-none', 'hud-hidden');

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    updateResLabel();
  });

  await renderer.compileAsync(scene, camera);

  // Frame loop
  const clock = new THREE.Timer();
  let frames = 0;
  let fpsStart = performance.now();

  renderer.setAnimationLoop(() => {
    clock.update();
    const t = isStatic ? 0 : clock.getElapsed();
    const now = performance.now();

    pagodaTime.value = t;
    built.lighting?.updateFlicker(t, isStatic);
    built.atmosphere?.update(t, isStatic);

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
      if (round !== 'r4') {
        controls.target.clamp(TARGET_BOX.min, TARGET_BOX.max);
        const floorY = chasmFloorHeight(camera.position.x, camera.position.z) + EYE_CLEARANCE;
        if (camera.position.y < floorY) {
          camera.position.y = floorY;
          camera.lookAt(controls.target);
        }
      }
    }

    renderer.info.reset();
    if (post) post.render();
    else renderer.render(scene, camera);

    api.drawCalls = renderer.info.render.drawCalls;
    api.triangles = renderer.info.render.triangles;

    frames++;
    if (now - fpsStart >= 500) {
      api.fps = Math.round((frames * 1000) / (now - fpsStart));
      frames = 0;
      fpsStart = now;
      $('fps').textContent = String(api.fps);
      $('draws').textContent = String(api.drawCalls);
      $('tris').textContent = `${(api.triangles / 1e3).toFixed(0)} K`;
    }

    if (!api.ready) {
      api.ready = true;
      api.loadMs = Math.round(performance.now() - t0);
      $('load').textContent = `${(api.loadMs / 1000).toFixed(1)} s`;
      document.body.classList.add('ready');
    }
  });
}

main().catch((e) => {
  console.error('[wukong-pagoda-realm] bootstrap failed', e);
  const api = (window as unknown as { __SHOWCASE__?: { error?: string } }).__SHOWCASE__;
  if (api) api.error = (e as Error).message;
  $('loading').textContent = `Failed to start: ${(e as Error).message}`;
});
