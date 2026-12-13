import * as THREE from 'three';

/**
 * Build a watertight, outward-wound, zero-degenerate chamfered 3D rectangular prism
 * with metric world-scale UVs and explicit 45deg bevel creases.
 *
 * Cross-section in XY is an 8-sided chamfered rectangle extruded cleanly along Z with
 * matching front/back chamfer caps -> 100% closed manifold, 0 zero-area triangles.
 */
export function createChamferBoxGeometry(
  width: number,
  height: number,
  depth: number,
  chamfer = 0,
): THREE.BufferGeometry {
  const maxC = Math.min(width, height, depth) * 0.3;
  const c = Math.max(0, Math.min(chamfer, maxC));
  if (c < 1e-5) {
    return new THREE.BoxGeometry(width, height, depth);
  }

  const hx = width * 0.5;
  const hy = height * 0.5;
  const hz = depth * 0.5;
  const ix = hx - c;
  const iy = hy - c;
  const iz = hz - c;

  // 4 Z-rings: back cap (-hz, shrunk by c), back shoulder (-iz, full octagon),
  // front shoulder (+iz, full octagon), front cap (+hz, shrunk by c).
  function makeOctagonRing(rx: number, ry: number, cc: number, z: number): Array<[number, number, number]> {
    const ox = Math.max(1e-5, rx);
    const oy = Math.max(1e-5, ry);
    const k = Math.min(cc, ox * 0.45, oy * 0.45);
    // Counter-clockwise in XY when looking from +Z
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
    if (len < 1e-11) return;
    const inv = 1 / len;
    const fnx = nx * inv;
    const fny = ny * inv;
    const fnz = nz * inv;

    // Triplanar metric UV projection from dominant face normal axis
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
  };

  // Connect adjacent Z-rings (outward CCW when viewed from outside)
  for (let r = 0; r < 3; r++) {
    const r0 = rings[r];
    const r1 = rings[r + 1];
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      // r0 is at smaller z, r1 is at larger z; outward normal points radially outward in XY
      pushTri(r0[i], r0[j], r1[j]);
      pushTri(r0[i], r1[j], r1[i]);
    }
  }

  // Back cap at -hz (normal points toward -Z -> reverse fan order)
  const backRing = rings[0];
  for (let i = 1; i < 7; i++) {
    pushTri(backRing[0], backRing[i + 1], backRing[i]);
  }

  // Front cap at +hz (normal points toward +Z -> CCW fan order)
  const frontRing = rings[3];
  for (let i = 1; i < 7; i++) {
    pushTri(frontRing[0], frontRing[i], frontRing[i + 1]);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

export interface OrientedBox {
  readonly center: THREE.Vector3;
  readonly axes: readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  readonly halfExtents: readonly [number, number, number];
  readonly worldAabb: THREE.Box3;
}

export function computeMeshOrientedBox(mesh: THREE.Mesh): OrientedBox {
  if (!mesh.geometry.boundingBox) {
    mesh.geometry.computeBoundingBox();
  }
  const lb = mesh.geometry.boundingBox ?? new THREE.Box3();
  const localCenter = new THREE.Vector3();
  const localSize = new THREE.Vector3();
  lb.getCenter(localCenter);
  lb.getSize(localSize);

  const m = mesh.matrixWorld.elements;
  const ax = new THREE.Vector3(m[0], m[1], m[2]);
  const ay = new THREE.Vector3(m[4], m[5], m[6]);
  const az = new THREE.Vector3(m[8], m[9], m[10]);

  const sx = ax.length();
  const sy = ay.length();
  const sz = az.length();

  if (sx > 1e-9) ax.divideScalar(sx);
  else ax.set(1, 0, 0);
  if (sy > 1e-9) ay.divideScalar(sy);
  else ay.set(0, 1, 0);
  if (sz > 1e-9) az.divideScalar(sz);
  else az.set(0, 0, 1);

  const center = localCenter.clone().applyMatrix4(mesh.matrixWorld);
  const worldAabb = new THREE.Box3().setFromObject(mesh);

  return {
    center,
    axes: [ax, ay, az],
    halfExtents: [localSize.x * sx * 0.5, localSize.y * sy * 0.5, localSize.z * sz * 0.5],
    worldAabb,
  };
}

/**
 * Exact 15-axis OBB Separating Axis Theorem penetration depth in meters.
 * Returns > 0 when the two oriented boxes interpenetrate (minimum translational overlap),
 * and <= 0 when separated (negative value = separation distance along separating axis).
 */
export function computeObbPenetrationM(a: OrientedBox, b: OrientedBox): number {
  const diff = new THREE.Vector3().subVectors(b.center, a.center);
  const testAxes: THREE.Vector3[] = [...a.axes, ...b.axes];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const c = new THREE.Vector3().crossVectors(a.axes[i], b.axes[j]);
      const len = c.length();
      if (len > 1e-6) {
        testAxes.push(c.divideScalar(len));
      }
    }
  }

  let minOverlap = Infinity;
  for (const axis of testAxes) {
    const rA =
      a.halfExtents[0] * Math.abs(axis.dot(a.axes[0])) +
      a.halfExtents[1] * Math.abs(axis.dot(a.axes[1])) +
      a.halfExtents[2] * Math.abs(axis.dot(a.axes[2]));
    const rB =
      b.halfExtents[0] * Math.abs(axis.dot(b.axes[0])) +
      b.halfExtents[1] * Math.abs(axis.dot(b.axes[1])) +
      b.halfExtents[2] * Math.abs(axis.dot(b.axes[2]));
    const dist = Math.abs(diff.dot(axis));
    const overlap = rA + rB - dist;
    if (overlap < minOverlap) {
      minOverlap = overlap;
    }
  }
  return minOverlap;
}

export interface WorldTriangle {
  readonly a: THREE.Vector3;
  readonly b: THREE.Vector3;
  readonly c: THREE.Vector3;
  readonly normal: THREE.Vector3;
  readonly area: number;
}

export function extractWorldTriangles(mesh: THREE.Mesh): {
  triangles: WorldTriangle[];
  hasNonFinite: boolean;
  invalidIndexCount: number;
  degenerateCount: number;
  worldVertices: THREE.Vector3[];
} {
  const geom = mesh.geometry;
  const posAttr = geom.getAttribute('position');
  const normAttr = geom.getAttribute('normal');
  if (!posAttr) {
    return { triangles: [], hasNonFinite: true, invalidIndexCount: 0, degenerateCount: 0, worldVertices: [] };
  }

  let hasNonFinite = false;
  for (const el of mesh.matrixWorld.elements) {
    if (!Number.isFinite(el)) hasNonFinite = true;
  }

  const vCount = posAttr.count;
  const worldVertices: THREE.Vector3[] = new Array(vCount);
  for (let i = 0; i < vCount; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      hasNonFinite = true;
      worldVertices[i] = new THREE.Vector3(0, 0, 0);
    } else {
      worldVertices[i] = new THREE.Vector3(x, y, z).applyMatrix4(mesh.matrixWorld);
    }
    if (normAttr) {
      const nx = normAttr.getX(i);
      const ny = normAttr.getY(i);
      const nz = normAttr.getZ(i);
      if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
        hasNonFinite = true;
      }
    }
  }

  const indexAttr = geom.getIndex();
  const totalIndices = indexAttr ? indexAttr.count : vCount;
  let invalidIndexCount = totalIndices % 3 !== 0 ? 1 : 0;
  let degenerateCount = 0;
  const triangles: WorldTriangle[] = [];
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  const triCount = Math.floor(totalIndices / 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
    if (
      !Number.isInteger(i0) ||
      !Number.isInteger(i1) ||
      !Number.isInteger(i2) ||
      i0 < 0 ||
      i1 < 0 ||
      i2 < 0 ||
      i0 >= vCount ||
      i1 >= vCount ||
      i2 >= vCount
    ) {
      invalidIndexCount++;
      continue;
    }
    const va = worldVertices[i0];
    const vb = worldVertices[i1];
    const vc = worldVertices[i2];
    ab.subVectors(vb, va);
    ac.subVectors(vc, va);
    cross.crossVectors(ab, ac);
    const doubleArea = cross.length();
    const area = doubleArea * 0.5;
    if (!Number.isFinite(area) || area < 1e-10) {
      degenerateCount++;
      continue;
    }
    triangles.push({
      a: va,
      b: vb,
      c: vc,
      normal: cross.clone().divideScalar(doubleArea),
      area,
    });
  }

  return { triangles, hasNonFinite, invalidIndexCount, degenerateCount, worldVertices };
}

/** Möller-Trumbore ray-triangle distance (both sides), returns distance t > 0 or null. */
export function intersectRayTriangle(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  tri: WorldTriangle,
): number | null {
  const e1x = tri.b.x - tri.a.x;
  const e1y = tri.b.y - tri.a.y;
  const e1z = tri.b.z - tri.a.z;
  const e2x = tri.c.x - tri.a.x;
  const e2y = tri.c.y - tri.a.y;
  const e2z = tri.c.z - tri.a.z;

  const px = dir.y * e2z - dir.z * e2y;
  const py = dir.z * e2x - dir.x * e2z;
  const pz = dir.x * e2y - dir.y * e2x;

  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-10) return null;
  const invDet = 1 / det;

  const tx = origin.x - tri.a.x;
  const ty = origin.y - tri.a.y;
  const tz = origin.z - tri.a.z;

  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < -1e-5 || u > 1 + 1e-5) return null;

  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;

  const v = (dir.x * qx + dir.y * qy + dir.z * qz) * invDet;
  if (v < -1e-5 || u + v > 1 + 1e-5) return null;

  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  return t > 1e-5 ? t : null;
}

interface WeldedEdgeBucket {
  readonly lenM: number;
  readonly normals: THREE.Vector3[];
}

function buildWeldedEdgeMap(triangles: readonly WorldTriangle[]): Map<string, WeldedEdgeBucket> {
  const qKey = (v: THREE.Vector3): string =>
    `${Math.round(v.x * 10000)},${Math.round(v.y * 10000)},${Math.round(v.z * 10000)}`;

  const map = new Map<string, WeldedEdgeBucket>();
  for (const tri of triangles) {
    const verts: readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [tri.a, tri.b, tri.c];
    const keys: readonly [string, string, string] = [qKey(tri.a), qKey(tri.b), qKey(tri.c)];
    for (let e = 0; e < 3; e++) {
      const n = (e + 1) % 3;
      const ku = keys[e];
      const kw = keys[n];
      if (ku === kw) continue;
      const id = ku < kw ? `${ku}|${kw}` : `${kw}|${ku}`;
      const existing = map.get(id);
      if (existing) {
        existing.normals.push(tri.normal);
      } else {
        map.set(id, {
          lenM: verts[e].distanceTo(verts[n]),
          normals: [tri.normal],
        });
      }
    }
  }
  return map;
}

/**
 * Measure solid thickness (meters) and open-boundary edge share of a triangle soup.
 * Catches:
 * 1. Open single-sided paper walls / canopy planes (openEdgeShare > 0.08 or opposingHitShare < 0.5)
 * 2. Thin <8mm slabs at any 3D orientation (oriented OBB thickness or opposing-face thickness < 0.008m).
 */
export function measureSolidThickness(
  obb: OrientedBox,
  triangles: readonly WorldTriangle[],
): {
  minThicknessM: number;
  openEdgeShare: number;
  opposingHitShare: number;
  isPaperOpenShell: boolean;
} {
  const obbMinThicknessM = Math.min(obb.halfExtents[0], obb.halfExtents[1], obb.halfExtents[2]) * 2;
  if (triangles.length === 0) {
    return { minThicknessM: 0, openEdgeShare: 1, opposingHitShare: 0, isPaperOpenShell: true };
  }

  const edgeMap = buildWeldedEdgeMap(triangles);
  let openEdges = 0;
  for (const edge of edgeMap.values()) {
    if (edge.normals.length === 1) openEdges++;
  }
  const openEdgeShare = edgeMap.size > 0 ? openEdges / edgeMap.size : 1;

  // Sample up to 24 largest-area triangles and cast inward (-normal) rays to measure real opposing wall distance
  const sorted = [...triangles].sort((a, b) => b.area - a.area);
  const sampleCount = Math.min(24, sorted.length);
  let opposingHits = 0;
  const hitDistances: number[] = [];
  const origin = new THREE.Vector3();
  const inward = new THREE.Vector3();

  for (let i = 0; i < sampleCount; i++) {
    const src = sorted[i];
    inward.copy(src.normal).negate();
    origin
      .copy(src.a)
      .add(src.b)
      .add(src.c)
      .multiplyScalar(1 / 3)
      .addScaledVector(inward, 1e-4);

    let closest = Infinity;
    for (const cand of triangles) {
      if (cand === src) continue;
      // Opposing face normal should face roughly opposite to src.normal (dot < 0.25)
      if (cand.normal.dot(src.normal) > 0.25) continue;
      const t = intersectRayTriangle(origin, inward, cand);
      if (t !== null && t < closest) {
        closest = t;
      }
    }
    if (Number.isFinite(closest)) {
      opposingHits++;
      hitDistances.push(closest + 1e-4);
    }
  }

  const opposingHitShare = sampleCount > 0 ? opposingHits / sampleCount : 0;
  const isPaperOpenShell = openEdgeShare > 0.08 || opposingHitShare < 0.5;
  if (isPaperOpenShell) {
    return {
      minThicknessM: 0,
      openEdgeShare,
      opposingHitShare,
      isPaperOpenShell: true,
    };
  }

  hitDistances.sort((a, b) => a - b);
  const p10RayThickness =
    hitDistances.length > 0 ? hitDistances[Math.floor(hitDistances.length * 0.1)] : obbMinThicknessM;
  const minThicknessM = Math.min(obbMinThicknessM, p10RayThickness);

  return {
    minThicknessM,
    openEdgeShare,
    opposingHitShare,
    isPaperOpenShell: false,
  };
}

export interface CreaseEdgeStats {
  readonly macroCreases: number;
  readonly mesoCreases: number;
  readonly microCreases: number;
}

/**
 * Count true 3D closed structural dihedral crease edges (angle >= 8 deg between adjacent face normals),
 * bucketed into Macro (>2m), Meso (0.1-2m), and Micro (0.005-0.1m).
 *
 * Strictly EXCLUDES open boundary edges (`edge.normals.length === 1`) so foliage-card boundaries
 * never masquerade as structural solid creases, and coplanar subdivisions (`0 deg`) yield 0 creases.
 */
export function measureStructuralCreaseEdges(triangles: readonly WorldTriangle[]): CreaseEdgeStats {
  const map = buildWeldedEdgeMap(triangles);
  const cos8Deg = Math.cos((8 * Math.PI) / 180) + 1e-6;
  let macroCreases = 0;
  let mesoCreases = 0;
  let microCreases = 0;

  for (const edge of map.values()) {
    if (edge.normals.length < 2) continue; // Strictly exclude open boundary edges!
    let isCrease = false;
    const n0 = edge.normals[0];
    for (let i = 1; i < edge.normals.length; i++) {
      if (n0.dot(edge.normals[i]) <= cos8Deg) {
        isCrease = true;
        break;
      }
    }
    if (!isCrease) continue;
    if (edge.lenM > 2.0) macroCreases++;
    else if (edge.lenM >= 0.1) mesoCreases++;
    else if (edge.lenM >= 0.005) microCreases++;
  }

  return { macroCreases, mesoCreases, microCreases };
}

export interface OrthoBevelStats {
  readonly surfaceAreaM2: number;
  readonly orthoTriadAreaShare: number;
  readonly bevelCreaseLenM: number;
  readonly bevelCreaseMPerM2: number;
}

/**
 * Per-mesh orthogonal-box detector (`PER_OBJECT_ORTHO_BOX_BAN`):
 * - `orthoTriadAreaShare`: fraction of triangle surface area whose face normal lies within 5 deg
 *   of the mesh's own OBB principal axes `+-X / +-Y / +-Z`.
 * - `bevelCreaseMPerM2`: total length of closed interior dihedral edges (`edge.normals.length === 2`,
 *   strictly excluding open boundary edges `normals.length === 1`) with dihedral angle in `[8 deg, 82 deg]`
 *   (structural bevels/chamfers/curves, excluding 0 deg flat subdivisions and raw 90 deg box corners)
 *   divided by mesh surface area.
 */
export function measureMeshOrthoAndBevelProfile(
  obb: OrientedBox,
  triangles: readonly WorldTriangle[],
): OrthoBevelStats {
  if (triangles.length === 0) {
    return {
      surfaceAreaM2: 0,
      orthoTriadAreaShare: 0,
      bevelCreaseLenM: 0,
      bevelCreaseMPerM2: 0,
    };
  }

  const cos5Deg = Math.cos((5 * Math.PI) / 180) - 1e-6;
  let surfaceAreaM2 = 0;
  let orthoAreaM2 = 0;
  const [ax0, ax1, ax2] = obb.axes;

  for (const tri of triangles) {
    surfaceAreaM2 += tri.area;
    const maxAxisCos = Math.max(
      Math.abs(tri.normal.dot(ax0)),
      Math.abs(tri.normal.dot(ax1)),
      Math.abs(tri.normal.dot(ax2)),
    );
    if (maxAxisCos >= cos5Deg) {
      orthoAreaM2 += tri.area;
    }
  }

  const cos8Deg = Math.cos((8 * Math.PI) / 180) + 1e-6;
  const cos82Deg = Math.cos((82 * Math.PI) / 180) - 1e-6;
  const edgeMap = buildWeldedEdgeMap(triangles);
  let bevelCreaseLenM = 0;

  for (const edge of edgeMap.values()) {
    if (edge.normals.length !== 2) continue; // Strictly closed interior manifold edge only!
    const dot = Math.max(-1, Math.min(1, edge.normals[0].dot(edge.normals[1])));
    if (dot >= cos82Deg && dot <= cos8Deg) {
      bevelCreaseLenM += edge.lenM;
    }
  }

  const orthoTriadAreaShare = surfaceAreaM2 > 0 ? orthoAreaM2 / surfaceAreaM2 : 0;
  const bevelCreaseMPerM2 = surfaceAreaM2 > 0 ? bevelCreaseLenM / surfaceAreaM2 : 0;

  return {
    surfaceAreaM2,
    orthoTriadAreaShare,
    bevelCreaseLenM,
    bevelCreaseMPerM2,
  };
}
