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
  tuftCount?: number;
}

/**
 * Build a scalloped 5-lobe painterly Ghibli/Shinkai leaf-brush cluster tuft geometry.
 * Normals are biased outward (+Z) and smoothly arched so lighting wraps softly across the tuft
 * while the outer silhouette breaks up canopy edges into hand-painted brush strokes.
 */
function createLeafTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const lobes = [
    { x: 0.0, y: 0.08, z: 0.04, sx: 0.26, sy: 0.24, rz: 0.0 },
    { x: -0.22, y: 0.02, z: -0.02, sx: 0.21, sy: 0.18, rz: 0.35 },
    { x: 0.22, y: 0.02, z: -0.02, sx: 0.21, sy: 0.18, rz: -0.35 },
    { x: -0.12, y: -0.16, z: -0.03, sx: 0.18, sy: 0.16, rz: 0.65 },
    { x: 0.13, y: -0.15, z: -0.03, sx: 0.18, sy: 0.16, rz: -0.65 },
  ];
  for (const lb of lobes) {
    // 6-sided soft organic leaf petal disc (zero alpha-test cost, crisp painted silhouette!)
    const g = new THREE.CircleGeometry(1, 6);
    const nonIdx = g.toNonIndexed();
    g.dispose();
    nonIdx.scale(lb.sx, lb.sy, 1);
    nonIdx.rotateZ(lb.rz);
    nonIdx.translate(lb.x, lb.y, lb.z);
    // Gentle outward dome normal bias so leaf-card tufts catch sunlit lime highlights smoothly
    const nrm = nonIdx.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < nrm.count; i++) {
      nrm.setXYZ(i, lb.x * 0.45, 0.35 + lb.y * 0.45, 0.85);
    }
    parts.push(nonIdx);
  }
  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  if (!merged) throw new Error('Failed to build leaf tuft geometry');
  // Set uv.y = 0.82 so outer fringe tufts catch sunlit lime-yellow highlights cleanly
  const uvAttr = merged.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uvAttr.count; i++) {
    uvAttr.setY(i, 0.82);
  }
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

let sharedTuftGeo: THREE.BufferGeometry | null = null;
function getLeafTuftGeometry(): THREE.BufferGeometry {
  if (!sharedTuftGeo) sharedTuftGeo = createLeafTuftGeometry();
  return sharedTuftGeo;
}

/**
 * Lush Shinkai / Ghibli Painterly Foliage Cluster (R5 Upgraded):
 * 1. Normal-transferred volumetric leaf-puff core (42 organic overlapping puffs with 78% radial-upward normal transfer)
 * 2. InstancedMesh feathered brush-tuft leaf-card fringe (170 outward-facing scalloped painterly tufts orbiting
 *    the canopy rim & sunlit crown so silhouettes break up like painted Shinkai/Ghibli brushwork!)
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
  const puffCount = opts.puffCount ?? 42;
  const geos: THREE.BufferGeometry[] = [];
  const puffCenters: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];

  for (let i = 0; i < puffCount; i++) {
    const isCore = i < 7;
    const isFringe = i >= puffCount - 10;
    const t = i / puffCount;
    const theta = i * 2.3999632 + (rand() - 0.5) * 0.45;
    const elev = isCore ? (rand() - 0.25) * 0.65 : -0.45 + Math.pow(rand(), 0.72) * 1.45;
    const radFrac = isCore ? 0.18 + rand() * 0.28 : isFringe ? 0.62 + rand() * 0.34 : 0.40 + rand() * 0.44;

    const px = Math.cos(theta) * Math.sqrt(Math.max(0.05, 1 - elev * elev * 0.55)) * rx * radFrac;
    const py = elev * ry * radFrac;
    const pz = Math.sin(theta) * Math.sqrt(Math.max(0.05, 1 - elev * elev * 0.55)) * rz * radFrac;

    const baseR = isCore ? 0.42 + rand() * 0.16 : isFringe ? 0.16 + rand() * 0.13 : 0.24 + rand() * 0.19;
    const sx = baseR * rx * (0.85 + rand() * 0.32);
    const sy = baseR * ry * (0.72 + rand() * 0.30);
    const sz = baseR * rz * (0.85 + rand() * 0.32);
    puffCenters.push({ x: px, y: py, z: pz, sx, sy, sz });

    const g = new THREE.SphereGeometry(1, 13, 9);
    const nonIdx = g.toNonIndexed();
    g.dispose();

    const posAttr = nonIdx.attributes.position as THREE.BufferAttribute;
    const uvAttr = nonIdx.attributes.uv as THREE.BufferAttribute;
    const ph1 = rand() * 6.28;
    const ph2 = rand() * 6.28;
    for (let k = 0; k < posAttr.count; k++) {
      let vx = posAttr.getX(k);
      let vy = posAttr.getY(k);
      let vz = posAttr.getZ(k);
      const bump =
        1.0 +
        0.14 * Math.sin(vx * 3.8 + ph1) * Math.cos(vz * 3.4 + ph2) +
        0.10 * Math.sin(vy * 4.5 + ph2);
      vx = vx * sx * bump + px;
      vy = vy * sy * bump + py;
      vz = vz * sz * bump + pz;
      posAttr.setXYZ(k, vx, vy, vz);
      uvAttr.setX(k, t);
    }
    nonIdx.computeVertexNormals();
    geos.push(nonIdx);
  }

  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) throw new Error(`painterlyFoliage merge failed for ${opts.id}`);

  // Apply Radial-Upward Normal Transfer across the core canopy volume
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

    finalN.copy(origN).lerp(macroN, 0.80).normalize();
    nrmAttr.setXYZ(i, finalN.x, finalN.y, finalN.z);
    uvAttr.setY(i, THREE.MathUtils.clamp((vy - minY) / spanY, 0, 1));
  }
  nrmAttr.needsUpdate = true;
  uvAttr.needsUpdate = true;
  merged.computeBoundingSphere();

  const mat = lib.get(opts.slot);
  const coreMesh = new THREE.Mesh(merged, mat);
  coreMesh.name = `${opts.id}:core`;
  coreMesh.castShadow = true;
  coreMesh.receiveShadow = true;
  tags(coreMesh).foliage = true;
  root.add(coreMesh);

  // 2. Feathered brush-tuft leaf-card fringe (InstancedMesh, normal-transferred outward)
  const tuftCount = opts.tuftCount ?? 180;
  const tuftGeo = getLeafTuftGeometry();
  const fringe = new THREE.InstancedMesh(tuftGeo, mat, tuftCount);
  fringe.name = `${opts.id}:tuft_fringe`;
  fringe.castShadow = true;
  fringe.receiveShadow = true;
  tags(fringe).foliage = true;

  const dummy = new THREE.Object3D();
  const outDir = new THREE.Vector3();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const qAlign = new THREE.Quaternion();
  const qSpin = new THREE.Quaternion();

  for (let i = 0; i < tuftCount; i++) {
    // Anchor each painterly brush tuft on the outer surface of an existing canopy puff
    const pf = puffCenters[Math.floor(rand() * puffCenters.length)];
    const u = rand() * Math.PI * 2;
    const v = Math.acos(2 * rand() - 1);
    const dx = Math.sin(v) * Math.cos(u);
    const dy = Math.cos(v);
    const dz = Math.sin(v) * Math.sin(u);

    const tx = pf.x + dx * pf.sx * (0.92 + rand() * 0.22);
    const ty = pf.y + dy * pf.sy * (0.92 + rand() * 0.22);
    const tz = pf.z + dz * pf.sz * (0.92 + rand() * 0.22);

    // Orient tuft outward along the macro dome normal so vertex normals transfer seamlessly!
    outDir
      .set(
        (tx - center.x) / Math.max(halfSize.x, 0.2),
        (ty - center.y) / Math.max(halfSize.y, 0.2) + 0.35,
        (tz - center.z) / Math.max(halfSize.z, 0.2),
      )
      .normalize();

    qAlign.setFromUnitVectors(zAxis, outDir);
    qSpin.setFromAxisAngle(outDir, rand() * Math.PI * 2);
    dummy.position.set(tx, ty, tz);
    dummy.quaternion.copy(qSpin).multiply(qAlign);

    const s = (0.55 + rand() * 0.65) * Math.min(rx, ry, rz) * 0.42;
    dummy.scale.set(s * (0.9 + rand() * 0.35), s * (0.85 + rand() * 0.35), s);
    dummy.updateMatrix();
    fringe.setMatrixAt(i, dummy.matrix);
  }
  fringe.instanceMatrix.needsUpdate = true;
  fringe.computeBoundingBox();
  fringe.computeBoundingSphere();
  root.add(fringe);

  stampAsset(root, 'anime6r/painterlyFoliage', '1.0.0');
  return root;
}
