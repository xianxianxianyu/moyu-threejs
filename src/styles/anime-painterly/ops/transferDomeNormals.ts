import * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { float, length, min, smoothstep, uv, vec2 } from 'three/tsl';
import { lutFbm, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/**
 * Q3 Style Operator (`anime-painterly`): Gently cupped 2x2 painterly brush-leaf card with
 * unified outward-arched dome normals so crossed cards wrap light smoothly without X-card seams.
 */
export function createCuppedLeafCard(
  rotY: number,
  rotX: number,
  tiltZ: number,
  scaleX: number,
  scaleY: number,
): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(scaleX, scaleY, 2, 2);
  const nonIdx = g.toNonIndexed();
  g.dispose();

  const pos = nonIdx.attributes.position as THREE.BufferAttribute;
  const nrm = nonIdx.attributes.normal as THREE.BufferAttribute;
  const cupDepth = 0.14 * Math.min(scaleX, scaleY);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = x / Math.max(scaleX * 0.5, 1e-4);
    const ny = y / Math.max(scaleY * 0.5, 1e-4);
    const r2 = Math.min(1.5, nx * nx + ny * ny);
    const z = cupDepth * (1.0 - 0.72 * r2);
    pos.setXYZ(i, x, y, z);
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, tiltZ, 'YXZ'));
  m.makeRotationFromQuaternion(q);
  nonIdx.applyMatrix4(m);

  const tmpN = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    tmpN.set(x * 0.42, 0.28 + y * 0.42, 0.92).normalize();
    nrm.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
  }

  return nonIdx;
}

/**
 * Q3 Style Operator (`anime-painterly`): Build a 3-plane crossed & cupped painterly leaf-cluster
 * rosette geometry (24 tris/instance) with unified dome normals for zero edge-on card collapse.
 */
export function createLeafClusterRosetteGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    createCuppedLeafCard(0.0, 0.0, 0.0, 1.0, 0.92),
    createCuppedLeafCard(0.94, 0.22, 0.42, 0.88, 0.84),
    createCuppedLeafCard(-0.92, -0.18, -0.38, 0.88, 0.84),
  ];
  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  if (!merged) throw new Error('Failed to build leaf cluster rosette geometry');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

let sharedRosetteGeo: THREE.BufferGeometry | null = null;

/** Cached singleton base rosette geometry (clone before attaching per-instance buffers). */
export function getLeafClusterRosetteGeometry(): THREE.BufferGeometry {
  if (!sharedRosetteGeo) sharedRosetteGeo = createLeafClusterRosetteGeometry();
  return sharedRosetteGeo;
}

/**
 * Q3 Style Operator (`anime-painterly`): Spherical outward dome-normal transfer (`aDomeNormal`).
 * Computes the upward-biased canopy-center outward unit normal for an instance at normalized
 * ellipsoid coordinates `(nx, ny, nz)` so DoubleSide leaf clusters shade as plush billowing domes.
 */
export function computeCanopyDomeNormal(
  nx: number,
  ny: number,
  nz: number,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  target.set(nx, ny + 0.34, nz);
  if (target.lengthSq() < 1e-4) target.set(0, 1, 0);
  else target.normalize();
  return target;
}

export interface ScallopedLeafClusterResult {
  /** Procedural 7-lobe scalloped painterly alpha cutout in [0, 1] (pair with `alphaTest = 0.46`). */
  leafAlpha: F;
  /** Signed-like radial distance across the 7 leaf lobes (for outer tip highlight flecks). */
  lobeDist: F;
}

/**
 * Q3 Style Operator (`anime-painterly`): Procedural 7-lobe scalloped painterly leaf-spray cutout
 * in local card UV space, serrated with multi-frequency `VolumeNoiseLUT` brushwork.
 */
export function scallopedLeafClusterAlpha(P: V3, uvNode = uv()): ScallopedLeafClusterResult {
  const pUv = uvNode.sub(vec2(0.5, 0.5));
  const d0 = length(pUv.sub(vec2(0.0, 0.16))).div(0.22);
  const d1 = length(pUv.sub(vec2(-0.19, 0.10))).div(0.19);
  const d2 = length(pUv.sub(vec2(0.19, 0.11))).div(0.19);
  const d3 = length(pUv.sub(vec2(-0.24, -0.06))).div(0.18);
  const d4 = length(pUv.sub(vec2(0.23, -0.05))).div(0.18);
  const d5 = length(pUv.sub(vec2(-0.11, -0.18))).div(0.18);
  const d6 = length(pUv.sub(vec2(0.12, -0.17))).div(0.18);
  const lobeDist = min(min(d0, min(d1, d2)), min(min(d3, d4), min(d5, d6)));

  const edgeWarp = lutFbm(P.mul(4.8), 2).mul(0.28).add(lutNoise(P.mul(12.5)).mul(0.15));
  const dWarped = lobeDist.add(edgeWarp);
  const leafAlpha = float(1).sub(smoothstep(0.72, 1.02, dWarped));
  return { leafAlpha, lobeDist };
}
