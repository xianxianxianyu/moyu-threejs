import * as THREE from 'three';
import { buildStaticMergeProxy, type StaticMergeProxyStats } from '@/runtime';

/**
 * Lossless Static Mesh Batcher for Scene 018 (`018-koenji-golden-photoreal`), powered by Q1 `StaticMergeProxy`.
 * Preserves 100% of source triangles (`proxyTriangles === sourceTriangles`) and world AABBs while
 * collapsing hundreds of station beams, sleepers, cable-tray rungs, and screen-door bars into
 * frustum-culled spatial chunks for 60+ FPS Retina WebGPU & WebGL2 rendering.
 */
export function buildKoenjiMergeProxy(sourceRoot: THREE.Object3D): {
  root: THREE.Group;
  stats: StaticMergeProxyStats;
} {
  const proxy = buildStaticMergeProxy(sourceRoot, {
    keepAttributes: ['position', 'normal', 'uv'],
    shouldSkip: (obj) => Boolean(obj.userData.dynamic),
    getCategory: (obj) => {
      const n = obj.name || 'static';
      if (n.startsWith('bld_') || n.startsWith('street_tree') || n.startsWith('junjo_')) return 'tokyo_backdrop';
      if (n.startsWith('train_')) return 'jr_e233_train';
      if (n.startsWith('psd_') || n.startsWith('left_psd')) return 'screen_doors';
      return 'station_core';
    },
    getChunkKey: (_mesh, _mask, bounds, category) => {
      if (category === 'tokyo_backdrop') return 'backdrop';
      const c = bounds.getCenter(new THREE.Vector3());
      const cz = Math.floor((c.z + 48) / 16);
      return `${category}_z${cz}`;
    },
  });
  return { root: proxy.root, stats: proxy.stats };
}
