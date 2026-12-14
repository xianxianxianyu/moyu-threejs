import * as THREE from 'three';
import { buildStaticMergeProxy, type StaticMergeProxyStats } from '@/runtime';

/**
 * Lossless Static Mesh Batcher for Scene 018 (`018-koenji-golden-photoreal`), powered by Q1 `StaticMergeProxy`.
 * Preserves 100% of source triangles (`proxyTriangles === sourceTriangles`), world AABBs,
 * `bakeAutoContactOcclusion` vertex attributes (`aAutoOcc`), AND non-cloning modular instance
 * variation (`aInstanceVar`) while collapsing station kit modules, canopy bays, 3-car E233 train,
 * screen doors, and Tokyo city blocks into frustum-culled spatial chunks for 60+ FPS Native Retina
 * 2x WebGPU & WebGL2 rendering.
 */
export function buildKoenjiMergeProxy(sourceRoot: THREE.Object3D): {
  root: THREE.Group;
  stats: StaticMergeProxyStats;
} {
  // Ensure uniform vertex attribute layout (`normal`, `aAutoOcc`, `aInstanceVar`) across all static meshes
  // before batching so geometries skipped by contact AO or variation merge seamlessly with neutral defaults.
  sourceRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || (obj as THREE.InstancedMesh).isInstancedMesh) return;
    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    if (!pos) return;
    if (!geom.getAttribute('normal')) {
      geom.computeVertexNormals();
    }
    if (!geom.getAttribute('aAutoOcc')) {
      const ones = new Float32Array(pos.count);
      ones.fill(1.0);
      geom.setAttribute('aAutoOcc', new THREE.Float32BufferAttribute(ones, 1));
    }
    if (!geom.getAttribute('aInstanceVar')) {
      const neutral = new Float32Array(pos.count * 4);
      for (let i = 0; i < pos.count; i++) {
        neutral[i * 4] = 0.5;
      }
      geom.setAttribute('aInstanceVar', new THREE.Float32BufferAttribute(neutral, 4));
    }
  });

  const proxy = buildStaticMergeProxy(sourceRoot, {
    keepAttributes: ['position', 'normal', 'uv', 'aAutoOcc', 'aInstanceVar'],
    shouldSkip: (obj) => Boolean(obj.userData.dynamic),
    getCategory: (obj) => {
      const n = obj.name || 'static';
      if (
        n.startsWith('bld_') ||
        n.startsWith('tokyo_') ||
        n.startsWith('south_') ||
        n.startsWith('north_') ||
        n.startsWith('koenji_overpass') ||
        n.startsWith('skyline_') ||
        n.startsWith('zelkova_') ||
        n.startsWith('urban_') ||
        n.startsWith('chuo_viaduct')
      ) {
        return 'tokyo_backdrop';
      }
      if (n.startsWith('car') || n.includes('e233_')) return 'jr_e233_train';
      if (n.startsWith('psd') || n === 'safety_handrail_top') return 'screen_doors';
      return 'station_core';
    },
    getChunkKey: (mesh, _mask, bounds, category) => {
      const c = bounds.getCenter(new THREE.Vector3());
      if (category === 'tokyo_backdrop') {
        if ((mesh.name || '') === 'urban_tokyo_ground_plane') {
          return 'backdrop_ground_plane';
        }
        const gx = Math.floor(c.x / 60);
        const gz = Math.floor(c.z / 60);
        return `backdrop_${gx}_${gz}`;
      }
      const cz = Math.floor((c.z + 64) / 20);
      return `${category}_z${cz}`;
    },
  });
  return { root: proxy.root, stats: proxy.stats };
}
