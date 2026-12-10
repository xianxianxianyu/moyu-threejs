import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, stampAsset, tags } from './kit';
import type { MaterialLibrary, Slot } from './materials';

export interface PainterlyFoliageOptions {
  id: string;
  pos: [number, number, number];
  radius: [number, number, number]; // [rx, ry, rz]
  slot: Slot;
  seed: number;
  puffCount?: number;
}

/**
 * Lush Shinkai / Ghibli Painterly Foliage Cluster:
 * Built from 32–42 overlapping organically sculpted volumetric leaf puffs with
 * Radial-Upward Normal Transfer so anime cel-gradient shading wraps smoothly
 * across the billowing crown (bright sunlit yellow-green tops -> emerald midtone ->
 * luminous cobalt-teal shadows) with rich scalloped painterly edge silhouettes.
 */
export function createPainterlyFoliage(
  lib: MaterialLibrary,
  opts: PainterlyFoliageOptions,
): THREE.Group {
  const root = new THREE.Group();
  root.name = opts.id;
  root.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);

  const rand = mulberry32(opts.seed * 7919 + 17);
  const [rx, ry, rz] = opts.radius;
  const puffCount = opts.puffCount ?? 44;
  const geos: THREE.BufferGeometry[] = [];

  for (let i = 0; i < puffCount; i++) {
    // Golden-angle hemispherical distribution favoring billowing upper crown + wispy outer painterly puffs
    const isCore = i < 7;
    const isFringe = i >= puffCount - 10;
    const t = i / puffCount;
    const theta = i * 2.3999632 + (rand() - 0.5) * 0.45;
    const elev = isCore ? (rand() - 0.25) * 0.65 : -0.45 + Math.pow(rand(), 0.72) * 1.45;
    const radFrac = isCore ? 0.18 + rand() * 0.28 : isFringe ? 0.65 + rand() * 0.35 : 0.40 + rand() * 0.44;

    const px = Math.cos(theta) * Math.sqrt(Math.max(0.05, 1 - elev * elev * 0.55)) * rx * radFrac;
    const py = elev * ry * radFrac;
    const pz = Math.sin(theta) * Math.sqrt(Math.max(0.05, 1 - elev * elev * 0.55)) * rz * radFrac;

    const baseR = isCore ? 0.44 + rand() * 0.16 : isFringe ? 0.16 + rand() * 0.14 : 0.25 + rand() * 0.20;
    const sx = baseR * rx * (0.85 + rand() * 0.35);
    const sy = baseR * ry * (0.72 + rand() * 0.32);
    const sz = baseR * rz * (0.85 + rand() * 0.35);

    const g = new THREE.SphereGeometry(1, 14, 10);
    const nonIdx = g.toNonIndexed();
    g.dispose();

    const posAttr = nonIdx.attributes.position as THREE.BufferAttribute;
    const uvAttr = nonIdx.attributes.uv as THREE.BufferAttribute;
    const puffSeed = t;

    // Gentle organic painterly scallop deformation per puff vertex
    const ph1 = rand() * 6.28;
    const ph2 = rand() * 6.28;
    for (let k = 0; k < posAttr.count; k++) {
      let vx = posAttr.getX(k);
      let vy = posAttr.getY(k);
      let vz = posAttr.getZ(k);
      const bump =
        1.0 +
        0.13 * Math.sin(vx * 3.8 + ph1) * Math.cos(vz * 3.4 + ph2) +
        0.09 * Math.sin(vy * 4.5 + ph2);
      vx = vx * sx * bump + px;
      vy = vy * sy * bump + py;
      vz = vz * sz * bump + pz;
      posAttr.setXYZ(k, vx, vy, vz);
      uvAttr.setX(k, puffSeed);
    }
    nonIdx.computeVertexNormals();
    geos.push(nonIdx);
  }

  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) throw new Error(`painterlyFoliage merge failed for ${opts.id}`);

  // Compute cluster bounds & apply Radial-Upward Normal Transfer (Ghibli/Shinkai foliage secret!)
  merged.computeBoundingBox();
  const bb = merged.boundingBox!;
  const center = bb.getCenter(new THREE.Vector3());
  const halfSize = bb.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const posAttr = merged.attributes.position as THREE.BufferAttribute;
  const nrmAttr = merged.attributes.normal as THREE.BufferAttribute;
  const uvAttr = merged.attributes.uv as THREE.BufferAttribute;

  const origN = new THREE.Vector3();
  const macroN = new THREE.Vector3();
  const finalN = new THREE.Vector3();
  const minY = bb.min.y;
  const spanY = Math.max(bb.max.y - bb.min.y, 1e-4);

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vy = posAttr.getY(i);
    const vz = posAttr.getZ(i);

    origN.set(nrmAttr.getX(i), nrmAttr.getY(i), nrmAttr.getZ(i)).normalize();
    macroN
      .set(
        (vx - center.x) / Math.max(halfSize.x, 0.2),
        (vy - center.y) / Math.max(halfSize.y, 0.2) + 0.38,
        (vz - center.z) / Math.max(halfSize.z, 0.2),
      )
      .normalize();

    // 78% smooth macro dome normal + 22% local puff normal for cohesive painterly volume + scalloped edge catchlights
    finalN.copy(origN).lerp(macroN, 0.78).normalize();
    nrmAttr.setXYZ(i, finalN.x, finalN.y, finalN.z);

    // Encode normalized crown height in uv.y for top-to-bottom sunlit-to-teal anime foliage gradient
    const crownH = THREE.MathUtils.clamp((vy - minY) / spanY, 0, 1);
    uvAttr.setY(i, crownH);
  }
  nrmAttr.needsUpdate = true;
  uvAttr.needsUpdate = true;
  merged.computeBoundingSphere();

  const mesh = new THREE.Mesh(merged, lib.get(opts.slot));
  mesh.name = `${opts.id}:${opts.slot}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  tags(mesh).foliage = true;
  root.add(mesh);

  stampAsset(root, 'anime6r/painterlyFoliage', '1.0.0');
  return root;
}
