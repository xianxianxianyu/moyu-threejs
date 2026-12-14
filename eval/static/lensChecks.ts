import {
  isContactMode,
  type AttachmentKind,
  type ContactMode,
  type Fault,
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
