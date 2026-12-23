import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { normalMap, texture, uv, vec2 } from 'three/tsl';

export type MasonryTrimBandId =
  | 'fortress_brick'
  | 'bluestone_slab'
  | 'cast_iron'
  | 'pine_bark'
  | 'banner_cloth';

export type TimberTrimBandId =
  | 'timber_crimson'
  | 'timber_xuanzi'
  | 'roof_grey_tile'
  | 'roof_green_glazed'
  | 'bluestone_plinth'
  | 'lattice_door';

export type YuhuangPavilionModuleId =
  | 'mainPavilion'
  | 'bellDrumTower'
  | 'tianwangHall'
  | 'sideHall'
  | 'hangingFlowerGate';

export type YuhuangFortressModuleId =
  | 'citywallBay'
  | 'bastionStairGate'
  | 'stoneMoatBridge'
  | 'garrisonProps';

export type YuhuangModuleId = YuhuangPavilionModuleId | YuhuangFortressModuleId;

export type YuhuangPropId =
  | 'ironIncenseCenser'
  | 'garrisonBrazier'
  | 'bixiStele'
  | 'bluestoneBalustrade4m'
  | 'mingWarBanner'
  | 'gnarledSnowPine'
  | 'frostLocustTree';

export type OpticalClassTag = 'dielectric' | 'metal' | 'emissive';

export type ContactModeTag = 'weathered-rest' | 'organic-grow' | 'clean-gasket';

export type OpenSheetClassTag = 'foliage-card' | 'decal';

export interface YuhuangScannedPbrMaps {
  readonly albedo: THREE.Texture;
  readonly normal: THREE.Texture;
  /** Packed linear RGB: R = Roughness, G = Displacement/Height, B = AO. */
  readonly rda: THREE.Texture;
  dispose(): void;
}

export interface YuhuangScannedPbrPack {
  readonly brick: YuhuangScannedPbrMaps;
  readonly stone: YuhuangScannedPbrMaps;
  readonly timber: YuhuangScannedPbrMaps;
  readonly roofTile: YuhuangScannedPbrMaps;
  readonly snow: YuhuangScannedPbrMaps;
  readonly decals: {
    readonly color: THREE.Texture;
    readonly mask: THREE.Texture;
    dispose(): void;
  };
  readonly pineSprig: THREE.Texture;
  dispose(): void;
}

/**
 * Static literal `import.meta.url` texture URLs so Vite 8 `vite-plugin-singlefile`
 * bundles all CC0 scanned PBR maps, A7CR decal atlas, and alpha pine sprig into
 * zero-network `file://` HTML showcases.
 */
export const YUHUANG_SCANNED_PBR_URLS = {
  brick: {
    albedo: new URL('./textures/ming-brick-albedo.webp', import.meta.url).href,
    normal: new URL('./textures/ming-brick-normal.webp', import.meta.url).href,
    rda: new URL('./textures/ming-brick-rda.webp', import.meta.url).href,
  },
  stone: {
    albedo: new URL('./textures/ming-stone-albedo.webp', import.meta.url).href,
    normal: new URL('./textures/ming-stone-normal.webp', import.meta.url).href,
    rda: new URL('./textures/ming-stone-rda.webp', import.meta.url).href,
  },
  timber: {
    albedo: new URL('./textures/ming-timber-albedo.webp', import.meta.url).href,
    normal: new URL('./textures/ming-timber-normal.webp', import.meta.url).href,
    rda: new URL('./textures/ming-timber-rda.webp', import.meta.url).href,
  },
  roofTile: {
    albedo: new URL('./textures/ming-roof-tile-albedo.webp', import.meta.url).href,
    normal: new URL('./textures/ming-roof-tile-normal.webp', import.meta.url).href,
    rda: new URL('./textures/ming-roof-tile-rda.webp', import.meta.url).href,
  },
  snow: {
    albedo: new URL('./textures/ming-snow-albedo.webp', import.meta.url).href,
    normal: new URL('./textures/ming-snow-normal.webp', import.meta.url).href,
    rda: new URL('./textures/ming-snow-rda.webp', import.meta.url).href,
  },
  decalsColor: new URL('./textures/yh-a7cr-decals.jpg', import.meta.url).href,
  decalsMask: new URL('./textures/yh-a7cr-decals-mask.png', import.meta.url).href,
  pineSprigAlpha: new URL('./textures/yh-pine-sprig-alpha.png', import.meta.url).href,
} as const;

export const YUHUANG_PROP_IDS: readonly YuhuangPropId[] = [
  'ironIncenseCenser',
  'garrisonBrazier',
  'bixiStele',
  'bluestoneBalustrade4m',
  'mingWarBanner',
  'gnarledSnowPine',
  'frostLocustTree',
];

export const YUHUANG_PROP_NODE_NAMES: Readonly<Record<YuhuangPropId, string>> = {
  ironIncenseCenser: 'prop_iron_incense_censer',
  garrisonBrazier: 'prop_garrison_brazier',
  bixiStele: 'prop_bixi_stele',
  bluestoneBalustrade4m: 'prop_bluestone_balustrade_4m',
  mingWarBanner: 'prop_ming_war_banner',
  gnarledSnowPine: 'prop_gnarled_snow_pine',
  frostLocustTree: 'prop_frost_locust_tree',
};

/**
 * Exact glTF UV `V` ranges (`flipY = false`, `0.0` = top of PNG, `1.0` = bottom of PNG)
 * matching `tools/blender-yuhuang-gen/fortress_builders.py` (`TRIM_BANDS_GLTF`).
 */
export const YH_MASONRY_TRIM_UV_BANDS_GLTF: Readonly<Record<MasonryTrimBandId, readonly [number, number]>> = {
  fortress_brick: [0.006, 0.244],
  bluestone_slab: [0.256, 0.478],
  cast_iron: [0.490, 0.665],
  pine_bark: [0.678, 0.837],
  banner_cloth: [0.850, 0.994],
};

/** Runtime-resolved GLB filenames across both Wave 1C (pavilions) and Wave 1D (fortress & props). */
export const YUHUANG_MODULE_FILES: Readonly<Record<YuhuangModuleId, string>> = {
  mainPavilion: 'yh-main-pavilion.glb',
  bellDrumTower: 'yh-bell-drum-tower.glb',
  tianwangHall: 'yh-tianwang-hall.glb',
  sideHall: 'yh-side-hall.glb',
  hangingFlowerGate: 'yh-hanging-flower-gate.glb',
  citywallBay: 'yh-citywall-bay.glb',
  bastionStairGate: 'yh-bastion-stair-gate.glb',
  stoneMoatBridge: 'yh-stone-moat-bridge.glb',
  garrisonProps: 'yh-garrison-props.glb',
};

export interface YuhuangSocketPlacement {
  readonly label: string;
  readonly position: readonly [number, number, number];
  readonly rotY: number;
}

/** Shared Stage 0 + W1-C world socket coordinates (Three.js Y-up meters, `+Z` = South, `-Z` = North). */
export const YUHUANG_WORLD_SOCKETS: Readonly<Record<YuhuangModuleId, readonly YuhuangSocketPlacement[]>> = {
  mainPavilion: [
    { label: 'Main Pavilion', position: [0, 5.4, -15.5], rotY: 0 },
  ],
  bellDrumTower: [
    { label: 'East Bell Tower', position: [11.5, 5.4, -3.5], rotY: 0 },
    { label: 'West Drum Tower', position: [-11.5, 5.4, -3.5], rotY: 0 },
  ],
  tianwangHall: [
    { label: 'Tianwang Hall', position: [0, 2.2, 33.0], rotY: 0 },
  ],
  sideHall: [
    { label: 'East Botang', position: [13.5, 2.2, 22.0], rotY: -Math.PI / 2 },
    { label: 'West Zhaitang', position: [-13.5, 2.2, 22.0], rotY: Math.PI / 2 },
  ],
  hangingFlowerGate: [
    { label: 'East Flower Gate', position: [21.5, 5.4, -13.5], rotY: Math.PI / 2 },
    { label: 'West Flower Gate', position: [-21.5, 5.4, -13.5], rotY: -Math.PI / 2 },
  ],
  citywallBay: [
    { label: 'North City Wall Bay (20m X-pitch, deck +5.4m)', position: [0, -5.2, -32.0], rotY: 0 },
  ],
  bastionStairGate: [
    { label: 'Central Bastion 18-Step Stair & 过山门', position: [0, 2.2, 6.0], rotY: 0 },
  ],
  stoneMoatBridge: [
    { label: 'North Frozen-Moat Bridge', position: [0, -5.2, -46.0], rotY: 0 },
  ],
  garrisonProps: [
    { label: 'Reusable Prop Pack (extract via extractYuhuangProp)', position: [0, 0, 0], rotY: 0 },
  ],
};

export const YUHUANG_MASONRY_TRIM_FILES = {
  albedo: 'yh-masonry-trim-albedo.png',
  normal: 'yh-masonry-trim-normal.png',
  orm: 'yh-masonry-trim-orm.png',
} as const;

export const YUHUANG_TIMBER_TRIM_FILES = {
  albedo: 'yh-timber-trim-albedo.png',
  normal: 'yh-timber-trim-normal.png',
  orm: 'yh-timber-trim-orm.png',
} as const;

export interface YuhuangTrimTextures {
  readonly albedo: THREE.Texture;
  readonly normal: THREE.Texture;
  readonly orm: THREE.Texture;
  dispose(): void;
}

export interface YuhuangModuleMeta {
  readonly id: YuhuangModuleId;
  readonly file: string;
  readonly triangles: number;
  readonly meshCount: number;
  readonly realDims: readonly [number, number, number];
  readonly minY: number;
}

export interface CreateMasonryTrimMaterialOptions {
  readonly name?: string;
  readonly uScale?: number;
  readonly vScale?: number;
  readonly normalScale?: number;
}

export interface LoadYuhuangKitOptions {
  /** Maximum anisotropic texture filtering on masonry trim maps (default `8`). */
  readonly maxAnisotropy?: number;
  /** Upgrade masonry-trim GLB materials to TSL `MeshStandardNodeMaterial` (default `true` in browser). */
  readonly upgradeNodeMaterials?: boolean;
}

export interface YuhuangFortressKitBundle {
  readonly masonryTrimTextures: YuhuangTrimTextures;
  readonly templates: {
    readonly citywallBay: THREE.Group;
    readonly bastionStairGate: THREE.Group;
    readonly stoneMoatBridge: THREE.Group;
    readonly garrisonPropsPack: THREE.Group;
  };
  readonly stats: {
    readonly totalTriangles: number;
    readonly citywallBay: YuhuangModuleMeta;
    readonly bastionStairGate: YuhuangModuleMeta;
    readonly stoneMoatBridge: YuhuangModuleMeta;
    readonly garrisonPropsPack: YuhuangModuleMeta;
  };
  createCitywallBay(): THREE.Group;
  createBastionStairGate(): THREE.Group;
  createStoneMoatBridge(): THREE.Group;
  createProp(id: YuhuangPropId): THREE.Group;
  createMasonryTrimMaterial(band: MasonryTrimBandId, opts?: CreateMasonryTrimMaterialOptions): MeshStandardNodeMaterial;
  dispose(): void;
}

export interface YuhuangKitBundle extends YuhuangFortressKitBundle {
  readonly timberTrimTextures: YuhuangTrimTextures;
  readonly templates: YuhuangFortressKitBundle['templates'] & {
    readonly mainPavilion: THREE.Group;
    readonly bellDrumTower: THREE.Group;
    readonly tianwangHall: THREE.Group;
    readonly sideHall: THREE.Group;
    readonly hangingFlowerGate: THREE.Group;
  };
  readonly stats: YuhuangFortressKitBundle['stats'] & {
    readonly mainPavilion: YuhuangModuleMeta;
    readonly bellDrumTower: YuhuangModuleMeta;
    readonly tianwangHall: YuhuangModuleMeta;
    readonly sideHall: YuhuangModuleMeta;
    readonly hangingFlowerGate: YuhuangModuleMeta;
  };
  createMainPavilion(): THREE.Group;
  createBellDrumTower(): THREE.Group;
  createTianwangHall(): THREE.Group;
  createSideHall(): THREE.Group;
  createHangingFlowerGate(): THREE.Group;
}

// Static literal `new URL(..., import.meta.url)` constants so Vite 8 `vite-plugin-singlefile`
// (`assetsInlineLimit: Infinity`) inlines every GLB and PNG trimsheet into offline single-file HTML.
const MODEL_URLS: Readonly<Record<YuhuangModuleId, string>> = {
  mainPavilion: new URL('./models/yh-main-pavilion.glb', import.meta.url).href,
  bellDrumTower: new URL('./models/yh-bell-drum-tower.glb', import.meta.url).href,
  tianwangHall: new URL('./models/yh-tianwang-hall.glb', import.meta.url).href,
  sideHall: new URL('./models/yh-side-hall.glb', import.meta.url).href,
  hangingFlowerGate: new URL('./models/yh-hanging-flower-gate.glb', import.meta.url).href,
  citywallBay: new URL('./models/yh-citywall-bay.glb', import.meta.url).href,
  bastionStairGate: new URL('./models/yh-bastion-stair-gate.glb', import.meta.url).href,
  stoneMoatBridge: new URL('./models/yh-stone-moat-bridge.glb', import.meta.url).href,
  garrisonProps: new URL('./models/yh-garrison-props.glb', import.meta.url).href,
};

const MASONRY_TRIM_URLS = {
  albedo: new URL('./textures/yh-masonry-trim-albedo.png', import.meta.url).href,
  normal: new URL('./textures/yh-masonry-trim-normal.png', import.meta.url).href,
  orm: new URL('./textures/yh-masonry-trim-orm.png', import.meta.url).href,
} as const;

const TIMBER_TRIM_URLS = {
  albedo: new URL('./textures/yh-timber-trim-albedo.png', import.meta.url).href,
  normal: new URL('./textures/yh-timber-trim-normal.png', import.meta.url).href,
  orm: new URL('./textures/yh-timber-trim-orm.png', import.meta.url).href,
} as const;

export function getMasonryTrimUvRange(band: MasonryTrimBandId): readonly [number, number] {
  return YH_MASONRY_TRIM_UV_BANDS_GLTF[band];
}

function isMasonryTrimBandId(value: unknown): value is MasonryTrimBandId {
  return (
    value === 'fortress_brick' ||
    value === 'bluestone_slab' ||
    value === 'cast_iron' ||
    value === 'pine_bark' ||
    value === 'banner_cloth'
  );
}

function isOpticalClassTag(value: unknown): value is OpticalClassTag {
  return value === 'dielectric' || value === 'metal' || value === 'emissive';
}

function isContactModeTag(value: unknown): value is ContactModeTag {
  return value === 'weathered-rest' || value === 'organic-grow' || value === 'clean-gasket';
}

function collectNameChain(obj: THREE.Object3D, mat: THREE.Material | null | undefined): string {
  const parts: string[] = [];
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.name) parts.push(cur.name);
    cur = cur.parent;
  }
  if (mat?.name) parts.push(mat.name);
  return parts.join(' ').toLowerCase();
}

function resolveOpticalClass(obj: THREE.Object3D, mat: THREE.Material | null | undefined): OpticalClassTag {
  const combined = collectNameChain(obj, mat);
  if (/brazier_embers|lantern_paper|ember|lantern_glow/.test(combined)) return 'emissive';
  if (isOpticalClassTag(mat?.userData?.opticalClass)) return mat.userData.opticalClass;
  if (isOpticalClassTag(obj.userData?.opticalClass)) return obj.userData.opticalClass;
  if (/bronze_bell|iron_bell|plaque_gold|bronze_patina|cast_iron/.test(combined)) return 'metal';
  if (mat instanceof THREE.MeshStandardMaterial) {
    if (mat.emissive.r + mat.emissive.g + mat.emissive.b > 0.25) return 'emissive';
    if (mat.metalness >= 0.80) return 'metal';
  }
  return 'dielectric';
}

function resolveOpenSheetClass(
  obj: THREE.Object3D,
  mat: THREE.Material | null | undefined,
): OpenSheetClassTag | undefined {
  const direct = obj.userData?.openSheetClass ?? mat?.userData?.openSheetClass;
  if (direct === 'foliage-card' || direct === 'decal') return direct;
  const att = obj.userData?.attachment ?? mat?.userData?.attachment;
  if (att === 'foliage-card' || att === 'decal') return att;
  const combined = collectNameChain(obj, mat);
  if (/foliage[_-]?card|pine_needles|sprig_card/.test(combined)) return 'foliage-card';
  if (/(?:^|[_\-/ ])decal(?:$|[_\-/ 0-9])/.test(combined)) return 'decal';
  return undefined;
}

function resolveIsSnowShell(
  obj: THREE.Object3D,
  mat: THREE.Material | null | undefined,
): boolean {
  if (obj.userData?.isSnowShell === true || mat?.userData?.isSnowShell === true) return true;
  const combined = collectNameChain(obj, mat);
  return /snow_shell|snow_drift|snow_cushion|snow_cap|snow_icicle|icicle/.test(combined);
}

function resolveContactMode(
  obj: THREE.Object3D,
  mat: THREE.Material | null | undefined,
  opticalClass: OpticalClassTag,
): ContactModeTag {
  if (isContactModeTag(obj.userData?.contactMode)) return obj.userData.contactMode;
  let cur: THREE.Object3D | null = obj.parent;
  while (cur) {
    if (isContactModeTag(cur.userData?.contactMode)) return cur.userData.contactMode;
    cur = cur.parent;
  }
  const combined = collectNameChain(obj, mat);
  if (/snow_drift|drift_mound|gnarled_snow_pine|frost_locust_tree|pine_bark|pine_needles|tree|trunk|root/.test(combined)) {
    return 'organic-grow';
  }
  if (
    opticalClass === 'emissive' ||
    /bronze_bell|iron_bell|plaque_gold|bronze_patina|brazier_embers|lantern_paper/.test(combined)
  ) {
    return 'clean-gasket';
  }
  if (isContactModeTag(mat?.userData?.contactMode)) return mat.userData.contactMode;
  return 'weathered-rest';
}

export function applyYuhuangSemanticTags(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const opticalClass = resolveOpticalClass(obj, mat);
    const contactMode = resolveContactMode(obj, mat, opticalClass);
    const openSheetClass = resolveOpenSheetClass(obj, mat);
    const isSnowShell = resolveIsSnowShell(obj, mat);
    obj.userData.opticalClass = opticalClass;
    obj.userData.contactMode = contactMode;
    if (openSheetClass) {
      obj.userData.openSheetClass = openSheetClass;
      obj.userData.attachment = openSheetClass;
    }
    if (isSnowShell) {
      obj.userData.isSnowShell = true;
    }
    if (mat) {
      mat.userData.opticalClass = opticalClass;
      mat.userData.contactMode = contactMode;
      if (openSheetClass) {
        mat.userData.openSheetClass = openSheetClass;
        mat.userData.attachment = openSheetClass;
        if (openSheetClass === 'foliage-card') {
          mat.side = THREE.DoubleSide;
          if (mat instanceof THREE.MeshStandardMaterial || mat instanceof MeshStandardNodeMaterial) {
            mat.alphaTest = Math.max(mat.alphaTest || 0, 0.42);
          }
        }
      }
      if (isSnowShell) {
        mat.userData.isSnowShell = true;
      }
    }
  });
}

function decodeBase64DataUri(dataUri: string): ArrayBuffer {
  const b64 = dataUri.slice(dataUri.indexOf(',') + 1);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

async function readBinaryUrl(url: string): Promise<ArrayBuffer> {
  if (url.startsWith('data:')) {
    return decodeBase64DataUri(url);
  }
  if (typeof window === 'undefined' && url.startsWith('file://')) {
    const fsMod = (await import(/* @vite-ignore */ 'node:fs')) as typeof import('node:fs');
    const urlMod = (await import(/* @vite-ignore */ 'node:url')) as typeof import('node:url');
    const buf = fsMod.readFileSync(urlMod.fileURLToPath(url));
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`loadYuhuangKit: failed to fetch binary asset (${resp.status}): ${url}`);
  }
  return resp.arrayBuffer();
}

async function loadImageTextureOffline(
  url: string,
  name: string,
  srgb: boolean,
  maxAnisotropy: number,
  wrapT: THREE.Wrapping = THREE.ClampToEdgeWrapping,
): Promise<THREE.Texture> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    const placeholder = new THREE.DataTexture(new Uint8Array([180, 180, 180, 255]), 1, 1);
    placeholder.name = name;
    placeholder.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    placeholder.wrapS = THREE.RepeatWrapping;
    placeholder.wrapT = wrapT;
    placeholder.flipY = false;
    placeholder.needsUpdate = true;
    return placeholder;
  }
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.decoding = 'sync';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`loadYuhuangKit: failed to decode texture: ${name}`));
    el.src = url;
  });
  const tex = new THREE.Texture(img);
  tex.name = name;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = wrapT;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropy;
  tex.flipY = false;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export async function loadYuhuangScannedPbrPack(
  options: Pick<LoadYuhuangKitOptions, 'maxAnisotropy'> = {},
): Promise<YuhuangScannedPbrPack> {
  const maxAniso = options.maxAnisotropy ?? 8;
  const loadTriple = async (
    label: string,
    urls: { readonly albedo: string; readonly normal: string; readonly rda: string },
  ): Promise<YuhuangScannedPbrMaps> => {
    const [albedo, normal, rda] = await Promise.all([
      loadImageTextureOffline(urls.albedo, `yuhuang/scanned-${label}-albedo`, true, maxAniso, THREE.RepeatWrapping),
      loadImageTextureOffline(urls.normal, `yuhuang/scanned-${label}-normal`, false, maxAniso, THREE.RepeatWrapping),
      loadImageTextureOffline(urls.rda, `yuhuang/scanned-${label}-rda`, false, maxAniso, THREE.RepeatWrapping),
    ]);
    return {
      albedo,
      normal,
      rda,
      dispose(): void {
        albedo.dispose();
        normal.dispose();
        rda.dispose();
      },
    };
  };

  const [brick, stone, timber, roofTile, snow, decalsColor, decalsMask, pineSprig] =
    await Promise.all([
      loadTriple('brick', YUHUANG_SCANNED_PBR_URLS.brick),
      loadTriple('stone', YUHUANG_SCANNED_PBR_URLS.stone),
      loadTriple('timber', YUHUANG_SCANNED_PBR_URLS.timber),
      loadTriple('roof-tile', YUHUANG_SCANNED_PBR_URLS.roofTile),
      loadTriple('snow', YUHUANG_SCANNED_PBR_URLS.snow),
      loadImageTextureOffline(YUHUANG_SCANNED_PBR_URLS.decalsColor, 'yuhuang/a7cr-decals-color', true, maxAniso, THREE.ClampToEdgeWrapping),
      loadImageTextureOffline(YUHUANG_SCANNED_PBR_URLS.decalsMask, 'yuhuang/a7cr-decals-mask', false, maxAniso, THREE.ClampToEdgeWrapping),
      loadImageTextureOffline(YUHUANG_SCANNED_PBR_URLS.pineSprigAlpha, 'yuhuang/pine-sprig-alpha', true, maxAniso, THREE.ClampToEdgeWrapping),
    ]);
  decalsColor.wrapS = THREE.ClampToEdgeWrapping;
  decalsMask.wrapS = THREE.ClampToEdgeWrapping;
  pineSprig.wrapS = THREE.ClampToEdgeWrapping;

  return {
    brick,
    stone,
    timber,
    roofTile,
    snow,
    decals: {
      color: decalsColor,
      mask: decalsMask,
      dispose(): void {
        decalsColor.dispose();
        decalsMask.dispose();
      },
    },
    pineSprig,
    dispose(): void {
      brick.dispose();
      stone.dispose();
      timber.dispose();
      roofTile.dispose();
      snow.dispose();
      decalsColor.dispose();
      decalsMask.dispose();
      pineSprig.dispose();
    },
  };
}

interface MinimalGltfJson {
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: Array<{
    name?: string;
    mesh?: number;
    children?: number[];
    matrix?: number[];
    translation?: [number, number, number];
    rotation?: [number, number, number, number];
    scale?: [number, number, number];
    extras?: Record<string, unknown>;
  }>;
  meshes?: Array<{
    name?: string;
    primitives: Array<{
      attributes: Record<string, number>;
      indices?: number;
      material?: number;
    }>;
    extras?: Record<string, unknown>;
  }>;
  materials?: Array<{
    name?: string;
    doubleSided?: boolean;
    alphaMode?: string;
    alphaCutoff?: number;
    pbrMetallicRoughness?: {
      baseColorFactor?: [number, number, number, number];
      metallicFactor?: number;
      roughnessFactor?: number;
    };
    emissiveFactor?: [number, number, number];
    extras?: Record<string, unknown>;
  }>;
  accessors?: Array<{
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT4';
    normalized?: boolean;
  }>;
  bufferViews?: Array<{
    buffer: number;
    byteOffset?: number;
    byteLength: number;
    byteStride?: number;
  }>;
}

function parseGlbBufferPure(arrayBuf: ArrayBuffer, rootName: string): THREE.Group {
  const dvHeader = new DataView(arrayBuf);
  if (arrayBuf.byteLength < 20 || dvHeader.getUint32(0, true) !== 0x46546c67) {
    throw new Error(`loadYuhuangKit: invalid GLB header for ${rootName}`);
  }
  const jsonLen = dvHeader.getUint32(12, true);
  const jsonBytes = new Uint8Array(arrayBuf, 20, jsonLen);
  const gltf: MinimalGltfJson = JSON.parse(new TextDecoder('utf-8').decode(jsonBytes));

  let binOffset = 0;
  let binLength = 0;
  const chunk1Off = 20 + jsonLen;
  if (chunk1Off + 8 <= arrayBuf.byteLength && dvHeader.getUint32(chunk1Off + 4, true) === 0x004e4942) {
    binLength = dvHeader.getUint32(chunk1Off, true);
    binOffset = chunk1Off + 8;
  }
  const binDv = new DataView(arrayBuf, binOffset, binLength);

  const compCount: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const compBpe: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

  const readFloats = (accIdx: number): { data: Float32Array; itemSize: number } => {
    const acc = gltf.accessors?.[accIdx];
    const bv = acc?.bufferView !== undefined ? gltf.bufferViews?.[acc.bufferView] : undefined;
    if (!acc || !bv) throw new Error(`loadYuhuangKit: invalid GLB accessor ${accIdx}`);
    const itemSize = compCount[acc.type] ?? 3;
    const bpe = compBpe[acc.componentType] ?? 4;
    const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const stride = bv.byteStride ?? itemSize * bpe;
    const out = new Float32Array(acc.count * itemSize);
    for (let i = 0; i < acc.count; i++) {
      const rOff = base + i * stride;
      for (let c = 0; c < itemSize; c++) {
        const off = rOff + c * bpe;
        let v = 0;
        if (acc.componentType === 5126) v = binDv.getFloat32(off, true);
        else if (acc.componentType === 5123) v = acc.normalized ? binDv.getUint16(off, true) / 65535 : binDv.getUint16(off, true);
        else if (acc.componentType === 5122) v = acc.normalized ? Math.max(-1, binDv.getInt16(off, true) / 32767) : binDv.getInt16(off, true);
        else if (acc.componentType === 5121) v = acc.normalized ? binDv.getUint8(off) / 255 : binDv.getUint8(off);
        else if (acc.componentType === 5120) v = acc.normalized ? Math.max(-1, binDv.getInt8(off) / 127) : binDv.getInt8(off);
        else if (acc.componentType === 5125) v = binDv.getUint32(off, true);
        out[i * itemSize + c] = v;
      }
    }
    return { data: out, itemSize };
  };

  const readIndices = (accIdx: number): Uint32Array => {
    const acc = gltf.accessors?.[accIdx];
    const bv = acc?.bufferView !== undefined ? gltf.bufferViews?.[acc.bufferView] : undefined;
    if (!acc || !bv) throw new Error(`loadYuhuangKit: invalid GLB index accessor ${accIdx}`);
    const bpe = compBpe[acc.componentType] ?? 2;
    const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const stride = bv.byteStride ?? bpe;
    const out = new Uint32Array(acc.count);
    for (let i = 0; i < acc.count; i++) {
      const off = base + i * stride;
      if (acc.componentType === 5121) out[i] = binDv.getUint8(off);
      else if (acc.componentType === 5123) out[i] = binDv.getUint16(off, true);
      else out[i] = binDv.getUint32(off, true);
    }
    return out;
  };

  const mats = (gltf.materials ?? []).map((gm, idx) => {
    const pbr = gm.pbrMetallicRoughness;
    const f = pbr?.baseColorFactor ?? [0.8, 0.8, 0.8, 1];
    const ef = gm.emissiveFactor ?? [0, 0, 0];
    const mat = new THREE.MeshStandardMaterial({
      name: gm.name ?? `yuhuang_mat_${idx}`,
      color: new THREE.Color().setRGB(f[0], f[1], f[2], THREE.LinearSRGBColorSpace),
      metalness: pbr?.metallicFactor ?? 0,
      roughness: pbr?.roughnessFactor ?? 0.72,
      emissive: new THREE.Color().setRGB(ef[0], ef[1], ef[2], THREE.LinearSRGBColorSpace),
      side: gm.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      alphaTest: gm.alphaMode === 'MASK' ? (gm.alphaCutoff ?? 0.5) : 0,
    });
    if (gm.extras) Object.assign(mat.userData, gm.extras);
    return mat;
  });
  const defaultMat = new THREE.MeshStandardMaterial({ name: 'yuhuang_default_mat' });

  const buildNode = (nIdx: number): THREE.Object3D => {
    const gn = gltf.nodes?.[nIdx];
    if (!gn) return new THREE.Group();
    let obj: THREE.Object3D;
    if (gn.mesh !== undefined && gltf.meshes?.[gn.mesh]) {
      const gm = gltf.meshes[gn.mesh];
      const makePrim = (prim: (typeof gm.primitives)[number], pIdx: number): THREE.Mesh => {
        const geom = new THREE.BufferGeometry();
        if (prim.attributes.POSITION !== undefined) {
          const p = readFloats(prim.attributes.POSITION);
          geom.setAttribute('position', new THREE.BufferAttribute(p.data, p.itemSize));
        }
        if (prim.attributes.NORMAL !== undefined) {
          const n = readFloats(prim.attributes.NORMAL);
          geom.setAttribute('normal', new THREE.BufferAttribute(n.data, n.itemSize));
        }
        if (prim.attributes.TEXCOORD_0 !== undefined) {
          const u = readFloats(prim.attributes.TEXCOORD_0);
          geom.setAttribute('uv', new THREE.BufferAttribute(u.data, u.itemSize));
        }
        if (prim.indices !== undefined) {
          geom.setIndex(new THREE.BufferAttribute(readIndices(prim.indices), 1));
        }
        geom.computeBoundingBox();
        geom.computeBoundingSphere();
        const mat = prim.material !== undefined ? (mats[prim.material] ?? defaultMat) : defaultMat;
        const mesh = new THREE.Mesh(geom, mat);
        const base = gn.name ?? gm.name ?? `mesh_${nIdx}`;
        mesh.name = gm.primitives.length === 1 ? base : `${base}_${pIdx}`;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (gm.extras) Object.assign(mesh.userData, gm.extras);
        if (gn.extras) Object.assign(mesh.userData, gn.extras);
        return mesh;
      };
      if (gm.primitives.length === 1) {
        obj = makePrim(gm.primitives[0], 0);
      } else {
        obj = new THREE.Group();
        obj.name = gn.name ?? gm.name ?? `group_${nIdx}`;
        gm.primitives.forEach((pr, idx) => obj.add(makePrim(pr, idx)));
      }
    } else {
      obj = new THREE.Group();
      obj.name = gn.name ?? `node_${nIdx}`;
    }
    if (gn.extras) Object.assign(obj.userData, gn.extras);
    if (gn.matrix && gn.matrix.length === 16) {
      new THREE.Matrix4().fromArray(gn.matrix).decompose(obj.position, obj.quaternion, obj.scale);
    } else {
      if (gn.translation) obj.position.set(gn.translation[0], gn.translation[1], gn.translation[2]);
      if (gn.rotation) obj.quaternion.set(gn.rotation[0], gn.rotation[1], gn.rotation[2], gn.rotation[3]);
      if (gn.scale) obj.scale.set(gn.scale[0], gn.scale[1], gn.scale[2]);
    }
    for (const cIdx of gn.children ?? []) {
      obj.add(buildNode(cIdx));
    }
    return obj;
  };

  const root = new THREE.Group();
  root.name = rootName;
  const sceneIdx = gltf.scene ?? 0;
  for (const rIdx of gltf.scenes?.[sceneIdx]?.nodes ?? []) {
    root.add(buildNode(rIdx));
  }
  root.updateMatrixWorld(true);
  return root;
}

async function loadGlbGroupOffline(url: string, rootName: string): Promise<THREE.Group> {
  const buffer = await readBinaryUrl(url);
  if (typeof window === 'undefined') {
    return parseGlbBufferPure(buffer, rootName);
  }
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(buffer, '');
  gltf.scene.name = rootName;
  gltf.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
  gltf.scene.updateMatrixWorld(true);
  return gltf.scene;
}

function buildMasonryTrimNodeMaterial(
  name: string,
  band: MasonryTrimBandId,
  opticalClass: OpticalClassTag,
  contactMode: ContactModeTag,
  trimTextures: YuhuangTrimTextures,
  normalStrength = 0.9,
  uvCoordNode: Node<'vec2'> = uv(),
): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ name });
  const ormSample = texture(trimTextures.orm, uvCoordNode);
  mat.colorNode = texture(trimTextures.albedo, uvCoordNode).rgb;
  mat.aoNode = ormSample.r;
  mat.roughnessNode = ormSample.g;
  mat.metalnessNode = ormSample.b;
  mat.normalNode = normalMap(
    texture(trimTextures.normal, uvCoordNode),
    vec2(normalStrength, normalStrength),
  );
  mat.userData.trimBand = band;
  mat.userData.opticalClass = opticalClass;
  mat.userData.contactMode = contactMode;
  return mat;
}

export function createMasonryTrimMaterial(
  band: MasonryTrimBandId,
  trimTextures: YuhuangTrimTextures,
  opts: CreateMasonryTrimMaterialOptions = {},
): MeshStandardNodeMaterial {
  const [vLo, vHi] = YH_MASONRY_TRIM_UV_BANDS_GLTF[band];
  const uScale = opts.uScale ?? 1.0;
  const vScale = opts.vScale ?? 1.0;
  const baseUv = uv();
  const mappedUv = vec2(baseUv.x.mul(uScale), baseUv.y.mul(vScale).fract().mul(vHi - vLo).add(vLo));
  const opticalClass: OpticalClassTag = band === 'cast_iron' ? 'metal' : 'dielectric';
  const contactMode: ContactModeTag = band === 'pine_bark' ? 'organic-grow' : 'weathered-rest';
  return buildMasonryTrimNodeMaterial(
    opts.name ?? `yh_trim_${band}`,
    band,
    opticalClass,
    contactMode,
    trimTextures,
    opts.normalScale ?? 0.9,
    mappedUv,
  );
}

function upgradeMasonryMaterialsToNode(
  root: THREE.Object3D,
  trimTextures: YuhuangTrimTextures,
  cache: Map<string, MeshStandardNodeMaterial>,
): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const src = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!src || src instanceof MeshStandardNodeMaterial) return;
    if (!(src instanceof THREE.MeshStandardMaterial)) return;

    const opticalClass = resolveOpticalClass(obj, src);
    const contactMode = resolveContactMode(obj, src, opticalClass);
    const rawBand = src.userData?.trimBand;
    // Leave W1-C timber-trim GLB materials untouched (they map W1-C's own yh-timber-trim-*.png).
    if (!isMasonryTrimBandId(rawBand)) return;

    const key = `${src.name || src.uuid}::${rawBand}::${contactMode}`;
    let upgraded = cache.get(key);
    if (!upgraded) {
      upgraded = buildMasonryTrimNodeMaterial(
        src.name,
        rawBand,
        opticalClass,
        contactMode,
        trimTextures,
        0.9,
      );
      if (src.userData?.moyuSlot) {
        upgraded.userData.moyuSlot = src.userData.moyuSlot;
      }
      cache.set(key, upgraded);
    }
    obj.material = upgraded;
  });
}

function measureModuleMeta(id: YuhuangModuleId, group: THREE.Group): YuhuangModuleMeta {
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  const size = new THREE.Vector3();
  box.getSize(size);
  let triangles = 0;
  let meshCount = 0;
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      meshCount++;
      const idx = obj.geometry.getIndex();
      const pos = obj.geometry.getAttribute('position');
      triangles += Math.floor((idx ? idx.count : (pos?.count ?? 0)) / 3);
    }
  });
  return {
    id,
    file: YUHUANG_MODULE_FILES[id],
    triangles,
    meshCount,
    realDims: [
      Math.round(size.x * 1000) / 1000,
      Math.round(size.y * 1000) / 1000,
      Math.round(size.z * 1000) / 1000,
    ],
    minY: Math.round(box.min.y * 10000) / 10000,
  };
}

/**
 * Extract and clone one of the 7 named props from `yh-garrison-props.glb`,
 * centered at local `(0, 0, 0)` with snapped `minY = 0.000m`.
 */
export function extractYuhuangProp(packRoot: THREE.Group, id: YuhuangPropId): THREE.Group {
  const nodeName = YUHUANG_PROP_NODE_NAMES[id];
  const found = packRoot.getObjectByName(nodeName);
  if (!found) {
    throw new Error(`loadYuhuangKit: prop "${nodeName}" not found in "${packRoot.name}"`);
  }
  const cloned = found.clone(true);
  cloned.position.set(0, 0, 0);
  cloned.rotation.set(0, 0, 0);
  cloned.scale.set(1, 1, 1);

  const wrapper = cloned instanceof THREE.Group ? cloned : new THREE.Group().add(cloned);
  wrapper.name = nodeName;
  wrapper.position.set(0, 0, 0);
  wrapper.rotation.set(0, 0, 0);
  wrapper.scale.set(1, 1, 1);
  wrapper.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(wrapper);
  if (Number.isFinite(box.min.y) && Math.abs(box.min.y) > 1e-5 && Math.abs(box.min.y) < 0.05) {
    for (const child of wrapper.children) {
      child.position.y -= box.min.y;
    }
    wrapper.updateMatrixWorld(true);
  }
  applyYuhuangSemanticTags(wrapper);
  return wrapper;
}

export async function loadYuhuangMasonryTrimTextures(
  options: Pick<LoadYuhuangKitOptions, 'maxAnisotropy'> = {},
): Promise<YuhuangTrimTextures> {
  const maxAniso = options.maxAnisotropy ?? 8;
  const [albedo, normal, orm] = await Promise.all([
    loadImageTextureOffline(MASONRY_TRIM_URLS.albedo, 'yuhuang/masonry-trim-albedo', true, maxAniso),
    loadImageTextureOffline(MASONRY_TRIM_URLS.normal, 'yuhuang/masonry-trim-normal', false, maxAniso),
    loadImageTextureOffline(MASONRY_TRIM_URLS.orm, 'yuhuang/masonry-trim-orm', false, maxAniso),
  ]);
  return {
    albedo,
    normal,
    orm,
    dispose(): void {
      albedo.dispose();
      normal.dispose();
      orm.dispose();
    },
  };
}

export async function loadYuhuangTimberTrimTextures(
  options: Pick<LoadYuhuangKitOptions, 'maxAnisotropy'> = {},
): Promise<YuhuangTrimTextures> {
  const maxAniso = options.maxAnisotropy ?? 8;
  const [albedo, normal, orm] = await Promise.all([
    loadImageTextureOffline(TIMBER_TRIM_URLS.albedo, 'yuhuang/timber-trim-albedo', true, maxAniso),
    loadImageTextureOffline(TIMBER_TRIM_URLS.normal, 'yuhuang/timber-trim-normal', false, maxAniso),
    loadImageTextureOffline(TIMBER_TRIM_URLS.orm, 'yuhuang/timber-trim-orm', false, maxAniso),
  ]);
  return {
    albedo,
    normal,
    orm,
    dispose(): void {
      albedo.dispose();
      normal.dispose();
      orm.dispose();
    },
  };
}

export async function loadYuhuangModule(
  id: YuhuangModuleId,
  options: LoadYuhuangKitOptions & { masonryTrimTextures?: YuhuangTrimTextures } = {},
): Promise<THREE.Group> {
  const file = YUHUANG_MODULE_FILES[id];
  const group = await loadGlbGroupOffline(MODEL_URLS[id], file.replace(/\.glb$/, ''));
  applyYuhuangSemanticTags(group);
  const shouldUpgrade = options.upgradeNodeMaterials ?? typeof window !== 'undefined';
  if (shouldUpgrade && options.masonryTrimTextures) {
    upgradeMasonryMaterialsToNode(group, options.masonryTrimTextures, new Map());
  }
  return group;
}

export const loadMainPavilion = (opts?: LoadYuhuangKitOptions) => loadYuhuangModule('mainPavilion', opts);
export const loadBellDrumTower = (opts?: LoadYuhuangKitOptions) => loadYuhuangModule('bellDrumTower', opts);
export const loadTianwangHall = (opts?: LoadYuhuangKitOptions) => loadYuhuangModule('tianwangHall', opts);
export const loadSideHall = (opts?: LoadYuhuangKitOptions) => loadYuhuangModule('sideHall', opts);
export const loadHangingFlowerGate = (opts?: LoadYuhuangKitOptions) => loadYuhuangModule('hangingFlowerGate', opts);
export const loadCitywallBay = (opts?: LoadYuhuangKitOptions) => loadYuhuangModule('citywallBay', opts);
export const loadBastionStairGate = (opts?: LoadYuhuangKitOptions) => loadYuhuangModule('bastionStairGate', opts);
export const loadStoneMoatBridge = (opts?: LoadYuhuangKitOptions) => loadYuhuangModule('stoneMoatBridge', opts);
export const loadGarrisonProps = (opts?: LoadYuhuangKitOptions) => loadYuhuangModule('garrisonProps', opts);

/**
 * Load Wave 1D's 4 fortress/prop GLBs and shared masonry trimsheet (works standalone before W1-C merges).
 */
export async function loadYuhuangFortressKit(options: LoadYuhuangKitOptions = {}): Promise<YuhuangFortressKitBundle> {
  const shouldUpgrade = options.upgradeNodeMaterials ?? typeof window !== 'undefined';
  const [masonryTrimTextures, citywallBay, bastionStairGate, stoneMoatBridge, garrisonPropsPack] =
    await Promise.all([
      loadYuhuangMasonryTrimTextures(options),
      loadGlbGroupOffline(MODEL_URLS.citywallBay, 'yh-citywall-bay'),
      loadGlbGroupOffline(MODEL_URLS.bastionStairGate, 'yh-bastion-stair-gate'),
      loadGlbGroupOffline(MODEL_URLS.stoneMoatBridge, 'yh-stone-moat-bridge'),
      loadGlbGroupOffline(MODEL_URLS.garrisonProps, 'yh-garrison-props'),
    ]);

  const templates = { citywallBay, bastionStairGate, stoneMoatBridge, garrisonPropsPack };
  const nodeMatCache = new Map<string, MeshStandardNodeMaterial>();
  const customTrimMats: MeshStandardNodeMaterial[] = [];

  for (const grp of Object.values(templates)) {
    applyYuhuangSemanticTags(grp);
    if (shouldUpgrade) {
      upgradeMasonryMaterialsToNode(grp, masonryTrimTextures, nodeMatCache);
    }
  }

  const citywallMeta = measureModuleMeta('citywallBay', citywallBay);
  const stairGateMeta = measureModuleMeta('bastionStairGate', bastionStairGate);
  const bridgeMeta = measureModuleMeta('stoneMoatBridge', stoneMoatBridge);
  const propsMeta = measureModuleMeta('garrisonProps', garrisonPropsPack);

  return {
    masonryTrimTextures,
    templates,
    stats: {
      totalTriangles:
        citywallMeta.triangles + stairGateMeta.triangles + bridgeMeta.triangles + propsMeta.triangles,
      citywallBay: citywallMeta,
      bastionStairGate: stairGateMeta,
      stoneMoatBridge: bridgeMeta,
      garrisonPropsPack: propsMeta,
    },
    createCitywallBay(): THREE.Group {
      return citywallBay.clone(true);
    },
    createBastionStairGate(): THREE.Group {
      return bastionStairGate.clone(true);
    },
    createStoneMoatBridge(): THREE.Group {
      return stoneMoatBridge.clone(true);
    },
    createProp(id: YuhuangPropId): THREE.Group {
      return extractYuhuangProp(garrisonPropsPack, id);
    },
    createMasonryTrimMaterial(
      band: MasonryTrimBandId,
      opts?: CreateMasonryTrimMaterialOptions,
    ): MeshStandardNodeMaterial {
      const mat = createMasonryTrimMaterial(band, masonryTrimTextures, opts);
      customTrimMats.push(mat);
      return mat;
    },
    dispose(): void {
      masonryTrimTextures.dispose();
      for (const m of nodeMatCache.values()) m.dispose();
      for (const m of customTrimMats) m.dispose();
      for (const grp of Object.values(templates)) {
        grp.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
          }
        });
      }
    },
  };
}

/**
 * Load all 9 Yuhuang Bastion GLBs (Wave 1C's 5 Ming pavilions + Wave 1D's 4 fortress/prop packs).
 */
export async function loadYuhuangKit(options: LoadYuhuangKitOptions = {}): Promise<YuhuangKitBundle> {
  const shouldUpgrade = options.upgradeNodeMaterials ?? typeof window !== 'undefined';
  const [
    fortressKit,
    timberTrimTextures,
    mainPavilion,
    bellDrumTower,
    tianwangHall,
    sideHall,
    hangingFlowerGate,
  ] = await Promise.all([
    loadYuhuangFortressKit(options),
    loadYuhuangTimberTrimTextures(options),
    loadGlbGroupOffline(MODEL_URLS.mainPavilion, 'yh-main-pavilion'),
    loadGlbGroupOffline(MODEL_URLS.bellDrumTower, 'yh-bell-drum-tower'),
    loadGlbGroupOffline(MODEL_URLS.tianwangHall, 'yh-tianwang-hall'),
    loadGlbGroupOffline(MODEL_URLS.sideHall, 'yh-side-hall'),
    loadGlbGroupOffline(MODEL_URLS.hangingFlowerGate, 'yh-hanging-flower-gate'),
  ]);

  const pavilionTemplates = {
    mainPavilion,
    bellDrumTower,
    tianwangHall,
    sideHall,
    hangingFlowerGate,
  };
  const pavMatCache = new Map<string, MeshStandardNodeMaterial>();
  for (const grp of Object.values(pavilionTemplates)) {
    applyYuhuangSemanticTags(grp);
    if (shouldUpgrade) {
      upgradeMasonryMaterialsToNode(grp, fortressKit.masonryTrimTextures, pavMatCache);
    }
  }

  const mainPavMeta = measureModuleMeta('mainPavilion', mainPavilion);
  const bellDrumMeta = measureModuleMeta('bellDrumTower', bellDrumTower);
  const tianwangMeta = measureModuleMeta('tianwangHall', tianwangHall);
  const sideHallMeta = measureModuleMeta('sideHall', sideHall);
  const flowerGateMeta = measureModuleMeta('hangingFlowerGate', hangingFlowerGate);

  return {
    ...fortressKit,
    timberTrimTextures,
    templates: {
      ...fortressKit.templates,
      ...pavilionTemplates,
    },
    stats: {
      ...fortressKit.stats,
      totalTriangles:
        fortressKit.stats.totalTriangles +
        mainPavMeta.triangles +
        bellDrumMeta.triangles +
        tianwangMeta.triangles +
        sideHallMeta.triangles +
        flowerGateMeta.triangles,
      mainPavilion: mainPavMeta,
      bellDrumTower: bellDrumMeta,
      tianwangHall: tianwangMeta,
      sideHall: sideHallMeta,
      hangingFlowerGate: flowerGateMeta,
    },
    createMainPavilion(): THREE.Group {
      return mainPavilion.clone(true);
    },
    createBellDrumTower(): THREE.Group {
      return bellDrumTower.clone(true);
    },
    createTianwangHall(): THREE.Group {
      return tianwangHall.clone(true);
    },
    createSideHall(): THREE.Group {
      return sideHall.clone(true);
    },
    createHangingFlowerGate(): THREE.Group {
      return hangingFlowerGate.clone(true);
    },
    dispose(): void {
      fortressKit.dispose();
      timberTrimTextures.dispose();
      for (const m of pavMatCache.values()) m.dispose();
      for (const grp of Object.values(pavilionTemplates)) {
        grp.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
          }
        });
      }
    },
  };
}
