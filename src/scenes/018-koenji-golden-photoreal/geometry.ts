import * as THREE from 'three';
import type { AttachmentKind } from '../../../eval/static/types';

/**
 * Watertight, outward-wound (CCW), zero-degenerate 3D solid geometry builders +
 * botanical deciduous `foliage-card` bough generator for Scene 018
 * (JR Koenji Station — Golden-Hour Photoreal).
 */

export function createChamferSolidGeometry(
  width: number,
  height: number,
  depth: number,
  chamfer = 0.012,
): THREE.BufferGeometry {
  const maxC = Math.min(width, height, depth) * 0.3;
  const c = Math.max(0, Math.min(chamfer, maxC));

  const hx = width * 0.5;
  const hy = height * 0.5;
  const hz = depth * 0.5;

  if (c < 1e-4) {
    return createExtrudedPolygonZ(
      [
        [hx, -hy],
        [hx, hy],
        [-hx, hy],
        [-hx, -hy],
      ],
      -hz,
      hz,
    );
  }

  const ix = hx - c;
  const iy = hy - c;
  const iz = hz - c;

  function makeOctagonRing(rx: number, ry: number, cc: number, z: number): Array<[number, number, number]> {
    const ox = Math.max(1e-4, rx);
    const oy = Math.max(1e-4, ry);
    const k = Math.min(cc, ox * 0.45, oy * 0.45);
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

  for (let r = 0; r < 3; r++) {
    const r0 = rings[r];
    const r1 = rings[r + 1];
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      pushTriWithMetricUv(positions, normals, uvs, r0[i], r0[j], r1[j]);
      pushTriWithMetricUv(positions, normals, uvs, r0[i], r1[j], r1[i]);
    }
  }

  const backRing = rings[0];
  for (let i = 1; i < 7; i++) {
    pushTriWithMetricUv(positions, normals, uvs, backRing[0], backRing[i + 1], backRing[i]);
  }

  const frontRing = rings[3];
  for (let i = 1; i < 7; i++) {
    pushTriWithMetricUv(positions, normals, uvs, frontRing[0], frontRing[i], frontRing[i + 1]);
  }

  return buildGeometryFromArrays(positions, normals, uvs);
}

export function createSignBoxGeometry(
  width: number,
  height: number,
  depth: number,
): THREE.BufferGeometry {
  const geom = new THREE.BoxGeometry(width, height, depth);
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

export function createExtrudedPolygonZ(
  polyCcw: ReadonlyArray<readonly [number, number]>,
  zMin: number,
  zMax: number,
): THREE.BufferGeometry {
  const n = polyCcw.length;
  if (n < 3) {
    throw new Error('createExtrudedPolygonZ requires >= 3 polygon vertices');
  }
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  let cx = 0;
  let cy = 0;
  for (const [px, py] of polyCcw) {
    cx += px;
    cy += py;
  }
  cx /= n;
  cy /= n;

  const backCenter: [number, number, number] = [cx, cy, zMin];
  const frontCenter: [number, number, number] = [cx, cy, zMax];

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const b0: [number, number, number] = [polyCcw[i][0], polyCcw[i][1], zMin];
    const b1: [number, number, number] = [polyCcw[j][0], polyCcw[j][1], zMin];
    const f0: [number, number, number] = [polyCcw[i][0], polyCcw[i][1], zMax];
    const f1: [number, number, number] = [polyCcw[j][0], polyCcw[j][1], zMax];

    pushTriWithMetricUv(positions, normals, uvs, b0, b1, f1);
    pushTriWithMetricUv(positions, normals, uvs, b0, f1, f0);
    pushTriWithMetricUv(positions, normals, uvs, backCenter, b1, b0);
    pushTriWithMetricUv(positions, normals, uvs, frontCenter, f0, f1);
  }

  return buildGeometryFromArrays(positions, normals, uvs);
}

export function createWatertightCylinderY(
  radiusBottom: number,
  radiusTop: number,
  height: number,
  segments = 12,
): THREE.BufferGeometry {
  const segs = Math.max(6, segments);
  const hy = height * 0.5;
  const botRing: Array<[number, number, number]> = [];
  const topRing: Array<[number, number, number]> = [];

  for (let i = 0; i < segs; i++) {
    const ang = (i / segs) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    botRing.push([ca * radiusBottom, -hy, -sa * radiusBottom]);
    topRing.push([ca * radiusTop, hy, -sa * radiusTop]);
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const botCenter: [number, number, number] = [0, -hy, 0];
  const topCenter: [number, number, number] = [0, hy, 0];

  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    pushTriWithMetricUv(positions, normals, uvs, botRing[i], botRing[j], topRing[j]);
    pushTriWithMetricUv(positions, normals, uvs, botRing[i], topRing[j], topRing[i]);
    pushTriWithMetricUv(positions, normals, uvs, botCenter, botRing[j], botRing[i]);
    pushTriWithMetricUv(positions, normals, uvs, topCenter, topRing[i], topRing[j]);
  }

  return buildGeometryFromArrays(positions, normals, uvs);
}

/**
 * Watertight 3D Cylindrical Ring / Collar along X axis (used for brushed stainless-steel
 * circular bottle-drop bezels on the JR platform recycling bin!).
 */
export function createWatertightToroidRingX(
  outerRadius: number,
  innerRadius: number,
  thicknessX: number,
  segments = 16,
): THREE.BufferGeometry {
  const segs = Math.max(8, segments);
  const hx = Math.max(0.008, thicknessX * 0.5);
  const rOut = Math.max(innerRadius + 0.012, outerRadius);
  const rIn = Math.max(0.01, innerRadius);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);

    const fOut0: [number, number, number] = [hx, s0 * rOut, c0 * rOut];
    const fOut1: [number, number, number] = [hx, s1 * rOut, c1 * rOut];
    const fIn0: [number, number, number] = [hx, s0 * rIn, c0 * rIn];
    const fIn1: [number, number, number] = [hx, s1 * rIn, c1 * rIn];

    const bOut0: [number, number, number] = [-hx, s0 * rOut, c0 * rOut];
    const bOut1: [number, number, number] = [-hx, s1 * rOut, c1 * rOut];
    const bIn0: [number, number, number] = [-hx, s0 * rIn, c0 * rIn];
    const bIn1: [number, number, number] = [-hx, s1 * rIn, c1 * rIn];

    // Front (+X) face
    pushTriWithMetricUv(positions, normals, uvs, fIn0, fOut1, fOut0);
    pushTriWithMetricUv(positions, normals, uvs, fIn0, fIn1, fOut1);
    // Back (-X) face
    pushTriWithMetricUv(positions, normals, uvs, bIn0, bOut0, bOut1);
    pushTriWithMetricUv(positions, normals, uvs, bIn0, bOut1, bIn1);
    // Outer rim
    pushTriWithMetricUv(positions, normals, uvs, bOut0, fOut0, fOut1);
    pushTriWithMetricUv(positions, normals, uvs, bOut0, fOut1, bOut1);
    // Inner bore
    pushTriWithMetricUv(positions, normals, uvs, bIn0, bIn1, fIn1);
    pushTriWithMetricUv(positions, normals, uvs, bIn0, fIn1, fIn0);
  }

  return buildGeometryFromArrays(positions, normals, uvs);
}

export function createIBeamAlongXGeometry(
  spanX: number,
  heightY: number,
  flangeWidthZ: number,
  flangeThickY = 0.024,
  webThickZ = 0.022,
): THREE.BufferGeometry {
  const hy = heightY * 0.5;
  const hz = flangeWidthZ * 0.5;
  const wz = Math.max(0.016, webThickZ) * 0.5;
  const ft = Math.max(0.016, flangeThickY);
  const iy = hy - ft;

  const polyXY: Array<[number, number]> = [
    [hz, -hy],
    [hz, -iy],
    [wz, -iy],
    [wz, iy],
    [hz, iy],
    [hz, hy],
    [-hz, hy],
    [-hz, iy],
    [-wz, iy],
    [-wz, -iy],
    [-hz, -iy],
    [-hz, -hy],
  ];

  const hx = spanX * 0.5;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const n = polyXY.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const pNeg0: [number, number, number] = [-hx, polyXY[i][1], polyXY[i][0]];
    const pNeg1: [number, number, number] = [-hx, polyXY[j][1], polyXY[j][0]];
    const pPos0: [number, number, number] = [hx, polyXY[i][1], polyXY[i][0]];
    const pPos1: [number, number, number] = [hx, polyXY[j][1], polyXY[j][0]];

    pushTriWithMetricUv(positions, normals, uvs, pPos0, pPos1, pNeg1);
    pushTriWithMetricUv(positions, normals, uvs, pPos0, pNeg1, pNeg0);
  }

  const capTris: ReadonlyArray<readonly [number, number, number]> = [
    [11, 0, 2],
    [0, 1, 2],
    [11, 2, 9],
    [11, 9, 10],
    [9, 2, 3],
    [9, 3, 8],
    [8, 3, 5],
    [3, 4, 5],
    [8, 5, 6],
    [8, 6, 7],
  ];

  for (const [ia, ib, ic] of capTris) {
    const nA: [number, number, number] = [-hx, polyXY[ia][1], polyXY[ia][0]];
    const nB: [number, number, number] = [-hx, polyXY[ib][1], polyXY[ib][0]];
    const nC: [number, number, number] = [-hx, polyXY[ic][1], polyXY[ic][0]];
    pushTriWithMetricUv(positions, normals, uvs, nA, nB, nC);

    const pA: [number, number, number] = [hx, polyXY[ia][1], polyXY[ia][0]];
    const pB: [number, number, number] = [hx, polyXY[ic][1], polyXY[ic][0]];
    const pC: [number, number, number] = [hx, polyXY[ib][1], polyXY[ib][0]];
    pushTriWithMetricUv(positions, normals, uvs, pA, pB, pC);
  }

  return buildGeometryFromArrays(positions, normals, uvs);
}

export function createIBeamAlongZGeometry(
  widthX: number,
  heightY: number,
  lengthZ: number,
  flangeThickY = 0.024,
  webThickX = 0.022,
): THREE.BufferGeometry {
  const geom = createIBeamAlongXGeometry(lengthZ, heightY, widthX, flangeThickY, webThickX);
  geom.rotateY(-Math.PI * 0.5);
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

export function createCorrugatedRoofSlabGeometry(
  widthX: number,
  baseThickY: number,
  ribAmpY: number,
  lengthZ: number,
  ribCycles = 18,
  pitchSlopeY = 0.08,
): THREE.BufferGeometry {
  const steps = ribCycles * 4;
  const hx = widthX * 0.5;
  const hz = lengthZ * 0.5;
  const halfT = Math.max(0.018, baseThickY * 0.5);

  const topPts: Array<[number, number]> = [];
  const botPts: Array<[number, number]> = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = -hx + t * widthX;
    const crown = (1 - Math.abs(t * 2 - 1)) * pitchSlopeY;
    const wave = Math.sin(t * ribCycles * Math.PI * 2) * ribAmpY;
    topPts.push([x, crown + halfT + wave]);
    botPts.push([x, crown - halfT + wave * 0.45]);
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (let i = 0; i < steps; i++) {
    const t0 = topPts[i];
    const t1 = topPts[i + 1];
    const b0 = botPts[i];
    const b1 = botPts[i + 1];

    pushTriWithMetricUv(positions, normals, uvs, [t0[0], t0[1], -hz], [t0[0], t0[1], hz], [t1[0], t1[1], hz]);
    pushTriWithMetricUv(positions, normals, uvs, [t0[0], t0[1], -hz], [t1[0], t1[1], hz], [t1[0], t1[1], -hz]);

    pushTriWithMetricUv(positions, normals, uvs, [b0[0], b0[1], -hz], [b1[0], b1[1], hz], [b0[0], b0[1], hz]);
    pushTriWithMetricUv(positions, normals, uvs, [b0[0], b0[1], -hz], [b1[0], b1[1], -hz], [b1[0], b1[1], hz]);

    pushTriWithMetricUv(positions, normals, uvs, [b0[0], b0[1], hz], [b1[0], b1[1], hz], [t1[0], t1[1], hz]);
    pushTriWithMetricUv(positions, normals, uvs, [b0[0], b0[1], hz], [t1[0], t1[1], hz], [t0[0], t0[1], hz]);

    pushTriWithMetricUv(positions, normals, uvs, [b0[0], b0[1], -hz], [t1[0], t1[1], -hz], [b1[0], b1[1], -hz]);
    pushTriWithMetricUv(positions, normals, uvs, [b0[0], b0[1], -hz], [t0[0], t0[1], -hz], [t1[0], t1[1], -hz]);
  }

  pushTriWithMetricUv(
    positions,
    normals,
    uvs,
    [botPts[0][0], botPts[0][1], -hz],
    [botPts[0][0], botPts[0][1], hz],
    [topPts[0][0], topPts[0][1], hz],
  );
  pushTriWithMetricUv(
    positions,
    normals,
    uvs,
    [botPts[0][0], botPts[0][1], -hz],
    [topPts[0][0], topPts[0][1], hz],
    [topPts[0][0], topPts[0][1], -hz],
  );

  pushTriWithMetricUv(
    positions,
    normals,
    uvs,
    [botPts[steps][0], botPts[steps][1], -hz],
    [topPts[steps][0], topPts[steps][1], hz],
    [botPts[steps][0], botPts[steps][1], hz],
  );
  pushTriWithMetricUv(
    positions,
    normals,
    uvs,
    [botPts[steps][0], botPts[steps][1], -hz],
    [topPts[steps][0], topPts[steps][1], -hz],
    [topPts[steps][0], topPts[steps][1], hz],
  );

  return buildGeometryFromArrays(positions, normals, uvs);
}

function detHash(seed: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Botanical Deciduous Zelkova Leaf-Sprig Bough (`attachment: 'foliage-card'`):
 *
 * Generates `sprigCount` phyllotactic 5-leaf botanical twigs distributed organically across an
 * ellipsoidal bough volume `(radiusX, radiusY, radiusZ)`. Each twig renders 5 individual 3D cupped
 * ovate leaf blades mapped directly to the `512x512` `zelkovaFoliageSprigTex` botanical leaf card
 * (`alphaTest: 0.44`), giving:
 * 1. Crisp serrated individual leaf silhouettes & airy sky gaps in `strip-beauty.png`, `strip-clay.png`,
 *    and `strip-honesty.png` (`oblique_45`), completely eliminating faceted octagonal blobs!
 * 2. Exact pixel-aligned `ObjectID` / `Beauty` coverage (zero billboard-corner sky bleed!).
 * 3. Outward-domed canopy normals blended with per-leaf tilt for rich golden-hour sun rim-lighting
 *    and deep olive interior self-shading.
 */
export function createDeciduousFoliageBoughGeometry(opts: {
  readonly radiusX: number;
  readonly radiusY: number;
  readonly radiusZ: number;
  readonly sprigCount?: number;
  readonly leafScale?: number;
  readonly seed?: number;
}): THREE.BufferGeometry {
  const sprigCount = opts.sprigCount ?? 68;
  const leafScale = opts.leafScale ?? 1.0;
  const baseSeed = opts.seed ?? 101;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const upVec = new THREE.Vector3(0, 1, 0);
  const altUp = new THREE.Vector3(1, 0, 0);
  const sprigCenter = new THREE.Vector3();
  const outward = new THREE.Vector3();
  const basisX = new THREE.Vector3();
  const basisY = new THREE.Vector3();
  const basisZ = new THREE.Vector3();

  // 5-leaf pinnate botanical sprig layout in local twig plane (each leaf is a 6-vertex / 4-tri cupped ovate blade)
  const leafDefs: ReadonlyArray<{
    readonly ox: number;
    readonly oz: number;
    readonly yaw: number;
    readonly pitch: number;
    readonly len: number;
    readonly wid: number;
  }> = [
    { ox: 0.0, oz: 0.06, yaw: 0.0, pitch: 0.16, len: 0.25, wid: 0.15 }, // Terminal apex leaf
    { ox: -0.055, oz: 0.02, yaw: -0.68, pitch: 0.22, len: 0.22, wid: 0.135 }, // Upper-left lateral leaf
    { ox: 0.055, oz: 0.02, yaw: 0.68, pitch: 0.22, len: 0.22, wid: 0.135 }, // Upper-right lateral leaf
    { ox: -0.045, oz: -0.055, yaw: -1.18, pitch: 0.28, len: 0.19, wid: 0.12 }, // Lower-left basal leaf
    { ox: 0.045, oz: -0.055, yaw: 1.18, pitch: 0.28, len: 0.19, wid: 0.12 }, // Lower-right basal leaf
  ];

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const p3 = new THREE.Vector3();
  const p4 = new THREE.Vector3();
  const p5 = new THREE.Vector3();
  const leafNrm = new THREE.Vector3();

  const emitTri = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    ua: readonly [number, number],
    ub: readonly [number, number],
    uc: readonly [number, number],
    nrm: THREE.Vector3,
  ): void => {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const acx = c.x - a.x;
    const acy = c.y - a.y;
    const acz = c.z - a.z;
    const cx = aby * acz - abz * acy;
    const cy = abz * acx - abx * acz;
    const cz = abx * acy - aby * acx;
    const area2 = Math.hypot(cx, cy, cz);
    if (area2 < 1e-9) return;

    // Ensure geometric triangle winding matches smooth dome+leaf normal
    const dot = cx * nrm.x + cy * nrm.y + cz * nrm.z;
    const verts = dot >= 0 ? [a, b, c] : [a, c, b];
    const tUvs = dot >= 0 ? [ua, ub, uc] : [ua, uc, ub];
    for (let k = 0; k < 3; k++) {
      positions.push(verts[k].x, verts[k].y, verts[k].z);
      normals.push(nrm.x, nrm.y, nrm.z);
      uvs.push(tUvs[k][0], tUvs[k][1]);
    }
  };

  for (let i = 0; i < sprigCount; i++) {
    const h1 = detHash(baseSeed * 977 + i * 31 + 1);
    const h2 = detHash(baseSeed * 977 + i * 31 + 2);
    const h3 = detHash(baseSeed * 977 + i * 31 + 3);
    const h4 = detHash(baseSeed * 977 + i * 31 + 4);

    // Fibonacci hemisphere-ellipsoid distribution concentrated in outer 65..100% shell + inner volume tufts
    const yNorm = 1 - ((i + 0.5) / sprigCount) * 1.72; // [+0.98 .. -0.74] (lush dense crown top, airy underside)
    const radial = Math.sqrt(Math.max(0.02, 1 - Math.min(0.98, yNorm * yNorm)));
    const theta = i * goldenAngle + (h1 - 0.5) * 0.45;
    const shellR = 0.52 + 0.48 * Math.pow(h2, 0.45);

    // Organic lobed silhouette perturbation so bough outline is cloud-like & irregular, never spherical!
    const lobeMod =
      1.0 +
      0.18 * Math.sin(theta * 3.0 + baseSeed) +
      0.12 * Math.cos(yNorm * 4.2 + theta * 2.0);

    sprigCenter.set(
      Math.cos(theta) * radial * opts.radiusX * shellR * lobeMod,
      yNorm * opts.radiusY * shellR,
      Math.sin(theta) * radial * opts.radiusZ * shellR * lobeMod,
    );

    outward
      .set(
        sprigCenter.x / Math.max(0.1, opts.radiusX),
        (sprigCenter.y / Math.max(0.1, opts.radiusY)) * 0.85 + 0.35,
        sprigCenter.z / Math.max(0.1, opts.radiusZ),
      )
      .normalize();

    const refUp = Math.abs(outward.y) > 0.92 ? altUp : upVec;
    basisX.crossVectors(refUp, outward).normalize();
    basisZ.crossVectors(outward, basisX).normalize();
    basisY.copy(outward);

    // Random twist around outward normal so neighboring sprigs never align parallel
    const spin = (h3 - 0.5) * Math.PI * 2;
    const cs = Math.cos(spin);
    const ss = Math.sin(spin);
    const tx = basisX.clone().multiplyScalar(cs).addScaledVector(basisZ, ss);
    const tz = basisZ.clone().multiplyScalar(cs).addScaledVector(basisX, -ss);
    basisX.copy(tx);
    basisZ.copy(tz);

    const sScale = leafScale * (0.82 + h4 * 0.38);

    for (let li = 0; li < leafDefs.length; li++) {
      const ld = leafDefs[li];
      const cy = Math.cos(ld.yaw);
      const sy = Math.sin(ld.yaw);
      const cp = Math.cos(ld.pitch);
      const sp = Math.sin(ld.pitch);

      // Local leaf axes: forward along blade (`fDir`), width across blade (`wDir`), cupped normal (`nDir`)
      const fDir = new THREE.Vector3()
        .addScaledVector(basisZ, cy * cp)
        .addScaledVector(basisX, sy * cp)
        .addScaledVector(basisY, -sp)
        .normalize();
      const wDir = new THREE.Vector3()
        .addScaledVector(basisX, cy)
        .addScaledVector(basisZ, -sy)
        .normalize();
      const nDir = new THREE.Vector3().crossVectors(fDir, wDir).normalize();
      if (nDir.dot(outward) < 0) nDir.negate();

      // Smoothly blend leaf normal with outward bough dome normal for lush Painterly-Photoreal tree canopy wrap!
      leafNrm.copy(outward).multiplyScalar(0.58).addScaledVector(nDir, 0.42).normalize();

      const L = ld.len * sScale;
      const W = ld.wid * sScale * 0.5;
      const cup = W * 0.24;

      const base = new THREE.Vector3()
        .copy(sprigCenter)
        .addScaledVector(basisX, ld.ox * sScale)
        .addScaledVector(basisZ, ld.oz * sScale);

      // 6-vertex ovate leaf blade:
      // p0: petiole stem base (u=0.5, v=0.04)
      // p1: lower-right serration (u=0.90, v=0.34)
      // p2: upper-right serration (u=0.84, v=0.72)
      // p3: acuminate leaf tip (u=0.50, v=0.97)
      // p4: upper-left serration (u=0.16, v=0.72)
      // p5: lower-left serration (u=0.10, v=0.34)
      p0.copy(base);
      p1.copy(base).addScaledVector(fDir, L * 0.34).addScaledVector(wDir, W * 0.96).addScaledVector(nDir, cup);
      p2.copy(base).addScaledVector(fDir, L * 0.72).addScaledVector(wDir, W * 0.76).addScaledVector(nDir, cup * 0.7);
      p3.copy(base).addScaledVector(fDir, L).addScaledVector(nDir, -cup * 0.35);
      p4.copy(base).addScaledVector(fDir, L * 0.72).addScaledVector(wDir, -W * 0.76).addScaledVector(nDir, cup * 0.7);
      p5.copy(base).addScaledVector(fDir, L * 0.34).addScaledVector(wDir, -W * 0.96).addScaledVector(nDir, cup);

      emitTri(p0, p1, p5, [0.5, 0.04], [0.91, 0.35], [0.09, 0.35], leafNrm);
      emitTri(p5, p1, p2, [0.09, 0.35], [0.91, 0.35], [0.84, 0.73], leafNrm);
      emitTri(p5, p2, p4, [0.09, 0.35], [0.84, 0.73], [0.16, 0.73], leafNrm);
      emitTri(p4, p2, p3, [0.16, 0.73], [0.84, 0.73], [0.5, 0.97], leafNrm);
    }
  }

  return buildGeometryFromArrays(positions, normals, uvs);
}

function pushTriWithMetricUv(
  positions: number[],
  normals: number[],
  uvs: number[],
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  d: readonly [number, number, number],
): void {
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

  const ax = Math.abs(fnx);
  const ay = Math.abs(fny);
  const az = Math.abs(fnz);
  for (const p of [a, b, d]) {
    positions.push(p[0], p[1], p[2]);
    normals.push(fnx, fny, fnz);
    if (ay >= ax && ay >= az) {
      uvs.push(p[0], p[2]);
    } else if (ax >= az) {
      uvs.push(p[2], p[1]);
    } else {
      uvs.push(p[0], p[1]);
    }
  }
}

function buildGeometryFromArrays(
  positions: number[],
  normals: number[],
  uvs: number[],
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

export interface SolidPartSpec {
  readonly name: string;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
  readonly pos: readonly [number, number, number];
  readonly rot?: readonly [number, number, number];
  readonly attachment: AttachmentKind;
  readonly supportParent?: string;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
}

export function addTaggedMesh(parent: THREE.Object3D, spec: SolidPartSpec): THREE.Mesh {
  const mesh = new THREE.Mesh(spec.geometry, spec.material);
  mesh.name = spec.name;
  mesh.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
  if (spec.rot) {
    mesh.rotation.set(spec.rot[0], spec.rot[1], spec.rot[2]);
  }
  mesh.castShadow = spec.castShadow ?? true;
  mesh.receiveShadow = spec.receiveShadow ?? true;
  mesh.userData.attachment = spec.attachment;
  if (spec.supportParent) {
    mesh.userData.supportParent = spec.supportParent;
  }
  parent.add(mesh);
  return mesh;
}
