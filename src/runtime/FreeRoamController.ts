import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export type FreeRoamMode = 'walk' | 'director';
export type FreeRoamPerspective = 'first-person' | 'third-person';

export interface FreeRoamCameraPreset {
  readonly id?: string;
  readonly label?: string;
  readonly pos: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov?: number;
}

export interface FreeRoamSpawnConfig {
  readonly position: readonly [number, number, number];
  /** Radians around +Y; `0` faces `-Z` (right-handed Y-up convention). */
  readonly yaw?: number;
  /** Radians clamped to `[-78deg, +78deg]`. */
  readonly pitch?: number;
  /** Optional world-space point to aim at on spawn (overrides `yaw`/`pitch` when supplied). */
  readonly lookAt?: readonly [number, number, number];
}

export interface FreeRoamInputState {
  /** Forward/back intent in `[-1, 1]` (`+1` = forward). */
  readonly forward?: number;
  /** Strafe intent in `[-1, 1]` (`+1` = right). */
  readonly right?: number;
  /** Sprint toggle (`walkSpeed -> sprintSpeed`). */
  readonly sprint?: boolean;
  /** Hop / step impulse when grounded. */
  readonly jump?: boolean;
  /** Incremental yaw delta (radians) applied this step. */
  readonly yawDelta?: number;
  /** Incremental pitch delta (radians) applied this step. */
  readonly pitchDelta?: number;
  /** Explicit yaw override (radians) when driving deterministically. */
  readonly setYaw?: number;
  /** Explicit pitch override (radians) when driving deterministically. */
  readonly setPitch?: number;
}

export interface OrbitControlsLike {
  enabled: boolean;
  target: THREE.Vector3;
  enableDamping: boolean;
  dampingFactor: number;
  update(): void;
  dispose(): void;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export type OrbitControlsConstructor = new (
  camera: THREE.Camera,
  domElement?: HTMLElement | null,
) => OrbitControlsLike;

export interface FreeRoamColliderStats {
  readonly walkableTriangles: number;
  readonly wallTriangles: number;
  readonly ceilingTriangles: number;
  readonly gridCells: number;
  readonly cellSize: number;
  readonly buildMs: number;
}

interface TriangleGridBucket {
  /** Packed stride 18: ax,ay,az, bx,by,bz, cx,cy,cz, nx,ny,nz, minX,minY,minZ, maxX,maxY,maxZ */
  readonly data: Float32Array;
  readonly count: number;
  readonly cellOffsets: Int32Array;
  readonly cellTriIndices: Int32Array;
}

export interface FreeRoamCollider {
  readonly walk: TriangleGridBucket;
  readonly wall: TriangleGridBucket;
  readonly ceil: TriangleGridBucket;
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
  readonly cellSize: number;
  readonly invCellSize: number;
  readonly nx: number;
  readonly nz: number;
  readonly stats: FreeRoamColliderStats;
}

export interface FreeRoamStateSnapshot {
  readonly mode: FreeRoamMode;
  readonly perspective: FreeRoamPerspective;
  readonly position: readonly [number, number, number];
  readonly eyeY: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly isGrounded: boolean;
  readonly speed: number;
  readonly thirdPersonArmDistance: number;
  readonly activePresetIndex: number;
  readonly tweening: boolean;
}

export interface FreeRoamControllerOptions {
  readonly camera: THREE.PerspectiveCamera;
  readonly domElement?: HTMLElement | null;
  readonly collisionRoot: THREE.Object3D;
  readonly cameraPresets?: readonly FreeRoamCameraPreset[];
  readonly spawn?: FreeRoamSpawnConfig;
  readonly initialMode?: FreeRoamMode;
  readonly initialPerspective?: FreeRoamPerspective;
  readonly orbitControls?: OrbitControlsLike | null;
  readonly OrbitControlsClass?: OrbitControlsConstructor;
  readonly eyeHeight?: number;
  readonly capsuleRadius?: number;
  readonly capsuleHeight?: number;
  readonly walkSpeed?: number;
  readonly sprintSpeed?: number;
  readonly maxStepHeight?: number;
  readonly maxCliffDrop?: number;
  readonly allowCliffFall?: boolean;
  readonly thirdPersonDistance?: number;
  readonly thirdPersonShoulderOffset?: number;
  readonly thirdPersonHeightOffset?: number;
  readonly gridCellSize?: number;
  readonly headBobAmplitude?: number;
  readonly mouseSensitivity?: number;
  readonly enablePointerLock?: boolean;
  readonly enableKeyboard?: boolean;
  readonly shouldSkipColliderMesh?: (mesh: THREE.Mesh) => boolean;
  readonly onModeChange?: (mode: FreeRoamMode) => void;
  readonly onPerspectiveChange?: (perspective: FreeRoamPerspective) => void;
  readonly onPresetChange?: (index: number, preset: FreeRoamCameraPreset) => void;
}

const TRI_STRIDE = 18;
const WALKABLE_NY_MIN = 0.52;
const MAX_GRID_CELLS = 262144;
const MAX_PITCH_RAD = (78 * Math.PI) / 180;
const GRAVITY = 14.0;
const JUMP_SPEED = 4.2;
const PRESET_TWEEN_DURATION = 1.1;
const SKIP_ATTACHMENTS = new Set(['foliage-card', 'decal']);

function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function shouldSkipMeshDefault(mesh: THREE.Mesh, customSkip?: (mesh: THREE.Mesh) => boolean): boolean {
  if (!mesh.visible) return true;
  if (customSkip?.(mesh)) return true;
  const ud = mesh.userData as Record<string, unknown> | undefined;
  if (ud) {
    if (ud.noCollider === true || ud.skipCollider === true || ud.noRaycast === true || ud.isSkyDome === true) {
      return true;
    }
    if (typeof ud.attachment === 'string' && SKIP_ATTACHMENTS.has(ud.attachment)) {
      return true;
    }
  }
  const geom = mesh.geometry;
  if (!geom || !geom.getAttribute('position')) return true;

  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  let allTransparentNoWrite = mats.length > 0;
  for (let i = 0; i < mats.length; i++) {
    const m = mats[i];
    if (!m) continue;
    if (!(m.transparent && m.depthWrite === false)) {
      allTransparentNoWrite = false;
      break;
    }
    if (m.side === THREE.BackSide && m.depthWrite === false) {
      return true;
    }
  }
  if (allTransparentNoWrite) return true;
  return false;
}

function isMaterialDoubleSided(mesh: THREE.Mesh): boolean {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (let i = 0; i < mats.length; i++) {
    if (mats[i]?.side === THREE.DoubleSide) return true;
  }
  return false;
}

function buildBucketCSR(
  arr: number[],
  minX: number,
  minZ: number,
  invCellSize: number,
  nx: number,
  nz: number,
): TriangleGridBucket {
  const count = Math.floor(arr.length / TRI_STRIDE);
  const data = new Float32Array(arr);
  const gridCells = nx * nz;
  const cellOffsets = new Int32Array(gridCells + 1);
  if (count === 0) {
    return {
      data,
      count: 0,
      cellOffsets,
      cellTriIndices: new Int32Array(0),
    };
  }

  for (let t = 0; t < count; t++) {
    const o = t * TRI_STRIDE;
    const x0 = clampNum(Math.floor((data[o + 12] - minX) * invCellSize), 0, nx - 1);
    const x1 = clampNum(Math.floor((data[o + 15] - minX) * invCellSize), 0, nx - 1);
    const z0 = clampNum(Math.floor((data[o + 14] - minZ) * invCellSize), 0, nz - 1);
    const z1 = clampNum(Math.floor((data[o + 17] - minZ) * invCellSize), 0, nz - 1);
    for (let gz = z0; gz <= z1; gz++) {
      const rowOff = gz * nx;
      for (let gx = x0; gx <= x1; gx++) {
        cellOffsets[rowOff + gx + 1]++;
      }
    }
  }

  for (let c = 1; c <= gridCells; c++) {
    cellOffsets[c] += cellOffsets[c - 1];
  }

  const totalRefs = cellOffsets[gridCells];
  const cellTriIndices = new Int32Array(totalRefs);
  const writePtr = new Int32Array(cellOffsets.subarray(0, gridCells));

  for (let t = 0; t < count; t++) {
    const o = t * TRI_STRIDE;
    const x0 = clampNum(Math.floor((data[o + 12] - minX) * invCellSize), 0, nx - 1);
    const x1 = clampNum(Math.floor((data[o + 15] - minX) * invCellSize), 0, nx - 1);
    const z0 = clampNum(Math.floor((data[o + 14] - minZ) * invCellSize), 0, nz - 1);
    const z1 = clampNum(Math.floor((data[o + 17] - minZ) * invCellSize), 0, nz - 1);
    for (let gz = z0; gz <= z1; gz++) {
      const rowOff = gz * nx;
      for (let gx = x0; gx <= x1; gx++) {
        const cid = rowOff + gx;
        cellTriIndices[writePtr[cid]++] = t;
      }
    }
  }

  return { data, count, cellOffsets, cellTriIndices };
}

/**
 * Pre-index all solid triangles under `root` into flat typed CSR spatial hash grids
 * separated into walkable (`ny > 0.52`), wall/obstacle (`|ny| <= 0.52`), and ceiling (`ny < -0.52`).
 */
export function buildCollider(
  root: THREE.Object3D,
  opts?: { cellSize?: number; shouldSkipMesh?: (mesh: THREE.Mesh) => boolean },
): FreeRoamCollider {
  const t0 = performance.now();
  root.updateMatrixWorld(true);

  const walkArr: number[] = [];
  const wallArr: number[] = [];
  const ceilArr: number[] = [];

  let bMinX = Infinity;
  let bMinZ = Infinity;
  let bMaxX = -Infinity;
  let bMaxZ = -Infinity;

  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();

  const pushTri = (
    e: ArrayLike<number>,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    doubleSided: boolean,
  ): void => {
    const wax = e[0] * ax + e[4] * ay + e[8] * az + e[12];
    const way = e[1] * ax + e[5] * ay + e[9] * az + e[13];
    const waz = e[2] * ax + e[6] * ay + e[10] * az + e[14];

    const wbx = e[0] * bx + e[4] * by + e[8] * bz + e[12];
    const wby = e[1] * bx + e[5] * by + e[9] * bz + e[13];
    const wbz = e[2] * bx + e[6] * by + e[10] * bz + e[14];

    const wcx = e[0] * cx + e[4] * cy + e[8] * cz + e[12];
    const wcy = e[1] * cx + e[5] * cy + e[9] * cz + e[13];
    const wcz = e[2] * cx + e[6] * cy + e[10] * cz + e[14];

    const e1x = wbx - wax;
    const e1y = wby - way;
    const e1z = wbz - waz;
    const e2x = wcx - wax;
    const e2y = wcy - way;
    const e2z = wcz - waz;

    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const areaLen = Math.hypot(nx, ny, nz);
    if (areaLen < 1e-8) return;
    const invLen = 1 / areaLen;
    nx *= invLen;
    ny *= invLen;
    nz *= invLen;

    let target: number[];
    let tbx = wbx;
    let tby = wby;
    let tbz = wbz;
    let tcx = wcx;
    let tcy = wcy;
    let tcz = wcz;

    if (ny > WALKABLE_NY_MIN) {
      target = walkArr;
    } else if (ny < -WALKABLE_NY_MIN) {
      if (doubleSided) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
        tbx = wcx;
        tby = wcy;
        tbz = wcz;
        tcx = wbx;
        tcy = wby;
        tcz = wbz;
        target = walkArr;
      } else {
        target = ceilArr;
      }
    } else {
      target = wallArr;
    }

    const triMinX = wax < wbx ? (wax < wcx ? wax : wcx) : wbx < wcx ? wbx : wcx;
    const triMaxX = wax > wbx ? (wax > wcx ? wax : wcx) : wbx > wcx ? wbx : wcx;
    const triMinY = way < wby ? (way < wcy ? way : wcy) : wby < wcy ? wby : wcy;
    const triMaxY = way > wby ? (way > wcy ? way : wcy) : wby > wcy ? wby : wcy;
    const triMinZ = waz < wbz ? (waz < wcz ? waz : wcz) : wbz < wcz ? wbz : wcz;
    const triMaxZ = waz > wbz ? (waz > wcz ? waz : wcz) : wbz > wcz ? wbz : wcz;

    if (triMinX < bMinX) bMinX = triMinX;
    if (triMaxX > bMaxX) bMaxX = triMaxX;
    if (triMinZ < bMinZ) bMinZ = triMinZ;
    if (triMaxZ > bMaxZ) bMaxZ = triMaxZ;

    target.push(
      wax, way, waz,
      tbx, tby, tbz,
      tcx, tcy, tcz,
      nx, ny, nz,
      triMinX, triMinY, triMinZ,
      triMaxX, triMaxY, triMaxZ,
    );
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (shouldSkipMeshDefault(obj, opts?.shouldSkipMesh)) return;

    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    if (!pos) return;
    const idx = geom.getIndex();
    const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
    if (triCount === 0) return;

    const doubleSided = isMaterialDoubleSided(obj);
    if (obj instanceof THREE.InstancedMesh) {
      const count = obj.count;
      for (let i = 0; i < count; i++) {
        obj.getMatrixAt(i, instMat);
        worldMat.multiplyMatrices(obj.matrixWorld, instMat);
        const e = worldMat.elements;
        for (let t = 0; t < triCount; t++) {
          const i0 = idx ? idx.getX(t * 3) : t * 3;
          const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
          const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
          pushTri(
            e,
            pos.getX(i0), pos.getY(i0), pos.getZ(i0),
            pos.getX(i1), pos.getY(i1), pos.getZ(i1),
            pos.getX(i2), pos.getY(i2), pos.getZ(i2),
            doubleSided,
          );
        }
      }
    } else {
      const e = obj.matrixWorld.elements;
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        pushTri(
          e,
          pos.getX(i0), pos.getY(i0), pos.getZ(i0),
          pos.getX(i1), pos.getY(i1), pos.getZ(i1),
          pos.getX(i2), pos.getY(i2), pos.getZ(i2),
          doubleSided,
        );
      }
    }
  });

  if (!Number.isFinite(bMinX)) {
    bMinX = -1;
    bMaxX = 1;
    bMinZ = -1;
    bMaxZ = 1;
  } else {
    bMinX -= 0.1;
    bMaxX += 0.1;
    bMinZ -= 0.1;
    bMaxZ += 0.1;
  }

  let cellSize = Math.max(0.25, opts?.cellSize ?? 2.0);
  const spanX = Math.max(0.5, bMaxX - bMinX);
  const spanZ = Math.max(0.5, bMaxZ - bMinZ);
  let nx = Math.max(1, Math.ceil(spanX / cellSize));
  let nz = Math.max(1, Math.ceil(spanZ / cellSize));
  while (nx * nz > MAX_GRID_CELLS) {
    cellSize *= 1.5;
    nx = Math.max(1, Math.ceil(spanX / cellSize));
    nz = Math.max(1, Math.ceil(spanZ / cellSize));
  }
  const invCellSize = 1 / cellSize;

  const walk = buildBucketCSR(walkArr, bMinX, bMinZ, invCellSize, nx, nz);
  const wall = buildBucketCSR(wallArr, bMinX, bMinZ, invCellSize, nx, nz);
  const ceil = buildBucketCSR(ceilArr, bMinX, bMinZ, invCellSize, nx, nz);

  const buildMs = Math.round((performance.now() - t0) * 100) / 100;
  return {
    walk,
    wall,
    ceil,
    minX: bMinX,
    minZ: bMinZ,
    maxX: bMaxX,
    maxZ: bMaxZ,
    cellSize,
    invCellSize,
    nx,
    nz,
    stats: {
      walkableTriangles: walk.count,
      wallTriangles: wall.count,
      ceilingTriangles: ceil.count,
      gridCells: nx * nz,
      cellSize,
      buildMs,
    },
  };
}

/**
 * Closest point on 3D triangle (A, B, C) to query point (px, py, pz).
 * Writes result into `outXYZ[0..2]`, zero allocation.
 */
function closestPointOnTri3D(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  outXYZ: Float64Array,
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    outXYZ[0] = ax;
    outXYZ[1] = ay;
    outXYZ[2] = az;
    return;
  }

  const bpx = px - bx;
  const bpy = py - by;
  const bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    outXYZ[0] = bx;
    outXYZ[1] = by;
    outXYZ[2] = bz;
    return;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    outXYZ[0] = ax + v * abx;
    outXYZ[1] = ay + v * aby;
    outXYZ[2] = az + v * abz;
    return;
  }

  const cpx = px - cx;
  const cpy = py - cy;
  const cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    outXYZ[0] = cx;
    outXYZ[1] = cy;
    outXYZ[2] = cz;
    return;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    outXYZ[0] = ax + w * acx;
    outXYZ[1] = ay + w * acy;
    outXYZ[2] = az + w * acz;
    return;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    outXYZ[0] = bx + w * (cx - bx);
    outXYZ[1] = by + w * (cy - by);
    outXYZ[2] = bz + w * (cz - bz);
    return;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  outXYZ[0] = ax + abx * v + acx * w;
  outXYZ[1] = ay + aby * v + acy * w;
  outXYZ[2] = az + abz * v + acz * w;
}

/**
 * Closest point distance squared between a vertical segment `(cx, y0..y1, cz)` and edge `(ax,ay,az)-(bx,by,bz)`.
 * Updates `bestDistSq` & `bestQ[0..2]` if closer.
 */
function testVerticalSegVsEdge(
  cx: number,
  y0: number,
  y1: number,
  cz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  bestQ: Float64Array,
  bestState: Float64Array,
): void {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const lenXZSq = dx * dx + dz * dz;
  let t: number;
  if (lenXZSq > 1e-10) {
    t = clampNum(((cx - ax) * dx + (cz - az) * dz) / lenXZSq, 0, 1);
  } else {
    t = 0;
  }
  const qx = ax + dx * t;
  const qy = ay + dy * t;
  const qz = az + dz * t;
  const sy = clampNum(qy, y0, y1);
  const ex = cx - qx;
  const ey = sy - qy;
  const ez = cz - qz;
  const dSq = ex * ex + ey * ey + ez * ez;
  if (dSq < bestState[0]) {
    bestState[0] = dSq;
    bestQ[0] = qx;
    bestQ[1] = qy;
    bestQ[2] = qz;
  }
}

/**
 * Point-in-triangle test using signed edge products against unit normal `(nx, ny, nz)`.
 */
function isPointInTri3D(
  qx: number,
  qy: number,
  qz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  ny: number,
  nz: number,
): boolean {
  const c1x = (by - ay) * (qz - az) - (bz - az) * (qy - ay);
  const c1y = (bz - az) * (qx - ax) - (bx - ax) * (qz - az);
  const c1z = (bx - ax) * (qy - ay) - (by - ay) * (qx - ax);
  if (c1x * nx + c1y * ny + c1z * nz < -1e-6) return false;

  const c2x = (cy - by) * (qz - bz) - (cz - bz) * (qy - by);
  const c2y = (cz - bz) * (qx - bx) - (cx - bx) * (qz - bz);
  const c2z = (cx - bx) * (qy - by) - (cy - by) * (qx - bx);
  if (c2x * nx + c2y * ny + c2z * nz < -1e-6) return false;

  const c3x = (ay - cy) * (qz - cz) - (az - cz) * (qy - cy);
  const c3y = (az - cz) * (qx - cx) - (ax - cx) * (qz - cz);
  const c3z = (ax - cx) * (qy - cy) - (ay - cy) * (qx - cx);
  return c3x * nx + c3y * ny + c3z * nz >= -1e-6;
}

/**
 * Zero-GC 2D XZ closest-point-on-triangle returning barycentric weights in `outUVW[0..2]`.
 */
function closestPointTriXZBary(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  outUVW: Float64Array,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const acx = cx - ax;
  const acz = cz - az;
  const apx = px - ax;
  const apz = pz - az;

  const d1 = abx * apx + abz * apz;
  const d2 = acx * apx + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    outUVW[0] = 1;
    outUVW[1] = 0;
    outUVW[2] = 0;
    return apx * apx + apz * apz;
  }

  const bpx = px - bx;
  const bpz = pz - bz;
  const d3 = abx * bpx + abz * bpz;
  const d4 = acx * bpx + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    outUVW[0] = 0;
    outUVW[1] = 1;
    outUVW[2] = 0;
    return bpx * bpx + bpz * bpz;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    outUVW[0] = 1 - v;
    outUVW[1] = v;
    outUVW[2] = 0;
    const dx = px - (ax + v * abx);
    const dz = pz - (az + v * abz);
    return dx * dx + dz * dz;
  }

  const cpx = px - cx;
  const cpz = pz - cz;
  const d5 = abx * cpx + abz * cpz;
  const d6 = acx * cpx + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    outUVW[0] = 0;
    outUVW[1] = 0;
    outUVW[2] = 1;
    return cpx * cpx + cpz * cpz;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    outUVW[0] = 1 - w;
    outUVW[1] = 0;
    outUVW[2] = w;
    const dx = px - (ax + w * acx);
    const dz = pz - (az + w * acz);
    return dx * dx + dz * dz;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    outUVW[0] = 0;
    outUVW[1] = 1 - w;
    outUVW[2] = w;
    const dx = px - (bx + w * (cx - bx));
    const dz = pz - (bz + w * (cz - bz));
    return dx * dx + dz * dz;
  }

  const invDenom = 1 / (va + vb + vc);
  const v = vb * invDenom;
  const w = vc * invDenom;
  outUVW[0] = 1 - v - w;
  outUVW[1] = v;
  outUVW[2] = w;
  return 0;
}

/**
 * Möller–Trumbore ray-triangle intersection (double-sided for spring-arm occlusion).
 */
function intersectRayTri(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  maxDist: number,
): number {
  const e1x = bx - ax;
  const e1y = by - ay;
  const e1z = bz - az;
  const e2x = cx - ax;
  const e2y = cy - ay;
  const e2z = cz - az;

  const hx = dy * e2z - dz * e2y;
  const hy = dz * e2x - dx * e2z;
  const hz = dx * e2y - dy * e2x;
  const a = e1x * hx + e1y * hy + e1z * hz;
  if (a > -1e-7 && a < 1e-7) return Infinity;

  const f = 1 / a;
  const sx = ox - ax;
  const sy = oy - ay;
  const sz = oz - az;
  const u = f * (sx * hx + sy * hy + sz * hz);
  if (u < 0 || u > 1) return Infinity;

  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = f * (dx * qx + dy * qy + dz * qz);
  if (v < 0 || u + v > 1) return Infinity;

  const t = f * (e2x * qx + e2y * qy + e2z * qz);
  return t > 0.02 && t < maxDist ? t : Infinity;
}

/**
 * Zero-GC dual-mode (`'walk' | 'director'`) navigation controller compatible with WebGPU & WebGL2.
 * Supports smooth 18+ step stair climbing, sliding 3D capsule-vs-wall collision, cliff drop guards,
 * 1st-person / damped 3rd-person spring-arm ray-sweep (`V`), OrbitControls director mode (`Tab`),
 * preset camera tweens (`1..8`), and deterministic headless `step(dt, input)` automation.
 */
export class FreeRoamController {
  readonly camera: THREE.PerspectiveCamera;
  readonly domElement: HTMLElement | null;
  readonly collider: FreeRoamCollider;
  readonly cameraPresets: readonly FreeRoamCameraPreset[];

  private readonly orbitControls: OrbitControlsLike | null;
  private readonly ownsOrbitControls: boolean;

  private readonly eyeHeight: number;
  private readonly capsuleRadius: number;
  private readonly capsuleHeight: number;
  private readonly walkSpeed: number;
  private readonly sprintSpeed: number;
  private readonly maxStepHeight: number;
  private readonly maxCliffDrop: number;
  private allowCliffFallFlag: boolean;
  private readonly thirdPersonDistance: number;
  private readonly thirdPersonShoulderOffset: number;
  private readonly thirdPersonHeightOffset: number;
  private readonly headBobAmplitude: number;
  private readonly mouseSensitivity: number;
  private readonly enablePointerLock: boolean;
  private readonly enableKeyboard: boolean;

  private readonly onModeChange?: (mode: FreeRoamMode) => void;
  private readonly onPerspectiveChange?: (perspective: FreeRoamPerspective) => void;
  private readonly onPresetChange?: (index: number, preset: FreeRoamCameraPreset) => void;

  private mode: FreeRoamMode;
  private perspective: FreeRoamPerspective;

  private posX = 0;
  private posY = 0;
  private posZ = 0;
  private lastSafeY = 0;
  private vy = 0;
  private isGrounded = true;
  private smoothEyeY = 1.65;
  private yaw = 0;
  private pitch = 0;
  private speed = 0;
  private bobPhase = 0;
  private currentArmDist: number;
  private activePresetIndex = -1;

  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private disposed = false;

  private readonly keys = new Set<string>();

  // Preset tween scratch (pre-allocated, zero-GC)
  private tweenActive = false;
  private tweenElapsed = 0;
  private tweenFromFov = 50;
  private tweenToFov = 50;
  private readonly tweenFromPos = new THREE.Vector3();
  private readonly tweenFromTarget = new THREE.Vector3();
  private readonly tweenToPos = new THREE.Vector3();
  private readonly tweenToTarget = new THREE.Vector3();

  // Zero-GC solver scratch buffers
  private readonly triStamp: Uint32Array;
  private stampId = 1;
  private readonly tmpQ = new Float64Array(3);
  private readonly tmpBestQ = new Float64Array(3);
  private readonly tmpBestState = new Float64Array(1);
  private readonly tmpUVW = new Float64Array(3);
  private readonly tmpWallPos = new Float64Array(2);
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpLookTarget = new THREE.Vector3();

  // Bound event listeners for clean dispose()
  private readonly handleKeyDown: (e: KeyboardEvent) => void;
  private readonly handleKeyUp: (e: KeyboardEvent) => void;
  private readonly handleBlur: () => void;
  private readonly handlePointerDown: (e: PointerEvent) => void;
  private readonly handlePointerMove: (e: PointerEvent) => void;
  private readonly handlePointerUp: () => void;
  private readonly handleMouseMove: (e: MouseEvent) => void;
  private readonly handleOrbitStart: () => void;

  constructor(options: FreeRoamControllerOptions);
  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement | null | undefined,
    collisionRoot: THREE.Object3D,
    options?: Omit<FreeRoamControllerOptions, 'camera' | 'domElement' | 'collisionRoot'>,
  );
  constructor(
    arg0: FreeRoamControllerOptions | THREE.PerspectiveCamera,
    arg1?: HTMLElement | null,
    arg2?: THREE.Object3D,
    arg3?: Omit<FreeRoamControllerOptions, 'camera' | 'domElement' | 'collisionRoot'>,
  ) {
    const opts: FreeRoamControllerOptions =
      arg0 instanceof THREE.PerspectiveCamera
        ? {
            ...(arg3 ?? {}),
            camera: arg0,
            domElement: arg1 ?? null,
            collisionRoot: arg2!,
          }
        : arg0;

    this.camera = opts.camera;
    this.domElement = opts.domElement ?? null;
    this.cameraPresets = opts.cameraPresets ?? [];

    this.eyeHeight = opts.eyeHeight ?? 1.65;
    this.capsuleRadius = opts.capsuleRadius ?? 0.32;
    this.capsuleHeight = opts.capsuleHeight ?? 1.72;
    this.walkSpeed = opts.walkSpeed ?? 3.4;
    this.sprintSpeed = opts.sprintSpeed ?? 6.0;
    this.maxStepHeight = opts.maxStepHeight ?? 0.34;
    this.maxCliffDrop = opts.maxCliffDrop ?? 1.5;
    this.allowCliffFallFlag = opts.allowCliffFall ?? false;
    this.thirdPersonDistance = opts.thirdPersonDistance ?? 3.2;
    this.thirdPersonShoulderOffset = opts.thirdPersonShoulderOffset ?? 0.42;
    this.thirdPersonHeightOffset = opts.thirdPersonHeightOffset ?? 0.18;
    this.headBobAmplitude = opts.headBobAmplitude ?? 0.028;
    this.mouseSensitivity = opts.mouseSensitivity ?? 0.0022;
    this.enablePointerLock = opts.enablePointerLock ?? true;
    this.enableKeyboard = opts.enableKeyboard ?? true;

    this.onModeChange = opts.onModeChange;
    this.onPerspectiveChange = opts.onPerspectiveChange;
    this.onPresetChange = opts.onPresetChange;

    this.mode = opts.initialMode ?? 'walk';
    this.perspective = opts.initialPerspective ?? 'first-person';
    this.currentArmDist = this.thirdPersonDistance;

    this.collider = buildCollider(opts.collisionRoot, {
      cellSize: opts.gridCellSize ?? 2.0,
      shouldSkipMesh: opts.shouldSkipColliderMesh,
    });

    const maxTris = Math.max(
      this.collider.walk.count,
      this.collider.wall.count,
      this.collider.ceil.count,
      1,
    );
    this.triStamp = new Uint32Array(maxTris);

    this.handleOrbitStart = () => {
      this.tweenActive = false;
    };

    if (opts.orbitControls) {
      this.orbitControls = opts.orbitControls;
      this.ownsOrbitControls = false;
    } else if (this.domElement) {
      const Ctor = opts.OrbitControlsClass ?? (OrbitControls as unknown as OrbitControlsConstructor);
      const ctrl = new Ctor(this.camera, this.domElement);
      ctrl.enableDamping = true;
      ctrl.dampingFactor = 0.065;
      this.orbitControls = ctrl;
      this.ownsOrbitControls = true;
    } else {
      this.orbitControls = null;
      this.ownsOrbitControls = false;
    }
    this.orbitControls?.addEventListener?.('start', this.handleOrbitStart);

    // Initialize spawn pose
    const sp = opts.spawn;
    const spX = sp?.position[0] ?? 0;
    const spY = sp?.position[1] ?? 0;
    const spZ = sp?.position[2] ?? 0;
    let initYaw = sp?.yaw ?? 0;
    let initPitch = clampNum(sp?.pitch ?? 0, -MAX_PITCH_RAD, MAX_PITCH_RAD);
    if (sp?.lookAt) {
      const ldx = sp.lookAt[0] - spX;
      const ldy = sp.lookAt[1] - (spY + this.eyeHeight);
      const ldz = sp.lookAt[2] - spZ;
      initYaw = Math.atan2(-ldx, -ldz);
      initPitch = clampNum(Math.atan2(ldy, Math.hypot(ldx, ldz)), -MAX_PITCH_RAD, MAX_PITCH_RAD);
    }
    this.teleport(spX, spY, spZ, initYaw, initPitch);

    if (this.orbitControls) {
      this.orbitControls.enabled = this.mode === 'director';
      if (this.mode === 'director' && this.cameraPresets.length > 0) {
        this.goToPreset(0, true);
      }
    }

    // Attach DOM listeners cleanly
    this.handleKeyDown = (e: KeyboardEvent) => {
      if (this.disposed || !this.enableKeyboard) return;
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable)) {
        return;
      }
      const code = e.code;
      if (code === 'Tab') {
        e.preventDefault();
        this.setMode(this.mode === 'walk' ? 'director' : 'walk');
        return;
      }
      if (code === 'KeyV' && !e.repeat) {
        this.setPerspective(
          this.perspective === 'first-person' ? 'third-person' : 'first-person',
        );
        return;
      }
      if (code >= 'Digit1' && code <= 'Digit8' && !e.repeat) {
        const idx = code.charCodeAt(5) - 49;
        if (idx >= 0 && idx < this.cameraPresets.length) {
          if (this.mode !== 'director') this.setMode('director');
          this.goToPreset(idx, false);
        }
        return;
      }
      this.keys.add(code);
    };

    this.handleKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };

    this.handleBlur = () => {
      this.keys.clear();
      this.isDragging = false;
    };

    this.handlePointerDown = (e: PointerEvent) => {
      if (this.disposed || this.mode !== 'walk' || e.button !== 0) return;
      this.isDragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      if (this.enablePointerLock && e.shiftKey && this.domElement?.requestPointerLock) {
        try {
          this.domElement.requestPointerLock();
        } catch {
          /* ignore pointer-lock refusal in headless browsers */
        }
      }
    };

    this.handlePointerMove = (e: PointerEvent) => {
      if (this.disposed || this.mode !== 'walk' || !this.isDragging) return;
      if (document.pointerLockElement === this.domElement) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.yaw -= dx * this.mouseSensitivity;
      this.pitch = clampNum(this.pitch - dy * this.mouseSensitivity, -MAX_PITCH_RAD, MAX_PITCH_RAD);
    };

    this.handlePointerUp = () => {
      this.isDragging = false;
    };

    this.handleMouseMove = (e: MouseEvent) => {
      if (this.disposed || this.mode !== 'walk') return;
      if (!this.domElement || document.pointerLockElement !== this.domElement) return;
      this.yaw -= e.movementX * this.mouseSensitivity;
      this.pitch = clampNum(this.pitch - e.movementY * this.mouseSensitivity, -MAX_PITCH_RAD, MAX_PITCH_RAD);
    };

    if (typeof window !== 'undefined' && this.enableKeyboard) {
      window.addEventListener('keydown', this.handleKeyDown);
      window.addEventListener('keyup', this.handleKeyUp);
      window.addEventListener('blur', this.handleBlur);
    }
    if (this.domElement) {
      this.domElement.addEventListener('pointerdown', this.handlePointerDown);
      window.addEventListener('pointermove', this.handlePointerMove);
      window.addEventListener('pointerup', this.handlePointerUp);
      if (this.enablePointerLock && typeof document !== 'undefined') {
        document.addEventListener('mousemove', this.handleMouseMove);
      }
    }
  }

  getMode(): FreeRoamMode {
    return this.mode;
  }

  getPerspective(): FreeRoamPerspective {
    return this.perspective;
  }

  setAllowCliffFall(allow: boolean): void {
    this.allowCliffFallFlag = allow;
  }

  setMode(mode: FreeRoamMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.keys.clear();
    this.isDragging = false;

    if (mode === 'director') {
      if (typeof document !== 'undefined' && document.pointerLockElement === this.domElement) {
        document.exitPointerLock?.();
      }
      if (this.orbitControls) {
        const cp = Math.cos(this.pitch);
        const dirX = -Math.sin(this.yaw) * cp;
        const dirY = Math.sin(this.pitch);
        const dirZ = -Math.cos(this.yaw) * cp;
        this.orbitControls.target.set(
          this.camera.position.x + dirX * 6.0,
          this.camera.position.y + dirY * 6.0,
          this.camera.position.z + dirZ * 6.0,
        );
        this.orbitControls.enabled = true;
        this.orbitControls.update();
      }
    } else {
      this.tweenActive = false;
      if (this.orbitControls) {
        this.orbitControls.enabled = false;
      }
      this.syncCameraWalkPose();
    }
    this.onModeChange?.(mode);
  }

  setPerspective(perspective: FreeRoamPerspective): void {
    if (this.perspective === perspective) return;
    this.perspective = perspective;
    if (perspective === 'third-person') {
      this.currentArmDist = this.thirdPersonDistance;
    }
    if (this.mode === 'walk') {
      this.syncCameraWalkPose();
    }
    this.onPerspectiveChange?.(perspective);
  }

  goToPreset(index: number, instant = false): boolean {
    if (index < 0 || index >= this.cameraPresets.length) return false;
    const preset = this.cameraPresets[index];
    this.activePresetIndex = index;

    if (this.mode !== 'director') {
      this.mode = 'director';
      if (this.orbitControls) this.orbitControls.enabled = true;
      this.onModeChange?.('director');
    }

    const toFov = preset.fov ?? this.camera.fov;
    if (instant) {
      this.tweenActive = false;
      this.camera.position.set(preset.pos[0], preset.pos[1], preset.pos[2]);
      if (Math.abs(toFov - this.camera.fov) > 0.01) {
        this.camera.fov = toFov;
        this.camera.updateProjectionMatrix();
      }
      if (this.orbitControls) {
        this.orbitControls.target.set(preset.target[0], preset.target[1], preset.target[2]);
        this.orbitControls.update();
      } else {
        this.camera.lookAt(preset.target[0], preset.target[1], preset.target[2]);
      }
      this.camera.updateMatrixWorld(true);
    } else {
      this.tweenFromPos.copy(this.camera.position);
      if (this.orbitControls) {
        this.tweenFromTarget.copy(this.orbitControls.target);
      } else {
        this.tweenFromTarget.set(preset.target[0], preset.target[1], preset.target[2]);
      }
      this.tweenFromFov = this.camera.fov;
      this.tweenToPos.set(preset.pos[0], preset.pos[1], preset.pos[2]);
      this.tweenToTarget.set(preset.target[0], preset.target[1], preset.target[2]);
      this.tweenToFov = toFov;
      this.tweenElapsed = 0;
      this.tweenActive = true;
    }

    this.onPresetChange?.(index, preset);
    return true;
  }

  teleport(x: number, y: number, z: number, yaw?: number, pitch?: number): void {
    this.posX = x;
    this.posY = y;
    this.posZ = z;
    this.vy = 0;
    this.speed = 0;
    this.bobPhase = 0;

    const floorY = this.sampleWalkableFloor(x, z, y, this.maxStepHeight, 0.5, this.capsuleRadius * 0.65);
    if (Number.isFinite(floorY)) {
      this.posY = floorY;
      this.isGrounded = true;
      this.lastSafeY = floorY;
    } else {
      this.isGrounded = true;
      this.lastSafeY = y;
    }
    this.smoothEyeY = this.posY + this.eyeHeight;

    if (yaw !== undefined) this.yaw = yaw;
    if (pitch !== undefined) this.pitch = clampNum(pitch, -MAX_PITCH_RAD, MAX_PITCH_RAD);

    if (this.mode === 'walk') {
      this.syncCameraWalkPose();
    }
  }

  getState(): FreeRoamStateSnapshot {
    return {
      mode: this.mode,
      perspective: this.perspective,
      position: [this.posX, this.posY, this.posZ],
      eyeY: this.smoothEyeY,
      yaw: this.yaw,
      pitch: this.pitch,
      isGrounded: this.isGrounded,
      speed: this.speed,
      thirdPersonArmDistance: this.currentArmDist,
      activePresetIndex: this.activePresetIndex,
      tweening: this.tweenActive,
    };
  }

  step(dt: number, input?: FreeRoamInputState): void {
    if (this.disposed) return;
    const clampedDt = clampNum(dt, 0, 0.1);
    if (clampedDt <= 0) return;

    if (this.mode === 'director') {
      this.stepDirector(clampedDt);
      return;
    }

    // Read deterministic input or live keyboard state
    if (input?.setYaw !== undefined) this.yaw = input.setYaw;
    if (input?.setPitch !== undefined) this.pitch = clampNum(input.setPitch, -MAX_PITCH_RAD, MAX_PITCH_RAD);
    if (input?.yawDelta) this.yaw += input.yawDelta;
    if (input?.pitchDelta) this.pitch = clampNum(this.pitch + input.pitchDelta, -MAX_PITCH_RAD, MAX_PITCH_RAD);

    let forwardInput = 0;
    let rightInput = 0;
    let sprint = false;
    let jump = false;

    if (input !== undefined) {
      forwardInput = clampNum(input.forward ?? 0, -1, 1);
      rightInput = clampNum(input.right ?? 0, -1, 1);
      sprint = Boolean(input.sprint);
      jump = Boolean(input.jump);
    } else if (this.enableKeyboard) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forwardInput += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forwardInput -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) rightInput += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) rightInput -= 1;
      sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      jump = this.keys.has('Space');
    }

    const inputLen = Math.hypot(forwardInput, rightInput);
    if (inputLen > 1) {
      forwardInput /= inputLen;
      rightInput /= inputLen;
    }

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rgtX = cosY;
    const rgtZ = -sinY;

    const targetSpeed = sprint ? this.sprintSpeed : this.walkSpeed;
    const moveVX = (fwdX * forwardInput + rgtX * rightInput) * targetSpeed;
    const moveVZ = (fwdZ * forwardInput + rgtZ * rightInput) * targetSpeed;
    const desiredStepX = moveVX * clampedDt;
    const desiredStepZ = moveVZ * clampedDt;
    const horizDist = Math.hypot(desiredStepX, desiredStepZ);

    const startX = this.posX;
    const startZ = this.posZ;

    if (horizDist > 1e-6) {
      const substeps = Math.max(1, Math.ceil(horizDist / Math.max(0.08, this.capsuleRadius * 0.42)));
      const subDX = desiredStepX / substeps;
      const subDZ = desiredStepZ / substeps;
      const dirX = desiredStepX / horizDist;
      const dirZ = desiredStepZ / horizDist;
      const subDist = horizDist / substeps;

      for (let s = 0; s < substeps; s++) {
        this.integrateHorizontalSubstep(subDX, subDZ, dirX, dirZ, subDist);
      }
    } else if (this.collider.wall.count > 0) {
      this.resolveWalls(this.posX, this.posY + 0.04, this.posY + this.capsuleHeight, this.posZ, this.capsuleRadius);
      this.posX = this.tmpWallPos[0];
      this.posZ = this.tmpWallPos[1];
    }

    const movedDist = Math.hypot(this.posX - startX, this.posZ - startZ);
    this.speed = movedDist / clampedDt;

    // Vertical ground follow, hop, and gravity
    if (this.isGrounded && jump) {
      this.vy = JUMP_SPEED;
      this.isGrounded = false;
    }

    if (this.isGrounded) {
      const floorY = this.sampleWalkableFloor(
        this.posX,
        this.posZ,
        this.posY,
        this.maxStepHeight,
        this.maxStepHeight + 0.16,
        this.capsuleRadius * 0.65,
      );
      if (Number.isFinite(floorY)) {
        this.posY = floorY;
        this.lastSafeY = floorY;
        this.vy = 0;
      } else if (this.allowCliffFallFlag) {
        this.isGrounded = false;
      } else {
        this.posY = this.lastSafeY;
        this.vy = 0;
      }
    } else {
      const prevY = this.posY;
      this.vy -= GRAVITY * clampedDt;
      let nextY = prevY + this.vy * clampedDt;

      if (this.vy > 0) {
        const ceilY = this.findCeilingBelow(
          this.posX,
          this.posZ,
          prevY + this.capsuleHeight * 0.6,
          nextY + this.capsuleHeight,
        );
        if (nextY + this.capsuleHeight > ceilY) {
          nextY = Math.max(prevY, ceilY - this.capsuleHeight - 0.01);
          this.vy = 0;
        }
      }

      const floorY = this.sampleWalkableFloor(
        this.posX,
        this.posZ,
        Math.max(prevY, nextY),
        this.maxStepHeight * 0.5,
        Math.max(this.maxCliffDrop * 2.0, prevY - nextY + 0.6),
        this.capsuleRadius * 0.65,
      );
      if (this.vy <= 0 && Number.isFinite(floorY) && nextY <= floorY) {
        this.posY = floorY;
        this.lastSafeY = floorY;
        this.vy = 0;
        this.isGrounded = true;
      } else {
        this.posY = nextY;
      }
    }

    // Damped eye interpolation for butter-smooth stair climbing
    const targetEyeY = this.posY + this.eyeHeight;
    const eyeLerp = 1 - Math.exp(-14.0 * clampedDt);
    this.smoothEyeY += (targetEyeY - this.smoothEyeY) * eyeLerp;

    // Subtle head-bob phase
    if (this.isGrounded && this.speed > 0.25) {
      this.bobPhase += this.speed * clampedDt * 2.15;
    }

    this.syncCameraWalkPose(clampedDt);
  }

  private integrateHorizontalSubstep(
    subDX: number,
    subDZ: number,
    dirX: number,
    dirZ: number,
    subDist: number,
  ): void {
    const startX = this.posX;
    const startZ = this.posZ;
    const r = this.capsuleRadius;
    const h = this.capsuleHeight;

    // 1. Normal horizontal move & wall resolution
    this.resolveWalls(startX + subDX, this.posY + 0.04, this.posY + h, startZ + subDZ, r);
    let candX = this.tmpWallPos[0];
    let candZ = this.tmpWallPos[1];
    let candY = this.posY;
    const normalProgress = (candX - startX) * dirX + (candZ - startZ) * dirZ;

    // 2. Stair step-up candidate when grounded & blocked by low riser (< maxStepHeight)
    if (this.isGrounded && normalProgress < subDist * 0.98) {
      const ceilY = this.findCeilingBelow(startX, startZ, this.posY + h * 0.85, this.posY + h + this.maxStepHeight + 0.05);
      const stepUpAmt = Math.min(this.maxStepHeight, ceilY - (this.posY + h) - 0.01);
      if (stepUpAmt > 0.025) {
        const testY = this.posY + stepUpAmt;
        this.resolveWalls(startX + subDX, testY + 0.04, testY + h, startZ + subDZ, r);
        let sx = this.tmpWallPos[0];
        let sz = this.tmpWallPos[1];
        const landY = this.sampleWalkableFloor(sx, sz, this.posY, this.maxStepHeight, 0.08, r * 0.96);
        if (Number.isFinite(landY) && landY > this.posY + 0.005 && landY <= this.posY + this.maxStepHeight + 0.005) {
          this.resolveWalls(sx, landY + 0.04, landY + h, sz, r);
          sx = this.tmpWallPos[0];
          sz = this.tmpWallPos[1];
          const stepProgress = (sx - startX) * dirX + (sz - startZ) * dirZ;
          if (stepProgress > normalProgress + 1e-4) {
            candX = sx;
            candZ = sz;
            candY = landY;
          }
        }
      }
    }

    // 3. Cliff drop guard preventing unintended walking off > maxCliffDrop ledges
    if (!this.allowCliffFallFlag) {
      const refY = this.isGrounded ? candY : this.lastSafeY;
      const safeFull = this.sampleWalkableFloor(
        candX,
        candZ,
        refY,
        this.maxStepHeight,
        this.maxCliffDrop,
        0.14,
      );
      if (!Number.isFinite(safeFull)) {
        const safeXOnly = this.sampleWalkableFloor(
          candX,
          startZ,
          this.posY,
          this.maxStepHeight,
          this.maxCliffDrop,
          0.14,
        );
        const safeZOnly = this.sampleWalkableFloor(
          startX,
          candZ,
          this.posY,
          this.maxStepHeight,
          this.maxCliffDrop,
          0.14,
        );
        if (Number.isFinite(safeXOnly)) {
          candZ = startZ;
          candY = Math.min(candY, safeXOnly);
        } else if (Number.isFinite(safeZOnly)) {
          candX = startX;
          candY = Math.min(candY, safeZOnly);
        } else {
          candX = startX;
          candZ = startZ;
          candY = this.posY;
        }
      }
    }

    this.posX = candX;
    this.posZ = candZ;
    this.posY = candY;
  }

  private stepDirector(dt: number): void {
    if (this.tweenActive) {
      this.tweenElapsed += dt;
      const k = clampNum(this.tweenElapsed / PRESET_TWEEN_DURATION, 0, 1);
      const e = easeInOutCubic(k);
      this.camera.position.lerpVectors(this.tweenFromPos, this.tweenToPos, e);
      if (this.orbitControls) {
        this.orbitControls.target.lerpVectors(this.tweenFromTarget, this.tweenToTarget, e);
      }
      const nextFov = this.tweenFromFov + (this.tweenToFov - this.tweenFromFov) * e;
      if (Math.abs(nextFov - this.camera.fov) > 0.01) {
        this.camera.fov = nextFov;
        this.camera.updateProjectionMatrix();
      }
      if (k >= 1) {
        this.tweenActive = false;
      }
    }
    if (this.orbitControls) {
      this.orbitControls.update();
    } else if (this.tweenActive) {
      this.camera.lookAt(this.tweenToTarget);
    }
    this.camera.updateMatrixWorld(true);
  }

  private syncCameraWalkPose(dt = 0.016): void {
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);

    const lookDirX = -sinY * cosP;
    const lookDirY = sinP;
    const lookDirZ = -cosY * cosP;
    const rightX = cosY;
    const rightZ = -sinY;

    const speedRatio = this.isGrounded ? clampNum(this.speed / this.walkSpeed, 0, 1.2) : 0;
    const bobY = Math.sin(this.bobPhase * 2) * this.headBobAmplitude * speedRatio;
    const swayX = Math.cos(this.bobPhase) * this.headBobAmplitude * 0.45 * speedRatio;

    if (this.perspective === 'first-person') {
      this.camera.position.set(
        this.posX + rightX * swayX,
        this.smoothEyeY + bobY,
        this.posZ + rightZ * swayX,
      );
      this.tmpEuler.set(this.pitch, this.yaw, 0, 'YXZ');
      this.camera.quaternion.setFromEuler(this.tmpEuler);
    } else {
      const pivotX = this.posX + rightX * this.thirdPersonShoulderOffset;
      const pivotY = this.smoothEyeY + this.thirdPersonHeightOffset + bobY * 0.35;
      const pivotZ = this.posZ + rightZ * this.thirdPersonShoulderOffset;

      const hitDist = this.raycastCollider(
        pivotX,
        pivotY,
        pivotZ,
        -lookDirX,
        -lookDirY,
        -lookDirZ,
        this.thirdPersonDistance,
      );
      const targetArm = Number.isFinite(hitDist)
        ? Math.max(0.45, hitDist - 0.22)
        : this.thirdPersonDistance;

      const dampRate = targetArm < this.currentArmDist ? 28.0 : 8.0;
      const k = 1 - Math.exp(-dampRate * clampNum(dt, 0.001, 0.1));
      this.currentArmDist += (targetArm - this.currentArmDist) * k;
      if (this.currentArmDist > targetArm && targetArm < this.thirdPersonDistance - 0.05) {
        this.currentArmDist = targetArm;
      }

      this.camera.position.set(
        pivotX - lookDirX * this.currentArmDist,
        pivotY - lookDirY * this.currentArmDist,
        pivotZ - lookDirZ * this.currentArmDist,
      );
      this.tmpLookTarget.set(
        pivotX + lookDirX * 8.0,
        pivotY + lookDirY * 8.0,
        pivotZ + lookDirZ * 8.0,
      );
      this.camera.lookAt(this.tmpLookTarget);
    }
    this.camera.updateMatrixWorld(true);
  }

  private nextStamp(): number {
    this.stampId++;
    if (this.stampId >= 0xffffff00) {
      this.triStamp.fill(0);
      this.stampId = 1;
    }
    return this.stampId;
  }

  private resolveWalls(
    cxInit: number,
    yMin: number,
    yMax: number,
    czInit: number,
    radius: number,
  ): void {
    const col = this.collider;
    const wall = col.wall;
    let cx = cxInit;
    let cz = czInit;

    if (wall.count === 0) {
      this.tmpWallPos[0] = cx;
      this.tmpWallPos[1] = cz;
      return;
    }

    const rSq = radius * radius;
    const yBottom = yMin + radius;
    const yTop = Math.max(yBottom, yMax - radius);
    const data = wall.data;
    const offsets = wall.cellOffsets;
    const indices = wall.cellTriIndices;
    const stampArr = this.triStamp;

    for (let iter = 0; iter < 4; iter++) {
      const gx0 = clampNum(Math.floor((cx - radius - col.minX) * col.invCellSize), 0, col.nx - 1);
      const gx1 = clampNum(Math.floor((cx + radius - col.minX) * col.invCellSize), 0, col.nx - 1);
      const gz0 = clampNum(Math.floor((cz - radius - col.minZ) * col.invCellSize), 0, col.nz - 1);
      const gz1 = clampNum(Math.floor((cz + radius - col.minZ) * col.invCellSize), 0, col.nz - 1);

      const stamp = this.nextStamp();
      let moved = false;

      for (let gz = gz0; gz <= gz1; gz++) {
        const rowOff = gz * col.nx;
        for (let gx = gx0; gx <= gx1; gx++) {
          const cid = rowOff + gx;
          const start = offsets[cid];
          const end = offsets[cid + 1];
          for (let k = start; k < end; k++) {
            const tid = indices[k];
            if (stampArr[tid] === stamp) continue;
            stampArr[tid] = stamp;

            const o = tid * TRI_STRIDE;
            if (data[o + 16] < yMin || data[o + 13] > yMax) continue;
            if (data[o + 15] < cx - radius || data[o + 12] > cx + radius) continue;
            if (data[o + 17] < cz - radius || data[o + 14] > cz + radius) continue;

            const ax = data[o];
            const ay = data[o + 1];
            const az = data[o + 2];
            const bx = data[o + 3];
            const by = data[o + 4];
            const bz = data[o + 5];
            const tcx = data[o + 6];
            const tcy = data[o + 7];
            const tcz = data[o + 8];
            const nx = data[o + 9];
            const ny = data[o + 10];
            const nz = data[o + 11];

            // Initialize closest distance from vertical segment endpoints to triangle
            this.tmpBestState[0] = Infinity;

            closestPointOnTri3D(cx, yBottom, cz, ax, ay, az, bx, by, bz, tcx, tcy, tcz, this.tmpQ);
            let ex = cx - this.tmpQ[0];
            let ey = yBottom - this.tmpQ[1];
            let ez = cz - this.tmpQ[2];
            let dSq = ex * ex + ey * ey + ez * ez;
            if (dSq < this.tmpBestState[0]) {
              this.tmpBestState[0] = dSq;
              this.tmpBestQ[0] = this.tmpQ[0];
              this.tmpBestQ[1] = this.tmpQ[1];
              this.tmpBestQ[2] = this.tmpQ[2];
            }

            if (yTop > yBottom) {
              closestPointOnTri3D(cx, yTop, cz, ax, ay, az, bx, by, bz, tcx, tcy, tcz, this.tmpQ);
              ex = cx - this.tmpQ[0];
              ey = yTop - this.tmpQ[1];
              ez = cz - this.tmpQ[2];
              dSq = ex * ex + ey * ey + ez * ez;
              if (dSq < this.tmpBestState[0]) {
                this.tmpBestState[0] = dSq;
                this.tmpBestQ[0] = this.tmpQ[0];
                this.tmpBestQ[1] = this.tmpQ[1];
                this.tmpBestQ[2] = this.tmpQ[2];
              }
            }

            // Interior vertical-line projection onto plane (handles vertical & sloped walls cleanly)
            const triMinY = data[o + 13];
            const triMaxY = data[o + 16];
            const yMid = clampNum(0.5 * (Math.max(yBottom, triMinY) + Math.min(yTop, triMaxY)), yBottom, yTop);
            const planeDistMid = (cx - ax) * nx + (yMid - ay) * ny + (cz - az) * nz;
            const pqx = cx - planeDistMid * nx;
            const pqy = yMid - planeDistMid * ny;
            const pqz = cz - planeDistMid * nz;
            if (
              isPointInTri3D(pqx, pqy, pqz, ax, ay, az, bx, by, bz, tcx, tcy, tcz, nx, ny, nz)
            ) {
              dSq = planeDistMid * planeDistMid;
              if (dSq < this.tmpBestState[0]) {
                this.tmpBestState[0] = dSq;
                this.tmpBestQ[0] = pqx;
                this.tmpBestQ[1] = pqy;
                this.tmpBestQ[2] = pqz;
              }
            }

            // Plane piercing test along vertical segment (for sloped obstacles)
            if (Math.abs(ny) > 1e-4) {
              const yPierce = ay - ((cx - ax) * nx + (cz - az) * nz) / ny;
              if (yPierce >= yBottom && yPierce <= yTop) {
                if (isPointInTri3D(cx, yPierce, cz, ax, ay, az, bx, by, bz, tcx, tcy, tcz, nx, ny, nz)) {
                  this.tmpBestState[0] = 0;
                  this.tmpBestQ[0] = cx;
                  this.tmpBestQ[1] = yPierce;
                  this.tmpBestQ[2] = cz;
                }
              }
            }

            // Test vertical segment against all 3 triangle edges
            testVerticalSegVsEdge(cx, yBottom, yTop, cz, ax, ay, az, bx, by, bz, this.tmpBestQ, this.tmpBestState);
            testVerticalSegVsEdge(cx, yBottom, yTop, cz, bx, by, bz, tcx, tcy, tcz, this.tmpBestQ, this.tmpBestState);
            testVerticalSegVsEdge(cx, yBottom, yTop, cz, tcx, tcy, tcz, ax, ay, az, this.tmpBestQ, this.tmpBestState);

            const bestDistSq = this.tmpBestState[0];
            if (bestDistSq < rSq) {
              let px = cx - this.tmpBestQ[0];
              let pz = cz - this.tmpBestQ[2];
              const pLenXZ = Math.hypot(px, pz);
              if (pLenXZ > 1e-5) {
                const dist = Math.sqrt(bestDistSq);
                const push = radius - dist + 1e-4;
                cx += (px / pLenXZ) * push;
                cz += (pz / pLenXZ) * push;
                moved = true;
              } else {
                const nLenXZ = Math.hypot(nx, nz);
                if (nLenXZ > 1e-5) {
                  const side = (cx - ax) * nx + (cz - az) * nz >= 0 ? 1 : -1;
                  const push = radius + 1e-4;
                  cx += (nx / nLenXZ) * side * push;
                  cz += (nz / nLenXZ) * side * push;
                  moved = true;
                }
              }
            }
          }
        }
      }
      if (!moved) break;
    }

    this.tmpWallPos[0] = cx;
    this.tmpWallPos[1] = cz;
  }

  private sampleWalkableFloor(
    cx: number,
    cz: number,
    refY: number,
    maxUp: number,
    maxDown: number,
    probeRadius: number,
  ): number {
    const col = this.collider;
    const walk = col.walk;
    if (walk.count === 0) return -Infinity;

    const rSq = probeRadius * probeRadius;
    const gx0 = clampNum(Math.floor((cx - probeRadius - col.minX) * col.invCellSize), 0, col.nx - 1);
    const gx1 = clampNum(Math.floor((cx + probeRadius - col.minX) * col.invCellSize), 0, col.nx - 1);
    const gz0 = clampNum(Math.floor((cz - probeRadius - col.minZ) * col.invCellSize), 0, col.nz - 1);
    const gz1 = clampNum(Math.floor((cz + probeRadius - col.minZ) * col.invCellSize), 0, col.nz - 1);

    const data = walk.data;
    const offsets = walk.cellOffsets;
    const indices = walk.cellTriIndices;
    const stampArr = this.triStamp;
    const stamp = this.nextStamp();

    const yLo = refY - maxDown;
    const yHi = refY + maxUp;
    let bestY = -Infinity;

    for (let gz = gz0; gz <= gz1; gz++) {
      const rowOff = gz * col.nx;
      for (let gx = gx0; gx <= gx1; gx++) {
        const cid = rowOff + gx;
        const start = offsets[cid];
        const end = offsets[cid + 1];
        for (let k = start; k < end; k++) {
          const tid = indices[k];
          if (stampArr[tid] === stamp) continue;
          stampArr[tid] = stamp;

          const o = tid * TRI_STRIDE;
          if (data[o + 16] < yLo || data[o + 13] > yHi) continue;
          if (data[o + 15] < cx - probeRadius || data[o + 12] > cx + probeRadius) continue;
          if (data[o + 17] < cz - probeRadius || data[o + 14] > cz + probeRadius) continue;

          const dXZSq = closestPointTriXZBary(
            cx,
            cz,
            data[o],
            data[o + 2],
            data[o + 3],
            data[o + 5],
            data[o + 6],
            data[o + 8],
            this.tmpUVW,
          );
          if (dXZSq > rSq) continue;

          const y =
            this.tmpUVW[0] * data[o + 1] +
            this.tmpUVW[1] * data[o + 4] +
            this.tmpUVW[2] * data[o + 7];

          if (y >= yLo && y <= yHi && y > bestY) {
            const ceilY = this.findCeilingBelow(cx, cz, y + 0.25, y + this.capsuleHeight - 0.05);
            if (ceilY >= y + this.capsuleHeight - 0.05) {
              bestY = y;
            }
          }
        }
      }
    }
    return bestY;
  }

  private findCeilingBelow(cx: number, cz: number, yMin: number, yMax: number): number {
    const col = this.collider;
    const ceil = col.ceil;
    if (ceil.count === 0) return Infinity;

    const gx = clampNum(Math.floor((cx - col.minX) * col.invCellSize), 0, col.nx - 1);
    const gz = clampNum(Math.floor((cz - col.minZ) * col.invCellSize), 0, col.nz - 1);
    const cid = gz * col.nx + gx;
    const start = ceil.cellOffsets[cid];
    const end = ceil.cellOffsets[cid + 1];
    const data = ceil.data;
    const indices = ceil.cellTriIndices;

    let bestCeil = Infinity;
    for (let k = start; k < end; k++) {
      const tid = indices[k];
      const o = tid * TRI_STRIDE;
      if (data[o + 16] < yMin || data[o + 13] > yMax) continue;
      if (data[o + 15] < cx || data[o + 12] > cx) continue;
      if (data[o + 17] < cz || data[o + 14] > cz) continue;

      const dXZSq = closestPointTriXZBary(
        cx,
        cz,
        data[o],
        data[o + 2],
        data[o + 3],
        data[o + 5],
        data[o + 6],
        data[o + 8],
        this.tmpUVW,
      );
      if (dXZSq > 1e-6) continue;

      const y =
        this.tmpUVW[0] * data[o + 1] +
        this.tmpUVW[1] * data[o + 4] +
        this.tmpUVW[2] * data[o + 7];
      if (y >= yMin && y < bestCeil) {
        bestCeil = y;
      }
    }
    return bestCeil;
  }

  private raycastBucket(
    bucket: TriangleGridBucket,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
  ): number {
    if (bucket.count === 0) return Infinity;
    const col = this.collider;
    const ex = ox + dx * maxDist;
    const ey = oy + dy * maxDist;
    const ez = oz + dz * maxDist;
    const rMinX = Math.min(ox, ex);
    const rMaxX = Math.max(ox, ex);
    const rMinY = Math.min(oy, ey);
    const rMaxY = Math.max(oy, ey);
    const rMinZ = Math.min(oz, ez);
    const rMaxZ = Math.max(oz, ez);

    const gx0 = clampNum(Math.floor((rMinX - col.minX) * col.invCellSize), 0, col.nx - 1);
    const gx1 = clampNum(Math.floor((rMaxX - col.minX) * col.invCellSize), 0, col.nx - 1);
    const gz0 = clampNum(Math.floor((rMinZ - col.minZ) * col.invCellSize), 0, col.nz - 1);
    const gz1 = clampNum(Math.floor((rMaxZ - col.minZ) * col.invCellSize), 0, col.nz - 1);

    const data = bucket.data;
    const offsets = bucket.cellOffsets;
    const indices = bucket.cellTriIndices;
    const stampArr = this.triStamp;
    const stamp = this.nextStamp();
    let bestT = maxDist;

    for (let gz = gz0; gz <= gz1; gz++) {
      const rowOff = gz * col.nx;
      for (let gx = gx0; gx <= gx1; gx++) {
        const cid = rowOff + gx;
        const start = offsets[cid];
        const end = offsets[cid + 1];
        for (let k = start; k < end; k++) {
          const tid = indices[k];
          if (stampArr[tid] === stamp) continue;
          stampArr[tid] = stamp;

          const o = tid * TRI_STRIDE;
          if (data[o + 15] < rMinX || data[o + 12] > rMaxX) continue;
          if (data[o + 16] < rMinY || data[o + 13] > rMaxY) continue;
          if (data[o + 17] < rMinZ || data[o + 14] > rMaxZ) continue;

          const t = intersectRayTri(
            ox, oy, oz,
            dx, dy, dz,
            data[o], data[o + 1], data[o + 2],
            data[o + 3], data[o + 4], data[o + 5],
            data[o + 6], data[o + 7], data[o + 8],
            bestT,
          );
          if (t < bestT) bestT = t;
        }
      }
    }
    return bestT < maxDist ? bestT : Infinity;
  }

  private raycastCollider(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
  ): number {
    const tWall = this.raycastBucket(this.collider.wall, ox, oy, oz, dx, dy, dz, maxDist);
    const lim1 = Number.isFinite(tWall) ? tWall : maxDist;
    const tWalk = this.raycastBucket(this.collider.walk, ox, oy, oz, dx, dy, dz, lim1);
    const lim2 = Number.isFinite(tWalk) ? tWalk : lim1;
    const tCeil = this.raycastBucket(this.collider.ceil, ox, oy, oz, dx, dy, dz, lim2);
    return Math.min(tWall, tWalk, tCeil);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.keys.clear();

    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.handleKeyDown);
      window.removeEventListener('keyup', this.handleKeyUp);
      window.removeEventListener('blur', this.handleBlur);
      window.removeEventListener('pointermove', this.handlePointerMove);
      window.removeEventListener('pointerup', this.handlePointerUp);
    }
    if (this.domElement) {
      this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
      if (typeof document !== 'undefined') {
        document.removeEventListener('mousemove', this.handleMouseMove);
        if (document.pointerLockElement === this.domElement) {
          document.exitPointerLock?.();
        }
      }
    }
    if (this.orbitControls) {
      this.orbitControls.removeEventListener?.('start', this.handleOrbitStart);
      if (this.ownsOrbitControls) {
        this.orbitControls.dispose();
      }
    }
  }
}

export function createFreeRoamController(options: FreeRoamControllerOptions): FreeRoamController {
  return new FreeRoamController(options);
}
