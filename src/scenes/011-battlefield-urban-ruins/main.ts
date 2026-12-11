import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { getVolumeNoiseLUT } from '@/runtime';
import { BATTLEFIELD_TIME } from '@/materials/battlefield11r/recipes';
import { BRIEF, type CameraSpec } from './brief';
import { applyClayOverride, buildScene, integrateMaterials, type RoundId } from './scene';
import { setupLighting, type BattlefieldMood } from './lighting';
import { createAtmosphere } from './atmosphere';
import { createBattlefieldPost } from './post';
import { buildBattlefieldProxy } from './optimize';
import { renderLookdevLab } from './lookdev';
import { runGates } from './gates';

interface HarnessState {
  ready: boolean;
  error?: string;
  round: string;
  view: string;
  backend: 'WebGPU' | 'WebGL2';
  lutBakeMs: number;
  drawCalls: number;
  triangles: number;
  gates?: unknown;
  lookdev?: unknown;
  proxy?: unknown;
}

declare global {
  interface Window {
    __BATTLEFIELD011__?: HarnessState;
  }
}

async function main(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const round = (q.get('round') ?? 'r7') as RoundId;
  const view = q.get('view') ?? 'hero';
  const forceWebGL = q.get('backend') === 'webgl';

  const renderer = new WebGPURenderer({ antialias: true, forceWebGL });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.appendChild(renderer.domElement);
  await renderer.init();

  const backend: 'WebGPU' | 'WebGL2' =
    'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';

  const lutBakeMs = getVolumeNoiseLUT().bakeMs;

  if (round === 'r4' || view === 'lookdev') {
    const ld = await renderLookdevLab(renderer, innerWidth, innerHeight);
    window.__BATTLEFIELD011__ = {
      ready: true,
      round: 'r4',
      view: 'lookdev',
      backend,
      lutBakeMs,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      lookdev: ld,
    };
    return;
  }

  const mood: BattlefieldMood = view === 'hero-dusk' ? 'duskFirestorm' : 'daylightDustSiege';
  const scene = new THREE.Scene();
  const built = buildScene(round);
  scene.add(built.root);

  let normalWritesMax = 0;
  if (round === 'r3') {
    applyClayOverride(built);
  } else if (round === 'r5' || round === 'r6' || round === 'r7') {
    const matStats = integrateMaterials(built);
    normalWritesMax = matStats.normalWritesMax;
  }

  const rig = await setupLighting(scene, renderer, built, mood);
  if (round === 'r1' || round === 'r2') {
    scene.fog = null;
    scene.background = new THREE.Color('#7c8692');
  } else if (round === 'r3') {
    scene.fog = null;
    scene.background = new THREE.Color('#8e897f');
  } else if (round === 'r5') {
    scene.background = new THREE.Color('#b6a892');
  }

  let atmo: ReturnType<typeof createAtmosphere> | null = null;
  if (round === 'r6' || round === 'r7') {
    atmo = createAtmosphere(scene, mood);
    // Deterministic crisp smoke/flame phase for clean round comparison
    BATTLEFIELD_TIME.value = 3.2;
    atmo.update(3.2);
    rig.updateFireFlicker(3.2);
  }

  let proxyStats: ReturnType<typeof buildBattlefieldProxy>['stats'] | undefined;
  if (round === 'r7') {
    const proxy = buildBattlefieldProxy(built.root);
    proxyStats = proxy.stats;
    built.root.visible = false;
    scene.add(proxy.root);
  }

  const camKey = (view === 'hero-nopost' || view === 'hero-dusk' ? 'hero' : view) as keyof typeof BRIEF.cameras;
  const camSpec: CameraSpec = BRIEF.cameras[camKey] ?? BRIEF.cameras.hero;
  const camera = new THREE.PerspectiveCamera(camSpec.fov, innerWidth / innerHeight, 0.15, 700);
  camera.position.set(...camSpec.pos);
  camera.lookAt(...camSpec.target);
  camera.updateMatrixWorld(true);

  const usePost = (round === 'r6' || round === 'r7') && view !== 'hero-nopost';
  const post = usePost ? createBattlefieldPost(renderer, scene, camera, { enabled: true }) : null;

  const gates = runGates(built, camera, { round, proxyStats, normalWritesMax });

  // Render 3 warm-up frames so static shadows & MRT pipelines settle cleanly
  for (let i = 0; i < 3; i++) {
    renderer.info.reset();
    if (post) post.render();
    else renderer.render(scene, camera);
    await new Promise((r) => requestAnimationFrame(r));
  }

  window.__BATTLEFIELD011__ = {
    ready: true,
    round,
    view,
    backend,
    lutBakeMs,
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    gates,
    proxy: proxyStats,
  };
}

main().catch((err) => {
  console.error('battlefield011 harness error:', err);
  window.__BATTLEFIELD011__ = {
    ready: false,
    error: String(err),
    round: 'error',
    view: 'error',
    backend: 'WebGPU',
    lutBakeMs: 0,
    drawCalls: 0,
    triangles: 0,
  };
});
