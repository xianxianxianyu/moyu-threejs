import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { getVolumeNoiseLUT, type StaticMergeProxyStats } from '@/runtime';
import { atLeast, BRIEF, type Round, type ViewName } from './brief';
import { applyClayOverride, buildScene, integrateMaterials } from './scene';
import { setupLighting, type ThunderclapMood } from './lighting';
import { createAtmosphere } from './atmosphere';
import { createThunderclapPost } from './post';
import { buildThunderclapProxy } from './optimize';
import { buildLookdevStudio, type LookdevSummary } from './lookdev';
import { runGates, type ThunderclapGateReport } from './gates';

export type CaptureView = ViewName | 'hero-nopost' | 'hero-dawn' | 'lookdev';

export interface Thunderclap007State {
  ready: boolean;
  error?: string;
  round: Round;
  view: CaptureView;
  backend: string;
  size: [number, number];
  lutBakeMs: number;
  lookdev?: LookdevSummary;
  gates?: ThunderclapGateReport;
  proxy?: StaticMergeProxyStats;
  info?: { drawCalls: number; triangles: number };
}

declare global {
  interface Window {
    __THUNDERCLAP007__?: Thunderclap007State;
  }
}

function makeCamera(view: ViewName, W: number, H: number): THREE.PerspectiveCamera {
  const c = BRIEF.cameras[view];
  const cam = new THREE.PerspectiveCamera(c.fov, W / H, 0.2, 1200);
  cam.position.set(...c.pos);
  cam.lookAt(...c.target);
  cam.updateMatrixWorld(true);
  return cam;
}

async function boot(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const round = (q.get('round') ?? 'r7') as Round;
  const view = (q.get('view') ?? (round === 'r4' ? 'lookdev' : 'hero')) as CaptureView;
  const isLookdev = round === 'r4' || view === 'lookdev';
  const [W, H] = isLookdev ? [1920, 1200] : [1280, 720];

  const state: Thunderclap007State = {
    ready: false,
    round,
    view,
    backend: 'pending',
    size: [W, H],
    lutBakeMs: 0,
  };
  window.__THUNDERCLAP007__ = state;

  const renderer = new WebGPURenderer({
    antialias: true,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.appendChild(renderer.domElement);
  await renderer.init();
  renderer.info.autoReset = false;

  state.backend =
    'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';
  state.lutBakeMs = getVolumeNoiseLUT().bakeMs;

  if (isLookdev) {
    const ld = buildLookdevStudio(renderer, W, H);
    document.body.appendChild(ld.overlay);
    state.lookdev = ld.summary;
    await renderer.compileAsync(ld.scene, ld.camera);
    renderer.info.reset();
    renderer.render(ld.scene, ld.camera);
    state.info = { drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles };
    state.ready = true;
    return;
  }

  const mood: ThunderclapMood = view === 'hero-dawn' ? 'alpineDawn' : 'overcastSnow';
  const camKey: ViewName = view === 'hero-nopost' || view === 'hero-dawn' ? 'hero' : (view as ViewName);
  const camera = makeCamera(camKey, W, H);

  const scene = new THREE.Scene();
  const built = buildScene(round);
  scene.add(built.root);

  let recipeStats: { meshCount: number; recipeCount: number; normalWriteViolations: number } | undefined;
  if (round === 'r3') {
    applyClayOverride(built.root);
  } else if (atLeast(round, 5)) {
    recipeStats = integrateMaterials(built);
  }

  // Lighting: R1/R2 simple neutral preview light; R3+ full alpine sky + PMREM + StaticShadowBaker
  if (atLeast(round, 3)) {
    await setupLighting(scene, renderer, built, mood);
  } else {
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.05;
    scene.background = new THREE.Color('#c8d5e4');
    const d = new THREE.DirectionalLight('#ffffff', 2.4);
    d.position.set(-40, 55, 45);
    scene.add(d, new THREE.HemisphereLight('#d6e4f2', '#525c68', 1.1));
  }

  // R6+ Atmosphere & Micro-Dressing
  if (atLeast(round, 6)) {
    createAtmosphere(scene, mood);
  }

  // R7 Lossless StaticMergeProxy
  let proxyStats: StaticMergeProxyStats | undefined;
  if (round === 'r7') {
    const proxy = buildThunderclapProxy(built.root);
    proxyStats = proxy.stats;
    state.proxy = proxyStats;
    built.root.visible = false;
    scene.add(proxy.root);
  }

  // Run machine gates on Hero camera against untouched source scene graph
  if (camKey === 'hero') {
    state.gates = runGates(round, built, camera, { recipeStats, proxyStats });
  }

  const usePost = atLeast(round, 6) && view !== 'hero-nopost';
  const post = usePost ? createThunderclapPost(renderer, scene, camera, { enabled: true }) : null;

  await renderer.compileAsync(scene, camera);

  // Render 2 warm-up frames so static shadow map & GTAO settle cleanly
  for (let f = 0; f < 2; f++) {
    renderer.info.reset();
    if (post) post.render();
    else renderer.render(scene, camera);
  }
  state.info = { drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles };
  state.ready = true;
}

boot().catch((err) => {
  console.error('[007-wukong-thunderclap-snow] boot failed', err);
  if (window.__THUNDERCLAP007__) {
    window.__THUNDERCLAP007__.error = String(err);
  }
});
