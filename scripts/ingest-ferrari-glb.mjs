#!/usr/bin/env node
/**
 * One-time build/ingest-time Draco decompressor & normalizer for Three.js MIT Ferrari 458 GLB.
 *
 * Reads `src/assets/hypercar12r/models/ferrari-raw.glb` (or downloads from mrdoob/three.js),
 * decodes every `KHR_draco_mesh_compression` primitive in Node using Three.js's bundled
 * `draco_wasm_wrapper.js` + `draco_decoder.wasm`, grounds the car so the tires touch `minY === 0`,
 * and writes a 100% uncompressed, zero-extension standard GLB:
 *   `src/assets/hypercar12r/models/ferrari-normalized.glb`
 *
 * Result: At runtime, `GLTFLoader.parse(bytes, '', onLoad)` loads the full Ferrari 458
 * over `file://` with ZERO network requests and ZERO `DRACOLoader` WASM fetches!
 *
 * Orientation convention (verified from raw GLB):
 *   - Front bumper / headlights: `-Z` (`wheel_fl`/`wheel_fr` at `z ≈ -1.155 m`)
 *   - Rear engine / taillights:  `+Z` (`wheel_rl`/`wheel_rr` at `z ≈ +1.495 m`)
 *   - Up axis: `+Y` (`minY === 0.000 m`, tires flush on ground plane `y = 0`)
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import * as THREE from 'three';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const RAW_GLB = path.join(ROOT, 'src/assets/hypercar12r/models/ferrari-raw.glb');
const OUT_GLB = path.join(ROOT, 'src/assets/hypercar12r/models/ferrari-normalized.glb');
const DRACO_DIR = path.join(ROOT, 'node_modules/three/examples/jsm/libs/draco/gltf');

const ACCESSOR_TYPE_COMPONENTS = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

function loadDracoModule() {
  const wrapperCode = fs.readFileSync(path.join(DRACO_DIR, 'draco_wasm_wrapper.js'), 'utf8');
  const wasmBinary = fs.readFileSync(path.join(DRACO_DIR, 'draco_decoder.wasm'));
  const sandbox = {
    console,
    Buffer,
    Uint8Array,
    Int8Array,
    Uint16Array,
    Int16Array,
    Uint32Array,
    Int32Array,
    Float32Array,
    Float64Array,
    ArrayBuffer,
    DataView,
    Math,
    Date,
    performance,
    setTimeout,
    clearTimeout,
    process,
    require,
    __dirname: DRACO_DIR,
    WebAssembly,
    URL,
    TextDecoder,
    TextEncoder,
  };
  sandbox.self = sandbox;
  vm.runInNewContext(wrapperCode, sandbox);
  return new Promise((resolve) => {
    sandbox.DracoDecoderModule({
      wasmBinary,
      onModuleLoaded(draco) {
        resolve(draco);
      },
    });
  });
}

function parseGlb(buf) {
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error('Invalid GLB magic');
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) throw new Error('Expected JSON chunk');
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

  const binHeaderOffset = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binHeaderOffset);
  const binType = buf.readUInt32LE(binHeaderOffset + 4);
  if (binType !== 0x004e4942) throw new Error('Expected BIN chunk');
  const bin = buf.subarray(binHeaderOffset + 8, binHeaderOffset + 8 + binLen);
  return { gltf, bin };
}

function decodeDracoPrimitive(draco, dracoBytes, primitive) {
  const ext = primitive.extensions.KHR_draco_mesh_compression;
  const decoder = new draco.Decoder();
  const buffer = new draco.DecoderBuffer();
  buffer.Init(new Int8Array(dracoBytes.buffer, dracoBytes.byteOffset, dracoBytes.byteLength), dracoBytes.byteLength);

  const geomType = decoder.GetEncodedGeometryType(buffer);
  if (geomType !== draco.TRIANGULAR_MESH) {
    throw new Error(`Unsupported Draco geometry type: ${geomType}`);
  }
  const mesh = new draco.Mesh();
  const status = decoder.DecodeBufferToMesh(buffer, mesh);
  if (!status.ok() || mesh.ptr === 0) {
    throw new Error(`Draco decode failed: ${status.error_msg()}`);
  }

  const numFaces = mesh.num_faces();
  const numPoints = mesh.num_points();
  const numIndices = numFaces * 3;

  // Indices (use Uint16 when vertex count fits for compact bundle size)
  const useU16 = numPoints <= 65535;
  const indices = useU16 ? new Uint16Array(numIndices) : new Uint32Array(numIndices);
  const face = new draco.DracoInt32Array();
  for (let i = 0; i < numFaces; i++) {
    decoder.GetFaceFromMesh(mesh, i, face);
    indices[i * 3] = face.GetValue(0);
    indices[i * 3 + 1] = face.GetValue(1);
    indices[i * 3 + 2] = face.GetValue(2);
  }
  draco.destroy(face);

  const decodedAttrs = {};
  for (const [attrName, uniqueId] of Object.entries(ext.attributes)) {
    const attr = decoder.GetAttributeByUniqueId(mesh, uniqueId);
    if (!attr || attr.ptr === 0) continue;
    const numComponents = attr.num_components();
    const numValues = numPoints * numComponents;
    const out = new Float32Array(numValues);
    const dracoArr = new draco.DracoFloat32Array();
    decoder.GetAttributeFloatForAllPoints(mesh, attr, dracoArr);
    for (let i = 0; i < numValues; i++) {
      out[i] = dracoArr.GetValue(i);
    }
    draco.destroy(dracoArr);
    decodedAttrs[attrName] = { data: out, numComponents };
  }

  draco.destroy(mesh);
  draco.destroy(buffer);
  draco.destroy(decoder);

  return { indices, useU16, numPoints, numFaces, attrs: decodedAttrs };
}

function computeSmoothNormals(pos, indices) {
  const n = new Float32Array(pos.length);
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    vA.set(pos[a], pos[a + 1], pos[a + 2]);
    vB.set(pos[b], pos[b + 1], pos[b + 2]);
    vC.set(pos[c], pos[c + 1], pos[c + 2]);
    cb.subVectors(vC, vB);
    ab.subVectors(vA, vB);
    cb.cross(ab);
    n[a] += cb.x; n[a + 1] += cb.y; n[a + 2] += cb.z;
    n[b] += cb.x; n[b + 1] += cb.y; n[b + 2] += cb.z;
    n[c] += cb.x; n[c + 1] += cb.y; n[c + 2] += cb.z;
  }
  for (let i = 0; i < n.length; i += 3) {
    const len = Math.hypot(n[i], n[i + 1], n[i + 2]);
    if (len > 1e-8) {
      n[i] /= len;
      n[i + 1] /= len;
      n[i + 2] /= len;
    } else {
      n[i] = 0; n[i + 1] = 1; n[i + 2] = 0;
    }
  }
  return n;
}

function buildNodeWorldMatrices(nodes) {
  const local = nodes.map((n) => {
    const m = new THREE.Matrix4();
    if (n.matrix) {
      m.fromArray(n.matrix);
    } else {
      const t = n.translation ? new THREE.Vector3(...n.translation) : new THREE.Vector3();
      const q = n.rotation ? new THREE.Quaternion(...n.rotation) : new THREE.Quaternion();
      const s = n.scale ? new THREE.Vector3(...n.scale) : new THREE.Vector3(1, 1, 1);
      m.compose(t, q, s);
    }
    return m;
  });

  const world = nodes.map(() => new THREE.Matrix4());
  const visited = new Set();
  function walk(idx, parentMat) {
    if (visited.has(idx)) return;
    visited.add(idx);
    world[idx].multiplyMatrices(parentMat, local[idx]);
    for (const c of nodes[idx].children ?? []) {
      walk(c, world[idx]);
    }
  }
  const identity = new THREE.Matrix4();
  walk(0, identity);
  return world;
}

async function main() {
  if (!fs.existsSync(RAW_GLB)) {
    throw new Error(`Missing raw GLB at ${RAW_GLB}. Download mrdoob/three.js ferrari.glb first.`);
  }

  const draco = await loadDracoModule();
  const rawBuf = fs.readFileSync(RAW_GLB);
  const { gltf, bin } = parseGlb(rawBuf);

  const newBuffersChunks = [];
  let byteCursor = 0;
  const newBufferViews = [];
  const newAccessors = [];

  function appendBufferView(typedArray, target) {
    // 4-byte align
    const pad = (4 - (byteCursor % 4)) % 4;
    if (pad > 0) {
      newBuffersChunks.push(Buffer.alloc(pad));
      byteCursor += pad;
    }
    const bytes = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const bvIdx = newBufferViews.length;
    const bv = {
      buffer: 0,
      byteOffset: byteCursor,
      byteLength: bytes.byteLength,
    };
    if (target) bv.target = target;
    newBufferViews.push(bv);
    newBuffersChunks.push(bytes);
    byteCursor += bytes.byteLength;
    return bvIdx;
  }

  function addAccessor(typedArray, componentType, type, count, target, computeMinMax = false) {
    const bvIdx = appendBufferView(typedArray, target);
    const accIdx = newAccessors.length;
    const acc = {
      bufferView: bvIdx,
      componentType,
      count,
      type,
    };
    if (computeMinMax) {
      const comps = ACCESSOR_TYPE_COMPONENTS[type];
      const min = new Array(comps).fill(Infinity);
      const max = new Array(comps).fill(-Infinity);
      for (let i = 0; i < count; i++) {
        for (let c = 0; c < comps; c++) {
          const v = typedArray[i * comps + c];
          if (v < min[c]) min[c] = v;
          if (v > max[c]) max[c] = v;
        }
      }
      acc.min = min;
      acc.max = max;
    }
    newAccessors.push(acc);
    return accIdx;
  }

  let totalVerts = 0;
  let totalTris = 0;
  const decodedMeshPositions = new Map();

  for (let mi = 0; mi < gltf.meshes.length; mi++) {
    const mesh = gltf.meshes[mi];
    for (let pi = 0; pi < mesh.primitives.length; pi++) {
      const prim = mesh.primitives[pi];
      const dracoExt = prim.extensions?.KHR_draco_mesh_compression;
      if (!dracoExt) {
        throw new Error(`Primitive ${mi}:${pi} (${mesh.name}) is not Draco compressed — unexpected.`);
      }

      const bv = gltf.bufferViews[dracoExt.bufferView];
      const start = bv.byteOffset ?? 0;
      const dracoBytes = bin.subarray(start, start + bv.byteLength);
      const decoded = decodeDracoPrimitive(draco, dracoBytes, prim);

      totalVerts += decoded.numPoints;
      totalTris += decoded.numFaces;

      // Ensure NORMAL exists
      if (!decoded.attrs.NORMAL && decoded.attrs.POSITION) {
        decoded.attrs.NORMAL = {
          data: computeSmoothNormals(decoded.attrs.POSITION.data, decoded.indices),
          numComponents: 3,
        };
      }

      // Normalize normals to unit length
      if (decoded.attrs.NORMAL) {
        const nd = decoded.attrs.NORMAL.data;
        for (let i = 0; i < nd.length; i += 3) {
          const len = Math.hypot(nd[i], nd[i + 1], nd[i + 2]);
          if (len > 1e-8) {
            nd[i] /= len;
            nd[i + 1] /= len;
            nd[i + 2] /= len;
          }
        }
      }

      if (decoded.attrs.POSITION) {
        if (!decodedMeshPositions.has(mi)) decodedMeshPositions.set(mi, []);
        decodedMeshPositions.get(mi).push(decoded.attrs.POSITION.data);
      }

      const newAttrs = {};
      for (const [attrName, { data, numComponents }] of Object.entries(decoded.attrs)) {
        const type = numComponents === 2 ? 'VEC2' : numComponents === 3 ? 'VEC3' : numComponents === 4 ? 'VEC4' : 'SCALAR';
        // 5126 = FLOAT, 34962 = ARRAY_BUFFER
        newAttrs[attrName] = addAccessor(data, 5126, type, decoded.numPoints, 34962, attrName === 'POSITION');
      }

      // 5123 = UNSIGNED_SHORT, 5125 = UNSIGNED_INT, 34963 = ELEMENT_ARRAY_BUFFER
      const idxCompType = decoded.useU16 ? 5123 : 5125;
      prim.indices = addAccessor(decoded.indices, idxCompType, 'SCALAR', decoded.indices.length, 34963, false);
      prim.attributes = newAttrs;
      delete prim.extensions.KHR_draco_mesh_compression;
      if (Object.keys(prim.extensions).length === 0) {
        delete prim.extensions;
      }
    }
  }

  // Compute exact world bounding box across all nodes to ground the car at minY === 0
  const worldMats = buildNodeWorldMatrices(gltf.nodes);
  const fullBox = new THREE.Box3();
  const wheelBoxes = {};
  const v = new THREE.Vector3();

  for (let ni = 0; ni < gltf.nodes.length; ni++) {
    const node = gltf.nodes[ni];
    if (node.mesh === undefined) continue;
    const posArrays = decodedMeshPositions.get(node.mesh) ?? [];
    const mat = worldMats[ni];
    const nodeBox = new THREE.Box3();
    for (const pos of posArrays) {
      for (let i = 0; i < pos.length; i += 3) {
        v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(mat);
        fullBox.expandByPoint(v);
        nodeBox.expandByPoint(v);
      }
    }
    if (node.name === 'tire' || node.name === 'brake' || node.name.startsWith('rim_')) {
      wheelBoxes[`${ni}:${node.name}`] = {
        min: nodeBox.min.toArray().map((x) => +x.toFixed(4)),
        max: nodeBox.max.toArray().map((x) => +x.toFixed(4)),
      };
    }
  }

  // Align every wheel node so all 4 tires rest at exact minY === 0.0000 (fixes wheel_fr 2.6 mm float in upstream GLB)
  const wheelNodeNames = new Set(['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']);
  for (let ni = 0; ni < gltf.nodes.length; ni++) {
    const node = gltf.nodes[ni];
    if (!wheelNodeNames.has(node.name)) continue;
    let tireMinY = Infinity;
    for (const cIdx of node.children ?? []) {
      const child = gltf.nodes[cIdx];
      if (child.name !== 'tire' || child.mesh === undefined) continue;
      const posArrays = decodedMeshPositions.get(child.mesh) ?? [];
      const mat = worldMats[cIdx];
      for (const pos of posArrays) {
        for (let i = 0; i < pos.length; i += 3) {
          v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(mat);
          if (v.y < tireMinY) tireMinY = v.y;
        }
      }
    }
    if (Number.isFinite(tireMinY) && Math.abs(tireMinY) > 1e-4) {
      const t = node.translation ?? [0, 0, 0];
      node.translation = [t[0], t[1] - tireMinY, t[2]];
      console.log(`Grounded ${node.name} by dY=${(-tireMinY).toFixed(4)} m`);
    }
  }

  // Recompute world matrices & shift RootNode Y so overall minY === 0.0000
  const alignedMats = buildNodeWorldMatrices(gltf.nodes);
  const alignedBox = new THREE.Box3();
  for (let ni = 0; ni < gltf.nodes.length; ni++) {
    const node = gltf.nodes[ni];
    if (node.mesh === undefined) continue;
    const posArrays = decodedMeshPositions.get(node.mesh) ?? [];
    const mat = alignedMats[ni];
    for (const pos of posArrays) {
      for (let i = 0; i < pos.length; i += 3) {
        v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(mat);
        alignedBox.expandByPoint(v);
      }
    }
  }
  const groundOffsetY = -alignedBox.min.y;
  const rootNode = gltf.nodes[0];
  const rootT = rootNode.translation ?? [0, 0, 0];
  rootNode.translation = [rootT[0], rootT[1] + groundOffsetY, rootT[2]];

  // Strip Draco extension declarations
  if (gltf.extensionsUsed) {
    gltf.extensionsUsed = gltf.extensionsUsed.filter((e) => e !== 'KHR_draco_mesh_compression');
    if (gltf.extensionsUsed.length === 0) delete gltf.extensionsUsed;
  }
  if (gltf.extensionsRequired) {
    gltf.extensionsRequired = gltf.extensionsRequired.filter((e) => e !== 'KHR_draco_mesh_compression');
    if (gltf.extensionsRequired.length === 0) delete gltf.extensionsRequired;
  }

  // Finalize BIN buffer (4-byte padded)
  const binPad = (4 - (byteCursor % 4)) % 4;
  if (binPad > 0) {
    newBuffersChunks.push(Buffer.alloc(binPad));
    byteCursor += binPad;
  }
  const finalBin = Buffer.concat(newBuffersChunks);

  gltf.buffers = [{ byteLength: finalBin.byteLength }];
  gltf.bufferViews = newBufferViews;
  gltf.accessors = newAccessors;
  gltf.asset = {
    ...(gltf.asset ?? {}),
    version: '2.0',
    generator: 'moyu-threejs/scripts/ingest-ferrari-glb.mjs (decompressed, grounded minY=0, -Z forward)',
  };

  // Encode JSON chunk (4-byte space padded)
  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.byteLength % 4)) % 4;
  if (jsonPad > 0) {
    jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  }

  const totalLength = 12 + 8 + jsonBuf.byteLength + 8 + finalBin.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4);          // version 2
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.byteLength, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(finalBin.byteLength, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  const outGlb = Buffer.concat([header, jsonHeader, jsonBuf, binHeader, finalBin]);
  fs.writeFileSync(OUT_GLB, outGlb);

  const sizeX = fullBox.max.x - fullBox.min.x;
  const sizeY = fullBox.max.y - fullBox.min.y;
  const sizeZ = fullBox.max.z - fullBox.min.z;

  console.log('=== Ferrari 458 GLB Ingest Complete ===');
  console.log(`Input (Draco):  ${RAW_GLB} (${(rawBuf.byteLength / 1024).toFixed(1)} KB)`);
  console.log(`Output (Raw):   ${OUT_GLB} (${(outGlb.byteLength / 1024).toFixed(1)} KB)`);
  console.log(`Vertices:       ${totalVerts.toLocaleString()} | Triangles: ${totalTris.toLocaleString()}`);
  console.log(`Raw MinY:       ${fullBox.min.y.toFixed(6)} m -> Applied RootNode dY = ${groundOffsetY.toFixed(6)} m (minY === 0)`);
  console.log(`Real Dims:      W=${sizeX.toFixed(3)} m × H=${sizeY.toFixed(3)} m × L=${sizeZ.toFixed(3)} m`);
  console.log(`X range: [${fullBox.min.x.toFixed(3)}, ${fullBox.max.x.toFixed(3)}] | Z range: [${fullBox.min.z.toFixed(3)}, ${fullBox.max.z.toFixed(3)}] (front = -Z)`);
  console.log('Wheel/Brake boxes (before grounding shift):');
  for (const [k, b] of Object.entries(wheelBoxes)) {
    console.log(`  ${k}: min=${JSON.stringify(b.min)} max=${JSON.stringify(b.max)}`);
  }
}

main().catch((err) => {
  console.error('Ingest failed:', err);
  process.exit(1);
});
