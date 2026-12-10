import * as THREE from 'three';

/**
 * Vertex attributes the wukong7r materials read:
 * - aOcc  (float): 1 = open surface, → 0 at contacts/crevices. Baked on the CPU.
 * - aGrain (vec3): timber/bark/culm grain axis in world space.
 * - aSeed (float): per-part random in [0, 1] (one value per stone / timber piece) for tone variation.
 * - aSway (float): metres above the plant's base (0 for everything rigid); drives wind sway.
 * Every mesh drawn with a wukong7r material must carry both.
 */
export function ensureMaterialAttributes(g: THREE.BufferGeometry, grain = new THREE.Vector3(0, 1, 0)): THREE.BufferGeometry {
  const n = g.attributes.position.count;
  if (!g.attributes.aOcc) g.setAttribute('aOcc', new THREE.Float32BufferAttribute(new Float32Array(n).fill(1), 1));
  if (!g.attributes.aSway) g.setAttribute('aSway', new THREE.Float32BufferAttribute(new Float32Array(n), 1));
  if (!g.attributes.aSeed) g.setAttribute('aSeed', new THREE.Float32BufferAttribute(new Float32Array(n).fill(0.5), 1));
  if (!g.attributes.aGrain) {
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([grain.x, grain.y, grain.z], i * 3);
    g.setAttribute('aGrain', new THREE.Float32BufferAttribute(a, 3));
  }
  return g;
}

/** World-space unit direction of a geometry's longest bounding-box axis after transform `m`. */
export function longestAxis(g: THREE.BufferGeometry, m?: THREE.Matrix4): THREE.Vector3 {
  g.computeBoundingBox();
  const s = g.boundingBox!.getSize(new THREE.Vector3());
  const axis = s.x >= s.y && s.x >= s.z ? new THREE.Vector3(1, 0, 0) : s.y >= s.z ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
  if (m) axis.transformDirection(m);
  return axis;
}

/**
 * Multiply aOcc of every vertex of `mesh` by `f(worldPos)` (values in [0, 1]).
 * Used to bake contact grime (height above support) and terrain skirts (distance to props).
 */
export function bakeOcc(mesh: THREE.Mesh, f: (p: THREE.Vector3, index: number) => number) {
  const g = mesh.geometry;
  ensureMaterialAttributes(g);
  mesh.updateWorldMatrix(true, false);
  const pos = g.attributes.position as THREE.BufferAttribute, occ = g.attributes.aOcc as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    occ.setX(i, occ.getX(i) * THREE.MathUtils.clamp(f(v, i), 0, 1));
  }
  occ.needsUpdate = true;
}
