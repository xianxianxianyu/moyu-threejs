import * as THREE from 'three';
import { MeshBasicNodeMaterial, PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import { equirectUV, positionWorldDirection, texture } from 'three/tsl';

export type PhysicalSkyPreset = 'golden-hour' | 'anime-cerulean';

export interface PhysicalSkyPMREMOptions {
  /** Atmospheric preset ('golden-hour' for 018 sunset; 'anime-cerulean' for 017 Shinkai sky). */
  readonly preset?: PhysicalSkyPreset;
  /** Optional target scene to immediately receive `scene.environment` (and optional `scene.background`). */
  readonly scene?: THREE.Scene;
  /** Initial sun azimuth in degrees (matches `datum.json`: `x = cos(el)*sin(az), z = cos(el)*cos(az)`). */
  readonly sunAzimuthDeg?: number;
  /** Initial sun elevation in degrees above horizon. */
  readonly sunElevationDeg?: number;
  /** Equirectangular sky dome texture width (height = width / 2, default `1024` -> `1024x512`). */
  readonly width?: number;
  /** Scalar multiplier applied to `scene.environmentIntensity` (default preset-tuned `1.05` / `1.0`). */
  readonly environmentIntensity?: number;
  /** Assign the HDR equirectangular sky texture to `scene.background` (default `true` when `scene` is passed). */
  readonly applyBackground?: boolean;
  /** Scalar multiplier applied to `scene.backgroundIntensity` (default `1.0`). */
  readonly backgroundIntensity?: number;
  /** Optional sky dome sphere radius in world meters when using `skyDome` mesh (default `180`). */
  readonly domeRadius?: number;
  /** Attach `skyDome` mesh directly to `scene` instead of using `scene.background` (default `false`). */
  readonly attachSkyDome?: boolean;
}

export interface ApplyPhysicalSkySceneOptions {
  readonly applyBackground?: boolean;
  readonly environmentIntensity?: number;
  readonly backgroundIntensity?: number;
  readonly attachSkyDome?: boolean;
}

export interface PhysicalSkyPMREMHandle {
  /** Active preset identifier. */
  readonly preset: PhysicalSkyPreset;
  /** Current sun azimuth in degrees. */
  readonly azimuthDeg: number;
  /** Current sun elevation in degrees. */
  readonly elevationDeg: number;
  /** Current normalized world-space direction toward the sun. */
  readonly sunDirection: THREE.Vector3;
  /** Prefiltered HDR PMREM cubemap texture assigned to `scene.environment`. */
  readonly envMap: THREE.Texture;
  /** Live HDR HalfFloat equirectangular sky texture (mutated in-place on `updateSun` so references stay valid). */
  readonly equirectTexture: THREE.DataTexture;
  /** Ready-to-use BackSide TSL sky dome mesh (`userData.isSkyDome = true`) for standalone scenes if desired. */
  readonly skyDome: THREE.Mesh;
  /** CPU + GPU PMREM bake duration in milliseconds for the most recent update. */
  readonly bakeMs: number;
  /** Re-orient sun direction, update the sky dome texture in-place, and synchronously re-bake `scene.environment`. */
  updateSun(azimuthDeg: number, elevationDeg?: number): void;
  /** Switch atmospheric preset and synchronously re-bake sky dome + `scene.environment`. */
  setPreset(preset: PhysicalSkyPreset, azimuthDeg?: number, elevationDeg?: number): void;
  /** Bind or re-apply this sky's HDR `envMap` and background to a `THREE.Scene`. */
  applyToScene(scene: THREE.Scene, opts?: ApplyPhysicalSkySceneOptions): void;
  /** Dispose PMREM render targets, HDR DataTexture, sky dome geometry/material, and PMREMGenerator. */
  dispose(): void;
}

interface SkyPresetTuning {
  readonly defaultAzimuthDeg: number;
  readonly defaultElevationDeg: number;
  readonly defaultEnvIntensity: number;
  readonly zenithRgb: readonly [number, number, number];
  readonly midSkyRgb: readonly [number, number, number];
  readonly horizonBaseRgb: readonly [number, number, number];
  readonly horizonSolarRgb: readonly [number, number, number];
  readonly antiSolarHorizonRgb: readonly [number, number, number];
  readonly mieWideG: number;
  readonly mieWideRgb: readonly [number, number, number];
  readonly mieMidG: number;
  readonly mieMidRgb: readonly [number, number, number];
  readonly mieCoronaG: number;
  readonly mieCoronaRgb: readonly [number, number, number];
  readonly miePeakCap: number;
  readonly groundNadirRgb: readonly [number, number, number];
  readonly groundHorizonRibbonRgb: readonly [number, number, number];
  readonly hasCumulusBands: boolean;
}

const PRESET_TUNINGS: Readonly<Record<PhysicalSkyPreset, SkyPresetTuning>> = {
  'golden-hour': {
    defaultAzimuthDeg: 74,
    defaultElevationDeg: 19,
    defaultEnvIntensity: 1.08,
    zenithRgb: [0.15, 0.25, 0.46],
    midSkyRgb: [0.68, 0.64, 0.62],
    horizonBaseRgb: [1.38, 0.96, 0.56],
    horizonSolarRgb: [2.45, 1.46, 0.62],
    antiSolarHorizonRgb: [0.64, 0.58, 0.62],
    mieWideG: 0.66,
    mieWideRgb: [1.15, 0.58, 0.2],
    mieMidG: 0.89,
    mieMidRgb: [0.42, 0.26, 0.095],
    mieCoronaG: 0.976,
    mieCoronaRgb: [0.055, 0.038, 0.018],
    miePeakCap: 8.6,
    groundNadirRgb: [0.085, 0.082, 0.095],
    groundHorizonRibbonRgb: [0.85, 0.52, 0.24],
    hasCumulusBands: false,
  },
  'anime-cerulean': {
    defaultAzimuthDeg: 112,
    defaultElevationDeg: 48,
    defaultEnvIntensity: 1.05,
    zenithRgb: [0.024, 0.21, 0.96],
    midSkyRgb: [0.085, 0.52, 1.32],
    horizonBaseRgb: [0.52, 0.90, 1.28],
    horizonSolarRgb: [1.08, 1.22, 1.34],
    antiSolarHorizonRgb: [0.36, 0.76, 1.18],
    mieWideG: 0.64,
    mieWideRgb: [0.58, 0.74, 0.92],
    mieMidG: 0.9,
    mieMidRgb: [0.30, 0.33, 0.36],
    mieCoronaG: 0.975,
    mieCoronaRgb: [0.052, 0.053, 0.054],
    miePeakCap: 8.4,
    groundNadirRgb: [0.08, 0.16, 0.22],
    groundHorizonRibbonRgb: [0.38, 0.62, 0.78],
    hasCumulusBands: true,
  },
};

const DEG_TO_RAD = Math.PI / 180;
const INV_FOUR_PI = 1 / (4 * Math.PI);

/**
 * Canonical sun unit vector matching `datum.json` and `verify-lens.ts` (`sunDirectionVector`):
 * `x = cos(el) * sin(az)`, `y = sin(el)`, `z = cos(el) * cos(az)`.
 */
export function physicalSkySunDirection(
  azimuthDeg: number,
  elevationDeg: number,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  const az = azimuthDeg * DEG_TO_RAD;
  const el = elevationDeg * DEG_TO_RAD;
  const cosEl = Math.cos(el);
  return target.set(cosEl * Math.sin(az), Math.sin(el), cosEl * Math.cos(az)).normalize();
}

function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Henyey-Greenstein forward-scattering phase function (continuous, smooth, zero hard disc). */
function henyeyGreenstein(cosTheta: number, g: number): number {
  const g2 = g * g;
  const denom = Math.max(1e-4, 1 + g2 - 2 * g * cosTheta);
  return ((1 - g2) * INV_FOUR_PI) / (denom * Math.sqrt(denom));
}

/**
 * Deterministic L1-cached 256x256 seamless periodic noise table so cumulus cloud bands
 * bake in <3ms with zero runtime allocations and 100% cross-platform determinism.
 */
const CLOUD_LUT_SIZE = 256;
const CLOUD_LUT_MASK = CLOUD_LUT_SIZE - 1;
let cachedCloudNoiseLut: Float32Array | null = null;

function getCloudNoiseLut(): Float32Array {
  if (cachedCloudNoiseLut) return cachedCloudNoiseLut;

  // Coarse lattice hashes wrapped at period 32, upsampled smoothly via bicubic/quintic interpolation
  const GRID = 32;
  const MASK = GRID - 1;
  const lattice = new Float32Array(GRID * GRID);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      let h = (i * 374761393 + j * 668265263 + 0x9e3779b9) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      h = h ^ (h >>> 16);
      lattice[j * GRID + i] = ((h >>> 0) % 65536) / 65535;
    }
  }

  const lut = new Float32Array(CLOUD_LUT_SIZE * CLOUD_LUT_SIZE);
  const scale = GRID / CLOUD_LUT_SIZE;
  for (let y = 0; y < CLOUD_LUT_SIZE; y++) {
    const gy = y * scale;
    const iy0 = Math.floor(gy) & MASK;
    const iy1 = (iy0 + 1) & MASK;
    const fy = gy - Math.floor(gy);
    const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    for (let x = 0; x < CLOUD_LUT_SIZE; x++) {
      const gx = x * scale;
      const ix0 = Math.floor(gx) & MASK;
      const ix1 = (ix0 + 1) & MASK;
      const fx = gx - Math.floor(gx);
      const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);

      const v00 = lattice[iy0 * GRID + ix0];
      const v10 = lattice[iy0 * GRID + ix1];
      const v01 = lattice[iy1 * GRID + ix0];
      const v11 = lattice[iy1 * GRID + ix1];
      const a = v00 + (v10 - v00) * ux;
      const b = v01 + (v11 - v01) * ux;
      lut[y * CLOUD_LUT_SIZE + x] = a + (b - a) * uy;
    }
  }
  cachedCloudNoiseLut = lut;
  return lut;
}

function samplePeriodicLut(lut: Float32Array, u: number, v: number): number {
  const x = u * CLOUD_LUT_SIZE;
  const y = v * CLOUD_LUT_SIZE;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const x0 = xi & CLOUD_LUT_MASK;
  const x1 = (xi + 1) & CLOUD_LUT_MASK;
  const y0 = yi & CLOUD_LUT_MASK;
  const y1 = (yi + 1) & CLOUD_LUT_MASK;

  const r0 = y0 * CLOUD_LUT_SIZE;
  const r1 = y1 * CLOUD_LUT_SIZE;
  const a = lut[r0 + x0] + (lut[r0 + x1] - lut[r0 + x0]) * fx;
  const b = lut[r1 + x0] + (lut[r1 + x1] - lut[r1 + x0]) * fx;
  return a + (b - a) * fy;
}

interface TrigTables {
  readonly width: number;
  readonly height: number;
  readonly cosPhi: Float32Array;
  readonly sinPhi: Float32Array;
  readonly cosTheta: Float32Array;
  readonly sinTheta: Float32Array;
}

function buildTrigTables(width: number, height: number): TrigTables {
  const cosPhi = new Float32Array(width);
  const sinPhi = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    // Matches Three.js `equirectUV`: u = atan2(dir.z, dir.x) / (2*PI) + 0.5
    const phi = ((x + 0.5) / width - 0.5) * Math.PI * 2;
    cosPhi[x] = Math.cos(phi);
    sinPhi[x] = Math.sin(phi);
  }

  const cosTheta = new Float32Array(height);
  const sinTheta = new Float32Array(height);
  for (let y = 0; y < height; y++) {
    // With `flipY = true`, row 0 = +Y zenith (+PI/2), row height-1 = -Y nadir (-PI/2)
    const theta = (0.5 - (y + 0.5) / height) * Math.PI;
    cosTheta[y] = Math.cos(theta);
    sinTheta[y] = Math.sin(theta);
  }

  return { width, height, cosPhi, sinPhi, cosTheta, sinTheta };
}

/**
 * Synthesize physical Rayleigh + horizon optical depth + Henyey-Greenstein Mie solar glare
 * + optional Makoto Shinkai cumulus cloud bands directly into a `HalfFloatType` RGBA buffer.
 */
function synthesizeEquirectSkyHalfFloat(
  outHalf: Uint16Array,
  trig: TrigTables,
  tuning: SkyPresetTuning,
  sunDir: THREE.Vector3,
  pmremGroundAttenuation: number,
): void {
  const { width, height, cosPhi, sinPhi, cosTheta, sinTheta } = trig;
  const sx = sunDir.x;
  const sy = sunDir.y;
  const sz = sunDir.z;
  const sunHorizLen = Math.hypot(sx, sz);
  const shx = sunHorizLen > 1e-5 ? sx / sunHorizLen : 1;
  const shz = sunHorizLen > 1e-5 ? sz / sunHorizLen : 0;

  const lut = tuning.hasCumulusBands ? getCloudNoiseLut() : null;
  const toHalf = THREE.DataUtils.toHalfFloat;
  const oneHalf = toHalf(1.0);

  for (let y = 0; y < height; y++) {
    const dy = sinTheta[y];
    const ct = cosTheta[y];
    const rowOff = y * width * 4;

    // Elevation profile Factors
    const upperY = Math.max(0, dy);
    // Rayleigh optical depth curve: warm thick air mass near horizon, deep pure zenith above
    const zenithMix = Math.pow(upperY, 0.52);
    const midMix = smoothstep(0.02, 0.38, upperY) * (1 - smoothstep(0.35, 0.92, upperY));
    const horizonAirMass = Math.exp(-upperY * 6.2);

    // Lower-hemisphere transition: keep crisp dy=0 dark ground cutoff on PMREM source (`pmremGroundAttenuation < 0.99`),
    // while extending distant atmospheric horizon mist gently down to -12deg on visible `equirectTexture` background.
    const isPmremPass = pmremGroundAttenuation < 0.99;
    const aboveHorizon = isPmremPass ? smoothstep(-0.035, 0.02, dy) : smoothstep(-0.22, -0.01, dy);
    const nadirDepth = smoothstep(isPmremPass ? 0.0 : -0.15, -0.55, dy);
    const horizonRibbon = Math.exp(-Math.pow((dy - 0.012) / 0.048, 2));

    // Cumulus cloud band lives strictly in [0.02, 0.68] sin(elev)
    const inCloudBand = lut !== null && dy > -0.01 && dy < 0.72;
    const cloudBandEnv = inCloudBand
      ? smoothstep(-0.005, 0.085, dy) * (1 - smoothstep(0.42, 0.7, dy))
      : 0;

    for (let x = 0; x < width; x++) {
      const dx = ct * cosPhi[x];
      const dz = ct * sinPhi[x];

      // Cosine of angle to sun in 3D and in horizontal XZ plane
      const cosSun = dx * sx + dy * sy + dz * sz;
      const horizAzDot = ct > 1e-4 ? (dx * shx + dz * shz) / ct : 0;
      const solarAzWeight = Math.pow(clamp01(horizAzDot * 0.5 + 0.5), 1.85);

      // 1. Base Rayleigh sky gradient (zenith <-> mid-sky <-> azimuthally polarized horizon haze)
      const hR =
        tuning.antiSolarHorizonRgb[0] +
        (tuning.horizonBaseRgb[0] - tuning.antiSolarHorizonRgb[0]) * (0.4 + 0.6 * solarAzWeight) +
        (tuning.horizonSolarRgb[0] - tuning.horizonBaseRgb[0]) * Math.pow(solarAzWeight, 2.2);
      const hG =
        tuning.antiSolarHorizonRgb[1] +
        (tuning.horizonBaseRgb[1] - tuning.antiSolarHorizonRgb[1]) * (0.4 + 0.6 * solarAzWeight) +
        (tuning.horizonSolarRgb[1] - tuning.horizonBaseRgb[1]) * Math.pow(solarAzWeight, 2.2);
      const hB =
        tuning.antiSolarHorizonRgb[2] +
        (tuning.horizonBaseRgb[2] - tuning.antiSolarHorizonRgb[2]) * (0.4 + 0.6 * solarAzWeight) +
        (tuning.horizonSolarRgb[2] - tuning.horizonBaseRgb[2]) * Math.pow(solarAzWeight, 2.2);

      let skyR =
        tuning.zenithRgb[0] * zenithMix +
        hR * (1 - zenithMix) +
        (tuning.midSkyRgb[0] - tuning.zenithRgb[0] * 0.5 - hR * 0.5) * midMix * 0.55;
      let skyG =
        tuning.zenithRgb[1] * zenithMix +
        hG * (1 - zenithMix) +
        (tuning.midSkyRgb[1] - tuning.zenithRgb[1] * 0.5 - hG * 0.5) * midMix * 0.55;
      let skyB =
        tuning.zenithRgb[2] * zenithMix +
        hB * (1 - zenithMix) +
        (tuning.midSkyRgb[2] - tuning.zenithRgb[2] * 0.5 - hB * 0.5) * midMix * 0.55;

      // Extra warm/luminous atmospheric extinction veil right along the horizon
      skyR += hR * horizonAirMass * 0.22;
      skyG += hG * horizonAirMass * 0.19;
      skyB += hB * horizonAirMass * 0.15;

      // 2. Multi-lobe Henyey-Greenstein Mie forward-scattering solar glare halo (ZERO hard disc!)
      const pWide = henyeyGreenstein(cosSun, tuning.mieWideG);
      const pMid = henyeyGreenstein(cosSun, tuning.mieMidG);
      const pCorona = henyeyGreenstein(cosSun, tuning.mieCoronaG);

      // Softly compress ultra-peak corona so AgX & specular reflections gleam richly without hard clipping
      const rawMieR =
        pWide * tuning.mieWideRgb[0] + pMid * tuning.mieMidRgb[0] + pCorona * tuning.mieCoronaRgb[0];
      const rawMieG =
        pWide * tuning.mieWideRgb[1] + pMid * tuning.mieMidRgb[1] + pCorona * tuning.mieCoronaRgb[1];
      const rawMieB =
        pWide * tuning.mieWideRgb[2] + pMid * tuning.mieMidRgb[2] + pCorona * tuning.mieCoronaRgb[2];

      const cap = tuning.miePeakCap;
      const mieVis = smoothstep(-0.08, 0.04, dy);
      skyR += ((rawMieR * cap) / (rawMieR + cap)) * mieVis;
      skyG += ((rawMieG * cap) / (rawMieG + cap)) * mieVis;
      skyB += ((rawMieB * cap) / (rawMieB + cap)) * mieVis;

      // 3. Crisp Makoto Shinkai cumulus cloud towers for 'anime-cerulean'
      if (lut !== null && cloudBandEnv > 0.001) {
        const uAz = (x + 0.5) / width;
        // Project onto gentle cylindrical-dome UV so distant horizon clouds compress naturally in perspective
        const vEl = upperY * 1.45;
        const n1 = samplePeriodicLut(lut, uAz * 3.0 + 0.13, vEl * 1.35 + 0.07);
        const n2 = samplePeriodicLut(lut, uAz * 7.0 + n1 * 0.14, vEl * 3.1 + 0.29);
        const n3 = samplePeriodicLut(lut, uAz * 15.0 - n2 * 0.08, vEl * 6.4 + 0.61);

        // Billow cauliflower silhouette: rounded puffy domes above a flat cumulus condensation base
        const billow = 1 - Math.abs(n2 * 2 - 1) * 0.55;
        const baseDeck = smoothstep(0.03, 0.10, upperY) * (1 - smoothstep(0.22, 0.50, upperY + (n1 - 0.5) * 0.24));
        const densityRaw = baseDeck * (n1 * 0.54 + billow * 0.32 + n3 * 0.14);
        const cloudMask = smoothstep(0.33, 0.42, densityRaw) * cloudBandEnv;

        if (cloudMask > 0.002) {
          // Estimate local cloud surface normal from finite difference + vertical crown gradient
          const n1Right = samplePeriodicLut(lut, uAz * 3.0 + 0.138, vEl * 1.35 + 0.07);
          const n1Up = samplePeriodicLut(lut, uAz * 3.0 + 0.13, vEl * 1.35 + 0.082);
          const gradAz = (n1 - n1Right) * 3.2;
          const gradEl = (n1 - n1Up) * 2.6 + smoothstep(0.05, 0.36, upperY) * 0.85;

          // Tangent basis at (dx, dy, dz)
          const tx = -sinPhi[x];
          const tz = cosPhi[x];
          let cnx = dx * 0.35 + tx * gradAz;
          let cny = 0.45 + gradEl;
          let cnz = dz * 0.35 + tz * gradAz;
          const cnLen = Math.hypot(cnx, cny, cnz) || 1;
          cnx /= cnLen;
          cny /= cnLen;
          cnz /= cnLen;

          const sunLit = clamp01((cnx * sx + cny * sy + cnz * sz) * 0.65 + 0.45);
          // Crisp 3-band painterly Shinkai cloud cel-steps (deep cerulean belly -> periwinkle mid -> warm cream crown)
          const midStep = smoothstep(0.34, 0.52, sunLit);
          const crownStep = smoothstep(0.58, 0.76, sunLit);
          const silverRim =
            smoothstep(0.25, 0.345, densityRaw) *
            (1 - smoothstep(0.345, 0.44, densityRaw)) *
            Math.pow(clamp01(cosSun * 0.5 + 0.5), 3.0);

          let cR = 0.24 + (0.68 - 0.24) * midStep + (2.48 - 0.68) * crownStep + silverRim * 1.25;
          let cG = 0.48 + (0.86 - 0.48) * midStep + (2.50 - 0.86) * crownStep + silverRim * 1.22;
          let cB = 0.92 + (1.16 - 0.92) * midStep + (2.42 - 1.16) * crownStep + silverRim * 1.05;

          // Distance atmospheric perspective near horizon
          const hazeMix = Math.exp(-upperY * 8.5) * 0.45;
          cR = cR * (1 - hazeMix) + hR * hazeMix;
          cG = cG * (1 - hazeMix) + hG * hazeMix;
          cB = cB * (1 - hazeMix) + hB * hazeMix;

          skyR = skyR * (1 - cloudMask) + cR * cloudMask;
          skyG = skyG * (1 - cloudMask) + cG * cloudMask;
          skyB = skyB * (1 - cloudMask) + cB * cloudMask;
        }
      }

      // 4. Lower hemisphere (ground bounce + horizon specular reflection ribbon)
      const gndScale = pmremGroundAttenuation;
      const gndR =
        (tuning.groundNadirRgb[0] * nadirDepth + hR * 0.22 * (1 - nadirDepth)) * gndScale +
        tuning.groundHorizonRibbonRgb[0] * horizonRibbon * (0.35 + 0.65 * solarAzWeight);
      const gndG =
        (tuning.groundNadirRgb[1] * nadirDepth + hG * 0.22 * (1 - nadirDepth)) * gndScale +
        tuning.groundHorizonRibbonRgb[1] * horizonRibbon * (0.35 + 0.65 * solarAzWeight);
      const gndB =
        (tuning.groundNadirRgb[2] * nadirDepth + hB * 0.24 * (1 - nadirDepth)) * gndScale +
        tuning.groundHorizonRibbonRgb[2] * horizonRibbon * (0.35 + 0.65 * solarAzWeight);

      const finalR = Math.max(0, gndR + (skyR - gndR) * aboveHorizon);
      const finalG = Math.max(0, gndG + (skyG - gndG) * aboveHorizon);
      const finalB = Math.max(0, gndB + (skyB - gndB) * aboveHorizon);

      const o = rowOff + x * 4;
      outHalf[o] = toHalf(Math.min(65000, finalR));
      outHalf[o + 1] = toHalf(Math.min(65000, finalG));
      outHalf[o + 2] = toHalf(Math.min(65000, finalB));
      outHalf[o + 3] = oneHalf;
    }
  }
}

function createHdrEquirectDataTexture(data: Uint16Array, width: number, height: number, name: string): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.name = name;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Q1 Universal Runtime Module (`src/runtime/PhysicalSkyPMREM.ts`):
 *
 * Dual-backend (`WebGPURenderer` + WebGL2 fallback), 100% offline (`0` external network requests)
 * physical HDR atmospheric sky synthesizer + synchronous `PMREMGenerator` environment baker.
 *
 * - Supports `'golden-hour'` (`018` low `19°` amber-gold sunset, warm horizon scattering, cool deep zenith)
 *   and `'anime-cerulean'` (`017` vivid Makoto Shinkai cerulean zenith, luminous horizon haze, crisp cumulus bands).
 * - Uses continuous multi-lobe Henyey-Greenstein Mie forward-scattering solar glare (never a hard white sticker disc).
 * - Synchronously bakes an HDR `PMREMGenerator` cubemap for `scene.environment` so metallic rails, brushed stainless
 *   steel, E233 train glass, wet puddles, and grazing platform tiles catch physically-based Fresnel specular highlights.
 * - `updateSun(azimuthDeg, elevationDeg)` updates the sky texture in-place AND re-bakes `scene.environment` so `+90°`
 *   Relight rotates both sky backdrop and specular IBL seamlessly.
 */
export function createPhysicalSkyPMREM(
  renderer: WebGPURenderer,
  options: PhysicalSkyPMREMOptions = {},
): PhysicalSkyPMREMHandle {
  let activePreset: PhysicalSkyPreset = options.preset ?? 'golden-hour';
  let tuning = PRESET_TUNINGS[activePreset];
  let currentAzimuthDeg = options.sunAzimuthDeg ?? tuning.defaultAzimuthDeg;
  let currentElevationDeg = options.sunElevationDeg ?? tuning.defaultElevationDeg;

  const skyWidth = Math.max(256, options.width ?? 1024);
  const skyHeight = Math.max(128, Math.floor(skyWidth / 2));
  const pmremWidth = Math.min(512, skyWidth);
  const pmremHeight = Math.floor(pmremWidth / 2);

  const skyTrig = buildTrigTables(skyWidth, skyHeight);
  const pmremTrig = pmremWidth === skyWidth ? skyTrig : buildTrigTables(pmremWidth, pmremHeight);

  const skyHalfBuffer = new Uint16Array(skyWidth * skyHeight * 4);
  const pmremHalfBuffer = new Uint16Array(pmremWidth * pmremHeight * 4);

  const equirectTexture = createHdrEquirectDataTexture(
    skyHalfBuffer,
    skyWidth,
    skyHeight,
    `physical-sky-equirect/${activePreset}`,
  );
  const pmremSourceTexture = createHdrEquirectDataTexture(
    pmremHalfBuffer,
    pmremWidth,
    pmremHeight,
    `physical-sky-pmrem-src/${activePreset}`,
  );

  const pmremGenerator = new PMREMGenerator(renderer);
  const sunDirection = new THREE.Vector3();

  // Optional BackSide TSL sky dome mesh sampling the live HDR equirectangular sky texture
  const domeRadius = options.domeRadius ?? 180;
  const domeGeometry = new THREE.SphereGeometry(domeRadius, 48, 24);
  const domeMaterial = new MeshBasicNodeMaterial({
    name: 'physical_sky_dome_mat',
    side: THREE.BackSide,
    depthWrite: false,
  });
  domeMaterial.colorNode = texture(equirectTexture, equirectUV(positionWorldDirection)).rgb;
  domeMaterial.fog = false;

  const skyDome = new THREE.Mesh(domeGeometry, domeMaterial);
  skyDome.name = 'physicalSkyDome';
  skyDome.renderOrder = -100;
  skyDome.frustumCulled = false;
  skyDome.userData.isSkyDome = true;
  skyDome.userData.skipContactAo = true;

  let pmremTarget: THREE.RenderTarget | null = null;
  let currentEnvMap: THREE.Texture = equirectTexture;
  let boundScene: THREE.Scene | null = options.scene ?? null;
  let applyBgPref = options.applyBackground ?? true;
  let attachDomePref = options.attachSkyDome ?? false;
  let envIntensityPref = options.environmentIntensity ?? tuning.defaultEnvIntensity;
  let bgIntensityPref = options.backgroundIntensity ?? 1.0;
  let lastBakeMs = 0;
  let disposed = false;

  const syncBoundScene = (): void => {
    if (!boundScene) return;
    boundScene.environment = currentEnvMap;
    boundScene.environmentIntensity = envIntensityPref;
    boundScene.environmentRotation.set(0, 0, 0);

    if (attachDomePref) {
      if (skyDome.parent !== boundScene) {
        boundScene.add(skyDome);
      }
    } else if (applyBgPref) {
      // Only overwrite `scene.background` if not currently swapped to a solid diagnostic Color by an AOV pass,
      // or during initial attachment. Note `equirectTexture` is mutated in-place so saved references stay live!
      if (boundScene.background === null || boundScene.background === equirectTexture) {
        boundScene.background = equirectTexture;
      }
      boundScene.backgroundIntensity = bgIntensityPref;
      boundScene.backgroundRotation.set(0, 0, 0);
    }
  };

  const bakeNow = (): void => {
    if (disposed) return;
    const t0 = performance.now();
    tuning = PRESET_TUNINGS[activePreset];
    physicalSkySunDirection(currentAzimuthDeg, currentElevationDeg, sunDirection);

    synthesizeEquirectSkyHalfFloat(skyHalfBuffer, skyTrig, tuning, sunDirection, 1.0);
    equirectTexture.name = `physical-sky-equirect/${activePreset}`;
    equirectTexture.needsUpdate = true;

    // Attenuated lower-hemisphere ground bounce copy for PMREM specular contrast on vertical metals & glass
    synthesizeEquirectSkyHalfFloat(pmremHalfBuffer, pmremTrig, tuning, sunDirection, 0.55);
    pmremSourceTexture.needsUpdate = true;

    const nextTarget = pmremGenerator.fromEquirectangular(pmremSourceTexture);
    const prevTarget = pmremTarget;
    pmremTarget = nextTarget;
    currentEnvMap = nextTarget.texture;
    currentEnvMap.name = `physical-sky-pmrem/${activePreset}`;

    syncBoundScene();

    if (prevTarget) {
      prevTarget.dispose();
    }
    lastBakeMs = Math.round((performance.now() - t0) * 100) / 100;
  };

  // Initial synchronous bake
  if (boundScene && applyBgPref && !attachDomePref) {
    boundScene.background = equirectTexture;
  }
  bakeNow();

  return {
    get preset(): PhysicalSkyPreset {
      return activePreset;
    },
    get azimuthDeg(): number {
      return currentAzimuthDeg;
    },
    get elevationDeg(): number {
      return currentElevationDeg;
    },
    get sunDirection(): THREE.Vector3 {
      return sunDirection;
    },
    get envMap(): THREE.Texture {
      return currentEnvMap;
    },
    get equirectTexture(): THREE.DataTexture {
      return equirectTexture;
    },
    get skyDome(): THREE.Mesh {
      return skyDome;
    },
    get bakeMs(): number {
      return lastBakeMs;
    },
    updateSun(azimuthDeg: number, elevationDeg?: number): void {
      currentAzimuthDeg = azimuthDeg;
      if (elevationDeg !== undefined) {
        currentElevationDeg = elevationDeg;
      }
      bakeNow();
    },
    setPreset(preset: PhysicalSkyPreset, azimuthDeg?: number, elevationDeg?: number): void {
      activePreset = preset;
      const nextTuning = PRESET_TUNINGS[preset];
      currentAzimuthDeg = azimuthDeg ?? nextTuning.defaultAzimuthDeg;
      currentElevationDeg = elevationDeg ?? nextTuning.defaultElevationDeg;
      if (options.environmentIntensity === undefined) {
        envIntensityPref = nextTuning.defaultEnvIntensity;
      }
      bakeNow();
    },
    applyToScene(scene: THREE.Scene, opts: ApplyPhysicalSkySceneOptions = {}): void {
      boundScene = scene;
      if (opts.applyBackground !== undefined) applyBgPref = opts.applyBackground;
      if (opts.attachSkyDome !== undefined) attachDomePref = opts.attachSkyDome;
      if (opts.environmentIntensity !== undefined) envIntensityPref = opts.environmentIntensity;
      if (opts.backgroundIntensity !== undefined) bgIntensityPref = opts.backgroundIntensity;
      if (applyBgPref && !attachDomePref) {
        scene.background = equirectTexture;
      }
      syncBoundScene();
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (skyDome.parent) {
        skyDome.parent.remove(skyDome);
      }
      if (boundScene) {
        if (boundScene.environment === currentEnvMap) {
          boundScene.environment = null;
        }
        if (boundScene.background === equirectTexture) {
          boundScene.background = null;
        }
      }
      pmremTarget?.dispose();
      pmremTarget = null;
      pmremSourceTexture.dispose();
      equirectTexture.dispose();
      domeGeometry.dispose();
      domeMaterial.dispose();
      pmremGenerator.dispose();
    },
  };
}
