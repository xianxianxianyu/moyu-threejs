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
  positionWorld,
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
  | 'grigioSilverstone'
  | 'bluTourDeFrance'
  | 'neroDaytona'
  | 'gialloModena'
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

/** Canonical OEM & Hypercar paint swatches for LookDev & interactive HUD switching. */
export const AUTOMOTIVE_PAINT_SWATCHES: Readonly<Record<PaintSwatchId, PaintSwatchSpec>> = {
  rossoCorsa: {
    id: 'rossoCorsa',
    label: 'Rosso Corsa',
    baseHex: '#ab0810',
    flopHex: '#280104',
    flakeTintHex: '#ff3a2e',
    metalness: 0.44,
    flakeIntensity: 0.66,
    clearcoatRoughness: 0.028,
    roughnessRange: [0.15, 0.26],
  },
  grigioSilverstone: {
    id: 'grigioSilverstone',
    label: 'Grigio Silverstone',
    baseHex: '#4b525c',
    flopHex: '#15181e',
    flakeTintHex: '#c6d4e2',
    metalness: 0.84,
    flakeIntensity: 0.94,
    clearcoatRoughness: 0.035,
    roughnessRange: [0.16, 0.28],
  },
  bluTourDeFrance: {
    id: 'bluTourDeFrance',
    label: 'Blu Tour de France',
    baseHex: '#0b2b6e',
    flopHex: '#030a22',
    flakeTintHex: '#4f9dff',
    metalness: 0.72,
    flakeIntensity: 0.90,
    clearcoatRoughness: 0.030,
    roughnessRange: [0.14, 0.25],
  },
  neroDaytona: {
    id: 'neroDaytona',
    label: 'Nero Daytona',
    baseHex: '#111318',
    flopHex: '#030406',
    flakeTintHex: '#8a95a6',
    metalness: 0.78,
    flakeIntensity: 0.82,
    clearcoatRoughness: 0.026,
    roughnessRange: [0.14, 0.24],
  },
  gialloModena: {
    id: 'gialloModena',
    label: 'Giallo Modena',
    baseHex: '#d99a08',
    flopHex: '#593302',
    flakeTintHex: '#ffe36e',
    metalness: 0.46,
    flakeIntensity: 0.64,
    clearcoatRoughness: 0.030,
    roughnessRange: [0.15, 0.26],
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

/** Legacy 5-swatch order preserved for 012/013 compatibility. */
export const PAINT_SWATCH_ORDER: ReadonlyArray<PaintSwatchId> = [
  'rossoCorsa',
  'midnightSapphire',
  'gunmetalTitanium',
  'solarGold',
  'glacierPearl',
];

/** Authentic 5 Maranello Ferrari OEM swatches for GT7 Scapes / Photoreal Benchmark showcases. */
export const FERRARI_OEM_SWATCH_ORDER: ReadonlyArray<PaintSwatchId> = [
  'rossoCorsa',
  'grigioSilverstone',
  'bluTourDeFrance',
  'neroDaytona',
  'gialloModena',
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
  /**
   * 512x512 seamless tangent-space clearcoat orange-peel normal map for optional
   * `clearcoatNormalMap` + `clearcoatNormalScale` binding on UV-mapped car bodies.
   */
  readonly orangePeelNormalTex: THREE.DataTexture;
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
 * Startup-baked 512x512 seamless Metallic Flake + Clearcoat Orange-Peel `DataTexture` bundle.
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
      cellGlint[idx] = r > 0.85 ? 0.74 + (r - 0.85) * 1.9 : 0.12 + r * 0.40;
      cellTiltX[idx] = hash2(cx, cy, 719);
      cellTiltY[idx] = hash2(cx, cy, 827);
    }
  }

  const data = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const peelHeight = new Float32Array(TEX_SIZE * TEX_SIZE);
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
      const flakeIntensity = Math.min(1, cellGlint[winIdx] * 0.84 + (pxNoise > 0.91 ? 0.34 : 0));
      const tiltX = cellTiltX[winIdx];
      const tiltY = cellTiltY[winIdx];

      // Subtle low-amplitude factory clearcoat orange-peel waviness
      const peel =
        samplePeriodic(peel16, 16, u, v) * 0.50 +
        samplePeriodic(peel32, 32, u, v) * 0.34 +
        samplePeriodic(peel64, 64, u, v) * 0.16;
      peelHeight[rowOff + x] = peel;

      const idx4 = (rowOff + x) * 4;
      data[idx4] = clampByte(flakeIntensity);
      data[idx4 + 1] = clampByte(tiltX);
      data[idx4 + 2] = clampByte(tiltY);
      data[idx4 + 3] = clampByte(peel);
    }
  }

  // Bake companion tangent-space normal map from `peelHeight` for direct clearcoatNormalMap usage
  const normalData = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const mask = TEX_SIZE - 1;
  const strength = 3.2;
  for (let y = 0; y < TEX_SIZE; y++) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    const row = y * TEX_SIZE;
    for (let x = 0; x < TEX_SIZE; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;
      const dx = (peelHeight[row + xp] - peelHeight[row + xm]) * strength;
      const dy = (peelHeight[yp * TEX_SIZE + x] - peelHeight[ym * TEX_SIZE + x]) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const o = (row + x) * 4;
      normalData[o] = clampByte(nx * invLen * 0.5 + 0.5);
      normalData[o + 1] = clampByte(ny * invLen * 0.5 + 0.5);
      normalData[o + 2] = clampByte(nz * invLen * 0.5 + 0.5);
      normalData[o + 3] = 255;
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

  const orangePeelNormalTex = new THREE.DataTexture(
    normalData,
    TEX_SIZE,
    TEX_SIZE,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  orangePeelNormalTex.name = 'photoreal-cinematic/clearcoat-orange-peel-normal-512';
  orangePeelNormalTex.wrapS = THREE.RepeatWrapping;
  orangePeelNormalTex.wrapT = THREE.RepeatWrapping;
  orangePeelNormalTex.minFilter = THREE.LinearMipmapLinearFilter;
  orangePeelNormalTex.magFilter = THREE.LinearFilter;
  orangePeelNormalTex.generateMipmaps = true;
  orangePeelNormalTex.anisotropy = 8;
  orangePeelNormalTex.colorSpace = THREE.NoColorSpace;
  orangePeelNormalTex.needsUpdate = true;

  cachedFlakeBundle = {
    flakeTex,
    orangePeelNormalTex,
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
  /** Flake tile scale in cycles/metre (default `7.2`). */
  flakeScale?: number;
  /** Clearcoat orange-peel height amplitude in metres (default `0.00022`). */
  orangePeelAmp?: number;
  /** Initial wetness beading factor in `[0, 1]` (default `0.0` for clean studio, set `>0` for wet rain). */
  wetness?: number;
  /** Lower-body rocker/sill ambient occlusion darkening strength in `[0, 1]` (default `0.42`). */
  rockerAoStrength?: number;
  /** World-Y height below which rocker AO ramps in, in metres (default `0.36`). */
  rockerAoHeight?: number;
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
 * Q3 Style Operator (`photoreal-cinematic`): Dual-Normal Automotive Metallic Flake,
 * Factory Clearcoat Orange-Peel & Lower-Body Rocker AO.
 *
 * - Startup-baked 512x512 Voronoi metallic micro-flake + factory lacquer orange-peel `DataTexture`
 *   projected triplanarly in object-local space (zero UV distortion, zero sliding while driving).
 * - Deep physical viewing-angle flop (`baseColor` -> deep rich `flopColor` at grazing Fresnel angles)
 *   so curves wrap with genuine photographic depth instead of flat bright plastic color.
 * - Dual-Normal Clearcoat: fine micro-flake platelet sparkle on the basecoat normal + authentic
 *   long-wave factory orange-peel micro-undulation on the clearcoat normal (`clearcoat: 1.0`).
 * - Subtle lower-body height AO darkening (`y < 0.36m`) anchoring rocker sills & splitters into the ground shadow.
 */
export function automotiveMetallicFlake(
  params: AutomotiveMetallicFlakeParams = {},
): AutomotiveMetallicFlakeResult {
  const spec = AUTOMOTIVE_PAINT_SWATCHES[params.swatch ?? 'rossoCorsa'];
  const P = params.localPos ?? positionLocal;
  const N = params.localNormal ?? normalLocal;
  const scale = params.flakeScale ?? 7.2;
  const peelAmp = params.orangePeelAmp ?? 0.00014;
  const rockerAoStrength = params.rockerAoStrength ?? 0.42;
  const rockerAoHeight = params.rockerAoHeight ?? 0.36;

  const uBase = uniform(new THREE.Color(spec.baseHex));
  const uFlop = uniform(new THREE.Color(spec.flopHex));
  const uFlakeTint = uniform(new THREE.Color(spec.flakeTintHex));
  const uMetalness = uniform(spec.metalness);
  const uFlakeInt = uniform(spec.flakeIntensity);
  const uCoatRough = uniform(spec.clearcoatRoughness);
  const uWetness = uniform(params.wetness ?? 0.0);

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

  // Secondary long-wave peel scale (~18-24cm wavelength -> authentic factory clearcoat orange peel!)
  const peelSample = texture(flakeTex, uvXZ.mul(0.28)).a.mul(w.y)
    .add(texture(flakeTex, uvXY.mul(0.28)).a.mul(w.z))
    .add(texture(flakeTex, uvYZ.mul(0.28)).a.mul(w.x));

  const flakeRaw = sample.r;
  const tiltVal = sample.g.sub(0.5).add(sample.b.sub(0.5).mul(0.45));
  const aaMicro = aaFactor(280);
  const aaPeel = aaFactor(42);

  // Physical viewing-angle flop: rich luminous basecore facing light, deep velvety flop at grazing angles
  const ndv = saturate(dot(normalView, positionViewDirection));
  const flopCurve = pow(ndv, 0.84);
  const grazingRich = pow(float(1).sub(ndv), 2.4);
  const baseFlop = mix(uFlop, uBase, flopCurve).mul(float(1).sub(grazingRich.mul(0.16)));

  // Lower-body height AO anchoring rocker sills, splitter lip & underbody curves into the dark contact shadow
  const rockerMask = float(1).sub(smoothstep(0.03, rockerAoHeight, positionWorld.y));
  const rockerAo = float(1).sub(rockerMask.mul(rockerAoStrength));

  // Micro-flake sparkle flares crisply in mid-to-direct light cone (catching sun / studio softbox highlights)
  const flakeSpark = smoothstep(0.56, 0.94, flakeRaw).mul(uFlakeInt).mul(aaMicro);
  const macroShift = lutFbm(P.mul(1.8), 2).mul(0.022).add(1.0);
  const albedo = baseFlop
    .mul(macroShift)
    .add(uFlakeTint.mul(flakeSpark.mul(0.26).mul(float(0.28).add(ndv.mul(0.72)))))
    .mul(rockerAo);

  // Basecoat roughness varies with micro-flake orientation (non-degenerate roughness σ > 0)
  const microLut = lutNoise(P.mul(4.5)).mul(0.5).add(0.5);
  const roughness = clamp(
    mix(float(spec.roughnessRange[0]), float(spec.roughnessRange[1]), microLut.mul(0.52).add(flakeRaw.mul(0.48)))
      .sub(flakeSpark.mul(0.055)),
    0.10,
    0.38,
  );

  // Dual-Normal Layer 1 (Basecoat): fine sparkling metallic flake grain + gentle undertone
  const baseHeight = tiltVal.mul(0.000105).mul(aaMicro).add(peelSample.sub(0.5).mul(peelAmp * 0.30));
  const baseNormal = bumpNormal(baseHeight);

  // Dual-Normal Layer 2 (Clearcoat): authentic factory clearcoat orange-peel micro-waviness + optional rain beading
  const wetBead = smoothstep(0.62, 0.88, lutNoise(P.mul(28.0)).mul(0.5).add(0.5)).mul(uWetness).mul(aaFactor(28));
  const clearcoatHeight = peelSample.sub(0.5).mul(peelAmp).mul(aaPeel).add(wetBead.mul(0.00035));
  const clearcoatNormal = bumpNormal(clearcoatHeight);
  const clearcoatRoughness = clamp(
    uCoatRough.add(peelSample.sub(0.5).mul(0.012)).add(wetBead.mul(0.015)),
    0.016,
    0.11,
  );

  const specularIntensity = float(1.0);
  const specularColor = mix(vec3(1.0), uFlakeTint.mul(1.38), flakeSpark.mul(0.60));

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
