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
 * Build a 3-plane crossed & gently cupped painterly leaf-cluster rosette geometry (24 tris/instance).
 *
 * Key Shinkai/Ghibli foliage principles:
 * - Zero smooth sphere/blob hulls: each canopy is composed 100% of layered organic brush-leaf clusters.
 * - Three intersecting slightly cupped cards (front + two +/-54 deg tilted crosses) ensure zero edge-on
 *   card disappearance from any angle (hero, closeup, aerial).
 * - ALL 3 cards share a unified outward-arched dome normal so lighting wraps softly without X-card seams.
 * - Local card UVs in [0, 1] x [0, 1] drive procedural 5-lobe scalloped painterly alpha-cutout in TSL.
 */
function createCuppedLeafCard(rotY: number, rotX: number, tiltZ: number, scaleX: number, scaleY: number): THREE.BufferGeometry {
  // 2x2 subdivided card (8 tris) gently cupped outward (+Z) like a hand-painted brush puff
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
    // Gentle forward dome cup so card silhouettes soften and intersect cleanly
    const z = cupDepth * (1.0 - 0.72 * r2);
    pos.setXYZ(i, x, y, z);
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, tiltZ, 'YXZ'));
  m.makeRotationFromQuaternion(q);
  nonIdx.applyMatrix4(m);

  // Unified outward-arched dome normal (shared across all 3 crossed planes -> zero X-card shading seams!)
  const tmpN = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    tmpN.set(x * 0.42, 0.28 + y * 0.42, 0.92).normalize();
    nrm.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
  }

  return nonIdx;
}

function createLeafClusterRosetteGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    // Primary outward-facing painterly brush card
    createCuppedLeafCard(0.0, 0.0, 0.0, 1.0, 0.92),
    // Crossed left-angled volumetric brush card
    createCuppedLeafCard(0.94, 0.22, 0.42, 0.88, 0.84),
    // Crossed right-angled volumetric brush card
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
function getLeafClusterRosetteGeometry(): THREE.BufferGeometry {
  if (!sharedRosetteGeo) sharedRosetteGeo = createLeafClusterRosetteGeometry();
  return sharedRosetteGeo;
}

interface SubBough {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  weight: number;
}

/**
 * Lush Makoto Shinkai / Ghibli Painterly Foliage Canopy (100% Layered Brush-Leaf Cluster Cards):
 * - ZERO smooth sphere or bread-loaf meshes!
 * - Builds every canopy from a single InstancedMesh draw call of 320–480 crossed, cupped,
 *   multi-lobed organic leaf-cluster rosettes distributed across billowing sub-boughs:
 *   - Deep interior pockets (low radialShell) -> cool jade-teal (#1d5d66) shadow depth
 *   - Mid-canopy billowing boughs -> fresh sunlit emerald (#62b859)
 *   - Sunlit upper-outer crown & airy fringe sprigs -> luminous warm lime-gold (#dff283) with sky gaps
 * - Attaches per-instance `aCanopy` (vec3: [crownH, radialShell, seed]) and `aDomeNormal` (vec3)
 *   so canopy-center normal transfer stays smooth and never flips on backfaces.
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
  const volumeScale = Math.cbrt(Math.max(0.5, (rx * ry * rz) / 8.0));

  // Scale cluster density cleanly with canopy volume (~380-540 instances per tree; ~4,500 across 10 trees)
  const boughCount = Math.max(9, Math.min(18, Math.round((opts.puffCount ?? 14) * 0.35) + 9));
  const clusterCount =
    opts.tuftCount ?? Math.max(360, Math.min(540, Math.round(430 * Math.pow(volumeScale, 0.45))));

  // 1. Sculpt billowing multi-bough architecture (no geometry emitted — pure spatial guide for leaf cards)
  const boughs: SubBough[] = [];
  // Central lower-mid support boughs (gives lush volume and cool jade-teal interior pockets)
  boughs.push({ x: 0.0, y: -0.08 * ry, z: 0.0, sx: rx * 0.56, sy: ry * 0.50, sz: rz * 0.56, weight: 1.5 });
  boughs.push({ x: -0.24 * rx, y: 0.24 * ry, z: 0.14 * rz, sx: rx * 0.46, sy: ry * 0.42, sz: rz * 0.46, weight: 1.2 });

  for (let i = 0; i < boughCount; i++) {
    const theta = i * 2.3999632 + (rand() - 0.5) * 0.52;
    const isTopCrown = i % 3 === 0;
    const isOverhang = i % 4 === 1;
    const elev = isTopCrown
      ? 0.28 + rand() * 0.56
      : isOverhang
        ? -0.34 + rand() * 0.45
        : -0.22 + rand() * 0.72;
    const radFrac = isTopCrown ? 0.34 + rand() * 0.36 : 0.46 + rand() * 0.38;
    const horiz = Math.sqrt(Math.max(0.08, 1.0 - elev * elev * 0.62));

    // Slight seaward (-X) painterly reaching overhang like Image #3 balcony trees
    const reachX = isOverhang ? -0.14 * rx : 0.0;
    const bx = Math.cos(theta) * horiz * rx * radFrac + reachX;
    const by = elev * ry * (0.68 + rand() * 0.22);
    const bz = Math.sin(theta) * horiz * rz * radFrac;

    const rScale = isTopCrown ? 0.30 + rand() * 0.16 : 0.32 + rand() * 0.18;
    boughs.push({
      x: bx,
      y: by,
      z: bz,
      sx: rx * rScale * (0.90 + rand() * 0.28),
      sy: ry * rScale * (0.76 + rand() * 0.26),
      sz: rz * rScale * (0.90 + rand() * 0.28),
      weight: isTopCrown ? 1.1 : 1.0,
    });
  }

  // Compute approximate canopy center & extents for canopy-center normal transfer
  const center = new THREE.Vector3(0, 0.05 * ry, 0);
  const invRx = 1.0 / Math.max(rx, 0.35);
  const invRy = 1.0 / Math.max(ry, 0.35);
  const invRz = 1.0 / Math.max(rz, 0.35);

  // Clone base rosette geometry so this InstancedMesh owns its per-instance attributes cleanly
  const geo = getLeafClusterRosetteGeometry().clone();
  const canopyData = new Float32Array(clusterCount * 3); // [crownH01, radialShell01, seed01]
  const domeNormalData = new Float32Array(clusterCount * 3); // outward canopy-center normal

  const mat = lib.get(opts.slot);
  const foliageMesh = new THREE.InstancedMesh(geo, mat, clusterCount);
  foliageMesh.name = `${opts.id}:leaf_clusters`;
  foliageMesh.castShadow = true;
  foliageMesh.receiveShadow = true;
  tags(foliageMesh).foliage = true;

  const dummy = new THREE.Object3D();
  const outDir = new THREE.Vector3();
  const cardDir = new THREE.Vector3();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const qAlign = new THREE.Quaternion();
  const qSpin = new THREE.Quaternion();

  // Base leaf cluster world scale tuned so individual painterly leaf tufts read finely even in closeup
  const avgR = (rx + ry + rz) / 3.0;
  const baseCardScale = Math.max(0.40, Math.min(1.02, avgR * 0.31));

  const coreCutoff = Math.floor(clusterCount * 0.22);
  const midCutoff = Math.floor(clusterCount * 0.72);

  for (let i = 0; i < clusterCount; i++) {
    const isInner = i < coreCutoff;
    const isOuterFringe = i >= midCutoff;

    // Pick a sub-bough (bias inner cards slightly toward central boughs, outer cards toward perimeter boughs)
    const bIdx = isInner
      ? Math.floor(rand() * Math.min(boughs.length, 6))
      : Math.floor(rand() * boughs.length);
    const b = boughs[bIdx];

    // Uniform direction on sphere, biased upward for sunlit top crowns
    const u = rand() * Math.PI * 2;
    const cosPhi = isOuterFringe ? -0.45 + rand() * 1.45 : -0.88 + rand() * 1.88;
    const clampedCos = Math.max(-1, Math.min(1, cosPhi));
    const sinPhi = Math.sqrt(Math.max(0, 1 - clampedCos * clampedCos));
    const dx = sinPhi * Math.cos(u);
    const dy = clampedCos;
    const dz = sinPhi * Math.sin(u);

    // Layer radial distance inside chosen sub-bough
    const shellT = isInner
      ? 0.12 + rand() * 0.44
      : isOuterFringe
        ? 0.86 + rand() * 0.32
        : 0.48 + rand() * 0.42;

    const tx = b.x + dx * b.sx * shellT;
    const ty = b.y + dy * b.sy * shellT;
    const tz = b.z + dz * b.sz * shellT;

    // Normalized position within overall canopy ellipsoid for smooth outward normal transfer
    const nx = (tx - center.x) * invRx;
    const ny = (ty - center.y) * invRy;
    const nz = (tz - center.z) * invRz;
    const macroDist = Math.sqrt(nx * nx + ny * ny + nz * nz);

    // Outward canopy-center dome normal (biased gently upward + sunward for plush Shinkai volume)
    outDir.set(nx, ny + 0.34, nz);
    if (outDir.lengthSq() < 1e-4) outDir.set(0, 1, 0);
    else outDir.normalize();

    // Slight organic jitter on card orientation (crossed geometry prevents edge-on artifacts!)
    cardDir
      .set(
        outDir.x + (rand() - 0.5) * 0.45,
        outDir.y + (rand() - 0.5) * 0.40,
        outDir.z + (rand() - 0.5) * 0.45,
      )
      .normalize();

    qAlign.setFromUnitVectors(zAxis, cardDir);
    qSpin.setFromAxisAngle(cardDir, rand() * Math.PI * 2);
    dummy.position.set(tx, ty, tz);
    dummy.quaternion.copy(qSpin).multiply(qAlign);

    // Inner cards are fuller to create rich deep-teal interior mass;
    // Outer fringe sprigs are smaller & airier to carve lacy sky gaps around silhouettes!
    const layerSizeMul = isInner
      ? 1.05 + rand() * 0.35
      : isOuterFringe
        ? 0.52 + rand() * 0.34
        : 0.78 + rand() * 0.38;
    const sx = baseCardScale * layerSizeMul * (0.88 + rand() * 0.28);
    const sy = baseCardScale * layerSizeMul * (0.82 + rand() * 0.28);
    const sz = baseCardScale * layerSizeMul * (0.85 + rand() * 0.24);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    foliageMesh.setMatrixAt(i, dummy.matrix);

    // Per-instance height & radial exposure for 3-stop Shinkai foliage cascade:
    // lime-gold (#dff283) upper-outer -> emerald (#62b859) mid -> cool jade-teal (#1d5d66) deep interior/underside
    const crownH01 = THREE.MathUtils.clamp((ny + 0.75) / 1.55, 0, 1);
    const radialShell01 = THREE.MathUtils.clamp(
      (isInner ? 0.10 : isOuterFringe ? 0.90 : 0.56) * 0.58 + macroDist * 0.42,
      0,
      1,
    );
    const seed01 = rand();

    const i3 = i * 3;
    canopyData[i3] = crownH01;
    canopyData[i3 + 1] = radialShell01;
    canopyData[i3 + 2] = seed01;

    domeNormalData[i3] = outDir.x;
    domeNormalData[i3 + 1] = outDir.y;
    domeNormalData[i3 + 2] = outDir.z;
  }

  geo.setAttribute('aCanopy', new THREE.InstancedBufferAttribute(canopyData, 3));
  geo.setAttribute('aDomeNormal', new THREE.InstancedBufferAttribute(domeNormalData, 3));
  foliageMesh.instanceMatrix.needsUpdate = true;
  foliageMesh.computeBoundingBox();
  foliageMesh.computeBoundingSphere();

  root.add(foliageMesh);
  stampAsset(root, 'anime6r/painterlyFoliage', '1.0.0');
  return root;
}
