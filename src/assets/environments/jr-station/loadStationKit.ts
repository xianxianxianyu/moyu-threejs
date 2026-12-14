import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { float, normalMap, texture, uv, vec2 } from 'three/tsl';

export type TrimBandId =
  | 'corrugated_roof'
  | 'brushed_stainless'
  | 'rubber_gasket'
  | 'concrete_tile'
  | 'tactile_yellow'
  | 'painted_steel';

export type CleanPropId =
  | 'vendingMachine'
  | 'recyclingBin'
  | 'waitingBench'
  | 'stationLightbox'
  | 'foldedUmbrella'
  | 'catenaryMast';

export type RuinedPropId =
  | 'ruinedVendingMachine'
  | 'ruinedRecyclingBin'
  | 'ruinedHangingSign'
  | 'ruinedConcreteSlabs'
  | 'gnarledTreeTrunk'
  | 'climbingVines';

export type OpticalClassTag = 'dielectric' | 'metal' | 'transmissive' | 'emissive';

export type ContactModeTag = 'organic-grow' | 'weathered-rest' | 'clean-gasket';

export type OverpassPartId = 'bridgeSpan' | 'supportPiers' | 'stairwellCore' | 'rooftopPlant';

export const OVERPASS_PART_IDS: readonly OverpassPartId[] = [
  'bridgeSpan',
  'supportPiers',
  'stairwellCore',
  'rooftopPlant',
];

export type TokyoBuildingId =
  | 'building_shopfront_3f'
  | 'building_apartment_4f'
  | 'building_clinic_karaoke_3f'
  | 'building_corner_office_5f';

export const TOKYO_BUILDING_IDS: readonly TokyoBuildingId[] = [
  'building_shopfront_3f',
  'building_apartment_4f',
  'building_clinic_karaoke_3f',
  'building_corner_office_5f',
];

/**
 * Exact glTF UV `V` ranges (`flipY = false`, `0.0` = top of PNG, `1.0` = bottom of PNG)
 * matching `tools/blender-env-gen/generate_station_trimsheet.py` and `kit_builders_core.py`.
 */
export const STATION_TRIM_UV_BANDS_GLTF: Readonly<Record<TrimBandId, readonly [number, number]>> = {
  corrugated_roof: [0.008, 0.192],
  brushed_stainless: [0.207, 0.35],
  rubber_gasket: [0.364, 0.392],
  concrete_tile: [0.406, 0.61],
  tactile_yellow: [0.625, 0.809],
  painted_steel: [0.824, 0.992],
};

const CLEAN_PROP_NODE_NAMES: Readonly<Record<CleanPropId, string>> = {
  vendingMachine: 'prop_vending_machine',
  recyclingBin: 'prop_recycling_bin',
  waitingBench: 'prop_waiting_bench',
  stationLightbox: 'prop_station_lightbox',
  foldedUmbrella: 'prop_folded_umbrella',
  catenaryMast: 'prop_catenary_mast',
};

const RUINED_PROP_NODE_NAMES: Readonly<Record<RuinedPropId, string>> = {
  ruinedVendingMachine: 'ruined_vending_machine',
  ruinedRecyclingBin: 'ruined_recycling_bin',
  ruinedHangingSign: 'ruined_hanging_sign',
  ruinedConcreteSlabs: 'ruined_concrete_slabs',
  gnarledTreeTrunk: 'ruined_gnarled_tree_trunk',
  climbingVines: 'ruined_climbing_vines',
};

const OVERPASS_PART_NODE_NAMES: Readonly<Record<OverpassPartId, string>> = {
  bridgeSpan: 'overpass_bridge_span',
  supportPiers: 'overpass_support_piers',
  stairwellCore: 'overpass_stairwell_core',
  rooftopPlant: 'overpass_rooftop_plant',
};

const TOKYO_BUILDING_NODE_NAMES: Readonly<Record<TokyoBuildingId, string>> = {
  building_shopfront_3f: 'building_shopfront_3f',
  building_apartment_4f: 'building_apartment_4f',
  building_clinic_karaoke_3f: 'building_clinic_karaoke_3f',
  building_corner_office_5f: 'building_corner_office_5f',
};

// Static relative `new URL(..., import.meta.url)` literals resolve across ALL THREE runtimes:
// 1. Vite singlefile production build (`assetsInlineLimit: Infinity` -> offline `data:...;base64,...`)
// 2. Vite dev server (`verify-lens.ts` -> `http://127.0.0.1:<port>/...`)
// 3. Pure Node `tsx` (`verify-law.ts` -> `file:///.../models/*.glb` with zero `?url` loader crash!)
const E233_GLB_URL = new URL('./models/jr-e233-car-module.glb', import.meta.url).href;
const CANOPY_GLB_URL = new URL('./models/jr-canopy-truss-bay.glb', import.meta.url).href;
const SCREEN_DOOR_GLB_URL = new URL('./models/jr-screen-door-bay.glb', import.meta.url).href;
const PROPS_CLEAN_GLB_URL = new URL('./models/jr-props-clean.glb', import.meta.url).href;
const PROPS_RUINED_GLB_URL = new URL('./models/jr-props-ruined.glb', import.meta.url).href;
const OVERPASS_GLB_URL = new URL('./models/jr-overpass-concourse.glb', import.meta.url).href;
const TOKYO_BUILDINGS_GLB_URL = new URL('./models/jr-tokyo-buildings-kit.glb', import.meta.url).href;

const TRIM_ALBEDO_URL = new URL('./textures/station-trim-albedo.png', import.meta.url).href;
const TRIM_NORMAL_URL = new URL('./textures/station-trim-normal.png', import.meta.url).href;
const TRIM_ORM_URL = new URL('./textures/station-trim-orm.png', import.meta.url).href;

export interface StationTrimTextures {
  readonly albedo: THREE.Texture;
  readonly normal: THREE.Texture;
  readonly orm: THREE.Texture;
  dispose(): void;
}

export interface StationModuleMeta {
  readonly id: string;
  readonly triangles: number;
  readonly meshCount: number;
  readonly realDims: readonly [number, number, number];
  readonly minY: number;
}

export interface CreateTrimMaterialOptions {
  readonly name?: string;
  readonly uScale?: number;
  readonly vScale?: number;
  readonly normalScale?: number;
}

export interface LoadStationKitOptions {
  /** Maximum anisotropic texture filtering on trim sheet maps (default `8`). */
  readonly maxAnisotropy?: number;
  /** Upgrade GLB materials to TSL `MeshStandardNodeMaterial` wired to the shared trim sheet (default `true` in browser). */
  readonly upgradeNodeMaterials?: boolean;
}

export interface StationKitBundle {
  readonly trimTextures: StationTrimTextures;
  readonly templates: {
    readonly e233Car: THREE.Group;
    readonly canopyBay: THREE.Group;
    readonly screenDoorBay: THREE.Group;
    readonly cleanPropsPack: THREE.Group;
    readonly ruinedPropsPack: THREE.Group;
    readonly overpassConcourse: THREE.Group;
    readonly tokyoBuildingsPack: THREE.Group;
  };
  readonly stats: {
    readonly totalTriangles: number;
    readonly e233Car: StationModuleMeta;
    readonly canopyBay: StationModuleMeta;
    readonly screenDoorBay: StationModuleMeta;
    readonly cleanPropsPack: StationModuleMeta;
    readonly ruinedPropsPack: StationModuleMeta;
    readonly overpassConcourse: StationModuleMeta;
    readonly tokyoBuildingsPack: StationModuleMeta;
  };
  /** Clone a 20.0m-pitch (`19.5m` body) JR E233-0 Chuo Line commuter car grounded at `minY = 0.000m`. */
  createE233Car(): THREE.Group;
  /** Clone a `6.50m` station canopy truss bay (`3.35m` beam clearance) grounded at `minY = 0.000m`. */
  createCanopyBay(): THREE.Group;
  /** Clone a `3.25m` half-height platform screen door bay (`1.100m` top cap) grounded at `minY = 0.000m`. */
  createScreenDoorBay(): THREE.Group;
  /** Clone an operational `018` station hero prop centered at `(0, 0, 0)` with grounded `minY = 0.000m`. */
  createCleanProp(id: CleanPropId): THREE.Group;
  /** Clone a post-apocalyptic `017` ruined/organic hero prop centered at `(0, 0, 0)` with grounded `minY = 0.000m`. */
  createRuinedProp(id: RuinedPropId): THREE.Group;
  /** Clone the complete 18.0m JR elevated station overpass concourse grounded at `minY = 0.000m`. */
  createOverpassConcourse(): THREE.Group;
  /** Clone a named sub-assembly of the JR elevated overpass concourse (`bridgeSpan`, `supportPiers`, `stairwellCore`, `rooftopPlant`). */
  createOverpassPart(id: OverpassPartId): THREE.Group;
  /** Clone one of the 4 tileable multi-story Tokyo Koenji architectural modules centered at `(0, 0, 0)` with `minY = 0.000m`. */
  createTokyoBuilding(id: TokyoBuildingId): THREE.Group;
  /** Create a standalone TSL `MeshStandardNodeMaterial` mapped to one of the 5 Trim Sheet bands. */
  createTrimMaterial(band: TrimBandId, opts?: CreateTrimMaterialOptions): MeshStandardNodeMaterial;
  dispose(): void;
}

function isTrimBandId(value: unknown): value is TrimBandId {
  return (
    value === 'corrugated_roof' ||
    value === 'brushed_stainless' ||
    value === 'rubber_gasket' ||
    value === 'concrete_tile' ||
    value === 'tactile_yellow' ||
    value === 'painted_steel'
  );
}

function isOpticalClassTag(value: unknown): value is OpticalClassTag {
  return (
    value === 'dielectric' ||
    value === 'metal' ||
    value === 'transmissive' ||
    value === 'emissive'
  );
}

function isContactModeTag(value: unknown): value is ContactModeTag {
  return (
    value === 'organic-grow' ||
    value === 'weathered-rest' ||
    value === 'clean-gasket'
  );
}

function resolveContactMode(
  obj: THREE.Object3D,
  mat: THREE.Material | null | undefined,
  fallback: ContactModeTag,
): ContactModeTag {
  if (isContactModeTag(obj.userData?.contactMode)) {
    return obj.userData.contactMode;
  }
  let cur: THREE.Object3D | null = obj.parent;
  while (cur) {
    if (isContactModeTag(cur.userData?.contactMode)) {
      return cur.userData.contactMode;
    }
    cur = cur.parent;
  }
  if (isContactModeTag(mat?.userData?.contactMode)) {
    return mat.userData.contactMode;
  }
  const combined = `${obj.name} ${mat?.name ?? ''}`.toLowerCase();
  if (/tree|bark|vine|root/.test(combined)) {
    return 'organic-grow';
  }
  if (/ruined|canopy|pillar|rafter|truss|purlin|gutter|downspout|ridge|skylight|overpass|shopfront|apartment|clinic|office|catenary|hvac|tank|concrete|roof|awning/.test(combined)) {
    return 'weathered-rest';
  }
  return fallback;
}

function applyContactModeTags(root: THREE.Object3D, fallback: ContactModeTag): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const mode = resolveContactMode(obj, mat, fallback);
    obj.userData.contactMode = mode;
    if (mat && !isContactModeTag(mat.userData?.contactMode)) {
      mat.userData.contactMode = mode;
    }
  });
}

function decodeBase64DataUri(dataUri: string): ArrayBuffer {
  const commaIdx = dataUri.indexOf(',');
  const b64 = dataUri.slice(commaIdx + 1);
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
    throw new Error(`loadStationKit: failed to load binary asset (${resp.status}): ${url}`);
  }
  return resp.arrayBuffer();
}

async function loadImageTextureOffline(
  url: string,
  name: string,
  srgb: boolean,
  maxAnisotropy: number,
): Promise<THREE.Texture> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    const placeholder = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
    placeholder.name = name;
    placeholder.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    placeholder.flipY = false;
    placeholder.needsUpdate = true;
    return placeholder;
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.decoding = 'sync';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`loadStationKit: failed to decode texture image: ${name}`));
    el.src = url;
  });

  const tex = new THREE.Texture(img);
  tex.name = name;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropy;
  tex.flipY = false; // glTF UV convention: row 0 = V 0.0
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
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

/**
 * Pure-Node binary `.glb` fallback parser so `loadStationKit()` works seamlessly inside
 * pure-Node `npm run verify:law` (`< 1s`, zero browser/DOM) as well as Browser/WebGPU!
 */
function parseGlbBufferPure(arrayBuf: ArrayBuffer, rootName: string): THREE.Group {
  const dvHeader = new DataView(arrayBuf);
  if (arrayBuf.byteLength < 20 || dvHeader.getUint32(0, true) !== 0x46546c67) {
    throw new Error(`loadStationKit: invalid GLB header for ${rootName}`);
  }
  const jsonLen = dvHeader.getUint32(12, true);
  const jsonBytes = new Uint8Array(arrayBuf, 20, jsonLen);
  const gltf = JSON.parse(new TextDecoder('utf-8').decode(jsonBytes)) as MinimalGltfJson;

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
    if (!acc || !bv) throw new Error(`Invalid GLB accessor ${accIdx}`);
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
    if (!acc || !bv) throw new Error(`Invalid GLB index accessor ${accIdx}`);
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
    const isBlend = gm.alphaMode === 'BLEND' || f[3] < 0.99;
    const mat = new THREE.MeshStandardMaterial({
      name: gm.name ?? `station_mat_${idx}`,
      color: new THREE.Color().setRGB(f[0], f[1], f[2], THREE.LinearSRGBColorSpace),
      metalness: pbr?.metallicFactor ?? 0,
      roughness: pbr?.roughnessFactor ?? 0.6,
      transparent: isBlend,
      opacity: f[3],
      emissive: new THREE.Color().setRGB(ef[0], ef[1], ef[2], THREE.LinearSRGBColorSpace),
      side: gm.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
    if (gm.extras) Object.assign(mat.userData, gm.extras);
    return mat;
  });
  const defaultMat = new THREE.MeshStandardMaterial({ name: 'station_default_mat' });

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

function buildTrimNodeMaterial(
  name: string,
  band: TrimBandId,
  opticalClass: OpticalClassTag,
  contactMode: ContactModeTag,
  trimTextures: StationTrimTextures,
  normalStrength = 1.0,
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

function upgradeGroupMaterialsToNode(
  root: THREE.Object3D,
  trimTextures: StationTrimTextures,
  cache: Map<string, MeshStandardNodeMaterial>,
  fallbackMode: ContactModeTag,
): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const src = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const contactMode = resolveContactMode(obj, src, fallbackMode);
    obj.userData.contactMode = contactMode;
    if (!src || src instanceof MeshStandardNodeMaterial) {
      if (src) src.userData.contactMode = contactMode;
      return;
    }

    const std = src as THREE.MeshStandardMaterial;
    const baseKey = std.name || std.uuid;
    const key = `${baseKey}::${contactMode}`;
    let upgraded = cache.get(key);
    if (!upgraded) {
      const rawBand = std.userData?.trimBand;
      const rawClass = std.userData?.opticalClass;
      const opticalClass: OpticalClassTag = isOpticalClassTag(rawClass)
        ? rawClass
        : std.transparent && std.opacity < 0.85
          ? 'transmissive'
          : std.metalness >= 0.85
            ? 'metal'
            : 'dielectric';

      if (isTrimBandId(rawBand)) {
        upgraded = buildTrimNodeMaterial(std.name, rawBand, opticalClass, contactMode, trimTextures, 1.0);
      } else {
        upgraded = new MeshStandardNodeMaterial({
          name: std.name,
          color: std.color.clone(),
          roughness: std.roughness,
          metalness: std.metalness,
          transparent: std.transparent,
          opacity: std.opacity,
          side: std.side,
        });
        if (opticalClass === 'emissive') {
          const emCol = std.emissive.r + std.emissive.g + std.emissive.b > 0.01 ? std.emissive.clone() : std.color.clone();
          upgraded.emissive = emCol;
          upgraded.emissiveIntensity = std.emissiveIntensity || 1.6;
        }
        if (opticalClass === 'transmissive') {
          upgraded.transparent = true;
          upgraded.opacity = Math.min(0.46, std.opacity);
          upgraded.roughnessNode = float(0.06);
          upgraded.metalnessNode = float(0.0);
        }
        upgraded.userData = { ...std.userData, opticalClass, contactMode };
      }
      if (std.userData?.moyuSlot) {
        upgraded.userData.moyuSlot = std.userData.moyuSlot;
      }
      cache.set(key, upgraded);
    }
    obj.material = upgraded;
  });
}

function measureGroupMeta(id: string, group: THREE.Group): StationModuleMeta {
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

function cloneSubPrefabCentered(packRoot: THREE.Group, nodeName: string): THREE.Group {
  const found = packRoot.getObjectByName(nodeName);
  if (!found) {
    throw new Error(`loadStationKit: prefab "${nodeName}" not found in "${packRoot.name}"`);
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

  // Snap residual float32 drift to exact minY = 0.000m
  const box = new THREE.Box3().setFromObject(wrapper);
  if (Number.isFinite(box.min.y) && Math.abs(box.min.y) > 1e-5 && Math.abs(box.min.y) < 0.02) {
    for (const child of wrapper.children) {
      child.position.y -= box.min.y;
    }
    wrapper.updateMatrixWorld(true);
  }
  return wrapper;
}

/**
 * Load the complete JR Koenji Station Modular Architecture & Hero Prop Kit (`017` & `018`):
 * - 3 shared `1024x1024` baked industrial trim sheet maps (`albedo`, `normal`, `orm`)
 * - 7 modular Blender 5.3 `.glb` packs (`jr-e233-car-module`, `jr-canopy-truss-bay`,
 *   `jr-screen-door-bay`, `jr-props-clean`, `jr-props-ruined`,
 *   `jr-overpass-concourse`, `jr-tokyo-buildings-kit`)
 *
 * Works identically across WebGPU, WebGL2, offline `file://` standalone HTML, and pure-Node `verify:law`.
 */
export async function loadStationKit(options: LoadStationKitOptions = {}): Promise<StationKitBundle> {
  const maxAniso = options.maxAnisotropy ?? 8;
  const shouldUpgrade = options.upgradeNodeMaterials ?? typeof window !== 'undefined';

  const [
    albedo,
    normal,
    orm,
    e233Car,
    canopyBay,
    screenDoorBay,
    cleanPropsPack,
    ruinedPropsPack,
    overpassConcourse,
    tokyoBuildingsPack,
  ] = await Promise.all([
    loadImageTextureOffline(TRIM_ALBEDO_URL, 'jr-station/trim-albedo', true, maxAniso),
    loadImageTextureOffline(TRIM_NORMAL_URL, 'jr-station/trim-normal', false, maxAniso),
    loadImageTextureOffline(TRIM_ORM_URL, 'jr-station/trim-orm', false, maxAniso),
    loadGlbGroupOffline(E233_GLB_URL, 'jr-e233-car-module'),
    loadGlbGroupOffline(CANOPY_GLB_URL, 'jr-canopy-truss-bay'),
    loadGlbGroupOffline(SCREEN_DOOR_GLB_URL, 'jr-screen-door-bay'),
    loadGlbGroupOffline(PROPS_CLEAN_GLB_URL, 'jr-props-clean'),
    loadGlbGroupOffline(PROPS_RUINED_GLB_URL, 'jr-props-ruined'),
    loadGlbGroupOffline(OVERPASS_GLB_URL, 'jr-overpass-concourse'),
    loadGlbGroupOffline(TOKYO_BUILDINGS_GLB_URL, 'jr-tokyo-buildings-kit'),
  ]);

  const trimTextures: StationTrimTextures = {
    albedo,
    normal,
    orm,
    dispose(): void {
      albedo.dispose();
      normal.dispose();
      orm.dispose();
    },
  };

  const moduleEntries: ReadonlyArray<readonly [THREE.Group, ContactModeTag]> = [
    [e233Car, 'clean-gasket'],
    [canopyBay, 'weathered-rest'],
    [screenDoorBay, 'clean-gasket'],
    [cleanPropsPack, 'clean-gasket'],
    [ruinedPropsPack, 'weathered-rest'],
    [overpassConcourse, 'weathered-rest'],
    [tokyoBuildingsPack, 'weathered-rest'],
  ];

  const nodeMatCache = new Map<string, MeshStandardNodeMaterial>();
  const customTrimMats: MeshStandardNodeMaterial[] = [];

  for (const [grp, fallbackMode] of moduleEntries) {
    applyContactModeTags(grp, fallbackMode);
    if (shouldUpgrade) {
      upgradeGroupMaterialsToNode(grp, trimTextures, nodeMatCache, fallbackMode);
    }
  }

  const e233Meta = measureGroupMeta('jr-e233-car-module', e233Car);
  const canopyMeta = measureGroupMeta('jr-canopy-truss-bay', canopyBay);
  const psdMeta = measureGroupMeta('jr-screen-door-bay', screenDoorBay);
  const cleanMeta = measureGroupMeta('jr-props-clean', cleanPropsPack);
  const ruinedMeta = measureGroupMeta('jr-props-ruined', ruinedPropsPack);
  const overpassMeta = measureGroupMeta('jr-overpass-concourse', overpassConcourse);
  const tokyoBuildingsMeta = measureGroupMeta('jr-tokyo-buildings-kit', tokyoBuildingsPack);

  return {
    trimTextures,
    templates: {
      e233Car,
      canopyBay,
      screenDoorBay,
      cleanPropsPack,
      ruinedPropsPack,
      overpassConcourse,
      tokyoBuildingsPack,
    },
    stats: {
      totalTriangles:
        e233Meta.triangles +
        canopyMeta.triangles +
        psdMeta.triangles +
        cleanMeta.triangles +
        ruinedMeta.triangles +
        overpassMeta.triangles +
        tokyoBuildingsMeta.triangles,
      e233Car: e233Meta,
      canopyBay: canopyMeta,
      screenDoorBay: psdMeta,
      cleanPropsPack: cleanMeta,
      ruinedPropsPack: ruinedMeta,
      overpassConcourse: overpassMeta,
      tokyoBuildingsPack: tokyoBuildingsMeta,
    },
    createE233Car(): THREE.Group {
      return e233Car.clone(true);
    },
    createCanopyBay(): THREE.Group {
      return canopyBay.clone(true);
    },
    createScreenDoorBay(): THREE.Group {
      return screenDoorBay.clone(true);
    },
    createCleanProp(id: CleanPropId): THREE.Group {
      return cloneSubPrefabCentered(cleanPropsPack, CLEAN_PROP_NODE_NAMES[id]);
    },
    createRuinedProp(id: RuinedPropId): THREE.Group {
      return cloneSubPrefabCentered(ruinedPropsPack, RUINED_PROP_NODE_NAMES[id]);
    },
    createOverpassConcourse(): THREE.Group {
      return overpassConcourse.clone(true);
    },
    createOverpassPart(id: OverpassPartId): THREE.Group {
      return cloneSubPrefabCentered(overpassConcourse, OVERPASS_PART_NODE_NAMES[id]);
    },
    createTokyoBuilding(id: TokyoBuildingId): THREE.Group {
      return cloneSubPrefabCentered(tokyoBuildingsPack, TOKYO_BUILDING_NODE_NAMES[id]);
    },
    createTrimMaterial(band: TrimBandId, opts: CreateTrimMaterialOptions = {}): MeshStandardNodeMaterial {
      const [vLo, vHi] = STATION_TRIM_UV_BANDS_GLTF[band];
      const uScale = opts.uScale ?? 1.0;
      const vScale = opts.vScale ?? 1.0;
      const baseUv = uv();
      const mappedUv = vec2(baseUv.x.mul(uScale), baseUv.y.mul(vScale).fract().mul(vHi - vLo).add(vLo));
      const opticalClass: OpticalClassTag =
        band === 'corrugated_roof' || band === 'brushed_stainless' ? 'metal' : 'dielectric';
      const contactMode: ContactModeTag =
        band === 'concrete_tile' || band === 'corrugated_roof' ? 'weathered-rest' : 'clean-gasket';
      const mat = buildTrimNodeMaterial(
        opts.name ?? `jr_trim_${band}`,
        band,
        opticalClass,
        contactMode,
        trimTextures,
        opts.normalScale ?? 1.0,
        mappedUv,
      );
      customTrimMats.push(mat);
      return mat;
    },
    dispose(): void {
      trimTextures.dispose();
      for (const m of nodeMatCache.values()) m.dispose();
      for (const m of customTrimMats) m.dispose();
      for (const [grp] of moduleEntries) {
        grp.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
          }
        });
      }
    },
  };
}
