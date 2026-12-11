import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, type Node } from 'three/webgpu';
import {
  cameraPosition,
  clamp,
  dot,
  float,
  mix,
  normalMap,
  normalWorld,
  normalize,
  positionWorld,
  pow,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { aaFactor, lutFbm } from '@/runtime';

type F = Node<'float'>;
const sat = (x: F): F => clamp(x, 0, 1);

export type ClothPresetId = 'imperial-silk' | 'coarse-hemp' | 'velvet-cape';

export const CLOTH_PRESET_ORDER: readonly ClothPresetId[] = [
  'imperial-silk',
  'coarse-hemp',
  'velvet-cape',
];

export interface ClothPresetSpec {
  readonly id: ClothPresetId;
  readonly label: string;
  readonly baseHex: string;
  readonly foldShadowHex: string;
  readonly sheenHex: string;
  readonly brocadeGoldHex: string;
  readonly sheenStrength: number;
  readonly sheenPower: number;
  readonly coreDarken: number;
  readonly roughnessBase: number;
  readonly roughnessSpread: number;
  readonly weaveTile: number;
  readonly brocadeMix: number;
  readonly slubFactor: number;
  readonly normalStrength: number;
}

export const CLOTH_PRESETS: Readonly<Record<ClothPresetId, ClothPresetSpec>> = {
  'imperial-silk': {
    id: 'imperial-silk',
    label: 'Imperial Silk',
    baseHex: '#5e0e0f',
    foldShadowHex: '#240507',
    sheenHex: '#e68c58',
    brocadeGoldHex: '#d4a64a',
    sheenStrength: 0.72,
    sheenPower: 2.35,
    coreDarken: 0.22,
    roughnessBase: 0.36,
    roughnessSpread: 0.22,
    weaveTile: 16.0,
    brocadeMix: 0.78,
    slubFactor: 0.14,
    normalStrength: 0.85,
  },
  'coarse-hemp': {
    id: 'coarse-hemp',
    label: 'Coarse Hemp',
    baseHex: '#6e5c47',
    foldShadowHex: '#33281d',
    sheenHex: '#ccb89c',
    brocadeGoldHex: '#8a765c',
    sheenStrength: 0.36,
    sheenPower: 3.1,
    coreDarken: 0.06,
    roughnessBase: 0.82,
    roughnessSpread: 0.14,
    weaveTile: 11.0,
    brocadeMix: 0.0,
    slubFactor: 0.92,
    normalStrength: 1.35,
  },
  'velvet-cape': {
    id: 'velvet-cape',
    label: 'Velvet Cape',
    baseHex: '#3b0710',
    foldShadowHex: '#100105',
    sheenHex: '#c8425e',
    brocadeGoldHex: '#7c1a2e',
    sheenStrength: 1.05,
    sheenPower: 2.15,
    coreDarken: 0.56,
    roughnessBase: 0.74,
    roughnessSpread: 0.18,
    weaveTile: 24.0,
    brocadeMix: 0.16,
    slubFactor: 0.22,
    normalStrength: 0.65,
  },
};

export interface ClothWeaveTextureBundle {
  /**
   * Startup-baked 512x512 seamless woven textile DataTexture (Linear):
   *   R = woven warp/weft yarn height [0..1]
   *   G = warp-vs-weft anisotropic sheen contrast [0..1]
   *   B = imperial Tang cloud-scroll damask brocade motif [0..1]
   *   A = coarse yarn slub & weave-gap micro-AO [0..1]
   */
  readonly weaveTex: THREE.DataTexture;
  /** Startup-baked 512x512 tangent-space micro-weave normal DataTexture. */
  readonly normalTex: THREE.DataTexture;
  readonly width: number;
  readonly height: number;
  readonly bakeMs: number;
}

export interface ClothSilkSheenUniforms {
  readonly uBaseColor: { value: THREE.Color };
  readonly uFoldShadowColor: { value: THREE.Color };
  readonly uSheenColor: { value: THREE.Color };
  readonly uBrocadeGoldColor: { value: THREE.Color };
  readonly uSheenStrength: { value: number };
  readonly uSheenPower: { value: number };
  readonly uCoreDarken: { value: number };
  readonly uRoughnessBase: { value: number };
  readonly uRoughnessSpread: { value: number };
  readonly uWeaveTile: { value: number };
  readonly uBrocadeMix: { value: number };
  readonly uSlubFactor: { value: number };
  readonly uNormalStrength: { value: number };
  readonly uKeyLightDir: { value: THREE.Vector3 };
  readonly uRimLightDir: { value: THREE.Vector3 };
  readonly uRimLightColor: { value: THREE.Color };
  applyPreset(id: ClothPresetId): void;
  setLights(opts: { keyDir?: THREE.Vector3; rimDir?: THREE.Vector3; rimColor?: THREE.Color | string }): void;
}

export interface ClothSilkSheenOptions {
  preset?: ClothPresetId;
  /** Extra UV multiplier for scaling weave density on swatches vs bust collar (default `1.0`). */
  uvScale?: number;
  keyLightDir?: THREE.Vector3;
  rimLightDir?: THREE.Vector3;
}

export interface ClothSilkSheenHandle {
  readonly material: MeshPhysicalNodeMaterial;
  readonly uniforms: ClothSilkSheenUniforms;
}

// ---------------------------------------------------------------------------
// Deterministic Startup-Baked 512x512 Woven Silk Brocade / Hemp Micro-Weave
// ---------------------------------------------------------------------------

let cachedClothBundle: ClothWeaveTextureBundle | null = null;

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function sstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Retrieve (or bake once at startup) a seamless 512x512 woven textile + Tang imperial damask
 * brocade texture bundle (zero external URLs, ~18ms CPU bake).
 */
export function getClothWeaveTextures(): ClothWeaveTextureBundle {
  if (cachedClothBundle) return cachedClothBundle;
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const size = 512;
  const height = new Float32Array(size * size);
  const weaveRgba = new Uint8Array(size * size * 4);
  const normalRgba = new Uint8Array(size * size * 4);

  const twoPi = Math.PI * 2;
  // 32x32 twill threads per tile (crisp macro yarn crossings!)
  const threads = 32;

  for (let py = 0; py < size; py++) {
    const v = py / size;
    const row = py * size;
    for (let px = 0; px < size; px++) {
      const u = px / size;

      // 2/2 Satin-Twill weave crossing (diagonal rib shift characteristic of imperial silk & coarse linen!)
      const gx = u * threads;
      const gy = v * threads;
      const ix = Math.floor(gx);
      const iy = Math.floor(gy);
      const fx = gx - ix;
      const fy = gy - iy;

      // Deterministic per-thread irregular slub thickness (crucial for coarse-hemp authenticity!)
      const warpSlub = 0.72 + 0.28 * Math.sin(ix * 1.93 + Math.sin(v * twoPi * 3.0 + ix) * 1.1);
      const weftSlub = 0.72 + 0.28 * Math.cos(iy * 2.37 + Math.cos(u * twoPi * 3.0 + iy) * 1.1);

      // Twill over/under selector
      const twillPhase = (((ix + iy) % 4) + 4) % 4;
      const warpOnTop = twillPhase < 2;

      // Rounded yarn crown profiles
      const warpProfile = Math.sin(fx * Math.PI) * warpSlub;
      const weftProfile = Math.sin(fy * Math.PI) * weftSlub;
      // Longitudinal fiber twist micro-striations along each thread
      const warpTwist = 0.92 + 0.08 * Math.sin((fy + fx * 0.4) * twoPi * 3.0);
      const weftTwist = 0.92 + 0.08 * Math.sin((fx + fy * 0.4) * twoPi * 3.0);

      const warpH = warpProfile * warpTwist * (warpOnTop ? 0.95 : 0.46);
      const weftH = weftProfile * weftTwist * (warpOnTop ? 0.46 : 0.95);
      const yarnH = Math.max(warpH, weftH);

      // Inter-yarn weave pore cavity (darkens gaps between rough hemp threads!)
      const poreAO = clamp01(1.0 - sstep(0.10, 0.56, yarnH));

      // Subtle periodic Tang Imperial Cloud / Lotus Damask Brocade Motif (2x2 repeating lattice per tile!)
      const bu = (u * 2.0) % 1.0;
      const bv = (v * 2.0) % 1.0;
      const dx = (bu - 0.5) * 2.0;
      const dy = (bv - 0.5) * 2.0;
      const r = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      // 8-petal Tang lotus rosette + scrolling cloud border frame
      const petalR = 0.46 + 0.14 * Math.cos(ang * 8.0);
      const lotusRing = Math.exp(-Math.pow((r - petalR) / 0.085, 2.0));
      const innerBead = Math.exp(-Math.pow((r - 0.18) / 0.075, 2.0));
      const cornerScroll = Math.exp(-Math.pow((Math.abs(Math.abs(dx) - Math.abs(dy)) - 0.12) / 0.07, 2.0)) * sstep(0.55, 0.85, r);
      const brocade = clamp01(Math.max(lotusRing, innerBead * 0.9, cornerScroll * 0.72));

      // Warp-vs-weft anisotropy mask (brocade threads weave orthogonally to satin background!)
      const anisoMask = warpOnTop ? (brocade > 0.4 ? 0.22 : 0.84) : (brocade > 0.4 ? 0.88 : 0.24);

      const idx = row + px;
      const combinedH = clamp01(yarnH * 0.85 + brocade * 0.15);
      height[idx] = combinedH;

      const o = idx * 4;
      weaveRgba[o] = Math.round(combinedH * 255);
      weaveRgba[o + 1] = Math.round(anisoMask * 255);
      weaveRgba[o + 2] = Math.round(brocade * 255);
      weaveRgba[o + 3] = Math.round(poreAO * 255);
    }
  }

  // Sobel tangent-space micro-weave normal map
  const nScale = 2.6;
  for (let y = 0; y < size; y++) {
    const ym = y === 0 ? size - 1 : y - 1;
    const yp = y === size - 1 ? 0 : y + 1;
    const rM = ym * size;
    const r0 = y * size;
    const rP = yp * size;
    for (let x = 0; x < size; x++) {
      const xm = x === 0 ? size - 1 : x - 1;
      const xp = x === size - 1 ? 0 : x + 1;
      const gx =
        height[rM + xp] + 2 * height[r0 + xp] + height[rP + xp] -
        (height[rM + xm] + 2 * height[r0 + xm] + height[rP + xm]);
      const gy =
        height[rP + xm] + 2 * height[rP + x] + height[rP + xp] -
        (height[rM + xm] + 2 * height[rM + x] + height[rM + xp]);
      const nx = -gx * nScale;
      const ny = -gy * nScale;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);

      const o = (r0 + x) * 4;
      normalRgba[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      normalRgba[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      normalRgba[o + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      normalRgba[o + 3] = 255;
    }
  }

  const makeTex = (data: Uint8Array, name: string) => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.name = name;
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  };

  cachedClothBundle = {
    weaveTex: makeTex(weaveRgba, 'ornate/cloth-weave-packed-512'),
    normalTex: makeTex(normalRgba, 'ornate/cloth-weave-normal-512'),
    width: size,
    height: size,
    bakeMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0),
  };
  return cachedClothBundle;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Woven Silk Brocade, Coarse Hemp & Plush Velvet Sheen.
 *
 * Dual-backend (WebGPU + WebGL2) TSL implementation backed by startup-baked 512² weave & damask maps
 * plus Q1 `VolumeNoiseLUT` macro cloth wear:
 * - Grazing-angle **Fabric Sheen (Charlie-inspired velvet/silk rim glow)** highlighting sculpted drapery folds.
 * - Authentic core darkening on plush velvet (`'velvet-cape'`), luminous woven gold damask shimmer on
 *   `'imperial-silk'`, and slubbed matte yarn weave gaps on `'coarse-hemp'`.
 */
export function createClothSilkSheenMaterial(opts: ClothSilkSheenOptions = {}): ClothSilkSheenHandle {
  const bundle = getClothWeaveTextures();
  const initSpec = CLOTH_PRESETS[opts.preset ?? 'imperial-silk'];
  const uvScale = opts.uvScale ?? 1.0;

  const uBaseColor = uniform(new THREE.Color(initSpec.baseHex));
  const uFoldShadowColor = uniform(new THREE.Color(initSpec.foldShadowHex));
  const uSheenColor = uniform(new THREE.Color(initSpec.sheenHex));
  const uBrocadeGoldColor = uniform(new THREE.Color(initSpec.brocadeGoldHex));
  const uSheenStrength = uniform(initSpec.sheenStrength);
  const uSheenPower = uniform(initSpec.sheenPower);
  const uCoreDarken = uniform(initSpec.coreDarken);
  const uRoughnessBase = uniform(initSpec.roughnessBase);
  const uRoughnessSpread = uniform(initSpec.roughnessSpread);
  const uWeaveTile = uniform(initSpec.weaveTile * uvScale);
  const uBrocadeMix = uniform(initSpec.brocadeMix);
  const uSlubFactor = uniform(initSpec.slubFactor);
  const uNormalStrength = uniform(initSpec.normalStrength);
  const uKeyLightDir = uniform((opts.keyLightDir ?? new THREE.Vector3(0.62, 0.55, 0.56)).clone().normalize());
  const uRimLightDir = uniform((opts.rimLightDir ?? new THREE.Vector3(-0.68, 0.42, -0.60)).clone().normalize());
  const uRimLightColor = uniform(new THREE.Color('#ffd4a8'));

  const mat = new MeshPhysicalNodeMaterial();
  mat.name = 'ornate/cloth-silk-sheen';

  const P = positionWorld;
  const N = normalize(normalWorld);
  const V = normalize(cameraPosition.sub(P));
  const uvNode = uv();

  // Sample woven micro-threads + larger Tang imperial damask brocade pattern
  const weaveUv = uvNode.mul(uWeaveTile);
  const brocadeUv = uvNode.mul(float(2.4 * uvScale));
  const wSample = texture(bundle.weaveTex, weaveUv);
  const nSample = texture(bundle.normalTex, weaveUv);
  const bSample = texture(bundle.weaveTex, brocadeUv);

  const yarnH = wSample.r;
  const weaveAniso = wSample.g;
  const brocadeMask = bSample.b.mul(uBrocadeMix);
  const poreAO = wSample.a;

  // Low-frequency Q1 VolumeNoiseLUT organic cloth dye variation & subtle wear
  const macroDye = lutFbm(P.mul(14.0), 3).mul(0.5).add(0.5);

  const ndotv = sat(dot(N, V));
  const grazing = float(1.0).sub(ndotv);
  // Charlie-inspired grazing micro-fiber sheen lobe (peaks smoothly across folded ridges!)
  const charlieSheen = pow(grazing, uSheenPower);
  // Deep plush core absorption at normal incidence (essential for velvet & rich imperial silk!)
  const coreFacing = pow(ndotv, float(1.6));

  // Base woven dye color + subtle slub/pore darkening + woven imperial gold brocade motif
  let clothAlbedo = mix(uFoldShadowColor, uBaseColor, mix(float(1.0), float(0.42), uCoreDarken.mul(coreFacing)));
  clothAlbedo = clothAlbedo.mul(mix(float(0.86), float(1.12), macroDye));
  clothAlbedo = clothAlbedo.mul(float(1.0).sub(poreAO.mul(uSlubFactor).mul(0.45)));
  // Subtle yarn crest brightness
  clothAlbedo = clothAlbedo.mul(mix(float(0.90), float(1.08), yarnH));
  // Layer shimmering woven antique-gold silk brocade threads on imperial-silk!
  clothAlbedo = mix(clothAlbedo, uBrocadeGoldColor, brocadeMask.mul(0.72));

  // Grazing silk/velvet sheen illuminated by key & backlit rim lights
  const keyWrap = sat(dot(N, uKeyLightDir).add(0.55).div(1.55));
  const rimWrap = sat(dot(N, uRimLightDir).add(0.65).div(1.65));
  const sheenLight = keyWrap.mul(0.75).add(rimWrap.mul(0.85)).add(0.18);
  const anisoMod = mix(float(0.84), float(1.18), weaveAniso);
  const fabricSheenGlow = mix(uSheenColor, uBrocadeGoldColor, brocadeMask.mul(0.55))
    .mul(charlieSheen)
    .mul(sheenLight)
    .mul(anisoMod)
    .mul(uSheenStrength)
    .mul(0.52)
    .mul(mix(vec3(1.0, 1.0, 1.0), uRimLightColor, rimWrap.mul(0.45)));

  // Roughness: smooth lustrous silk satin (0.30-0.52) vs rough matte hemp (0.78-0.94) vs plush velvet
  const rough = clamp(
    uRoughnessBase
      .add(poreAO.mul(uRoughnessSpread))
      .add(weaveAniso.sub(0.5).mul(uRoughnessSpread.mul(0.6)))
      .sub(brocadeMask.mul(0.14)),
    0.20,
    0.96,
  );
  // Subtle metallic glint ONLY on woven antique-gold brocade thread lines!
  const metal = clamp(brocadeMask.mul(0.58), 0.0, 0.65);

  const nStr = uNormalStrength.mul(aaFactor(180));
  mat.colorNode = clothAlbedo;
  mat.roughnessNode = rough;
  mat.metalnessNode = metal;
  mat.normalNode = normalMap(nSample.rgb, vec2(nStr, nStr));
  mat.sheen = 0.85;
  mat.sheenRoughnessNode = clamp(mix(float(0.52), float(0.28), smoothstep(0.3, 0.9, uSheenStrength)), 0.24, 0.72);
  mat.sheenColor.set(initSpec.sheenHex);
  mat.emissiveNode = fabricSheenGlow;
  mat.envMapIntensity = 0.88;

  const applyPreset = (id: ClothPresetId): void => {
    const spec = CLOTH_PRESETS[id];
    uBaseColor.value.set(spec.baseHex);
    uFoldShadowColor.value.set(spec.foldShadowHex);
    uSheenColor.value.set(spec.sheenHex);
    mat.sheenColor.set(spec.sheenHex);
    uBrocadeGoldColor.value.set(spec.brocadeGoldHex);
    uSheenStrength.value = spec.sheenStrength;
    uSheenPower.value = spec.sheenPower;
    uCoreDarken.value = spec.coreDarken;
    uRoughnessBase.value = spec.roughnessBase;
    uRoughnessSpread.value = spec.roughnessSpread;
    uWeaveTile.value = spec.weaveTile * uvScale;
    uBrocadeMix.value = spec.brocadeMix;
    uSlubFactor.value = spec.slubFactor;
    uNormalStrength.value = spec.normalStrength;
  };

  const uniforms: ClothSilkSheenUniforms = {
    uBaseColor,
    uFoldShadowColor,
    uSheenColor,
    uBrocadeGoldColor,
    uSheenStrength,
    uSheenPower,
    uCoreDarken,
    uRoughnessBase,
    uRoughnessSpread,
    uWeaveTile,
    uBrocadeMix,
    uSlubFactor,
    uNormalStrength,
    uKeyLightDir,
    uRimLightDir,
    uRimLightColor,
    applyPreset,
    setLights(lOpts) {
      if (lOpts.keyDir) uKeyLightDir.value.copy(lOpts.keyDir).normalize();
      if (lOpts.rimDir) uRimLightDir.value.copy(lOpts.rimDir).normalize();
      if (lOpts.rimColor) uRimLightColor.value.set(lOpts.rimColor);
    },
  };

  return { material: mat, uniforms };
}
