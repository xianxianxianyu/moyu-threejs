import {
  isContactMode,
  type AttachmentKind,
  type ContactMode,
  type Fault,
  type LensCavityOcclusionAudit,
  type LensDepthBandStats,
  type LensDepthPlaneAudit,
  type LensProfile,
  type OpticalClass,
  type Vec3Tuple,
} from './types';

export interface BoundaryContinuityObjectInfo {
  readonly objectId: number;
  readonly mesh: string;
  readonly material: string;
  readonly opticalClass: OpticalClass;
  readonly isSolid: boolean;
  readonly attachment?: AttachmentKind;
  readonly contactMode?: ContactMode;
  readonly worldPos: Vec3Tuple;
}

export interface BoundaryContinuityObjectMetrics {
  readonly boundaryGrooveAlbedoRatio?: number;
  readonly boundaryGrooveChromaRatio?: number;
  readonly boundaryGrooveShadingRatio?: number;
  readonly boundaryOrganicDeltaEOklabP75?: number;
  readonly boundaryNearBouncePull?: number;
  readonly boundaryMidBouncePull?: number;
}

export interface BoundaryContinuityEvaluationResult {
  readonly metricsByObjectId: ReadonlyMap<number, BoundaryContinuityObjectMetrics>;
  readonly faults: readonly Fault[];
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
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

/**
 * Exact Björn Ottosson linear sRGB -> OKLab perceptual color transform.
 * Returns `[L, a, b]` where Euclidean distance `ΔE_oklab` measures uniform perceptual color delta.
 */
export function linearSrgbToOklab(r: number, g: number, b: number): readonly [number, number, number] {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(Math.max(0, l));
  const m_ = Math.cbrt(Math.max(0, m));
  const s_ = Math.cbrt(Math.max(0, s));

  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const okB = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  return [L, a, okB];
}

const ORGANIC_GROW_NAME_RE =
  /(?:grass|meadow|weed|moss|fern|reed|vine|ivy|bush|shrub|hedge|clover|flower|foliage|root|trunk|tree|bark|turf)/i;
const CLEAN_GASKET_NAME_RE =
  /(?:gasket|rubber|glass|window|chrome|steel|rail|stainless|psd_|screen_door|vending|car_|e233_|train|sign|lightbox|kiosk|post|handrail|flange|bin)/i;

/**
 * Resolve `contactMode` from explicit `mesh.userData.contactMode` or infer deterministically from
 * attachment and material/mesh semantics (`'organic-grow' | 'weathered-rest' | 'clean-gasket'`).
 */
export function inferContactMode(
  meshName: string,
  materialName: string,
  attachment: AttachmentKind,
  opticalClass: OpticalClass,
  explicit?: unknown,
): ContactMode {
  if (isContactMode(explicit)) {
    return explicit;
  }
  if (
    attachment === 'foliage-card' ||
    ORGANIC_GROW_NAME_RE.test(meshName) ||
    ORGANIC_GROW_NAME_RE.test(materialName)
  ) {
    return 'organic-grow';
  }
  if (
    opticalClass === 'metal' ||
    CLEAN_GASKET_NAME_RE.test(meshName) ||
    CLEAN_GASKET_NAME_RE.test(materialName)
  ) {
    return 'clean-gasket';
  }
  return 'weathered-rest';
}

/**
 * `Lens v4` — `BOUNDARY_COLOR_CONTINUITY`:
 * Samples perceptual OKLab `[-12px, +16px]` cross-boundary profiles along 2-Body `(ObjectID_A, Neighbor_ID_B)`
 * contact contours to enforce three physical continuity invariants:
 * 1. **No Achromatic Black Moat** (`MATERIAL` / `LIGHT`): rejects `[-3px, +3px]` seam grooves that crush unlit
 *    `albedo` (`< 0.35x` median object albedo) OR collapse beauty chroma/shading into a dead black moat.
 * 2. **Organic Root Color & Lighting Continuity** (`MATERIAL`, `contactMode === 'organic-grow'`): rejects unblended
 *    foliage/grass blades with `P75(ΔE_oklab_2px) > organicMaxDeltaEOklabP75` across physical support seams.
 * 3. **Monotonic `0cm`-Start Ground Bounce** (`LIGHT`, `weathered-rest` / `clean-gasket`): rejects `seamClear`
 *    `0-11cm` bounce suppression gaps where `[2px..6px]` has weaker ground-chroma pull than `[8px..16px]`.
 */
export function evaluateBoundaryColorContinuity(params: {
  readonly width: number;
  readonly height: number;
  readonly profile: LensProfile;
  readonly regById: ReadonlyMap<number, BoundaryContinuityObjectInfo>;
  readonly screenShareByObj: ReadonlyMap<number, number>;
  readonly bboxByObj: ReadonlyMap<number, readonly [number, number, number, number]>;
  readonly objectMedianAlbLinById: ReadonlyMap<number, number>;
  readonly idMap: Int32Array;
  readonly depthM: Float32Array;
  readonly normX: Float32Array;
  readonly normY: Float32Array;
  readonly normZ: Float32Array;
  readonly worldX: Float32Array;
  readonly worldY: Float32Array;
  readonly worldZ: Float32Array;
  readonly albLinMap: Float32Array;
  readonly beaLinMap: Float32Array;
  readonly beaRLinMap: Float32Array;
  readonly beaGLinMap: Float32Array;
  readonly beaBLinMap: Float32Array;
}): BoundaryContinuityEvaluationResult {
  const cfg = params.profile.boundaryColorContinuity;
  const metricsByObjectId = new Map<number, BoundaryContinuityObjectMetrics>();
  const faults: Fault[] = [];
  if (!cfg.enabled) {
    return { metricsByObjectId, faults };
  }

  const {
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
  } = params;

  const totalPixels = width * height;
  const okL = new Float32Array(totalPixels);
  const okA = new Float32Array(totalPixels);
  const okB = new Float32Array(totalPixels);
  for (let p = 0; p < totalPixels; p++) {
    if (idMap[p] <= 0) continue;
    const [L, a, b] = linearSrgbToOklab(beaRLinMap[p], beaGLinMap[p], beaBLinMap[p]);
    okL[p] = L;
    okA[p] = a;
    okB[p] = b;
  }

  const contactModeOf = (r: BoundaryContinuityObjectInfo): ContactMode =>
    inferContactMode(
      r.mesh,
      r.material,
      r.attachment ?? (r.isSolid ? 'rest' : 'foliage-card'),
      r.opticalClass,
      r.contactMode,
    );

  // Collectors per ObjectID_A
  const moatSamplesByObj = new Map<
    number,
    Array<{
      albRatio: number;
      chromaRatio: number;
      shoulderC: number;
      shadingRatio: number;
      grooveS: number;
    }>
  >();
  const organicDeltasByObj = new Map<number, number[]>();
  const bounceSamplesByObj = new Map<number, Array<{ pullNear: number; pullMid: number }>>();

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
  const DIRS_4: ReadonlyArray<readonly [number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  const CONTACT_DISK_OFFSETS: ReadonlyArray<readonly [number, number]> = (() => {
    const out: Array<readonly [number, number, number]> = [];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const r2 = dx * dx + dy * dy;
        if (r2 >= 2 && r2 <= 5) {
          out.push([dx, dy, r2]);
        }
      }
    }
    out.sort((a, b) => a[2] - b[2]);
    return out.map(([dx, dy]) => [dx, dy] as const);
  })();
  const SHOULDER_STEPS: readonly number[] = [8, 11, 14];
  const FLOOR_DIRS: ReadonlyArray<readonly [number, number]> = [
    [0, 1],
    [-1, 1],
    [1, 1],
  ];

  // === Pass 1: No Achromatic Black Moat along 2-Body solid-solid concave seams ===
  for (let y = 4; y < height - 4; y++) {
    for (let x = 4; x < width - 4; x++) {
      const p0 = y * width + x;
      const idA = idMap[p0];
      if (idA <= 0) continue;
      const rA = regById.get(idA);
      if (!rA || !rA.isSolid || rA.opticalClass === 'emissive' || rA.opticalClass === 'transmissive') {
        continue;
      }
      if ((screenShareByObj.get(idA) ?? 0) < profile.minScreenSharePct) continue;
      if (
        idMap[p0 - 1] !== idA ||
        idMap[p0 + 1] !== idA ||
        idMap[p0 - width] !== idA ||
        idMap[p0 + width] !== idA
      ) {
        continue;
      }

      const myDepth = depthM[p0];
      const mx = normX[p0];
      const my = normY[p0];
      const mz = normZ[p0];
      const wx = worldX[p0];
      const wy = worldY[p0];
      const wz = worldZ[p0];

      let contactDx = 0;
      let contactDy = 0;
      let touchesConcaveSolid = false;
      for (const [dx, dy] of CONTACT_DISK_OFFSETS) {
        const np = p0 + dy * width + dx;
        const idB = idMap[np];
        if (idB <= 0 || idB === idA) continue;
        const rB = regById.get(idB);
        if (!rB || !rB.isSolid || rB.opticalClass === 'emissive' || rB.opticalClass === 'transmissive') {
          continue;
        }
        if (Math.abs(depthM[np] - myDepth) > cfg.maxContactDepthDeltaM) continue;

        const nnx = normX[np];
        const nny = normY[np];
        const nnz = normZ[np];
        if (mx * nnx + my * nny + mz * nnz >= 0.82) continue;

        const vxW = worldX[np] - wx;
        const vyW = worldY[np] - wy;
        const vzW = worldZ[np] - wz;
        const intoA = vxW * mx + vyW * my + vzW * mz;
        const intoB = -(vxW * nnx + vyW * nny + vzW * nnz);
        if (intoA >= -0.008 && intoB >= -0.008 && intoA + intoB >= 0.004) {
          touchesConcaveSolid = true;
          contactDx = dx;
          contactDy = dy;
          break;
        }
      }
      if (!touchesConcaveSolid) continue;

      let shSumA = 0;
      let shSumB = 0;
      let shSumS = 0;
      let shCnt = 0;
      for (const [ux, uy] of DIRS_8) {
        for (const step of SHOULDER_STEPS) {
          const bx = x + ux * step;
          const by = y + uy * step;
          if (bx < 5 || bx >= width - 5 || by < 5 || by >= height - 5) continue;
          const bp = by * width + bx;
          if (idMap[bp] !== idA) continue;
          if (
            idMap[bp - 4] !== idA ||
            idMap[bp + 4] !== idA ||
            idMap[bp - 4 * width] !== idA ||
            idMap[bp + 4 * width] !== idA
          ) {
            continue;
          }
          if (normX[bp] * mx + normY[bp] * my + normZ[bp] * mz < 0.88) continue;
          if (Math.abs(depthM[bp] - myDepth) > 0.45) continue;

          shSumA += okA[bp];
          shSumB += okB[bp];
          shSumS += beaLinMap[bp] / Math.max(albLinMap[bp], 0.03);
          shCnt++;
        }
      }
      if (shCnt < 2) continue;

      const medObjAlb = Math.max(objectMedianAlbLinById.get(idA) ?? 0.03, 0.03);
      let minGrooveAlb = albLinMap[p0];
      let minGrooveC = Math.hypot(okA[p0], okB[p0]);
      let minGrooveS = beaLinMap[p0] / Math.max(albLinMap[p0], 0.03);

      // Also check 1px closer to the seam boundary (still strictly inside Object A)
      const stepInX = Math.sign(contactDx);
      const stepInY = Math.sign(contactDy);
      const pEdge = (y + stepInY) * width + (x + stepInX);
      if (
        idMap[pEdge] === idA &&
        Math.abs(depthM[pEdge] - myDepth) <= 0.15 &&
        normX[pEdge] * mx + normY[pEdge] * my + normZ[pEdge] * mz >= 0.72
      ) {
        const edgeAlb = albLinMap[pEdge];
        const edgeC = Math.hypot(okA[pEdge], okB[pEdge]);
        const edgeS = beaLinMap[pEdge] / Math.max(edgeAlb, 0.03);
        if (edgeAlb < minGrooveAlb) minGrooveAlb = edgeAlb;
        if (edgeC < minGrooveC) minGrooveC = edgeC;
        if (edgeS < minGrooveS) minGrooveS = edgeS;
      }

      const shoulderC = Math.hypot(shSumA / shCnt, shSumB / shCnt);
      const shoulderS = shSumS / shCnt;

      let list = moatSamplesByObj.get(idA);
      if (!list) {
        list = [];
        moatSamplesByObj.set(idA, list);
      }
      list.push({
        albRatio: minGrooveAlb / medObjAlb,
        chromaRatio: minGrooveC / Math.max(shoulderC, cfg.chromaShoulderFloor),
        shoulderC,
        shadingRatio: minGrooveS / Math.max(shoulderS, 0.05),
        grooveS: minGrooveS,
      });
    }
  }

  // === Pass 2: Organic Root Color & Lighting Continuity (`contactMode === 'organic-grow'`) ===
  for (let y = 4; y < height - 4; y++) {
    for (let x = 4; x < width - 4; x++) {
      const p0 = y * width + x;
      const idA = idMap[p0];
      if (idA <= 0) continue;
      const rA = regById.get(idA);
      if (!rA || rA.opticalClass === 'emissive' || rA.opticalClass === 'transmissive') continue;
      if (contactModeOf(rA) !== 'organic-grow') continue;

      for (const [dx, dy] of DIRS_4) {
        const pB1 = (y + dy) * width + (x + dx);
        const idB = idMap[pB1];
        if (idB <= 0 || idB === idA) continue;
        const rB = regById.get(idB);
        if (!rB || !rB.isSolid || rB.opticalClass === 'emissive' || rB.opticalClass === 'transmissive') {
          continue;
        }
        if (contactModeOf(rB) === 'organic-grow') continue;
        if (Math.abs(depthM[p0] - depthM[pB1]) > cfg.organicMaxContactDepthDeltaM) continue;

        // Target root-to-support boundary (ground/platform/planter upward face within root elevation band)
        const dyRoot = worldY[p0] - worldY[pB1];
        const isRootSupport =
          (normY[pB1] >= 0.35 || rB.attachment === 'ground') &&
          dyRoot >= -0.15 &&
          dyRoot <= 0.22;
        if (!isRootSupport) continue;

        const stepA = -dy * width - dx;
        const stepB = dy * width + dx;

        let la = 0;
        let aa = 0;
        let ba = 0;
        let cntA = 0;
        for (const k of [1, 2]) {
          const pk = p0 + k * stepA;
          if (idMap[pk] === idA && Math.abs(depthM[pk] - depthM[p0]) <= 0.22) {
            la += okL[pk];
            aa += okA[pk];
            ba += okB[pk];
            cntA++;
          }
        }
        if (cntA === 0) {
          la = okL[p0];
          aa = okA[p0];
          ba = okB[p0];
          cntA = 1;
        }

        let lb = 0;
        let ab = 0;
        let bb = 0;
        let cntB = 0;
        for (const k of [1, 2]) {
          const pk = pB1 + k * stepB;
          if (idMap[pk] === idB && Math.abs(depthM[pk] - depthM[pB1]) <= 0.22) {
            lb += okL[pk];
            ab += okA[pk];
            bb += okB[pk];
            cntB++;
          }
        }
        if (cntB === 0) {
          lb = okL[pB1];
          ab = okA[pB1];
          bb = okB[pB1];
          cntB = 1;
        }

        const dE = Math.hypot(la / cntA - lb / cntB, aa / cntA - ab / cntB, ba / cntA - bb / cntB);
        let dList = organicDeltasByObj.get(idA);
        if (!dList) {
          dList = [];
          organicDeltasByObj.set(idA, dList);
        }
        dList.push(dE);
        break;
      }
    }
  }

  // === Pass 3: Monotonic 0cm-Start Ground Bounce (`weathered-rest` / `clean-gasket`) ===
  if (cfg.monotonicBounceEnabled) {
    for (let y = 24; y < height - 8; y += 2) {
      for (let x = 8; x < width - 8; x++) {
        const p0 = y * width + x;
        const idA = idMap[p0];
        if (idA <= 0) continue;
        const rA = regById.get(idA);
        if (!rA || !rA.isSolid || rA.opticalClass === 'emissive' || rA.opticalClass === 'transmissive') {
          continue;
        }
        if ((screenShareByObj.get(idA) ?? 0) < profile.minScreenSharePct) continue;
        if (contactModeOf(rA) === 'organic-grow') continue;

        let uGa = 0;
        let uGb = 0;
        let foundFloor = false;

        for (const [fdx, fdy] of FLOOR_DIRS) {
          const nx = x + fdx;
          const ny = y + fdy;
          if (nx < 6 || nx >= width - 6 || ny >= height - 6) continue;
          const pB1 = ny * width + nx;
          const idB = idMap[pB1];
          if (idB <= 0 || idB === idA) continue;
          const rB = regById.get(idB);
          if (!rB || !rB.isSolid || rB.opticalClass === 'emissive' || rB.opticalClass === 'transmissive') {
            continue;
          }
          if (Math.abs(depthM[p0] - depthM[pB1]) > cfg.maxContactDepthDeltaM) continue;

          let gA = 0;
          let gB = 0;
          let gBea = 0;
          let gCnt = 0;
          for (let kb = 2; kb <= 6; kb++) {
            const fx = x + fdx * kb;
            const fy = y + fdy * kb;
            if (fx < 2 || fx >= width - 2 || fy >= height - 2) break;
            const pb = fy * width + fx;
            if (idMap[pb] !== idB) break;
            if (normY[pb] < 0.65 || Math.abs(depthM[pb] - depthM[pB1]) > 0.45) continue;
            gA += okA[pb];
            gB += okB[pb];
            gBea += beaLinMap[pb];
            gCnt++;
          }
          if (gCnt < 2) continue;
          gA /= gCnt;
          gB /= gCnt;
          gBea /= gCnt;
          const gChroma = Math.hypot(gA, gB);
          if (gChroma < 0.008 || gBea < 0.08) continue;

          uGa = gA / gChroma;
          uGb = gB / gChroma;
          foundFloor = true;
          break;
        }
        if (!foundFloor) continue;

        // Check upward wall continuity (k = 2..16), tolerating 2-3px bottom bevel chamfers
        const pRefA = (y - 10) * width + x;
        if (idMap[pRefA] !== idA || Math.abs(normY[pRefA]) > 0.45) continue;
        let cleanWall = true;
        for (let k = 2; k <= 16; k++) {
          const pa = (y - k) * width + x;
          if (idMap[pa] !== idA) {
            cleanWall = false;
            break;
          }
          if (
            k >= 4 &&
            (normX[pa] * normX[pRefA] + normY[pa] * normY[pRefA] + normZ[pa] * normZ[pRefA] < 0.65 ||
              Math.abs(depthM[pa] - depthM[pRefA]) > 0.55)
          ) {
            cleanWall = false;
            break;
          }
        }
        if (!cleanWall) continue;

        const farKs: number[] = [];
        for (let k = 19; k <= 24; k++) {
          if (y - k < 2) break;
          const pa = (y - k) * width + x;
          if (idMap[pa] !== idA) break;
          if (
            normX[pa] * normX[pRefA] + normY[pa] * normY[pRefA] + normZ[pa] * normZ[pRefA] < 0.65 ||
            Math.abs(depthM[pa] - depthM[pRefA]) > 0.55
          ) {
            break;
          }
          farKs.push(k);
        }
        const refKs =
          farKs.length >= 3
            ? farKs
            : [18, 19, 20, 21, 22].filter((k) => y - k >= 2 && idMap[(y - k) * width + x] === idA);
        if (refKs.length < 3) continue;

        let farA = 0;
        let farB = 0;
        for (const k of refKs) {
          const pa = (y - k) * width + x;
          farA += okA[pa];
          farB += okB[pa];
        }
        farA /= refKs.length;
        farB /= refKs.length;

        let nearA = 0;
        let nearB = 0;
        for (let k = 2; k <= 6; k++) {
          const pa = (y - k) * width + x;
          nearA += okA[pa];
          nearB += okB[pa];
        }
        nearA /= 5;
        nearB /= 5;

        let midA = 0;
        let midB = 0;
        for (let k = 8; k <= 16; k++) {
          const pa = (y - k) * width + x;
          midA += okA[pa];
          midB += okB[pa];
        }
        midA /= 9;
        midB /= 9;

        const pullNear = (nearA - farA) * uGa + (nearB - farB) * uGb;
        const pullMid = (midA - farA) * uGa + (midB - farB) * uGb;

        let bList = bounceSamplesByObj.get(idA);
        if (!bList) {
          bList = [];
          bounceSamplesByObj.set(idA, bList);
        }
        bList.push({ pullNear, pullMid });
      }
    }
  }

  // === Aggregate Per-ObjectID Results & Emit BOUNDARY_COLOR_CONTINUITY Faults ===
  for (const [objId, reg] of regById.entries()) {
    const sharePct = screenShareByObj.get(objId) ?? 0;
    const rawBb = bboxByObj.get(objId);
    const bboxPx =
      rawBb && rawBb[2] >= rawBb[0] && rawBb[3] >= rawBb[1]
        ? ([rawBb[0], rawBb[1], rawBb[2], rawBb[3]] as const)
        : undefined;

    let boundaryGrooveAlbedoRatio: number | undefined;
    let boundaryGrooveChromaRatio: number | undefined;
    let boundaryGrooveShadingRatio: number | undefined;
    let boundaryOrganicDeltaEOklabP75: number | undefined;
    let boundaryNearBouncePull: number | undefined;
    let boundaryMidBouncePull: number | undefined;

    // 1. No Achromatic Black Moat
    const moatList = moatSamplesByObj.get(objId);
    if (moatList && moatList.length >= 16) {
      const medAlbRatio = round3(quantile(Float64Array.from(moatList.map((s) => s.albRatio)).sort(), 0.5));
      const medChromaRatio = round3(
        quantile(Float64Array.from(moatList.map((s) => s.chromaRatio)).sort(), 0.5),
      );
      const medShoulderC = round3(
        quantile(Float64Array.from(moatList.map((s) => s.shoulderC)).sort(), 0.5),
      );
      const medShadingRatio = round3(
        quantile(Float64Array.from(moatList.map((s) => s.shadingRatio)).sort(), 0.5),
      );
      const medGrooveS = round3(quantile(Float64Array.from(moatList.map((s) => s.grooveS)).sort(), 0.5));

      boundaryGrooveAlbedoRatio = medAlbRatio;
      boundaryGrooveChromaRatio = medChromaRatio;
      boundaryGrooveShadingRatio = medShadingRatio;

      const localizedSunlitMoat =
        medShadingRatio < cfg.minGrooveShadingRatio && medGrooveS < 0.1;
      const dielectricBlackMoat =
        reg.opticalClass !== 'metal' &&
        ((medShoulderC >= cfg.chromaShoulderFloor &&
          medChromaRatio < cfg.minGrooveChromaRatio &&
          medShadingRatio < 0.55) ||
          localizedSunlitMoat);
      const metalBlackMoat =
        reg.opticalClass === 'metal' &&
        medShoulderC >= cfg.chromaShoulderFloor &&
        medChromaRatio < cfg.minGrooveChromaRatio &&
        medShadingRatio < 0.24 &&
        medGrooveS < 0.05;

      if (medAlbRatio < cfg.minGrooveAlbedoRatio) {
        faults.push({
          stage: 'LENS',
          rule: 'BOUNDARY_COLOR_CONTINUITY',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct: sharePct,
          measured: {
            boundaryGrooveAlbedoRatio: medAlbRatio,
            boundaryGrooveChromaRatio: medChromaRatio,
            boundaryGrooveShadingRatio: medShadingRatio,
          },
          expectedBand: `grooveAlbedoRatio >= ${cfg.minGrooveAlbedoRatio}`,
          bboxPx,
          physicalCause:
            `Object "${reg.mesh}" (${sharePct}% screen share) crushes unlit seam albedo within [-3px, +3px] contact grooves ` +
            `(${medAlbRatio}x median albedo < ${cfg.minGrooveAlbedoRatio}x — illegal colorNode seam darkening hack); ` +
            'keep unlit albedo physical and model contact AO as colored indirect occlusion instead of a black moat.',
          owner: 'MATERIAL',
        });
      } else if (dielectricBlackMoat || metalBlackMoat) {
        faults.push({
          stage: 'LENS',
          rule: 'BOUNDARY_COLOR_CONTINUITY',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct: sharePct,
          measured: {
            boundaryGrooveChromaRatio: medChromaRatio,
            shoulderChroma: medShoulderC,
            boundaryGrooveShadingRatio: medShadingRatio,
            grooveShading: medGrooveS,
          },
          expectedBand: `grooveChromaRatio >= ${cfg.minGrooveChromaRatio} & grooveShadingRatio >= ${cfg.minGrooveShadingRatio}`,
          bboxPx,
          physicalCause:
            `Object "${reg.mesh}" (${sharePct}% screen share) collapses [-3px, +3px] contact seams into an achromatic black moat ` +
            `(C_groove/C_shoulder=${medChromaRatio}, grooveShadingRatio=${medShadingRatio}, grooveS=${medGrooveS}); ` +
            'remove aggressive colorNode/directCreviceShade black crush and preserve colored inter-reflection inside contact grooves.',
          owner: 'LIGHT',
        });
      }
    }

    // 2. Organic Root Color & Lighting Continuity
    const orgList = organicDeltasByObj.get(objId);
    if (orgList && orgList.length >= 16) {
      const p75 = round3(quantile(Float64Array.from(orgList).sort(), 0.75));
      boundaryOrganicDeltaEOklabP75 = p75;
      if (p75 > cfg.organicMaxDeltaEOklabP75) {
        faults.push({
          stage: 'LENS',
          rule: 'BOUNDARY_COLOR_CONTINUITY',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct: sharePct,
          measured: {
            boundaryOrganicDeltaEOklabP75: p75,
            boundarySamples: orgList.length,
          },
          expectedBand: `P75(dE_oklab_2px) <= ${cfg.organicMaxDeltaEOklabP75}`,
          bboxPx,
          physicalCause:
            `Organic-grow object "${reg.mesh}" (${sharePct}% screen share) exhibits an unblended perceptual color/lighting jump at its support root ` +
            `(P75 ΔE_oklab_2px=${p75} > ${cfg.organicMaxDeltaEOklabP75}); blend foliage root albedo and lighting into the underlying support/soil RVT at the base.`,
          owner: 'MATERIAL',
        });
      }
    }

    // 3. Monotonic 0cm-Start Ground Bounce
    const bList = bounceSamplesByObj.get(objId);
    if (bList && bList.length >= 10) {
      const medNear = round3(quantile(Float64Array.from(bList.map((s) => s.pullNear)).sort(), 0.5));
      const medMid = round3(quantile(Float64Array.from(bList.map((s) => s.pullMid)).sort(), 0.5));
      boundaryNearBouncePull = medNear;
      boundaryMidBouncePull = medMid;

      if (
        medMid >= cfg.minActiveBouncePull &&
        medNear < medMid * cfg.minNearOverMidBounceRatio &&
        medMid - medNear >= cfg.minBounceDeficit
      ) {
        faults.push({
          stage: 'LENS',
          rule: 'BOUNDARY_COLOR_CONTINUITY',
          status: 'FAIL',
          mesh: reg.mesh,
          material: reg.material,
          worldPos: reg.worldPos,
          screenSharePct: sharePct,
          measured: {
            boundaryNearBouncePull: medNear,
            boundaryMidBouncePull: medMid,
            nearOverMidRatio: round3(medNear / Math.max(medMid, 1e-4)),
          },
          expectedBand: `pull[2..6px] >= ${cfg.minNearOverMidBounceRatio} * pull[8..16px] (monotonic 0cm bounce)`,
          bboxPx,
          physicalCause:
            `Object "${reg.mesh}" (${sharePct}% screen share) has a non-monotonic ground-bounce gap right above floor contact ` +
            `(pull[2..6px]=${medNear} < ${cfg.minNearOverMidBounceRatio}*pull[8..16px]=${medMid} — seamClear 0-11cm suppression hole); ` +
            'start physical floor radiometric bounce monotonically at 0cm without gating out the near-seam band.',
          owner: 'LIGHT',
        });
      }
    }

    if (
      boundaryGrooveAlbedoRatio !== undefined ||
      boundaryOrganicDeltaEOklabP75 !== undefined ||
      boundaryNearBouncePull !== undefined
    ) {
      metricsByObjectId.set(objId, {
        boundaryGrooveAlbedoRatio,
        boundaryGrooveChromaRatio,
        boundaryGrooveShadingRatio,
        boundaryOrganicDeltaEOklabP75,
        boundaryNearBouncePull,
        boundaryMidBouncePull,
      });
    }
  }

  return { metricsByObjectId, faults };
}

function srgbLumaNormFromLinear(r: number, g: number, b: number): number {
  const linToSrgb = (v: number): number => {
    const c = Math.max(0, Math.min(1, v));
    return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  };
  return 0.2126 * linToSrgb(r) + 0.7152 * linToSrgb(g) + 0.0722 * linToSrgb(b);
}

/**
 * `Lens v5` — `DEPTH_PLANE_VALUE_SEPARATION` (`Fault.owner: 'LIGHT'`):
 * Partitions non-sky pixels (`objectId > 0`) by world camera distance into Near (`< nearMaxM`),
 * Mid/Hero (`[nearMaxM, midMaxM]`), and Far (`> midMaxM`) bands. Active whenever `>= 2` bands
 * each hold `>= minBandPixelShare` (default `4%`) of frame pixels. Asserts non-collapsed value or
 * contrast hierarchy across active depth planes.
 */
export function evaluateDepthPlaneValueSeparation(params: {
  readonly width: number;
  readonly height: number;
  readonly profile: LensProfile;
  readonly idMap: Int32Array;
  readonly depthMeters: Float32Array;
  readonly beautySrgbLuma: Float32Array;
}): { readonly audit: LensDepthPlaneAudit; readonly faults: readonly Fault[] } {
  const cfg = params.profile.depthPlaneSeparation;
  const { width, height, idMap, depthMeters, beautySrgbLuma } = params;
  const totalPixels = width * height;
  const bandCode = new Int8Array(totalPixels);
  bandCode.fill(-1);

  const buckets: number[][] = [[], [], []];
  for (let p = 0; p < totalPixels; p++) {
    if (idMap[p] <= 0) continue;
    const d = depthMeters[p];
    const b = d < cfg.nearMaxM ? 0 : d <= cfg.midMaxM ? 1 : 2;
    bandCode[p] = b;
    buckets[b].push(p);
  }

  const gradSums = [0, 0, 0];
  const gradCnts = [0, 0, 0];
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      const b = bandCode[p];
      if (b < 0) continue;
      if (
        bandCode[p - 1] !== b ||
        bandCode[p + 1] !== b ||
        bandCode[p - width] !== b ||
        bandCode[p + width] !== b
      ) {
        continue;
      }
      const gx = beautySrgbLuma[p + 1] - beautySrgbLuma[p - 1];
      const gy = beautySrgbLuma[p + width] - beautySrgbLuma[p - width];
      gradSums[b] += 0.5 * Math.hypot(gx, gy);
      gradCnts[b]++;
    }
  }

  const names: readonly ['near', 'mid', 'far'] = ['near', 'mid', 'far'];
  const bands: LensDepthBandStats[] = [];
  for (let b = 0; b < 3; b++) {
    const px = buckets[b];
    const share = px.length / Math.max(1, totalPixels);
    let medianLuma = 0;
    let lumaIqr = 0;
    if (px.length > 0) {
      const step = Math.max(1, Math.floor(px.length / 8192));
      const vals: number[] = [];
      for (let i = 0; i < px.length; i += step) {
        vals.push(beautySrgbLuma[px[i]]);
      }
      const sorted = Float64Array.from(vals).sort();
      medianLuma = round3(quantile(sorted, 0.5));
      lumaIqr = round3(quantile(sorted, 0.75) - quantile(sorted, 0.25));
    }
    bands.push({
      band: names[b],
      pixelCount: px.length,
      screenSharePct: round3(share * 100),
      medianLuma,
      lumaIqr,
      meanGrad: gradCnts[b] > 0 ? round3(gradSums[b] / gradCnts[b]) : 0,
      active: share >= cfg.minBandPixelShare,
    });
  }

  const activeBands = bands.filter((b) => b.active);
  if (!cfg.enabled || activeBands.length < 2) {
    return {
      audit: {
        activeBandCount: activeBands.length,
        bands,
        bandLumaSpread: 0,
        contrastDecayRatio: 1,
        evaluated: false,
        pass: true,
      },
      faults: [],
    };
  }

  let minMed = Infinity;
  let maxMed = -Infinity;
  for (const b of activeBands) {
    if (b.medianLuma < minMed) minMed = b.medianLuma;
    if (b.medianLuma > maxMed) maxMed = b.medianLuma;
  }
  const bandLumaSpread = round3(maxMed - minMed);

  // Measure contrast separation (both IQR and mean gradient) between nearest and farthest active depth bands
  const nearest = activeBands[0];
  const farthest = activeBands[activeBands.length - 1];
  const maxIqr = Math.max(nearest.lumaIqr, farthest.lumaIqr);
  const minIqr = Math.min(nearest.lumaIqr, farthest.lumaIqr);
  const iqrRatio =
    maxIqr >= cfg.minReferenceContrast
      ? maxIqr / Math.max(minIqr, 0.008)
      : 1;
  const maxGrad = Math.max(nearest.meanGrad, farthest.meanGrad);
  const minGrad = Math.min(nearest.meanGrad, farthest.meanGrad);
  const gradRatio =
    maxGrad >= 0.006
      ? maxGrad / Math.max(minGrad, 0.002)
      : 1;
  const contrastDecayRatio = round3(Math.max(iqrRatio, gradRatio));

  const pass =
    bandLumaSpread >= cfg.minBandLumaSpread ||
    contrastDecayRatio >= cfg.minContrastDecay;

  const faults: Fault[] = [];
  if (!pass) {
    const bandSummary = activeBands
      .map((b) => `${b.band}(med=${b.medianLuma},iqr=${b.lumaIqr},${b.screenSharePct}%)`)
      .join(', ');
    faults.push({
      stage: 'LENS',
      rule: 'DEPTH_PLANE_VALUE_SEPARATION',
      status: 'FAIL',
      mesh: '<depth_planes>',
      measured: {
        bandLumaSpread,
        contrastDecayRatio,
        activeBandCount: activeBands.length,
        nearMedianLuma: bands[0].medianLuma,
        midMedianLuma: bands[1].medianLuma,
        farMedianLuma: bands[2].medianLuma,
      },
      expectedBand: `bandLumaSpread >= ${cfg.minBandLumaSpread} OR contrastDecayRatio >= ${cfg.minContrastDecay}`,
      physicalCause:
        `Collapsed depth-plane value & contrast hierarchy across active bands [${bandSummary}] ` +
        `(lumaSpread=${bandLumaSpread} < ${cfg.minBandLumaSpread} AND contrastDecay=${contrastDecayRatio} < ${cfg.minContrastDecay}); ` +
        'add Cloud-Gobo foreground-shadow vs hero-spotlight grouping, height-stratified mist, and aerial perspective.',
      owner: 'LIGHT',
    });
  }

  return {
    audit: {
      activeBandCount: activeBands.length,
      bands,
      bandLumaSpread,
      contrastDecayRatio,
      evaluated: true,
      pass,
    },
    faults,
  };
}

/**
 * `Lens v5` — `CAVITY_AND_UNDEREAVE_OCCLUSION` (`Fault.owner: 'LIGHT'`):
 * Compares downward-facing ceiling/vault/under-eave pixels (`worldNormal.y <= ceilingNormalYMax`, `>= 0.3%` share)
 * against exterior facade pixels (`worldNormal.y >= facadeNormalYMin`, `>= 1.0%` share) on solid non-emissive surfaces.
 */
export function evaluateCavityAndUndereaveOcclusion(params: {
  readonly width: number;
  readonly height: number;
  readonly profile: LensProfile;
  readonly regById: ReadonlyMap<number, BoundaryContinuityObjectInfo>;
  readonly idMap: Int32Array;
  readonly normY: Float32Array;
  readonly beaLinMap: Float32Array;
}): { readonly audit: LensCavityOcclusionAudit; readonly faults: readonly Fault[] } {
  const cfg = params.profile.cavityOcclusion;
  const { width, height, regById, idMap, normY, beaLinMap } = params;
  const totalPixels = width * height;

  const ceilVals: number[] = [];
  const facadeVals: number[] = [];
  const ceilCountById = new Map<number, number>();

  for (let p = 0; p < totalPixels; p++) {
    const id = idMap[p];
    if (id <= 0) continue;
    const reg = regById.get(id);
    if (!reg || !reg.isSolid || reg.opticalClass === 'emissive' || reg.opticalClass === 'transmissive') {
      continue;
    }
    const ny = normY[p];
    if (ny <= cfg.ceilingNormalYMax) {
      ceilVals.push(beaLinMap[p]);
      ceilCountById.set(id, (ceilCountById.get(id) ?? 0) + 1);
    } else if (ny >= cfg.facadeNormalYMin) {
      facadeVals.push(beaLinMap[p]);
    }
  }

  let dominantCeilingId = 0;
  let dominantCeilingCount = 0;
  for (const [id, cnt] of ceilCountById.entries()) {
    if (cnt > dominantCeilingCount) {
      dominantCeilingCount = cnt;
      dominantCeilingId = id;
    }
  }
  const dominantCeilingMesh = dominantCeilingId > 0 ? (regById.get(dominantCeilingId)?.mesh ?? null) : null;
  const ceilingShare = ceilVals.length / Math.max(1, totalPixels);
  const facadeShare = facadeVals.length / Math.max(1, totalPixels);

  const sampleQuantileMed = (vals: readonly number[]): number => {
    if (vals.length === 0) return 0;
    const step = Math.max(1, Math.floor(vals.length / 8192));
    const sub: number[] = [];
    for (let i = 0; i < vals.length; i += step) sub.push(vals[i]);
    return round3(quantile(Float64Array.from(sub).sort(), 0.5));
  };

  const ceilingMedianLuma = sampleQuantileMed(ceilVals);
  const facadeMedianLuma = sampleQuantileMed(facadeVals);
  const ceilingToFacadeRatio =
    facadeMedianLuma > 1e-4 ? round3(ceilingMedianLuma / facadeMedianLuma) : 0;

  const evaluated =
    cfg.enabled &&
    ceilingShare >= cfg.minCeilingPixelShare &&
    facadeShare >= cfg.minFacadePixelShare &&
    facadeMedianLuma > 1e-4;

  const pass = !evaluated || ceilingMedianLuma <= cfg.maxCeilingToFacadeRatio * facadeMedianLuma;

  const faults: Fault[] = [];
  if (evaluated && !pass) {
    const domReg = dominantCeilingId > 0 ? regById.get(dominantCeilingId) : undefined;
    faults.push({
      stage: 'LENS',
      rule: 'CAVITY_AND_UNDEREAVE_OCCLUSION',
      status: 'FAIL',
      mesh: dominantCeilingMesh ?? '<cavity_undereave>',
      material: domReg?.material,
      worldPos: domReg?.worldPos,
      screenSharePct: round3(ceilingShare * 100),
      measured: {
        ceilingMedianLuma,
        facadeMedianLuma,
        ceilingToFacadeRatio,
        ceilingSharePct: round3(ceilingShare * 100),
        facadeSharePct: round3(facadeShare * 100),
      },
      expectedBand: `ceilingMedianLuma <= ${cfg.maxCeilingToFacadeRatio} * facadeMedianLuma`,
      physicalCause:
        `Unoccluded downward-facing ceiling/vault/under-eave surface led by "${dominantCeilingMesh ?? '<cavity_undereave>'}" ` +
        `glows at ${ceilingToFacadeRatio}x exterior facade luminance (${ceilingMedianLuma} vs ${facadeMedianLuma} > ${cfg.maxCeilingToFacadeRatio}x); ` +
        'attenuate overhead sky/hemisphere ambient inside archways, canopies, and eaves via WorldCouplingField / aoNode.',
      owner: 'LIGHT',
    });
  }

  return {
    audit: {
      ceilingPixels: ceilVals.length,
      ceilingSharePct: round3(ceilingShare * 100),
      facadePixels: facadeVals.length,
      facadeSharePct: round3(facadeShare * 100),
      ceilingMedianLuma,
      facadeMedianLuma,
      ceilingToFacadeRatio,
      dominantCeilingMesh,
      evaluated,
      pass,
    },
    faults,
  };
}

export interface MultiScaleDetailObjectMetrics {
  readonly medianDepthM: number;
  readonly detailHfRms: number;
  readonly detailHfRmsBeauty: number;
  readonly detailHfRmsAlbedo: number;
  readonly periodicAutocorrPeak: number;
  readonly periodicAutocorrLagPx: number;
}

/**
 * Compute normalized 1D detrended autocorrelation peak at lags `[lagMin, lagMax]` across
 * contiguous horizontal or vertical runs extracted from an eroded `ObjectID` mask.
 * Linearly detrends each run to prevent smooth weathering/lighting gradients from inflating peaks,
 * and requires local peak prominence over `[3..L-2]` so monotonically decaying low-freq noise never triggers.
 */
function computePeriodicAutocorr1D(params: {
  readonly field: Float32Array;
  readonly mask: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly axis: 'row' | 'col';
  readonly lagMin: number;
  readonly lagMax: number;
  readonly minSignalRms: number;
  readonly minProminence: number;
}): { readonly peak: number; readonly lagPx: number } {
  const { field, mask, width, height, axis, lagMin, lagMax, minSignalRms, minProminence } = params;
  const minRunLen = lagMax + 8;

  const num = new Float64Array(lagMax + 1);
  const den0 = new Float64Array(lagMax + 1);
  const denL = new Float64Array(lagMax + 1);
  const cnt = new Int32Array(lagMax + 1);
  const runPeaks: number[] = [];
  const runPeakLags: number[] = [];
  const rRun = new Float64Array(lagMax + 1);
  let totalSq = 0;
  let totalSamples = 0;

  const findBestProminentPeak = (
    rArr: Float64Array,
    checkCount: (lag: number) => boolean,
  ): { peak: number; lagPx: number } => {
    let bestPeak = 0;
    let bestLag = 0;
    const startL = Math.max(4, lagMin);
    const endL = Math.min(lagMax - 1, lagMax);
    for (let lag = startL; lag <= endL; lag++) {
      if (!checkCount(lag)) continue;
      const val = rArr[lag];
      if (val <= 0 || val < rArr[lag - 1] || val < rArr[lag + 1]) continue;
      let minValley = Infinity;
      for (let k = 2; k <= lag - 2; k++) {
        if (rArr[k] < minValley) minValley = rArr[k];
      }
      if (minValley === Infinity || val - minValley < minProminence) continue;
      if (val > bestPeak) {
        bestPeak = val;
        bestLag = lag;
      }
    }
    return { peak: bestPeak, lagPx: bestLag };
  };

  const processRun = (vals: Float64Array, len: number): void => {
    if (len < minRunLen) return;
    // Linear detrend: u[i] = vals[i] - (a + b * i)
    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < len; i++) {
      sumX += i;
      sumY += vals[i];
    }
    const meanX = sumX / len;
    const meanY = sumY / len;
    let sXX = 0;
    let sXY = 0;
    for (let i = 0; i < len; i++) {
      const dx = i - meanX;
      sXX += dx * dx;
      sXY += dx * (vals[i] - meanY);
    }
    const slope = sXX > 1e-6 ? sXY / sXX : 0;
    const det = new Float64Array(len);
    let runSq = 0;
    for (let i = 0; i < len; i++) {
      const u = vals[i] - (meanY + slope * (i - meanX));
      det[i] = u;
      runSq += u * u;
      totalSq += u * u;
      totalSamples++;
    }

    const runRms = Math.sqrt(runSq / len);
    for (let lag = 1; lag <= lagMax; lag++) {
      const end = len - lag;
      let nSum = 0;
      let d0 = 0;
      let dL = 0;
      for (let i = 0; i < end; i++) {
        const a = det[i];
        const b = det[i + lag];
        nSum += a * b;
        d0 += a * a;
        dL += b * b;
      }
      num[lag] += nSum;
      den0[lag] += d0;
      denL[lag] += dL;
      cnt[lag] += end;
      const denom = Math.sqrt(d0 * dL);
      rRun[lag] = denom > 1e-12 ? nSum / denom : 0;
    }

    // Per-run periodic peak resists perspective-foreshortening lag drift across oblique walls
    if (runRms >= minSignalRms) {
      const rp = findBestProminentPeak(rRun, (lag) => len - lag >= 8);
      runPeaks.push(rp.peak);
      if (rp.peak > 0) runPeakLags.push(rp.lagPx);
    }
  };

  if (axis === 'row') {
    const runBuf = new Float64Array(width);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let len = 0;
      for (let x = 0; x < width; x++) {
        const p = row + x;
        if (mask[p] === 1) {
          runBuf[len++] = field[p];
        } else {
          if (len >= minRunLen) processRun(runBuf, len);
          len = 0;
        }
      }
      if (len >= minRunLen) processRun(runBuf, len);
    }
  } else {
    const runBuf = new Float64Array(height);
    for (let x = 0; x < width; x++) {
      let len = 0;
      for (let y = 0; y < height; y++) {
        const p = y * width + x;
        if (mask[p] === 1) {
          runBuf[len++] = field[p];
        } else {
          if (len >= minRunLen) processRun(runBuf, len);
          len = 0;
        }
      }
      if (len >= minRunLen) processRun(runBuf, len);
    }
  }

  if (totalSamples < 256 || Math.sqrt(totalSq / totalSamples) < minSignalRms) {
    return { peak: 0, lagPx: 0 };
  }

  const r = new Float64Array(lagMax + 1);
  for (let lag = 1; lag <= lagMax; lag++) {
    const denom = Math.sqrt(den0[lag] * denL[lag]);
    r[lag] = cnt[lag] >= 256 && denom > 1e-12 ? num[lag] / denom : 0;
  }

  const pooled = findBestProminentPeak(r, (lag) => cnt[lag] >= 256);
  let medRunPeak = 0;
  let medRunLag = 0;
  if (runPeaks.length >= 8) {
    medRunPeak = quantile(Float64Array.from(runPeaks).sort(), 0.5);
    if (runPeakLags.length > 0) {
      medRunLag = Math.round(quantile(Float64Array.from(runPeakLags).sort(), 0.5));
    }
  }

  if (medRunPeak > pooled.peak) {
    return { peak: round3(medRunPeak), lagPx: medRunLag };
  }
  return { peak: round3(pooled.peak), lagPx: pooled.lagPx };
}

/**
 * `Lens v5` — `MULTI_SCALE_DETAIL_SPECTRUM` (`Fault.owner: 'MATERIAL'`):
 * On near/mid-field rough dielectric `ObjectID`s (`screenShare >= 1.5%`, `roughnessMedian >= 0.48`,
 * `medianDepthM <= 35m`), erodes the `ObjectID` mask inward by `erodePx` (3px) and checks:
 * 1. **2-Scale Laplacian HF RMS (`1px` & `2px`)** (90%-trimmed RMS so geometric bevel edges cannot mask plastic).
 * 2. **Normalized 1D row/col detrended periodic autocorrelation peak (`lags 12..48px`)** on linear albedo and roughness.
 * Disabled when `profile.multiScaleDetailSpectrum === null` (e.g. `anime.json`).
 */
export function evaluateMultiScaleDetailSpectrum(params: {
  readonly width: number;
  readonly height: number;
  readonly profile: LensProfile;
  readonly idMap: Int32Array;
  readonly depthMeters: Float32Array;
  readonly albLinMap: Float32Array;
  readonly beaLinMap: Float32Array;
  readonly roughMap: Float32Array;
  readonly candidates: ReadonlyArray<{
    readonly info: BoundaryContinuityObjectInfo;
    readonly screenSharePct: number;
    readonly roughnessMedian: number;
    readonly medianDepthM: number;
    readonly bboxPx?: readonly [number, number, number, number];
  }>;
}): {
  readonly metricsByObjectId: ReadonlyMap<number, MultiScaleDetailObjectMetrics>;
  readonly faults: readonly Fault[];
} {
  const cfg = params.profile.multiScaleDetailSpectrum;
  const metricsByObjectId = new Map<number, MultiScaleDetailObjectMetrics>();
  const faults: Fault[] = [];
  if (!cfg || !cfg.enabled) {
    return { metricsByObjectId, faults };
  }

  const { width, height, idMap, depthMeters, albLinMap, beaLinMap, roughMap, candidates } = params;
  const minSharePct = cfg.minScreenShare * 100;
  const erodeR = Math.max(1, Math.round(cfg.erodePx));
  const lagMin = Math.max(4, Math.round(cfg.periodicLagRangePx[0]));
  const lagMax = Math.max(lagMin + 2, Math.round(cfg.periodicLagRangePx[1]));

  const erodedMask = new Uint8Array(width * height);

  for (const cand of candidates) {
    const { info, screenSharePct, roughnessMedian, medianDepthM, bboxPx } = cand;
    if (!info.isSolid || info.opticalClass !== 'dielectric') continue;
    if (screenSharePct < minSharePct) continue;
    if (roughnessMedian < cfg.minRoughnessMedian) continue;
    if (medianDepthM > cfg.maxMedianDepthM) continue;
    if (!bboxPx) continue;

    const [bxMin, byMin, bxMax, byMax] = bboxPx;
    const x0 = Math.max(erodeR, bxMin);
    const y0 = Math.max(erodeR, byMin);
    const x1 = Math.min(width - 1 - erodeR, bxMax);
    const y1 = Math.min(height - 1 - erodeR, byMax);
    if (x1 - x0 < 16 || y1 - y0 < 16) continue;

    // Build exact inward-eroded ObjectID mask within bboxPx
    const id = info.objectId;
    const erodedCoords: number[] = [];
    for (let y = y0; y <= y1; y++) {
      const row = y * width;
      for (let x = x0; x <= x1; x++) {
        const p = row + x;
        if (idMap[p] !== id) continue;
        let inside = true;
        for (let dy = -erodeR; dy <= erodeR && inside; dy++) {
          const nRow = (y + dy) * width;
          for (let dx = -erodeR; dx <= erodeR; dx++) {
            if (idMap[nRow + x + dx] !== id) {
              inside = false;
              break;
            }
          }
        }
        if (inside) {
          erodedMask[p] = 1;
          erodedCoords.push(p);
        }
      }
    }

    if (erodedCoords.length < 256) {
      for (const p of erodedCoords) erodedMask[p] = 0;
      continue;
    }

    // 1. 2-Scale Laplacian HF RMS (`1px` & `2px`) on eroded interior depth-continuous pixels
    const e2Bea: number[] = [];
    const e2Alb: number[] = [];
    for (const p of erodedCoords) {
      const x = p % width;
      const y = (p - x) / width;
      if (x < 2 || x >= width - 2 || y < 2 || y >= height - 2) continue;
      if (
        erodedMask[p - 1] !== 1 ||
        erodedMask[p + 1] !== 1 ||
        erodedMask[p - width] !== 1 ||
        erodedMask[p + width] !== 1 ||
        erodedMask[p - 2] !== 1 ||
        erodedMask[p + 2] !== 1 ||
        erodedMask[p - 2 * width] !== 1 ||
        erodedMask[p + 2 * width] !== 1
      ) {
        continue;
      }
      const dAvg1 = 0.25 * (depthMeters[p - 1] + depthMeters[p + 1] + depthMeters[p - width] + depthMeters[p + width]);
      if (Math.abs(depthMeters[p] - dAvg1) > 0.12) continue;

      const bL1 = beaLinMap[p] - 0.25 * (beaLinMap[p - 1] + beaLinMap[p + 1] + beaLinMap[p - width] + beaLinMap[p + width]);
      const bL2 = beaLinMap[p] - 0.25 * (beaLinMap[p - 2] + beaLinMap[p + 2] + beaLinMap[p - 2 * width] + beaLinMap[p + 2 * width]);
      e2Bea.push(0.5 * (bL1 * bL1 + bL2 * bL2));

      const aL1 = albLinMap[p] - 0.25 * (albLinMap[p - 1] + albLinMap[p + 1] + albLinMap[p - width] + albLinMap[p + width]);
      const aL2 = albLinMap[p] - 0.25 * (albLinMap[p - 2] + albLinMap[p + 2] + albLinMap[p - 2 * width] + albLinMap[p + 2 * width]);
      e2Alb.push(0.5 * (aL1 * aL1 + aL2 * aL2));
    }

    const trimmedRms = (sqArr: number[]): number => {
      if (sqArr.length < 64) return 0;
      const sorted = Float64Array.from(sqArr).sort();
      const keep = Math.max(1, Math.floor(sorted.length * 0.9));
      let sum = 0;
      for (let i = 0; i < keep; i++) sum += sorted[i];
      return Math.sqrt(sum / keep);
    };

    const detailHfRmsBeauty = round3(trimmedRms(e2Bea));
    const detailHfRmsAlbedo = round3(trimmedRms(e2Alb));
    const detailHfRms = Math.max(detailHfRmsBeauty, detailHfRmsAlbedo);

    // 2. Normalized 1D row/col detrended periodic autocorrelation peak at lags [12..48]px
    const subX0 = x0;
    const subY0 = y0;
    const subW = x1 - x0 + 1;
    const subH = y1 - y0 + 1;
    const subAlb = new Float32Array(subW * subH);
    const subRough = new Float32Array(subW * subH);
    const subMask = new Uint8Array(subW * subH);
    for (let sy = 0; sy < subH; sy++) {
      const gRow = (subY0 + sy) * width + subX0;
      const sRow = sy * subW;
      for (let sx = 0; sx < subW; sx++) {
        const gp = gRow + sx;
        const sp = sRow + sx;
        if (erodedMask[gp] === 1) {
          subMask[sp] = 1;
          subAlb[sp] = albLinMap[gp];
          subRough[sp] = roughMap[gp];
        }
      }
    }

    const albRow = computePeriodicAutocorr1D({
      field: subAlb,
      mask: subMask,
      width: subW,
      height: subH,
      axis: 'row',
      lagMin,
      lagMax,
      minSignalRms: cfg.minAutocorrSignalRms,
      minProminence: cfg.minAutocorrProminence,
    });
    const albCol = computePeriodicAutocorr1D({
      field: subAlb,
      mask: subMask,
      width: subW,
      height: subH,
      axis: 'col',
      lagMin,
      lagMax,
      minSignalRms: cfg.minAutocorrSignalRms,
      minProminence: cfg.minAutocorrProminence,
    });
    const rghRow = computePeriodicAutocorr1D({
      field: subRough,
      mask: subMask,
      width: subW,
      height: subH,
      axis: 'row',
      lagMin,
      lagMax,
      minSignalRms: cfg.minAutocorrSignalRms * 2,
      minProminence: cfg.minAutocorrProminence,
    });
    const rghCol = computePeriodicAutocorr1D({
      field: subRough,
      mask: subMask,
      width: subW,
      height: subH,
      axis: 'col',
      lagMin,
      lagMax,
      minSignalRms: cfg.minAutocorrSignalRms * 2,
      minProminence: cfg.minAutocorrProminence,
    });

    const acCandidates = [albRow, albCol, rghRow, rghCol];
    let bestAc = acCandidates[0];
    for (let i = 1; i < acCandidates.length; i++) {
      if (acCandidates[i].peak > bestAc.peak) bestAc = acCandidates[i];
    }

    // Clear erodedMask for reuse
    for (const p of erodedCoords) erodedMask[p] = 0;

    metricsByObjectId.set(id, {
      medianDepthM: round3(medianDepthM),
      detailHfRms: round3(detailHfRms),
      detailHfRmsBeauty,
      detailHfRmsAlbedo,
      periodicAutocorrPeak: bestAc.peak,
      periodicAutocorrLagPx: bestAc.lagPx,
    });

    if (e2Bea.length >= 64 && detailHfRms < cfg.minHfRms) {
      faults.push({
        stage: 'LENS',
        rule: 'MULTI_SCALE_DETAIL_SPECTRUM',
        status: 'FAIL',
        mesh: info.mesh,
        material: info.material,
        worldPos: info.worldPos,
        screenSharePct,
        measured: {
          detailHfRms,
          detailHfRmsBeauty,
          detailHfRmsAlbedo,
          medianDepthM: round3(medianDepthM),
          roughnessMedian,
        },
        expectedBand: `detailHfRms >= ${cfg.minHfRms}`,
        bboxPx,
        physicalCause:
          `Near/mid rough dielectric "${info.mesh}" (${screenSharePct}% screen, depth=${round3(medianDepthM)}m, rough=${roughnessMedian}) ` +
          `reads as dead-smooth Gaussian plastic (2-scale Laplacian HF RMS=${detailHfRms} < ${cfg.minHfRms}); ` +
          'supply high-frequency scanned PBR grain (>= 512 px/m) and heightfield micro-relief.',
        owner: 'MATERIAL',
      });
    } else if (bestAc.peak > cfg.maxPeriodicPeak) {
      faults.push({
        stage: 'LENS',
        rule: 'MULTI_SCALE_DETAIL_SPECTRUM',
        status: 'FAIL',
        mesh: info.mesh,
        material: info.material,
        worldPos: info.worldPos,
        screenSharePct,
        measured: {
          periodicAutocorrPeak: bestAc.peak,
          periodicAutocorrLagPx: bestAc.lagPx,
          detailHfRms,
          medianDepthM: round3(medianDepthM),
        },
        expectedBand: `periodicAutocorrPeak <= ${cfg.maxPeriodicPeak} (lags ${lagMin}..${lagMax}px)`,
        bboxPx,
        physicalCause:
          `Near/mid rough dielectric "${info.mesh}" (${screenSharePct}% screen, depth=${round3(medianDepthM)}m) ` +
          `exhibits unvaried repeating periodic grid wallpaper (autocorrelation peak=${bestAc.peak} at lag=${bestAc.lagPx}px > ${cfg.maxPeriodicPeak}); ` +
          'add stochastic per-cell/per-brick anti-tiling offset, hue/roughness jitter, and world-space weathering.',
        owner: 'MATERIAL',
      });
    }
  }

  return { metricsByObjectId, faults };
}

export { srgbLumaNormFromLinear };
