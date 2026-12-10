import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { getVolumeNoiseLUT } from '@/runtime';
import brief from './brief.json';
import { buildWhiteboxScene } from './whitebox';
import { buildTigerScene, type CameraSpec, type Round } from './layout';
import { applyNeutralClayOverride, setupTigerLighting, type TigerMood } from './lighting';
import { BloodPoolReflector } from './reflector';
import { integrateTigerMaterials, type IntegrationStats } from './integrate';
import { createTigerDressing, type DressingStats } from './dressing';
import { createTigerAtmosphere } from './atmosphere';
import { createTigerPost } from './post';
import { optimizeTigerScene } from './optimize';
import { buildTigerLookdevScene } from './lookdev';
import { runTigerGates, type GateReport } from './gates';
import { tigerTime } from '../../materials/wukongTiger';

declare global {
  interface Window {
    __TIGER_STATE__?: {
      ready: boolean;
      error?: string;
      round: string;
      view: string;
      mood: string;
      backend: 'WebGPU' | 'WebGL2';
      lutBakeMs: number;
      drawCalls: number;
      triangles: number;
      gates?: GateReport;
      lookdev?: { recipesTested: number; normalOverwriteViolations: number; lutBacked: boolean };
    };
  }
}

async function main(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const round = (q.get('round') ?? 'r7') as Round;
  const view = (q.get('view') ?? 'hero') as keyof typeof brief.cameras;
  const mood = ((q.get('mood') ?? 'noon') === 'dusk' ? 'dusk' : 'noon') as TigerMood;
  const forceWebGL = q.get('backend') === 'webgl';
  const postOff = q.get('post') === '0';

  const renderer = new WebGPURenderer({ antialias: true, forceWebGL });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  document.body.appendChild(renderer.domElement);
  await renderer.init();

  const backend: 'WebGPU' | 'WebGL2' = 'isWebGLBackend' in renderer.backend ? 'WebGL2' : 'WebGPU';
  const lutBakeMs = getVolumeNoiseLUT().bakeMs;
  const scene = new THREE.Scene();

  // R4 Isolated Material LookDev Studio
  if (round === 'r4') {
    const { camera, stats } = await buildTigerLookdevScene(scene, renderer);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    await renderer.compileAsync(scene, camera);
    renderer.info.reset();
    renderer.render(scene, camera);
    window.__TIGER_STATE__ = {
      ready: true,
      round,
      view: 'lookdev',
      mood,
      backend,
      lutBakeMs,
      drawCalls: renderer.info.render.drawCalls,
      triangles: renderer.info.render.triangles,
      lookdev: stats,
    };
    return;
  }

  const camSpec: CameraSpec = (brief.cameras[view] ?? brief.cameras.hero) as CameraSpec;
  const camera = new THREE.PerspectiveCamera(camSpec.fov, innerWidth / innerHeight, 0.15, 2500);
  camera.position.set(...camSpec.pos);
  camera.lookAt(...camSpec.target);
  camera.updateMatrixWorld(true);

  tigerTime.value = 0;

  let root: THREE.Group;
  let placed: THREE.Object3D[];
  let integration: IntegrationStats | undefined;
  let reflector: BloodPoolReflector | undefined;
  let dressingStats: DressingStats | undefined;
  let proxyStats: ReturnType<typeof optimizeTigerScene>['stats'] | undefined;
  let post: ReturnType<typeof createTigerPost> | undefined;

  if (round === 'r1') {
    const wb = buildWhiteboxScene();
    root = wb.root;
    placed = wb.placed;
    scene.add(root);
    await setupTigerLighting('r1', scene, renderer, null, mood);
  } else {
    const built = buildTigerScene();
    root = built.root;
    placed = built.placed;
    scene.add(root);

    await setupTigerLighting(round, scene, renderer, built, mood);

    if (round === 'r3') {
      applyNeutralClayOverride(root);
    }

    if (round === 'r5' || round === 'r6' || round === 'r7') {
      reflector = new BloodPoolReflector(camera, {
        planeY: 0.0,
        resolutionScale: 0.5,
        dirtyCache: false,
      });
      integration = integrateTigerMaterials(built, reflector.source);
    }

    if (round === 'r6' || round === 'r7') {
      const dressing = createTigerDressing(built);
      scene.add(dressing.group);
      dressingStats = dressing.stats;
      createTigerAtmosphere(scene, built.altarAnchor, mood);
      post = createTigerPost(renderer, scene, camera, { enabled: !postOff });
    }

    if (round === 'r7') {
      const opt = optimizeTigerScene(scene, root);
      proxyStats = opt.stats;
      reflector?.collectReceivers(opt.proxyGroup);
    } else if (reflector) {
      reflector.collectReceivers(root);
    }
  }

  await renderer.compileAsync(scene, camera);

  // Render two warm frames (shadow map + planar reflection + post) for deterministic capture
  for (let i = 0; i < 2; i++) {
    reflector?.update(renderer, scene, camera);
    renderer.info.reset();
    if (post) post.render();
    else renderer.render(scene, camera);
  }

  const gates = runTigerGates({
    round,
    root,
    placed,
    camera,
    integration,
    reflectorStats: reflector?.stats,
    dressingStats,
    proxyStats,
  });

  window.__TIGER_STATE__ = {
    ready: true,
    round,
    view,
    mood,
    backend,
    lutBakeMs,
    drawCalls: renderer.info.render.drawCalls,
    triangles: renderer.info.render.triangles,
    gates,
  };
}

main().catch((err) => {
  console.error(err);
  window.__TIGER_STATE__ = {
    ready: true,
    error: String(err),
    round: 'err',
    view: 'err',
    mood: 'err',
    backend: 'WebGPU',
    lutBakeMs: 0,
    drawCalls: 0,
    triangles: 0,
  };
});
