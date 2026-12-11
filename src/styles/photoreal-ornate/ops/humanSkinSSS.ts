import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, type Node } from 'three/webgpu';
import {
  abs,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  max,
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
import { aaFactor, lutFbm, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);

export interface SkinMicroPoreBundle {
  /**
   * Startup-baked 1024x1024 seamless skin micro-pore tangent-space normal DataTexture (Linear):
   *   RGB = tangent-space normal [0..1] (dermal pores + micro-rhomboid Langer skin creases)
   *   A   = pore cavity AO / roughness modulation [0..1]
   */
  readonly normalTex: THREE.DataTexture;
  readonly width: number;
  readonly height: number;
  readonly bakeMs: number;
}

export interface HumanSkinUniforms {
  readonly uSSSStrength: { value: number };
  readonly uBacklightPower: { value: number };
  readonly uOiliness: { value: number };
  readonly uKeyLightDir: { value: THREE.Vector3 };
  readonly uKeyLightColor: { value: THREE.Color };
  readonly uRimLightDir: { value: THREE.Vector3 };
  readonly uRimLightColor: { value: THREE.Color };
  /** Convenience helper to update live light directions/colors whenever the lighting rig changes. */
  setLights(opts: {
    keyDir?: THREE.Vector3;
    keyColor?: THREE.Color | string;
    rimDir?: THREE.Vector3;
    rimColor?: THREE.Color | string;
  }): void;
}

export interface HumanSkinSSSOptions {
  /** Optional scanned sRGB skin albedo map (e.g. LeePerrySmith `Map-COL.jpg`). */
  albedoTex?: THREE.Texture | null;
  /** Optional scanned tangent-space normal map (e.g. `Infinite-Level_02_Tangent_SmoothUV.jpg`). */
  normalTex?: THREE.Texture | null;
  /** Base linear skin tint (applied as fallback color when `albedoTex` is omitted, or warm grade multiplier). */
  baseTintHex?: string;
  /** Initial Subsurface Scattering terminator bleed strength (default `0.78`). */
  sssStrength?: number;
  /** Initial backlit ear/nostril/rim translucency power (default `0.85`). */
  backlightPower?: number;
  /** Initial sebum dual-lobe oiliness factor in `[0..1.5]` (default `0.72`). */
  oiliness?: number;
  /** Micro-pore UV repeat tiling factor (default `14.0` for head UV, `4.0` for swatch). */
  poreTile?: number;
  /** Micro-pore tangent normal strength (default `0.42`). */
  poreNormalStrength?: number;
  /** Scanned normal map strength when `normalTex` is provided (default `0.78`). */
  scanNormalStrength?: number;
  /** Enable LeePerrySmith anatomical UV zone masks (T-zone oiliness, thin backlit ears/nostrils, lips). */
  useHeadUvZones?: boolean;
  /** Constant extra thinness boost for calibration ear/SSS bench specimens (default `0.0`). */
  thinnessBoost?: number;
  /** Initial key light world direction (pointing FROM surface TOWARD light). */
  keyLightDir?: THREE.Vector3;
  /** Initial rim light world direction (pointing FROM surface TOWARD rim light). */
  rimLightDir?: THREE.Vector3;
}

export interface HumanSkinMaterialHandle {
  readonly material: MeshPhysicalNodeMaterial;
  readonly uniforms: HumanSkinUniforms;
}

// ---------------------------------------------------------------------------
// Deterministic Startup-Baked 1024x1024 Skin Micro-Pore Normal & Cavity Map
// ---------------------------------------------------------------------------

let cachedPoreBundle: SkinMicroPoreBundle | null = null;

function hash2i(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Retrieve (or bake once at startup) a seamless 1024x1024 dermal micro-pore + Langer-line
 * skin crease tangent normal map (`RGB = normal`, `A = pore cavity mask`).
 * Zero runtime fragment-noise loops; bakes cleanly in ~45ms on CPU.
 */
export function getSkinMicroPoreTexture(): SkinMicroPoreBundle {
  if (cachedPoreBundle) return cachedPoreBundle;
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const size = 1024;
  const height = new Float32Array(size * size);
  const cavity = new Float32Array(size * size);

  // Tileable cellular Voronoi pore grid (64x64 primary dermal pores + 32x32 coarser sebaceous pores)
  const g1 = 64;
  const g2 = 32;
  const pts1X = new Float32Array(g1 * g1);
  const pts1Y = new Float32Array(g1 * g1);
  const pts1R = new Float32Array(g1 * g1);
  for (let cy = 0; cy < g1; cy++) {
    for (let cx = 0; cx < g1; cx++) {
      const idx = cy * g1 + cx;
      pts1X[idx] = cx + 0.16 + hash2i(cx, cy, 11) * 0.68;
      pts1Y[idx] = cy + 0.16 + hash2i(cx, cy, 23) * 0.68;
      pts1R[idx] = 0.20 + hash2i(cx, cy, 37) * 0.16;
    }
  }
  const pts2X = new Float32Array(g2 * g2);
  const pts2Y = new Float32Array(g2 * g2);
  const pts2R = new Float32Array(g2 * g2);
  for (let cy = 0; cy < g2; cy++) {
    for (let cx = 0; cx < g2; cx++) {
      const idx = cy * g2 + cx;
      pts2X[idx] = cx + 0.15 + hash2i(cx, cy, 53) * 0.70;
      pts2Y[idx] = cy + 0.15 + hash2i(cx, cy, 71) * 0.70;
      pts2R[idx] = 0.18 + hash2i(cx, cy, 89) * 0.18;
    }
  }

  const twoPi = Math.PI * 2;
  for (let py = 0; py < size; py++) {
    const v = py / size;
    const row = py * size;
    const fy1 = v * g1;
    const iy1 = Math.floor(fy1);
    const fy2 = v * g2;
    const iy2 = Math.floor(fy2);

    for (let px = 0; px < size; px++) {
      const u = px / size;
      const fx1 = u * g1;
      const ix1 = Math.floor(fx1);
      const fx2 = u * g2;
      const ix2 = Math.floor(fx2);

      // Primary fine dermal pores + Voronoi micro-rhomboid ridge network
      let d1 = 9.0;
      let d2 = 9.0;
      let bestR1 = 0.25;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = (iy1 + oy + g1) % g1;
        const wy = iy1 + oy - ny;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (ix1 + ox + g1) % g1;
          const wx = ix1 + ox - nx;
          const cIdx = ny * g1 + nx;
          const dx = fx1 - (pts1X[cIdx] + wx);
          const dy = fy1 - (pts1Y[cIdx] + wy);
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < d1) {
            d2 = d1;
            d1 = dist;
            bestR1 = pts1R[cIdx];
          } else if (dist < d2) {
            d2 = dist;
          }
        }
      }

      // Secondary sparser sebaceous pores
      let cDist = 9.0;
      let cRad = 0.22;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = (iy2 + oy + g2) % g2;
        const wy = iy2 + oy - ny;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (ix2 + ox + g2) % g2;
          const wx = ix2 + ox - nx;
          const cIdx = ny * g2 + nx;
          const dx = fx2 - (pts2X[cIdx] + wx);
          const dy = fy2 - (pts2Y[cIdx] + wy);
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < cDist) {
            cDist = dist;
            cRad = pts2R[cIdx];
          }
        }
      }

      // Pore pit depression (Gaussian crater) + subtle micro-rhomboid furrow along Voronoi cell borders
      const pore1 = Math.exp(-Math.pow(d1 / bestR1, 2.2)) * 0.42;
      const pore2 = Math.exp(-Math.pow(cDist / cRad, 2.5)) * 0.34;
      const cellEdge = Math.max(0, 1 - (d2 - d1) / 0.14);
      const furrow = cellEdge * cellEdge * 0.24;

      // Subtle diagonal Langer micro-wrinkle weave (periodic seamless harmonics)
      const a1 = (u * 26 + v * 19) * twoPi;
      const a2 = (u * 21 - v * 29) * twoPi;
      const langer =
        (Math.sin(a1 + Math.cos(a2) * 0.6) * 0.045 + Math.cos(a2 - Math.sin(a1) * 0.5) * 0.038);

      // Gentle raised skin islands between furrows
      const hVal = 0.72 - pore1 - pore2 - furrow + langer;
      const idx = row + px;
      height[idx] = hVal;
      cavity[idx] = Math.min(1, Math.max(0, pore1 * 1.45 + pore2 * 1.25 + furrow * 0.75));
    }
  }

  // Sobel tangent-space normal packing
  const rgba = new Uint8Array(size * size * 4);
  const normalScale = 1.65;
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
      const nx = -gx * normalScale;
      const ny = -gy * normalScale;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);

      const o = (r0 + x) * 4;
      rgba[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      rgba[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      rgba[o + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      rgba[o + 3] = Math.round(cavity[r0 + x] * 255);
    }
  }

  const normalTex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  normalTex.name = 'ornate/human-skin-micro-pore-1024';
  normalTex.colorSpace = THREE.NoColorSpace;
  normalTex.wrapS = THREE.RepeatWrapping;
  normalTex.wrapT = THREE.RepeatWrapping;
  normalTex.minFilter = THREE.LinearMipmapLinearFilter;
  normalTex.magFilter = THREE.LinearFilter;
  normalTex.generateMipmaps = true;
  normalTex.anisotropy = 8;
  normalTex.needsUpdate = true;

  cachedPoreBundle = {
    normalTex,
    width: size,
    height: size,
    bakeMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0),
  };
  return cachedPoreBundle;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Photorealistic Human Skin Subsurface Scattering (SSS)
 * & Dual-Lobe Sebum Specular Material.
 *
 * Dual-backend (WebGPU + WebGL2) TSL implementation with ZERO runtime `mx_noise_float`:
 * - Pre-integrated wrapped diffuse SSS shifting shadow terminators toward warm oxygenated blood-red/amber
 *   (completely eliminating grey/muddy wax-figure shadows!).
 * - View-dependent backlit rim translucency (`pow(clamp(-L·V, 0, 1), 3) * thicknessMask`) illuminating
 *   ears, nostrils, and thin anatomical contours with warm amber-red subsurface glow.
 * - Dual-lobe specular/sebum roughness: glossy T-zone/lips/eyelids (`roughness ~0.34`) vs satin cheeks/neck
 *   (`roughness ~0.52`), layered with startup-baked 1024² skin micro-pore normals + scanned facial normal map.
 */
export function createHumanSkinSSSMaterial(opts: HumanSkinSSSOptions = {}): HumanSkinMaterialHandle {
  const poreBundle = getSkinMicroPoreTexture();

  const uSSSStrength = uniform(opts.sssStrength ?? 0.78);
  const uBacklightPower = uniform(opts.backlightPower ?? 0.85);
  const uOiliness = uniform(opts.oiliness ?? 0.72);
  const uKeyLightDir = uniform((opts.keyLightDir ?? new THREE.Vector3(0.62, 0.55, 0.56)).clone().normalize());
  const uKeyLightColor = uniform(new THREE.Color('#fff2e2'));
  const uRimLightDir = uniform((opts.rimLightDir ?? new THREE.Vector3(-0.68, 0.42, -0.60)).clone().normalize());
  const uRimLightColor = uniform(new THREE.Color('#ffcca0'));

  const mat = new MeshPhysicalNodeMaterial();
  mat.name = 'ornate/human-skin-sss';

  const uvNode = uv();
  const P = positionWorld;
  const N = normalize(normalWorld);
  const V = normalize(cameraPosition.sub(P));

  // 1. Base Dermal Albedo (scanned Map-COL.jpg OR warm living epidermal tone modulated by Q1 VolumeNoiseLUT)
  const macroMottle = lutFbm(P.mul(22.0), 3).mul(0.5).add(0.5);
  const fineMelanin = lutNoise(P.mul(85.0)).mul(0.5).add(0.5);

  const poreTile = opts.poreTile ?? 14.0;
  const poreSample = texture(poreBundle.normalTex, uvNode.mul(poreTile));
  const poreCavity = poreSample.a;

  const baseTint = new THREE.Color(opts.baseTintHex ?? '#d49a7e');
  let skinAlbedo: V3;
  if (opts.albedoTex) {
    const scanCol = texture(opts.albedoTex, uvNode).rgb;
    // Rich living UE5 MetaHuman complexion grade (prevents pale/washed-out forehead while keeping freckles & blush vivid!)
    const richSkin = pow(max(scanCol, vec3(0.001, 0.001, 0.001)), vec3(1.14, 1.16, 1.18)).mul(vec3(0.95, 0.88, 0.84));
    skinAlbedo = richSkin
      .mul(float(1.0).sub(poreCavity.mul(0.095)))
      .mul(mix(float(0.96), float(1.04), macroMottle));
  } else {
    const baseVec = vec3(baseTint.r, baseTint.g, baseTint.b);
    const coolFlank = baseVec.mul(vec3(0.92, 0.94, 0.98));
    const warmFlush = baseVec.mul(vec3(1.08, 0.92, 0.88));
    skinAlbedo = mix(coolFlank, warmFlush, macroMottle.mul(0.7).add(fineMelanin.mul(0.3)))
      .mul(float(1.0).sub(poreCavity.mul(0.11)));
  }

  // 2. Anatomical Facial Zone Masks (T-zone sebum oiliness, glossy lips/eyelids, thin backlit ears & nostrils!)
  //    In LeePerrySmith UV (flipY=true -> v=1 crown, v=0 base):
  //    Eyes: u ~ 0.425 / 0.575, v ~ 0.703 | Nose: u ~ 0.50, v ~ 0.618 | Lips: u ~ 0.50, v ~ 0.535
  //    Ears: u ~ 0.24 / 0.76, v ~ 0.632  | Forehead T-zone: u ~ 0.50, v ~ 0.76..0.86
  let tZoneMask: F = float(0.28);
  let lipMask: F = float(0.0);
  let thinnessMask: F = float(opts.thinnessBoost ?? 0.25);

  if (opts.useHeadUvZones) {
    const duCenter = abs(uvNode.x.sub(0.50));
    const vCoord = uvNode.y;

    // Forehead + nose bridge + cheekbones (natural sebum T-zone)
    const foreheadT = exp(duCenter.div(0.085).pow(2).negate()).mul(smoothstep(0.68, 0.77, vCoord)).mul(float(1).sub(smoothstep(0.84, 0.92, vCoord)));
    const noseBridge = exp(duCenter.div(0.042).pow(2).negate()).mul(exp(vCoord.sub(0.635).div(0.068).pow(2).negate()));
    const cheekHighlight = exp(abs(duCenter.sub(0.085)).div(0.048).pow(2).negate()).mul(exp(vCoord.sub(0.635).div(0.052).pow(2).negate()));
    const eyelidGloss = exp(abs(duCenter.sub(0.075)).div(0.038).pow(2).negate()).mul(exp(vCoord.sub(0.702).div(0.022).pow(2).negate()));
    lipMask = exp(duCenter.div(0.052).pow(2).negate()).mul(exp(vCoord.sub(0.534).div(0.020).pow(2).negate()));

    tZoneMask = sat(foreheadT.mul(0.72).add(noseBridge.mul(0.95)).add(cheekHighlight.mul(0.52)).add(eyelidGloss.mul(0.85)).add(lipMask.mul(1.0)));

    // Thin anatomical SSS regions: Ears (strongest!), nostril wings, nose tip, lips, eyelids
    const earMask = exp(abs(duCenter.sub(0.255)).div(0.058).pow(2).negate()).mul(exp(vCoord.sub(0.632).div(0.095).pow(2).negate()));
    const nostrilMask = exp(duCenter.div(0.036).pow(2).negate()).mul(exp(vCoord.sub(0.605).div(0.038).pow(2).negate()));
    thinnessMask = sat(
      float(0.18 + (opts.thinnessBoost ?? 0.0))
        .add(earMask.mul(0.95))
        .add(nostrilMask.mul(0.72))
        .add(lipMask.mul(0.42))
        .add(eyelidGloss.mul(0.35)),
    );
  }

  // 3. Single Combined Tangent-Space Normal (Scanned Facial Micro-Wrinkles + 1024² Dermal Micro-Pores!)
  const poreStrength = float(opts.poreNormalStrength ?? 0.42).mul(aaFactor(160));
  const poreN = vec3(
    poreSample.r.mul(2.0).sub(1.0).mul(poreStrength),
    poreSample.g.mul(2.0).sub(1.0).mul(poreStrength),
    poreSample.b.mul(2.0).sub(1.0),
  );

  let combinedTanN: V3;
  if (opts.normalTex) {
    const scanSample = texture(opts.normalTex, uvNode);
    const scanStr = float(opts.scanNormalStrength ?? 0.78);
    const scanN = vec3(
      scanSample.r.mul(2.0).sub(1.0).mul(scanStr),
      scanSample.g.mul(2.0).sub(1.0).mul(scanStr),
      scanSample.b.mul(2.0).sub(1.0),
    );
    // Whiteout tangent-space normal blend -> repack to [0..1] for single normalMap() write
    const blended = normalize(vec3(scanN.x.add(poreN.x), scanN.y.add(poreN.y), max(float(0.08), scanN.z.mul(poreN.z))));
    combinedTanN = blended.mul(0.5).add(0.5);
  } else {
    combinedTanN = normalize(poreN).mul(0.5).add(0.5);
  }

  // 4. Dual-Lobe Specular / Sebum Roughness (T-zone/lips/eyelids glossier ~0.34 vs cheeks/neck ~0.52)
  const oilFactor = clamp(uOiliness, 0.0, 1.5);
  const baseRough = mix(float(0.54), float(0.33), sat(tZoneMask.mul(oilFactor)))
    .add(poreCavity.mul(0.09))
    .add(macroMottle.sub(0.5).mul(0.045));
  const finalRoughness = clamp(baseRough.sub(lipMask.mul(0.06).mul(oilFactor)), 0.24, 0.72);

  // Secondary micro-lipid sebum lobe via physical clearcoat (subtle living skin sheen, ZERO plastic lacquer!)
  const sebumCoat = clamp(mix(float(0.10), float(0.34), tZoneMask).mul(oilFactor).mul(float(1).sub(poreCavity.mul(0.45))), 0.0, 0.45);
  const sebumCoatRough = clamp(mix(float(0.38), float(0.22), sat(tZoneMask.mul(0.85).add(lipMask.mul(0.35)))), 0.18, 0.48);

  // 5. Pre-Integrated Skin Subsurface Scattering (Wrapped Terminator Bleed + Backlit Rim Translucency)
  const ndotv = sat(dot(N, V));
  const rimFres = pow(float(1.0).sub(ndotv), float(2.4));

  // Key-light wrapped diffuse scatter right across the shadow terminator (warm oxygenated blood shift!)
  const ndotlKey = dot(N, uKeyLightDir);
  const wrapKey = sat(ndotlKey.add(0.48).div(1.48));
  const lambertKey = max(float(0.0), ndotlKey);
  // Terminator band peaks sharply where ndotl crosses 0 -> eliminates cold grey clay shadows!
  const terminatorBand = max(float(0.0), wrapKey.sub(lambertKey));
  // Subtle broad epidermal scatter in shadow side (keeps deep facial shadows warm living flesh)
  const shadowFillWarmth = smoothstep(-0.68, 0.22, ndotlKey).mul(float(1.0).sub(lambertKey)).mul(0.16);

  const hemoglobinTint = vec3(0.92, 0.24, 0.08);
  const amberScatterTint = vec3(1.00, 0.42, 0.14);
  const terminatorSSS = mix(hemoglobinTint, amberScatterTint, smoothstep(0.0, 0.35, terminatorBand))
    .mul(terminatorBand.mul(0.52).add(shadowFillWarmth))
    .mul(skinAlbedo)
    .mul(uKeyLightColor)
    .mul(uSSSStrength);

  // View-dependent Backlit Rim Translucency: pow(clamp(-L·V, 0, 1), 3) * thicknessMask
  const backAlignRim = pow(sat(dot(V, uRimLightDir.negate()).add(0.22).div(1.22)), float(3.0));
  const backWrapRim = sat(dot(N.negate(), uRimLightDir).add(0.55).div(1.55));
  const backAlignKey = pow(sat(dot(V, uKeyLightDir.negate()).add(0.15).div(1.15)), float(3.2));

  // Ear & nostril warm red-orange subsurface glow when rim-lit!
  const earGlowWeight = thinnessMask.mul(
    backAlignRim.mul(0.85).add(backWrapRim.mul(rimFres).mul(0.95)).add(backAlignKey.mul(0.32)),
  );
  // Subtle skin grazing peach-fuzz velvet scatter along silhouette rim
  const peachFuzzRim = rimFres.mul(sat(dot(N, uRimLightDir).add(0.45).div(1.45))).mul(0.14);

  const backlitSSS = vec3(1.0, 0.26, 0.06)
    .mul(earGlowWeight.mul(0.78))
    .add(vec3(0.96, 0.64, 0.46).mul(peachFuzzRim))
    .mul(uRimLightColor)
    .mul(uBacklightPower);

  // Bind final TSL nodes (single normalNode write!)
  mat.colorNode = skinAlbedo;
  mat.roughnessNode = finalRoughness;
  mat.metalness = 0.0;
  mat.ior = 1.40;
  mat.specularIntensity = 0.68;
  mat.clearcoatNode = sebumCoat;
  mat.clearcoatRoughnessNode = sebumCoatRough;
  mat.normalNode = normalMap(combinedTanN, vec2(1.0, 1.0));
  mat.emissiveNode = terminatorSSS.add(backlitSSS);
  mat.envMapIntensity = 0.82;

  const uniforms: HumanSkinUniforms = {
    uSSSStrength,
    uBacklightPower,
    uOiliness,
    uKeyLightDir,
    uKeyLightColor,
    uRimLightDir,
    uRimLightColor,
    setLights(lOpts) {
      if (lOpts.keyDir) uKeyLightDir.value.copy(lOpts.keyDir).normalize();
      if (lOpts.keyColor) uKeyLightColor.value.set(lOpts.keyColor);
      if (lOpts.rimDir) uRimLightDir.value.copy(lOpts.rimDir).normalize();
      if (lOpts.rimColor) uRimLightColor.value.set(lOpts.rimColor);
    },
  };

  return { material: mat, uniforms };
}
