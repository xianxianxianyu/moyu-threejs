import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import { attribute } from 'three/tsl';

/**
 * Q1 Universal Contact Occlusion: Ensure a BufferGeometry carries the per-vertex `aOcc`
 * float attribute (1 = open surface, -> 0 at ground contacts, plinth skirts, and crevices).
 */
export function ensureContactOcclusion(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!g.attributes.aOcc) {
    const n = g.attributes.position.count;
    g.setAttribute('aOcc', new THREE.Float32BufferAttribute(new Float32Array(n).fill(1), 1));
  }
  return g;
}

/**
 * Q1 Universal Contact Occlusion: Multiply `aOcc` of every vertex of `mesh` by `f(worldPos, index)`
 * clamped to `[0, 1]`. Used to bake contact grime (height above support) and terrain skirts
 * (distance to rooted props) with zero runtime ray-marching cost.
 */
export function bakeOcc(mesh: THREE.Mesh, f: (p: THREE.Vector3, index: number) => number): void {
  const g = mesh.geometry;
  ensureContactOcclusion(g);
  mesh.updateWorldMatrix(true, false);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const occ = g.attributes.aOcc as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    occ.setX(i, occ.getX(i) * THREE.MathUtils.clamp(f(v, i), 0, 1));
  }
  occ.needsUpdate = true;
}

/**
 * Q1 Universal Contact Occlusion: TSL vertex attribute node reading per-vertex `aOcc` exposure.
 */
export const contactOccNode = (): Node<'float'> => attribute<'float'>('aOcc', 'float');
