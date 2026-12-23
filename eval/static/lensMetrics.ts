import {
  evaluateBoundaryColorContinuity,
  evaluateCavityAndUndereaveOcclusion,
  evaluateDepthPlaneValueSeparation,
  evaluateMultiScaleDetailSpectrum,
} from './lensChecks';
import type {
  AttachmentKind,
  BBoxPx,
  ContactMode,
  Fault,
  LensCavityOcclusionAudit,
  LensDepthPlaneAudit,
  LensInstanceFamilyAudit,
  LensObjectAudit,
  LensProfile,
  OpticalClass,
  Vec3Tuple,
} from './types';

export interface HeroCameraBasis {
  readonly pos: Vec3Tuple;
  readonly right: Vec3Tuple;
  readonly up: Vec3Tuple;
  readonly forward: Vec3Tuple;
  readonly tanHalfFovX: number;
  readonly tanHalfFovY: number;
}

export interface RegisteredLensObject {
  readonly objectId: number;
  readonly mesh: string;
  readonly material: string;
  readonly opticalClass: OpticalClass;
  readonly isSolid: boolean;
  readonly attachment?: AttachmentKind;
  readonly contactMode?: ContactMode;
  readonly worldPos: Vec3Tuple;
}

export interface RawAovBuffers {
  readonly width: number;
  readonly height: number;
  readonly near: number;
  readonly far: number;
  readonly sunDir0: Vec3Tuple;
  readonly sunDir90: Vec3Tuple;
  readonly heroCamera: HeroCameraBasis;
  readonly objectIdRgba: Uint8Array;
  readonly albedoRgba: Uint8Array;
  readonly roughMetalRgba: Uint8Array;
  readonly worldNormalRgba: Uint8Array;
  readonly linearDepthRgba: Uint8Array;
  readonly beautyRgba: Uint8Array;
  readonly relight90Rgba: Uint8Array;
}

function srgbByteToLinear(byte: number): number {
  const s = byte / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function linearLumaFromSrgbBytes(r: number, g: number, b: number): number {
  return 0.2126 * srgbByteToLinear(r) + 0.7152 * srgbByteToLinear(g) + 0.0722 * srgbByteToLinear(b);
}

function srgbLumaByte(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function quantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const pos = Math.max(0, Math.min(n - 1, q * (n - 1)));
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, lo + 1);
  const w = pos - lo;
  return sorted[lo] * (1 - w) + sorted[hi] * w;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function stdDev(vals: readonly number[]): number {
  if (vals.length < 2) return 0;
  let sum = 0;
  for (const v of vals) sum += v;
  const mean = sum / vals.length;
  let sq = 0;
  for (const v of vals) {
    const d = v - mean;
    sq += d * d;
  }
  return Math.sqrt(sq / vals.length);
}

function normalizeInstanceSegment(seg: string): string {
  return seg
    .replace(/(?:[-_]+p\d+_\d+)$/i, '')
    .replace(
      /(?:(?:[-_.]+(?:bay|inst|idx|copy|clone|part)[-_#]*\d+)|(?:[-_.]+[rlnp]\d+)|(?:[-_.]+#?\d+)|(?:#\d+))+$/i,
      '',
    )
    .replace(/[-_#.]+$/, '');
}

/**
 * Normalize repeated modular instance mesh names to their canonical family identifier by stripping
 * trailing numeric/bay indices (e.g. `screen_door_01`, `canopy_bay_03`, `door#2`,
 * `psd_r_2__psd_cabinet_housings_1` -> `psd_r__psd_cabinet_housings`).
 */
export function normalizeInstanceFamilyId(meshName: string): string {
  const withoutPrimChunk = meshName.replace(/__p\d+_\d+$/i, '');
  if (withoutPrimChunk.includes('__')) {
    const parts = withoutPrimChunk.split('__').filter(Boolean);
    return parts.map(normalizeInstanceSegment).filter(Boolean).join('__');
  }
  return normalizeInstanceSegment(withoutPrimChunk);
}

function rgbToHueChroma(rLin: number, gLin: number, bLin: number): { hueDeg: number; chroma: number } {
  const mx = Math.max(rLin, gLin, bLin);
  const mn = Math.min(rLin, gLin, bLin);
  const d = mx - mn;
  if (d < 1e-4 || mx < 1e-4) return { hueDeg: 0, chroma: 0 };
  let h = 0;
  if (mx === rLin) h = ((gLin - bLin) / d) % 6;
  else if (mx === gLin) h = (bLin - rLin) / d + 2;
  else h = (rLin - gLin) / d + 4;
  let deg = h * 60;
  if (deg < 0) deg += 360;
  return { hueDeg: deg, chroma: d / (mx + 0.05) };
}

function circularHueDistanceDeg(h1: number, h2: number): number {
  const diff = Math.abs(h1 - h2) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/** Count distinct shading clusters (modes) in a 16-bin normalized shading ratio histogram. */
function countShadingClusters(sortedShading: Float64Array): {
  clusters: number;
  bimodalSharpness: number;
} {
  const n = sortedShading.length;
  if (n < 32) return { clusters: 1, bimodalSharpness: 0 };
  const sLo = quantile(sortedShading, 0.08);
  const sHi = quantile(sortedShading, 0.92);
  const span = sHi - sLo;
  if (span < 0.06) return { clusters: 1, bimodalSharpness: 0 };

  const BINS = 16;
  const hist = new Float64Array(BINS);
  for (let i = 0; i < n; i++) {
    const t = Math.max(0, Math.min(0.9999, (sortedShading[i] - sLo) / span));
    hist[Math.floor(t * BINS)] += 1 / n;
  }

  const smooth = new Float64Array(BINS);
  for (let b = 0; b < BINS; b++) {
    const prev = hist[Math.max(0, b - 1)];
    const curr = hist[b];
    const next = hist[Math.min(BINS - 1, b + 1)];
    smooth[b] = 0.2 * prev + 0.6 * curr + 0.2 * next;
  }

  const peaks: number[] = [];
  for (let b = 0; b < BINS; b++) {
    const left = b > 0 ? smooth[b - 1] : -1;
    const right = b < BINS - 1 ? smooth[b + 1] : -1;
    if (smooth[b] >= left && smooth[b] >= right && smooth[b] >= 0.055) {
      if (peaks.length === 0) {
        peaks.push(b);
      } else {
        const lastPeak = peaks[peaks.length - 1];
        let valley = Infinity;
        for (let k = lastPeak; k <= b; k++) valley = Math.min(valley, smooth[k]);
        const minPeak = Math.min(smooth[lastPeak], smooth[b]);
        if (b - lastPeak >= 2 && valley <= minPeak * 0.58) {
          peaks.push(b);
        } else if (smooth[b] > smooth[lastPeak]) {
          peaks[peaks.length - 1] = b;
        }
      }
    }
  }

  const clusters = Math.max(1, peaks.length);
  const sortedBins = Array.from(hist).sort((a, b) => b - a);
  const top4Mass = (sortedBins[0] ?? 0) + (sortedBins[1] ?? 0) + (sortedBins[2] ?? 0) + (sortedBins[3] ?? 0);
  const bimodalSharpness = Math.max(0, Math.min(1, (top4Mass - 0.25) / 0.62));
  return { clusters, bimodalSharpness };
}

interface TangentBasis2x2 {
  readonly a11: number;
  readonly a21: number;
  readonly a22: number;
}

/**
 * Analytic ray-plane Jacobian mapping screen-pixel central differences `(dS_dx, dS_dy)`
 * to perspective-de-foreshortened metric surface-tangent gradients `(g1, g2)` with unit determinant.
 * Eliminates perspective stretching on oblique floors/walls so isotropic 3D Perlin noise
 * remains isotropic (`anisotropy < 0.30`) at any viewing angle.
 */
function computeBlockTangentTransform(
  cx: number,
  cy: number,
  zCenter: number,
  nbx: number,
  nby: number,
  nbz: number,
  width: number,
  height: number,
  cam: HeroCameraBasis,
): TangentBasis2x2 | null {
  const [cpx, cpy, cpz] = cam.pos;
  const [rx, ry, rz] = cam.right;
  const [ux, uy, uz] = cam.up;
  const [fx, fy, fz] = cam.forward;

  const rayPointOnTangentPlane = (
    px: number,
    py: number,
    pcx: number,
    pcy: number,
    pcz: number,
  ): [number, number, number] | null => {
    const ndcX = ((px + 0.5) / width) * 2 - 1;
    const ndcY = 1 - ((py + 0.5) / height) * 2;
    const dx = fx + ndcX * cam.tanHalfFovX * rx + ndcY * cam.tanHalfFovY * ux;
    const dy = fy + ndcX * cam.tanHalfFovX * ry + ndcY * cam.tanHalfFovY * uy;
    const dz = fz + ndcX * cam.tanHalfFovX * rz + ndcY * cam.tanHalfFovY * uz;
    const denom = dx * nbx + dy * nby + dz * nbz;
    if (Math.abs(denom) < 1e-4) return null;
    const num = (pcx - cpx) * nbx + (pcy - cpy) * nby + (pcz - cpz) * nbz;
    const t = num / denom;
    if (t <= 0) return null;
    return [cpx + t * dx, cpy + t * dy, cpz + t * dz];
  };

  const cNdcX = ((cx + 0.5) / width) * 2 - 1;
  const cNdcY = 1 - ((cy + 0.5) / height) * 2;
  const xView = cNdcX * cam.tanHalfFovX * zCenter;
  const yView = cNdcY * cam.tanHalfFovY * zCenter;
  const pcx = cpx + xView * rx + yView * ux + zCenter * fx;
  const pcy = cpy + xView * ry + yView * uy + zCenter * fy;
  const pcz = cpz + xView * rz + yView * uz + zCenter * fz;

  let vx = cpx - pcx;
  let vy = cpy - pcy;
  let vz = cpz - pcz;
  const vLen = Math.hypot(vx, vy, vz) || 1;
  vx /= vLen;
  vy /= vLen;
  vz /= vLen;

  const ndotv = Math.abs(nbx * vx + nby * vy + nbz * vz);
  if (ndotv < 0.16) return null; // Skip extreme >81deg horizon slivers

  const pL = rayPointOnTangentPlane(cx - 1, cy, pcx, pcy, pcz);
  const pR = rayPointOnTangentPlane(cx + 1, cy, pcx, pcy, pcz);
  const pU = rayPointOnTangentPlane(cx, cy - 1, pcx, pcy, pcz);
  const pD = rayPointOnTangentPlane(cx, cy + 1, pcx, pcy, pcz);
  if (!pL || !pR || !pU || !pD) return null;

  const txX = (pR[0] - pL[0]) * 0.5;
  const txY = (pR[1] - pL[1]) * 0.5;
  const txZ = (pR[2] - pL[2]) * 0.5;
  const tyX = (pD[0] - pU[0]) * 0.5;
  const tyY = (pD[1] - pU[1]) * 0.5;
  const tyZ = (pD[2] - pU[2]) * 0.5;

  const lenTx = Math.hypot(txX, txY, txZ);
  if (lenTx < 1e-6) return null;
  const e1x = txX / lenTx;
  const e1y = txY / lenTx;
  const e1z = txZ / lenTx;

  let e2x = nby * e1z - nbz * e1y;
  let e2y = nbz * e1x - nbx * e1z;
  let e2z = nbx * e1y - nby * e1x;
  const e2Len = Math.hypot(e2x, e2y, e2z);
  if (e2Len < 1e-6) return null;
  e2x /= e2Len;
  e2y /= e2Len;
  e2z /= e2Len;

  const ty1 = tyX * e1x + tyY * e1y + tyZ * e1z;
  const ty2 = tyX * e2x + tyY * e2y + tyZ * e2z;
  if (Math.abs(ty2) < 1e-6) return null;

  // Clamp foreshortening aspect correction to <= 4.5x for numerical stability
  const absTy2 = Math.max(lenTx / 4.5, Math.min(lenTx * 4.5, Math.abs(ty2))) * Math.sign(ty2);
  const scale = Math.sqrt(lenTx * Math.abs(absTy2));

  return {
    a11: scale / lenTx,
    a21: (-scale * ty1) / (lenTx * absTy2),
    a22: scale / absTy2,
  };
}

// Precompute 2px..3px disk offsets for true 3D concave contact seam detection
const CONTACT_DISK_OFFSETS: ReadonlyArray<readonly [number, number]> = (() => {
  const out: Array<readonly [number, number]> = [];
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const r2 = dx * dx + dy * dy;
      if (r2 >= 4 && r2 <= 9) {
        out.push([dx, dy]);
      }
    }
  }
  return out;
})();

export function evaluateLensBuffers(params: {
  registered: readonly RegisteredLensObject[];
  buffers: RawAovBuffers;
  profile: LensProfile;
}): {
  unknownObjectIdPixels: number;
  depthPlaneHierarchy: LensDepthPlaneAudit;
  cavityOcclusion: LensCavityOcclusionAudit;
  instanceFamilies: readonly LensInstanceFamilyAudit[];
  objects: readonly LensObjectAudit[];
  faults: readonly Fault[];
} {
  const { registered, buffers, profile } = params;
  const { width, height, heroCamera } = buffers;
  const totalPixels = width * height;
  const maxId = registered.reduce((acc, r) => Math.max(acc, r.objectId), 0);

  const regById = new Map<number, RegisteredLensObject>();
  for (const r of registered) regById.set(r.objectId, r);

  const [cpx, cpy, cpz] = heroCamera.pos;
  const [rx, ry, rz] = heroCamera.right;
  const [ux, uy, uz] = heroCamera.up;
  const [fx, fy, fz] = heroCamera.forward;

  // Decode 24-bit integer ObjectID map, 16-bit depth meters map, world normals, world positions & beauty luma once
  const idMap = new Int32Array(totalPixels);
  const depthM = new Float32Array(totalPixels);
  const depthMeters = new Float32Array(totalPixels);
  const normX = new Float32Array(totalPixels);
  const normY = new Float32Array(totalPixels);
  const normZ = new Float32Array(totalPixels);
  const worldX = new Float32Array(totalPixels);
  const worldY = new Float32Array(totalPixels);
  const worldZ = new Float32Array(totalPixels);
  const roughMap = new Float32Array(totalPixels);
  const albLinMap = new Float32Array(totalPixels);
  const beaLinMap = new Float32Array(totalPixels);
  const beaSrgbLuma = new Float32Array(totalPixels);
  const beaRLinMap = new Float32Array(totalPixels);
  const beaGLinMap = new Float32Array(totalPixels);
  const beaBLinMap = new Float32Array(totalPixels);

  const pixelsByObj = new Map<number, number[]>();
  const bboxByObj = new Map<number, [number, number, number, number]>();
  for (const r of registered) {
    pixelsByObj.set(r.objectId, []);
    bboxByObj.set(r.objectId, [width, height, -1, -1]);
  }

  let unknownObjectIdPixels = 0;
  for (let p = 0; p < totalPixels; p++) {
    const o = p * 4;
    const id =
      (buffers.objectIdRgba[o] << 16) |
      (buffers.objectIdRgba[o + 1] << 8) |
      buffers.objectIdRgba[o + 2];
    idMap[p] = id;

    const d16 = (buffers.linearDepthRgba[o] << 8) | buffers.linearDepthRgba[o + 1];
    const zView = buffers.near + (d16 / 65535) * (buffers.far - buffers.near);
    depthM[p] = zView;

    const nx = (buffers.worldNormalRgba[o] / 255) * 2 - 1;
    const ny = (buffers.worldNormalRgba[o + 1] / 255) * 2 - 1;
    const nz = (buffers.worldNormalRgba[o + 2] / 255) * 2 - 1;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    normX[p] = nx / nLen;
    normY[p] = ny / nLen;
    normZ[p] = nz / nLen;

    roughMap[p] = buffers.roughMetalRgba[o] / 255;
    albLinMap[p] = linearLumaFromSrgbBytes(
      buffers.albedoRgba[o],
      buffers.albedoRgba[o + 1],
      buffers.albedoRgba[o + 2],
    );
    const bRLin = srgbByteToLinear(buffers.beautyRgba[o]);
    const bGLin = srgbByteToLinear(buffers.beautyRgba[o + 1]);
    const bBLin = srgbByteToLinear(buffers.beautyRgba[o + 2]);
    beaRLinMap[p] = bRLin;
    beaGLinMap[p] = bGLin;
    beaBLinMap[p] = bBLin;
    beaLinMap[p] = 0.2126 * bRLin + 0.7152 * bGLin + 0.0722 * bBLin;
    beaSrgbLuma[p] =
      srgbLumaByte(
        buffers.beautyRgba[o],
        buffers.beautyRgba[o + 1],
        buffers.beautyRgba[o + 2],
      ) / 255;

    const x = p % width;
    const y = Math.floor(p / width);
    const ndcX = ((x + 0.5) / width) * 2 - 1;
    const ndcY = 1 - ((y + 0.5) / height) * 2;
    const xView = ndcX * heroCamera.tanHalfFovX * zView;
    const yView = ndcY * heroCamera.tanHalfFovY * zView;
    const wx = cpx + xView * rx + yView * ux + zView * fx;
    const wy = cpy + xView * ry + yView * uy + zView * fy;
    const wz = cpz + xView * rz + yView * uz + zView * fz;
    worldX[p] = wx;
    worldY[p] = wy;
    worldZ[p] = wz;
    depthMeters[p] = Math.hypot(wx - cpx, wy - cpy, wz - cpz);

    if (id === 0) continue; // Sky / background clear color
    const bucket = pixelsByObj.get(id);
    if (!bucket || id > maxId) {
      unknownObjectIdPixels++;
      continue;
    }
    bucket.push(p);
    const bb = bboxByObj.get(id)!;
    if (x < bb[0]) bb[0] = x;
    if (y < bb[1]) bb[1] = y;
    if (x > bb[2]) bb[2] = x;
    if (y > bb[3]) bb[3] = y;
  }

  const faults: Fault[] = [];
  if (unknownObjectIdPixels > 0) {
    faults.push({
      stage: 'LENS',
      rule: 'OBJECT_ID_BLEED',
      status: 'FAIL',
      mesh: '<aov_object_id>',
      measured: unknownObjectIdPixels,
      expectedBand: [0, 0],
      physicalCause: `ObjectID AOV contains ${unknownObjectIdPixels} corrupted/anti-aliased pixels not mapping to any registered mesh ID.`,
      owner: 'LIGHT',
    });
  }

  const [sun0x, sun0y, sun0z] = buffers.sunDir0;
  const [sun90x, sun90y, sun90z] = buffers.sunDir90;

  // Macroscopic 8x8 coplanar block irradiance map (filters out 2px grout lines & micro-bump facets
  // so 100%-sunlit open ground skirts and 100%-shadowed canopy soffits are distinguished from true lit+shadow spans)
  const blockShadingByObj = new Map<number, number[]>();
  const sceneDielectricBlocks: number[] = [];
  for (const r of registered) blockShadingByObj.set(r.objectId, []);

  for (let by0 = 2; by0 + 7 < height - 2; by0 += 8) {
    for (let bx0 = 2; bx0 + 7 < width - 2; bx0 += 8) {
      const centerId = idMap[(by0 + 3) * width + (bx0 + 3)];
      if (centerId <= 0 || centerId > maxId) continue;
      const cReg = regById.get(centerId);
      if (!cReg || !cReg.isSolid) continue;

      let cnt = 0;
      let beaSum = 0;
      let albSum = 0;
      for (let dy = 0; dy < 8; dy++) {
        const row = (by0 + dy) * width;
        for (let dx = 0; dx < 8; dx++) {
          const p = row + bx0 + dx;
          if (idMap[p] !== centerId) continue;
          // Exclude 3px contact AO borders from macroscopic direct/shadow irradiance blocks
          if (
            idMap[p - 3] !== centerId ||
            idMap[p + 3] !== centerId ||
            idMap[p - 3 * width] !== centerId ||
            idMap[p + 3 * width] !== centerId
          ) {
            continue;
          }
          beaSum += beaLinMap[p];
          albSum += albLinMap[p];
          cnt++;
        }
      }
      if (cnt >= 36) {
        const blkRatio = (beaSum / cnt) / Math.max(albSum / cnt, 0.03);
        blockShadingByObj.get(centerId)!.push(blkRatio);
        if (cReg.opticalClass === 'dielectric') {
          sceneDielectricBlocks.push(blkRatio);
        }
      }
    }
  }

  const sceneLitBlockRef =
    sceneDielectricBlocks.length >= 8
      ? quantile(Float64Array.from(sceneDielectricBlocks).sort(), 0.85)
      : 1.0;

  // === Pre-Pass v3-A: 2-Body Cross-Boundary Concave Radiometric Bounce / Color Bleed ===
  const cbc = profile.crossBoundaryCoupling;
  const rbCfg = cbc.radiometricBounce;
  const bouncePairsByReceiver = new Map<
    number,
    Map<number, Array<{ irrLift: number; warmLift: number }>>
  >();

  if (rbCfg.enabled) {
    const DIRS_8: ReadonlyArray<readonly [number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ];
    for (let y = 36; y < height - 36; y += 2) {
      for (let x = 36; x < width - 36; x += 2) {
        const p = y * width + x;
        const idB = idMap[p];
        if (idB <= 0 || idB > maxId) continue;
        const rB = regById.get(idB);
        if (
          !rB ||
          !rB.isSolid ||
          rB.opticalClass === 'emissive' ||
          rB.opticalClass === 'transmissive'
        ) {
          continue;
        }

        for (const [dx, dy] of DIRS_8) {
          const pA2 = (y - dy * 2) * width + (x - dx * 2);
          const idA = idMap[pA2];
          if (idA <= 0 || idA > maxId || idA === idB) continue;
          const rA = regById.get(idA);
          if (
            !rA ||
            !rA.isSolid ||
            rA.opticalClass === 'emissive' ||
            rA.opticalClass === 'transmissive'
          ) {
            continue;
          }
          if (Math.abs(depthM[pA2] - depthM[p]) > rbCfg.maxJunctionDepthDeltaM) continue;

          // Evaluate interior face normals 6px away from seam to ignore 1px 45deg bevel chamfers
          const pAi = (y - dy * 6) * width + (x - dx * 6);
          const pBi = (y + dy * 6) * width + (x + dx * 6);
          if (idMap[pAi] !== idA || idMap[pBi] !== idB) continue;

          const nDot =
            normX[pAi] * normX[pBi] + normY[pAi] * normY[pBi] + normZ[pAi] * normZ[pBi];
          if (nDot >= rbCfg.maxNormalDot) continue;

          // True 3D concavity test: each surface bends into the forward halfspace of the other
          const vxW = worldX[pAi] - worldX[pBi];
          const vyW = worldY[pAi] - worldY[pBi];
          const vzW = worldZ[pAi] - worldZ[pBi];
          const intoB = vxW * normX[pBi] + vyW * normY[pBi] + vzW * normZ[pBi];
          const intoA = -(vxW * normX[pAi] + vyW * normY[pAi] + vzW * normZ[pAi]);
          if (intoB < 0.005 || intoA < 0.005) continue;

          let aRad = 0;
          let aWarm = 0;
          let aCnt = 0;
          for (const sA of [5, 9, 13]) {
            const pa = (y - dy * sA) * width + (x - dx * sA);
            if (idMap[pa] !== idA) continue;
            if (
              normX[pa] * normX[pAi] + normY[pa] * normY[pAi] + normZ[pa] * normZ[pAi] <
              0.9
            ) {
              continue;
            }
            aRad += beaLinMap[pa];
            aWarm +=
              (beaRLinMap[pa] - beaBLinMap[pa]) /
              (beaRLinMap[pa] + beaGLinMap[pa] + beaBLinMap[pa] + 0.02);
            aCnt++;
          }
          if (aCnt < 2) continue;
          aRad /= aCnt;
          aWarm /= aCnt;

          // Receiver B lower 4-18px bounce zone vs un-bounced 22-34px upper/far shadow zone
          let bNearIrr = 0;
          let bNearWarm = 0;
          let bNearCnt = 0;
          for (const sB of [5, 9, 13, 17]) {
            const pb = (y + dy * sB) * width + (x + dx * sB);
            if (idMap[pb] !== idB) continue;
            if (
              normX[pb] * normX[pBi] + normY[pb] * normY[pBi] + normZ[pb] * normZ[pBi] <
              0.9
            ) {
              continue;
            }
            if (Math.abs(depthM[pb] - depthM[pBi]) > 0.45) continue;
            bNearIrr += beaLinMap[pb] / Math.max(albLinMap[pb], 0.03);
            bNearWarm +=
              (beaRLinMap[pb] - beaBLinMap[pb]) /
              (beaRLinMap[pb] + beaGLinMap[pb] + beaBLinMap[pb] + 0.02);
            bNearCnt++;
          }

          let bFarIrr = 0;
          let bFarRad = 0;
          let bFarWarm = 0;
          let bFarCnt = 0;
          for (const sB of [22, 28, 34]) {
            const pb = (y + dy * sB) * width + (x + dx * sB);
            if (idMap[pb] !== idB) continue;
            if (
              normX[pb] * normX[pBi] + normY[pb] * normY[pBi] + normZ[pb] * normZ[pBi] <
              0.9
            ) {
              continue;
            }
            if (Math.abs(depthM[pb] - depthM[pBi]) > 0.75) continue;
            bFarIrr += beaLinMap[pb] / Math.max(albLinMap[pb], 0.03);
            bFarRad += beaLinMap[pb];
            bFarWarm +=
              (beaRLinMap[pb] - beaBLinMap[pb]) /
              (beaRLinMap[pb] + beaGLinMap[pb] + beaBLinMap[pb] + 0.02);
            bFarCnt++;
          }
          if (bNearCnt < 2 || bFarCnt < 2) continue;

          bNearIrr /= bNearCnt;
          bNearWarm /= bNearCnt;
          bFarIrr /= bFarCnt;
          bFarRad /= bFarCnt;
          bFarWarm /= bFarCnt;

          if (
            aRad >= Math.max(0.06, bFarRad * 1.35) &&
            aWarm - bFarWarm >= rbCfg.minDonorWarmAdvantage
          ) {
            let donorMap = bouncePairsByReceiver.get(idB);
            if (!donorMap) {
              donorMap = new Map();
              bouncePairsByReceiver.set(idB, donorMap);
            }
            let list = donorMap.get(idA);
            if (!list) {
              list = [];
              donorMap.set(idA, list);
            }
            list.push({
              irrLift: (bNearIrr - bFarIrr) / Math.max(bFarIrr, 0.05),
              warmLift: bNearWarm - bFarWarm,
            });
          }
        }
      }
    }
  }

  // === Pre-Pass v3-B: 2-Body High-Contrast Silhouette Optical Spread & Sunlit Light-Wrap ===
  const ssCfg = cbc.silhouetteSpread;
  const lwCfg = cbc.sunlitLightWrap;
  const silhouetteSpreadsByObj = new Map<number, number[]>();
  const darkSideWrapsByObj = new Map<number, number[]>();
  const allSilhouetteSpreads: Array<{ fgId: number; spreadPx: number }> = [];

  if (ssCfg.enabled) {
    const SCAN_DIRS: ReadonlyArray<readonly [number, number]> = [
      [1, 0],
      [0, 1],
    ];
    for (let y = 10; y < height - 10; y += 2) {
      for (let x = 10; x < width - 10; x += 2) {
        const p0 = y * width + x;
        const idA = idMap[p0];
        for (const [dx, dy] of SCAN_DIRS) {
          const step = dy * width + dx;
          const idB = idMap[p0 + step];
          if (idA === idB) continue;

          let cleanRun = true;
          for (let k = -6; k <= 0; k++) {
            if (idMap[p0 + k * step] !== idA) {
              cleanRun = false;
              break;
            }
          }
          if (!cleanRun) continue;
          for (let k = 1; k <= 7; k++) {
            if (idMap[p0 + k * step] !== idB) {
              cleanRun = false;
              break;
            }
          }
          if (!cleanRun) continue;

          const dA = idA === 0 ? buffers.far : depthM[p0 - 4 * step];
          const dB = idB === 0 ? buffers.far : depthM[p0 + 5 * step];
          if (Math.abs(dA - dB) < ssCfg.minDepthDeltaM) continue;

          const lA0 = beaLinMap[p0 - 6 * step];
          const lA1 = beaLinMap[p0 - 5 * step];
          const lA2 = beaLinMap[p0 - 4 * step];
          const lA = lA0 + lA1 + lA2 - Math.min(lA0, lA1, lA2) - Math.max(lA0, lA1, lA2);

          const lB0 = beaLinMap[p0 + 5 * step];
          const lB1 = beaLinMap[p0 + 6 * step];
          const lB2 = beaLinMap[p0 + 7 * step];
          const lB = lB0 + lB1 + lB2 - Math.min(lB0, lB1, lB2) - Math.max(lB0, lB1, lB2);

          const contrast = Math.abs(lB - lA);
          if (contrast < ssCfg.minContrastBeautyLin) continue;

          const darkL = Math.min(lA, lB);
          const aIsDark = lA <= lB;
          const uAt = (k: number): number =>
            Math.max(0, Math.min(1, (beaLinMap[p0 + k * step] - darkL) / contrast));

          let darkSideWrap = 0;
          let brightSideSoft = 0;
          if (aIsDark) {
            for (let k = -4; k <= -1; k++) darkSideWrap += uAt(k);
            for (let k = 2; k <= 5; k++) brightSideSoft += 1 - uAt(k);
          } else {
            for (let k = -4; k <= -1; k++) brightSideSoft += 1 - uAt(k);
            for (let k = 2; k <= 5; k++) darkSideWrap += uAt(k);
          }
          const spreadPx = 1.0 + 3.0 * (darkSideWrap + brightSideSoft);

          const fgId = dA <= dB ? idA : idB;
          if (fgId > 0 && fgId <= maxId) {
            let sList = silhouetteSpreadsByObj.get(fgId);
            if (!sList) {
              sList = [];
              silhouetteSpreadsByObj.set(fgId, sList);
            }
            sList.push(spreadPx);
            allSilhouetteSpreads.push({ fgId, spreadPx });

            const fgIsDark = (fgId === idA && aIsDark) || (fgId === idB && !aIsDark);
            if (lwCfg.enabled && fgIsDark && Math.max(lA, lB) >= lwCfg.minBrightDonorLin) {
              let wList = darkSideWrapsByObj.get(fgId);
              if (!wList) {
                wList = [];
                darkSideWrapsByObj.set(fgId, wList);
              }
              wList.push(darkSideWrap);
            }
          }
        }
      }
    }
  }

  interface InstanceMemberOpticalStats {
    readonly mesh: string;
    readonly screenSharePct: number;
    readonly worldPos: Vec3Tuple;
    readonly depthMed: number;
    readonly albedoLinMed: number;
    readonly roughnessMed: number;
    readonly warmCoolMed: number;
    readonly chromaMed: number;
    readonly ambientIrrMed: number | null;
  }
  const instanceMembersByFamily = new Map<string, InstanceMemberOpticalStats[]>();

  const recordInstanceCandidate = (
    reg: RegisteredLensObject,
    pxList: readonly number[],
    screenSharePct: number,
  ): void => {
    if (!reg.isSolid) return;
    if (reg.opticalClass === 'emissive' || reg.opticalClass === 'transmissive') return;
    if (screenSharePct < profile.instanceVariation.minScreenSharePct) return;
    const familyId = normalizeInstanceFamilyId(reg.mesh);
    if (!familyId || familyId === reg.mesh) return;

    const interior: number[] = [];
    for (const p of pxList) {
      const x = p % width;
      const y = Math.floor(p / width);
      if (x <= 1 || x >= width - 2 || y <= 1 || y >= height - 2) continue;
      if (
        idMap[p - 1] === reg.objectId &&
        idMap[p + 1] === reg.objectId &&
        idMap[p - width] === reg.objectId &&
        idMap[p + width] === reg.objectId
      ) {
        interior.push(p);
      }
    }
    const samplePx = interior.length >= 16 ? interior : pxList;
    if (samplePx.length === 0) return;

    const m = samplePx.length;
    const depths = new Float64Array(m);
    const albs = new Float64Array(m);
    const roughs = new Float64Array(m);
    const warms = new Float64Array(m);
    const chromas = new Float64Array(m);
    const ambIrrs: number[] = [];
    let metalSum = 0;

    for (let i = 0; i < m; i++) {
      const p = samplePx[i];
      const o = p * 4;
      const ar = srgbByteToLinear(buffers.albedoRgba[o]);
      const ag = srgbByteToLinear(buffers.albedoRgba[o + 1]);
      const ab = srgbByteToLinear(buffers.albedoRgba[o + 2]);
      const mx = Math.max(ar, ag, ab);
      const mn = Math.min(ar, ag, ab);

      depths[i] = depthM[p];
      albs[i] = albLinMap[p];
      roughs[i] = roughMap[p];
      metalSum += buffers.roughMetalRgba[o + 1] / 255;

      // Pure unlit reflectance warm/cool tint (immune to direct sun vs cast shadow & atmospheric depth fog)
      warms[i] = (ar - ab) / (ar + ag + ab + 0.05);
      chromas[i] = (mx - mn) / (mx + 0.05);

      const ndotl0 = normX[p] * sun0x + normY[p] * sun0y + normZ[p] * sun0z;
      if (ndotl0 <= 0.05) {
        ambIrrs.push(beaLinMap[p] / Math.max(albLinMap[p], 0.03));
      }
    }

    const medDepth = quantile(depths.sort(), 0.5);
    const medAlb = quantile(albs.sort(), 0.5);
    const medRough = quantile(roughs.sort(), 0.5);
    const medWarm = quantile(warms.sort(), 0.5);
    const medChroma = quantile(chromas.sort(), 0.5);
    const ambientIrrMed =
      ambIrrs.length >= 32 && metalSum / m < 0.85
        ? quantile(Float64Array.from(ambIrrs).sort(), 0.5)
        : null;

    let bucket = instanceMembersByFamily.get(familyId);
    if (!bucket) {
      bucket = [];
      instanceMembersByFamily.set(familyId, bucket);
    }
    bucket.push({
      mesh: reg.mesh,
      screenSharePct,
      worldPos: reg.worldPos,
      depthMed: medDepth,
      albedoLinMed: medAlb,
      roughnessMed: medRough,
      warmCoolMed: medWarm,
      chromaMed: medChroma,
      ambientIrrMed,
    });
  };

  const screenShareByObj = new Map<number, number>();
  const objectMedianAlbLinById = new Map<number, number>();
  for (const reg of registered) {
    const pxList = pixelsByObj.get(reg.objectId) ?? [];
    screenShareByObj.set(reg.objectId, round3((pxList.length / totalPixels) * 100));
    if (pxList.length > 0) {
      const sampleStep = Math.max(1, Math.floor(pxList.length / 512));
      const vals: number[] = [];
      for (let i = 0; i < pxList.length; i += sampleStep) {
        vals.push(albLinMap[pxList[i]]);
      }
      objectMedianAlbLinById.set(reg.objectId, quantile(Float64Array.from(vals).sort(), 0.5));
    }
  }

  const boundaryEval = evaluateBoundaryColorContinuity({
    width,
    height,
    profile,
    regById,
    screenShareByObj,
    bboxByObj,
    objectMedianAlbLinById,
    idMap,
    depthM,
    normX,
    normY,
    normZ,
    worldX,
    worldY,
    worldZ,
    albLinMap,
    beaLinMap,
    beaRLinMap,
    beaGLinMap,
    beaBLinMap,
  });

  const audits: LensObjectAudit[] = [];
  const detailCandidates: Array<{
    readonly info: RegisteredLensObject;
    readonly screenSharePct: number;
    readonly roughnessMedian: number;
    readonly medianDepthM: number;
    readonly bboxPx?: BBoxPx;
  }> = [];
  let objectsWithCheckedSilhouette = 0;

  for (const reg of registered) {
    const pxList = pixelsByObj.get(reg.objectId) ?? [];
    const pixelCount = pxList.length;
    const screenSharePct = round3((pixelCount / totalPixels) * 100);
    const rawBb = bboxByObj.get(reg.objectId)!;
    const bboxPx: BBoxPx | undefined =
      pixelCount > 0 ? [rawBb[0], rawBb[1], rawBb[2], rawBb[3]] : undefined;

    recordInstanceCandidate(reg, pxList, screenSharePct);

    if (screenSharePct < profile.minScreenSharePct) {
      audits.push({
        objectId: reg.objectId,
        mesh: reg.mesh,
        material: reg.material,
        opticalClass: reg.opticalClass,
        pixelCount,
        screenSharePct,
        evaluatedOptics: false,
        bboxPx,
        worldPos: reg.worldPos,
      });
      continue;
    }

    // Separate interior pixels (1px eroded away from ObjectID silhouette boundaries to prevent MSAA edge contamination)
    const interiorPx: number[] = [];
    const localContactDrops: number[] = [];

    const maxContactDepthDelta = profile.shading.contactMaxDepthDeltaM;
    const LOCAL_AO_DIRS: ReadonlyArray<readonly [number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ];
    const LOCAL_AO_STEPS: readonly number[] = [7, 11, 16];

    for (const p of pxList) {
      const x = p % width;
      const y = Math.floor(p / width);
      if (x <= 1 || x >= width - 2 || y <= 1 || y >= height - 2) continue;

      const leftId = idMap[p - 1];
      const rightId = idMap[p + 1];
      const upId = idMap[p - width];
      const downId = idMap[p + width];
      const isInterior4 =
        leftId === reg.objectId &&
        rightId === reg.objectId &&
        upId === reg.objectId &&
        downId === reg.objectId;

      if (isInterior4) {
        interiorPx.push(p);
      }

      // Check 3px neighborhood for true 3D physical CONCAVE contact junction with an adjacent solid mesh,
      // pairing each seam pixel against nearby (7..16px) interior baseline pixels on the same coplanar face
      // so cast shadows elsewhere on tall columns/walls never corrupt local contact AO measurement.
      if (reg.isSolid && isInterior4 && x >= 3 && x < width - 3 && y >= 3 && y < height - 3) {
        const myDepth = depthM[p];
        const mx = normX[p];
        const my = normY[p];
        const mz = normZ[p];
        const wx = worldX[p];
        const wy = worldY[p];
        const wz = worldZ[p];

        let touchesConcaveSolid = false;
        for (const [dx, dy] of CONTACT_DISK_OFFSETS) {
          const np = p + dy * width + dx;
          const nid = idMap[np];
          if (nid === 0 || nid === reg.objectId) continue;
          const nReg = regById.get(nid);
          if (!nReg || !nReg.isSolid) continue;

          const dz = Math.abs(depthM[np] - myDepth);
          if (dz > maxContactDepthDelta) continue;

          const nnx = normX[np];
          const nny = normY[np];
          const nnz = normZ[np];
          const ndot = mx * nnx + my * nny + mz * nnz;
          if (ndot >= 0.82) continue;

          // True 3D concavity test: neighbor surface bends into forward halfspace of my normal (and vice versa),
          // strictly excluding 270deg outer convex ledges/steps!
          const vxToN = worldX[np] - wx;
          const vyToN = worldY[np] - wy;
          const vzToN = worldZ[np] - wz;
          const intoMyHalf = vxToN * mx + vyToN * my + vzToN * mz;
          const intoNbHalf = -(vxToN * nnx + vyToN * nny + vzToN * nnz);
          if (intoMyHalf >= -0.008 && intoNbHalf >= -0.008 && intoMyHalf + intoNbHalf >= 0.004) {
            touchesConcaveSolid = true;
            break;
          }
        }

        if (touchesConcaveSolid) {
          const sJunc = beaLinMap[p] / Math.max(albLinMap[p], 0.03);
          let baseSum = 0;
          let baseCnt = 0;

          for (const [ux, uy] of LOCAL_AO_DIRS) {
            for (const step of LOCAL_AO_STEPS) {
              const bx = x + ux * step;
              const by = y + uy * step;
              if (bx < 6 || bx >= width - 6 || by < 6 || by >= height - 6) continue;
              const bp = by * width + bx;
              if (idMap[bp] !== reg.objectId) continue;
              if (
                idMap[bp - 5] !== reg.objectId ||
                idMap[bp + 5] !== reg.objectId ||
                idMap[bp - 5 * width] !== reg.objectId ||
                idMap[bp + 5 * width] !== reg.objectId
              ) {
                continue;
              }
              if (normX[bp] * mx + normY[bp] * my + normZ[bp] * mz < 0.88) continue;
              if (Math.abs(depthM[bp] - myDepth) > 0.45) continue;
              baseSum += beaLinMap[bp] / Math.max(albLinMap[bp], 0.03);
              baseCnt++;
            }
          }

          if (baseCnt >= 2) {
            const sBaseLocal = baseSum / baseCnt;
            localContactDrops.push((sBaseLocal - sJunc) / Math.max(sBaseLocal, 0.05));
          }
        }
      }
    }

    const activePx = interiorPx.length >= 24 ? interiorPx : pxList;
    const nAct = activePx.length;

    const albSrgbArr = new Float64Array(nAct);
    const albMaxChanSrgbArr = new Float64Array(nAct);
    const albLinArr = new Float64Array(nAct);
    const roughArr = new Float64Array(nAct);
    const metalArr = new Float64Array(nAct);
    const beautyLinArr = new Float64Array(nAct);
    const relightLinArr = new Float64Array(nAct);
    const shadingRatioArr = new Float64Array(nAct);
    const signedDotSun0Arr = new Float64Array(nAct);

    let midMetalCount = 0;
    let blackCrushCount = 0;
    let whiteClipCount = 0;
    let relightAbsDeltaSum = 0;
    let dotSun0Sum = 0;
    let dotSun90Sum = 0;

    const albLaplacians: number[] = [];
    const normLaplacians: number[] = [];
    const transmissiveGrads: number[] = [];
    const grazingOrHalfBeaLin: number[] = [];

    // Edge/curvature vs flat face-interior samples for Rule 5A
    const edgeRoughs: number[] = [];
    const flatRoughs: number[] = [];
    const edgeAlbNorms: number[] = [];
    const flatAlbNorms: number[] = [];
    const edgeAlbLins: number[] = [];
    const flatAlbLins: number[] = [];

    const pixelShadingRecords: Array<{
      p: number;
      sRatio: number;
      cr: number;
      cg: number;
      cb: number;
      beaL: number;
      relL: number;
      albL: number;
      dotSun90: number;
    }> = [];

    const [midMetalLo, midMetalHi] = profile.albedo.forbiddenMidMetallicBand;

    for (let i = 0; i < nAct; i++) {
      const p = activePx[i];
      const o = p * 4;
      const x = p % width;
      const y = Math.floor(p / width);

      const ar = buffers.albedoRgba[o];
      const ag = buffers.albedoRgba[o + 1];
      const ab = buffers.albedoRgba[o + 2];
      const albSrgb = srgbLumaByte(ar, ag, ab);
      const albLin = linearLumaFromSrgbBytes(ar, ag, ab);

      albSrgbArr[i] = albSrgb;
      albMaxChanSrgbArr[i] = Math.max(ar, ag, ab);
      albLinArr[i] = albLin;

      const rough = roughMap[p];
      const metal = buffers.roughMetalRgba[o + 1] / 255;
      roughArr[i] = rough;
      metalArr[i] = metal;
      if (metal >= midMetalLo && metal <= midMetalHi) midMetalCount++;

      const br = buffers.beautyRgba[o];
      const bg = buffers.beautyRgba[o + 1];
      const bb = buffers.beautyRgba[o + 2];
      const beaLin = beaLinMap[p];
      beautyLinArr[i] = beaLin;

      const rr = buffers.relight90Rgba[o];
      const rg = buffers.relight90Rgba[o + 1];
      const rb = buffers.relight90Rgba[o + 2];
      const relLin = linearLumaFromSrgbBytes(rr, rg, rb);
      relightLinArr[i] = relLin;

      if (relLin < 0.005 && albLin > 0.02) blackCrushCount++;
      if (rr >= 252 && rg >= 252 && rb >= 252 && reg.opticalClass !== 'emissive') whiteClipCount++;
      relightAbsDeltaSum += Math.abs(relLin - beaLin);

      const nx = normX[p];
      const ny = normY[p];
      const nz = normZ[p];
      const ndotl0 = nx * sun0x + ny * sun0y + nz * sun0z;
      signedDotSun0Arr[i] = ndotl0;
      dotSun0Sum += Math.max(0, ndotl0);
      dotSun90Sum += Math.max(0, nx * sun90x + ny * sun90y + nz * sun90z);

      // Grazing / Sun-Half-Angle Specular Pixel Detection (`N*V <= 0.35` or `N*H >= 0.92`)
      let vx = cpx - worldX[p];
      let vy = cpy - worldY[p];
      let vz = cpz - worldZ[p];
      const vLen = Math.hypot(vx, vy, vz) || 1;
      vx /= vLen;
      vy /= vLen;
      vz /= vLen;
      const ndotv = Math.max(0, nx * vx + ny * vy + nz * vz);
      let hx = sun0x + vx;
      let hy = sun0y + vy;
      let hz = sun0z + vz;
      const hLen = Math.hypot(hx, hy, hz) || 1;
      hx /= hLen;
      hy /= hLen;
      hz /= hLen;
      const ndoth = ndotl0 > 0.03 ? Math.max(0, nx * hx + ny * hy + nz * hz) : 0;
      if (ndotv <= 0.35 || ndoth >= 0.92) {
        grazingOrHalfBeaLin.push(beaLin);
      }

      const sRatio = beaLin / Math.max(albLin, 0.03);
      shadingRatioArr[i] = sRatio;

      const arLin = Math.max(srgbByteToLinear(ar), 0.03);
      const agLin = Math.max(srgbByteToLinear(ag), 0.03);
      const abLin = Math.max(srgbByteToLinear(ab), 0.03);
      pixelShadingRecords.push({
        p,
        sRatio,
        cr: srgbByteToLinear(br) / arLin,
        cg: srgbByteToLinear(bg) / agLin,
        cb: srgbByteToLinear(bb) / abLin,
        beaL: beaLin,
        relL: relLin,
        albL: albLin,
        dotSun90: nx * sun90x + ny * sun90y + nz * sun90z,
      });

      // Adaptive in-object spatial reflection gradient for `transmissive` surfaces (up to +-4px span)
      if (reg.opticalClass === 'transmissive') {
        let rStep = 0;
        while (rStep < 4 && x + rStep + 1 < width && idMap[p + rStep + 1] === reg.objectId) rStep++;
        let lStep = 0;
        while (lStep < 4 && x - lStep - 1 >= 0 && idMap[p - lStep - 1] === reg.objectId) lStep++;
        let dStep = 0;
        while (dStep < 4 && y + dStep + 1 < height && idMap[p + (dStep + 1) * width] === reg.objectId) dStep++;
        let uStep = 0;
        while (uStep < 4 && y - uStep - 1 >= 0 && idMap[p - (uStep + 1) * width] === reg.objectId) uStep++;

        if (rStep + lStep >= 2 || dStep + uStep >= 2) {
          const gx = rStep + lStep >= 2 ? Math.abs(beaLinMap[p + rStep] - beaLinMap[p - lStep]) : 0;
          const gy =
            dStep + uStep >= 2
              ? Math.abs(beaLinMap[p + dStep * width] - beaLinMap[p - uStep * width])
              : 0;
          transmissiveGrads.push(Math.hypot(gx, gy));
        }
      }

      // Local 4-neighbor Laplacians on coplanar interior pixels + geometric edge curvature classification
      if (x > 2 && x < width - 3 && y > 2 && y < height - 3) {
        const pl = p - 1;
        const pr = p + 1;
        const pu = p - width;
        const pd = p + width;
        if (
          idMap[pl] === reg.objectId &&
          idMap[pr] === reg.objectId &&
          idMap[pu] === reg.objectId &&
          idMap[pd] === reg.objectId
        ) {
          const dAvg = 0.25 * (depthM[pl] + depthM[pr] + depthM[pu] + depthM[pd]);
          if (Math.abs(depthM[p] - dAvg) < 0.05) {
            const alL = srgbLumaByte(buffers.albedoRgba[pl * 4], buffers.albedoRgba[pl * 4 + 1], buffers.albedoRgba[pl * 4 + 2]) / 255;
            const alR = srgbLumaByte(buffers.albedoRgba[pr * 4], buffers.albedoRgba[pr * 4 + 1], buffers.albedoRgba[pr * 4 + 2]) / 255;
            const alU = srgbLumaByte(buffers.albedoRgba[pu * 4], buffers.albedoRgba[pu * 4 + 1], buffers.albedoRgba[pu * 4 + 2]) / 255;
            const alD = srgbLumaByte(buffers.albedoRgba[pd * 4], buffers.albedoRgba[pd * 4 + 1], buffers.albedoRgba[pd * 4 + 2]) / 255;
            albLaplacians.push(Math.abs(albSrgb / 255 - 0.25 * (alL + alR + alU + alD)));

            const avgNx = 0.25 * (normX[pl] + normX[pr] + normX[pu] + normX[pd]);
            const avgNy = 0.25 * (normY[pl] + normY[pr] + normY[pu] + normY[pd]);
            const avgNz = 0.25 * (normZ[pl] + normZ[pr] + normZ[pu] + normZ[pd]);
            normLaplacians.push(Math.hypot(nx - avgNx, ny - avgNy, nz - avgNz));
          }

          // Geometric normal curvature within 2px inside the same ObjectID (for Rule 5A edge/curvature coupling)
          if (profile.microSurface.structuredCraft.enabled && reg.isSolid) {
            let maxTurn = 0;
            const curNeighbors = [pl, pr, pu, pd, p - 2, p + 2, p - 2 * width, p + 2 * width];
            for (const q of curNeighbors) {
              if (idMap[q] === reg.objectId && Math.abs(depthM[q] - depthM[p]) < 0.08) {
                const turn = 1 - (nx * normX[q] + ny * normY[q] + nz * normZ[q]);
                if (turn > maxTurn) maxTurn = turn;
              }
            }
            const albNorm = albSrgb / 255;
            if (maxTurn >= 0.055) {
              edgeRoughs.push(rough);
              edgeAlbNorms.push(albNorm);
              edgeAlbLins.push(albLin);
            } else if (
              maxTurn <= 0.015 &&
              x >= 4 &&
              x < width - 4 &&
              y >= 4 &&
              y < height - 4 &&
              idMap[p - 4] === reg.objectId &&
              idMap[p + 4] === reg.objectId &&
              idMap[p - 4 * width] === reg.objectId &&
              idMap[p + 4 * width] === reg.objectId
            ) {
              flatRoughs.push(rough);
              flatAlbNorms.push(albNorm);
              flatAlbLins.push(albLin);
            }
          }
        }
      }
    }

    const sortedAlbSrgb = Float64Array.from(albSrgbArr).sort();
    const sortedAlbMaxSrgb = Float64Array.from(albMaxChanSrgbArr).sort();
    const sortedAlbLin = Float64Array.from(albLinArr).sort();
    const sortedRough = Float64Array.from(roughArr).sort();
    const sortedMetal = Float64Array.from(metalArr).sort();
    const sortedBeaLin = Float64Array.from(beautyLinArr).sort();
    const sortedRelLin = Float64Array.from(relightLinArr).sort();
    const sortedShading = Float64Array.from(shadingRatioArr).sort();
    const sortedDotSun0 = Float64Array.from(signedDotSun0Arr).sort();

    const metallicMedian = round3(quantile(sortedMetal, 0.5));
    const effectiveClass: OpticalClass =
      reg.opticalClass === 'transmissive' || reg.opticalClass === 'emissive'
        ? reg.opticalClass
        : metallicMedian >= 0.85
          ? 'metal'
          : reg.opticalClass;

    const albedoSrgbMedian = round1(quantile(sortedAlbSrgb, 0.5));
    const albedoSrgbP10 = round1(quantile(sortedAlbSrgb, 0.1));
    const albedoSrgbP90 = round1(quantile(sortedAlbSrgb, 0.9));
    const metalF0SrgbMedian = round1(quantile(sortedAlbMaxSrgb, 0.5));
    const albedoLinearMedian = round3(quantile(sortedAlbLin, 0.5));
    const midMetallicShare = round3(midMetalCount / Math.max(1, nAct));
    const roughnessMedian = round3(quantile(sortedRough, 0.5));
    const roughnessIqr = round3(quantile(sortedRough, 0.75) - quantile(sortedRough, 0.25));

    albLaplacians.sort((a, b) => a - b);
    normLaplacians.sort((a, b) => a - b);
    const trimMean = (arr: readonly number[], keepFrac = 0.85): number => {
      if (arr.length === 0) return 0;
      const k = Math.max(1, Math.floor(arr.length * keepFrac));
      let s = 0;
      for (let i = 0; i < k; i++) s += arr[i];
      return s / k;
    };
    const albedoHfNoise = round3(trimMean(albLaplacians, 0.85));
    const normalMicroHf = round3(trimMean(normLaplacians, 0.85));

    // === Rule 3A: Lighting Dynamic Ratio (P90/P10) & Warm-Key / Cool-Shadow Delta-Hue ===
    const { clusters: lumaClusters, bimodalSharpness } = countShadingClusters(sortedShading);
    const sP10 = quantile(sortedShading, 0.1);
    const sP90 = quantile(sortedShading, 0.9);
    const keyShadowRatio = round3(sP90 / Math.max(sP10, 0.01));
    const ndotlP15 = quantile(sortedDotSun0, 0.15);
    const ndotlP85 = quantile(sortedDotSun0, 0.85);

    const objBlocks = blockShadingByObj.get(reg.objectId) ?? [];
    const sortedObjBlocks = objBlocks.length >= 4 ? Float64Array.from(objBlocks).sort() : null;
    const blockP10 = sortedObjBlocks ? quantile(sortedObjBlocks, 0.1) : sP10;
    const blockP90 = sortedObjBlocks ? quantile(sortedObjBlocks, 0.9) : sP90;

    const hasSunlitRegion = Math.max(blockP90, sP90) >= 0.72 * sceneLitBlockRef;
    const hasShadowedRegion = blockP10 <= 0.76 * sceneLitBlockRef;
    const spansCastShadow =
      sortedObjBlocks !== null &&
      hasSunlitRegion &&
      hasShadowedRegion &&
      blockP90 - blockP10 >= 0.18 &&
      blockP90 / Math.max(blockP10, 0.02) >= 1.28;
    const spansGeometricTerminator =
      hasSunlitRegion && ndotlP85 >= 0.28 && ndotlP15 <= -0.05;

    const hasLitAndShadow =
      reg.isSolid &&
      effectiveClass === 'dielectric' &&
      screenSharePct >= profile.litShadowSharePct &&
      (spansCastShadow || spansGeometricTerminator);
    const terminatorGrad = round3(bimodalSharpness);

    let shadowKeyHueShiftDeg = 0;
    if (hasLitAndShadow) {
      const litCut = quantile(sortedShading, 0.65);
      const shdCut = quantile(sortedShading, 0.35);
      let litR = 0, litG = 0, litB = 0, litN = 0;
      let shdR = 0, shdG = 0, shdB = 0, shdN = 0;
      for (const rec of pixelShadingRecords) {
        if (rec.sRatio >= litCut) {
          litR += rec.cr;
          litG += rec.cg;
          litB += rec.cb;
          litN++;
        } else if (rec.sRatio <= shdCut) {
          shdR += rec.cr;
          shdG += rec.cg;
          shdB += rec.cb;
          shdN++;
        }
      }
      if (litN > 8 && shdN > 8) {
        const litHc = rgbToHueChroma(litR / litN, litG / litN, litB / litN);
        const shdHc = rgbToHueChroma(shdR / shdN, shdG / shdN, shdB / shdN);
        if (litHc.chroma >= 0.012 && shdHc.chroma >= 0.012) {
          shadowKeyHueShiftDeg = round1(circularHueDistanceDeg(litHc.hueDeg, shdHc.hueDeg));
        }
      }
    }

    // === Rule 3B: Full-Scale Concave Contact AO Drop (local-paired 7..16px baseline, >= 0.5% screen share) ===
    let contactAoDrop = 0;
    let hasGroundedContactSeam = false;
    if (reg.isSolid && localContactDrops.length >= 16 && interiorPx.length >= 48) {
      hasGroundedContactSeam = true;
      const sortedDrops = Float64Array.from(localContactDrops).sort();
      contactAoDrop = round3(quantile(sortedDrops, 0.55));
    }

    // === Rule 4: Transmissive Reflection Contrast/Gradient & Grazing Fresnel Specular ===
    let transmissiveContrast = 0;
    let transmissiveGradP75 = 0;
    if (effectiveClass === 'transmissive') {
      transmissiveContrast = round3(
        quantile(sortedBeaLin, 0.95) / Math.max(quantile(sortedBeaLin, 0.15), 1e-4),
      );
      if (transmissiveGrads.length > 0) {
        const sortedTGrads = Float64Array.from(transmissiveGrads).sort();
        transmissiveGradP75 = round3(quantile(sortedTGrads, 0.75));
      }
    }

    let grazingBeautyP95 = round3(quantile(sortedBeaLin, 0.95));
    const minGrazingPx = Math.max(24, Math.floor(nAct * 0.03));
    const hasGrazingOrHalfAnglePixels = grazingOrHalfBeaLin.length >= minGrazingPx;
    if (hasGrazingOrHalfAnglePixels) {
      const sortedGrazing = Float64Array.from(grazingOrHalfBeaLin).sort();
      grazingBeautyP95 = round3(Math.max(grazingBeautyP95, quantile(sortedGrazing, 0.95)));
    }

    // === Rule 5: Structured Craft Over Isotropic Cloud Noise (Photoreal Large Solid Surfaces >= 2.0%) ===
    const isLargeSurface = screenSharePct >= profile.largeSurfaceSharePct;
    let edgeRoughnessDelta = 0;
    let edgeAlbedoDelta = 0;
    let structureAnisotropyP85 = 0;

    if (
      profile.microSurface.structuredCraft.enabled &&
      isLargeSurface &&
      reg.isSolid &&
      effectiveClass !== 'emissive' &&
      effectiveClass !== 'transmissive'
    ) {
      if (edgeRoughs.length >= 30 && flatRoughs.length >= 60) {
        const sER = Float64Array.from(edgeRoughs).sort();
        const sFR = Float64Array.from(flatRoughs).sort();
        edgeRoughnessDelta = round3(Math.abs(quantile(sER, 0.5) - quantile(sFR, 0.5)));

        const sEAN = Float64Array.from(edgeAlbNorms).sort();
        const sFAN = Float64Array.from(flatAlbNorms).sort();
        const sEAL = Float64Array.from(edgeAlbLins).sort();
        const sFAL = Float64Array.from(flatAlbLins).sort();
        edgeAlbedoDelta = round3(
          Math.max(
            Math.abs(quantile(sEAN, 0.5) - quantile(sFAN, 0.5)),
            Math.abs(quantile(sEAL, 0.5) - quantile(sFAL, 0.5)),
          ),
        );
      }

      // Local 8x8 strided (3px stride = 22x22px patch) centered & perspective-de-foreshortened structure tensor
      // Spanning >1 correlation wavelength of fine Perlin noise ensures isotropic 3D cloud noise scores < 0.30,
      // while tile grout grids, formwork seams, wood planks, corrugation ribs, and brushed grain score >= 0.55.
      if (bboxPx) {
        const [bxMin, byMin, bxMax, byMax] = bboxPx;
        const roughCoherences: number[] = [];
        const normCoherences: number[] = [];

        const rg1Buf = new Float64Array(64);
        const rg2Buf = new Float64Array(64);
        const ng1Buf = new Float64Array(64 * 3);
        const ng2Buf = new Float64Array(64 * 3);
        const STRIDE = 3;
        const SPAN = 7 * STRIDE; // 21px (8x8 sample grid)

        for (let by0 = Math.max(2, byMin); by0 + SPAN <= Math.min(height - 3, byMax); by0 += 12) {
          for (let bx0 = Math.max(2, bxMin); bx0 + SPAN <= Math.min(width - 3, bxMax); bx0 += 12) {
            let validCount = 0;
            let nbxSum = 0;
            let nbySum = 0;
            let nbzSum = 0;
            let zSum = 0;
            const blockPixels: number[] = [];

            for (let sy = 0; sy < 8; sy++) {
              const row = (by0 + sy * STRIDE) * width;
              for (let sx = 0; sx < 8; sx++) {
                const p = row + bx0 + sx * STRIDE;
                if (idMap[p] !== reg.objectId) continue;
                const pl = p - 1;
                const pr = p + 1;
                const pu = p - width;
                const pd = p + width;
                if (
                  idMap[pl] !== reg.objectId ||
                  idMap[pr] !== reg.objectId ||
                  idMap[pu] !== reg.objectId ||
                  idMap[pd] !== reg.objectId
                ) {
                  continue;
                }
                const dAvg = 0.25 * (depthM[pl] + depthM[pr] + depthM[pu] + depthM[pd]);
                if (Math.abs(depthM[p] - dAvg) >= 0.04) continue;

                const pnx = normX[p];
                const pny = normY[p];
                const pnz = normZ[p];
                // Exclude 3D geometric mesh bevel creases from interior surface texture blocks
                if (
                  1 - (pnx * normX[pl] + pny * normY[pl] + pnz * normZ[pl]) >= 0.035 ||
                  1 - (pnx * normX[pr] + pny * normY[pr] + pnz * normZ[pr]) >= 0.035 ||
                  1 - (pnx * normX[pu] + pny * normY[pu] + pnz * normZ[pu]) >= 0.035 ||
                  1 - (pnx * normX[pd] + pny * normY[pd] + pnz * normZ[pd]) >= 0.035
                ) {
                  continue;
                }

                blockPixels.push(p);
                nbxSum += pnx;
                nbySum += pny;
                nbzSum += pnz;
                zSum += depthM[p];
                validCount++;
              }
            }

            if (validCount < 36) continue;
            const nbLen = Math.hypot(nbxSum, nbySum, nbzSum) || 1;
            const xform = computeBlockTangentTransform(
              bx0 + SPAN * 0.5,
              by0 + SPAN * 0.5,
              zSum / validCount,
              nbxSum / nbLen,
              nbySum / nbLen,
              nbzSum / nbLen,
              width,
              height,
              heroCamera,
            );
            if (!xform) continue;

            let meanRg1 = 0;
            let meanRg2 = 0;
            let meanNg1x = 0, meanNg2x = 0;
            let meanNg1y = 0, meanNg2y = 0;
            let meanNg1z = 0, meanNg2z = 0;

            for (let k = 0; k < validCount; k++) {
              const p = blockPixels[k];
              const pl = p - 1;
              const pr = p + 1;
              const pu = p - width;
              const pd = p + width;

              const drx = 0.5 * (roughMap[pr] - roughMap[pl]);
              const dry = 0.5 * (roughMap[pd] - roughMap[pu]);
              const rg1 = xform.a11 * drx;
              const rg2 = xform.a21 * drx + xform.a22 * dry;
              rg1Buf[k] = rg1;
              rg2Buf[k] = rg2;
              meanRg1 += rg1;
              meanRg2 += rg2;

              const dnxX = 0.5 * (normX[pr] - normX[pl]);
              const dnxY = 0.5 * (normX[pd] - normX[pu]);
              const ng1x = xform.a11 * dnxX;
              const ng2x = xform.a21 * dnxX + xform.a22 * dnxY;

              const dnyX = 0.5 * (normY[pr] - normY[pl]);
              const dnyY = 0.5 * (normY[pd] - normY[pu]);
              const ng1y = xform.a11 * dnyX;
              const ng2y = xform.a21 * dnyX + xform.a22 * dnyY;

              const dnzX = 0.5 * (normZ[pr] - normZ[pl]);
              const dnzY = 0.5 * (normZ[pd] - normZ[pu]);
              const ng1z = xform.a11 * dnzX;
              const ng2z = xform.a21 * dnzX + xform.a22 * dnzY;

              ng1Buf[k * 3] = ng1x;
              ng2Buf[k * 3] = ng2x;
              ng1Buf[k * 3 + 1] = ng1y;
              ng2Buf[k * 3 + 1] = ng2y;
              ng1Buf[k * 3 + 2] = ng1z;
              ng2Buf[k * 3 + 2] = ng2z;

              meanNg1x += ng1x;
              meanNg2x += ng2x;
              meanNg1y += ng1y;
              meanNg2y += ng2y;
              meanNg1z += ng1z;
              meanNg2z += ng2z;
            }

            meanRg1 /= validCount;
            meanRg2 /= validCount;
            meanNg1x /= validCount;
            meanNg2x /= validCount;
            meanNg1y /= validCount;
            meanNg2y /= validCount;
            meanNg1z /= validCount;
            meanNg2z /= validCount;

            let rCxx = 0, rCxy = 0, rCyy = 0;
            let nCxx = 0, nCxy = 0, nCyy = 0;

            for (let k = 0; k < validCount; k++) {
              const cr1 = rg1Buf[k] - meanRg1;
              const cr2 = rg2Buf[k] - meanRg2;
              rCxx += cr1 * cr1;
              rCxy += cr1 * cr2;
              rCyy += cr2 * cr2;

              const cnx1 = ng1Buf[k * 3] - meanNg1x;
              const cnx2 = ng2Buf[k * 3] - meanNg2x;
              const cny1 = ng1Buf[k * 3 + 1] - meanNg1y;
              const cny2 = ng2Buf[k * 3 + 1] - meanNg2y;
              const cnz1 = ng1Buf[k * 3 + 2] - meanNg1z;
              const cnz2 = ng2Buf[k * 3 + 2] - meanNg2z;

              nCxx += cnx1 * cnx1 + cny1 * cny1 + cnz1 * cnz1;
              nCxy += cnx1 * cnx2 + cny1 * cny2 + cnz1 * cnz2;
              nCyy += cnx2 * cnx2 + cny2 * cny2 + cnz2 * cnz2;
            }

            const rTracePerPx = (rCxx + rCyy) / validCount;
            if (rTracePerPx >= 0.000045) {
              const rEps = 0.00003 * validCount;
              const rDiff = Math.hypot(rCxx - rCyy, 2 * rCxy);
              roughCoherences.push(rDiff / (rCxx + rCyy + rEps));
            }

            const nTracePerPx = (nCxx + nCyy) / validCount;
            if (nTracePerPx >= 0.00014) {
              const nEps = 0.00008 * validCount;
              const nDiff = Math.hypot(nCxx - nCyy, 2 * nCxy);
              normCoherences.push(nDiff / (nCxx + nCyy + nEps));
            }
          }
        }

        let roughP85 = 0;
        if (roughCoherences.length >= 3) {
          roughP85 = quantile(Float64Array.from(roughCoherences).sort(), 0.85);
        }
        let normP85 = 0;
        if (normCoherences.length >= 3) {
          normP85 = quantile(Float64Array.from(normCoherences).sort(), 0.85);
        }
        structureAnisotropyP85 = round3(Math.max(roughP85, normP85));
      }
    }

    // Relight (+90deg sun azimuth) stability & baked shadow freeze detection
    const relightBlackCrushShare = round3(blackCrushCount / Math.max(1, nAct));
    const relightWhiteClipShare = round3(whiteClipCount / Math.max(1, nAct));
    const relightMeanDelta = round3(relightAbsDeltaSum / Math.max(1, nAct));
    const expectedDiffuseDelta =
      (1 - metallicMedian) * (Math.abs(dotSun90Sum - dotSun0Sum) / Math.max(1, nAct));

    const beaP80 = quantile(sortedBeaLin, 0.8);
    const relP80 = quantile(sortedRelLin, 0.8);
    const albP75 = quantile(sortedAlbLin, 0.75);
    let frozenDarkCount = 0;
    let sun90FacingCount = 0;
    for (const rec of pixelShadingRecords) {
      if (rec.dotSun90 > 0.25) {
        sun90FacingCount++;
        const darkInBoth = rec.beaL < 0.45 * beaP80 && rec.relL < 0.45 * relP80;
        const bakedDarkAlbedo = rec.albL < 0.48 * albP75;
        const frozenResponse = Math.abs(rec.relL - rec.beaL) < 0.015;
        if (darkInBoth && (bakedDarkAlbedo || frozenResponse)) {
          frozenDarkCount++;
        }
      }
    }
    const bakedShadowFreezeShare =
      sun90FacingCount >= 30 ? round3(frozenDarkCount / sun90FacingCount) : 0;

    // === Evaluate Bounds Per ObjectID ===
    if (effectiveClass === 'transmissive') {
      const minContrast = profile.optics.transmissiveContrastMin;
      const minGradP75 = profile.optics.transmissiveGradP75Min;
      if (transmissiveContrast < minContrast || transmissiveGradP75 < minGradP75) {
        faults.push({
          stage: 'LENS',
          rule: 'TRANSMISSIVE_AND_GRAZING_OPTICS',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct,
          measured: { transmissiveContrast, transmissiveGradP75 },
          expectedBand: `P95/P15 >= ${minContrast} & gradP75 >= ${minGradP75}`,
          bboxPx,
          physicalCause: `Transmissive surface "${reg.mesh}" (${screenSharePct}% screen share) lacks live reflection dynamics (P95/P15=${transmissiveContrast} vs >=${minContrast}, gradP75=${transmissiveGradP75} vs >=${minGradP75} — flat cardboard window or sticker puddle).`,
          owner: 'MATERIAL',
        });
      }
    }

    if (effectiveClass === 'dielectric') {
      const [sLo, sHi] = profile.albedo.dielectricSrgbBand;
      const [lLo, lHi] = profile.albedo.dielectricLinearBand;
      if (
        albedoSrgbMedian < sLo ||
        albedoSrgbMedian > sHi ||
        albedoLinearMedian < lLo ||
        albedoLinearMedian > lHi
      ) {
        faults.push({
          stage: 'LENS',
          rule: 'ALBEDO_PHYSICAL_BAND',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct,
          measured: { albedoSrgbMedian, albedoLinearMedian },
          expectedBand: profile.albedo.dielectricSrgbBand,
          bboxPx,
          physicalCause: `Dielectric mesh "${reg.mesh}" median albedo is ${albedoSrgbMedian} sRGB (${albedoLinearMedian} linear), outside physical reflectance band [${sLo}, ${sHi}] sRGB ([${lLo}, ${lHi}] linear).`,
          owner: 'MATERIAL',
        });
      }
    } else if (effectiveClass === 'metal') {
      const [mLo, mHi] = profile.albedo.metalSrgbBand;
      if (metalF0SrgbMedian < mLo || metalF0SrgbMedian > mHi) {
        faults.push({
          stage: 'LENS',
          rule: 'ALBEDO_PHYSICAL_BAND',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct,
          measured: metalF0SrgbMedian,
          expectedBand: profile.albedo.metalSrgbBand,
          bboxPx,
          physicalCause: `Metallic mesh "${reg.mesh}" F0 reflectance is ${metalF0SrgbMedian} sRGB, outside raw metal reflectance band [${mLo}, ${mHi}] sRGB.`,
          owner: 'MATERIAL',
        });
      }
    }

    if (effectiveClass !== 'transmissive' && effectiveClass !== 'emissive') {
      if (midMetallicShare > profile.albedo.maxMidMetallicShare) {
        faults.push({
          stage: 'LENS',
          rule: 'METALLIC_POLARIZATION',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct,
          measured: midMetallicShare,
          expectedBand: [0, profile.albedo.maxMidMetallicShare],
          bboxPx,
          physicalCause: `Mesh "${reg.mesh}" has ${(midMetallicShare * 100).toFixed(1)}% pixels in forbidden mid-gray metallic band [${midMetalLo}, ${midMetalHi}] (median metalness=${metallicMedian}); materials must polarize to dielectric (~0) or raw metal (>=0.85).`,
          owner: 'MATERIAL',
        });
      }

      const [hfLo, hfHi] = profile.albedo.intraFaceHfNoiseBand;
      if (albedoHfNoise < hfLo || albedoHfNoise > hfHi) {
        faults.push({
          stage: 'LENS',
          rule: 'ALBEDO_INTRA_FACE_NOISE',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct,
          measured: albedoHfNoise,
          expectedBand: profile.albedo.intraFaceHfNoiseBand,
          bboxPx,
          physicalCause: `Mesh "${reg.mesh}" intra-face high-frequency albedo noise (${albedoHfNoise}) violates ${profile.lensId} band [${hfLo}, ${hfHi}].`,
          owner: 'MATERIAL',
        });
      }

      if (isLargeSurface) {
        const [rLo, rHi] = profile.microSurface.largeSurfaceRoughnessIqrBand;
        if (roughnessIqr < rLo || roughnessIqr > rHi) {
          faults.push({
            stage: 'LENS',
            rule: 'SURFACE_ROUGHNESS_VARIANCE',
            status: 'FAIL',
            mesh: reg.mesh,
            material: reg.material,
            worldPos: reg.worldPos,
            screenSharePct,
            measured: roughnessIqr,
            expectedBand: profile.microSurface.largeSurfaceRoughnessIqrBand,
            bboxPx,
            physicalCause:
              roughnessIqr < rLo
                ? `Large surface "${reg.mesh}" (${screenSharePct}% screen share) has flat plastic roughness IQR=${roughnessIqr} (< ${rLo}); add world-space multi-scale roughness breakup.`
                : `Large surface "${reg.mesh}" roughness IQR=${roughnessIqr} exceeds ${profile.lensId} upper bound ${rHi} (noisy surface clutter).`,
            owner: 'MATERIAL',
          });
        }
      }

      // Micro-normal HF bound: upper bound checked on all visible surfaces; lower bound checked on large surfaces
      const [nLo, nHi] = profile.microSurface.normalMicroHfBand;
      if (normalMicroHf > nHi || (isLargeSurface && normalMicroHf < nLo)) {
        faults.push({
          stage: 'LENS',
          rule: 'MICRO_NORMAL_HF_BOUND',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct,
          measured: normalMicroHf,
          expectedBand: profile.microSurface.normalMicroHfBand,
          bboxPx,
          physicalCause:
            normalMicroHf > nHi
              ? `Mesh "${reg.mesh}" intra-face micro-normal HF energy (${normalMicroHf}) exceeds ${profile.lensId} ceiling ${nHi} (noisy micro-bumps belong in silhouette/edges, not flat faces).`
              : `Large surface "${reg.mesh}" lacks micro-normal relief (${normalMicroHf} < ${nLo}).`,
          owner: 'MATERIAL',
        });
      }

      // Rule 4B: Grazing Fresnel Specular Response (photoreal smooth <= 0.45 roughness or metallic surfaces)
      if (
        profile.optics.grazingSpecularEnabled &&
        hasGrazingOrHalfAnglePixels &&
        (roughnessMedian <= profile.optics.grazingMaxRoughness || effectiveClass === 'metal')
      ) {
        const rawGrazingTarget = albedoLinearMedian * profile.optics.grazingBeautyOverAlbedoMin;
        // Cap post-AgX 8-bit sRGB tone-mapped target at 0.78 linear (~230 sRGB, ~2.4 HDR pre-AgX) so high-F0 silver/white stays physically reachable
        const effectiveGrazingTarget = round3(Math.min(rawGrazingTarget, 0.78));
        if (grazingBeautyP95 < effectiveGrazingTarget) {
          faults.push({
            stage: 'LENS',
            rule: 'TRANSMISSIVE_AND_GRAZING_OPTICS',
            status: 'FAIL',
            mesh: reg.mesh,
            material: reg.material,
            worldPos: reg.worldPos,
            screenSharePct,
            measured: {
              grazingBeautyP95,
              albedoLinearMedian,
              roughnessMedian,
            },
            expectedBand: `grazingBeautyP95 >= ${effectiveGrazingTarget}`,
            bboxPx,
            physicalCause: `Mesh "${reg.mesh}" (roughness=${roughnessMedian}, class=${effectiveClass}) lacks grazing Fresnel / specular response at N*V<=0.35 or N*H>=0.92 (P95=${grazingBeautyP95} < ${effectiveGrazingTarget} — dead-Lambertian chalk response).`,
            owner: 'MATERIAL',
          });
        }
      }

      // Rule 5: Structured Craft Over Isotropic Noise (photoreal solid surfaces >= 2.0%)
      if (
        profile.microSurface.structuredCraft.enabled &&
        isLargeSurface &&
        reg.isSolid
      ) {
        const sc = profile.microSurface.structuredCraft;
        const passesEdgeCoupling =
          edgeRoughnessDelta >= sc.minEdgeRoughnessDelta ||
          edgeAlbedoDelta >= sc.minEdgeAlbedoDelta;
        const passesAnisotropy = structureAnisotropyP85 >= sc.minStructureAnisotropyP85;

        if (!passesEdgeCoupling && !passesAnisotropy) {
          faults.push({
            stage: 'LENS',
            rule: 'STRUCTURED_CRAFT_OVER_ISOTROPIC_NOISE',
            status: 'FAIL',
            mesh: reg.mesh,
            material: reg.material,
            worldPos: reg.worldPos,
            screenSharePct,
            measured: {
              edgeRoughnessDelta,
              edgeAlbedoDelta,
              structureAnisotropyP85,
            },
            expectedBand: `|dRough_edge| >= ${sc.minEdgeRoughnessDelta} OR |dAlbedo_edge| >= ${sc.minEdgeAlbedoDelta} OR structureAnisotropyP85 >= ${sc.minStructureAnisotropyP85}`,
            bboxPx,
            physicalCause: `Large photoreal solid "${reg.mesh}" (${screenSharePct}% screen share) uses unstructured isotropic cloud noise (|dRough_edge|=${edgeRoughnessDelta}, |dAlbedo_edge|=${edgeAlbedoDelta}, structureAnisotropyP85=${structureAnisotropyP85} < ${sc.minStructureAnisotropyP85}); author directional grout/grain/streak craft or edge/curvature wear coupling.`,
            owner: 'MATERIAL',
          });
        }
      }

      // Rule 3A + Terminator / Cel Clusters
      if (hasLitAndShadow) {
        if (isLargeSurface) {
          const [tLo, tHi] = profile.shading.terminatorGradBand;
          if (terminatorGrad < tLo || terminatorGrad > tHi) {
            faults.push({
              stage: 'LENS',
              rule: 'SHADING_TERMINATOR_PROFILE',
              status: 'FAIL',
              mesh: reg.mesh,
              material: reg.material,
              worldPos: reg.worldPos,
              screenSharePct,
              measured: terminatorGrad,
              expectedBand: profile.shading.terminatorGradBand,
              bboxPx,
              physicalCause: `Mesh "${reg.mesh}" shading plateau concentration (${terminatorGrad}) lies outside ${profile.lensId} terminator profile [${tLo}, ${tHi}].`,
              owner: 'MATERIAL',
            });
          }

          const [cLo, cHi] = profile.shading.lumaClusterCountBand;
          if (lumaClusters < cLo || lumaClusters > cHi) {
            faults.push({
              stage: 'LENS',
              rule: 'CEL_VALUE_CLUSTERS',
              status: 'FAIL',
              mesh: reg.mesh,
              material: reg.material,
              worldPos: reg.worldPos,
              screenSharePct,
              measured: lumaClusters,
              expectedBand: profile.shading.lumaClusterCountBand,
              bboxPx,
              physicalCause: `Mesh "${reg.mesh}" exhibits ${lumaClusters} shading value cluster(s), outside ${profile.lensId} target [${cLo}, ${cHi}].`,
              owner: 'LIGHT',
            });
          }
        }

        const minRatio = profile.shading.keyShadowRatioMin;
        const [hLo, hHi] = profile.shading.shadowKeyHueShiftDegBand;
        const ratioFail = keyShadowRatio < minRatio;
        const hueFail = shadowKeyHueShiftDeg < hLo || shadowKeyHueShiftDeg > hHi;

        if (ratioFail || hueFail) {
          const reasons: string[] = [];
          if (ratioFail) {
            reasons.push(`P90/P10 lighting dynamic ratio=${keyShadowRatio} (< ${minRatio})`);
          }
          if (hueFail) {
            reasons.push(`warm-key/cool-shadow deltaHue=${shadowKeyHueShiftDeg}deg (outside [${hLo}, ${hHi}]deg)`);
          }
          faults.push({
            stage: 'LENS',
            rule: 'KEY_SHADOW_CONTRAST_AND_CONTACT_SEAM',
            status: 'FAIL',
            mesh: reg.mesh,
            material: reg.material,
            worldPos: reg.worldPos,
            screenSharePct,
            measured: { keyShadowRatio, shadowKeyHueShiftDeg },
            expectedBand: `keyShadowRatio >= ${minRatio} & deltaHue in [${hLo}, ${hHi}]deg`,
            bboxPx,
            physicalCause: `Solid mesh "${reg.mesh}" (${screenSharePct}% screen share) fails key/shadow contrast separation: ${reasons.join('; ')}.`,
            owner: 'LIGHT',
          });
        }
      }

      // Rule 3B: Full-Scale Concave Contact AO Seam (>= 0.5% screen share!)
      if (hasGroundedContactSeam && profile.shading.contactAoDropMin > 0) {
        if (contactAoDrop < profile.shading.contactAoDropMin) {
          faults.push({
            stage: 'LENS',
            rule: 'KEY_SHADOW_CONTRAST_AND_CONTACT_SEAM',
            status: 'FAIL',
            mesh: reg.mesh,
            material: reg.material,
            worldPos: reg.worldPos,
            screenSharePct,
            measured: { contactAoDrop },
            expectedBand: [profile.shading.contactAoDropMin, 0.9],
            bboxPx,
            physicalCause: `Solid mesh "${reg.mesh}" (${screenSharePct}% screen share) lacks 3D concave contact AO darkening within 3px of adjacent solid seam (drop=${(contactAoDrop * 100).toFixed(1)}% < ${(profile.shading.contactAoDropMin * 100).toFixed(1)}%).`,
            owner: 'LIGHT',
          });
        }
      }

      // Relight (+90deg) checks
      if (relightBlackCrushShare > profile.relight.maxBlackCrushShare) {
        faults.push({
          stage: 'LENS',
          rule: 'RELIGHT_BLACK_CRUSH',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct,
          measured: relightBlackCrushShare,
          expectedBand: [0, profile.relight.maxBlackCrushShare],
          bboxPx,
          physicalCause: `Mesh "${reg.mesh}" crushes ${(relightBlackCrushShare * 100).toFixed(1)}% pixels to dead black under +90deg sun relight (missing sky bounce / IBL fill).`,
          owner: 'LIGHT',
        });
      }

      if (relightWhiteClipShare > profile.relight.maxWhiteClipShare) {
        faults.push({
          stage: 'LENS',
          rule: 'RELIGHT_WHITE_CLIP',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct,
          measured: relightWhiteClipShare,
          expectedBand: [0, profile.relight.maxWhiteClipShare],
          bboxPx,
          physicalCause: `Mesh "${reg.mesh}" blows out ${(relightWhiteClipShare * 100).toFixed(1)}% pixels to pure white under +90deg sun relight.`,
          owner: 'LIGHT',
        });
      }

      const frozenDirectional =
        isLargeSurface &&
        expectedDiffuseDelta >= 0.35 &&
        relightMeanDelta < profile.relight.minDirectionalRelightDelta;
      const frozenBakedPatch =
        isLargeSurface && bakedShadowFreezeShare > profile.relight.maxBakedShadowFreezeShare;

      if (frozenDirectional || frozenBakedPatch) {
        faults.push({
          stage: 'LENS',
          rule: 'RELIGHT_BAKED_SHADOW_FREEZE',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct,
          measured: { bakedShadowFreezeShare, relightMeanDelta },
          expectedBand: `bakedShadowFreezeShare <= ${profile.relight.maxBakedShadowFreezeShare} & relightMeanDelta >= ${profile.relight.minDirectionalRelightDelta}`,
          bboxPx,
          physicalCause: frozenBakedPatch
            ? `Mesh "${reg.mesh}" retains ${(bakedShadowFreezeShare * 100).toFixed(1)}% frozen dark shadow patch on faces directly illuminated by the +90deg rotated sun (illegal baked-in shadow).`
            : `Directional mesh "${reg.mesh}" shows near-zero lighting response (deltaL=${relightMeanDelta}) when rotating sun azimuth +90deg (unlit / baked lightmap freeze).`,
          owner: 'LIGHT',
        });
      }
    }

    // === v3 Per-Object Cross-Boundary Coupling & Anime Painterly Brushwork Checks ===
    let bounceIrradianceLift = 0;
    let bounceWarmBleed = 0;
    if (rbCfg.enabled && reg.isSolid && effectiveClass !== 'emissive' && effectiveClass !== 'transmissive') {
      const donorMap = bouncePairsByReceiver.get(reg.objectId);
      if (donorMap) {
        let worstDonorId = 0;
        let worstIrrLift = Infinity;
        let worstWarmBleed = Infinity;
        let hasQualifyingDonor = false;

        for (const [donorId, samples] of donorMap.entries()) {
          if (samples.length < 14) continue;
          const sIrr = Float64Array.from(samples.map((s) => s.irrLift)).sort();
          const sWarm = Float64Array.from(samples.map((s) => s.warmLift)).sort();
          const medIrr = round3(quantile(sIrr, 0.5));
          const medWarm = round3(quantile(sWarm, 0.5));
          if (
            !hasQualifyingDonor ||
            Math.min(medIrr - rbCfg.minBounceIrradianceLift, medWarm - rbCfg.minBounceWarmBleed) <
              Math.min(worstIrrLift - rbCfg.minBounceIrradianceLift, worstWarmBleed - rbCfg.minBounceWarmBleed)
          ) {
            hasQualifyingDonor = true;
            worstDonorId = donorId;
            worstIrrLift = medIrr;
            worstWarmBleed = medWarm;
          }
        }

        if (hasQualifyingDonor) {
          bounceIrradianceLift = worstIrrLift;
          bounceWarmBleed = worstWarmBleed;
          if (
            bounceIrradianceLift < rbCfg.minBounceIrradianceLift ||
            bounceWarmBleed < rbCfg.minBounceWarmBleed
          ) {
            const donorName = regById.get(worstDonorId)?.mesh ?? `id_${worstDonorId}`;
            faults.push({
              stage: 'LENS',
              rule: 'CROSS_BOUNDARY_COUPLING',
              status: 'FAIL',
              mesh: reg.mesh,
              material: reg.material,
              worldPos: reg.worldPos,
              screenSharePct,
              measured: {
                bounceIrradianceLift,
                bounceWarmBleed,
              },
              expectedBand: `bounceIrradianceLift >= ${rbCfg.minBounceIrradianceLift} & bounceWarmBleed >= ${rbCfg.minBounceWarmBleed}`,
              bboxPx,
              physicalCause:
                `Shadowed solid "${reg.mesh}" lacks 2-body radiometric bounce / warm color bleed in its 4-18px lower bounce zone adjacent to sunlit warm donor "${donorName}" ` +
                `(irrLift=${bounceIrradianceLift} vs >=${rbCfg.minBounceIrradianceLift}, warmBleed=${bounceWarmBleed} vs >=${rbCfg.minBounceWarmBleed}); wire WorldCouplingField / SSGI inter-object bounce while keeping 1-3px contact AO.`,
              owner: 'LIGHT',
            });
          }
        }
      }
    }

    let silhouetteSpreadPx = 0;
    let sunlitDarkSideWrap = 0;
    const objSilSpreads = silhouetteSpreadsByObj.get(reg.objectId) ?? [];
    const objDarkWraps = darkSideWrapsByObj.get(reg.objectId) ?? [];
    if (objSilSpreads.length >= 24 && effectiveClass !== 'emissive' && effectiveClass !== 'transmissive') {
      objectsWithCheckedSilhouette++;
      silhouetteSpreadPx = round3(quantile(Float64Array.from(objSilSpreads).sort(), 0.5));
      if (objDarkWraps.length >= 12) {
        sunlitDarkSideWrap = round3(quantile(Float64Array.from(objDarkWraps).sort(), 0.5));
      }

      const [spLo, spHi] = ssCfg.edgeSpreadPxBand;
      const spreadFail = silhouetteSpreadPx < spLo || silhouetteSpreadPx > spHi;
      const wrapFail =
        lwCfg.enabled && objDarkWraps.length >= 12 && sunlitDarkSideWrap < lwCfg.minDarkSideWrap;

      if (spreadFail || wrapFail) {
        faults.push({
          stage: 'LENS',
          rule: 'CROSS_BOUNDARY_COUPLING',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct,
          measured: {
            silhouetteSpreadPx,
            sunlitDarkSideWrap,
            boundarySamples: objSilSpreads.length,
          },
          expectedBand: ssCfg.edgeSpreadPxBand,
          bboxPx,
          physicalCause:
            profile.lensId === 'anime'
              ? `Foreground silhouette "${reg.mesh}" exhibits bare-polygon razor edge transition (${silhouetteSpreadPx}px vs painterly [${spLo}, ${spHi}]px, darkSideWrap=${sunlitDarkSideWrap} vs >=${lwCfg.minDarkSideWrap}); enable CouplingPostStack painterly silhouette dissolution & sunlit light-wrap.`
              : `High-contrast depth silhouette "${reg.mesh}" exhibits raw aliased digital cutout edge (${silhouetteSpreadPx}px outside [${spLo}, ${spHi}]px); enable CouplingPostStack optical lens halation / micro-DOF integration.`,
          owner: 'LIGHT',
        });
      }
    }

    let strokeBlock4Delta = 0;
    let strokePixel1Noise = 0;
    let strokeCoherenceRatio = 0;
    if (
      isLargeSurface &&
      reg.isSolid &&
      effectiveClass !== 'emissive' &&
      effectiveClass !== 'transmissive' &&
      bboxPx
    ) {
      const [bxMin, byMin, bxMax, byMax] = bboxPx;
      const block4Diffs: number[] = [];
      const px1Laps: number[] = [];

      for (let ty = Math.max(4, byMin); ty + 16 <= Math.min(height - 4, byMax); ty += 8) {
        for (let tx = Math.max(4, bxMin); tx + 16 <= Math.min(width - 4, bxMax); tx += 8) {
          const centerP = (ty + 8) * width + (tx + 8);
          if (idMap[centerP] !== reg.objectId) continue;
          const refNx = normX[centerP];
          const refNy = normY[centerP];
          const refNz = normZ[centerP];
          const refD = depthM[centerP];

          let tileOk = true;
          let minS = Infinity;
          let maxS = -Infinity;
          const blkMeans = new Float64Array(16);

          for (let by = 0; by < 4 && tileOk; by++) {
            for (let bx = 0; bx < 4 && tileOk; bx++) {
              let sumLuma = 0;
              for (let dy = 0; dy < 4; dy++) {
                for (let dx = 0; dx < 4; dx++) {
                  const p = (ty + by * 4 + dy) * width + (tx + bx * 4 + dx);
                  if (
                    idMap[p] !== reg.objectId ||
                    idMap[p - 2] !== reg.objectId ||
                    idMap[p + 2] !== reg.objectId ||
                    idMap[p - 2 * width] !== reg.objectId ||
                    idMap[p + 2 * width] !== reg.objectId
                  ) {
                    tileOk = false;
                    break;
                  }
                  if (refNx * normX[p] + refNy * normY[p] + refNz * normZ[p] < 0.94) {
                    tileOk = false;
                    break;
                  }
                  if (Math.abs(depthM[p] - refD) > 0.35) {
                    tileOk = false;
                    break;
                  }
                  const sRatio = beaLinMap[p] / Math.max(albLinMap[p], 0.03);
                  if (sRatio < minS) minS = sRatio;
                  if (sRatio > maxS) maxS = sRatio;

                  const o = p * 4;
                  sumLuma +=
                    srgbLumaByte(
                      buffers.beautyRgba[o],
                      buffers.beautyRgba[o + 1],
                      buffers.beautyRgba[o + 2],
                    ) / 255;
                }
                if (!tileOk) break;
              }
              blkMeans[by * 4 + bx] = sumLuma / 16;
            }
          }

          // Exclude tiles straddling a cast-shadow / cel-terminator step
          if (!tileOk || maxS > minS * 1.48) continue;

          for (let by = 0; by < 4; by++) {
            for (let bx = 0; bx < 4; bx++) {
              if (bx + 1 < 4) {
                block4Diffs.push(Math.abs(blkMeans[by * 4 + bx + 1] - blkMeans[by * 4 + bx]));
              }
              if (by + 1 < 4) {
                block4Diffs.push(Math.abs(blkMeans[(by + 1) * 4 + bx] - blkMeans[by * 4 + bx]));
              }
            }
          }
          for (let py = 1; py < 15; py += 2) {
            for (let px = 1; px < 15; px += 2) {
              const p = (ty + py) * width + (tx + px);
              const srgbAt = (idx: number): number => {
                const o = idx * 4;
                return (
                  srgbLumaByte(
                    buffers.beautyRgba[o],
                    buffers.beautyRgba[o + 1],
                    buffers.beautyRgba[o + 2],
                  ) / 255
                );
              };
              px1Laps.push(
                Math.abs(
                  srgbAt(p) -
                    0.25 * (srgbAt(p - 1) + srgbAt(p + 1) + srgbAt(p - width) + srgbAt(p + width)),
                ),
              );
            }
          }
        }
      }

      if (block4Diffs.length >= 96 && px1Laps.length >= 64) {
        const rawB4 = quantile(Float64Array.from(block4Diffs).sort(), 0.5);
        const rawP1 = quantile(Float64Array.from(px1Laps).sort(), 0.5);
        strokeBlock4Delta = round3(rawB4);
        strokePixel1Noise = round3(rawP1);
        strokeCoherenceRatio = round3(rawB4 / (rawP1 + 0.0015));

        const pbCfg = cbc.painterlyBrushwork;
        if (pbCfg.enabled) {
          const [b4Lo, b4Hi] = pbCfg.block4StrokeDeltaBand;
          const flatOrBlotchy = rawB4 < b4Lo || rawB4 > b4Hi;
          const noisyStatic = strokeCoherenceRatio < pbCfg.minStrokeCoherenceRatio;

          if (flatOrBlotchy || noisyStatic) {
            const detail =
              rawB4 < b4Lo
                ? `dead-flat vector plastic cel surface lacking 3-8px gouache brushwork (4px-stroke delta=${strokeBlock4Delta} < ${b4Lo})`
                : noisyStatic
                  ? `raw 1px salt-and-pepper noise dominates over coherent 4px brush strokes (coherenceRatio=${strokeCoherenceRatio} < ${pbCfg.minStrokeCoherenceRatio}, 4px=${strokeBlock4Delta}, 1px=${strokePixel1Noise})`
                  : `excessive blotchy 4px breakup (${strokeBlock4Delta} > ${b4Hi})`;
            faults.push({
              stage: 'LENS',
              rule: 'CROSS_BOUNDARY_COUPLING',
              status: 'FAIL',
              mesh: reg.mesh,
              material: reg.material,
              worldPos: reg.worldPos,
              screenSharePct,
              measured: {
                strokeBlock4Delta,
                strokePixel1Noise,
                strokeCoherenceRatio,
              },
              expectedBand: `4pxStrokeDelta in [${b4Lo}, ${b4Hi}] & strokeCoherenceRatio >= ${pbCfg.minStrokeCoherenceRatio}`,
              bboxPx,
              physicalCause: `Large anime background surface "${reg.mesh}" (${screenSharePct}% screen share) fails 背景美術 painterly brushwork coherence: ${detail}; author directional gouache washes and Anisotropic Kuwahara stroke filtering.`,
              owner: 'MATERIAL',
            });
          }
        }
      }
    }

    const bMetrics = boundaryEval.metricsByObjectId.get(reg.objectId);
    const depthVals: number[] = [];
    const dStep = Math.max(1, Math.floor(nAct / 1024));
    for (let i = 0; i < nAct; i += dStep) {
      depthVals.push(depthMeters[activePx[i]]);
    }
    const objMedianDepthM =
      depthVals.length > 0 ? round3(quantile(Float64Array.from(depthVals).sort(), 0.5)) : 0;
    detailCandidates.push({
      info: { ...reg, opticalClass: effectiveClass },
      screenSharePct,
      roughnessMedian,
      medianDepthM: objMedianDepthM,
      bboxPx,
    });

    audits.push({
      objectId: reg.objectId,
      mesh: reg.mesh,
      material: reg.material,
      opticalClass: effectiveClass,
      pixelCount,
      screenSharePct,
      evaluatedOptics: true,
      bboxPx,
      worldPos: reg.worldPos,
      metrics: {
        albedoSrgbMedian,
        albedoSrgbP10,
        albedoSrgbP90,
        albedoLinearMedian,
        albedoHfNoise,
        metallicMedian,
        midMetallicShare,
        roughnessMedian,
        roughnessIqr,
        normalMicroHf,
        terminatorGrad,
        lumaClusters,
        keyShadowRatio,
        shadowKeyHueShiftDeg,
        contactAoDrop,
        transmissiveContrast,
        transmissiveGradP75,
        grazingBeautyP95,
        edgeRoughnessDelta,
        edgeAlbedoDelta,
        structureAnisotropyP85,
        bounceIrradianceLift,
        bounceWarmBleed,
        silhouetteSpreadPx,
        sunlitDarkSideWrap,
        strokeBlock4Delta,
        strokePixel1Noise,
        strokeCoherenceRatio,
        ...(bMetrics ?? {}),
        relightBlackCrushShare,
        relightWhiteClipShare,
        relightMeanDelta,
        bakedShadowFreezeShare,
      },
    });
  }

  faults.push(...boundaryEval.faults);

  // Fallback silhouette spread check if scene has >= 24 total high-contrast silhouette samples distributed across thin trusses (< 24 each)
  if (
    ssCfg.enabled &&
    objectsWithCheckedSilhouette === 0 &&
    allSilhouetteSpreads.length >= 24
  ) {
    const medAllSpread = round3(
      quantile(
        Float64Array.from(allSilhouetteSpreads.map((s) => s.spreadPx)).sort(),
        0.5,
      ),
    );
    const [spLo, spHi] = ssCfg.edgeSpreadPxBand;
    if (medAllSpread < spLo || medAllSpread > spHi) {
      const countsByFg = new Map<number, number>();
      for (const s of allSilhouetteSpreads) {
        countsByFg.set(s.fgId, (countsByFg.get(s.fgId) ?? 0) + 1);
      }
      let topFgId = allSilhouetteSpreads[0].fgId;
      let topCnt = 0;
      for (const [fid, cnt] of countsByFg.entries()) {
        if (cnt > topCnt) {
          topCnt = cnt;
          topFgId = fid;
        }
      }
      const topReg = regById.get(topFgId);
      faults.push({
        stage: 'LENS',
        rule: 'CROSS_BOUNDARY_COUPLING',
        status: 'FAIL',
        mesh: topReg?.mesh ?? '<silhouette_optics>',
        material: topReg?.material,
        worldPos: topReg?.worldPos,
        measured: {
          silhouetteSpreadPx: medAllSpread,
          boundarySamples: allSilhouetteSpreads.length,
        },
        expectedBand: ssCfg.edgeSpreadPxBand,
        physicalCause: `High-contrast scene silhouettes (led by "${topReg?.mesh ?? '<silhouette>'}") exhibit un-integrated edge spread ${medAllSpread}px outside [${spLo}, ${spHi}]px.`,
        owner: 'LIGHT',
      });
    }
  }

  // === v3 Modular Instance Anti-Clone Audit (`INSTANCE_VARIATION`) ===
  const instanceFamilies: LensInstanceFamilyAudit[] = [];
  const sortedFamilyEntries = Array.from(instanceMembersByFamily.entries()).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  for (const [familyId, members] of sortedFamilyEntries) {
    if (members.length < profile.instanceVariation.minFamilyInstances) continue;

    const albVals = members.map((m) => m.albedoLinMed);
    const roughVals = members.map((m) => m.roughnessMed);
    const warmVals = members.map((m) => m.warmCoolMed);
    const chromaVals = members.map((m) => m.chromaMed);
    const ambMembers = members.filter(
      (m): m is InstanceMemberOpticalStats & { readonly ambientIrrMed: number } =>
        m.ambientIrrMed !== null,
    );

    const medAlb = quantile(Float64Array.from(albVals).sort(), 0.5);
    const relAlbedoSpread = round3(stdDev(albVals) / Math.max(0.1, medAlb));
    const roughnessSpread = round3(stdDev(roughVals));
    const warmCoolSpread = round3(stdDev(warmVals));
    const chromaSpread = round3(stdDev(chromaVals));

    // Depth-detrended ambient `beautyLin/albedoLin` spread: removes monotonic distance-fog (`FogExp2`) drift
    // along the camera view axis while preserving local per-instance WorldCouplingField indirect variation.
    let ambientIrrSpread = 0;
    if (ambMembers.length >= Math.max(4, profile.instanceVariation.minFamilyInstances)) {
      const nAmb = ambMembers.length;
      const meanZ = ambMembers.reduce((acc, m) => acc + m.depthMed, 0) / nAmb;
      const meanY = ambMembers.reduce((acc, m) => acc + m.ambientIrrMed, 0) / nAmb;
      let varZ = 0;
      let covZY = 0;
      for (const m of ambMembers) {
        const dz = m.depthMed - meanZ;
        varZ += dz * dz;
        covZY += dz * (m.ambientIrrMed - meanY);
      }
      const slope = varZ > 1e-4 ? covZY / varZ : 0;
      const residuals = ambMembers.map(
        (m) => m.ambientIrrMed - (meanY + slope * (m.depthMed - meanZ)),
      );
      const medAmb = quantile(
        Float64Array.from(ambMembers.map((m) => m.ambientIrrMed)).sort(),
        0.5,
      );
      // Require intrinsic surface variation to accompany ambient spread when intrinsic variation is near-zero (< 2%),
      // and scale relative ambient residual stdDev by 0.25 so ~15-18% cast-shadow / Fresnel sky-angle differences
      // across unvaried cloned bays (~0.038-0.043) never mask identical prefabs.
      const intrinsicMax = Math.max(relAlbedoSpread, roughnessSpread, warmCoolSpread, chromaSpread);
      const rawDetrended = stdDev(residuals) / Math.max(0.25, medAmb);
      ambientIrrSpread = round3(intrinsicMax >= 0.02 ? rawDetrended * 0.25 : 0);
    }

    const crossInstanceSpread = round3(
      Math.max(
        relAlbedoSpread,
        roughnessSpread,
        warmCoolSpread,
        chromaSpread,
        ambientIrrSpread,
      ),
    );
    const pass = crossInstanceSpread >= profile.instanceVariation.minInstanceSpread;
    const memberNames = members.map((m) => m.mesh);

    instanceFamilies.push({
      familyId,
      members: memberNames,
      crossInstanceSpread,
      relAlbedoSpread,
      roughnessSpread,
      warmCoolSpread,
      chromaSpread,
      ambientIrrSpread,
      pass,
    });

    if (!pass) {
      const previewNames =
        memberNames.length <= 5
          ? memberNames.join(', ')
          : `${memberNames.slice(0, 5).join(', ')} (+${memberNames.length - 5} more)`;
      faults.push({
        stage: 'LENS',
        rule: 'INSTANCE_VARIATION',
        status: 'FAIL',
        mesh: familyId,
        worldPos: members[0].worldPos,
        measured: {
          crossInstanceSpread,
          instanceCount: members.length,
          relAlbedoSpread,
          roughnessSpread,
          warmCoolSpread,
          chromaSpread,
          ambientIrrSpread,
        },
        expectedBand: [profile.instanceVariation.minInstanceSpread, 1.0],
        physicalCause:
          `Modular instance family "${familyId}" (${members.length} visible instances: [${previewNames}]) exhibits near-identical cloned appearance ` +
          `(crossInstanceSpread=${crossInstanceSpread} < ${profile.instanceVariation.minInstanceSpread}; relAlb=${relAlbedoSpread}, rough=${roughnessSpread}, warmCool=${warmCoolSpread}, chroma=${chromaSpread}, ambIrr=${ambientIrrSpread}); wire per-instance variation via WorldCouplingField or instance attributes.`,
        owner: 'MATERIAL',
      });
    }
  }

  const depthPlaneRes = evaluateDepthPlaneValueSeparation({
    width,
    height,
    profile,
    idMap,
    depthMeters,
    beautySrgbLuma: beaSrgbLuma,
  });
  const cavityRes = evaluateCavityAndUndereaveOcclusion({
    width,
    height,
    profile,
    regById,
    idMap,
    normY,
    beaLinMap,
  });
  const detailRes = evaluateMultiScaleDetailSpectrum({
    width,
    height,
    profile,
    idMap,
    depthMeters,
    albLinMap,
    beaLinMap,
    roughMap,
    candidates: detailCandidates,
  });

  // Merge Lens v5 per-object metrics into existing audit records
  const mergedAudits: LensObjectAudit[] = audits.map((aud) => {
    const dm = detailRes.metricsByObjectId.get(aud.objectId);
    if (!dm || !aud.metrics) return aud;
    return {
      ...aud,
      metrics: {
        ...aud.metrics,
        ...dm,
      },
    };
  });

  faults.push(...depthPlaneRes.faults, ...cavityRes.faults, ...detailRes.faults);

  return {
    unknownObjectIdPixels,
    depthPlaneHierarchy: depthPlaneRes.audit,
    cavityOcclusion: cavityRes.audit,
    instanceFamilies,
    objects: mergedAudits,
    faults,
  };
}

/**
 * Gate 2 `--clay-hierarchy` evaluator: audits `OBJECT_ID_BLEED`, `DEPTH_PLANE_VALUE_SEPARATION`,
 * and `CAVITY_AND_UNDEREAVE_OCCLUSION` on a neutral `#808080` dielectric clay render with live
 * lights, shadows, `aoNode`, fog/mist, and post stack.
 */
export function evaluateClayHierarchyBuffers(params: {
  registered: readonly RegisteredLensObject[];
  width: number;
  height: number;
  near: number;
  far: number;
  heroCamera: HeroCameraBasis;
  objectIdRgba: Uint8Array;
  worldNormalRgba: Uint8Array;
  linearDepthRgba: Uint8Array;
  clayHierarchyRgba: Uint8Array;
  profile: LensProfile;
}): {
  unknownObjectIdPixels: number;
  depthPlaneHierarchy: LensDepthPlaneAudit;
  cavityOcclusion: LensCavityOcclusionAudit;
  objects: readonly LensObjectAudit[];
  faults: readonly Fault[];
} {
  const {
    registered,
    width,
    height,
    near,
    far,
    heroCamera,
    objectIdRgba,
    worldNormalRgba,
    linearDepthRgba,
    clayHierarchyRgba,
    profile,
  } = params;
  const totalPixels = width * height;
  const maxId = registered.reduce((acc, r) => Math.max(acc, r.objectId), 0);
  const regById = new Map<number, RegisteredLensObject>();
  for (const r of registered) regById.set(r.objectId, r);

  const [cpx, cpy, cpz] = heroCamera.pos;
  const [rx, ry, rz] = heroCamera.right;
  const [ux, uy, uz] = heroCamera.up;
  const [fx, fy, fz] = heroCamera.forward;

  const idMap = new Int32Array(totalPixels);
  const depthMeters = new Float32Array(totalPixels);
  const normY = new Float32Array(totalPixels);
  const beaLinMap = new Float32Array(totalPixels);
  const beaSrgbLuma = new Float32Array(totalPixels);
  const countByObj = new Map<number, number>();
  const bboxByObj = new Map<number, [number, number, number, number]>();
  for (const r of registered) {
    countByObj.set(r.objectId, 0);
    bboxByObj.set(r.objectId, [width, height, -1, -1]);
  }

  let unknownObjectIdPixels = 0;
  for (let p = 0; p < totalPixels; p++) {
    const o = p * 4;
    const id = (objectIdRgba[o] << 16) | (objectIdRgba[o + 1] << 8) | objectIdRgba[o + 2];
    idMap[p] = id;

    const d16 = (linearDepthRgba[o] << 8) | linearDepthRgba[o + 1];
    const zView = near + (d16 / 65535) * (far - near);
    const x = p % width;
    const y = Math.floor(p / width);
    const ndcX = ((x + 0.5) / width) * 2 - 1;
    const ndcY = 1 - ((y + 0.5) / height) * 2;
    const xView = ndcX * heroCamera.tanHalfFovX * zView;
    const yView = ndcY * heroCamera.tanHalfFovY * zView;
    const wx = cpx + xView * rx + yView * ux + zView * fx;
    const wy = cpy + xView * ry + yView * uy + zView * fy;
    const wz = cpz + xView * rz + yView * uz + zView * fz;
    depthMeters[p] = Math.hypot(wx - cpx, wy - cpy, wz - cpz);

    const nx = (worldNormalRgba[o] / 255) * 2 - 1;
    const ny = (worldNormalRgba[o + 1] / 255) * 2 - 1;
    const nz = (worldNormalRgba[o + 2] / 255) * 2 - 1;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    normY[p] = ny / nLen;

    beaLinMap[p] = linearLumaFromSrgbBytes(
      clayHierarchyRgba[o],
      clayHierarchyRgba[o + 1],
      clayHierarchyRgba[o + 2],
    );
    beaSrgbLuma[p] =
      srgbLumaByte(
        clayHierarchyRgba[o],
        clayHierarchyRgba[o + 1],
        clayHierarchyRgba[o + 2],
      ) / 255;

    if (id === 0) continue;
    if (!regById.has(id) || id > maxId) {
      unknownObjectIdPixels++;
      continue;
    }
    countByObj.set(id, (countByObj.get(id) ?? 0) + 1);
    const bb = bboxByObj.get(id)!;
    if (x < bb[0]) bb[0] = x;
    if (y < bb[1]) bb[1] = y;
    if (x > bb[2]) bb[2] = x;
    if (y > bb[3]) bb[3] = y;
  }

  const faults: Fault[] = [];
  if (unknownObjectIdPixels > 0) {
    faults.push({
      stage: 'LENS',
      rule: 'OBJECT_ID_BLEED',
      status: 'FAIL',
      mesh: '<aov_object_id>',
      measured: unknownObjectIdPixels,
      expectedBand: [0, 0],
      physicalCause: `ObjectID AOV contains ${unknownObjectIdPixels} corrupted/anti-aliased pixels not mapping to any registered mesh ID.`,
      owner: 'LIGHT',
    });
  }

  const depthPlaneRes = evaluateDepthPlaneValueSeparation({
    width,
    height,
    profile,
    idMap,
    depthMeters,
    beautySrgbLuma: beaSrgbLuma,
  });
  const cavityRes = evaluateCavityAndUndereaveOcclusion({
    width,
    height,
    profile,
    regById,
    idMap,
    normY,
    beaLinMap,
  });
  faults.push(...depthPlaneRes.faults, ...cavityRes.faults);

  const objects: LensObjectAudit[] = registered.map((reg) => {
    const pixelCount = countByObj.get(reg.objectId) ?? 0;
    const screenSharePct = round3((pixelCount / totalPixels) * 100);
    const rawBb = bboxByObj.get(reg.objectId)!;
    return {
      objectId: reg.objectId,
      mesh: reg.mesh,
      material: reg.material,
      opticalClass: reg.opticalClass,
      pixelCount,
      screenSharePct,
      evaluatedOptics: false,
      bboxPx: pixelCount > 0 ? [rawBb[0], rawBb[1], rawBb[2], rawBb[3]] : undefined,
      worldPos: reg.worldPos,
    };
  });

  return {
    unknownObjectIdPixels,
    depthPlaneHierarchy: depthPlaneRes.audit,
    cavityOcclusion: cavityRes.audit,
    objects,
    faults,
  };
}
