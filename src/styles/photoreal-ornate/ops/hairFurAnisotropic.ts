import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, type Node } from 'three/webgpu';
import {
  cameraPosition,
  clamp,
  cross,
  dot,
  float,
  max,
  mix,
  normalWorld,
  normalize,
  positionWorld,
  pow,
  smoothstep,
  sqrt,
  texture,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import { bumpNormal, aaFactor } from '@/runtime';

type F = Node<'float'>;
const sat = (x: F): F => clamp(x, 0, 1);

export type HairFurPresetId = 'human-silk' | 'wukong-fur' | 'tiger-mane' | 'phoenix-plume';

export const HAIR_FUR_PRESET_ORDER: readonly HairFurPresetId[] = [
  'human-silk',
  'wukong-fur',
  'tiger-mane',
  'phoenix-plume',
];

export interface HairFurPresetSpec {
  readonly id: HairFurPresetId;
  readonly label: string;
  readonly rootHex: string;
  readonly tipHex: string;
  readonly primarySpecHex: string;
  readonly secondarySpecHex: string;
  readonly backlitRimHex: string;
  readonly primaryPower: number;
  readonly secondaryPower: number;
  readonly primaryStrength: number;
  readonly secondaryStrength: number;
  readonly backlitStrength: number;
  readonly roughness: number;
  readonly stripeContrast: number;
}

export const HAIR_FUR_PRESETS: Readonly<Record<HairFurPresetId, HairFurPresetSpec>> = {
  'human-silk': {
    id: 'human-silk',
    label: 'Human Silk',
    rootHex: '#0d0705',
    tipHex: '#28170e',
    primarySpecHex: '#a88c76',
    secondarySpecHex: '#6e3f22',
    backlitRimHex: '#a86634',
    primaryPower: 28.0,
    secondaryPower: 10.0,
    primaryStrength: 0.18,
    secondaryStrength: 0.22,
    backlitStrength: 0.65,
    roughness: 0.46,
    stripeContrast: 0.0,
  },
  'wukong-fur': {
    id: 'wukong-fur',
    label: 'Wukong Fur',
    rootHex: '#150b06',
    tipHex: '#927044',
    primarySpecHex: '#d8b47c',
    secondarySpecHex: '#825428',
    backlitRimHex: '#dfa054',
    primaryPower: 42.0,
    secondaryPower: 14.0,
    primaryStrength: 0.24,
    secondaryStrength: 0.22,
    backlitStrength: 0.52,
    roughness: 0.50,
    stripeContrast: 0.08,
  },
  'tiger-mane': {
    id: 'tiger-mane',
    label: 'Tiger Mane',
    rootHex: '#1c1008',
    tipHex: '#c88032',
    primarySpecHex: '#f0d6b2',
    secondarySpecHex: '#b8621c',
    backlitRimHex: '#e6943c',
    primaryPower: 34.0,
    secondaryPower: 12.0,
    primaryStrength: 0.36,
    secondaryStrength: 0.44,
    backlitStrength: 1.05,
    roughness: 0.50,
    stripeContrast: 0.68,
  },
  'phoenix-plume': {
    id: 'phoenix-plume',
    label: 'Phoenix Plume',
    rootHex: '#3b0908',
    tipHex: '#d43018',
    primarySpecHex: '#ffe282',
    secondarySpecHex: '#ff6e20',
    backlitRimHex: '#ff9e32',
    primaryPower: 72.0,
    secondaryPower: 20.0,
    primaryStrength: 0.62,
    secondaryStrength: 0.68,
    backlitStrength: 1.48,
    roughness: 0.30,
    stripeContrast: 0.22,
  },
};

export interface HairStrandAtlasBundle {
  /**
   * Startup-baked 512x512 multi-strand Alpha-Cutout Hair/Fur Card DataTexture (Linear, `flipY = false`):
   * Convention: `uv.y = 1.0` is ROOT, `uv.y = 0.0` is FEATHERED TIP (matches both Blender glTF export & Three.js hanging cards!).
   *   R = multi-strand feathered alpha density [0..1] (0 outside individual wispy fibers)
   *   G = strand-to-strand melanin/luminance variation [0..1]
   *   B = per-strand Kajiya-Kay tangent shift jitter [0..1]
   *   A = root-to-tip depth AO + strand ridge height [0..1]
   */
  readonly strandTex: THREE.DataTexture;
  readonly width: number;
  readonly height: number;
  readonly bakeMs: number;
}

export interface HairFurUniforms {
  readonly uRootColor: { value: THREE.Color };
  readonly uTipColor: { value: THREE.Color };
  readonly uPrimarySpecColor: { value: THREE.Color };
  readonly uSecondarySpecColor: { value: THREE.Color };
  readonly uBacklitRimColor: { value: THREE.Color };
  readonly uPrimaryPower: { value: number };
  readonly uSecondaryPower: { value: number };
  readonly uPrimaryStrength: { value: number };
  readonly uSecondaryStrength: { value: number };
  readonly uBacklitStrength: { value: number };
  readonly uRoughness: { value: number };
  readonly uStripeContrast: { value: number };
  readonly uKeyLightDir: { value: THREE.Vector3 };
  readonly uRimLightDir: { value: THREE.Vector3 };
  readonly uRimLightColor: { value: THREE.Color };
  applyPreset(id: HairFurPresetId): void;
  setLights(opts: { keyDir?: THREE.Vector3; rimDir?: THREE.Vector3; rimColor?: THREE.Color | string }): void;
}

export interface HairFurAnisotropicOptions {
  preset?: HairFurPresetId;
  /** Alpha cutout threshold (default `0.36`; use `0.30` for finer eyebrows/lashes). */
  alphaTest?: number;
  /** Extra darkness multiplier (e.g. `0.55` for rich dark eyelashes). */
  darkenFactor?: number;
  /** Initial key light direction (surface -> light). */
  keyLightDir?: THREE.Vector3;
  /** Initial backlit rim light direction (surface -> rim light). */
  rimLightDir?: THREE.Vector3;
  /** Optional custom UV tiling `[uScale, vScale]` (default `[1, 1]`). */
  uvScale?: readonly [number, number];
}

export interface HairFurMaterialHandle {
  readonly material: MeshPhysicalNodeMaterial;
  readonly uniforms: HairFurUniforms;
}

// ---------------------------------------------------------------------------
// Deterministic Startup-Baked 512x512 Feathered Multi-Strand Hair Card Atlas
// ---------------------------------------------------------------------------

let cachedHairAtlas: HairStrandAtlasBundle | null = null;

function makeRng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function sstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Retrieve (or bake once at startup) the 512x512 multi-strand Alpha-Cutout Hair/Fur Card atlas.
 * Zero rectangular tape borders: 84 individual organically waved & tapered fibers feather smoothly
 * to wispy tips at `uv.y = 0` (`py = 0`) and soft staggered roots at `uv.y = 1` (`py = size - 1`).
 */
export function getHairStrandAtlas(): HairStrandAtlasBundle {
  if (cachedHairAtlas) return cachedHairAtlas;
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const size = 512;
  const alphaBuf = new Float32Array(size * size);
  const valBuf = new Float32Array(size * size);
  const shiftBuf = new Float32Array(size * size);
  const depthBuf = new Float32Array(size * size);

  const rand = makeRng(0x51a9d016);

  interface StrandSpec {
    u0: number;
    uTip: number;
    tipLen: number;
    rootStart: number;
    halfWidth: number;
    waveAmp: number;
    waveFreq: number;
    wavePhase: number;
    melanin: number;
    tanShift: number;
    depth: number;
  }

  const strands: StrandSpec[] = [];
  // Subtle narrow root-only core + 156 finely separated wispy hair fibers (soft root fade, ZERO blunt square edges!)
  for (let py = 0; py < size; py++) {
    const t = 1.0 - py / (size - 1); // 0 = root, 1 = tip
    const rowOff = py * size;
    // Soft feathered root start fading smoothly before mid-length so both root & tip blend organically!
    const longCore = sstep(0.02, 0.24, t) * sstep(0.56, 0.20, t);
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size;
      const distU = Math.abs(u - 0.5) * 2.0; // 0 at center, 1 at edges
      const widthEnv = sstep(0.68 - t * 0.28, 0.12, distU);
      const fineFlow = 0.5 + 0.5 * Math.sin(u * Math.PI * 84.0 + Math.sin(t * 8.0 + u * 11.0) * 0.7);
      const baseA = widthEnv * longCore * (0.34 + 0.26 * fineFlow);
      if (baseA > 0.01) {
        const idx = rowOff + px;
        alphaBuf[idx] = baseA;
        valBuf[idx] = 0.34 + 0.26 * fineFlow;
        shiftBuf[idx] = 0.45 + 0.14 * Math.cos(u * Math.PI * 32.0);
        depthBuf[idx] = clamp01((0.28 + 0.44 * t) * (0.68 + 0.32 * fineFlow));
      }
    }
  }

  // 156 fine overlapping silky hair/fur fibers tapering into razor-fine separated wispy tips!
  const strandCount = 156;
  for (let i = 0; i < strandCount; i++) {
    const frac = (i + 0.5) / strandCount;
    const centered = (frac - 0.5) * 2.0;
    const edgeDist = Math.abs(centered);
    const u0 = clamp01(0.5 + centered * 0.42 + (rand() - 0.5) * 0.045);
    const clumpCenter = u0 < 0.36 ? 0.30 : u0 > 0.64 ? 0.70 : 0.50;
    const converge = 0.28 + rand() * 0.32;
    const uTip = clamp01(u0 * (1 - converge) + clumpCenter * converge + (rand() - 0.5) * 0.065);
    const tipLen = clamp01((0.99 - edgeDist * 0.36) - rand() * 0.24);
    const rootStart = rand() * 0.06 + edgeDist * 0.05;
    const isFineFlyaway = i % 4 === 0 || edgeDist > 0.72;
    const halfWidth = isFineFlyaway ? 0.0040 + rand() * 0.0032 : 0.0068 + rand() * 0.0055;
    strands.push({
      u0,
      uTip,
      tipLen,
      rootStart,
      halfWidth,
      waveAmp: (0.004 + rand() * 0.010) * (isFineFlyaway ? 1.4 : 1.0),
      waveFreq: 1.2 + rand() * 1.9,
      wavePhase: rand() * Math.PI * 2,
      melanin: 0.24 + rand() * 0.70,
      tanShift: 0.25 + rand() * 0.50,
      depth: 0.36 + rand() * 0.64,
    });
  }

  // Sort back-to-front by strand depth so foreground strands overwrite background luminance cleanly
  strands.sort((a, b) => a.depth - b.depth);

  for (const s of strands) {
    // py = size - 1 is root (t = 0); py = 0 is tip (t = 1)!
    const pyStart = Math.max(0, Math.floor((1.0 - s.tipLen) * (size - 1)));
    const pyEnd = Math.min(size - 1, Math.ceil((1.0 - s.rootStart) * (size - 1)));
    for (let py = pyStart; py <= pyEnd; py++) {
      const t = 1.0 - py / (size - 1); // 0 = root, 1 = tip
      if (t < s.rootStart || t > s.tipLen) continue;
      const localT = (t - s.rootStart) / Math.max(0.05, s.tipLen - s.rootStart);

      // Center U of this hair fiber at longitudinal position t
      const uLine =
        s.u0 +
        (s.uTip - s.u0) * Math.pow(localT, 1.25) +
        Math.sin(localT * Math.PI * s.waveFreq + s.wavePhase) * s.waveAmp * localT;

      // Taper smoothly to a razor-fine needle tip at localT -> 1 and softly feathered root taper at localT -> 0
      const tipTaper = 1.0 - Math.pow(localT, 1.75) * 0.86;
      const rootTaper = sstep(0.0, 0.22, localT);
      const hwPx = Math.max(1.15, s.halfWidth * tipTaper * size);

      const cxPx = uLine * size;
      const xMin = Math.max(0, Math.floor(cxPx - hwPx - 1));
      const xMax = Math.min(size - 1, Math.ceil(cxPx + hwPx + 1));
      const rowOff = py * size;

      // Feather longitudinal alpha softly at root & very tip
      const longAlpha = rootTaper * sstep(1.0, 0.84, localT);

      for (let px = xMin; px <= xMax; px++) {
        const dx = Math.abs(px + 0.5 - cxPx) / hwPx;
        if (dx >= 1.15) continue;
        // Cylindrical fiber cross-section profile
        const crossA = sstep(1.12, 0.18, dx) * longAlpha;
        const idx = rowOff + px;
        if (crossA > alphaBuf[idx] * 0.85) {
          const ridge = Math.sqrt(Math.max(0, 1.0 - Math.min(1, dx * dx)));
          const newAlpha = Math.max(alphaBuf[idx], crossA);
          alphaBuf[idx] = newAlpha;
          valBuf[idx] = clamp01(s.melanin * (0.72 + 0.28 * ridge));
          shiftBuf[idx] = s.tanShift;
          depthBuf[idx] = clamp01((0.35 + 0.65 * localT) * (0.55 + 0.45 * s.depth) * (0.75 + 0.25 * ridge));
        }
      }
    }
  }

  const rgba = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    rgba[o] = Math.round(clamp01(alphaBuf[i]) * 255);
    rgba[o + 1] = Math.round(clamp01(valBuf[i]) * 255);
    rgba[o + 2] = Math.round(clamp01(shiftBuf[i]) * 255);
    rgba[o + 3] = Math.round(clamp01(depthBuf[i]) * 255);
  }

  const strandTex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  strandTex.name = 'ornate/hair-fur-strand-atlas-512';
  strandTex.colorSpace = THREE.NoColorSpace;
  strandTex.wrapS = THREE.RepeatWrapping;
  strandTex.wrapT = THREE.ClampToEdgeWrapping;
  strandTex.minFilter = THREE.LinearMipmapLinearFilter;
  strandTex.magFilter = THREE.LinearFilter;
  strandTex.generateMipmaps = true;
  strandTex.anisotropy = 8;
  strandTex.flipY = false; // uv.y = 1.0 (root) -> py = size-1; uv.y = 0.0 (feathered tip) -> py = 0!
  strandTex.needsUpdate = true;

  cachedHairAtlas = {
    strandTex,
    width: size,
    height: size,
    bakeMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0),
  };
  return cachedHairAtlas;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Multi-Strand Alpha-Cutout Hair & Fur with
 * Dual-Backend TSL Kajiya-Kay / Marschner-Inspired Anisotropic Specular & Backlit Rim Scatter.
 *
 * - ZERO runtime `mx_noise_float` in fragment shaders; backed by startup-baked 512² feathered
 *   multi-strand card atlas (`getHairStrandAtlas`).
 * - Dual anisotropic specular ribbons (primary cool-white R lobe + shifted warm-pigment TRT lobe)
 *   plus warm grazing backlit forward-scatter rim (TT lobe) so hair locks & fur silhouettes glow!
 * - Live uniform preset switching (`'human-silk'`, `'wukong-fur'`, `'tiger-mane'`, `'phoenix-plume'`).
 */
export function createHairFurAnisotropicMaterial(opts: HairFurAnisotropicOptions = {}): HairFurMaterialHandle {
  const atlas = getHairStrandAtlas();
  const initSpec = HAIR_FUR_PRESETS[opts.preset ?? 'human-silk'];

  const uRootColor = uniform(new THREE.Color(initSpec.rootHex));
  const uTipColor = uniform(new THREE.Color(initSpec.tipHex));
  const uPrimarySpecColor = uniform(new THREE.Color(initSpec.primarySpecHex));
  const uSecondarySpecColor = uniform(new THREE.Color(initSpec.secondarySpecHex));
  const uBacklitRimColor = uniform(new THREE.Color(initSpec.backlitRimHex));
  const uPrimaryPower = uniform(initSpec.primaryPower);
  const uSecondaryPower = uniform(initSpec.secondaryPower);
  const uPrimaryStrength = uniform(initSpec.primaryStrength);
  const uSecondaryStrength = uniform(initSpec.secondaryStrength);
  const uBacklitStrength = uniform(initSpec.backlitStrength);
  const uRoughness = uniform(initSpec.roughness);
  const uStripeContrast = uniform(initSpec.stripeContrast);
  const uKeyLightDir = uniform((opts.keyLightDir ?? new THREE.Vector3(0.62, 0.55, 0.56)).clone().normalize());
  const uRimLightDir = uniform((opts.rimLightDir ?? new THREE.Vector3(-0.68, 0.42, -0.60)).clone().normalize());
  const uRimLightColor = uniform(new THREE.Color('#ffd4a8'));

  const mat = new MeshPhysicalNodeMaterial();
  mat.name = 'ornate/hair-fur-anisotropic';

  const uvBase = uv();
  const uvScaled = opts.uvScale ? uvBase.mul(vec3(opts.uvScale[0], opts.uvScale[1], 1.0).xy) : uvBase;
  const s = texture(atlas.strandTex, uvScaled);

  const strandAlpha = s.r;
  const strandMelanin = s.g;
  const strandShift = s.b.sub(0.5); // [-0.5, +0.5] per-strand Kajiya-Kay ribbon breakup!
  const strandDepth = s.a;

  // Root-to-tip progress: uv.y = 1 is root (t=0), uv.y = 0 is tip (t=1)
  const tipGrad = sat(float(1.0).sub(uvBase.y));

  // Optional subtle tabby/tiger banding along hair card length (active on 'tiger-mane' & 'phoenix-plume')
  const bandWave = uvBase.y.mul(18.0).add(strandShift.mul(2.4)).sin().mul(0.5).add(0.5);
  const bandShade = mix(float(1.0), mix(float(0.32), float(1.18), smoothstep(0.28, 0.72, bandWave)), uStripeContrast);

  const darken = float(opts.darkenFactor ?? 1.0);
  // Subtle natural strand-to-strand melanin range (avoids harsh metallic salt-and-pepper wire look!)
  const melaninGrade = mix(float(0.76), float(1.14), strandMelanin);
  const rootToTipCol = mix(uRootColor, uTipColor, smoothstep(0.28, 0.94, tipGrad));
  const hairAlbedo = rootToTipCol.mul(melaninGrade).mul(bandShade).mul(mix(float(0.56), float(1.04), strandDepth)).mul(darken);

  // Compute screen-space strand flow tangent along card V direction (from dP/dy projected perpendicular to N)
  const P = positionWorld;
  const N = normalize(normalWorld);
  const V = normalize(cameraPosition.sub(P));
  // Derive robust card tangent orthogonal to N (works on arbitrary curved hair cards on BOTH WebGPU & WebGL2!)
  const refUp = vec3(0.0, 1.0, 0.0);
  const sideFallback = normalize(cross(N, vec3(0.0, 0.0, 1.0)).add(cross(N, refUp)).add(vec3(0.0001, 0.0, 0.0)));
  const flowT = normalize(cross(sideFallback, N));

  // Kajiya-Kay dual-lobe shifted tangent helper: sin(T, H) = sqrt(1 - (T·H)^2)
  const Hkey = normalize(uKeyLightDir.add(V));
  const T1 = normalize(flowT.add(N.mul(float(-0.14).add(strandShift.mul(0.36)))));
  const T2 = normalize(flowT.add(N.mul(float(0.18).add(strandShift.mul(0.42)))));

  const dotT1H = clamp(dot(T1, Hkey), -0.999, 0.999);
  const sinT1H = sqrt(max(float(0.0001), float(1.0).sub(dotT1H.mul(dotT1H))));
  const dirAtten1 = smoothstep(-1.0, 0.0, dotT1H);
  const specPrimary = pow(sinT1H, uPrimaryPower).mul(dirAtten1).mul(uPrimaryStrength);

  const dotT2H = clamp(dot(T2, Hkey), -0.999, 0.999);
  const sinT2H = sqrt(max(float(0.0001), float(1.0).sub(dotT2H.mul(dotT2H))));
  const dirAtten2 = smoothstep(-1.0, 0.0, dotT2H);
  const specSecondary = pow(sinT2H, uSecondaryPower).mul(dirAtten2).mul(uSecondaryStrength);

  // Also add crisp Kajiya-Kay highlight from backlit rim light!
  const Hrim = normalize(uRimLightDir.add(V));
  const dotTRim = clamp(dot(T1, Hrim), -0.999, 0.999);
  const sinTRim = sqrt(max(float(0.0001), float(1.0).sub(dotTRim.mul(dotTRim))));
  const specRim = pow(sinTRim, float(26.0)).mul(0.55);

  // Marschner TT Backlit Grazing Rim Scatter: strictly grazing silhouette + true backlighting so front hair stays rich & dark!
  const ndotvAbs = clamp(dot(N, V).abs(), 0.0, 1.0);
  const grazing = pow(float(1.0).sub(ndotvAbs), float(3.2));
  const backAlign = pow(sat(dot(V, uRimLightDir.negate()).add(0.18).div(1.18)), float(3.2));
  const tipTranslucency = mix(float(0.28), float(1.0), tipGrad);
  const rimGlow = uBacklitRimColor.rgb
    .mul(uRimLightColor.rgb)
    .mul(grazing.mul(0.85).add(backAlign.mul(grazing).mul(1.15)).add(specRim.mul(grazing)))
    .mul(tipTranslucency)
    .mul(uBacklitStrength)
    .mul(0.42);

  const anisoLobes = uPrimarySpecColor
    .mul(specPrimary)
    .add(uSecondarySpecColor.mul(specSecondary))
    .mul(mix(float(0.42), float(1.0), strandDepth))
    .mul(darken);

  // Subtle silky strand-ridge micro-normal (gentle amplitude -> silky hair, zero metallic wire noise!)
  const strandH = strandDepth.mul(0.00075).mul(aaFactor(220));

  mat.colorNode = hairAlbedo;
  mat.roughnessNode = clamp(uRoughness.add(float(1.0).sub(strandMelanin).mul(0.08)), 0.28, 0.80);
  mat.metalness = 0.02;
  mat.normalNode = bumpNormal(strandH, 1.0);
  mat.opacityNode = strandAlpha;
  mat.alphaTest = opts.alphaTest ?? 0.30;
  mat.side = THREE.DoubleSide;
  mat.emissiveNode = anisoLobes.add(rimGlow);
  mat.envMapIntensity = 0.28;

  const applyPreset = (id: HairFurPresetId): void => {
    const spec = HAIR_FUR_PRESETS[id];
    uRootColor.value.set(spec.rootHex);
    uTipColor.value.set(spec.tipHex);
    uPrimarySpecColor.value.set(spec.primarySpecHex);
    uSecondarySpecColor.value.set(spec.secondarySpecHex);
    uBacklitRimColor.value.set(spec.backlitRimHex);
    uPrimaryPower.value = spec.primaryPower;
    uSecondaryPower.value = spec.secondaryPower;
    uPrimaryStrength.value = spec.primaryStrength;
    uSecondaryStrength.value = spec.secondaryStrength;
    uBacklitStrength.value = spec.backlitStrength;
    uRoughness.value = spec.roughness;
    uStripeContrast.value = spec.stripeContrast;
  };

  const uniforms: HairFurUniforms = {
    uRootColor,
    uTipColor,
    uPrimarySpecColor,
    uSecondarySpecColor,
    uBacklitRimColor,
    uPrimaryPower,
    uSecondaryPower,
    uPrimaryStrength,
    uSecondaryStrength,
    uBacklitStrength,
    uRoughness,
    uStripeContrast,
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
