import * as THREE from 'three/webgpu';
import ds from '@/design-system/anime-6r.json';
import { MaterialLibrary } from '@/assets/anime6r/materials';
import type { Mode } from '@/assets/anime6r/materials';
import { buildWorld, brief } from './layout';
import type { Round } from './layout';
import { neutralRig, coastalAfternoonRig } from './lighting';
import type { RigInfo } from './lighting';
import { runGates } from './gates';
import type { GateReport } from './gates';

export type View = 'hero' | 'top45' | 'closeup' | 'lookdev';

export interface Anime006State {
  ready: boolean;
  error?: string;
  round: Round;
  view: View;
  backend: string;
  size: [number, number];
  rig?: RigInfo;
  gates?: GateReport;
  info?: Record<string, number>;
  infoSteady?: Record<string, number>;
  timingsMs?: Record<string, number>;
}

declare global {
  interface Window {
    __ANIME006__?: Anime006State;
  }
}

export type LookdevFactory = (
  renderer: THREE.WebGPURenderer,
  W: number,
  H: number,
) => {
  scene: THREE.Scene;
  camera: THREE.Camera;
  overlay: HTMLElement;
  summary: {
    recipes: number;
    lutBacked: number;
    normalWriteViolations: number;
    lintErrors: { slot?: string; recipe: string; message: string }[];
    roughnessUniformCount: number;
    cells: number;
  };
};

let lookdevFactory: LookdevFactory | null = null;
export function registerLookdevFactory(fn: LookdevFactory): void {
  lookdevFactory = fn;
}

function makeCamera(view: 'hero' | 'top45' | 'closeup', W: number, H: number): THREE.PerspectiveCamera {
  const c = brief.cameras[view];
  const cam = new THREE.PerspectiveCamera(c.fov, W / H, 0.25, 4500);
  cam.position.set(c.pos[0], c.pos[1], c.pos[2]);
  cam.lookAt(c.target[0], c.target[1], c.target[2]);
  cam.updateMatrixWorld(true);
  return cam;
}

export async function bootAnime006(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const round = (q.get('round') ?? 'r1') as Round;
  const view = (q.get('view') ?? (round === 'r4' ? 'lookdev' : 'hero')) as View;
  const isLookdev = view === 'lookdev' || round === 'r4';
  const [W, H] = isLookdev ? [1920, 1200] : [1280, 720];

  const state: Anime006State = {
    ready: false,
    round,
    view,
    backend: 'pending',
    size: [W, H],
  };
  window.__ANIME006__ = state;

  const t: Record<string, number> = {};
  let t0 = performance.now();

  const renderer = new THREE.WebGPURenderer({
    antialias: true,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H);
  document.body.appendChild(renderer.domElement);
  await renderer.init();

  state.backend =
    'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'webgl2' : 'webgpu';
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  let scene = new THREE.Scene();
  let camera: THREE.Camera;
  let world: THREE.Object3D | undefined;
  let lookdevSummary: ReturnType<LookdevFactory>['summary'] | undefined;

  if (isLookdev) {
    if (!lookdevFactory) {
      throw new Error('R4 LookDev factory not registered yet');
    }
    const ld = lookdevFactory(renderer, W, H);
    document.body.appendChild(ld.overlay);
    scene = ld.scene;
    camera = ld.camera;
    lookdevSummary = ld.summary;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = ds.lighting.coastalAfternoon.exposure;
    state.rig = {
      kind: 'lookdev',
      lights: { directional: 2, hemisphere: 1 },
      staticShadowLights: 0,
      sunDir: [-0.75, 0.59, -0.28],
    };
  } else {
    const mode: Mode = round === 'r1' ? 'whitebox' : round === 'r2' ? 'blockout' : 'clay';
    const camKey = view === 'top45' || view === 'closeup' ? view : 'hero';
    camera = makeCamera(camKey, W, H);
    const lib = new MaterialLibrary(mode);
    world = buildWorld(round, lib);
    scene.add(world);
    t.build = performance.now() - t0;
    t0 = performance.now();

    if (round === 'r3') {
      const { rig } = coastalAfternoonRig(scene, renderer);
      state.rig = rig;
      renderer.toneMapping = THREE.AgXToneMapping;
      renderer.toneMappingExposure = ds.lighting.coastalAfternoon.clayExposure;
    } else {
      const { rig } = neutralRig(scene);
      state.rig = rig;
      renderer.toneMapping = THREE.NeutralToneMapping;
      renderer.toneMappingExposure = ds.lighting.neutral.exposure;
    }
  }

  t.rig = performance.now() - t0;
  t0 = performance.now();

  await renderer.compileAsync(scene, camera);
  t.compile = performance.now() - t0;
  t0 = performance.now();

  renderer.render(scene, camera);
  t.render = performance.now() - t0;
  state.info = {
    drawCalls: renderer.info.render.drawCalls,
    triangles: renderer.info.render.triangles,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
  };

  let frames = 0;
  renderer.setAnimationLoop(() => {
    renderer.render(scene, camera);
    if (++frames < 3) return;
    state.infoSteady = {
      drawCalls: renderer.info.render.drawCalls,
      triangles: renderer.info.render.triangles,
    };
    renderer.setAnimationLoop(null);
    if (q.has('gates')) {
      const cams = {
        hero: makeCamera('hero', 1280, 720),
        top45: makeCamera('top45', 1280, 720),
        closeup: makeCamera('closeup', 1280, 720),
      };
      state.gates = runGates(round, world, brief, cams, {
        rig: state.rig,
        lookdevSummary,
      });
    }
    state.timingsMs = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v)]));
    state.ready = true;
  });
}

// Auto-boot when loaded directly via anime-006.html
if (typeof window !== 'undefined' && document.body) {
  // Dynamically register R2+ modular builder & R4 lookdev if present
  Promise.allSettled([
    import('./modular').then((m) => m.initModular006?.()),
    import('./lookdev').then((m) => m.initLookdev006?.()),
  ])
    .then(() => bootAnime006())
    .catch((e: unknown) => {
      if (window.__ANIME006__) {
        window.__ANIME006__.error = e instanceof Error ? (e.stack ?? e.message) : String(e);
      }
      console.error(e);
    });
}
