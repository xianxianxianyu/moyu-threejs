import * as THREE from 'three';
import {
  buildStaticMergeProxy,
  createStaticShadowBaker,
  type StaticMergeProxyStats,
  type StaticShadowBakerHandle,
} from '@/runtime';

export interface TigerOptimizeResult {
  proxyGroup: THREE.Group;
  stats: StaticMergeProxyStats;
  shadows: StaticShadowBakerHandle;
}

/**
 * R7 Lossless Runtime Optimization:
 *   - Non-destructive `StaticMergeProxy` (`26 m` spatial chunks) keeping 100% of triangles & world AABB
 *   - Keeps `bloodPoolSurface` separate so `DirtyPlanarReflector.collectReceivers()` cleanly hides it
 *     during mirror passes (`receiverDrawsInPass === 0`)
 *   - Freezes static directional sun shadow map via `StaticShadowBaker` (`0` shadow passes/frame steady state)
 */
export function optimizeTigerScene(
  scene: THREE.Scene,
  sourceRoot: THREE.Group,
): TigerOptimizeResult {
  const chunkSize = 26;
  const center = new THREE.Vector3();

  const builtProxy = buildStaticMergeProxy(sourceRoot, {
    shouldSkip: (obj) => Boolean(obj.userData.isSky || obj.userData.fx),
    getCategory: (obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh && (m.material as THREE.Material)?.userData?.reflective) return 'reflective';
      return (obj.userData.role as string) ?? 'static';
    },
    getChunkKey: (mesh, _layerMask, worldBounds) => {
      if ((mesh.material as THREE.Material)?.userData?.reflective) return 'pool';
      worldBounds.getCenter(center);
      const cx = Math.floor(center.x / chunkSize);
      const cz = Math.floor(center.z / chunkSize);
      return `${cx},${cz}`;
    },
    keepAttributes: ['position', 'normal', 'uv', 'aOcc', 'aGrain', 'aSeed'],
  });

  // Hide source meshes (keep scene graph intact for gates) and mount lossless merged proxy
  sourceRoot.visible = false;
  builtProxy.root.name = 'tigerStaticMergeProxy';
  scene.add(builtProxy.root);

  // Freeze static sun shadow map (`0` shadow passes/frame steady state; re-baked on mood toggle)
  const shadows = createStaticShadowBaker(scene);

  return {
    proxyGroup: builtProxy.root,
    stats: builtProxy.stats,
    shadows,
  };
}
