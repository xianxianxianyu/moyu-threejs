import * as THREE from 'three/webgpu';
import { texture, screenUV } from 'three/tsl';
import ds from '@/design-system/vice-7r.json';
import { MaterialLibrary, tags, VICE7R_ASSET_PARAMS } from '@/assets/vice7r';
import type { Mode } from '@/assets/vice7r';
import { buildWorld, brief, roundStage } from './layout';
import type { Round } from './layout';
import { neutralRig, blueHourRig, silhouetteRig, dirFrom, profileSpec } from './lighting';
import { buildRenderProxy, applyShadowPolicy, applyEnvBoost, enableProxyLayers } from './optimize';
import type { ProxyStats } from './optimize';
import { buildSilhouetteLineup } from './silhouette';
import { buildLookdev } from './lookdev';
import type { LookdevCell, LookdevVariant } from './lookdev';
import type { RigInfo } from './lighting';
import { runGates, runLookdevGates } from './gates';
import type { GateReport } from './gates';
import { RoadReflector } from './reflector';
import { CinematicPost } from './post';
import type { PostInfo } from './post';
import type { ReflectorPassStats } from './reflector';

export type View = 'hero' | 'hero-nopost' | 'top45' | 'closeup' | 'plan' | 'silhouette' | 'lookdev' | 'lookdev-neon' | 'lookdev-rough' | 'reflection';

export interface AssetSummary { id: string; version: string; instances: number; realDims: { x: number; y: number; z: number }; slots: string[]; recipes: string[]; params: readonly string[] }

export interface ViceState {
  ready: boolean; error?: string; round: Round; view: View; backend: string; size: [number, number];
  rig?: RigInfo; gates?: GateReport; info?: Record<string, number>; infoSteady?: Record<string, number>; timingsMs?: Record<string, number>; proxy?: ProxyStats;
  lookdev?: LookdevCell[]; reflector?: ReflectorPassStats; assets?: AssetSummary[]; post?: PostInfo;
}

declare global {
  interface Window { __VICE__?: ViceState }
}

function makeCamera(view: View, far: number, W: number, H: number): THREE.Camera {
  if (view === 'plan') {
    const p = brief.cameras.plan;
    const cam = new THREE.OrthographicCamera(-p.halfWidthM, p.halfWidthM, p.halfHeightM, -p.halfHeightM, 1, p.height + 50);
    cam.position.set(p.center[0], p.height, p.center[2]);
    cam.up.set(-1, 0, 0);
    cam.lookAt(p.center[0], 0, p.center[2]);
    cam.updateMatrixWorld(true);
    return cam;
  }
  const c = brief.cameras[view === 'top45' || view === 'closeup' ? view : 'hero'];
  const cam = new THREE.PerspectiveCamera(c.fov, W / H, 0.3, far);
  cam.position.set(c.pos[0], c.pos[1], c.pos[2]);
  cam.lookAt(c.target[0], c.target[1], c.target[2]);
  cam.updateMatrixWorld(true);
  return cam;
}

/** Per asset id: first-instance dims, instance count, material slots and recipes in use (feeds src/assets/manifest.json). */
function summarizeAssets(root: THREE.Object3D): AssetSummary[] {
  const by = new Map<string, AssetSummary>();
  root.traverse((o) => {
    const a = tags(o).asset;
    if (!a || a.id.startsWith('whitebox.')) return;
    const id = a.id.split('.')[0];
    let s = by.get(id);
    if (!s) by.set(id, (s = { id, version: a.version, instances: 0, realDims: a.realDims, slots: [], recipes: [], params: VICE7R_ASSET_PARAMS[id as keyof typeof VICE7R_ASSET_PARAMS] ?? [] }));
    s.instances++;
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.Material;
      const slot = mat.name.split(':')[1];
      if (slot && !s!.slots.includes(slot)) s!.slots.push(slot);
      const rec = mat.userData.recipe as string | undefined;
      if (rec && !s!.recipes.includes(rec)) s!.recipes.push(rec);
    });
  });
  return [...by.values()].map((s) => ({ ...s, slots: s.slots.sort(), recipes: s.recipes.sort() }));
}

async function main() {
  const q = new URLSearchParams(location.search);
  const round = (q.get('round') ?? 'r1') as Round;
  const view = (q.get('view') ?? 'hero') as View;
  const ldVariant: LookdevVariant | null = view === 'lookdev' ? 'studio' : view === 'lookdev-neon' ? 'neon' : view === 'lookdev-rough' ? 'rough' : null;
  const [W, H] = ldVariant ? [2560, 1440] : [1280, 720];
  const state: ViceState = { ready: false, round, view, backend: 'pending', size: [W, H] };
  window.__VICE__ = state;
  const t: Record<string, number> = {};
  let t0 = performance.now();

  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: q.get('backend') === 'webgl' });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H);
  document.body.appendChild(renderer.domElement);
  await renderer.init();
  state.backend = 'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'webgl2' : 'webgpu';
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  let scene = new THREE.Scene();
  let camera: THREE.Camera;
  let reflector: RoadReflector | undefined;
  let world: THREE.Object3D | undefined;
  let lib: MaterialLibrary | undefined;
  let present: (() => void) | undefined;
  let gate: (() => GateReport) | undefined;

  if (ldVariant) {
    const ld = buildLookdev(ldVariant, renderer, W, H);
    document.body.appendChild(ld.overlay);
    scene = ld.scene;
    camera = ld.camera;
    state.lookdev = ld.cells;
    renderer.toneMapping = ldVariant === 'rough' ? THREE.NoToneMapping : THREE.AgXToneMapping;
    state.rig = { kind: 'lookdev', lights: {}, anchors: 0 };
    gate = () => runLookdevGates(ld);
  } else {
    const stage = roundStage(round);
    const pbr = stage >= 4;
    const mode: Mode = view === 'silhouette' ? 'silhouette' : round === 'r1' ? 'whitebox' : round === 'r2' ? 'blockout' : pbr ? 'pbr' : 'clay';
    camera = makeCamera(view, round === 'r1' || round === 'r2' ? 6000 : 12000, W, H);
    if (pbr && view !== 'silhouette') reflector = new RoadReflector(camera);
    const bh2 = ds.lighting.blueHourV2;
    lib = new MaterialLibrary(mode, pbr ? { reflection: reflector?.source, sunDir: dirFrom(bh2.sun.azimuthDeg, bh2.sun.elevationDeg), stage } : undefined);
    const lineup = view === 'silhouette' ? buildSilhouetteLineup(lib) : undefined;
    world = lineup ? lineup.root : buildWorld(round, lib);
    if (lineup) camera = lineup.camera;
    // R7: draw the merged render proxy; the tagged world stays the gate / inventory / light-anchor source
    const proxy = stage >= 7 && !lineup ? buildRenderProxy(world) : undefined;
    if (proxy) { state.proxy = proxy.stats; enableProxyLayers(camera); }
    scene.add(proxy?.root ?? world);
    reflector?.collectReceivers(proxy?.root ?? world);
    t.build = performance.now() - t0; t0 = performance.now();
    if (view === 'silhouette') {
      state.rig = silhouetteRig(scene);
      renderer.toneMapping = THREE.NoToneMapping;
    } else if (round === 'r3' || pbr) {
      const profile = stage >= 7 ? 'blueHourV4' : stage >= 6 ? 'blueHourV3' : pbr ? 'blueHourV2' : 'blueHour';
      state.rig = blueHourRig(scene, renderer, world, profile);
      renderer.toneMapping = THREE.AgXToneMapping;
      renderer.toneMappingExposure = profileSpec(profile).exposure * Number(q.get('exposure') ?? 1);
      if (proxy) { applyShadowPolicy(scene); applyEnvBoost(scene); }
    } else {
      state.rig = neutralRig(scene);
      renderer.toneMapping = THREE.NeutralToneMapping;
      renderer.toneMappingExposure = ds.lighting.neutral.exposure;
    }
    if (stage >= 6 && view !== 'plan' && view !== 'reflection' && view !== 'hero-nopost' && view !== 'silhouette' && q.get('post') !== '0') {
      const post = new CinematicPost(renderer, scene, camera, { ao: true });
      state.post = post.info;
      present = () => post.render();
    }
    if (view === 'reflection' && reflector) {
      // debug: show the raw mirror render target full-screen (content check for the reflector gate)
      const quad = new THREE.QuadMesh(new THREE.MeshBasicNodeMaterial({ colorNode: texture(reflector.source.texture, screenUV).rgb }));
      present = () => quad.render(renderer);
    }
    const root = world;
    const lb = lib;
    if (q.has('gates')) {
      gate = () => {
        const cams = { hero: makeCamera('hero', 6000, W, H), top45: makeCamera('top45', 6000, W, H), closeup: makeCamera('closeup', 6000, W, H) };
        return runGates(round, root, brief, cams, { lib: lb, reflector: reflector?.stats, post: state.post, proxy: state.proxy });
      };
    }
    if (pbr) state.assets = summarizeAssets(world);
  }
  t.rig = performance.now() - t0; t0 = performance.now();

  await renderer.compileAsync(scene, camera);
  t.compile = performance.now() - t0; t0 = performance.now();
  const frame = () => {
    reflector?.update(renderer, scene, camera);
    if (present) present(); else renderer.render(scene, camera);
  };
  frame();
  t.render = performance.now() - t0;
  state.info = { drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures };
  // present a few more frames (shadow maps / PMREM / mirror settle), then gate and flag ready for capture
  let frames = 0;
  renderer.setAnimationLoop(() => {
    frame();
    if (++frames < 3) return;
    // steady-state frame cost (renderer.info auto-resets per animation frame): no PMREM, no one-off shadow renders
    state.infoSteady = { drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles };
    renderer.setAnimationLoop(null);
    if (gate && q.has('gates')) state.gates = gate();
    state.reflector = reflector?.stats;
    state.timingsMs = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v)]));
    state.ready = true;
  });
}

main().catch((e: unknown) => {
  if (window.__VICE__) window.__VICE__.error = e instanceof Error ? (e.stack ?? e.message) : String(e);
  console.error(e);
});
