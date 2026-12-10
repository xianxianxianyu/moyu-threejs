import * as THREE from 'three';
import { buildStaticMergeProxy, type StaticMergeProxyStats } from '@/runtime';

/**
 * R7 Lossless Static Mesh Batcher powered by Q1 `StaticMergeProxy`:
 * Preserves 100% of scene geometry (`proxyTriangles === sourceTriangles`), world AABBs,
 * vertex attributes (`aSeed`, `aGrain`, `aOcc`, `aSway`), and instanced/sprite FX while
 * collapsing hundreds of static architectural & foliage drawables into spatially chunked draws.
 */
export function buildThunderclapProxy(sourceRoot: THREE.Object3D): {
  root: THREE.Group;
  stats: StaticMergeProxyStats;
} {
  const proxy = buildStaticMergeProxy(sourceRoot, {
    keepAttributes: ['position', 'normal', 'uv', 'aSeed', 'aGrain', 'aOcc', 'aSway'],
    shouldSkip: (obj) => Boolean(obj.userData.fx),
    getCategory: (obj) => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur.userData.briefId) return String(cur.userData.briefId);
        cur = cur.parent;
      }
      return 'static';
    },
    getChunkKey: (_mesh, _mask, bounds, category) => {
      if (category === 'alpinePeaks') return 'peaks';
      const c = bounds.getCenter(new THREE.Vector3());
      const cx = Math.floor((c.x + 60) / 30);
      const cz = Math.floor((c.z + 80) / 28);
      return `c_${cx}_${cz}`;
    },
  });
  return { root: proxy.root, stats: proxy.stats };
}
