import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { parseDatumSpec, type DatumSpec } from './types';

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT4';
  normalized?: boolean;
}

interface GltfBufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}

interface GltfPrimitive {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
}

interface GltfMesh {
  name?: string;
  primitives: GltfPrimitive[];
  extras?: Record<string, unknown>;
}

interface GltfMaterial {
  name?: string;
  doubleSided?: boolean;
  pbrMetallicRoughness?: {
    baseColorFactor?: [number, number, number, number];
    baseColorTexture?: { index: number };
    metallicFactor?: number;
    roughnessFactor?: number;
    metallicRoughnessTexture?: { index: number };
  };
  normalTexture?: { index: number };
  occlusionTexture?: { index: number };
  emissiveTexture?: { index: number };
  extras?: Record<string, unknown>;
}

interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
  extras?: Record<string, unknown>;
}

interface GltfJson {
  scenes?: Array<{ nodes?: number[] }>;
  scene?: number;
  nodes?: GltfNode[];
  meshes?: GltfMesh[];
  materials?: GltfMaterial[];
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
}

const COMP_COUNT: Record<GltfAccessor['type'], number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT4: 16,
};

const COMP_BPE: Record<number, number> = {
  5120: 1,
  5121: 1,
  5122: 2,
  5123: 2,
  5125: 4,
  5126: 4,
};

function readGltfFloatArray(gltf: GltfJson, bin: Buffer, accessorIdx: number): { data: Float32Array; itemSize: number } {
  const acc = gltf.accessors?.[accessorIdx];
  if (!acc || acc.bufferView === undefined) {
    throw new Error(`GLB accessor ${accessorIdx} missing bufferView`);
  }
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv) throw new Error(`GLB bufferView ${acc.bufferView} missing`);
  const itemSize = COMP_COUNT[acc.type];
  const bpe = COMP_BPE[acc.componentType];
  if (!bpe) throw new Error(`Unsupported GLB componentType ${acc.componentType}`);

  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = bv.byteStride ?? itemSize * bpe;
  const out = new Float32Array(acc.count * itemSize);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);

  for (let i = 0; i < acc.count; i++) {
    const rowOff = base + i * stride;
    for (let c = 0; c < itemSize; c++) {
      const off = rowOff + c * bpe;
      let v = 0;
      switch (acc.componentType) {
        case 5126:
          v = dv.getFloat32(off, true);
          break;
        case 5120:
          v = dv.getInt8(off);
          if (acc.normalized) v = Math.max(-1, v / 127);
          break;
        case 5121:
          v = dv.getUint8(off);
          if (acc.normalized) v /= 255;
          break;
        case 5122:
          v = dv.getInt16(off, true);
          if (acc.normalized) v = Math.max(-1, v / 32767);
          break;
        case 5123:
          v = dv.getUint16(off, true);
          if (acc.normalized) v /= 65535;
          break;
        case 5125:
          v = dv.getUint32(off, true);
          break;
      }
      out[i * itemSize + c] = v;
    }
  }
  return { data: out, itemSize };
}

function readGltfIndices(gltf: GltfJson, bin: Buffer, accessorIdx: number): Uint32Array {
  const acc = gltf.accessors?.[accessorIdx];
  if (!acc || acc.bufferView === undefined) {
    throw new Error(`GLB index accessor ${accessorIdx} missing bufferView`);
  }
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv) throw new Error(`GLB bufferView ${acc.bufferView} missing`);
  const bpe = COMP_BPE[acc.componentType];
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = bv.byteStride ?? bpe;
  const out = new Uint32Array(acc.count);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);

  for (let i = 0; i < acc.count; i++) {
    const off = base + i * stride;
    if (acc.componentType === 5121) out[i] = dv.getUint8(off);
    else if (acc.componentType === 5123) out[i] = dv.getUint16(off, true);
    else if (acc.componentType === 5125) out[i] = dv.getUint32(off, true);
    else throw new Error(`Unsupported GLB index componentType ${acc.componentType}`);
  }
  return out;
}

/** Pure-Node binary `.glb` parser producing a real `THREE.Group` with transforms, materials & extras. */
export function loadGlbInNode(glbPath: string): THREE.Group {
  const buf = fs.readFileSync(glbPath);
  if (buf.byteLength < 20 || buf.readUInt32LE(0) !== 0x46546c67) {
    throw new Error(`${glbPath}: invalid binary GLB header`);
  }
  const jsonLen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) {
    throw new Error(`${glbPath}: missing JSON chunk`);
  }
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as GltfJson;

  let bin: Buffer = Buffer.alloc(0);
  const binOff = 20 + jsonLen;
  if (binOff + 8 <= buf.byteLength && buf.readUInt32LE(binOff + 4) === 0x004e4942) {
    const binLen = buf.readUInt32LE(binOff);
    bin = buf.subarray(binOff + 8, binOff + 8 + binLen);
  }

  const dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const materials: THREE.MeshStandardMaterial[] = (gltf.materials ?? []).map((gm, idx) => {
    const pbr = gm.pbrMetallicRoughness;
    const f = pbr?.baseColorFactor ?? [0.8, 0.8, 0.8, 1];
    const mat = new THREE.MeshStandardMaterial({
      name: gm.name ?? `mat_${idx}`,
      color: new THREE.Color(f[0], f[1], f[2]),
      metalness: pbr?.metallicFactor ?? 0,
      roughness: pbr?.roughnessFactor ?? 0.7,
      side: gm.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
    if (pbr?.baseColorTexture) mat.map = dummyTex;
    if (gm.normalTexture) mat.normalMap = dummyTex;
    if (pbr?.metallicRoughnessTexture) mat.roughnessMap = dummyTex;
    if (gm.extras) Object.assign(mat.userData, gm.extras);
    return mat;
  });
  const fallbackMat = new THREE.MeshStandardMaterial({ name: 'gltf_default' });

  const buildNode = (nodeIdx: number): THREE.Object3D => {
    const gn = gltf.nodes?.[nodeIdx];
    if (!gn) return new THREE.Group();

    let obj: THREE.Object3D;
    if (gn.mesh !== undefined && gltf.meshes?.[gn.mesh]) {
      const gm = gltf.meshes[gn.mesh];
      const buildPrim = (prim: GltfPrimitive, pIdx: number): THREE.Mesh => {
        const geom = new THREE.BufferGeometry();
        if (prim.attributes.POSITION !== undefined) {
          const pos = readGltfFloatArray(gltf, bin, prim.attributes.POSITION);
          geom.setAttribute('position', new THREE.BufferAttribute(pos.data, pos.itemSize));
        }
        if (prim.attributes.NORMAL !== undefined) {
          const nrm = readGltfFloatArray(gltf, bin, prim.attributes.NORMAL);
          geom.setAttribute('normal', new THREE.BufferAttribute(nrm.data, nrm.itemSize));
        }
        if (prim.attributes.TEXCOORD_0 !== undefined) {
          const uv = readGltfFloatArray(gltf, bin, prim.attributes.TEXCOORD_0);
          geom.setAttribute('uv', new THREE.BufferAttribute(uv.data, uv.itemSize));
        }
        if (prim.indices !== undefined) {
          geom.setIndex(new THREE.BufferAttribute(readGltfIndices(gltf, bin, prim.indices), 1));
        }
        const mat = prim.material !== undefined ? (materials[prim.material] ?? fallbackMat) : fallbackMat;
        const baseName = gn.name ?? gm.name ?? `mesh_${nodeIdx}`;
        const mesh = new THREE.Mesh(geom, mat);
        mesh.name = gm.primitives.length === 1 ? baseName : `${baseName}_prim${pIdx}`;
        if (gm.extras) Object.assign(mesh.userData, gm.extras);
        if (gn.extras) Object.assign(mesh.userData, gn.extras);
        return mesh;
      };

      if (gm.primitives.length === 1) {
        obj = buildPrim(gm.primitives[0], 0);
      } else {
        obj = new THREE.Group();
        obj.name = gn.name ?? gm.name ?? `group_${nodeIdx}`;
        gm.primitives.forEach((prim, pIdx) => obj.add(buildPrim(prim, pIdx)));
      }
    } else {
      obj = new THREE.Group();
      obj.name = gn.name ?? `node_${nodeIdx}`;
    }

    if (gn.extras) Object.assign(obj.userData, gn.extras);
    if (Array.isArray(gn.matrix) && gn.matrix.length === 16) {
      const m = new THREE.Matrix4().fromArray(gn.matrix);
      m.decompose(obj.position, obj.quaternion, obj.scale);
    } else {
      if (gn.translation) obj.position.set(gn.translation[0], gn.translation[1], gn.translation[2]);
      if (gn.rotation) obj.quaternion.set(gn.rotation[0], gn.rotation[1], gn.rotation[2], gn.rotation[3]);
      if (gn.scale) obj.scale.set(gn.scale[0], gn.scale[1], gn.scale[2]);
    }

    for (const childIdx of gn.children ?? []) {
      obj.add(buildNode(childIdx));
    }
    return obj;
  };

  const root = new THREE.Group();
  root.name = path.basename(glbPath, path.extname(glbPath));
  const sceneIdx = gltf.scene ?? 0;
  const rootNodes = gltf.scenes?.[sceneIdx]?.nodes ?? [];
  for (const nIdx of rootNodes) {
    root.add(buildNode(nIdx));
  }
  root.updateMatrixWorld(true);
  return root;
}

export interface LoadedSceneBundle {
  readonly sceneDir: string;
  readonly datum: DatumSpec;
  readonly root: THREE.Object3D;
}

export function resolveSceneDirectory(rootDir: string, sceneArg: string): string {
  const direct = path.resolve(rootDir, sceneArg);
  if (fs.existsSync(direct) && fs.statSync(direct).isDirectory()) return direct;

  const underScenes = path.resolve(rootDir, 'src', 'scenes', sceneArg);
  if (fs.existsSync(underScenes) && fs.statSync(underScenes).isDirectory()) return underScenes;

  // Prefix match inside src/scenes (e.g. "017" -> "017-koenji-ruins-anime")
  const scenesRoot = path.resolve(rootDir, 'src', 'scenes');
  if (fs.existsSync(scenesRoot)) {
    const match = fs
      .readdirSync(scenesRoot, { withFileTypes: true })
      .find((d) => d.isDirectory() && d.name.startsWith(sceneArg));
    if (match) return path.join(scenesRoot, match.name);
  }
  throw new Error(`Scene directory not found for "${sceneArg}"`);
}

export function loadDatumFromDir(sceneDir: string): DatumSpec {
  const datumPath = path.join(sceneDir, 'datum.json');
  if (!fs.existsSync(datumPath)) {
    throw new Error(`Missing datum.json in ${sceneDir}`);
  }
  const raw: unknown = JSON.parse(fs.readFileSync(datumPath, 'utf8'));
  return parseDatumSpec(raw, datumPath);
}

function isThreeObject3D(v: unknown): v is THREE.Object3D {
  return (
    v instanceof THREE.Object3D ||
    (typeof v === 'object' && v !== null && (v as { isObject3D?: unknown }).isObject3D === true)
  );
}

function isThreeMesh(v: unknown): v is THREE.Mesh {
  return (
    v instanceof THREE.Mesh ||
    (typeof v === 'object' && v !== null && (v as { isMesh?: unknown }).isMesh === true)
  );
}

export async function loadSceneForLaw(rootDir: string, sceneArg: string): Promise<LoadedSceneBundle> {
  const sceneDir = resolveSceneDirectory(rootDir, sceneArg);
  const datum = loadDatumFromDir(sceneDir);

  let root: THREE.Object3D | null = null;

  // 1. Check declared or conventional pure-Three scene builder module
  const candidateModules = [
    ...(datum.sceneModule ? [datum.sceneModule] : []),
    'law-scene.ts',
    'scene.ts',
    'whitebox.ts',
    'layout.ts',
  ];
  for (const relMod of candidateModules) {
    const absMod = path.resolve(sceneDir, relMod);
    if (!fs.existsSync(absMod)) continue;
    const mod = (await import(pathToFileURL(absMod).href)) as Record<string, unknown>;
    for (const fnName of ['buildLawScene', 'buildScene', 'createScene', 'buildWorld', 'default']) {
      const fn = mod[fnName];
      if (typeof fn === 'function') {
        const res = await (fn as (d: DatumSpec) => unknown)(datum);
        if (isThreeObject3D(res)) {
          root = res;
          break;
        }
        if (
          typeof res === 'object' &&
          res !== null &&
          'root' in res &&
          isThreeObject3D((res as { root: unknown }).root)
        ) {
          root = (res as { root: THREE.Object3D }).root;
          break;
        }
      }
    }
    if (root) break;
  }

  // 2. Fallback to binary .glb in scene directory
  if (!root) {
    const candidateGlbs = [
      ...(datum.sceneGlb ? [datum.sceneGlb] : []),
      'scene.glb',
      'model.glb',
    ];
    for (const relGlb of candidateGlbs) {
      const absGlb = path.resolve(sceneDir, relGlb);
      if (fs.existsSync(absGlb)) {
        root = loadGlbInNode(absGlb);
        break;
      }
    }
  }

  if (!root) {
    throw new Error(
      `${sceneDir}: datum.json loaded, but no 3D scene module (scene.ts / law-scene.ts) or .glb (scene.glb) exists yet.`,
    );
  }

  // Apply optional datum.json attachment overrides
  if (datum.attachments) {
    const overrides = datum.attachments;
    root.traverse((obj) => {
      if (isThreeMesh(obj) && overrides[obj.name]) {
        obj.userData.attachment = overrides[obj.name].kind;
        if (overrides[obj.name].parent) {
          obj.userData.supportParent = overrides[obj.name].parent;
        }
      }
    });
  }

  root.updateMatrixWorld(true);
  return { sceneDir, datum, root };
}
