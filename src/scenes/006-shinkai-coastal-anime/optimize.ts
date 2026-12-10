import * as THREE from 'three/webgpu';
import {
  buildStaticMergeProxy,
  enableCameraLayers,
  type StaticMergeProxyStats,
} from '@/runtime';
import { tags } from '@/assets/anime6r/kit';
import { registerProxyFactory } from './main';

export const ANIME_LAYER = { main: 0, mainOnly: 1 } as const;
export type ProxyStats = StaticMergeProxyStats;

const SKIP_MIRROR_CATEGORIES = new Set<string>(['acProps']);
const centerTmp = new THREE.Vector3();

function categoryOf(o: THREE.Object3D): string {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) {
    const t = tags(p);
    if (t.inv) return Object.keys(t.inv)[0];
  }
  return 'none';
}

/**
 * Lossless R7 StaticMergeProxy for 006-shinkai-coastal-anime backed by `@/runtime`:
 * - Merges all static scene meshes by (material, shadow flags, layer mask, 24 m Z-chunk)
 * - Preserves 100% of triangles (`proxyTriangles === sourceTriangles`) and exact world AABB
 * - Keeps all InstancedMesh foliage tuft fringes intact (Zero-Detail-Loss Law!)
 * - Places small terrace clutter on `mainOnly` layer so mirror reflection passes stay blazing fast
 */
export function buildAnimeRenderProxy(world: THREE.Object3D): {
  root: THREE.Group;
  stats: ProxyStats;
} {
  const proxy = buildStaticMergeProxy(world, {
    getCategory: categoryOf,
    getLayerMask: (_mesh, cat) =>
      1 << (SKIP_MIRROR_CATEGORIES.has(cat) ? ANIME_LAYER.mainOnly : ANIME_LAYER.main),
    getChunkKey: (_mesh, _mask, bounds, cat) =>
      cat === 'buildings' || cat === 'railings' || cat === 'acProps'
        ? `z${Math.floor(bounds.getCenter(centerTmp).z / 24)}`
        : 'all',
    keepAttributes: ['position', 'normal', 'uv'],
  });
  return { root: proxy.root, stats: proxy.stats };
}

export function enableAnimeProxyLayers(camera: THREE.Camera): void {
  enableCameraLayers(camera, [ANIME_LAYER.main, ANIME_LAYER.mainOnly]);
}

export function initOptimize006(): void {
  registerProxyFactory((world, camera) => {
    enableAnimeProxyLayers(camera);
    return buildAnimeRenderProxy(world);
  });
}
