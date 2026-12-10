import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BuiltScene } from './scene';

/**
 * Render layers. Layer 0 is the main camera. The point-light cube shadows and the puddle
 * reflector camera each see only the objects that matter to them, instead of re-rendering the
 * whole mountain 6× per light.
 */
export const LAYER = { censerShadow: 2, alcoveShadow: 3, reflect: 4 } as const;

const meshes = (o: THREE.Object3D) => { const out: THREE.Mesh[] = []; o.traverse((c) => { if ((c as THREE.Mesh).isMesh) out.push(c as THREE.Mesh); }); return out; };

/**
 * Tag casters for the censer / alcove cube shadows and the reflection set (shrine, lanterns, censer,
 * plinth, offerings, terrain, sky). R7 drops the roof from the alcove cube shadow: the alcove light
 * sits under the cedar ceiling, so the 56.8 k-triangle roof (76 瓦当 included) cannot occlude any
 * surface that light reaches, yet it was drawn into all six cube faces (340 k triangles a frame).
 */
export function assignLayers(built: BuiltScene, sky: THREE.Object3D | null, opts: { roofCastsAlcove: boolean }) {
  for (const o of built.placed) {
    const id = o.userData.briefId as string;
    for (const m of meshes(o)) {
      if (id === 'censer') m.layers.enable(LAYER.censerShadow);
      if (id === 'shrine' && (opts.roofCastsAlcove || m.userData.role !== 'roofTile')) m.layers.enable(LAYER.alcoveShadow);
      if (['shrine', 'lantern', 'censer', 'censerPlinth', 'offeringCup', 'incenseBundle', 'stoneTablet'].includes(id)) m.layers.enable(LAYER.reflect);
    }
  }
  built.root.traverse((o) => { if (o.userData.briefId === 'terrain' || o.userData.briefId === 'ridges') for (const m of meshes(o)) m.layers.enable(LAYER.reflect); });
  sky?.layers.enable(LAYER.reflect);
}

export interface MergeStats { meshesBefore: number; meshesAfter: number; groups: number }

/**
 * Largest world-space extent (m) of one merged draw. Merging the six pines' needles into one mesh
 * would stop the main, shadow and reflector cameras from culling the ones they cannot see, which
 * raised the per-frame triangle count from 2.27 M (R6) to 2.83 M. Clusters keep culling useful.
 */
export const MERGE_CLUSTER_SIZE = 20;

/**
 * R7: bake world transforms and merge static meshes that share material, shadow flags, render
 * layers and attribute layout, in spatial clusters no wider than MERGE_CLUSTER_SIZE, into one draw
 * per cluster. Instanced dressing, effects and the sky stay separate. Geometry is unchanged vertex
 * for vertex; only the draw grouping changes. Gates run before this.
 */
export function mergeStatic(root: THREE.Object3D): MergeStats {
  root.updateMatrixWorld(true);
  const groups = new Map<string, { box: THREE.Box3; list: THREE.Mesh[] }[]>();
  let before = 0, clusters = 0;
  const extent = new THREE.Vector3();
  for (const m of meshes(root)) {
    if ((m as THREE.InstancedMesh).isInstancedMesh || m.userData.fx || m.userData.isSky || !m.visible) continue;
    before++;
    const g = m.geometry;
    const attrs = Object.keys(g.attributes).filter((a) => a !== 'color').sort().join(',');
    const mat = m.material as THREE.Material;
    const key = [mat.uuid, m.castShadow, m.receiveShadow, m.layers.mask, g.index ? 'i' : 'n', attrs].join('|');
    if (!g.boundingBox) g.computeBoundingBox();
    const box = g.boundingBox!.clone().applyMatrix4(m.matrixWorld);
    const list = groups.get(key) ?? [];
    groups.set(key, list);
    const fit = list.find((c) => c.box.clone().union(box).getSize(extent).toArray().every((d) => d <= MERGE_CLUSTER_SIZE));
    if (fit) { fit.box.union(box); fit.list.push(m); } else { list.push({ box, list: [m] }); clusters++; }
  }
  for (const { list } of [...groups.values()].flat()) {
    if (list.length < 2) continue;
    const geos = list.map((m) => {
      const g = m.geometry.clone();
      if (g.attributes.color) g.deleteAttribute('color');
      g.applyMatrix4(m.matrixWorld);
      return g;
    });
    const merged = mergeGeometries(geos, false);
    if (!merged) throw new Error(`merge failed for ${list[0].name}`);
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    const first = list[0];
    const mesh = new THREE.Mesh(merged, first.material);
    mesh.name = `merged/${(first.material as THREE.Material).name}`;
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.layers.mask = first.layers.mask;
    mesh.userData = { merged: list.length, role: first.userData.role, emissiveCore: first.userData.emissiveCore };
    for (const m of list) { m.removeFromParent(); m.geometry.dispose(); }
    for (const g of geos) g.dispose();
    root.add(mesh);
  }
  let after = 0;
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !(o as THREE.InstancedMesh).isInstancedMesh && !o.userData.fx && !o.userData.isSky) after++; });
  return { meshesBefore: before, meshesAfter: after, groups: clusters };
}
