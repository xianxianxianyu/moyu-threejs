import * as THREE from 'three/webgpu';
import ds from '@/design-system/anime-6r.json';
import { MaterialLibrary } from '@/assets/anime6r/materials';
import type { Mode, Slot, SlotSpec } from '@/assets/anime6r/materials';
import { buildAnimeRecipe, ANIME_SUN_DIR, ANIME_SUNSET_MIX } from '@/materials/anime6r/recipes';
import { buildWorld, brief, roundStage } from './layout';
import type { Round } from './layout';
import { neutralRig, coastalAfternoonRig, dirFrom } from './lighting';
import type { RigInfo } from './lighting';
import { BoardwalkReflector } from './reflector';
import type { ReflectorPassStats } from './reflector';
import { runGates } from './gates';
import type { GateReport } from './gates';
import type { StaticMergeProxyStats } from '@/runtime';

export type View = 'hero' | 'hero-nopost' | 'hero-sunset' | 'top45' | 'closeup' | 'lookdev';

export interface Anime006State {
  ready: boolean;
  error?: string;
  round: Round;
  view: View;
  backend: string;
  size: [number, number];
  rig?: RigInfo;
  reflector?: ReflectorPassStats;
  atmosphere?: { clouds: number; rainbowArcs: number; birds: number; aerialFog: boolean };
  post?: { enabled: boolean; stages: string[] };
  proxy?: StaticMergeProxyStats;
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

export type AtmosphereInstaller = (
  scene: THREE.Scene,
  opts?: { sunset?: boolean },
) => {
  summary: { clouds: number; rainbowArcs: number; birds: number; aerialFog: boolean };
  setMood?: (mood: 'rainbow' | 'sunset') => void;
};

export type PostFactory = (
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
) => {
  info: { enabled: boolean; stages: string[] };
  setEnabled(on: boolean): void;
  render(): void;
};

export type ProxyFactory = (
  world: THREE.Object3D,
  camera: THREE.Camera,
) => {
  root: THREE.Group;
  stats: StaticMergeProxyStats;
};

let lookdevFactory: LookdevFactory | null = null;
let atmosphereInstaller: AtmosphereInstaller | null = null;
let postFactory: PostFactory | null = null;
let proxyFactory: ProxyFactory | null = null;

export function registerLookdevFactory(fn: LookdevFactory): void {
  lookdevFactory = fn;
}
export function registerAtmosphereInstaller(fn: AtmosphereInstaller): void {
  atmosphereInstaller = fn;
}
export function registerPostFactory(fn: PostFactory): void {
  postFactory = fn;
}
export function registerProxyFactory(fn: ProxyFactory): void {
  proxyFactory = fn;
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
  let reflector: BoardwalkReflector | undefined;
  let present: (() => void) | undefined;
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
    const stage = roundStage(round);
    const pbr = stage >= 5;
    const isSunset = view === 'hero-sunset' || q.get('mood') === 'sunset';
    const mode: Mode = round === 'r1' ? 'whitebox' : round === 'r2' ? 'blockout' : round === 'r3' ? 'clay' : 'pbr';
    const camKey = view === 'top45' || view === 'closeup' ? view : 'hero';
    camera = makeCamera(camKey, W, H);

    const cfg = ds.lighting.coastalAfternoon;
    const sunDir = isSunset ? dirFrom(268, 13) : dirFrom(cfg.sun.azimuthDeg, cfg.sun.elevationDeg);
    ANIME_SUN_DIR.value.copy(sunDir);
    ANIME_SUNSET_MIX.value = isSunset ? 1 : 0;

    if (pbr) {
      reflector = new BoardwalkReflector(camera, { dirtyCache: false, resolutionScale: 0.45 });
    }

    const recipeBuilder = pbr
      ? (_slot: Slot, spec: SlotSpec) => {
          const built = buildAnimeRecipe(
            spec.recipe,
            { albedo: spec.albedo, params: spec.params },
            { sunDir, reflection: reflector?.source, useDynamicSun: true },
          );
          return {
            material: built.material,
            recipeId: built.recipe.id,
            layers: built.layers,
            normalWrites: built.normalWrites,
          };
        }
      : undefined;

    const lib = new MaterialLibrary(mode, recipeBuilder);
    world = buildWorld(round, lib);

    const proxy = stage >= 7 && proxyFactory ? proxyFactory(world, camera) : undefined;
    if (proxy) state.proxy = proxy.stats;
    const renderRoot = proxy?.root ?? world;
    scene.add(renderRoot);
    reflector?.collectReceivers(renderRoot);

    t.build = performance.now() - t0;
    t0 = performance.now();

    if (stage >= 3) {
      const { rig } = coastalAfternoonRig(scene, renderer, { sunset: isSunset });
      state.rig = rig;
      renderer.toneMapping = THREE.AgXToneMapping;
      renderer.toneMappingExposure =
        round === 'r3'
          ? cfg.clayExposure
          : isSunset
            ? cfg.exposure * 0.96
            : cfg.exposure;
    } else {
      const { rig } = neutralRig(scene);
      state.rig = rig;
      renderer.toneMapping = THREE.NeutralToneMapping;
      renderer.toneMappingExposure = ds.lighting.neutral.exposure;
    }

    if (stage >= 6 && atmosphereInstaller) {
      const atm = atmosphereInstaller(scene, { sunset: isSunset });
      state.atmosphere = atm.summary;
    }

    if (stage >= 6 && view !== 'hero-nopost' && q.get('post') !== '0' && postFactory) {
      const post = postFactory(renderer, scene, camera);
      state.post = post.info;
      present = () => post.render();
    }
  }

  t.rig = performance.now() - t0;
  t0 = performance.now();

  await renderer.compileAsync(scene, camera);
  t.compile = performance.now() - t0;
  t0 = performance.now();

  const drawFrame = () => {
    reflector?.update(renderer, scene, camera);
    if (present) present();
    else renderer.render(scene, camera);
  };

  drawFrame();
  t.render = performance.now() - t0;
  state.info = {
    drawCalls: renderer.info.render.drawCalls,
    triangles: renderer.info.render.triangles,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
  };

  let frames = 0;
  renderer.setAnimationLoop(() => {
    drawFrame();
    if (++frames < 3) return;
    state.infoSteady = {
      drawCalls: renderer.info.render.drawCalls,
      triangles: renderer.info.render.triangles,
    };
    state.reflector = reflector?.stats;
    renderer.setAnimationLoop(null);
    if (q.has('gates')) {
      const cams = {
        hero: makeCamera('hero', 1280, 720),
        top45: makeCamera('top45', 1280, 720),
        closeup: makeCamera('closeup', 1280, 720),
      };
      state.gates = runGates(round, world, brief, cams, {
        rig: state.rig,
        reflector: state.reflector,
        atmosphere: state.atmosphere,
        post: state.post,
        proxy: state.proxy,
        lookdevSummary,
      });
    }
    state.timingsMs = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v)]));
    state.ready = true;
  });
}

if (typeof window !== 'undefined' && document.body) {
  Promise.allSettled([
    import('./modular').then((m) => m.initModular006?.()),
    import('./lookdev').then((m) => m.initLookdev006?.()),
    import('./atmosphere').then((m) => m.initAtmosphere006?.()),
    import('./post').then((m) => m.initPost006?.()),
    import('./optimize').then((m) => m.initOptimize006?.()),
  ])
    .then(() => bootAnime006())
    .catch((e: unknown) => {
      if (window.__ANIME006__) {
        window.__ANIME006__.error = e instanceof Error ? (e.stack ?? e.message) : String(e);
      }
      console.error(e);
    });
}
