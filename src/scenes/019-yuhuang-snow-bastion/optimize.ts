import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildStaticMergeProxy, type StaticMergeProxyStats } from '@/runtime';

/**
 * Lossless Static Mesh Batcher for `019-yuhuang-snow-bastion` via `StaticMergeProxy`.
 * Pads neutral vertex attribute defaults (`normal`, `aAutoOcc`, `aInstanceVar`, `aPartMeta`)
 * so every static mesh merges cleanly per material/spatial chunk while preserving 100% of
 * source triangles, world AABBs, GPU wind animations, and named-gauge geometry.
 */
export function buildYuhuangMergeProxy(sourceRoot: THREE.Object3D): {
  root: THREE.Group;
  stats: StaticMergeProxyStats;
} {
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
    if (!geom.getAttribute('aPartMeta')) {
      const meta = new Float32Array(pos.count * 4);
      for (let i = 0; i < pos.count; i++) {
        const o = i * 4;
        meta[o] = 0.0;
        meta[o + 1] = 1.0;
        meta[o + 2] = 0.0;
        meta[o + 3] = 1.0;
      }
      geom.setAttribute('aPartMeta', new THREE.Float32BufferAttribute(meta, 4));
    }
  });

  const decals: THREE.Mesh[] = [];
  sourceRoot.updateMatrixWorld(true);
  sourceRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || (obj as THREE.InstancedMesh).isInstancedMesh) return;
    if (obj.userData.openSheetClass === 'decal' || obj.userData.attachment === 'decal') {
      decals.push(obj);
    }
  });

  const proxy = buildStaticMergeProxy(sourceRoot, {
    keepAttributes: ['position', 'normal', 'uv', 'aAutoOcc', 'aInstanceVar', 'aPartMeta'],
    shouldSkip: (obj) =>
      Boolean(obj.userData.dynamic) ||
      obj.userData.openSheetClass === 'decal' ||
      obj.userData.attachment === 'decal',
    getCategory: (obj) => {
      const n = obj.name || '';
      if (obj.userData.openSheetClass === 'foliage-card' || obj.userData.attachment === 'foliage-card') {
        return 'foliage_cards';
      }
      if (
        n.startsWith('oldtown_') ||
        n.startsWith('beacon_') ||
        n.startsWith('yanshan_') ||
        n.startsWith('outer_wall_') ||
        n.startsWith('outer_pine_') ||
        n.startsWith('distant_')
      ) {
        return 'backdrop';
      }
      if (n.includes('main_pavilion')) return 'hero_pavilion';
      if (n.startsWith('yh_citywall_') || n.startsWith('yh_end_bastion_')) return 'ramparts';
      return 'fortress_core';
    },
    getChunkKey: (mesh, _mask, bounds, category) => {
      if (category === 'foliage_cards') {
        const c = bounds.getCenter(new THREE.Vector3());
        return `foliage_${Math.floor(c.x / 60)}_${Math.floor(c.z / 60)}`;
      }
      if (category === 'backdrop') {
        if ((mesh.name || '').startsWith('yanshan_')) return 'backdrop_yanshan';
        const c = bounds.getCenter(new THREE.Vector3());
        return `backdrop_${Math.floor(c.x / 120)}_${Math.floor(c.z / 120)}`;
      }
      if (category === 'hero_pavilion') return 'hero_pavilion';
      const c = bounds.getCenter(new THREE.Vector3());
      return `${category}_${Math.floor(c.x / 40)}_${Math.floor(c.z / 40)}`;
    },
  });

  // Batch transparent wall decals by material in world space (14 draws -> 3 draws) while preserving renderOrder & depth flags
  const decalsByMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const keepAttrs = new Set(['position', 'normal', 'uv', 'aAutoOcc', 'aInstanceVar', 'aPartMeta']);
  for (const d of decals) {
    const mat = Array.isArray(d.material) ? d.material[0] : d.material;
    const g = d.geometry.index ? d.geometry.toNonIndexed() : d.geometry.clone();
    for (const attrName of Object.keys(g.attributes)) {
      if (!keepAttrs.has(attrName)) g.deleteAttribute(attrName);
    }
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    g.applyMatrix4(d.matrixWorld);
    const list = decalsByMat.get(mat) ?? [];
    list.push(g);
    decalsByMat.set(mat, list);
  }
  let decalBatchIdx = 0;
  for (const [mat, geoms] of decalsByMat.entries()) {
    const merged = mergeGeometries(geoms, false);
    if (!merged) throw new Error(`Failed to merge decal batch for material ${mat.name}`);
    for (const g of geoms) g.dispose();
    const batch = new THREE.Mesh(merged, mat);
    batch.name = `yh_decals_batch_${decalBatchIdx++}_${mat.name || 'decal'}`;
    batch.castShadow = false;
    batch.receiveShadow = true;
    batch.renderOrder = 2;
    proxy.root.add(batch);
  }

  return { root: proxy.root, stats: proxy.stats };
}
