import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import {
  abs,
  atan,
  clamp,
  float,
  length,
  mix,
  normalLocal,
  positionLocal,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import { aaFactor, bumpNormal, lutFbm, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

export interface RubberTreadTextureBundle {
  /**
   * 512x512 seamless RGBA8 Performance Tire Tread & Vulcanized Micro-Porous Rubber Map:
   * - R: tread block relief (circumferential rain channels + diagonal sipes + micro rubber grain)
   * - G: vulcanized porous rubber grit & shoulder wear scuff mask
   * - B: sidewall / shoulder abrasion brightness variation (slate rubber dust vs deep groove black)
   * - A: micro-roughness map (worn glossy tread shoulder vs matte sipes & dusty sidewall)
   */
  readonly treadTex: THREE.DataTexture;
  readonly bakeMs: number;
  readonly size: number;
}

const TEX_SIZE = 512;

function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function makePeriodicGrid(period: number, seed: number): Float32Array {
  const arr = new Float32Array(period * period);
  for (let y = 0; y < period; y++) {
    for (let x = 0; x < period; x++) {
      arr[y * period + x] = hash2(x, y, seed);
    }
  }
  return arr;
}

function samplePeriodic(grid: Float32Array, period: number, u: number, v: number): number {
  const pm = period - 1;
  const fx = u * period;
  const fy = v * period;
  const x0 = Math.floor(fx) & pm;
  const y0 = Math.floor(fy) & pm;
  const x1 = (x0 + 1) & pm;
  const y1 = (y0 + 1) & pm;
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const r0 = y0 * period;
  const r1 = y1 * period;
  const a = grid[r0 + x0] + (grid[r0 + x1] - grid[r0 + x0]) * sx;
  const b = grid[r1 + x0] + (grid[r1 + x1] - grid[r1 + x0]) * sx;
  return a + (b - a) * sy;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
}

let cachedRubberBundle: RubberTreadTextureBundle | null = null;

/**
 * Startup-baked 512x512 seamless Performance Tire Tread & Vulcanized Rubber `DataTexture`.
 * Combines 4 circumferential Pirelli P-Zero rain channels, angled shoulder drainage sipes,
 * micro-porous vulcanized rubber grain, and track-shoulder scuff contrast.
 */
export function getRubberTreadTextures(): RubberTreadTextureBundle {
  if (cachedRubberBundle) return cachedRubberBundle;
  const t0 = performance.now();

  const g32 = makePeriodicGrid(32, 601);
  const g128 = makePeriodicGrid(128, 709);
  const data = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const invSize = 1 / TEX_SIZE;

  // 4 circumferential main rain grooves across tire width (u in [0, 1])
  const grooves = [0.24, 0.42, 0.58, 0.76];
  const grooveHalfW = 0.024;

  for (let y = 0; y < TEX_SIZE; y++) {
    const v = y * invSize; // circumferential coordinate
    const rowOff = y * TEX_SIZE;

    for (let x = 0; x < TEX_SIZE; x++) {
      const u = x * invSize; // cross-tire width coordinate
      const n32 = samplePeriodic(g32, 32, u, v);
      const n128 = samplePeriodic(g128, 128, u, v);
      const grain = hash2(x, y, 811);
      const rubberPores = n128 * 0.55 + grain * 0.45;

      // Circumferential main rain grooves
      let blockH = 1.0;
      for (let gi = 0; gi < grooves.length; gi++) {
        const d = Math.abs(u - grooves[gi]);
        if (d < grooveHalfW * 1.4) {
          const edge = Math.max(0, Math.min(1, (d - grooveHalfW * 0.65) / (grooveHalfW * 0.75)));
          blockH = Math.min(blockH, 0.14 + edge * 0.86);
        }
      }

      // Angled chevron lateral sipes on outer shoulders & intermediate ribs (24 pitches per tile)
      const symU = Math.abs(u - 0.5);
      const sipePhase = ((v * 24.0 + symU * 5.2) % 1.0 + 1.0) % 1.0;
      if (symU > 0.14 && sipePhase < 0.14) {
        const sEdge = Math.abs(sipePhase - 0.07) / 0.07;
        const sipeCut = 0.28 + Math.pow(sEdge, 0.7) * 0.72;
        blockH = Math.min(blockH, sipeCut);
      }

      // Shoulder abrasion zone (heavy cornering scrubbing at outer tread shoulders u < 0.24 or u > 0.76)
      const shoulderWear = Math.max(0, Math.min(1, (symU - 0.24) / 0.22));
      const scuff = shoulderWear * (0.45 + 0.55 * n32) * blockH;

      const height = blockH * (0.82 + (rubberPores - 0.5) * 0.24) + (1.0 - blockH) * 0.08;
      const grit = rubberPores * 0.65 + scuff * 0.35;
      const tone = 0.38 + blockH * 0.36 + scuff * 0.22 + (rubberPores - 0.5) * 0.16;
      const rough = 0.78 - scuff * 0.22 + (1.0 - blockH) * 0.18 + (n128 - 0.5) * 0.14;

      const idx4 = (rowOff + x) * 4;
      data[idx4] = clampByte(height);
      data[idx4 + 1] = clampByte(grit);
      data[idx4 + 2] = clampByte(tone);
      data[idx4 + 3] = clampByte(rough);
    }
  }

  const treadTex = new THREE.DataTexture(data, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  treadTex.name = 'photoreal-cinematic/rubber-tread-wear-512';
  treadTex.wrapS = THREE.RepeatWrapping;
  treadTex.wrapT = THREE.RepeatWrapping;
  treadTex.minFilter = THREE.LinearMipmapLinearFilter;
  treadTex.magFilter = THREE.LinearFilter;
  treadTex.generateMipmaps = true;
  treadTex.anisotropy = 8;
  treadTex.colorSpace = THREE.NoColorSpace;
  treadTex.needsUpdate = true;

  cachedRubberBundle = {
    treadTex,
    bakeMs: Math.round(performance.now() - t0),
    size: TEX_SIZE,
  };
  return cachedRubberBundle;
}

export interface RubberTreadWearParams {
  /** Local position node (default `positionLocal`). */
  localPos?: V3;
  /** Local normal node (default `normalLocal`). */
  localNormal?: V3;
  /** Cylindrical mapping for real tire meshes (`true`) vs triplanar for LookDev spheres/plates (`false`). */
  cylindrical?: boolean;
  /** Tire half-width in metres (default `0.136` for Ferrari 458 tires). */
  tireHalfWidth?: number;
  /** Tire outer radius in metres (default `0.358`). */
  tireOuterRadius?: number;
  /** Wet-track tire sheen in `[0, 1]` (default `0.55`). */
  wetness?: number;
  /** Dust / shoulder wear tint strength in `[0, 1]` (default `0.35`). */
  wearStrength?: number;
}

export interface RubberTreadWearResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  normal: V3;
  height: F;
  wetnessUniform: { value: number };
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): Micro-Porous Vulcanized Tire Rubber, Tread Sipes & Wet Sheen.
 *
 * Uses cylindrical local coordinates on wheel meshes (`atan(z, y)` × axle `x`) so tread channels
 * wrap cleanly around the rolling circumference and transition seamlessly into micro-grained sidewalls.
 */
export function rubberTreadWear(params: RubberTreadWearParams = {}): RubberTreadWearResult {
  const P = params.localPos ?? positionLocal;
  const N = params.localNormal ?? normalLocal;
  const cylindrical = params.cylindrical ?? true;
  const halfW = params.tireHalfWidth ?? 0.136;
  const outerR = params.tireOuterRadius ?? 0.358;
  const uWet = uniform(params.wetness ?? 0.55);
  const wearStr = params.wearStrength ?? 0.35;

  const { treadTex } = getRubberTreadTextures();

  let treadSample: Node<'vec4'>;
  let treadBandMask: F;

  if (cylindrical) {
    const r = length(vec2(P.y, P.z));
    const angle = atan(P.z, P.y).div(Math.PI * 2).add(0.5);
    const widthU = clamp(P.x.div(halfW * 2).add(0.5), 0.0, 1.0);
    // Tread zone sits near outer circumference; sidewalls sit at smaller radii with concentric rib bands
    treadBandMask = smoothstep(outerR * 0.85, outerR * 0.92, r);
    const treadUv = vec2(widthU, angle.mul(4.0));
    const sideRadial = clamp(r.sub(0.275).div(0.085), 0.0, 1.0);
    const sideUv = vec2(sideRadial.mul(1.8), angle.mul(6.0));
    const sTread = texture(treadTex, treadUv);
    const sSide = texture(treadTex, sideUv);
    treadSample = mix(sSide, sTread, treadBandMask);
  } else {
    const an = abs(N);
    const wSum = an.x.add(an.y).add(an.z).max(0.001);
    const w = an.div(wSum);
    treadSample = texture(treadTex, vec2(P.z, P.y).mul(1.8)).mul(w.x)
      .add(texture(treadTex, vec2(P.x, P.z).mul(1.8)).mul(w.y))
      .add(texture(treadTex, vec2(P.x, P.y).mul(1.8)).mul(w.z));
    treadBandMask = float(1.0);
  }

  const treadH = treadSample.r;
  const grit = treadSample.g;
  const tone = treadSample.b;
  const roughMap = treadSample.a;

  const macroDust = lutFbm(P.mul(4.2), 2).mul(0.5).add(0.5);
  // Rich dark vulcanized charcoal rubber (#101113 -> #181a1e, NEVER light-grey plastic!)
  const deepRubber = vec3(0.0065, 0.0070, 0.0080);
  const vulcanizedMid = vec3(0.0135, 0.0142, 0.0160);
  const wornShoulder = vec3(0.026, 0.025, 0.024);

  // Subtle concentric sidewall rib & micro-porous molding grain near outer sidewall
  const sidewallGrain = lutNoise(P.mul(84.0)).mul(0.5).add(0.5);
  const shoulderDust = mix(float(0.18), float(1.0), treadBandMask);

  let albedo = mix(deepRubber, vulcanizedMid, tone.mul(0.75).add(sidewallGrain.mul(0.25)));
  albedo = mix(albedo, wornShoulder, grit.mul(macroDust).mul(wearStr).mul(shoulderDust));
  // Wet road film darkens porous rubber slightly (Lagarde porosity rule)
  albedo = albedo.mul(mix(float(1.0), float(0.70), uWet.mul(treadBandMask.mul(0.75).add(0.25))));

  // Authentic matte vulcanized rubber roughness (0.74-0.88 dry -> never shiny grey plastic!)
  const dryRough = clamp(mix(float(0.74), float(0.88), roughMap.mul(0.72).add(sidewallGrain.mul(0.28))), 0.72, 0.90);
  const wetRough = clamp(mix(float(0.26), float(0.52), roughMap), 0.24, 0.58);
  const roughness = mix(dryRough, wetRough, uWet.mul(treadBandMask.mul(0.7).add(0.3)));

  const metalness = float(0.01);
  const aa = aaFactor(150);
  const microPore = lutNoise(P.mul(72.0)).mul(0.0011);
  const height = treadH.sub(0.5).mul(mix(float(0.0028), float(0.0088), treadBandMask)).add(microPore).mul(aa);
  const normal = bumpNormal(height);

  return {
    albedo,
    roughness,
    metalness,
    normal,
    height,
    wetnessUniform: uWet,
  };
}
