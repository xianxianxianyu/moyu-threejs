import type {
  BBoxPx,
  Fault,
  LensProfile,
  LensObjectAudit,
  OpticalClass,
  Vec3Tuple,
} from './types';

export interface RegisteredLensObject {
  readonly objectId: number;
  readonly mesh: string;
  readonly material: string;
  readonly opticalClass: OpticalClass;
  readonly worldPos: Vec3Tuple;
}

export interface RawAovBuffers {
  readonly width: number;
  readonly height: number;
  readonly near: number;
  readonly far: number;
  readonly sunDir0: Vec3Tuple;
  readonly sunDir90: Vec3Tuple;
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

  // Light 3-tap smoothing so minor 1-bin quantization ripple doesn't split a single band,
  // while keeping genuine cel value steps separated by deep valleys.
  const smooth = new Float64Array(BINS);
  for (let b = 0; b < BINS; b++) {
    const prev = hist[Math.max(0, b - 1)];
    const curr = hist[b];
    const next = hist[Math.min(BINS - 1, b + 1)];
    smooth[b] = 0.2 * prev + 0.6 * curr + 0.2 * next;
  }

  // Identify prominent modes >= 0.055 separated by valleys <= 0.55 * min(peakA, peakB)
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
  // Concentration of mass within +-1 bin of the top-4 histogram bins (cel plateaus concentrate >75% in plateaus!)
  const sortedBins = Array.from(hist).sort((a, b) => b - a);
  const top3Mass = (sortedBins[0] ?? 0) + (sortedBins[1] ?? 0) + (sortedBins[2] ?? 0) + (sortedBins[3] ?? 0);
  // Normalize [0.25 (flat uniform ramp) .. 0.90 (crisp cel plateaus)] -> [0..1]
  const bimodalSharpness = Math.max(0, Math.min(1, (top3Mass - 0.25) / 0.62));
  return { clusters, bimodalSharpness };
}

export function evaluateLensBuffers(params: {
  registered: readonly RegisteredLensObject[];
  buffers: RawAovBuffers;
  profile: LensProfile;
}): {
  unknownObjectIdPixels: number;
  objects: readonly LensObjectAudit[];
  faults: readonly Fault[];
} {
  const { registered, buffers, profile } = params;
  const { width, height } = buffers;
  const totalPixels = width * height;
  const maxId = registered.reduce((acc, r) => Math.max(acc, r.objectId), 0);

  const regById = new Map<number, RegisteredLensObject>();
  for (const r of registered) regById.set(r.objectId, r);

  // Decode 24-bit integer ObjectID map & 16-bit depth meters map once
  const idMap = new Int32Array(totalPixels);
  const depthM = new Float32Array(totalPixels);
  const normX = new Float32Array(totalPixels);
  const normY = new Float32Array(totalPixels);
  const normZ = new Float32Array(totalPixels);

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
    depthM[p] = buffers.near + (d16 / 65535) * (buffers.far - buffers.near);

    const nx = (buffers.worldNormalRgba[o] / 255) * 2 - 1;
    const ny = (buffers.worldNormalRgba[o + 1] / 255) * 2 - 1;
    const nz = (buffers.worldNormalRgba[o + 2] / 255) * 2 - 1;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    normX[p] = nx / nLen;
    normY[p] = ny / nLen;
    normZ[p] = nz / nLen;

    if (id === 0) continue; // Sky / background clear color
    const bucket = pixelsByObj.get(id);
    if (!bucket || id > maxId) {
      unknownObjectIdPixels++;
      continue;
    }
    bucket.push(p);
    const x = p % width;
    const y = Math.floor(p / width);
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

  const audits: LensObjectAudit[] = [];

  for (const reg of registered) {
    const pxList = pixelsByObj.get(reg.objectId) ?? [];
    const pixelCount = pxList.length;
    const screenSharePct = round3((pixelCount / totalPixels) * 100);
    const rawBb = bboxByObj.get(reg.objectId)!;
    const bboxPx: BBoxPx | undefined =
      pixelCount > 0 ? [rawBb[0], rawBb[1], rawBb[2], rawBb[3]] : undefined;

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
    const contactJunctionShading: number[] = [];
    const contactJunctionNormals: Array<[number, number, number]> = [];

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

      // Check 3px neighborhood for true 3D physical concave contact junction with another solid mesh
      if (isInterior4 && x >= 4 && x < width - 4 && y >= 4 && y < height - 4) {
        const myDepth = depthM[p];
        const mx = normX[p];
        const my = normY[p];
        const mz = normZ[p];
        let touchesGroundedNeighbor = false;
        const offsets = [-3, 3, -3 * width, 3 * width, -2 - 2 * width, 2 + 2 * width];
        for (const off of offsets) {
          const np = p + off;
          const nid = idMap[np];
          if (nid !== 0 && nid !== reg.objectId) {
            const dz = Math.abs(depthM[np] - myDepth);
            const ndot = mx * normX[np] + my * normY[np] + mz * normZ[np];
            if (dz <= 0.14 && ndot < 0.82) {
              touchesGroundedNeighbor = true;
              break;
            }
          }
        }
        if (touchesGroundedNeighbor) {
          const po = p * 4;
          const albL = linearLumaFromSrgbBytes(
            buffers.albedoRgba[po],
            buffers.albedoRgba[po + 1],
            buffers.albedoRgba[po + 2],
          );
          const beaL = linearLumaFromSrgbBytes(
            buffers.beautyRgba[po],
            buffers.beautyRgba[po + 1],
            buffers.beautyRgba[po + 2],
          );
          contactJunctionShading.push(beaL / Math.max(albL, 0.03));
          contactJunctionNormals.push([mx, my, mz]);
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

    let midMetalCount = 0;
    let blackCrushCount = 0;
    let whiteClipCount = 0;
    let relightAbsDeltaSum = 0;
    let dotSun0Sum = 0;
    let dotSun90Sum = 0;

    const albLaplacians: number[] = [];
    const normLaplacians: number[] = [];
    const terminatorGrads: number[] = [];

    // Accumulate lit vs shadow linear RGB ratios for warm-key / cool-shadow ΔHue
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

      const ar = buffers.albedoRgba[o];
      const ag = buffers.albedoRgba[o + 1];
      const ab = buffers.albedoRgba[o + 2];
      const albSrgb = srgbLumaByte(ar, ag, ab);
      const albLin = linearLumaFromSrgbBytes(ar, ag, ab);

      albSrgbArr[i] = albSrgb;
      albMaxChanSrgbArr[i] = Math.max(ar, ag, ab);
      albLinArr[i] = albLin;

      const rough = buffers.roughMetalRgba[o] / 255;
      const metal = buffers.roughMetalRgba[o + 1] / 255;
      roughArr[i] = rough;
      metalArr[i] = metal;
      if (metal >= midMetalLo && metal <= midMetalHi) midMetalCount++;

      const br = buffers.beautyRgba[o];
      const bg = buffers.beautyRgba[o + 1];
      const bb = buffers.beautyRgba[o + 2];
      const beaLin = linearLumaFromSrgbBytes(br, bg, bb);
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
      dotSun0Sum += Math.max(0, nx * sun0x + ny * sun0y + nz * sun0z);
      dotSun90Sum += Math.max(0, nx * sun90x + ny * sun90y + nz * sun90z);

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

      // Local 4-neighbor Laplacians on coplanar interior pixels
      const x = p % width;
      const y = Math.floor(p / width);
      if (x > 1 && x < width - 2 && y > 1 && y < height - 2) {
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

            const sl = linearLumaFromSrgbBytes(buffers.beautyRgba[pl * 4], buffers.beautyRgba[pl * 4 + 1], buffers.beautyRgba[pl * 4 + 2]) / Math.max(alL, 0.04);
            const sr = linearLumaFromSrgbBytes(buffers.beautyRgba[pr * 4], buffers.beautyRgba[pr * 4 + 1], buffers.beautyRgba[pr * 4 + 2]) / Math.max(alR, 0.04);
            const su = linearLumaFromSrgbBytes(buffers.beautyRgba[pu * 4], buffers.beautyRgba[pu * 4 + 1], buffers.beautyRgba[pu * 4 + 2]) / Math.max(alU, 0.04);
            const sd = linearLumaFromSrgbBytes(buffers.beautyRgba[pd * 4], buffers.beautyRgba[pd * 4 + 1], buffers.beautyRgba[pd * 4 + 2]) / Math.max(alD, 0.04);
            terminatorGrads.push(Math.hypot(sr - sl, sd - su) * 0.5);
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

    // 85%-trimmed mean on Laplacians so 1px 3D geometric bevel creases don't masquerade as intra-face noise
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

    // Shading clusters, terminator gradient sharpness, and warm-key / cool-shadow ΔHue
    const { clusters: lumaClusters, bimodalSharpness } = countShadingClusters(sortedShading);
    const sP10 = quantile(sortedShading, 0.1);
    const sP90 = quantile(sortedShading, 0.9);
    const sSpan = sP90 - sP10;
    const hasLitAndShadow =
      sSpan >= 0.28 &&
      sP90 / Math.max(sP10, 0.05) >= 1.55 &&
      screenSharePct >= profile.largeSurfaceSharePct;
    const terminatorGrad = round3(bimodalSharpness);

    let shadowKeyHueShiftDeg = 0;
    if (hasLitAndShadow) {
      const sMid = 0.5 * (sP10 + sP90);
      let litR = 0, litG = 0, litB = 0, litN = 0;
      let shdR = 0, shdG = 0, shdB = 0, shdN = 0;
      for (const rec of pixelShadingRecords) {
        if (rec.sRatio >= sMid + 0.08 * sSpan) {
          litR += rec.cr;
          litG += rec.cg;
          litB += rec.cb;
          litN++;
        } else if (rec.sRatio <= sMid - 0.08 * sSpan) {
          shdR += rec.cr;
          shdG += rec.cg;
          shdB += rec.cb;
          shdN++;
        }
      }
      if (litN > 8 && shdN > 8) {
        const litHc = rgbToHueChroma(litR / litN, litG / litN, litB / litN);
        const shdHc = rgbToHueChroma(shdR / shdN, shdG / shdN, shdB / shdN);
        if (litHc.chroma >= 0.03 && shdHc.chroma >= 0.03) {
          shadowKeyHueShiftDeg = round1(circularHueDistanceDeg(litHc.hueDeg, shdHc.hueDeg));
        }
      }
    }

    // Contact AO drop near true 3D grounded concave junctions
    let contactAoDrop = 0;
    let hasGroundedContactSeam = false;
    if (contactJunctionShading.length >= 30 && interiorPx.length >= 120) {
      let jnx = 0, jny = 0, jnz = 0;
      for (const [nx, ny, nz] of contactJunctionNormals) {
        jnx += nx;
        jny += ny;
        jnz += nz;
      }
      const jLen = Math.hypot(jnx, jny, jnz) || 1;
      jnx /= jLen;
      jny /= jLen;
      jnz /= jLen;

      // Baseline interior pixels on the same face orientation (>= 6px away from any other ObjectID)
      const baselineShading: number[] = [];
      for (const rec of pixelShadingRecords) {
        const p = rec.p;
        const x = p % width;
        const y = Math.floor(p / width);
        if (x < 7 || x >= width - 7 || y < 7 || y >= height - 7) continue;
        if (normX[p] * jnx + normY[p] * jny + normZ[p] * jnz < 0.88) continue;
        if (
          idMap[p - 6] === reg.objectId &&
          idMap[p + 6] === reg.objectId &&
          idMap[p - 6 * width] === reg.objectId &&
          idMap[p + 6 * width] === reg.objectId
        ) {
          baselineShading.push(rec.beaL / Math.max(rec.albL, 0.03));
        }
      }

      if (baselineShading.length >= 50) {
        hasGroundedContactSeam = true;
        contactJunctionShading.sort((a, b) => a - b);
        baselineShading.sort((a, b) => a - b);
        const medJunction = quantile(contactJunctionShading, 0.4);
        const medBase = quantile(baselineShading, 0.55);
        contactAoDrop = round3((medBase - medJunction) / Math.max(medBase, 0.05));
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

    const isLargeSurface = screenSharePct >= profile.largeSurfaceSharePct;

    // === Evaluate Bounds Per ObjectID ===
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

      if (hasLitAndShadow) {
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

        const [hLo, hHi] = profile.shading.shadowKeyHueShiftDegBand;
        if (shadowKeyHueShiftDeg < hLo || shadowKeyHueShiftDeg > hHi) {
          faults.push({
            stage: 'LENS',
            rule: 'SHADOW_KEY_HUE_SHIFT',
            status: 'FAIL',
            mesh: reg.mesh,
            material: reg.material,
            worldPos: reg.worldPos,
            screenSharePct,
            measured: shadowKeyHueShiftDeg,
            expectedBand: profile.shading.shadowKeyHueShiftDegBand,
            bboxPx,
            physicalCause: `Mesh "${reg.mesh}" key-to-shadow hue shift ΔHue=${shadowKeyHueShiftDeg}deg lies outside [${hLo}, ${hHi}]deg (missing warm-key / cool-shadow chromatic separation).`,
            owner: 'LIGHT',
          });
        }
      }

      if (hasGroundedContactSeam && profile.shading.contactAoDropMin > 0 && isLargeSurface) {
        if (contactAoDrop < profile.shading.contactAoDropMin) {
          faults.push({
            stage: 'LENS',
            rule: 'CONTACT_AO_JUNCTION',
            status: 'FAIL',
            mesh: reg.mesh,
            material: reg.material,
            worldPos: reg.worldPos,
            screenSharePct,
            measured: contactAoDrop,
            expectedBand: [profile.shading.contactAoDropMin, 0.85],
            bboxPx,
            physicalCause: `Grounded receiver "${reg.mesh}" lacks contact AO darkening at 3D junctions (drop=${(contactAoDrop * 100).toFixed(1)}% < ${(profile.shading.contactAoDropMin * 100).toFixed(1)}%).`,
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
            : `Directional mesh "${reg.mesh}" shows near-zero lighting response (ΔL=${relightMeanDelta}) when rotating sun azimuth +90deg (unlit / baked lightmap freeze).`,
          owner: 'LIGHT',
        });
      }
    }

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
        shadowKeyHueShiftDeg,
        contactAoDrop,
        relightBlackCrushShare,
        relightWhiteClipShare,
        relightMeanDelta,
        bakedShadowFreezeShare,
      },
    });
  }

  return {
    unknownObjectIdPixels,
    objects: audits,
    faults,
  };
}
