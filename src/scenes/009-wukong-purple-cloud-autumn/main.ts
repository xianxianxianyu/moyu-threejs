import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { getVolumeNoiseLUT } from '@/runtime';
import { purpleCloudWindTime } from '@/materials/wukongPurpleCloud/recipes';
import { getAutumnSprigAtlas } from '@/styles/photoreal-ornate/ops/autumnSubsurfaceFoliage';
import { BRIEF, assemblePurpleCloudRuntime, type CameraSpec, type Round } from './scene';
import { buildLookdevStudio } from './lookdev';
import { createPurpleCloudPost } from './post';
import { runPurpleCloudGates } from './gates';
import type { PurpleCloudMood } from './atmosphere';

interface RunnerState {
  ready: boolean;
  error?: string;
  backend: 'WebGPU' | 'WebGL2';
  round: string;
  cam: string;
  mood: string;
  post: boolean;
  lutBakeMs: number;
  sprigBakeMs: number;
  drawCalls: number;
  triangles: number;
  reflectorReceiverDraws: number;
  gates?: ReturnType<typeof runPurpleCloudGates>;
  lookdev?: unknown;
}

declare global {
  interface Window {
    __RUNNER__?: RunnerState;
  }
}

async function main() {
  const q = new URLSearchParams(location.search);
  const round = (q.get('round') ?? 'r7') as Round | 'r4';
  const camId = q.get('cam') ?? 'hero';
  const mood = (q.get('mood') === 'crimsonDusk' ? 'crimsonDusk' : 'goldenSun') as PurpleCloudMood;
  const forceWebGL = q.get('backend') === 'webgl';
  const nopost = q.get('nopost') === '1';

  const renderer = new WebGPURenderer({ antialias: true, forceWebGL });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  document.body.appendChild(renderer.domElement);
  await renderer.init();
  const backend = 'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';

  const lutBakeMs = getVolumeNoiseLUT().bakeMs;
  const sprigBakeMs = getAutumnSprigAtlas().bakeMs;
  purpleCloudWindTime.value = 0.0;

  if (round === 'r4') {
    const studio = await buildLookdevStudio(renderer);
    studio.camera.aspect = innerWidth / innerHeight;
    studio.camera.updateProjectionMatrix();
    renderer.info.reset();
    renderer.render(studio.scene, studio.camera);
    window.__RUNNER__ = {
      ready: true,
      backend,
      round,
      cam: 'lookdev',
      mood,
      post: false,
      lutBakeMs,
      sprigBakeMs,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      reflectorReceiverDraws: 0,
      lookdev: studio.results,
    };
    return;
  }

  const cams = BRIEF.cameras as unknown as Record<string, CameraSpec>;
  const camSpec = cams[camId] ?? cams.hero;
  const camera = new THREE.PerspectiveCamera(camSpec.fov, innerWidth / innerHeight, 0.1, 2500);
  camera.position.set(...camSpec.pos);
  camera.lookAt(...camSpec.target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);

  const rt = await assemblePurpleCloudRuntime(round, renderer, camera, mood);
  const usePost = (round === 'r6' || round === 'r7') && !nopost;
  const post = usePost ? createPurpleCloudPost(renderer, rt.scene, camera, { enabled: true }) : null;

  // Deterministic render pass (warm up shadows + reflector + post)
  if (rt.reflector) {
    rt.reflector.invalidate();
    rt.reflector.update(renderer, rt.scene, camera);
  }
  const renderOnce = () => {
    renderer.info.reset();
    if (rt.reflector) rt.reflector.update(renderer, rt.scene, camera);
    if (post) post.render();
    else renderer.render(rt.scene, camera);
  };
  renderOnce();
  await new Promise((r) => requestAnimationFrame(r));
  renderOnce();

  const gates = runPurpleCloudGates(round, rt.built, camera);
  window.__RUNNER__ = {
    ready: true,
    backend,
    round,
    cam: camId,
    mood,
    post: usePost,
    lutBakeMs,
    sprigBakeMs,
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    reflectorReceiverDraws: rt.reflector?.stats.receiverDrawsInPass ?? 0,
    gates,
  };
}

main().catch((err) => {
  console.error(err);
  window.__RUNNER__ = {
    ready: false,
    error: err instanceof Error ? err.message : String(err),
    backend: 'WebGPU',
    round: 'err',
    cam: 'err',
    mood: 'err',
    post: false,
    lutBakeMs: 0,
    sprigBakeMs: 0,
    drawCalls: 0,
    triangles: 0,
    reflectorReceiverDraws: 0,
  };
});
