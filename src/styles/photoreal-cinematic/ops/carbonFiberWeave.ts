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
  texture,
  vec2,
  vec3,
} from 'three/tsl';
import { aaFactor, bumpNormal, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

export interface CarbonFiberWeaveTextureBundle {
  /**
   * 512x512 seamless RGBA8 2x2 Twill Carbon-Fiber Weave Map:
   * - R: 2x2 diagonal twill tow elevation height (arched fiber bundles + deep inter-tow pocket)
   * - G: warp vs weft fiber orientation mask (1 = horizontal warp bundle, 0 = vertical weft bundle)
   * - B: micro-filament anisotropic sheen variation along tow direction
   * - A: resin cavity roughness contrast (glossy tow crown vs slightly rougher valley)
   */
  readonly weaveTex: THREE.DataTexture;
  readonly bakeMs: number;
  readonly size: number;
}

const TEX_SIZE = 512;

function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
}

let cachedCarbonBundle: CarbonFiberWeaveTextureBundle | null = null;

/**
 * Startup-baked 512x512 seamless 2x2 Twill Carbon-Fiber Weave `DataTexture`.
 * Models real woven carbon fiber tows (2-over-2 diagonal twill) with sub-filament strand striations
 * and glossy epoxy resin matrix contrast.
 */
export function getCarbonFiberWeaveTextures(): CarbonFiberWeaveTextureBundle {
  if (cachedCarbonBundle) return cachedCarbonBundle;
  const t0 = performance.now();

  // 32x32 woven tow cells per 512x512 tile (each 2x2 twill repeat = 4 cells -> 8 full twill repeats per tile)
  const cells = 32;
  const data = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const invSize = 1 / TEX_SIZE;

  for (let y = 0; y < TEX_SIZE; y++) {
    const v = y * invSize;
    const fy = v * cells;
    const iy = Math.floor(fy);
    const ty = fy - iy; // [0, 1) within cell
    const rowOff = y * TEX_SIZE;

    for (let x = 0; x < TEX_SIZE; x++) {
      const u = x * invSize;
      const fx = u * cells;
      const ix = Math.floor(fx);
      const tx = fx - ix;

      // 2x2 diagonal twill weave parity: (ix + iy) mod 4 < 2 => horizontal warp tow on top, else vertical weft
      const phase = (ix + iy) & 3;
      const isWarp = phase < 2 ? 1.0 : 0.0;

      // Smooth pillowed arch profile across the top tow width + gentle longitudinal camber across the 2-cell span
      const spanPos = phase === 0 || phase === 2 ? 0.0 : 0.5;
      const across = isWarp > 0.5 ? ty : tx;
      const alongCell = isWarp > 0.5 ? tx : ty;
      const alongSpan = spanPos + alongCell * 0.5; // [0, 1) across 2-cell over-bridge

      const crossArch = Math.sin(Math.PI * Math.max(0.02, Math.min(0.98, across)));
      const longArch = Math.sin(Math.PI * Math.max(0.06, Math.min(0.94, alongSpan)));
      const towCrown = Math.pow(crossArch, 0.58) * (0.58 + 0.42 * Math.pow(longArch, 0.55));

      // Fine carbon micro-filament striations running parallel to each tow
      const strandCoord = across * 14.0;
      const filament = 0.5 + 0.5 * Math.sin(strandCoord * Math.PI * 2.0 + (isWarp > 0.5 ? ix : iy) * 1.3);
      const microJitter = (hash2(x, y, 317) - 0.5) * 0.08;

      // Deep shadowed groove at tow edges (epoxy pocket)
      const edgeGap = Math.min(across, 1.0 - across);
      const pocketMask = Math.min(1.0, edgeGap / 0.11);

      const height = 0.14 + pocketMask * (0.76 * towCrown + 0.08 * filament) + microJitter * 0.35;
      const sheen = pocketMask * (0.28 + 0.56 * towCrown + 0.16 * filament);
      const roughContrast = 0.24 + (1.0 - pocketMask) * 0.52 + (1.0 - towCrown) * 0.18;

      const idx4 = (rowOff + x) * 4;
      data[idx4] = clampByte(height);
      data[idx4 + 1] = clampByte(isWarp * pocketMask + (1.0 - pocketMask) * 0.5);
      data[idx4 + 2] = clampByte(sheen);
      data[idx4 + 3] = clampByte(roughContrast);
    }
  }

  const weaveTex = new THREE.DataTexture(data, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  weaveTex.name = 'photoreal-cinematic/carbon-fiber-twill-512';
  weaveTex.wrapS = THREE.RepeatWrapping;
  weaveTex.wrapT = THREE.RepeatWrapping;
  weaveTex.minFilter = THREE.LinearMipmapLinearFilter;
  weaveTex.magFilter = THREE.LinearFilter;
  weaveTex.generateMipmaps = true;
  weaveTex.anisotropy = 8;
  weaveTex.colorSpace = THREE.NoColorSpace;
  weaveTex.needsUpdate = true;

  cachedCarbonBundle = {
    weaveTex,
    bakeMs: Math.round(performance.now() - t0),
    size: TEX_SIZE,
  };
  return cachedCarbonBundle;
}

export interface CarbonFiberWeaveParams {
  /** Local position node for triplanar projection (default `positionLocal`). */
  localPos?: V3;
  /** Local normal node for triplanar blending (default `normalLocal`). */
  localNormal?: V3;
  /** Weave tile frequency in tiles/metre (default `12.5` -> realistic ~4mm twill tows). */
  weaveScale?: number;
  /** Base dark carbon color hex (default `#101216`). */
  darkHex?: string;
  /** Highlighted directional carbon tow tint hex (default `#3a414c`). */
  sheenHex?: string;
  /** Glossy epoxy clearcoat factor (default `0.95`). */
  clearcoat?: number;
  /** Clearcoat roughness (default `0.06`). */
  clearcoatRoughness?: number;
}

export interface CarbonFiberWeaveResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  normal: V3;
  clearcoat: number;
  clearcoatRoughness: F;
  height: F;
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): 2x2 Twill Carbon Fiber under Gloss Clearcoat Resin.
 *
 * Produces crisp warp/weft anisotropic brightness flip by modulating warp vs weft tows against
 * viewing elevation (`N · V`) and local tangent direction, backed by our 512x512 startup-baked
 * `weaveTex` and Q1 Mikkelsen `bumpNormal`.
 */
export function carbonFiberWeave(params: CarbonFiberWeaveParams = {}): CarbonFiberWeaveResult {
  const P = params.localPos ?? positionLocal;
  const N = params.localNormal ?? normalLocal;
  const scale = params.weaveScale ?? 12.5;
  const darkCol = new THREE.Color(params.darkHex ?? '#101216');
  const sheenCol = new THREE.Color(params.sheenHex ?? '#3d4552');

  const { weaveTex } = getCarbonFiberWeaveTextures();

  // Triplanar projection in object-local space
  const an = abs(N);
  const wSum = an.x.add(an.y).add(an.z).max(0.001);
  const w = an.div(wSum);

  const sXY = texture(weaveTex, vec2(P.x, P.y).mul(scale));
  const sXZ = texture(weaveTex, vec2(P.x, P.z).mul(scale));
  const sYZ = texture(weaveTex, vec2(P.z, P.y).mul(scale));
  const sample = sYZ.mul(w.x).add(sXZ.mul(w.y)).add(sXY.mul(w.z));

  const towHeight = sample.r;
  const warpMask = sample.g;
  const filamentSheen = sample.b;
  const roughContrast = sample.a;

  // Anisotropic warp/weft viewing-angle flip: warp catches highlights at different angles than weft
  const ndv = saturate(dot(normalView, positionViewDirection));
  const viewFlip = saturate(pow(ndv, 0.85).mul(0.85).add(0.15));
  const anisoTone = mix(float(1).sub(viewFlip).mul(0.65).add(0.25), viewFlip.mul(0.85).add(0.15), warpMask);

  const macroBreak = lutNoise(P.mul(2.4)).mul(0.04).add(0.98);
  const darkNode = vec3(darkCol.r, darkCol.g, darkCol.b);
  const sheenNode = vec3(sheenCol.r, sheenCol.g, sheenCol.b);

  const weaveLuma = saturate(filamentSheen.mul(anisoTone).mul(1.25));
  const albedo = mix(darkNode, sheenNode, weaveLuma).mul(macroBreak);

  const roughness = clamp(
    mix(float(0.16), float(0.42), roughContrast.mul(0.75).add(float(1).sub(anisoTone).mul(0.25))),
    0.14,
    0.46,
  );
  const metalness = clamp(mix(float(0.12), float(0.36), weaveLuma), 0.08, 0.42);

  const aa = aaFactor(220);
  const height = towHeight.sub(0.5).mul(0.00055).mul(aa);
  const normal = bumpNormal(height);

  const ccRough = float(params.clearcoatRoughness ?? 0.065)
    .add(roughContrast.sub(0.5).mul(0.025));

  return {
    albedo,
    roughness,
    metalness,
    normal,
    clearcoat: params.clearcoat ?? 0.96,
    clearcoatRoughness: clamp(ccRough, 0.03, 0.16),
    height,
  };
}
