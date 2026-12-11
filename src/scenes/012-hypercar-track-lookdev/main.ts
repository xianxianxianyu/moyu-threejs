import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { getVolumeNoiseLUT } from '@/runtime';
import {
  getAutomotiveFlakeTextures,
  getBrakeRotorTextures,
  getCarbonFiberWeaveTextures,
  getRubberTreadTextures,
  type PaintSwatchId,
} from '@/styles/photoreal-cinematic/ops';
import { getGrittyMicroTextures } from '@/styles/photoreal-gritty/ops';
import type { HypercarStyleMode } from '@/materials/hypercar12r/styleSwitcher';
import { BRIEF, type CameraSpec } from './brief';
import { buildHypercarScene, type SceneRound } from './scene';
import { setupHypercarLighting } from './lighting';
import { createTrackReflector } from './reflector';
import { createHypercarPost } from './post';
import { buildCircuitProxy } from './optimize';
import { buildLookdevStudio } from './lookdev';
import { runHypercarGates } from './gates';

interface HarnessState {
  ready: boolean;
  error?: string;
  round: string;
  view: string;
  style: string;
  backend: 'WebGPU' | 'WebGL2';
  gates?: ReturnType<typeof runHypercarGates>;
  carTriangles?: number;
  proxyStats?: unknown;
}

declare global {
  interface Window {
    __HYPERCAR012__?: HarnessState;
  }
}

async function main(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const round = (q.get('round') ?? 'r7') as SceneRound | 'r4';
  const view = q.get('view') ?? 'hero';
  const style = (q.get('style') ?? 'wetNeon') as HypercarStyleMode;
  const swatch = (q.get('swatch') ?? 'rossoCorsa') as PaintSwatchId;
  const vehicle = (q.get('car') === 'gt01' ? 'gt01' : 'ferrari') as 'ferrari' | 'gt01';
  const noPost = view === 'hero-nopost' || q.get('nopost') === '1';

  const renderer = new WebGPURenderer({
    antialias: true,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('stage')!.appendChild(renderer.domElement);
  await renderer.init();

  const backend: 'WebGPU' | 'WebGL2' =
    'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';

  // Pre-warm Q1 64^3 VolumeNoiseLUT + Q3 startup-baked micro-textures
  getVolumeNoiseLUT();
  getAutomotiveFlakeTextures();
  getCarbonFiberWeaveTextures();
  getBrakeRotorTextures();
  getRubberTreadTextures();
  getGrittyMicroTextures();

  const scene = new THREE.Scene();

  if (round === 'r4' || view === 'lookdev') {
    const ld = await buildLookdevStudio(scene, renderer);
    ld.camera.aspect = innerWidth / innerHeight;
    ld.camera.updateProjectionMatrix();
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      renderer.render(scene, ld.camera);
    }
    window.__HYPERCAR012__ = {
      ready: true,
      round: 'r4',
      view: 'lookdev',
      style: 'wetNeon',
      backend,
    };
    return;
  }

  const camMap: Record<string, CameraSpec> = {
    hero: BRIEF.cameras.hero,
    'hero-nopost': BRIEF.cameras.hero,
    rear: { label: 'Rear 3/4 Aero & Diffuser', pos: [-3.95, 1.38, 4.35], target: [0.0, 0.56, 0.15], fov: 38 },
    chase: BRIEF.cameras.chase,
    wheel: BRIEF.cameras.wheel,
    closeup: BRIEF.cameras.wheel,
    hood: BRIEF.cameras.hood,
    overview: BRIEF.cameras.overview,
  };
  const camSpec = camMap[view] ?? BRIEF.cameras.hero;
  const camera = new THREE.PerspectiveCamera(camSpec.fov, innerWidth / innerHeight, 0.08, 1200);
  camera.position.set(...camSpec.pos);
  camera.lookAt(...camSpec.target);
  camera.updateMatrixWorld(true);

  const useReflector = round === 'r5' || round === 'r6' || round === 'r7';
  const reflector = useReflector ? createTrackReflector(camera, { dirtyCache: false }) : null;

  const built = await buildHypercarScene({
    round,
    style,
    swatch,
    vehicle,
    reflectionSource: reflector?.source ?? null,
  });

  // Slight charismatic front-wheel steer turn on wheel macro & hero shots so the front tread + rotor angle pop!
  if (view === 'wheel' || view === 'closeup') {
    built.car.updateKinematics({
      steerAngle: -0.22,
      wheelSpinRad: 0.35,
      pitchRad: 0,
      rollRad: 0,
      heaveMeters: 0,
    });
  } else if (view === 'hero' || view === 'hero-nopost') {
    built.car.updateKinematics({
      steerAngle: -0.14,
      wheelSpinRad: 0.15,
      pitchRad: 0,
      rollRad: 0,
      heaveMeters: 0,
    });
  }

  scene.add(built.car.root);
  scene.add(built.circuit.root);
  scene.add(built.dressingGroup);

  const rig = await setupHypercarLighting(scene, renderer, style);
  built.switcher.setSunDirection(rig.getSunDirection());

  const proxy = round === 'r7' ? buildCircuitProxy(built.circuit.root) : null;
  if (proxy) {
    built.circuit.root.visible = false;
    scene.add(proxy.root);
  }

  if (reflector) {
    reflector.collectReceivers(proxy ? proxy.root : built.circuit.root);
  }

  const usePost = (round === 'r6' || round === 'r7') && !noPost;
  const post = usePost ? createHypercarPost(renderer, scene, camera, { enabled: true }) : null;

  for (let i = 0; i < 4; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    if (reflector) reflector.update(renderer, scene, camera);
    if (post) post.render();
    else renderer.render(scene, camera);
  }

  const gates = runHypercarGates(built, { reflector, proxy });
  window.__HYPERCAR012__ = {
    ready: true,
    round,
    view,
    style,
    backend,
    gates,
    carTriangles: built.car.triangleCount,
    proxyStats: proxy?.stats,
  };
}

main().catch((err) => {
  console.error(err);
  window.__HYPERCAR012__ = {
    ready: false,
    error: String(err),
    round: 'error',
    view: 'error',
    style: 'error',
    backend: 'WebGPU',
  };
});
