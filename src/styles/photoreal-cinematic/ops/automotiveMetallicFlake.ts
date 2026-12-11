import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import {
  abs,
  clamp,
  dot,
  float,
  mix,
  normalLocal,
  normalView,
  positionLocal,
  positionViewDirection,
  pow,
  saturate,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import { aaFactor, bumpNormal, lutFbm, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

export type PaintSwatchId =
  | 'rossoCorsa'
  | 'midnightSapphire'
  | 'gunmetalTitanium'
  | 'solarGold'
  | 'glacierPearl';

export interface PaintSwatchSpec {
  readonly id: PaintSwatchId;
  readonly label: string;
  readonly baseHex: string;
  readonly flopHex: string;
  readonly flakeTintHex: string;
  readonly metalness: number;
  readonly flakeIntensity: number;
  readonly clearcoatRoughness: number;
  readonly roughnessRange: readonly [number, number];
}

/** Canonical 5 live hypercar paint swatches for LookDev & interactive HUD switching. */
export const AUTOMOTIVE_PAINT_SWATCHES: Readonly<Record<PaintSwatchId, PaintSwatchSpec>> = {
  rossoCorsa: {
    id: 'rossoCorsa',
    label: 'Rosso Corsa',
    baseHex: '#c80e16',
    flopHex: '#520308',
    flakeTintHex: '#ff5244',
    metalness: 0.52,
    flakeIntensity: 0.78,
    clearcoatRoughness: 0.035,
    roughnessRange: [0.16, 0.28],
  },
  midnightSapphire: {
    id: 'midnightSapphire',
    label: 'Midnight Sapphire',
    baseHex: '#0a3a8c',
    flopHex: '#030d2b',
    flakeTintHex: '#4da8ff',
    metalness: 0.68,
    flakeIntensity: 0.92,
    clearcoatRoughness: 0.03,
    roughnessRange: [0.14, 0.26],
  },
  gunmetalTitanium: {
    id: 'gunmetalTitanium',
    label: 'Gunmetal Titanium',
    baseHex: '#434a54',
    flopHex: '#171b21',
    flakeTintHex: '#b8cadb',
    metalness: 0.82,
    flakeIntensity: 0.95,
    clearcoatRoughness: 0.04,
    roughnessRange: [0.18, 0.30],
  },
  solarGold: {
    id: 'solarGold',
    label: 'Solar Gold',
    baseHex: '#e09a12',
    flopHex: '#633302',
    flakeTintHex: '#ffe378',
    metalness: 0.74,
    flakeIntensity: 0.88,
    clearcoatRoughness: 0.032,
    roughnessRange: [0.15, 0.27],
  },
  glacierPearl: {
    id: 'glacierPearl',
    label: 'Glacier Pearl',
    baseHex: '#dfe7ee',
    flopHex: '#8da6be',
    flakeTintHex: '#ffffff',
    metalness: 0.36,
    flakeIntensity: 0.72,
    clearcoatRoughness: 0.025,
    roughnessRange: [0.14, 0.24],
  },
};

export const PAINT_SWATCH_ORDER: ReadonlyArray<PaintSwatchId> = [
  'rossoCorsa',
  'midnightSapphire',
  'gunmetalTitanium',
  'solarGold',
  'glacierPearl',
];

export interface AutomotiveFlakeTextureBundle {
  /**
   * 512x512 seamless RGBA8 Metallic Flake + Clearcoat Orange-Peel Map:
   * - R: discrete aluminum micro-flake glint intensity (sharp bright peaks)
   * - G: flake orientation tilt X (for subtle basecoat normal sparkle)
   * - B: flake orientation tilt Y / color-temperature scatter
   * - A: subtle long-wave factory lacquer orange-peel height (clearcoat normal)
   */
  readonly flakeTex: THREE.DataTexture;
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

let cachedFlakeBundle: AutomotiveFlakeTextureBundle | null = null;

/**
 * Startup-baked 512x512 seamless Metallic Flake + Clearcoat Orange-Peel `DataTexture`.
 * Zero runtime `mx_noise_float` loops; hardware mipmapped & 8x anisotropic across WebGPU & WebGL2.
 */
export function getAutomotiveFlakeTextures(): AutomotiveFlakeTextureBundle {
  if (cachedFlakeBundle) return cachedFlakeBundle;
  const t0 = performance.now();

  const peel16 = makePeriodicGrid(16, 101);
  const peel32 = makePeriodicGrid(32, 223);
  const peel64 = makePeriodicGrid(64, 349);

  // Voronoi-cell micro-flakes on a 128x128 periodic grid so every flake is a crisp metallic platelet
  const cellN = 128;
  const cellOffX = new Float32Array(cellN * cellN);
  const cellOffY = new Float32Array(cellN * cellN);
  const cellGlint = new Float32Array(cellN * cellN);
  const cellTiltX = new Float32Array(cellN * cellN);
  const cellTiltY = new Float32Array(cellN * cellN);
  for (let cy = 0; cy < cellN; cy++) {
    for (let cx = 0; cx < cellN; cx++) {
      const idx = cy * cellN + cx;
      cellOffX[idx] = hash2(cx, cy, 401);
      cellOffY[idx] = hash2(cx, cy, 509);
      const r = hash2(cx, cy, 613);
      // Sparse high-glint metallic platelets + mid-shimmer background aluminum dust
      cellGlint[idx] = r > 0.86 ? 0.72 + (r - 0.86) * 2.0 : 0.14 + r * 0.42;
      cellTiltX[idx] = hash2(cx, cy, 719);
      cellTiltY[idx] = hash2(cx, cy, 827);
    }
  }

  const data = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const invSize = 1 / TEX_SIZE;
  const cellMask = cellN - 1;

  for (let y = 0; y < TEX_SIZE; y++) {
    const v = y * invSize;
    const fy = v * cellN;
    const baseCy = Math.floor(fy);
    const rowOff = y * TEX_SIZE;

    for (let x = 0; x < TEX_SIZE; x++) {
      const u = x * invSize;
      const fx = u * cellN;
      const baseCx = Math.floor(fx);

      let minD2 = 1e9;
      let winIdx = 0;
      for (let oy = -1; oy <= 1; oy++) {
        const cy = (baseCy + oy) & cellMask;
        for (let ox = -1; ox <= 1; ox++) {
          const cx = (baseCx + ox) & cellMask;
          const idx = cy * cellN + cx;
          const px = baseCx + ox + cellOffX[idx];
          const py = baseCy + oy + cellOffY[idx];
          const dx = px - fx;
          const dy = py - fy;
          const d2 = dx * dx + dy * dy;
          if (d2 < minD2) {
            minD2 = d2;
            winIdx = idx;
          }
        }
      }

      const pxNoise = hash2(x, y, 911);
      const flakeIntensity = Math.min(1, cellGlint[winIdx] * 0.82 + (pxNoise > 0.92 ? 0.35 : 0));
      const tiltX = cellTiltX[winIdx];
      const tiltY = cellTiltY[winIdx];

      // Subtle low-amplitude factory clearcoat orange-peel waviness
      const peel =
        samplePeriodic(peel16, 16, u, v) * 0.48 +
        samplePeriodic(peel32, 32, u, v) * 0.34 +
        samplePeriodic(peel64, 64, u, v) * 0.18;

      const idx4 = (rowOff + x) * 4;
      data[idx4] = clampByte(flakeIntensity);
      data[idx4 + 1] = clampByte(tiltX);
      data[idx4 + 2] = clampByte(tiltY);
      data[idx4 + 3] = clampByte(peel);
    }
  }

  const flakeTex = new THREE.DataTexture(data, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  flakeTex.name = 'photoreal-cinematic/automotive-flake-512';
  flakeTex.wrapS = THREE.RepeatWrapping;
  flakeTex.wrapT = THREE.RepeatWrapping;
  flakeTex.minFilter = THREE.LinearMipmapLinearFilter;
  flakeTex.magFilter = THREE.LinearFilter;
  flakeTex.generateMipmaps = true;
  flakeTex.anisotropy = 8;
  flakeTex.colorSpace = THREE.NoColorSpace;
  flakeTex.needsUpdate = true;

  cachedFlakeBundle = {
    flakeTex,
    bakeMs: Math.round(performance.now() - t0),
    size: TEX_SIZE,
  };
  return cachedFlakeBundle;
}

export interface AutomotiveMetallicFlakeUniforms {
  baseColor: { value: THREE.Color };
  flopColor: { value: THREE.Color };
  flakeTint: { value: THREE.Color };
  metalness: { value: number };
  flakeIntensity: { value: number };
  clearcoatRoughness: { value: number };
  wetness: { value: number };
  applySwatch(id: PaintSwatchId): void;
}

export interface AutomotiveMetallicFlakeParams {
  /** Initial paint swatch preset (default `'rossoCorsa'`). */
  swatch?: PaintSwatchId;
  /** Optional local coordinate node (defaults to `positionLocal` so paint stays locked to moving cars). */
  localPos?: V3;
  /** Optional local normal node for triplanar projection (defaults to `normalLocal`). */
  localNormal?: V3;
  /** Flake tile scale in cycles/metre (default `6.5`). */
  flakeScale?: number;
  /** Clearcoat orange-peel height amplitude in metres (default `0.00018`). */
  orangePeelAmp?: number;
  /** Initial wetness beading factor in `[0, 1]` (default `0.35`). */
  wetness?: number;
}

export interface AutomotiveMetallicFlakeResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  baseNormal: V3;
  clearcoat: number;
  clearcoatRoughness: F;
  clearcoatNormal: V3;
  specularIntensity: F;
  specularColor: V3;
  uniforms: AutomotiveMetallicFlakeUniforms;
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): Dual-Layer Automotive Metallic Flake & Clearcoat.
 *
 * - Startup-baked 512x512 Voronoi metallic micro-flake + factory lacquer orange-peel `DataTexture`
 *   projected triplanarly in object-local space (zero UV distortion, zero sliding while driving).
 * - Physically-motivated viewing-angle pearlescent flop (`baseColor` -> `flopColor` at grazing angles).
 * - Crisp `clearcoat: 1.0` specular topcoat + subtle orange-peel micro-undulation.
 * - Live uniform-driven swatch switching across 5 Ferrari/Hypercar finishes without recompiling shaders!
 */
export function automotiveMetallicFlake(
  params: AutomotiveMetallicFlakeParams = {},
): AutomotiveMetallicFlakeResult {
  const spec = AUTOMOTIVE_PAINT_SWATCHES[params.swatch ?? 'rossoCorsa'];
  const P = params.localPos ?? positionLocal;
  const N = params.localNormal ?? normalLocal;
  const scale = params.flakeScale ?? 6.5;
  const peelAmp = params.orangePeelAmp ?? 0.00018;

  const uBase = uniform(new THREE.Color(spec.baseHex));
  const uFlop = uniform(new THREE.Color(spec.flopHex));
  const uFlakeTint = uniform(new THREE.Color(spec.flakeTintHex));
  const uMetalness = uniform(spec.metalness);
  const uFlakeInt = uniform(spec.flakeIntensity);
  const uCoatRough = uniform(spec.clearcoatRoughness);
  const uWetness = uniform(params.wetness ?? 0.35);

  const { flakeTex } = getAutomotiveFlakeTextures();

  // Triplanar weights in car-local space so hood, fenders, doors, and roof share uniform flake density
  const an = abs(N);
  const wSum = an.x.add(an.y).add(an.z).max(0.001);
  const w = an.div(wSum);

  const uvXY = vec2(P.x, P.y).mul(scale);
  const uvXZ = vec2(P.x, P.z).mul(scale);
  const uvYZ = vec2(P.z, P.y).mul(scale);

  const sXY = texture(flakeTex, uvXY);
  const sXZ = texture(flakeTex, uvXZ);
  const sYZ = texture(flakeTex, uvYZ);
  const sample = sYZ.mul(w.x).add(sXZ.mul(w.y)).add(sXY.mul(w.z));

  // Secondary micro-peel scale for subtle clearcoat reflection ripple
  const peelSample = texture(flakeTex, uvXZ.mul(0.32)).a.mul(w.y)
    .add(texture(flakeTex, uvXY.mul(0.32)).a.mul(w.z))
    .add(texture(flakeTex, uvYZ.mul(0.32)).a.mul(w.x));

  const flakeRaw = sample.r;
  const tiltVal = sample.g.sub(0.5);
  const aaMicro = aaFactor(260);
  const aaPeel = aaFactor(40);

  // Viewing-angle pearlescent flop: deep rich saturation at grazing angles, bright metallic core face-on
  const ndv = saturate(dot(normalView, positionViewDirection));
  const flopCurve = pow(ndv, 0.72);
  const baseFlop = mix(uFlop, uBase, flopCurve);

  // Micro-flake sparkle flares strongly near grazing-mid specular angles
  const flakeSpark = smoothstep(0.54, 0.94, flakeRaw).mul(uFlakeInt).mul(aaMicro);
  const macroShift = lutFbm(P.mul(1.8), 2).mul(0.028).add(1.0);
  const albedo = baseFlop
    .mul(macroShift)
    .add(uFlakeTint.mul(flakeSpark.mul(0.28).mul(float(0.35).add(ndv.mul(0.65)))));

  // Basecoat roughness varies with micro-flake orientation (non-degenerate roughness σ > 0)
  const microLut = lutNoise(P.mul(4.5)).mul(0.5).add(0.5);
  const roughness = clamp(
    mix(float(spec.roughnessRange[0]), float(spec.roughnessRange[1]), microLut.mul(0.55).add(flakeRaw.mul(0.45)))
      .sub(flakeSpark.mul(0.06)),
    0.10,
    0.38,
  );

  // Basecoat normal carries subtle micro-flake platelet sparkle; clearcoat normal carries faint orange-peel
  const baseHeight = tiltVal.mul(0.00012).mul(aaMicro).add(peelSample.sub(0.5).mul(peelAmp * 0.45));
  const baseNormal = bumpNormal(baseHeight);

  const wetBead = smoothstep(0.62, 0.88, lutNoise(P.mul(28.0)).mul(0.5).add(0.5)).mul(uWetness).mul(aaFactor(28));
  const clearcoatHeight = peelSample.sub(0.5).mul(peelAmp).mul(aaPeel).add(wetBead.mul(0.00035));
  const clearcoatNormal = bumpNormal(clearcoatHeight);
  const clearcoatRoughness = clamp(
    uCoatRough.add(peelSample.sub(0.5).mul(0.014)).add(wetBead.mul(0.015)),
    0.015,
    0.12,
  );

  const specularIntensity = float(1.0);
  const specularColor = mix(vec3(1.0), uFlakeTint.mul(1.45), flakeSpark.mul(0.65));

  const uniforms: AutomotiveMetallicFlakeUniforms = {
    baseColor: uBase,
    flopColor: uFlop,
    flakeTint: uFlakeTint,
    metalness: uMetalness,
    flakeIntensity: uFlakeInt,
    clearcoatRoughness: uCoatRough,
    wetness: uWetness,
    applySwatch(id: PaintSwatchId) {
      const next = AUTOMOTIVE_PAINT_SWATCHES[id];
      uBase.value.set(next.baseHex);
      uFlop.value.set(next.flopHex);
      uFlakeTint.value.set(next.flakeTintHex);
      uMetalness.value = next.metalness;
      uFlakeInt.value = next.flakeIntensity;
      uCoatRough.value = next.clearcoatRoughness;
    },
  };

  return {
    albedo,
    roughness,
    metalness: uMetalness,
    baseNormal,
    clearcoat: 1.0,
    clearcoatRoughness,
    clearcoatNormal,
    specularIntensity,
    specularColor,
    uniforms,
  };
}
