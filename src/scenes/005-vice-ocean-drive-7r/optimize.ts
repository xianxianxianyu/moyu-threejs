import * as THREE from 'three/webgpu';
import ds from '@/design-system/vice-7r.json';
import { tags } from '@/assets/vice7r';
import { ASSET_LOCAL_ATTR } from '@/materials/vice7r/recipes';
import {
  buildStaticMergeProxy,
  createStaticShadowBaker,
  enableCameraLayers,
  type StaticMergeProxyStats,
  type StaticShadowBakerHandle,
} from '@/runtime';

/**
 * R7 render-side optimisation for 005 Vice Ocean Drive, backed by the unified `@/runtime` core:
 *  - `StaticMergeProxy`: non-destructive static mesh merge per (material, shadow flags, layer mask, 30 m spot-caster chunk)
 *  - `StaticShadowBaker`: single-bake static shadow maps with per-light caster layer filtering (`sunCaster` vs `spotCaster`)
 */
export const LAYER = { main: 0, mainOnly: 1, sunCaster: 2, spotCaster: 3 } as const;

const O = ds.optimize.r7;
const SUN = new Set<string>(O.sunShadowCasters);
const SPOT = new Set<string>(O.spotShadowCasters);
const MIRROR_SKIP = new Set<string>(O.mirrorSkip);
const SPOT_SKIP_SLOTS = new Set<string>(O.spotShadowSkipSlots);

export type ProxyStats = StaticMergeProxyStats;

/** Inventory category of a drawable: first `inv` key of its nearest inventoried ancestor. */
export function categoryOf(o: THREE.Object3D): string {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) {
    const t = tags(p);
    if (t.inv) return Object.keys(t.inv)[0];
    if (t.invId === 'street_clutter') return 'clutter';
  }
  return 'none';
}

function layerMask(o: THREE.Mesh | THREE.Sprite, cat: string): number {
  let m = 1 << (MIRROR_SKIP.has(cat) ? LAYER.mainOnly : LAYER.main);
  if (o.castShadow && SUN.has(cat)) m |= 1 << LAYER.sunCaster;
  if (o.castShadow && SPOT.has(cat) && !SPOT_SKIP_SLOTS.has((o.material as THREE.Material).name.split(':')[1])) {
    m |= 1 << LAYER.spotCaster;
  }
  return m;
}

const centerTmp = new THREE.Vector3();

/** Build the non-destructive render proxy for a tagged world (the world itself is left untouched for the gates). */
export function buildRenderProxy(world: THREE.Object3D): { root: THREE.Group; stats: ProxyStats } {
  const proxy = buildStaticMergeProxy(world, {
    getCategory: categoryOf,
    getLayerMask: layerMask,
    getChunkKey: (_mesh, mask, bounds) =>
      mask & (1 << LAYER.spotCaster) ? String(Math.floor(bounds.getCenter(centerTmp).z / O.chunkM)) : 'all',
    assetLocalAttribute: ASSET_LOCAL_ATTR,
    keepAttributes: ['position', 'normal', 'uv'],
  });
  return { root: proxy.root, stats: proxy.stats };
}

/**
 * Shadow policy for the proxy: maps rendered once (static lights + geometry), the sun draws `sunCaster`
 * layers, streetlight spots draw `spotCaster`.
 */
export function applyShadowPolicy(scene: THREE.Scene): StaticShadowBakerHandle {
  return createStaticShadowBaker(scene, {
    layerForLight: (l) => ((l as THREE.DirectionalLight).isDirectionalLight ? LAYER.sunCaster : LAYER.spotCaster),
  });
}

/** Materials flagged `userData.envBoost` (R7 metallic paint) sample the scene environment at their own intensity. */
export function applyEnvBoost(scene: THREE.Scene) {
  const done = new Set<THREE.Material>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardNodeMaterial | undefined;
    if (!m || done.has(m) || !m.userData?.envBoost) return;
    done.add(m);
    m.envMap = scene.environment;
    m.envMapIntensity = scene.environmentIntensity * (m.userData.envBoost as number);
  });
}

/** Viewing cameras see main + main-only layers (the mirror's virtual camera keeps the default layer 0 only). */
export function enableProxyLayers(camera: THREE.Camera) {
  enableCameraLayers(camera, [LAYER.main, LAYER.mainOnly]);
}
