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
 * Startup-baked 512x512 Reeve's Pheasant Tail Plume (`翎子`) Texture:
 * Iconic alternating golden-amber / crimson-gold / deep espresso-black chevron bands + fine feathered barbules!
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
      const chevronV = v - distC * 0.042;
      const barbCoord = chevronV * 190.0 + Math.sin(u * 38.0) * 0.6;
      const barb = 0.5 + 0.5 * Math.sin(barbCoord * Math.PI * 2);
      const barbEdge = sstep(0.98, 0.72, distC + (1 - barb) * 0.16);

      // Iconic Reeve's pheasant alternating espresso-black & crimson-gold ocelli bands (~26 bands along 1.35m plume!)
      const bandPhase = chevronV * 25.0 + 0.25 * Math.sin(distC * Math.PI);
      const bandF = bandPhase - Math.floor(bandPhase);
      const darkBar = sstep(0.26, 0.42, bandF) * (1.0 - sstep(0.62, 0.78, bandF));
      const goldRim = Math.exp(-Math.pow((bandF - 0.24) / 0.08, 2)) + Math.exp(-Math.pow((bandF - 0.80) / 0.08, 2));

      // Deep Reeve's pheasant espresso-black & burnished antique-gold eyespot chevron bands (zero neon orange!)
      const quillMask = sstep(0.08, 0.02, distC);
      let r = 0.54 * (1 - darkBar * 0.90) + goldRim * 0.22;
      let g = 0.30 * (1 - darkBar * 0.92) + goldRim * 0.16;
      let b = 0.10 * (1 - darkBar * 0.88) + goldRim * 0.04;

      // Deep dark crimson-copper feather sheen near base & outer tip
      const crimsonTint = (1 - sstep(0.0, 0.26, v)) * 0.60 + sstep(0.74, 0.98, v) * 0.50;
      r = r * (1 - crimsonTint * 0.42) + 0.46 * crimsonTint * 0.42;
      g = g * (1 - crimsonTint * 0.56) + 0.09 * crimsonTint * 0.56;

      // Burnished bronze-gold quill rachis
      r = r * (1 - quillMask) + 0.68 * quillMask;
      g = g * (1 - quillMask) + 0.50 * quillMask;
      b = b * (1 - quillMask) + 0.18 * quillMask;

      const microShade = 0.78 + 0.26 * barb;
      const o = (row + px) * 4;
      rgba[o] = Math.round(clamp01(r * microShade) * 255);
      rgba[o + 1] = Math.round(clamp01(g * microShade) * 255);
      rgba[o + 2] = Math.round(clamp01(b * microShade) * 255);
      // Alpha preserves crisp feathered barbule fringes along outer plume borders!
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

  // Deep Game Science weathered oxidized antique bronze-gold chiaroscuro (charred dark iron-bronze cavities + burnished museum gold ridges — ZERO bright yellow tinsel!)
  const res = reliefCavityGoldPolish({
    P: positionLocal,
    occ: contactOccNode(),
    curvature: surfaceCurvature(),
    bundle,
    uvRepeat: kind === 'dragonScale' ? [1.25, 1.25] : [1.0, 1.0],
    cavityColor: purpleAlloy ? vec3(0.022, 0.011, 0.015) : vec3(0.016, 0.011, 0.006),
    midBrassColor: purpleAlloy ? vec3(0.16, 0.08, 0.08) : vec3(0.14, 0.098, 0.042),
    ridgeGoldColor: purpleAlloy ? vec3(0.46, 0.27, 0.18) : vec3(0.48, 0.35, 0.13),
    crestHighlightColor: purpleAlloy ? vec3(0.74, 0.52, 0.32) : vec3(0.76, 0.59, 0.25),
    reliefDepth: kind === 'dragonCloud' ? 0.0052 : 0.0044,
    hammerFreq: 68,
    hammerDepth: 0.00034,
    geoCurvatureWeight: 0.54,
    cavityRoughness: 0.92,
    ridgeRoughness: 0.28,
    ridgeMetalness: 0.94,
  });

  mat.colorNode = res.albedo;
  mat.roughnessNode = res.roughness;
  mat.metalnessNode = res.metalness;
  mat.normalNode = bumpNormal(res.height);
  mat.clearcoat = 0.08;
  mat.clearcoatRoughness = 0.34;
  mat.envMapIntensity = 0.66;
  return mat;
}

function createTurquoiseEnamelMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  mat.name = 'char017/kingfisher-turquoise-enamel';
  const P = positionLocal;
  const vein = lutFbm(P.mul(42.0), 3).mul(0.5).add(0.5);
  const micro = lutNoise(P.mul(140.0)).mul(0.5).add(0.5);
  // Deep antique kingfisher cloisonné enamel / dark Ming jade (NOT bright plastic cyan!)
  const deepTeal = color('#052a2b');
  const kingfisher = color('#0e5e58');
  const goldFleck = color('#b08a38');
  let col = mix(deepTeal, kingfisher, smoothstep(0.22, 0.78, vein));
  col = mix(col, goldFleck, smoothstep(0.82, 0.94, micro).mul(0.45));
  mat.colorNode = col;
  mat.roughnessNode = clamp(mix(float(0.24), float(0.40), vein), 0.20, 0.46);
  mat.metalnessNode = smoothstep(0.82, 0.94, micro).mul(0.55);
  mat.clearcoat = 0.52;
  mat.clearcoatRoughness = 0.18;
  mat.ior = 1.54;
  mat.normalNode = bumpNormal(vein.mul(0.00055).mul(aaFactor(160)));
  mat.envMapIntensity = 0.82;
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
  // Weathered dark warm bronze-russet macaque facial skin (matching ref-04 — ZERO red raccoon eye-rings or pale pink skin!)
  const skin = createHumanSkinSSSMaterial({
    albedoTex: skinAlbedoTex,
    normalTex: skinNormalTex,
    baseTintHex: '#5c3c2c',
    sssStrength: 0.18,
    backlightPower: 0.24,
    oiliness: 0.22,
    poreTile: 20.0,
    poreNormalStrength: 0.64,
    scanNormalStrength: 1.05,
    useHeadUvZones: true,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  // Grade scanned face albedo smoothly to weathered bronze-russet macaque complexion & tame red SSS emissive so brow shadow stays natural umber!
  if (skin.material.colorNode) {
    skin.material.colorNode = (skin.material.colorNode as Node<'vec3'>).mul(vec3(0.45, 0.36, 0.30));
  }
  if (skin.material.emissiveNode) {
    skin.material.emissiveNode = (skin.material.emissiveNode as Node<'vec3'>).mul(0.24);
  }
  skin.material.envMapIntensity = 0.46;

  // Dedicated clean muscular body skin (`Under_Forearm`, `Hand_Skin`, `Under_Warrior_Neck` — ZERO face-scan UV bleed!)
  const bodySkin = createHumanSkinSSSMaterial({
    baseTintHex: '#5e3828',
    sssStrength: 0.48,
    backlightPower: 0.54,
    oiliness: 0.24,
    poreTile: 14.0,
    poreNormalStrength: 0.50,
    useHeadUvZones: false,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  bodySkin.material.envMapIntensity = 0.52;

  // Authentic Game Science wild grizzled macaque fur (matching ref-04: deep charcoal-brown root -> silver-taupe/ash-gold tip + blazing backlit rim!)
  const fur = createHairFurAnisotropicMaterial({
    preset: 'wukong-fur',
    alphaTest: 0.45,
    darkenFactor: 0.82,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  fur.uniforms.uRootColor.value.set('#140d08');
  fur.uniforms.uTipColor.value.set('#a8977d');
  fur.uniforms.uPrimarySpecColor.value.set('#dfd2be');
  fur.uniforms.uSecondarySpecColor.value.set('#7a5b38');
  fur.uniforms.uBacklitRimColor.value.set('#f0bc74');
  fur.uniforms.uPrimaryStrength.value = 0.28;
  fur.uniforms.uSecondaryStrength.value = 0.24;
  fur.uniforms.uBacklitStrength.value = 0.92;

  // Deep velvety dark oxblood-crimson imperial battle brocade silk (heavy, moody & dark even under intense backlight!)
  const silk = createClothSilkSheenMaterial({
    preset: 'imperial-silk',
    uvScale: 2.2,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  silk.uniforms.uBaseColor.value.set('#1a0203');
  silk.uniforms.uFoldShadowColor.value.set('#070101');
  silk.uniforms.uSheenColor.value.set('#4c100a');
  silk.uniforms.uBrocadeGoldColor.value.set('#74521c');
  silk.uniforms.uBrocadeMix.value = 0.30;
  silk.uniforms.uSheenStrength.value = 0.24;
  silk.material.sheen = 0.38;
  silk.material.sheenColor.set('#540e0b');
  silk.material.envMapIntensity = 0.42;

  // Dedicated rich Tang-crimson braided silk cord & neck scarf material (`mat_crimson_cord` — ref-01 & ref-04 signature accent!)
  const crimsonCordMat = new MeshPhysicalNodeMaterial();
  crimsonCordMat.name = 'char017/crimson-silk-cord';
  {
    const braid = lutFbm(positionLocal.mul(85.0), 3).mul(0.5).add(0.5);
    crimsonCordMat.colorNode = mix(color('#3d0707'), color('#841412'), braid);
    crimsonCordMat.roughnessNode = mix(float(0.62), float(0.38), braid);
    crimsonCordMat.metalness = 0.04;
    crimsonCordMat.sheen = 0.85;
    crimsonCordMat.sheenColor.set('#c43422');
    crimsonCordMat.sheenRoughness = 0.44;
    crimsonCordMat.normalNode = bumpNormal(braid.mul(0.0009).mul(aaFactor(160)));
    crimsonCordMat.envMapIntensity = 0.56;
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
    const g = lutFbm(positionLocal.mul(36.0), 2).mul(0.5).add(0.5);
    silkGoldTrimMat.colorNode = mix(color('#8f6d2a'), color('#e2be68'), g);
    silkGoldTrimMat.roughnessNode = mix(float(0.36), float(0.22), g);
    silkGoldTrimMat.metalness = 0.82;
    silkGoldTrimMat.envMapIntensity = 1.18;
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
    const fine = lutNoise(positionWorld.mul(140.0)).mul(0.5).add(0.5);
    furScalpCapMat.colorNode = mix(color('#1b0e06'), color('#3d2210'), fine);
    furScalpCapMat.roughness = 0.68;
    furScalpCapMat.metalness = 0.0;
    furScalpCapMat.envMapIntensity = 0.28;
  }

  const eyelidMarginMat = new MeshPhysicalNodeMaterial();
  eyelidMarginMat.name = 'char017/eyelid-margin';
  {
    const wb = smoothstep(0.08, 0.78, float(1.0).sub(uv().y));
    // Dark weathered macaque orbital eyelid margin (ZERO bright pink ring!)
    eyelidMarginMat.colorNode = mix(color('#281610'), color('#42271c'), wb);
    eyelidMarginMat.roughnessNode = mix(float(0.18), float(0.46), wb);
    eyelidMarginMat.clearcoatNode = mix(float(0.70), float(0.18), wb);
    eyelidMarginMat.clearcoatRoughness = 0.14;
    eyelidMarginMat.envMapIntensity = 0.45;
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

  const uEyeBoost = uniform(1.0);

  const eyeL = createThreeLayerEye({
    name: 'Eye_L',
    radius: meta.eyeRadiusM,
    preset: 'wukong-fiery-gold',
    includeTearMeniscus: true,
    eyelidShadowStrength: 0.72,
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
    eyelidShadowStrength: 0.72,
  });
  eyeR.root.position.set(...meta.landmarks.eyeR_local_to_Head);
  {
    const m = eyeR.innerMesh.material as MeshStandardNodeMaterial;
    if (m.emissiveNode) m.emissiveNode = (m.emissiveNode as Node<'vec3'>).mul(uEyeBoost);
  }
  headNode.add(eyeR.root);

  // 3. Mount Our Real Wave 1 95-Score `Jingubang` (`src/assets/wukong7r/jingubang.ts`) onto `WEAPON_SOCKET`!
  const weaponSocket = root.getObjectByName('WEAPON_SOCKET');
  if (!weaponSocket) {
    throw new Error('WukongGreatSage GLB missing WEAPON_SOCKET in Hand_R.');
  }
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
  weaponSocket.add(jingubang);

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
        stiffness: 26.0,
        damping: 4.8,
        gravity: 0.035,
        windSensitivity: 1.45,
        maxAngleRad: 0.34,
        flutterHz: 1.55,
      },
      {
        id: 'phoenixPlumeR',
        kind: 'plume',
        nodeNames: meta.windChains.phoenixPlumeR,
        stiffness: 26.0,
        damping: 4.8,
        gravity: 0.035,
        windSensitivity: 1.45,
        maxAngleRad: 0.34,
        flutterHz: 1.62,
      },
      {
        id: 'imperialCape',
        kind: 'cape',
        nodeNames: meta.windChains.imperialCape,
        stiffness: 22.0,
        damping: 5.4,
        gravity: 0.03,
        windSensitivity: 0.95,
        maxAngleRad: 0.30,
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
    jingubang.position.copy(curWeaponPos);
    jingubang.rotation.set(curWeaponEuler.x, curWeaponEuler.y, curWeaponEuler.z, 'XYZ');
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
