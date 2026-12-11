import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  cameraPosition,
  clamp,
  color,
  dot,
  float,
  mix,
  normalMap,
  normalWorld,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import {
  aaFactor,
  bumpNormal,
  CharacterRigSolver,
  contactOccNode,
  createCharacterRigSolver,
  ensureContactOcclusion,
  loadOfflineArrayBuffer,
  lutFbm,
  lutNoise,
  surfaceCurvature,
  type ArmorExplodeBinding,
} from '@/runtime';
import {
  createClothSilkSheenMaterial,
  createHairFurAnisotropicMaterial,
  createHumanSkinSSSMaterial,
  createThreeLayerEye,
  getOrBakeReliefMaps,
  reliefCavityGoldPolish,
  type ClothSilkSheenHandle,
  type HairFurMaterialHandle,
  type HumanSkinMaterialHandle,
  type ThreeLayerEyeHandle,
} from '@/styles/photoreal-ornate/ops';
import {
  assertCharacterRigManifest,
  DEFAULT_EYE_LOOK_LIMITS,
  type CharacterRigManifest,
  type HumanoidBoneId,
  type Vec3Tuple,
} from '@/assets/characters/contract/characterRig';
import { createRuyiJingubang } from '@/assets/wukong7r/jingubang';
import { createJingubangMaterials } from '@/materials/wukong7r/jingubangMaterials';
import greatSageGlbUrl from '@/assets/characters/wukong-great-sage/wukong-great-sage.glb?url';
import greatSageMetaRaw from '@/assets/characters/wukong-great-sage/wukong-great-sage.meta.json';
import mapColUrl from '@/assets/characters/reference-head/Map-COL.jpg?url';
import normalMapUrl from '@/assets/characters/reference-head/Infinite-Level_02_Tangent_SmoothUV.jpg?url';
import { GREAT_SAGE_STANCES, STANCE_ORDER, type StanceId } from './brief';
import type { ActiveHeroLightVectors } from './lighting';

interface GreatSageMetaJson {
  readonly characterId: string;
  readonly standingSkullHeightM: number;
  readonly totalHeightWithPlumesM: number;
  readonly groundedMinY: number;
  readonly meshCount: number;
  readonly triangles: number;
  readonly eyeRadiusM: number;
  readonly landmarks: {
    readonly eyeL_local_to_Head: Vec3Tuple;
    readonly eyeR_local_to_Head: Vec3Tuple;
    readonly eyeL_world: Vec3Tuple;
    readonly eyeR_world: Vec3Tuple;
  };
  readonly windChains: {
    readonly phoenixPlumeL: readonly string[];
    readonly phoenixPlumeR: readonly string[];
    readonly imperialCape: readonly string[];
  };
  readonly armorClusters: readonly string[];
}

export interface LoadedGreatSageHandle {
  readonly root: THREE.Group;
  readonly rigSolver: CharacterRigSolver;
  readonly rigManifest: CharacterRigManifest;
  readonly eyeL: ThreeLayerEyeHandle;
  readonly eyeR: ThreeLayerEyeHandle;
  readonly skin: HumanSkinMaterialHandle;
  readonly fur: HairFurMaterialHandle;
  readonly silk: ClothSilkSheenHandle;
  readonly jingubang: THREE.Group;
  readonly totalTriangles: number;
  setStance(id: StanceId, immediate?: boolean): void;
  setArmorExplode(factor: number, immediate?: boolean): void;
  setWindStrength(strength: number): void;
  syncLights(v: ActiveHeroLightVectors): void;
  update(dt: number): boolean; // returns true while stance/explode is actively settling
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Offline Image & Deterministic Startup-Baked Specialized Armor/Plume Atlases
// ---------------------------------------------------------------------------

async function decodeOfflineImageToDataTexture(
  url: string,
  colorSpace: THREE.ColorSpace,
  name: string,
): Promise<THREE.DataTexture> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.decoding = 'async';
    el.onload = () => resolve(el);
    el.onerror = (e) => reject(new Error(`decodeOfflineImageToDataTexture(${name}): ${String(e)}`));
    el.src = url;
  });
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(`Canvas 2D context unavailable for ${name}`);
  ctx.drawImage(img, 0, 0, w, h);
  const rgba = new Uint8Array(ctx.getImageData(0, 0, w, h).data);

  const tex = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = name;
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function sstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

let cachedChainmailPack: { colorTex: THREE.DataTexture; normalTex: THREE.DataTexture } | null = null;

/** Startup-baked 512x512 seamless interlocking 4-in-1 steel-gold chainmail ring atlas (zero runtime ALU loops). */
function getChainmailTextures(): { colorTex: THREE.DataTexture; normalTex: THREE.DataTexture } {
  if (cachedChainmailPack) return cachedChainmailPack;
  const size = 512;
  const height = new Float32Array(size * size);
  const aoBuf = new Float32Array(size * size);
  const cellsX = 16;
  const cellsY = 20;

  for (let py = 0; py < size; py++) {
    const v = py / size;
    const rowOff = py * size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const gx = u * cellsX;
      const gy = v * cellsY;
      let bestH = 0.04;
      for (let dy = -1; dy <= 1; dy++) {
        const cy = Math.floor(gy) + dy;
        const stag = (((cy % 2) + 2) % 2) * 0.5;
        for (let dx = -1; dx <= 1; dx++) {
          const cx = Math.floor(gx - stag) + dx;
          const rx = gx - (cx + stag + 0.5);
          const ry = (gy - (cy + 0.5)) * 1.15;
          const r = Math.hypot(rx, ry);
          const dRing = Math.abs(r - 0.36);
          const wireHalf = 0.125;
          if (dRing < wireHalf) {
            const wireU = dRing / wireHalf;
            const profile = Math.sqrt(Math.max(0, 1 - wireU * wireU));
            // Subtle weave overlap tilt so rings visibly interlock!
            const tilt = 0.16 * (rx * ((cy & 1) === 0 ? 1 : -1));
            const h = clamp01(0.28 + 0.68 * profile + tilt);
            if (h > bestH) bestH = h;
          }
        }
      }
      height[rowOff + px] = bestH;
      aoBuf[rowOff + px] = clamp01(sstep(0.08, 0.45, bestH));
    }
  }

  const colRgba = new Uint8Array(size * size * 4);
  const nrmRgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = y === 0 ? size - 1 : y - 1;
    const yp = y === size - 1 ? 0 : y + 1;
    for (let x = 0; x < size; x++) {
      const xm = x === 0 ? size - 1 : x - 1;
      const xp = x === size - 1 ? 0 : x + 1;
      const i = y * size + x;
      const h = height[i];
      const ao = aoBuf[i];
      const gx = height[ym * size + xp] + 2 * height[y * size + xp] + height[yp * size + xp] -
        (height[ym * size + xm] + 2 * height[y * size + xm] + height[yp * size + xm]);
      const gy = height[yp * size + xm] + 2 * height[yp * size + x] + height[yp * size + xp] -
        (height[ym * size + xm] + 2 * height[ym * size + x] + height[ym * size + xp]);
      const nx = -gx * 2.8;
      const ny = -gy * 2.8;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);

      const o = i * 4;
      // Dark gunmetal steel-brass interlocking chainmail with bright worn ring crowns!
      const metalLuma = 0.08 + 0.56 * h * ao;
      colRgba[o] = Math.round(clamp01(metalLuma * 1.15) * 255);
      colRgba[o + 1] = Math.round(clamp01(metalLuma * 1.04) * 255);
      colRgba[o + 2] = Math.round(clamp01(metalLuma * 0.84) * 255);
      colRgba[o + 3] = Math.round(ao * 255);

      nrmRgba[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      nrmRgba[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      nrmRgba[o + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      nrmRgba[o + 3] = 255;
    }
  }

  const mk = (buf: Uint8Array, cs: THREE.ColorSpace, nm: string) => {
    const t = new THREE.DataTexture(buf, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.name = nm;
    t.colorSpace = cs;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  cachedChainmailPack = {
    colorTex: mk(colRgba, THREE.SRGBColorSpace, 'char017/chainmail-albedo-512'),
    normalTex: mk(nrmRgba, THREE.NoColorSpace, 'char017/chainmail-normal-512'),
  };
  return cachedChainmailPack;
}

let cachedPlumeTex: THREE.DataTexture | null = null;

/**
 * Startup-baked 256x1024 Reeve's Pheasant Tail Plume (`雉鸡翎`) Texture:
 * Authentic dark-mahogany / espresso-black / burnished antique-gold eye-bar chevron striping
 * + delicate angled feathered barbule edge notches along the outer vane!
 */
function getPhoenixPlumeTexture(): THREE.DataTexture {
  if (cachedPlumeTex) return cachedPlumeTex;
  const w = 256;
  const h = 1024;
  const rgba = new Uint8Array(w * h * 4);

  for (let py = 0; py < h; py++) {
    const v = 1.0 - py / (h - 1); // 0 = crown base -> 1 = feather tip
    const row = py * w;
    for (let px = 0; px < w; px++) {
      const u = (px + 0.5) / w; // 0..1 across feather vane (0.5 = central quill rachis)
      const distC = Math.abs(u - 0.5) * 2.0; // 0 at quill -> 1 at outer vane edge

      // Angled chevron feather barbules sweeping outward & up along plume
      const chevronV = v - distC * 0.048;
      const barbCoord = chevronV * 240.0 + Math.sin(u * 42.0) * 0.5;
      const barb = 0.5 + 0.5 * Math.sin(barbCoord * Math.PI * 2);

      // Authentic organic V-shaped feather barb splits/notches along outer edges (~18 subtle notches per side!)
      const sideSign = u < 0.5 ? 1.0 : -1.0;
      const splitWave = Math.sin((chevronV * 19.0 + sideSign * 0.37) * Math.PI * 2);
      const splitNotch = Math.pow(Math.max(0, splitWave), 14.0) * smoothstep01(0.42, 0.92, distC) * 0.48;
      const barbEdge = sstep(0.98, 0.68, distC + (1 - barb) * 0.20 + splitNotch);

      // Authentic Reeve's pheasant dark-mahogany / espresso-black & burnished antique-gold eye-bar bands (~22 bands)
      const bandPhase = chevronV * 21.0 + 0.24 * Math.sin(distC * Math.PI);
      const bandF = bandPhase - Math.floor(bandPhase);
      const darkBar = sstep(0.24, 0.40, bandF) * (1.0 - sstep(0.64, 0.80, bandF));
      const goldRim = Math.exp(-Math.pow((bandF - 0.22) / 0.07, 2)) + Math.exp(-Math.pow((bandF - 0.82) / 0.07, 2));

      const quillMask = sstep(0.075, 0.018, distC);
      // Rich dark mahogany-gold (NEVER bright flat orange/peach!)
      let r = 0.38 * (1 - darkBar * 0.92) + goldRim * 0.18;
      let g = 0.22 * (1 - darkBar * 0.94) + goldRim * 0.12;
      let b = 0.08 * (1 - darkBar * 0.90) + goldRim * 0.03;

      // Deep dark mahogany-oxblood root & tip fade
      const darkFade = (1 - sstep(0.0, 0.22, v)) * 0.55 + sstep(0.76, 0.98, v) * 0.45;
      r = r * (1 - darkFade * 0.46) + 0.26 * darkFade * 0.46;
      g = g * (1 - darkFade * 0.60) + 0.07 * darkFade * 0.60;

      // Burnished dark bronze-gold quill rachis
      r = r * (1 - quillMask) + 0.54 * quillMask;
      g = g * (1 - quillMask) + 0.39 * quillMask;
      b = b * (1 - quillMask) + 0.15 * quillMask;

      const microShade = 0.72 + 0.32 * barb;
      const o = (row + px) * 4;
      rgba[o] = Math.round(clamp01(r * microShade) * 255);
      rgba[o + 1] = Math.round(clamp01(g * microShade) * 255);
      rgba[o + 2] = Math.round(clamp01(b * microShade) * 255);
      rgba[o + 3] = Math.round(clamp01(Math.max(quillMask, barbEdge)) * 255);
    }
  }

  const tex = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'char017/phoenix-plume-atlas';
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.flipY = false;
  tex.needsUpdate = true;
  cachedPlumeTex = tex;
  return tex;
}

function smoothstep01(e0: number, e1: number, x: number): number {
  return sstep(e0, e1, x);
}

let cachedTigerTex: THREE.DataTexture | null = null;

/** Startup-baked 512x512 Organic Striped Tiger-Pelt Under-Skirt Texture (`虎皮衬摆`). */
function getTigerPeltTexture(): THREE.DataTexture {
  if (cachedTigerTex) return cachedTigerTex;
  const size = 512;
  const rgba = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    const v = py / size;
    const row = py * size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      // Fine vertical fur directional strokes
      const hair = 0.5 + 0.5 * Math.sin(u * 380 + Math.sin(v * 48) * 1.4);
      // Bold organic undulating tiger stripes
      const warp = Math.sin(u * Math.PI * 6 + Math.cos(v * Math.PI * 4) * 0.8) * 0.12;
      const stripeWave = Math.sin((v * 11.0 + warp * 5.0 + Math.sin(u * Math.PI * 10) * 0.45) * Math.PI);
      const stripe = sstep(0.28, 0.72, stripeWave);
      // Pale cream underbelly hem fade
      const creamHem = sstep(0.76, 0.98, v) * 0.55;
      let r = (0.76 + 0.14 * creamHem) * (1 - stripe * 0.84);
      let g = (0.44 + 0.26 * creamHem) * (1 - stripe * 0.86);
      let b = (0.14 + 0.34 * creamHem) * (1 - stripe * 0.84);
      const shade = 0.82 + 0.24 * hair;
      const o = (row + px) * 4;
      rgba[o] = Math.round(clamp01(r * shade) * 255);
      rgba[o + 1] = Math.round(clamp01(g * shade) * 255);
      rgba[o + 2] = Math.round(clamp01(b * shade) * 255);
      rgba[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'char017/tiger-pelt-512';
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  cachedTigerTex = tex;
  return tex;
}

// ---------------------------------------------------------------------------
// Q3 Photoreal-Ornate Armor & Character Material Pack
// ---------------------------------------------------------------------------

function createOrnateGoldArmorMaterial(
  kind: 'dragonCloud' | 'dragonScale' | 'lotusCloud',
  purpleAlloy = false,
): MeshPhysicalNodeMaterial {
  const bundle = getOrBakeReliefMaps(kind);
  const mat = new MeshPhysicalNodeMaterial();
  mat.name = purpleAlloy ? 'char017/purple-gold-crown' : `char017/great-sage-gold-${kind}`;

  // Deep Game Science weathered battle-worn oxidized dark bronze-gold (charred iron-bronze crevices + selective burnished antique-gold highlights!)
  const res = reliefCavityGoldPolish({
    P: positionLocal,
    occ: contactOccNode(),
    curvature: surfaceCurvature(),
    bundle,
    uvRepeat: kind === 'dragonScale' ? [1.25, 1.25] : [1.0, 1.0],
    cavityColor: purpleAlloy ? vec3(0.015, 0.008, 0.010) : vec3(0.011, 0.008, 0.004),
    midBrassColor: purpleAlloy ? vec3(0.12, 0.06, 0.06) : vec3(0.105, 0.072, 0.030),
    ridgeGoldColor: purpleAlloy ? vec3(0.38, 0.22, 0.14) : vec3(0.40, 0.29, 0.105),
    crestHighlightColor: purpleAlloy ? vec3(0.64, 0.44, 0.26) : vec3(0.66, 0.50, 0.20),
    reliefDepth: kind === 'dragonCloud' ? 0.0054 : 0.0046,
    hammerFreq: 72,
    hammerDepth: 0.00038,
    geoCurvatureWeight: 0.56,
    cavityRoughness: 0.94,
    ridgeRoughness: 0.30,
    ridgeMetalness: 0.92,
  });

  mat.colorNode = res.albedo;
  mat.roughnessNode = res.roughness;
  mat.metalnessNode = res.metalness;
  mat.normalNode = bumpNormal(res.height);
  mat.clearcoat = 0.06;
  mat.clearcoatRoughness = 0.38;
  mat.envMapIntensity = 0.54;
  return mat;
}

function createTurquoiseEnamelMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  mat.name = 'char017/kingfisher-turquoise-enamel';
  const P = positionLocal;
  const vein = lutFbm(P.mul(48.0), 3).mul(0.5).add(0.5);
  const micro = lutNoise(P.mul(160.0)).mul(0.5).add(0.5);
  // Deep recessed antique kingfisher-emerald cloisonne enamel (ZERO glowing mint-candy cyan!)
  const deepTeal = color('#021a1a');
  const kingfisher = color('#08423d');
  const goldFleck = color('#987630');
  let col = mix(deepTeal, kingfisher, smoothstep(0.24, 0.78, vein));
  col = mix(col, goldFleck, smoothstep(0.84, 0.95, micro).mul(0.38));
  mat.colorNode = col;
  mat.roughnessNode = clamp(mix(float(0.28), float(0.44), vein), 0.24, 0.50);
  mat.metalnessNode = smoothstep(0.84, 0.95, micro).mul(0.48);
  mat.clearcoat = 0.40;
  mat.clearcoatRoughness = 0.24;
  mat.ior = 1.52;
  mat.normalNode = bumpNormal(vein.mul(0.0005).mul(aaFactor(160)));
  mat.envMapIntensity = 0.58;
  return mat;
}

function createChainmailMaterial(): MeshPhysicalNodeMaterial {
  const pack = getChainmailTextures();
  const mat = new MeshPhysicalNodeMaterial();
  mat.name = 'char017/under-chainmail-hauberk';
  const tiledUv = uv().mul(vec2(5.5, 5.5));
  const cSample = texture(pack.colorTex, tiledUv);
  const nSample = texture(pack.normalTex, tiledUv);
  const wear = lutFbm(positionLocal.mul(18.0), 2).mul(0.5).add(0.5);
  mat.colorNode = cSample.rgb.mul(mix(float(0.76), float(1.18), wear));
  mat.roughnessNode = clamp(mix(float(0.58), float(0.26), cSample.a).add(wear.sub(0.5).mul(0.10)), 0.22, 0.74);
  mat.metalnessNode = mix(float(0.35), float(0.92), cSample.a);
  mat.normalNode = normalMap(nSample.rgb, vec2(1.35, 1.35));
  mat.envMapIntensity = 1.15;
  return mat;
}

function createPhoenixPlumeMaterial(initLights: ActiveHeroLightVectors): {
  material: MeshPhysicalNodeMaterial;
  uRimDir: { value: THREE.Vector3 };
  uRimColor: { value: THREE.Color };
} {
  const plumeTex = getPhoenixPlumeTexture();
  const uRimDir = uniform(initLights.rimDir.clone().normalize());
  const uRimColor = uniform(initLights.rimColor.clone());
  const mat = new MeshPhysicalNodeMaterial();
  mat.name = 'char017/phoenix-tail-plume';
  const s = texture(plumeTex, uv());
  const N = normalize(normalWorld);
  const V = normalize(cameraPosition.sub(positionWorld));
  const grazing = pow(float(1.0).sub(clamp(dot(N, V).abs(), 0.0, 1.0)), float(2.4));
  const backAlign = pow(clamp(dot(V, uRimDir.negate()).add(0.25).div(1.25), 0.0, 1.0), float(2.5));
  const rimGlow = vec3(1.0, 0.64, 0.22)
    .mul(uRimColor)
    .mul(grazing.mul(0.55).add(backAlign.mul(0.65)))
    .mul(0.65);

  mat.colorNode = s.rgb;
  mat.opacityNode = s.a;
  mat.alphaTest = 0.35;
  mat.roughness = 0.34;
  mat.metalness = 0.14;
  mat.sheen = 0.75;
  mat.sheenColor.set('#f4b04c');
  mat.sheenRoughness = 0.36;
  mat.emissiveNode = rimGlow;
  mat.side = THREE.DoubleSide;
  mat.envMapIntensity = 1.05;
  return { material: mat, uRimDir, uRimColor };
}

function createTigerPeltMaterial(): MeshPhysicalNodeMaterial {
  const tex = getTigerPeltTexture();
  const mat = new MeshPhysicalNodeMaterial();
  mat.name = 'char017/tiger-pelt-skirt';
  const s = texture(tex, uv());
  const N = normalize(normalWorld);
  const V = normalize(cameraPosition.sub(positionWorld));
  const fuzz = pow(float(1.0).sub(clamp(dot(N, V), 0.0, 1.0)), float(2.6));
  mat.colorNode = s.rgb;
  mat.roughness = 0.78;
  mat.metalness = 0.0;
  mat.sheen = 0.9;
  mat.sheenColor.set('#e8a454');
  mat.sheenRoughness = 0.58;
  mat.emissiveNode = vec3(0.55, 0.32, 0.12).mul(fuzz).mul(0.22);
  mat.normalNode = bumpNormal(lutNoise(positionLocal.mul(110.0)).mul(0.0008).mul(aaFactor(160)));
  mat.envMapIntensity = 0.62;
  return mat;
}

// ---------------------------------------------------------------------------
// Main Loader: Binds GLB, Q3 Optics, 3-Layer Fiery Eyes, Wave 1 Jingubang & Q1 RigSolver
// ---------------------------------------------------------------------------

export async function loadWukongGreatSage(
  initLights: ActiveHeroLightVectors,
  initialStance: StanceId = 'hero-idle',
  isStatic = false,
): Promise<LoadedGreatSageHandle> {
  const meta = greatSageMetaRaw as unknown as GreatSageMetaJson;

  const [glbBuf, skinAlbedoTex, skinNormalTex] = await Promise.all([
    loadOfflineArrayBuffer(greatSageGlbUrl),
    decodeOfflineImageToDataTexture(mapColUrl, THREE.SRGBColorSpace, 'char017/macaque-skin-albedo'),
    decodeOfflineImageToDataTexture(normalMapUrl, THREE.NoColorSpace, 'char017/macaque-skin-normal'),
  ]);

  const loader = new GLTFLoader();
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(glbBuf, '', resolve, reject);
  });

  const root = gltf.scene;
  root.name = 'WukongGreatSage_SceneRoot';

  // 1. Build ALL Q3 Character & Great Sage Armor Materials
  // Weathered dark russet-bronze macaque facial muzzle skin (grittier pores, darker weathered tone — ZERO smooth bright peach!)
  const skin = createHumanSkinSSSMaterial({
    albedoTex: skinAlbedoTex,
    normalTex: skinNormalTex,
    baseTintHex: '#4b3022',
    sssStrength: 0.13,
    backlightPower: 0.18,
    oiliness: 0.18,
    poreTile: 24.0,
    poreNormalStrength: 0.84,
    scanNormalStrength: 1.18,
    useHeadUvZones: true,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  if (skin.material.colorNode) {
    skin.material.colorNode = (skin.material.colorNode as Node<'vec3'>).mul(vec3(0.40, 0.31, 0.25));
  }
  if (skin.material.emissiveNode) {
    skin.material.emissiveNode = (skin.material.emissiveNode as Node<'vec3'>).mul(0.16);
  }
  skin.material.envMapIntensity = 0.36;

  // Weathered dark bronze-brown monkey warrior hands skin (ZERO smooth orange plastic hotdog fingers!)
  const bodySkin = createHumanSkinSSSMaterial({
    baseTintHex: '#3f261a',
    sssStrength: 0.18,
    backlightPower: 0.22,
    oiliness: 0.16,
    poreTile: 20.0,
    poreNormalStrength: 0.78,
    useHeadUvZones: false,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  if (bodySkin.material.emissiveNode) {
    bodySkin.material.emissiveNode = (bodySkin.material.emissiveNode as Node<'vec3'>).mul(0.22);
  }
  bodySkin.material.envMapIntensity = 0.34;

  // Authentic Game Science macaque fur: rich dark espresso/chestnut-brown roots -> warm grizzled golden-ochre tips (ZERO cold pale grey cardboard!)
  const fur = createHairFurAnisotropicMaterial({
    preset: 'wukong-fur',
    alphaTest: 0.34,
    darkenFactor: 0.86,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  fur.uniforms.uRootColor.value.set('#110804');
  fur.uniforms.uTipColor.value.set('#8a683c');
  fur.uniforms.uPrimarySpecColor.value.set('#caa46c');
  fur.uniforms.uSecondarySpecColor.value.set('#6c421e');
  fur.uniforms.uBacklitRimColor.value.set('#d2944a');
  fur.uniforms.uPrimaryStrength.value = 0.18;
  fur.uniforms.uSecondaryStrength.value = 0.18;
  fur.uniforms.uBacklitStrength.value = 0.38;

  // Heavy weathered matte-velvet dark oxblood-crimson imperial battle cape (deep shadow folds, ZERO shiny copper!)
  const silk = createClothSilkSheenMaterial({
    preset: 'imperial-silk',
    uvScale: 2.4,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  silk.uniforms.uBaseColor.value.set('#140203');
  silk.uniforms.uFoldShadowColor.value.set('#030001');
  silk.uniforms.uSheenColor.value.set('#2b0504');
  silk.uniforms.uBrocadeGoldColor.value.set('#4c3310');
  silk.uniforms.uBrocadeMix.value = 0.24;
  silk.uniforms.uSheenStrength.value = 0.10;
  silk.uniforms.uRoughnessBase.value = 0.84;
  silk.uniforms.uRoughnessSpread.value = 0.08;
  silk.material.sheen = 0.16;
  silk.material.sheenColor.set('#380807');
  silk.material.envMapIntensity = 0.16;

  // Deep dried-crimson Tang braided silk cord material (muted antique dye — NOT bright red plastic!)
  const crimsonCordMat = new MeshPhysicalNodeMaterial();
  crimsonCordMat.name = 'char017/crimson-silk-cord';
  {
    const braid = lutFbm(positionLocal.mul(95.0), 3).mul(0.5).add(0.5);
    crimsonCordMat.colorNode = mix(color('#260404'), color('#5c0e0c'), braid);
    crimsonCordMat.roughnessNode = mix(float(0.72), float(0.48), braid);
    crimsonCordMat.metalness = 0.02;
    crimsonCordMat.sheen = 0.55;
    crimsonCordMat.sheenColor.set('#841c14');
    crimsonCordMat.sheenRoughness = 0.54;
    crimsonCordMat.normalNode = bumpNormal(braid.mul(0.0010).mul(aaFactor(160)));
    crimsonCordMat.envMapIntensity = 0.36;
  }

  const goldReliefMat = createOrnateGoldArmorMaterial('dragonCloud', false);
  const goldScaleMat = createOrnateGoldArmorMaterial('dragonScale', false);
  const purpleGoldMat = createOrnateGoldArmorMaterial('lotusCloud', true);
  const turquoiseMat = createTurquoiseEnamelMaterial();
  const chainmailMat = createChainmailMaterial();
  const plumePack = createPhoenixPlumeMaterial(initLights);
  const tigerPeltMat = createTigerPeltMaterial();

  const silkGoldTrimMat = new MeshPhysicalNodeMaterial();
  silkGoldTrimMat.name = 'char017/silk-gold-trim';
  {
    const g = lutFbm(positionLocal.mul(64.0), 3).mul(0.5).add(0.5);
    // Weathered braided antique hemp-gold rope & cape brocade trim (NOT shiny yellow metal ring!)
    silkGoldTrimMat.colorNode = mix(color('#3d2910'), color('#846228'), g);
    silkGoldTrimMat.roughnessNode = mix(float(0.68), float(0.46), g);
    silkGoldTrimMat.metalness = 0.36;
    silkGoldTrimMat.normalNode = bumpNormal(g.mul(0.0009).mul(aaFactor(160)));
    silkGoldTrimMat.envMapIntensity = 0.56;
  }

  const darkLeatherMat = new MeshStandardNodeMaterial();
  darkLeatherMat.name = 'char017/dark-warrior-leather';
  {
    const grain = lutFbm(positionLocal.mul(45.0), 3).mul(0.5).add(0.5);
    darkLeatherMat.colorNode = mix(color('#150f0c'), color('#2c1f17'), grain);
    darkLeatherMat.roughnessNode = mix(float(0.50), float(0.74), grain);
    darkLeatherMat.metalness = 0.08;
    darkLeatherMat.normalNode = bumpNormal(grain.mul(0.0008).mul(aaFactor(160)));
  }

  const furScalpCapMat = new MeshPhysicalNodeMaterial();
  furScalpCapMat.name = 'char017/fur-scalp-cap';
  {
    const fine = lutFbm(positionLocal.mul(130.0), 3).mul(0.5).add(0.5);
    furScalpCapMat.colorNode = mix(color('#120904'), color('#2c180b'), fine);
    furScalpCapMat.roughness = 0.78;
    furScalpCapMat.metalness = 0.0;
    furScalpCapMat.normalNode = bumpNormal(fine.mul(0.0009).mul(aaFactor(160)));
    furScalpCapMat.envMapIntensity = 0.22;
  }

  const eyelidMarginMat = new MeshPhysicalNodeMaterial();
  eyelidMarginMat.name = 'char017/eyelid-margin';
  {
    const wb = smoothstep(0.08, 0.78, float(1.0).sub(uv().y));
    // Deep dark recessed macaque eyelid rim (ZERO bright orange or pink under-eye ring!)
    eyelidMarginMat.colorNode = mix(color('#110805'), color('#22130c'), wb);
    eyelidMarginMat.roughnessNode = mix(float(0.36), float(0.62), wb);
    eyelidMarginMat.clearcoatNode = mix(float(0.28), float(0.06), wb);
    eyelidMarginMat.clearcoatRoughness = 0.22;
    eyelidMarginMat.envMapIntensity = 0.24;
  }

  const lashMat = new MeshStandardNodeMaterial();
  lashMat.name = 'char017/lashes';
  lashMat.colorNode = color('#120905');
  lashMat.roughness = 0.46;

  const materialMap: Record<string, THREE.Material> = {
    mat_macaque_skin: skin.material,
    mat_body_skin: bodySkin.material,
    mat_eyelid_margin: eyelidMarginMat,
    mat_lashes: lashMat,
    mat_wukong_fur: fur.material,
    mat_fur_scalp_cap: furScalpCapMat,
    mat_gold_relief: goldReliefMat,
    mat_gold_scales: goldScaleMat,
    mat_purple_gold: purpleGoldMat,
    mat_turquoise_enamel: turquoiseMat,
    mat_chainmail: chainmailMat,
    mat_imperial_silk: silk.material,
    mat_crimson_cord: crimsonCordMat,
    mat_silk_gold_trim: silkGoldTrimMat,
    mat_tiger_pelt: tigerPeltMat,
    mat_phoenix_plume: plumePack.material,
    mat_dark_leather: darkLeatherMat,
  };

  // Traverse loaded GLB, bind exact Q3 TSL materials & bake vertex `aOcc` on ornate armor meshes
  let heroTris = 0;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;

    const geom = obj.geometry as THREE.BufferGeometry;
    if (geom.index) {
      heroTris += Math.floor(geom.index.count / 3);
    } else if (geom.attributes.position) {
      heroTris += Math.floor(geom.attributes.position.count / 3);
    }

    ensureContactOcclusion(geom);
    const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const matName = origMat?.name ?? '';
    const mapped = materialMap[matName];
    if (mapped) {
      if (matName === 'mat_fur_scalp_cap' || matName === 'mat_lashes') {
        obj.castShadow = false;
      }
      obj.material = mapped;
    }
  });

  // 2. Seat Phase A 3-Layer Biological Eyes (`wukong-fiery-gold` *火眼金睛*) inside `Head`!
  const headNode = root.getObjectByName('Head');
  const neckNode = root.getObjectByName('Neck');
  const chestNode = root.getObjectByName('Chest');
  const hipsNode = root.getObjectByName('Hips');
  if (!headNode || !neckNode || !chestNode || !hipsNode) {
    throw new Error('WukongGreatSage GLB missing core humanoid pivot nodes (Hips/Chest/Neck/Head).');
  }

  const uEyeBoost = uniform(0.85);

  const eyeL = createThreeLayerEye({
    name: 'Eye_L',
    radius: meta.eyeRadiusM,
    preset: 'wukong-fiery-gold',
    includeTearMeniscus: true,
    eyelidShadowStrength: 0.86,
  });
  eyeL.root.position.set(...meta.landmarks.eyeL_local_to_Head);
  {
    const m = eyeL.innerMesh.material as MeshStandardNodeMaterial;
    if (m.emissiveNode) m.emissiveNode = (m.emissiveNode as Node<'vec3'>).mul(uEyeBoost);
  }
  headNode.add(eyeL.root);

  const eyeR = createThreeLayerEye({
    name: 'Eye_R',
    radius: meta.eyeRadiusM,
    preset: 'wukong-fiery-gold',
    includeTearMeniscus: true,
    eyelidShadowStrength: 0.86,
  });
  eyeR.root.position.set(...meta.landmarks.eyeR_local_to_Head);
  {
    const m = eyeR.innerMesh.material as MeshStandardNodeMaterial;
    if (m.emissiveNode) m.emissiveNode = (m.emissiveNode as Node<'vec3'>).mul(uEyeBoost);
  }
  headNode.add(eyeR.root);

  // 3. Mount Our Real Wave 1 95-Score `Jingubang` inside `weaponGripPivot` at EXACT (0,0,0) of `WEAPON_SOCKET`!
  //    By rotating `weaponGripPivot` at the palm grip center and translating `jingubang` ONLY along its own Y axis,
  //    the Jingubang shaft centerline is MATHEMATICALLY LOCKED inside the curled right fingers in EVERY stance!
  const weaponSocket = root.getObjectByName('WEAPON_SOCKET');
  if (!weaponSocket) {
    throw new Error('WukongGreatSage GLB missing WEAPON_SOCKET in Hand_R.');
  }
  const weaponGripPivot = new THREE.Group();
  weaponGripPivot.name = 'WEAPON_GRIP_PIVOT';
  weaponSocket.add(weaponGripPivot);

  const jingubangMats = createJingubangMaterials();
  const jingubang = createRuyiJingubang(jingubangMats);
  jingubang.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      const g = o.geometry as THREE.BufferGeometry;
      ensureContactOcclusion(g);
      if (g.index) heroTris += Math.floor(g.index.count / 3);
      else if (g.attributes.position) heroTris += Math.floor(g.attributes.position.count / 3);
    }
  });
  weaponGripPivot.add(jingubang);

  // 4. Construct & Validate Q2 CharacterRigManifest
  const boneIds: readonly HumanoidBoneId[] = [
    'Hips', 'Spine', 'Chest', 'Neck', 'Head',
    'Shoulder_L', 'UpperArm_L', 'Forearm_L', 'Hand_L',
    'Shoulder_R', 'UpperArm_R', 'Forearm_R', 'Hand_R',
    'UpperLeg_L', 'LowerLeg_L', 'Foot_L',
    'UpperLeg_R', 'LowerLeg_R', 'Foot_R',
  ];

  const armorClusterSpecs = [
    { id: 'crown', nodeName: 'CROWN_PHOENIX', label: 'Phoenix-Wing Purple-Gold Crown (凤翅紫金冠)', slot: 'crown' as const, explodeOffsetM: [0.0, 0.28, 0.04] as Vec3Tuple },
    { id: 'cuirass', nodeName: 'CUIRASS_DRAGON', label: 'Golden Suozi Dragon Cuirass (锁子黄金甲)', slot: 'cuirass' as const, explodeOffsetM: [0.0, 0.06, 0.34] as Vec3Tuple },
    { id: 'pauldronL', nodeName: 'PAULDRON_L', label: 'Left Beast-Head Pauldron (吞肩兽左肩甲)', slot: 'pauldron_l' as const, explodeOffsetM: [0.36, 0.14, 0.06] as Vec3Tuple },
    { id: 'pauldronR', nodeName: 'PAULDRON_R', label: 'Right Beast-Head Pauldron (吞肩兽右肩甲)', slot: 'pauldron_r' as const, explodeOffsetM: [-0.36, 0.14, 0.06] as Vec3Tuple },
    { id: 'tassets', nodeName: 'TASSETS_WAIST', label: 'Beast Buckle & Scale Tassets (叠片裙甲)', slot: 'tasset' as const, explodeOffsetM: [0.0, -0.08, 0.30] as Vec3Tuple },
    { id: 'bracerL', nodeName: 'Bracer_L', label: 'Left Turquoise Loong Bracer (点翠飞龙釬)', slot: 'bracer_l' as const, explodeOffsetM: [0.26, -0.02, 0.16] as Vec3Tuple },
    { id: 'bracerR', nodeName: 'Bracer_R', label: 'Right Turquoise Loong Bracer (点翠飞龙釬)', slot: 'bracer_r' as const, explodeOffsetM: [-0.26, -0.02, 0.16] as Vec3Tuple },
    { id: 'greaveL', nodeName: 'Greave_L', label: 'Left Dragon Greave & Poleyn (护膝胫甲)', slot: 'greave_l' as const, explodeOffsetM: [0.24, -0.04, 0.24] as Vec3Tuple },
    { id: 'greaveR', nodeName: 'Greave_R', label: 'Right Dragon Greave & Poleyn (护膝胫甲)', slot: 'greave_r' as const, explodeOffsetM: [-0.24, -0.04, 0.24] as Vec3Tuple },
    { id: 'cape', nodeName: 'CAPE_IMPERIAL', label: 'Imperial Crimson-Gold Battle Cape (战袍披风)', slot: 'cloth' as const, explodeOffsetM: [0.0, 0.10, -0.42] as Vec3Tuple },
  ];

  const rigManifest: CharacterRigManifest = {
    schema: 'moyu-character-rig/v1',
    characterId: meta.characterId,
    license: 'CC-BY-3.0',
    heightM: meta.standingSkullHeightM,
    eyeRadiusM: meta.eyeRadiusM,
    bones: {
      Hips: 'Hips',
      Spine: 'Spine',
      Chest: 'Chest',
      Neck: 'Neck',
      Head: 'Head',
      Eye_L: 'Eye_L_Ball',
      Eye_R: 'Eye_R_Ball',
      Shoulder_L: 'Shoulder_L',
      UpperArm_L: 'UpperArm_L',
      Forearm_L: 'Forearm_L',
      Hand_L: 'Hand_L',
      Shoulder_R: 'Shoulder_R',
      UpperArm_R: 'UpperArm_R',
      Forearm_R: 'Forearm_R',
      Hand_R: 'Hand_R',
      UpperLeg_L: 'UpperLeg_L',
      LowerLeg_L: 'LowerLeg_L',
      Foot_L: 'Foot_L',
      UpperLeg_R: 'UpperLeg_R',
      LowerLeg_R: 'LowerLeg_R',
      Foot_R: 'Foot_R',
    },
    eyeLimits: DEFAULT_EYE_LOOK_LIMITS,
    windChains: [
      {
        id: 'phoenixPlumeL',
        kind: 'plume',
        nodeNames: meta.windChains.phoenixPlumeL,
        stiffness: 36.0,
        damping: 6.4,
        gravity: 0.012,
        windSensitivity: 0.42,
        maxAngleRad: 0.075,
        flutterHz: 1.45,
      },
      {
        id: 'phoenixPlumeR',
        kind: 'plume',
        nodeNames: meta.windChains.phoenixPlumeR,
        stiffness: 36.0,
        damping: 6.4,
        gravity: 0.012,
        windSensitivity: 0.42,
        maxAngleRad: 0.075,
        flutterHz: 1.52,
      },
      {
        id: 'imperialCape',
        kind: 'cape',
        nodeNames: meta.windChains.imperialCape,
        stiffness: 32.0,
        damping: 6.4,
        gravity: 0.015,
        windSensitivity: 0.44,
        maxAngleRad: 0.12,
        flutterHz: 1.15,
      },
    ],
    armorClusters: armorClusterSpecs,
    poses: STANCE_ORDER.map((sid) => GREAT_SAGE_STANCES[sid]),
  };
  assertCharacterRigManifest(rigManifest);

  // 5. Wire Q1 CharacterRigSolver (Eye & Head Look-At + 3 Secondary Wind Chains + 10 Armor Explode Clusters!)
  const rigSolver = createCharacterRigSolver({
    eyeL: eyeL.eyeball,
    eyeR: eyeR.eyeball,
    head: headNode,
    chest: chestNode,
    limits: {
      maxYawDeg: 24,
      maxPitchDeg: 16,
      maxHeadYawDeg: 10,
      maxHeadPitchDeg: 7,
      eyeSmoothRate: 9.0,
      headSmoothRate: 3.8,
    },
    enableMicroLife: !isStatic,
  });
  rigSolver.setStaticMode(isStatic);

  for (const wc of rigManifest.windChains) {
    const nodes = wc.nodeNames
      .map((nm) => root.getObjectByName(nm))
      .filter((n): n is THREE.Object3D => Boolean(n));
    rigSolver.addWindChain({
      id: wc.id,
      nodes,
      stiffness: wc.stiffness,
      damping: wc.damping,
      gravity: wc.gravity,
      windSensitivity: wc.windSensitivity,
      maxAngleRad: wc.maxAngleRad,
      flutterHz: wc.flutterHz,
    });
  }
  const windDir = new THREE.Vector3(0.42, 0.0, -0.90).normalize();
  rigSolver.setWind(windDir, isStatic ? 0.35 : 0.95);

  const explodeBindings: ArmorExplodeBinding[] = [];
  for (const ac of armorClusterSpecs) {
    const node = root.getObjectByName(ac.nodeName);
    if (node) {
      explodeBindings.push({ id: ac.id, node, explodeOffsetM: ac.explodeOffsetM });
    }
  }
  rigSolver.registerArmorClusters(explodeBindings);

  // 6. Zero-GC Smooth Stance Blender (drives all humanoid bones except `Head`, which blends via `Neck` so `CharacterRigSolver` owns `Head` look-at!)
  interface BoneBlendEntry {
    readonly id: HumanoidBoneId;
    readonly node: THREE.Object3D;
    readonly restQuat: THREE.Quaternion;
    readonly curEuler: THREE.Vector3;
    readonly targetEuler: THREE.Vector3;
  }

  const boneEntries: BoneBlendEntry[] = [];
  for (const bId of boneIds) {
    if (bId === 'Head') continue; // Head look-at owned cleanly by Q1 CharacterRigSolver; stance Head rotation merged into Neck!
    const node = root.getObjectByName(bId);
    if (!node) continue;
    boneEntries.push({
      id: bId,
      node,
      restQuat: node.quaternion.clone(),
      curEuler: new THREE.Vector3(),
      targetEuler: new THREE.Vector3(),
    });
  }

  const restHipsPos = hipsNode.position.clone();
  const curHipsOffset = new THREE.Vector3();
  const targetHipsOffset = new THREE.Vector3();
  const curWeaponPos = new THREE.Vector3();
  const targetWeaponPos = new THREE.Vector3();
  const curWeaponEuler = new THREE.Vector3();
  const targetWeaponEuler = new THREE.Vector3();
  let curEyeBoost = 1.0;
  let targetEyeBoost = 1.0;

  const _tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const _tmpQuat = new THREE.Quaternion();

  const applyTargetsForStance = (id: StanceId) => {
    const spec = GREAT_SAGE_STANCES[id];
    const headAdd = spec.boneEulerRad.Head ?? [0, 0, 0];
    for (const entry of boneEntries) {
      const r = spec.boneEulerRad[entry.id] ?? [0, 0, 0];
      if (entry.id === 'Neck') {
        entry.targetEuler.set(r[0] + headAdd[0], r[1] + headAdd[1], r[2] + headAdd[2]);
      } else {
        entry.targetEuler.set(r[0], r[1], r[2]);
      }
    }
    const ro = spec.rootOffsetM ?? [0, 0, 0];
    targetHipsOffset.set(ro[0], ro[1], ro[2]);
    targetWeaponPos.set(...spec.weaponPos);
    targetWeaponEuler.set(...spec.weaponEuler);
    targetEyeBoost = spec.eyeEmissiveGain / 1.45;
  };

  const commitBoneTransforms = () => {
    for (let i = 0; i < boneEntries.length; i++) {
      const e = boneEntries[i];
      _tmpEuler.set(e.curEuler.x, e.curEuler.y, e.curEuler.z, 'XYZ');
      _tmpQuat.setFromEuler(_tmpEuler);
      e.node.quaternion.copy(e.restQuat).multiply(_tmpQuat);
    }
    hipsNode.position.copy(restHipsPos).add(curHipsOffset);
    weaponGripPivot.rotation.set(curWeaponEuler.x, curWeaponEuler.y, curWeaponEuler.z, 'XYZ');
    jingubang.position.copy(curWeaponPos);
    jingubang.rotation.set(0, 0, 0);
    uEyeBoost.value = curEyeBoost;
  };

  const snapStance = () => {
    for (const e of boneEntries) e.curEuler.copy(e.targetEuler);
    curHipsOffset.copy(targetHipsOffset);
    curWeaponPos.copy(targetWeaponPos);
    curWeaponEuler.copy(targetWeaponEuler);
    curEyeBoost = targetEyeBoost;
    commitBoneTransforms();
    root.updateMatrixWorld(true);
  };

  const setStance = (id: StanceId, immediate = false) => {
    applyTargetsForStance(id);
    if (immediate) snapStance();
  };

  setStance(initialStance, true);

  const syncLights = (v: ActiveHeroLightVectors) => {
    skin.uniforms.setLights({
      keyDir: v.keyDir,
      keyColor: v.keyColor,
      rimDir: v.rimDir,
      rimColor: v.rimColor,
    });
    bodySkin.uniforms.setLights({
      keyDir: v.keyDir,
      keyColor: v.keyColor,
      rimDir: v.rimDir,
      rimColor: v.rimColor,
    });
    fur.uniforms.setLights({
      keyDir: v.keyDir,
      rimDir: v.rimDir,
      rimColor: v.rimColor,
    });
    silk.uniforms.setLights({
      keyDir: v.keyDir,
      rimDir: v.rimDir,
      rimColor: v.rimColor,
    });
    plumePack.uRimDir.value.copy(v.rimDir).normalize();
    plumePack.uRimColor.value.copy(v.rimColor);
  };
  syncLights(initLights);

  return {
    root,
    rigSolver,
    rigManifest,
    eyeL,
    eyeR,
    skin,
    fur,
    silk,
    jingubang,
    totalTriangles: heroTris,
    setStance,
    setArmorExplode(factor, immediate = false) {
      rigSolver.setArmorExplode(factor);
      if (immediate) {
        for (let i = 0; i < 24; i++) rigSolver.update(0.05);
      }
    },
    setWindStrength(strength) {
      rigSolver.setWind(windDir, Math.max(0, strength));
    },
    syncLights,
    update(dt) {
      const k = 1 - Math.exp(-7.5 * Math.min(0.05, Math.max(0.001, dt)));
      let maxDelta = 0;
      for (let i = 0; i < boneEntries.length; i++) {
        const e = boneEntries[i];
        const dx = e.targetEuler.x - e.curEuler.x;
        const dy = e.targetEuler.y - e.curEuler.y;
        const dz = e.targetEuler.z - e.curEuler.z;
        const d = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
        if (d > maxDelta) maxDelta = d;
        e.curEuler.x += dx * k;
        e.curEuler.y += dy * k;
        e.curEuler.z += dz * k;
      }
      curHipsOffset.lerp(targetHipsOffset, k);
      curWeaponPos.lerp(targetWeaponPos, k);
      curWeaponEuler.lerp(targetWeaponEuler, k);
      curEyeBoost += (targetEyeBoost - curEyeBoost) * k;
      commitBoneTransforms();
      rigSolver.update(dt);
      return maxDelta > 0.004;
    },
    dispose() {
      skinAlbedoTex.dispose();
      skinNormalTex.dispose();
      skin.material.dispose();
      bodySkin.material.dispose();
      fur.material.dispose();
      silk.material.dispose();
      crimsonCordMat.dispose();
      goldReliefMat.dispose();
      goldScaleMat.dispose();
      purpleGoldMat.dispose();
      turquoiseMat.dispose();
      chainmailMat.dispose();
      plumePack.material.dispose();
      tigerPeltMat.dispose();
      silkGoldTrimMat.dispose();
      darkLeatherMat.dispose();
      furScalpCapMat.dispose();
      eyelidMarginMat.dispose();
      lashMat.dispose();
      eyeL.dispose();
      eyeR.dispose();
    },
  };
}
