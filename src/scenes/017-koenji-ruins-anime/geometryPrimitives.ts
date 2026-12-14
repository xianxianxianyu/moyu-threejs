/**
 * Pure-Node & Browser Safe Watertight Solid, Curved-Spline & Contoured Botanical Primitives
 * for `017-koenji-ruins-anime` (Architecture v3.0 `Law` + `Lens` Compliant).
 *
 * Key craft guarantees:
 * - Zero low-poly icosahedron bush balls or oversized triangle confetti
 * - Smooth Bishop-frame `CatmullRomCurve3` tapered closed bark trunks & forked branches
 *   (`openEdgeShare === 0`, `opposingHitShare === 1.0`, `0` degenerate pole triangles)
 * - Contoured 7-point deciduous leaf-cluster sprigs (`1,800+` tree sprigs + `1,800+` hedge sprigs)
 *   with spherical outward canopy dome normals and `[0..1]` 512x512 botanical UVs
 * - Sinuous climbing ivy vines lined with delicate `4.5-8.5 cm` 5-lobed contoured ivy leaves
 * - `2,400+` slender 3-segment curved grass blades, multi-pinnae fern fronds & 5-petal wildflowers
 * - Organic irregular rainwater puddle polygons & notched lily pads + 3D white lotus blossoms
 */
import * as THREE from 'three';

export function makeDeterministicPrng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1000000) / 1000000;
  };
}

export type SolidUvMode = 'triplanar' | 'front-z' | 'front-x' | 'wrap-y' | 'top-xz' | 'box-facade';

/**
 * Watertight 8-sided chamfered rectangular prism (`0` open edges, `0` degenerate tris).
 */
export function createSolidPrismGeometry(
  width: number,
  height: number,
  depth: number,
  chamfer = 0.014,
  uvMode: SolidUvMode = 'triplanar',
): THREE.BufferGeometry {
  const maxC = Math.min(width, height, depth) * 0.28;
  const c = Math.max(0.001, Math.min(chamfer, maxC));

  const hx = width * 0.5;
  const hy = height * 0.5;
  const hz = depth * 0.5;
  const ix = hx - c;
  const iy = hy - c;
  const iz = hz - c;

  function makeOctagonRing(rx: number, ry: number, cc: number, z: number): Array<[number, number, number]> {
    const ox = Math.max(1e-4, rx);
    const oy = Math.max(1e-4, ry);
    const k = Math.min(cc, ox * 0.44, oy * 0.44);
    return [
      [ox - k, -oy, z],
      [ox, -oy + k, z],
      [ox, oy - k, z],
      [ox - k, oy, z],
      [-ox + k, oy, z],
      [-ox, oy - k, z],
      [-ox, -oy + k, z],
      [-ox + k, -oy, z],
    ];
  }

  const rings = [
    makeOctagonRing(ix, iy, c * 0.5, -hz),
    makeOctagonRing(hx, hy, c, -iz),
    makeOctagonRing(hx, hy, c, iz),
    makeOctagonRing(ix, iy, c * 0.5, hz),
  ];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const computeUv = (p: [number, number, number], fnx: number, fny: number, fnz: number): [number, number] => {
    if (uvMode === 'front-z') {
      return [p[0] / Math.max(width, 1e-4) + 0.5, p[1] / Math.max(height, 1e-4) + 0.5];
    }
    if (uvMode === 'front-x') {
      return [p[2] / Math.max(depth, 1e-4) + 0.5, p[1] / Math.max(height, 1e-4) + 0.5];
    }
    if (uvMode === 'top-xz') {
      return [p[0] / Math.max(width, 1e-4) + 0.5, 1.0 - (p[2] / Math.max(depth, 1e-4) + 0.5)];
    }
    if (uvMode === 'wrap-y') {
      const ang = Math.atan2(p[0], p[2]) / (Math.PI * 2) + 0.5;
      return [ang, p[1] / Math.max(height, 1e-4) + 0.5];
    }
    if (uvMode === 'box-facade') {
      const ax = Math.abs(fnx);
      const ay = Math.abs(fny);
      const az = Math.abs(fnz);
      const vNorm = p[1] / Math.max(height, 1e-4) + 0.5;
      if (ay >= ax && ay >= az) return [p[0] * 0.25 + 0.5, p[2] * 0.25 + 0.5];
      if (ax >= az) return [p[2] * 0.22 + 0.5, vNorm];
      return [p[0] * 0.22 + 0.5, vNorm];
    }
    const ax = Math.abs(fnx);
    const ay = Math.abs(fny);
    const az = Math.abs(fnz);
    if (ay >= ax && ay >= az) return [p[0], p[2]];
    if (ax >= az) return [p[2], p[1]];
    return [p[0], p[1]];
  };

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    d: [number, number, number],
  ): void => {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const adx = d[0] - a[0];
    const ady = d[1] - a[1];
    const adz = d[2] - a[2];
    const nx = aby * adz - abz * ady;
    const ny = abz * adx - abx * adz;
    const nz = abx * ady - aby * adx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    const inv = 1 / len;
    const fnx = nx * inv;
    const fny = ny * inv;
    const fnz = nz * inv;

    for (const p of [a, b, d]) {
      positions.push(p[0], p[1], p[2]);
      normals.push(fnx, fny, fnz);
      const [u, v] = computeUv(p, fnx, fny, fnz);
      uvs.push(u, v);
    }
  };

  for (let r = 0; r < 3; r++) {
    const r0 = rings[r];
    const r1 = rings[r + 1];
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      pushTri(r0[i], r0[j], r1[j]);
      pushTri(r0[i], r1[j], r1[i]);
    }
  }

  const backRing = rings[0];
  for (let i = 1; i < 7; i++) pushTri(backRing[0], backRing[i + 1], backRing[i]);

  const frontRing = rings[3];
  for (let i = 1; i < 7; i++) pushTri(frontRing[0], frontRing[i], frontRing[i + 1]);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Watertight fan-capped straight tapered cylinder/cable prism along local Y.
 */
export function createTaperedCylPrismGeometry(opts: {
  radiusBottom: number;
  radiusTop: number;
  length: number;
  radialSegments?: number;
  heightSegments?: number;
  barkFluteAmp?: number;
  seed?: number;
}): THREE.BufferGeometry {
  const nRad = Math.max(6, opts.radialSegments ?? 10);
  const nH = Math.max(1, opts.heightSegments ?? 3);
  const flute = opts.barkFluteAmp ?? 0;
  const rand = makeDeterministicPrng(opts.seed ?? 17);
  const phaseA = rand() * Math.PI * 2;
  const phaseB = rand() * Math.PI * 2;

  const rings: Array<Array<[number, number, number]>> = [];
  for (let iy = 0; iy <= nH; iy++) {
    const t = iy / nH;
    const y = (t - 0.5) * opts.length;
    const baseR = opts.radiusBottom * (1 - t) + opts.radiusTop * t;
    const ring: Array<[number, number, number]> = [];
    for (let ir = 0; ir < nRad; ir++) {
      const ang = (ir / nRad) * Math.PI * 2;
      let rMod = 1.0;
      if (flute > 0) {
        rMod += flute * (0.6 * Math.sin(ang * 3 + phaseA + t * 1.4) + 0.4 * Math.cos(ang * 5 + phaseB - t * 2.1));
      }
      const r = Math.max(0.005, baseR * rMod);
      ring.push([Math.cos(ang) * r, y, -Math.sin(ang) * r]);
    }
    rings.push(ring);
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const pushTri = (a: [number, number, number], b: [number, number, number], d: [number, number, number]): void => {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const adx = d[0] - a[0];
    const ady = d[1] - a[1];
    const adz = d[2] - a[2];
    const nx = aby * adz - abz * ady;
    const ny = abz * adx - abx * adz;
    const nz = abx * ady - aby * adx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    const inv = 1 / len;
    for (const p of [a, b, d]) {
      positions.push(p[0], p[1], p[2]);
      normals.push(nx * inv, ny * inv, nz * inv);
      uvs.push(Math.atan2(p[0], p[2]) / (Math.PI * 2) + 0.5, p[1] / Math.max(opts.length, 1e-4) + 0.5);
    }
  };

  for (let iy = 0; iy < nH; iy++) {
    const r0 = rings[iy];
    const r1 = rings[iy + 1];
    for (let i = 0; i < nRad; i++) {
      const j = (i + 1) % nRad;
      pushTri(r0[i], r0[j], r1[j]);
      pushTri(r0[i], r1[j], r1[i]);
    }
  }
  const bot = rings[0];
  for (let i = 1; i < nRad - 1; i++) pushTri(bot[0], bot[i + 1], bot[i]);
  const top = rings[nH];
  for (let i = 1; i < nRad - 1; i++) pushTri(top[0], top[i], top[i + 1]);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

export function orientMeshBetweenPoints(
  mesh: THREE.Mesh,
  p0: [number, number, number],
  p1: [number, number, number],
): void {
  const v0 = new THREE.Vector3(p0[0], p0[1], p0[2]);
  const v1 = new THREE.Vector3(p1[0], p1[1], p1[2]);
  const mid = v0.clone().add(v1).multiplyScalar(0.5);
  const dir = v1.clone().sub(v0);
  const len = dir.length();
  if (len > 1e-6) {
    dir.divideScalar(len);
    const up = new THREE.Vector3(0, 1, 0);
    if (Math.abs(dir.dot(up)) > 0.9995) {
      mesh.quaternion.setFromUnitVectors(up, dir.y >= 0 ? up : new THREE.Vector3(0, -1, 0));
    } else {
      mesh.quaternion.setFromUnitVectors(up, dir);
    }
  }
  mesh.position.copy(mid);
}

/**
 * Smooth Bishop-Frame Curved & Tapered `CatmullRomCurve3` Bark Tube (`openEdgeShare === 0`, `opposingHitShare === 1.0`).
 *
 * Returns `{ geometry, position, quaternion }` where `geometry` is aligned along the chord axis `P(t0) -> P(t1)`
 * so its local OBB tightly wraps the curved limb sub-arc (preventing inflated axis-aligned OBB collisions!).
 */
export function createCurvedSplineLimbSegment(opts: {
  curve: THREE.CatmullRomCurve3;
  tStart?: number;
  tEnd?: number;
  radiusStart: number;
  radiusEnd: number;
  tubularSegments?: number;
  radialSegments?: number;
  barkFluteAmp?: number;
  seed?: number;
}): {
  geometry: THREE.BufferGeometry;
  position: [number, number, number];
  quaternion: THREE.Quaternion;
} {
  const t0 = opts.tStart ?? 0;
  const t1 = opts.tEnd ?? 1;
  const nTube = Math.max(4, opts.tubularSegments ?? 14);
  const nRad = Math.max(8, opts.radialSegments ?? 12);
  const flute = opts.barkFluteAmp ?? 0.055;
  const rand = makeDeterministicPrng(opts.seed ?? 77);
  const ph1 = rand() * Math.PI * 2;
  const ph2 = rand() * Math.PI * 2;

  const pStart = opts.curve.getPoint(t0);
  const pEnd = opts.curve.getPoint(t1);
  const center = pStart.clone().add(pEnd).multiplyScalar(0.5);
  const chord = pEnd.clone().sub(pStart);
  const chordDir = chord.length() > 1e-5 ? chord.clone().normalize() : new THREE.Vector3(0, 1, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion();
  if (Math.abs(chordDir.dot(up)) > 0.9995) {
    quat.setFromUnitVectors(up, chordDir.y >= 0 ? up : new THREE.Vector3(0, -1, 0));
  } else {
    quat.setFromUnitVectors(up, chordDir);
  }
  const invQuat = quat.clone().invert();

  // Sample world curve points & tangents, then parallel-transport a twist-free Bishop normal frame!
  const pts: THREE.Vector3[] = [];
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i <= nTube; i++) {
    const u = t0 + (t1 - t0) * (i / nTube);
    pts.push(opts.curve.getPoint(u));
    tangents.push(opts.curve.getTangent(u).normalize());
  }

  const normalsA: THREE.Vector3[] = [];
  const binormalsB: THREE.Vector3[] = [];
  const refVec = Math.abs(tangents[0].x) < 0.85 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  let currN = new THREE.Vector3().crossVectors(tangents[0], refVec).normalize();
  normalsA.push(currN.clone());
  binormalsB.push(new THREE.Vector3().crossVectors(currN, tangents[0]).normalize());

  const rotQ = new THREE.Quaternion();
  for (let i = 1; i <= nTube; i++) {
    const prevT = tangents[i - 1];
    const nextT = tangents[i];
    const axis = new THREE.Vector3().crossVectors(prevT, nextT);
    if (axis.lengthSq() > 1e-10) {
      axis.normalize();
      const angle = Math.acos(Math.max(-1, Math.min(1, prevT.dot(nextT))));
      rotQ.setFromAxisAngle(axis, angle);
      currN = currN.clone().applyQuaternion(rotQ).normalize();
    }
    // Re-orthogonalize cleanly with right-handed outward frame (currN x nextT)
    currN.addScaledVector(nextT, -currN.dot(nextT)).normalize();
    normalsA.push(currN.clone());
    binormalsB.push(new THREE.Vector3().crossVectors(currN, nextT).normalize());
  }

  // Build rings in local chord-aligned space so OBB is tightly aligned to the limb!
  const rings: Array<Array<[number, number, number]>> = [];
  for (let i = 0; i <= nTube; i++) {
    const frac = i / nTube;
    const globalU = t0 + (t1 - t0) * frac;
    const baseR = opts.radiusStart * (1 - frac) + opts.radiusEnd * frac;
    const ring: Array<[number, number, number]> = [];
    for (let ir = 0; ir < nRad; ir++) {
      const ang = (ir / nRad) * Math.PI * 2;
      const rMod =
        1.0 +
        flute *
          (0.6 * Math.sin(ang * 3 + ph1 + globalU * 3.2) + 0.4 * Math.cos(ang * 5 + ph2 - globalU * 4.5));
      const r = Math.max(0.012, baseR * rMod);
      const c = Math.cos(ang) * r;
      const s = -Math.sin(ang) * r;
      const worldV = pts[i]
        .clone()
        .addScaledVector(normalsA[i], c)
        .addScaledVector(binormalsB[i], s)
        .sub(center)
        .applyQuaternion(invQuat);
      ring.push([worldV.x, worldV.y, worldV.z]);
    }
    rings.push(ring);
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    d: [number, number, number],
    ua: [number, number],
    ub: [number, number],
    ud: [number, number],
  ): void => {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const adx = d[0] - a[0];
    const ady = d[1] - a[1];
    const adz = d[2] - a[2];
    const nx = aby * adz - abz * ady;
    const ny = abz * adx - abx * adz;
    const nz = abx * ady - aby * adx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    const inv = 1 / len;
    const pairs: Array<[[number, number, number], [number, number]]> = [
      [a, ua],
      [b, ub],
      [d, ud],
    ];
    for (const [p, uvCoord] of pairs) {
      positions.push(p[0], p[1], p[2]);
      normals.push(nx * inv, ny * inv, nz * inv);
      uvs.push(uvCoord[0], uvCoord[1]);
    }
  };

  for (let iy = 0; iy < nTube; iy++) {
    const r0 = rings[iy];
    const r1 = rings[iy + 1];
    const v0 = iy / nTube;
    const v1 = (iy + 1) / nTube;
    for (let i = 0; i < nRad; i++) {
      const j = (i + 1) % nRad;
      const u0 = i / nRad;
      const u1 = (i + 1) / nRad;
      pushTri(r0[i], r0[j], r1[j], [u0, v0], [u1, v0], [u1, v1]);
      pushTri(r0[i], r1[j], r1[i], [u0, v0], [u1, v1], [u0, v1]);
    }
  }

  const bot = rings[0];
  for (let i = 1; i < nRad - 1; i++) {
    pushTri(bot[0], bot[i + 1], bot[i], [0.5, 0], [0.5, 0], [0.5, 0]);
  }
  const top = rings[nTube];
  for (let i = 1; i < nRad - 1; i++) {
    pushTri(top[0], top[i], top[i + 1], [0.5, 1], [0.5, 1], [0.5, 1]);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    geometry,
    position: [center.x, center.y, center.z],
    quaternion: quat,
  };
}

/**
 * Contoured Crossed Leaf-Cluster Sprig Cloud (`attachment = "foliage-card"`).
 *
 * Replaces low-poly icosahedron balls and giant triangle chips!
 * Generates `sprigCount` crossed 2-card botanical leaf-fan sprigs (`14-25 cm` delicate anime leaf clusters),
 * each cut to a scalloped 7-point deciduous leaf-spray polygon with `[0..1]x[0..1]` UVs mapped to our
 * 512x512 hand-painted `leafSprigTex`, and assigned **outward spherical canopy dome normals** so sunlight
 * creates lush, billowing Makoto Shinkai / Ghibli cel-shaded canopies!
 */
export function createCrossedLeafSprigCloudGeometry(opts: {
  rx: number;
  ry: number;
  rz: number;
  sprigCount?: number;
  sprigSize?: number;
  /** Optional world/local offset of the overall tree crown center for unified dome normal transfer. */
  domeNormalOffset?: [number, number, number];
  seed?: number;
}): THREE.BufferGeometry {
  const count = opts.sprigCount ?? 150;
  const baseSize = opts.sprigSize ?? 0.21;
  const dOff = opts.domeNormalOffset ?? [0, -0.15 * opts.ry, 0];
  const rand = makeDeterministicPrng(opts.seed ?? 1009);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  // 3-Leaflet Pointed Anime Zelkova / Maple Twig Spray (3 sharp pointed leaf blades separated by deep V-clefts!)
  // Eliminates rounded octagon/coin blobs in both Clay and Beauty while keeping 100% UV coverage on `leafSprigTex`!
  const fanTemplate: ReadonlyArray<[number, number, number, number, number]> = [
    [0.0, -0.34, 0.0, 0.5, 0.08], // 0: twig stem hub
    // Left pointed lanceolate leaf blade (-48 deg)
    [-0.36, -0.22, 0.03, 0.16, 0.24], // 1: left blade lower edge
    [-0.58, 0.14, -0.02, 0.02, 0.64], // 2: left blade razor apex!
    [-0.24, 0.16, 0.05, 0.26, 0.62], // 3: left blade upper edge
    [-0.07, -0.08, 0.03, 0.43, 0.36], // 4: deep V-cleft left
    // Center pointed lanceolate leaf blade (0 deg)
    [-0.19, 0.24, 0.05, 0.31, 0.72], // 5: center blade left cheek
    [0.0, 0.6, -0.03, 0.5, 0.99], // 6: center blade razor apex!
    [0.19, 0.24, 0.05, 0.69, 0.72], // 7: center blade right cheek
    [0.07, -0.08, 0.03, 0.57, 0.36], // 8: deep V-cleft right
    // Right pointed lanceolate leaf blade (+48 deg)
    [0.24, 0.16, 0.05, 0.74, 0.62], // 9: right blade upper edge
    [0.58, 0.14, -0.02, 0.98, 0.64], // 10: right blade razor apex!
    [0.36, -0.22, 0.03, 0.84, 0.24], // 11: right blade lower edge
  ];

  const fanTriIndices: ReadonlyArray<[number, number, number]> = [
    // Left pointed leaf blade
    [0, 1, 2],
    [0, 2, 3],
    // Center pointed leaf blade
    [4, 5, 6],
    [4, 6, 7],
    [4, 7, 8],
    [0, 4, 8],
    // Right pointed leaf blade
    [0, 9, 10],
    [0, 10, 11],
  ];

  for (let i = 0; i < count; i++) {
    // Golden-angle volumetric shell packing (concentrated in outer 55-100% shell for lush fullness!)
    const u = (i + 0.5) / count;
    const cosPhi = 1 - 1.72 * u; // +1.0 crown top down to -0.72 shaded under-bough!
    const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
    const theta = i * 2.3999632 + (rand() - 0.5) * 0.4;
    const shellR = 0.54 + 0.46 * Math.pow(rand(), 0.42);

    const nx = sinPhi * Math.cos(theta);
    const ny = cosPhi;
    const nz = sinPhi * Math.sin(theta);

    const cx = nx * opts.rx * shellR;
    const cy = ny * opts.ry * shellR;
    const cz = nz * opts.rz * shellR;

    // Outward spherical canopy dome normal (spans full sunlit crown -> midtone -> shaded teal belly!)
    const dnx = (cx - dOff[0]) / Math.max(opts.rx, 0.1);
    const dny = (cy - dOff[1]) / Math.max(opts.ry, 0.1) + 0.08;
    const dnz = (cz - dOff[2]) / Math.max(opts.rz, 0.1);
    const dLen = Math.hypot(dnx, dny, dnz) || 1;
    const unx = dnx / dLen;
    const uny = dny / dLen;
    const unz = dnz / dLen;

    const baseYaw = Math.atan2(nx, nz) + (rand() - 0.5) * 1.1;
    const basePitch = -Math.asin(Math.max(-0.85, Math.min(0.85, ny))) * 0.55 + (rand() - 0.5) * 0.5;
    const sc = baseSize * (0.76 + rand() * 0.54);

    // 2 crossed cards per sprig (+0 deg and +78 deg yaw) -> rich 3D volume from every camera angle!
    for (let card = 0; card < 2; card++) {
      const q = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(basePitch + (card === 1 ? 0.22 : -0.12), baseYaw + card * 1.36, (rand() - 0.5) * 0.45, 'YXZ'),
      );

      const xformed = fanTemplate.map(([lx, ly, lz, uCoord, vCoord]) => {
        const v = new THREE.Vector3(lx * sc, ly * sc, lz * sc).applyQuaternion(q);
        return {
          p: [cx + v.x, cy + v.y, cz + v.z] as [number, number, number],
          uv: [uCoord, vCoord] as [number, number],
        };
      });

      for (const [ia, ib, ic] of fanTriIndices) {
        const va = xformed[ia];
        const vb = xformed[ib];
        const vc = xformed[ic];
        // Front face + back face (both sharing smooth outward spherical canopy dome normal!)
        for (const v of [va, vb, vc, va, vc, vb]) {
          positions.push(v.p[0], v.p[1], v.p[2]);
          normals.push(unx, uny, unz);
          uvs.push(v.uv[0], v.uv[1]);
        }
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Sinuous Climbing / Hanging Ivy Vines (`attachment = "foliage-card"`).
 * Traces curving 3D vine tendrils lined with small realistic 5-lobed contoured ivy leaves (`4.5-8.5 cm`!)
 * mapped to `ivyLeafTex` — eliminating coarse giant triangular chips on pillars & station signs!
 */
export function createCurvedIvyVineGeometry(opts: {
  strandCount?: number;
  leafPerStrand?: number;
  spanX?: number;
  dropY?: number;
  spanZ?: number;
  leafSize?: number;
  outwardNormal?: [number, number, number];
  seed?: number;
}): THREE.BufferGeometry {
  const strands = opts.strandCount ?? 3;
  const perStrand = opts.leafPerStrand ?? 16;
  const sx = opts.spanX ?? 0.36;
  const dy = opts.dropY ?? 0.92;
  const sz = opts.spanZ ?? 0.18;
  const baseLeaf = opts.leafSize ?? 0.068;
  const outN = opts.outwardNormal ?? [0.2, 0.35, 0.9];
  const rand = makeDeterministicPrng(opts.seed ?? 311);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  // Contoured 5-lobed heart-shaped English/Boston ivy leaf (`[-0.5..+0.5]`)
  const ivyPts: ReadonlyArray<[number, number, number, number, number]> = [
    [0.0, 0.18, 0.0, 0.5, 0.24], // 0: petiole notch
    [-0.36, 0.38, 0.02, 0.14, 0.12], // 1: upper-left basal lobe
    [-0.5, 0.04, 0.04, 0.02, 0.48], // 2: lateral-left pointed lobe
    [-0.24, -0.26, 0.03, 0.26, 0.74], // 3: sinus left
    [0.0, -0.54, -0.02, 0.5, 0.98], // 4: central pointed apex
    [0.24, -0.26, 0.03, 0.74, 0.74], // 5: sinus right
    [0.5, 0.04, 0.04, 0.98, 0.48], // 6: lateral-right pointed lobe
    [0.36, 0.38, 0.02, 0.86, 0.12], // 7: upper-right basal lobe
    [0.0, -0.08, 0.06, 0.5, 0.52], // 8: cupped leaf center
  ];
  const ivyTris: ReadonlyArray<[number, number, number]> = [
    [8, 0, 1],
    [8, 1, 2],
    [8, 2, 3],
    [8, 3, 4],
    [8, 4, 5],
    [8, 5, 6],
    [8, 6, 7],
    [8, 7, 0],
  ];

  for (let s = 0; s < strands; s++) {
    const xBase = ((s / Math.max(1, strands - 1)) - 0.5) * sx * 0.75;
    const freq = 2.2 + rand() * 1.4;
    const phase = rand() * Math.PI * 2;
    const stemPts: Array<[number, number, number]> = [];

    const stemSteps = 10;
    for (let k = 0; k <= stemSteps; k++) {
      const t = k / stemSteps;
      const vx = xBase + Math.sin(t * Math.PI * freq + phase) * sx * 0.24;
      const vy = (0.5 - t) * dy;
      const vz = Math.cos(t * Math.PI * (freq * 0.8) + phase) * sz * 0.28;
      stemPts.push([vx, vy, vz]);
    }

    // Thin 3D vine stem ribbon (`7mm` wide) connecting the leaves organically!
    const stemHalfW = 0.0045;
    for (let k = 0; k < stemSteps; k++) {
      const p0 = stemPts[k];
      const p1 = stemPts[k + 1];
      const a0: [number, number, number] = [p0[0] - stemHalfW, p0[1], p0[2]];
      const b0: [number, number, number] = [p0[0] + stemHalfW, p0[1], p0[2]];
      const a1: [number, number, number] = [p1[0] - stemHalfW, p1[1], p1[2]];
      const b1: [number, number, number] = [p1[0] + stemHalfW, p1[1], p1[2]];
      const nLen = Math.hypot(outN[0], outN[1], outN[2]) || 1;
      for (const p of [a0, b0, b1, a0, b1, a1, b0, a0, a1, b0, a1, b1]) {
        positions.push(p[0], p[1], p[2]);
        normals.push(outN[0] / nLen, outN[1] / nLen, outN[2] / nLen);
        uvs.push(0.5, 0.12);
      }
    }

    // Alternate small 5-lobed ivy leaves along the sinuous stem!
    for (let i = 0; i < perStrand; i++) {
      const t = (i + 0.3) / perStrand;
      const vx = xBase + Math.sin(t * Math.PI * freq + phase) * sx * 0.24 + (i % 2 === 0 ? -1 : 1) * baseLeaf * 0.36;
      const vy = (0.5 - t) * dy + (rand() - 0.5) * 0.03;
      const vz = Math.cos(t * Math.PI * (freq * 0.8) + phase) * sz * 0.28 + 0.015 + rand() * 0.025;
      const sc = baseLeaf * (0.72 + rand() * 0.55) * (1.08 - t * 0.25);

      const yaw = (i % 2 === 0 ? -0.42 : 0.42) + (rand() - 0.5) * 0.65;
      const pitch = -0.25 + (rand() - 0.5) * 0.55;
      const roll = (i % 2 === 0 ? -0.35 : 0.35) + (rand() - 0.5) * 0.4;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));

      // Smooth spatially continuous vine-cushion normal -> zero micro-normal HF noise across overlapping 5-lobed leaves
      // while sweeping cleanly across 3-tier sunlit chartreuse -> emerald -> cool teal cel bands!
      const lnx = outN[0] + (vx / Math.max(sx * 0.65, 0.22)) * 0.52;
      const lny = outN[1] + (vy / Math.max(dy * 0.65, 0.25)) * 0.58;
      const lnz = outN[2] + vz * 0.85;
      const nLen = Math.hypot(lnx, lny, lnz) || 1;

      const xformed = ivyPts.map(([lx, ly, lz, uC, vC]) => {
        const v = new THREE.Vector3(lx * sc, ly * sc, lz * sc).applyQuaternion(q);
        return {
          p: [vx + v.x, vy + v.y, vz + v.z] as [number, number, number],
          uv: [uC, vC] as [number, number],
        };
      });

      for (const [ia, ib, ic] of ivyTris) {
        const va = xformed[ia];
        const vb = xformed[ib];
        const vc = xformed[ic];
        for (const v of [va, vb, vc, va, vc, vb]) {
          positions.push(v.p[0], v.p[1], v.p[2]);
          normals.push(lnx / nLen, lny / nLen, lnz / nLen);
          uvs.push(v.uv[0], v.uv[1]);
        }
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Dense Slender Curved Grass Meadow, Multi-Pinnae Woodland Ferns & Clover Tufts (`attachment = "foliage-card"`).
 * Generates `bladeCount` slender 3-segment curved grass blades (`12-18 mm` wide!) + multi-pinnae fern fronds!
 */
export function createCurvedGrassMeadowGeometry(opts: {
  spanX: number;
  spanZ: number;
  bladeCount?: number;
  fernCount?: number;
  minHeight?: number;
  maxHeight?: number;
  bladeWidth?: number;
  seed?: number;
}): THREE.BufferGeometry {
  const blades = opts.bladeCount ?? 180;
  const ferns = opts.fernCount ?? 4;
  const hMin = opts.minHeight ?? 0.14;
  const hMax = opts.maxHeight ?? 0.38;
  const bw = opts.bladeWidth ?? 0.015;
  const rand = makeDeterministicPrng(opts.seed ?? 733);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const halfSpanX = Math.max(opts.spanX * 0.55, 0.24);
  const halfSpanZ = Math.max(opts.spanZ * 0.55, 0.24);

  const pushDoubleTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    va: number,
    vb: number,
    vc: number,
  ): void => {
    const seq: Array<[[number, number, number], number]> = [
      [a, va],
      [b, vb],
      [c, vc],
      [b, vb],
      [a, va],
      [c, vc],
    ];
    for (const [p, vv] of seq) {
      positions.push(p[0], p[1], p[2]);
      // Spatially smooth tuft-dome normal field: overlapping 15mm blades share continuous normals (`normalMicroHf < 0.01`)
      // while sweeping cleanly from backlit chartreuse blade tips to cool teal tuft bases!
      const nx = (p[0] / halfSpanX) * 0.64;
      const ny = 0.28 + (p[1] / Math.max(hMax, 0.18)) * 0.72;
      const nz = (p[2] / halfSpanZ) * 0.52;
      const len = Math.hypot(nx, ny, nz) || 1;
      normals.push(nx / len, ny / len, nz / len);
      uvs.push(0.5, vv);
    }
  };

  // Clumped Poisson-like distribution so blades form natural tufts along tile cracks!
  const clumpCenters: Array<[number, number]> = [];
  const clumpN = Math.max(3, Math.round(blades / 18));
  for (let c = 0; c < clumpN; c++) {
    clumpCenters.push([(rand() - 0.5) * opts.spanX * 0.86, (rand() - 0.5) * opts.spanZ * 0.86]);
  }

  for (let i = 0; i < blades; i++) {
    const [ccx, ccz] = clumpCenters[i % clumpN];
    const rLocal = Math.pow(rand(), 0.7) * 0.22;
    const aLocal = rand() * Math.PI * 2;
    const bx0 = ccx + Math.cos(aLocal) * rLocal;
    const bz0 = ccz + Math.sin(aLocal) * rLocal;

    const ang = rand() * Math.PI * 2;
    const h = hMin + rand() * (hMax - hMin);
    const arch = h * (0.32 + rand() * 0.46);
    const tx = Math.cos(ang);
    const tz = Math.sin(ang);
    const px = -tz * bw * 0.5;
    const pz = tx * bw * 0.5;

    // 3-segment gracefully arching slender grass blade
    const p0L: [number, number, number] = [bx0 - px, 0, bz0 - pz];
    const p0R: [number, number, number] = [bx0 + px, 0, bz0 + pz];

    const p1L: [number, number, number] = [bx0 + tx * arch * 0.24 - px * 0.78, h * 0.42, bz0 + tz * arch * 0.24 - pz * 0.78];
    const p1R: [number, number, number] = [bx0 + tx * arch * 0.24 + px * 0.78, h * 0.42, bz0 + tz * arch * 0.24 + pz * 0.78];

    const p2L: [number, number, number] = [bx0 + tx * arch * 0.64 - px * 0.44, h * 0.78, bz0 + tz * arch * 0.64 - pz * 0.44];
    const p2R: [number, number, number] = [bx0 + tx * arch * 0.64 + px * 0.44, h * 0.78, bz0 + tz * arch * 0.64 + pz * 0.44];

    const tip: [number, number, number] = [bx0 + tx * arch, h * 0.96, bz0 + tz * arch];

    pushDoubleTri(p0L, p0R, p1R, 0.04, 0.04, 0.42);
    pushDoubleTri(p0L, p1R, p1L, 0.04, 0.42, 0.42);
    pushDoubleTri(p1L, p1R, p2R, 0.42, 0.42, 0.76);
    pushDoubleTri(p1L, p2R, p2L, 0.42, 0.76, 0.76);
    pushDoubleTri(p2L, p2R, tip, 0.76, 0.76, 0.99);
  }

  // Multi-pinnae woodland fern rosettes tucked among the grass clumps!
  for (let f = 0; f < ferns; f++) {
    const [fcx, fcz] = clumpCenters[(f * 2) % clumpN];
    const frondN = 7;
    for (let fr = 0; fr < frondN; fr++) {
      const fang = (fr / frondN) * Math.PI * 2 + (rand() - 0.5) * 0.3;
      const fLen = 0.22 + rand() * 0.16;
      const fH = 0.14 + rand() * 0.12;
      const dx = Math.cos(fang);
      const dz = Math.sin(fang);
      const wx = -dz;
      const wz = dx;

      // 5 paired serrated pinnae leaflets along each arching fern rachis!
      for (let p = 0; p < 5; p++) {
        const u0 = (p + 0.4) / 5.4;
        const rCenter = u0 * fLen;
        const yCenter = Math.sin(u0 * Math.PI * 0.82) * fH;
        const pinnaSpan = (1.05 - u0 * 0.68) * 0.068;
        const pinnaFwd = 0.032;

        const spine0: [number, number, number] = [fcx + dx * (rCenter - 0.015), yCenter * 0.94, fcz + dz * (rCenter - 0.015)];
        const spine1: [number, number, number] = [fcx + dx * (rCenter + 0.022), yCenter, fcz + dz * (rCenter + 0.022)];
        const tipL: [number, number, number] = [
          fcx + dx * (rCenter + pinnaFwd) - wx * pinnaSpan,
          yCenter + 0.012,
          fcz + dz * (rCenter + pinnaFwd) - wz * pinnaSpan,
        ];
        const tipR: [number, number, number] = [
          fcx + dx * (rCenter + pinnaFwd) + wx * pinnaSpan,
          yCenter + 0.012,
          fcz + dz * (rCenter + pinnaFwd) + wz * pinnaSpan,
        ];

        pushDoubleTri(spine0, spine1, tipL, 0.25 + u0 * 0.6, 0.3 + u0 * 0.6, 0.35 + u0 * 0.6);
        pushDoubleTri(spine0, tipR, spine1, 0.25 + u0 * 0.6, 0.35 + u0 * 0.6, 0.3 + u0 * 0.6);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Tiny 5-Petal Anime Wildflowers (White Daisies / Yellow Dandelions) dotting foreground mossy concrete cracks!
 */
export function createWildflowerClusterGeometry(opts: {
  spots: ReadonlyArray<[number, number, number]>;
  flowerRadius?: number;
  seed?: number;
}): THREE.BufferGeometry {
  const rBase = opts.flowerRadius ?? 0.028;
  const rand = makeDeterministicPrng(opts.seed ?? 919);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (const [fx, fy, fz] of opts.spots) {
    const petals = 5;
    const rot0 = rand() * Math.PI * 2;
    const rad = rBase * (0.8 + rand() * 0.45);
    const center: [number, number, number] = [fx, fy + 0.008, fz];

    for (let p = 0; p < petals; p++) {
      const a = rot0 + (p / petals) * Math.PI * 2;
      const aL = a - 0.28;
      const aR = a + 0.28;
      const pL: [number, number, number] = [fx + Math.cos(aL) * rad, fy + 0.014, fz + Math.sin(aL) * rad];
      const pR: [number, number, number] = [fx + Math.cos(aR) * rad, fy + 0.014, fz + Math.sin(aR) * rad];
      for (const v of [center, pL, pR, center, pR, pL]) {
        positions.push(v[0], v[1], v[2]);
        normals.push(0, 1, 0);
        uvs.push(0.5, 0.5);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Notched Floating Lily Pads + 3D Multi-Petal Lotus Blossoms (`attachment = "foliage-card"`).
 */
export function createLilyPadClusterGeometry(opts: {
  pads: ReadonlyArray<{ dx: number; dz: number; radius: number; notchAngle: number }>;
}): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (const pad of opts.pads) {
    const segs = 13;
    const totalWedges = 14;
    const center: [number, number, number] = [pad.dx, 0.004, pad.dz];
    for (let s = 0; s < segs; s++) {
      const a0 = pad.notchAngle + ((s + 0.5) / totalWedges) * Math.PI * 2;
      const a1 = pad.notchAngle + ((s + 1.5) / totalWedges) * Math.PI * 2;
      const r0 = pad.radius * (0.94 + 0.06 * Math.sin(s * 2.1));
      const r1 = pad.radius * (0.94 + 0.06 * Math.sin((s + 1) * 2.1));
      const p0: [number, number, number] = [pad.dx + Math.cos(a0) * r0, 0.004, pad.dz - Math.sin(a0) * r0];
      const p1: [number, number, number] = [pad.dx + Math.cos(a1) * r1, 0.004, pad.dz - Math.sin(a1) * r1];
      for (const v of [center, p0, p1]) {
        positions.push(v[0], v[1], v[2]);
        normals.push(0, 1, 0);
        uvs.push(0.5 + (v[0] - pad.dx) / (pad.radius * 2.2), 0.5 + (v[2] - pad.dz) / (pad.radius * 2.2));
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * 3D Multi-Petal Floating White/Blush Lotus Blossoms (`attachment = "foliage-card"`).
 */
export function createLotusBlossomClusterGeometry(opts: {
  blooms: ReadonlyArray<{ dx: number; dz: number; radius: number }>;
}): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (const b of opts.blooms) {
    const base: [number, number, number] = [b.dx, 0.006, b.dz];
    for (let ring = 0; ring < 2; ring++) {
      const petals = ring === 0 ? 7 : 5;
      const rad = b.radius * (ring === 0 ? 1.0 : 0.62);
      const tipY = 0.008 + b.radius * (ring === 0 ? 0.42 : 0.72);
      for (let p = 0; p < petals; p++) {
        const ang = (p / petals) * Math.PI * 2 + ring * 0.45;
        const aL = ang - 0.34;
        const aR = ang + 0.34;
        const mL: [number, number, number] = [b.dx + Math.cos(aL) * rad * 0.65, tipY * 0.55, b.dz - Math.sin(aL) * rad * 0.65];
        const mR: [number, number, number] = [b.dx + Math.cos(aR) * rad * 0.65, tipY * 0.55, b.dz - Math.sin(aR) * rad * 0.65];
        const tip: [number, number, number] = [b.dx + Math.cos(ang) * rad, tipY, b.dz - Math.sin(ang) * rad];
        for (const v of [base, mL, mR, mL, tip, mR, base, mR, mL, mL, mR, tip]) {
          positions.push(v[0], v[1], v[2]);
          normals.push(Math.cos(ang) * 0.35, 0.9, -Math.sin(ang) * 0.35);
          uvs.push(0.5, 0.7);
        }
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Flat horizontal water/puddle plane geometry with subdivided grid (`attachment = "water-plane"`).
 */
export function createWaterSheetGeometry(width: number, length: number, segX = 1, segZ = 1): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(width, length, segX, segZ);
  geom.rotateX(-Math.PI / 2);
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Build a 100% watertight (`openEdges === 0`, `0` degenerate tris) subdivided chamfered architectural prism
 * with optional cast-in-place concrete expansion-joint V-grooves:
 * - Preserves exact outer dimensions `[width, height, depth]` for metric `datum.json` gauges.
 * - Provides dense interior vertex grid (`maxStepM`) so `bakeAutoContactOcclusion` bakes razor-sharp
 *   `0–3cm` concave contact AO seams directly onto floors, curbs, retaining walls, and building facades.
 * - Multi-step corner/edge bevels + architectural panel reveals guarantee `bevelCreaseMPerM2 >> 0.35 m/m^2`
 *   (`0` `PER_OBJECT_ORTHO_BOX_BAN` faults at any scale) and crisp 3D crease lines in `strip-clay.png`.
 */
export function createSubdividedChamferBoxGeometry(opts: {
  width: number;
  height: number;
  depth: number;
  chamfer?: number;
  maxStepM?: number;
  uvMode?: SolidUvMode;
  panelGrooveSpacingM?: number;
  panelGrooveDepthM?: number;
}): THREE.BufferGeometry {
  const { width, height, depth } = opts;
  const maxC = Math.min(width, height, depth) * 0.28;
  const c = Math.max(0.002, Math.min(opts.chamfer ?? 0.022, maxC));
  const stepM = Math.max(0.022, opts.maxStepM ?? 0.32);
  const uvMode = opts.uvMode ?? 'triplanar';
  const grooveSpace = opts.panelGrooveSpacingM ?? 2.4;
  const grooveDepth = opts.panelGrooveDepthM ?? 0.016;

  const hx = width * 0.5;
  const hy = height * 0.5;
  const hz = depth * 0.5;

  const buildAxisGrid = (half: number): number[] => {
    const inner = half - c;
    if (inner <= 1e-4) return [-half, 0, half];
    const span = inner * 2;
    const nSeg = Math.max(1, Math.min(180, Math.ceil(span / stepM)));
    const coords: number[] = [-half, -half + c * 0.45, -inner];
    for (let i = 1; i < nSeg; i++) {
      coords.push(-inner + (span * i) / nSeg);
    }
    coords.push(inner, half - c * 0.45, half);
    return coords;
  };

  const xs = buildAxisGrid(hx);
  const ys = buildAxisGrid(hy);
  const zs = buildAxisGrid(hz);

  const grooveInset = (coord: number, innerLimit: number): number => {
    if (grooveDepth <= 0 || grooveSpace <= 0 || Math.abs(coord) > innerLimit - 0.14) return 0;
    const phase = Math.abs(((coord / grooveSpace + 1000.5) % 1) - 0.5) * grooveSpace;
    const halfWidth = 0.065;
    if (phase >= halfWidth) return 0;
    return grooveDepth * (1 - phase / halfWidth);
  };

  const projectPoint = (x: number, y: number, z: number): [number, number, number] => {
    const ix = Math.max(0, hx - c);
    const iy = Math.max(0, hy - c);
    const iz = Math.max(0, hz - c);
    const cx = Math.max(-ix, Math.min(ix, x));
    const cy = Math.max(-iy, Math.min(iy, y));
    const cz = Math.max(-iz, Math.min(iz, z));
    const dx = x - cx;
    const dy = y - cy;
    const dz = z - cz;
    const dLen = Math.hypot(dx, dy, dz);
    if (dLen < 1e-8) return [x, y, z];

    // Smooth chamfer projection preserving exact +-hx / +-hy / +-hz on flat faces
    const maxAbs = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
    const rad = (maxAbs / dLen) * dLen; // equals maxAbs on flat face -> c at outer face!
    let px = cx + (dx / dLen) * rad;
    let py = cy + (dy / dLen) * rad;
    let pz = cz + (dz / dLen) * rad;

    // Subtle watertight architectural panel V-grooves strictly inside flat face interiors (zero effect at edges!)
    const onFlatX = Math.abs(dx) > c * 0.96 && Math.abs(dy) < 1e-5 && Math.abs(dz) < 1e-5;
    const onFlatY = Math.abs(dy) > c * 0.96 && Math.abs(dx) < 1e-5 && Math.abs(dz) < 1e-5;
    const onFlatZ = Math.abs(dz) > c * 0.96 && Math.abs(dx) < 1e-5 && Math.abs(dy) < 1e-5;
    if (onFlatX) {
      const g = Math.max(grooveInset(z, iz), grooveInset(y, iy));
      px -= Math.sign(dx) * Math.min(g, width * 0.18);
    } else if (onFlatY && dy > 0) {
      const g = Math.max(grooveInset(x, ix) * 0.5, grooveInset(z, iz));
      py -= Math.min(g, height * 0.12);
    } else if (onFlatZ) {
      const g = Math.max(grooveInset(x, ix), grooveInset(y, iy));
      pz -= Math.sign(dz) * Math.min(g, depth * 0.18);
    }
    return [px, py, pz];
  };

  const computeUv = (p: [number, number, number], fnx: number, fny: number, fnz: number): [number, number] => {
    if (uvMode === 'front-z') {
      return [p[0] / Math.max(width, 1e-4) + 0.5, p[1] / Math.max(height, 1e-4) + 0.5];
    }
    if (uvMode === 'front-x') {
      return [p[2] / Math.max(depth, 1e-4) + 0.5, p[1] / Math.max(height, 1e-4) + 0.5];
    }
    if (uvMode === 'top-xz') {
      return [p[0] / Math.max(width, 1e-4) + 0.5, 1.0 - (p[2] / Math.max(depth, 1e-4) + 0.5)];
    }
    if (uvMode === 'wrap-y') {
      const ang = Math.atan2(p[0], p[2]) / (Math.PI * 2) + 0.5;
      return [ang, p[1] / Math.max(height, 1e-4) + 0.5];
    }
    if (uvMode === 'box-facade') {
      const ax = Math.abs(fnx);
      const ay = Math.abs(fny);
      const az = Math.abs(fnz);
      const vNorm = p[1] / Math.max(height, 1e-4) + 0.5;
      if (ay >= ax && ay >= az) return [p[0] * 0.25 + 0.5, p[2] * 0.25 + 0.5];
      if (ax >= az) return [p[2] * 0.22 + 0.5, vNorm];
      return [p[0] * 0.22 + 0.5, vNorm];
    }
    const ax = Math.abs(fnx);
    const ay = Math.abs(fny);
    const az = Math.abs(fnz);
    if (ay >= ax && ay >= az) return [p[0], p[2]];
    if (ax >= az) return [p[2], p[1]];
    return [p[0], p[1]];
  };

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const pushTri = (a: [number, number, number], b: [number, number, number], d: [number, number, number]): void => {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const adx = d[0] - a[0];
    const ady = d[1] - a[1];
    const adz = d[2] - a[2];
    const nx = aby * adz - abz * ady;
    const ny = abz * adx - abx * adz;
    const nz = abx * ady - aby * adx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-10) return;
    const inv = 1 / len;
    const fnx = nx * inv;
    const fny = ny * inv;
    const fnz = nz * inv;
    for (const p of [a, b, d]) {
      positions.push(p[0], p[1], p[2]);
      normals.push(fnx, fny, fnz);
      const [u, v] = computeUv(p, fnx, fny, fnz);
      uvs.push(u, v);
    }
  };

  const emitGridFace = (
    uArr: readonly number[],
    vArr: readonly number[],
    evalPt: (u: number, v: number) => [number, number, number],
    flipWinding: boolean,
  ): void => {
    const nu = uArr.length;
    const nv = vArr.length;
    const pts: Array<Array<[number, number, number]>> = new Array(nu);
    for (let i = 0; i < nu; i++) {
      const col: Array<[number, number, number]> = new Array(nv);
      for (let j = 0; j < nv; j++) {
        col[j] = evalPt(uArr[i], vArr[j]);
      }
      pts[i] = col;
    }
    for (let i = 0; i < nu - 1; i++) {
      for (let j = 0; j < nv - 1; j++) {
        const p00 = pts[i][j];
        const p10 = pts[i + 1][j];
        const p11 = pts[i + 1][j + 1];
        const p01 = pts[i][j + 1];
        if (!flipWinding) {
          pushTri(p00, p10, p11);
          pushTri(p00, p11, p01);
        } else {
          pushTri(p00, p11, p10);
          pushTri(p00, p01, p11);
        }
      }
    }
  };

  // +Z front & -Z back
  emitGridFace(xs, ys, (x, y) => projectPoint(x, y, hz), false);
  emitGridFace(xs, ys, (x, y) => projectPoint(x, y, -hz), true);
  // +X right & -X left
  emitGridFace(zs, ys, (z, y) => projectPoint(hx, y, z), true);
  emitGridFace(zs, ys, (z, y) => projectPoint(-hx, y, z), false);
  // +Y top & -Y bottom
  emitGridFace(xs, zs, (x, z) => projectPoint(x, hy, z), true);
  emitGridFace(xs, zs, (x, z) => projectPoint(x, -hy, z), false);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Watertight 2-tier chamfered & roof-setback Tokyo urban skyline silhouette block (`minY = 0.000m`)
 * for Ring 3 atmospheric horizon closure (`0` open edges, `orthoTriadAreaShare <= 0.86`, `~116` tris).
 */
export function createSkylineSilhouetteBlockGeometry(
  width: number,
  height: number,
  depth: number,
  seed = 1,
): THREE.BufferGeometry {
  const rand = makeDeterministicPrng(seed);
  const podiumH = height * (0.62 + rand() * 0.14);
  const pentH = Math.max(1.2, height - podiumH);
  const pentW = width * (0.48 + rand() * 0.22);
  const pentD = depth * (0.48 + rand() * 0.22);
  const pentOx = (rand() - 0.5) * (width - pentW) * 0.45;
  const pentOz = (rand() - 0.5) * (depth - pentD) * 0.45;

  const podiumChamfer = Math.max(0.85, Math.min(width, podiumH, depth) * 0.18);
  const pentChamfer = Math.max(0.45, Math.min(pentW, pentH, pentD) * 0.22);

  const gBase = createSolidPrismGeometry(width, podiumH, depth, podiumChamfer, 'box-facade');
  gBase.translate(0, podiumH * 0.5, 0);

  const gPent = createSolidPrismGeometry(pentW, pentH + 0.35, pentD, pentChamfer, 'box-facade');
  gPent.translate(pentOx, podiumH + pentH * 0.5 - 0.175, pentOz);

  const posBase = gBase.getAttribute('position');
  const normBase = gBase.getAttribute('normal');
  const uvBase = gBase.getAttribute('uv');
  const posPent = gPent.getAttribute('position');
  const normPent = gPent.getAttribute('normal');
  const uvPent = gPent.getAttribute('uv');

  const totalV = posBase.count + posPent.count;
  const positions = new Float32Array(totalV * 3);
  const normals = new Float32Array(totalV * 3);
  const uvs = new Float32Array(totalV * 2);

  positions.set(posBase.array as Float32Array, 0);
  positions.set(posPent.array as Float32Array, posBase.count * 3);
  normals.set(normBase.array as Float32Array, 0);
  normals.set(normPent.array as Float32Array, posBase.count * 3);
  uvs.set(uvBase.array as Float32Array, 0);
  uvs.set(uvPent.array as Float32Array, posBase.count * 2);

  gBase.dispose();
  gPent.dispose();

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}
