#!/usr/bin/env node
/**
 * Generalized Clean-Room Car GLB Ingestion, Normalization & Validation CLI (`scripts/ingest-car-glb.mjs`).
 *
 * Turns any MIT / CC-BY / Blender SubD vehicle GLB (raw or Draco-compressed) into a verified,
 * zero-WASM, file://-safe `StandardCarRig` asset bundle (`<out>.glb` + `<out>.rig.json`).
 *
 * Canonical `moyu-threejs` coordinate system:
 *   - Units: metres
 *   - Forward: `-Z` (nose/headlights toward `-Z`, tail/diffuser toward `+Z`)
 *   - Up: `+Y` (all 4 tires grounded at `minY === 0.000 m`)
 *   - Right: `+X` (left wheels at `-X`, right wheels at `+X`, symmetric around `x = 0`)
 *
 * Usage:
 *   node scripts/ingest-car-glb.mjs \
 *     --in <input.glb> \
 *     --out <output-normalized.glb> \
 *     [--manifest <output.rig.json>] \
 *     [--forward-axis auto|-z|+z|+x|-x] \
 *     [--wheelbase <metres>] \
 *     [--max-tris 95000] \
 *     [--strip-textures] \
 *     [--verify-only]
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import * as THREE from 'three';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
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

const COMPONENT_TYPE_ARRAYS = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};

const CANONICAL_SLOTS = new Set([
  'bodyPaint',
  'carbonTrim',
  'glass',
  'rim',
  'brakeRotor',
  'brakeCaliper',
  'tire',
  'headlight',
  'taillight',
  'interiorLeather',
  'chrome',
  'darkTrim',
  'badgeYellow',
  'interiorAccent',
  'interiorCarpet',
]);

function printHelp() {
  console.log(`Usage: node scripts/ingest-car-glb.mjs --in <input.glb> [--out <output.glb>] [options]

Options:
  --in <path>                  Input GLB path (required)
  --out <path>                 Output normalized GLB path (required unless --verify-only)
  --manifest <path>            Output .rig.json path (default: <out>.rig.json)
  --forward-axis <axis>        Source forward axis: auto | -z | +z | +x | -x (default: auto)
  --source-forward <axis>      Alias for --forward-axis
  --wheelbase <metres>         Optional target wheelbase for uniform scaling
  --max-tris <n>               Max allowed triangle budget (default: 95000)
  --strip-textures             Strip embedded raster textures (for procedural Q3 TSL showcases)
  --verify-only                Validate input GLB against StandardCarRig gates without writing
  --validate-only              Alias for --verify-only
  --help, -h                   Show help
`);
}

function parseArgs(argv) {
  const opts = {
    inPath: '',
    outPath: '',
    manifestPath: '',
    forwardAxis: 'auto',
    wheelbase: null,
    maxTris: 95000,
    stripTextures: false,
    verifyOnly: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    const eq = raw.indexOf('=');
    const flag = eq >= 0 ? raw.slice(0, eq) : raw;
    const val = eq >= 0 ? raw.slice(eq + 1) : argv[i + 1];

    switch (flag) {
      case '--help':
      case '-h':
        opts.help = true;
        break;
      case '--in':
        opts.inPath = val ?? '';
        if (eq < 0) i++;
        break;
      case '--out':
        opts.outPath = val ?? '';
        if (eq < 0) i++;
        break;
      case '--manifest':
        opts.manifestPath = val ?? '';
        if (eq < 0) i++;
        break;
      case '--forward-axis':
      case '--source-forward':
        opts.forwardAxis = (val ?? 'auto').toLowerCase();
        if (eq < 0) i++;
        break;
      case '--wheelbase':
        opts.wheelbase = Number(val);
        if (eq < 0) i++;
        break;
      case '--max-tris':
        opts.maxTris = Number(val);
        if (eq < 0) i++;
        break;
      case '--strip-textures':
        opts.stripTextures = true;
        break;
      case '--verify-only':
      case '--validate-only':
        opts.verifyOnly = true;
        break;
      default:
        throw new Error(`Unknown CLI option: ${raw}`);
    }
  }
  return opts;
}

let cachedDracoPromise = null;
function loadDracoModule() {
  if (cachedDracoPromise) return cachedDracoPromise;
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
  cachedDracoPromise = new Promise((resolve) => {
    sandbox.DracoDecoderModule({
      wasmBinary,
      onModuleLoaded(draco) {
        resolve(draco);
      },
    });
  });
  return cachedDracoPromise;
}

function parseGlb(buf) {
  if (buf.byteLength < 20) throw new Error('GLB buffer too small');
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error('Invalid GLB magic header');
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) throw new Error('Expected JSON chunk in GLB');
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

  const binHeaderOffset = 20 + jsonLen;
  let bin = Buffer.alloc(0);
  if (binHeaderOffset + 8 <= buf.byteLength) {
    const binLen = buf.readUInt32LE(binHeaderOffset);
    const binType = buf.readUInt32LE(binHeaderOffset + 4);
    if (binType !== 0x004e4942) throw new Error('Expected BIN chunk in GLB');
    bin = buf.subarray(binHeaderOffset + 8, binHeaderOffset + 8 + binLen);
  }
  return { gltf, bin };
}

function readAccessorFloat32(gltf, bin, accessorIdx) {
  const acc = gltf.accessors[accessorIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const comps = ACCESSOR_TYPE_COMPONENTS[acc.type];
  const TypedArr = COMPONENT_TYPE_ARRAYS[acc.componentType];
  if (!TypedArr) throw new Error(`Unsupported accessor componentType ${acc.componentType}`);
  const bpe = TypedArr.BYTES_PER_ELEMENT;
  const baseOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = bv.byteStride ?? comps * bpe;
  const out = new Float32Array(acc.count * comps);

  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < acc.count; i++) {
    const elemOff = baseOffset + i * stride;
    for (let c = 0; c < comps; c++) {
      const off = elemOff + c * bpe;
      let v = 0;
      switch (acc.componentType) {
        case 5126: v = dv.getFloat32(off, true); break;
        case 5120: v = dv.getInt8(off); break;
        case 5121: v = dv.getUint8(off); break;
        case 5122: v = dv.getInt16(off, true); break;
        case 5123: v = dv.getUint16(off, true); break;
        case 5125: v = dv.getUint32(off, true); break;
      }
      if (acc.normalized) {
        if (acc.componentType === 5121) v /= 255;
        else if (acc.componentType === 5123) v /= 65535;
        else if (acc.componentType === 5120) v = Math.max(-1, v / 127);
        else if (acc.componentType === 5122) v = Math.max(-1, v / 32767);
      }
      out[i * comps + c] = v;
    }
  }
  return { data: out, numComponents: comps, count: acc.count };
}

function readIndices(gltf, bin, accessorIdx, numPoints) {
  if (accessorIdx === undefined) {
    const useU16 = numPoints <= 65535;
    const arr = useU16 ? new Uint16Array(numPoints) : new Uint32Array(numPoints);
    for (let i = 0; i < numPoints; i++) arr[i] = i;
    return { indices: arr, useU16 };
  }
  const acc = gltf.accessors[accessorIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const TypedArr = COMPONENT_TYPE_ARRAYS[acc.componentType];
  const bpe = TypedArr.BYTES_PER_ELEMENT;
  const baseOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = bv.byteStride ?? bpe;
  const useU16 = numPoints <= 65535;
  const out = useU16 ? new Uint16Array(acc.count) : new Uint32Array(acc.count);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < acc.count; i++) {
    const off = baseOffset + i * stride;
    let idx = 0;
    if (acc.componentType === 5121) idx = dv.getUint8(off);
    else if (acc.componentType === 5123) idx = dv.getUint16(off, true);
    else if (acc.componentType === 5125) idx = dv.getUint32(off, true);
    out[i] = idx;
  }
  return { indices: out, useU16 };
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
    for (let i = 0; i < numValues; i++) out[i] = dracoArr.GetValue(i);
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
      n[i] /= len; n[i + 1] /= len; n[i + 2] /= len;
    } else {
      n[i] = 0; n[i + 1] = 1; n[i + 2] = 0;
    }
  }
  return n;
}

function repairNormals(normalData, posData, indices) {
  let repaired = 0;
  let hasInvalid = false;
  for (let i = 0; i < normalData.length; i += 3) {
    const nx = normalData[i];
    const ny = normalData[i + 1];
    const nz = normalData[i + 2];
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || len < 1e-6) {
      hasInvalid = true;
      break;
    }
  }
  let fallback = null;
  if (hasInvalid && posData && indices) {
    fallback = computeSmoothNormals(posData, indices);
  }
  for (let i = 0; i < normalData.length; i += 3) {
    const nx = normalData[i];
    const ny = normalData[i + 1];
    const nz = normalData[i + 2];
    const len = Math.hypot(nx, ny, nz);
    if (Number.isFinite(len) && len >= 1e-6) {
      normalData[i] = nx / len;
      normalData[i + 1] = ny / len;
      normalData[i + 2] = nz / len;
    } else if (fallback) {
      normalData[i] = fallback[i];
      normalData[i + 1] = fallback[i + 1];
      normalData[i + 2] = fallback[i + 2];
      repaired++;
    } else {
      normalData[i] = 0; normalData[i + 1] = 1; normalData[i + 2] = 0;
      repaired++;
    }
  }
  return repaired;
}

function getSceneRootIndices(gltf) {
  const sceneIdx = gltf.scene ?? 0;
  const scene = gltf.scenes?.[sceneIdx];
  if (scene?.nodes?.length) return [...scene.nodes];
  return gltf.nodes?.length ? [0] : [];
}

function buildNodeWorldMatrices(gltf) {
  const nodes = gltf.nodes ?? [];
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
    for (const c of nodes[idx].children ?? []) walk(c, world[idx]);
  }
  const identity = new THREE.Matrix4();
  for (const rIdx of getSceneRootIndices(gltf)) walk(rIdx, identity);
  for (let i = 0; i < nodes.length; i++) {
    if (!visited.has(i)) walk(i, identity);
  }
  return world;
}

function collectSubtreeIndices(nodes, startIdx) {
  const out = [];
  const stack = [startIdx];
  while (stack.length > 0) {
    const idx = stack.pop();
    out.push(idx);
    for (const c of nodes[idx]?.children ?? []) stack.push(c);
  }
  return out;
}

function matchWheelCorner(name) {
  if (!name) return null;
  const n = name.toLowerCase();
  if (/^(wheel|hub)[_-]?(fl|lf)$/.test(n)) return 'fl';
  if (/^(wheel|hub)[_-]?(fr|rf)$/.test(n)) return 'fr';
  if (/^(wheel|hub)[_-]?(rl|lr)$/.test(n)) return 'rl';
  if (/^(wheel|hub)[_-]?(rr)$/.test(n)) return 'rr';
  return null;
}

function matchCaliperCorner(name) {
  if (!name) return null;
  const n = name.toLowerCase();
  if (/^caliper[_-]?(fl|lf)$/.test(n)) return 'fl';
  if (/^caliper[_-]?(fr|rf)$/.test(n)) return 'fr';
  if (/^caliper[_-]?(rl|lr)$/.test(n)) return 'rl';
  if (/^caliper[_-]?(rr)$/.test(n)) return 'rr';
  return null;
}

function classifyMaterialSlot(matNameRaw, meshNameRaw = '') {
  const matName = (matNameRaw ?? '').trim();
  const meshName = (meshNameRaw ?? '').trim().toLowerCase().replace(/_\d+$/, '');

  // Priority 1: Explicit canonical `slot:<name>` or `mat_<name>` prefix
  const exactPrefix = matName.match(/^(?:slot:|mat_)([a-zA-Z0-9]+)$/i);
  if (exactPrefix) {
    const candidate = exactPrefix[1];
    for (const s of CANONICAL_SLOTS) {
      if (s.toLowerCase() === candidate.toLowerCase()) return s;
    }
    // Map common Blender synonyms
    const lc = candidate.toLowerCase();
    if (lc === 'underbody' || lc === 'grille' || lc === 'grilles' || lc === 'vents') return 'darkTrim';
    if (lc === 'chrometrim' || lc === 'exhaust' || lc === 'metal') return 'chrome';
    if (lc === 'interiortrim' || lc === 'dashboard') return 'interiorAccent';
    if (lc === 'carpet') return 'interiorCarpet';
    if (lc === 'badge' || lc === 'emblem') return 'badgeYellow';
  }

  const m = matName.toLowerCase();
  if (m === 'body_color' || m.includes('bodypaint') || m.includes('paint') || meshName === 'body' || meshName === 'body_shell') return 'bodyPaint';
  if (m.includes('carbon') || meshName.includes('carbon') || meshName.includes('splitter') || meshName.includes('diffuser') || meshName.includes('wing')) return 'carbonTrim';
  if (m.includes('glass') || m.includes('windshield') || m.includes('canopy') || meshName === 'glass' || meshName.includes('canopy')) return 'glass';
  if (m.includes('caliper') || meshName.includes('caliper')) return 'brakeCaliper';
  if (m.includes('rotor') || m.includes('disc') || m === 'brake' || meshName === 'brake' || meshName.includes('rotor')) return 'brakeRotor';
  if (m.includes('tire') || m.includes('tyre') || m.includes('rubber') || meshName === 'tire' || meshName.includes('tire')) return 'tire';
  if (m.includes('rim') || m.includes('alloy') || meshName === 'wheel' || meshName.startsWith('rim_') || meshName.includes('_rim')) return 'rim';
  if (m.includes('headlight') || m.includes('drl') || m.includes('projector') || meshName === 'lights' || meshName === 'leds' || meshName.includes('headlight')) return 'headlight';
  if (m.includes('taillight') || m.includes('brakelight') || meshName === 'lights_red' || meshName === 'brakes' || meshName.includes('taillight')) return 'taillight';
  if (m.includes('badge') || m.includes('yellow') || meshName === 'yellow_trim' || meshName === 'centre') return 'badgeYellow';
  if (m.includes('chrome') || m.includes('exhaust') || m.includes('titanium') || meshName === 'chrome' || meshName === 'nuts' || meshName === 'metal') return 'chrome';
  if (m.includes('underbody') || m.includes('darktrim') || m.includes('grille') || m.includes('plastic') || meshName === 'grills' || meshName === 'wipers' || meshName.includes('liner')) return 'darkTrim';
  if (m.includes('carpet') || meshName === 'carpet') return 'interiorCarpet';
  if (m.includes('accent') || m.includes('interiortrim') || m === 'leather_red' || meshName === 'trim') return 'interiorAccent';
  if (m.includes('interior') || m.includes('leather') || m.includes('seat') || m.includes('alcantara')) return 'interiorLeather';
  return 'darkTrim';
}

function sanitizeMaterials(gltf, meshToMaterialHint, stripTextures) {
  const mats = gltf.materials ?? [];
  let transmissionStripped = 0;
  for (let i = 0; i < mats.length; i++) {
    const mat = mats[i];
    const existingSlot = mat.extras?.moyuSlot;
    const isExplicit = Boolean(existingSlot && CANONICAL_SLOTS.has(existingSlot)) || /^(?:slot:|mat_)/i.test(mat.name ?? '');
    const slot = existingSlot && CANONICAL_SLOTS.has(existingSlot)
      ? existingSlot
      : classifyMaterialSlot(mat.name, meshToMaterialHint.get(i) ?? '');
    mat.extras = { ...(mat.extras ?? {}), moyuSlot: slot, ...(isExplicit ? { moyuSlotExplicit: true } : {}) };

    // Replace KHR_materials_transmission with WebGPU/WebGL2-safe BLEND glass
    if (mat.extensions?.KHR_materials_transmission || slot === 'glass') {
      if (mat.extensions?.KHR_materials_transmission) {
        delete mat.extensions.KHR_materials_transmission;
        transmissionStripped++;
      }
      if (mat.extensions?.KHR_materials_volume) delete mat.extensions.KHR_materials_volume;
      if (mat.extensions?.KHR_materials_ior) delete mat.extensions.KHR_materials_ior;
      if (mat.extensions && Object.keys(mat.extensions).length === 0) delete mat.extensions;
      mat.alphaMode = 'BLEND';
      const pbr = (mat.pbrMetallicRoughness = mat.pbrMetallicRoughness ?? {});
      const base = pbr.baseColorFactor ?? [0.09, 0.14, 0.19, 0.35];
      pbr.baseColorFactor = [base[0], base[1], base[2], Math.min(base[3] ?? 0.35, 0.38)];
    }

    if (stripTextures) {
      if (mat.pbrMetallicRoughness) {
        delete mat.pbrMetallicRoughness.baseColorTexture;
        delete mat.pbrMetallicRoughness.metallicRoughnessTexture;
      }
      delete mat.normalTexture;
      delete mat.occlusionTexture;
      delete mat.emissiveTexture;
    }
  }

  if (stripTextures) {
    delete gltf.images;
    delete gltf.textures;
    delete gltf.samplers;
  }

  const stripExts = new Set(['KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_ior']);
  if (gltf.extensionsUsed) {
    gltf.extensionsUsed = gltf.extensionsUsed.filter((e) => !stripExts.has(e));
    if (gltf.extensionsUsed.length === 0) delete gltf.extensionsUsed;
  }
  if (gltf.extensionsRequired) {
    gltf.extensionsRequired = gltf.extensionsRequired.filter((e) => !stripExts.has(e));
    if (gltf.extensionsRequired.length === 0) delete gltf.extensionsRequired;
  }
  return { transmissionStripped };
}

/** 2D convex hull (Monotone Chain) over (x >= 0, z) half-plan points, simplified via Douglas-Peucker. */
function computeBodyPlan(pointsXZ) {
  if (pointsXZ.length < 3) return [];
  // Quantize to 2 cm grid to keep hull fast and deterministic
  const map = new Map();
  for (const [x, z] of pointsXZ) {
    const ax = Math.abs(x);
    const key = `${Math.round(ax * 50)}:${Math.round(z * 50)}`;
    if (!map.has(key)) map.set(key, [ax, z]);
  }
  const pts = Array.from(map.values()).sort((a, b) => (a[1] !== b[1] ? a[1] - b[1] : a[0] - b[0]));
  if (pts.length < 3) return pts.map(([x, z]) => [Number(x.toFixed(3)), Number(z.toFixed(3))]);

  const cross = (o, a, b) => (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1]);
  // Outer right-side envelope (maximizing halfWidth x as a function of z)
  const upper = [];
  for (const p of pts) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) >= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  // Douglas-Peucker simplification (5 cm tolerance)
  function dp(arr, eps) {
    if (arr.length <= 2) return arr;
    const a = arr[0];
    const b = arr[arr.length - 1];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1e-6;
    let maxD = 0;
    let maxIdx = 0;
    for (let i = 1; i < arr.length - 1; i++) {
      const d = Math.abs((arr[i][0] - a[0]) * dz - (arr[i][1] - a[1]) * dx) / len;
      if (d > maxD) {
        maxD = d;
        maxIdx = i;
      }
    }
    if (maxD > eps) {
      const left = dp(arr.slice(0, maxIdx + 1), eps);
      const right = dp(arr.slice(maxIdx), eps);
      return left.slice(0, -1).concat(right);
    }
    return [a, b];
  }

  return dp(upper, 0.05).map(([hw, z]) => [Number(hw.toFixed(3)), Number(z.toFixed(3))]);
}

function getNodeBounds(nodeIndices, gltf, worldMats, decodedMeshPositions) {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const ni of nodeIndices) {
    const node = gltf.nodes[ni];
    if (node?.mesh === undefined) continue;
    const posArrays = decodedMeshPositions.get(node.mesh) ?? [];
    const mat = worldMats[ni];
    for (const pos of posArrays) {
      for (let i = 0; i < pos.length; i += 3) {
        v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(mat);
        box.expandByPoint(v);
      }
    }
  }
  return box;
}

function wrapSceneInCanonicalRoot(gltf, rotYRad, uniformScale, shiftX, shiftY, shiftZ) {
  const needsTransform =
    Math.abs(rotYRad) > 1e-6 ||
    Math.abs(uniformScale - 1) > 1e-6 ||
    Math.abs(shiftX) > 1e-6 ||
    Math.abs(shiftY) > 1e-6 ||
    Math.abs(shiftZ) > 1e-6;

  const sceneIdx = gltf.scene ?? 0;
  const scene = gltf.scenes[sceneIdx];
  if (scene.nodes.length === 1 && !needsTransform) {
    return scene.nodes[0];
  }

  // If single root exists and only translation is needed, adjust it directly if it has no rotation/scale
  if (scene.nodes.length === 1 && Math.abs(rotYRad) < 1e-6 && Math.abs(uniformScale - 1) < 1e-6) {
    const rIdx = scene.nodes[0];
    const rNode = gltf.nodes[rIdx];
    if (!rNode.matrix && !rNode.rotation && !rNode.scale) {
      const t = rNode.translation ?? [0, 0, 0];
      rNode.translation = [t[0] + shiftX, t[1] + shiftY, t[2] + shiftZ];
      return rIdx;
    }
  }

  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotYRad);
  const newRoot = {
    name: 'CAR_ROOT',
    children: [...scene.nodes],
    translation: [shiftX, shiftY, shiftZ],
  };
  if (Math.abs(rotYRad) > 1e-6) newRoot.rotation = [q.x, q.y, q.z, q.w];
  if (Math.abs(uniformScale - 1) > 1e-6) newRoot.scale = [uniformScale, uniformScale, uniformScale];

  const newRootIdx = gltf.nodes.length;
  gltf.nodes.push(newRoot);
  scene.nodes = [newRootIdx];
  return newRootIdx;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.inPath) {
    printHelp();
    process.exit(opts.help ? 0 : 1);
  }
  if (!opts.verifyOnly && !opts.outPath) {
    console.error('Error: --out <path.glb> is required unless --verify-only is set.');
    process.exit(1);
  }

  const inAbs = path.resolve(ROOT, opts.inPath);
  if (!fs.existsSync(inAbs)) {
    throw new Error(`Input GLB not found: ${inAbs}`);
  }

  const rawBuf = fs.readFileSync(inAbs);
  const { gltf, bin } = parseGlb(rawBuf);

  const hasDraco = (gltf.meshes ?? []).some((m) =>
    (m.primitives ?? []).some((p) => Boolean(p.extensions?.KHR_draco_mesh_compression)),
  );
  const draco = hasDraco ? await loadDracoModule() : null;

  // Rebuild buffers cleanly (decode Draco if present, guarantee FLOAT32 POSITION & unit NORMAL)
  const newBuffersChunks = [];
  let byteCursor = 0;
  const newBufferViews = [];
  const newAccessors = [];

  function appendBufferView(typedArray, target) {
    const pad = (4 - (byteCursor % 4)) % 4;
    if (pad > 0) {
      newBuffersChunks.push(Buffer.alloc(pad));
      byteCursor += pad;
    }
    const bytes = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const bvIdx = newBufferViews.length;
    const bv = { buffer: 0, byteOffset: byteCursor, byteLength: bytes.byteLength };
    if (target) bv.target = target;
    newBufferViews.push(bv);
    newBuffersChunks.push(bytes);
    byteCursor += bytes.byteLength;
    return bvIdx;
  }

  function addAccessor(typedArray, componentType, type, count, target, computeMinMax = false) {
    const bvIdx = appendBufferView(typedArray, target);
    const accIdx = newAccessors.length;
    const acc = { bufferView: bvIdx, componentType, count, type };
    if (computeMinMax) {
      const comps = ACCESSOR_TYPE_COMPONENTS[type];
      const min = new Array(comps).fill(Infinity);
      const max = new Array(comps).fill(-Infinity);
      for (let i = 0; i < count; i++) {
        for (let c = 0; c < comps; c++) {
          const val = typedArray[i * comps + c];
          if (val < min[c]) min[c] = val;
          if (val > max[c]) max[c] = val;
        }
      }
      acc.min = min;
      acc.max = max;
    }
    newAccessors.push(acc);
    return accIdx;
  }

  // Copy embedded images if not stripping textures
  if (!opts.stripTextures && gltf.images?.length) {
    for (const img of gltf.images) {
      if (img.bufferView !== undefined) {
        const oldBv = gltf.bufferViews[img.bufferView];
        const start = oldBv.byteOffset ?? 0;
        const imgBytes = bin.subarray(start, start + oldBv.byteLength);
        img.bufferView = appendBufferView(imgBytes, undefined);
      }
    }
  }

  let totalVerts = 0;
  let totalTris = 0;
  let repairedNormals = 0;
  let nanCount = 0;
  const decodedMeshPositions = new Map();
  const meshToMaterialHint = new Map();

  for (let mi = 0; mi < (gltf.meshes ?? []).length; mi++) {
    const mesh = gltf.meshes[mi];
    for (let pi = 0; pi < (mesh.primitives ?? []).length; pi++) {
      const prim = mesh.primitives[pi];
      if (prim.material !== undefined && !meshToMaterialHint.has(prim.material)) {
        meshToMaterialHint.set(prim.material, mesh.name ?? '');
      }

      let decoded;
      const dracoExt = prim.extensions?.KHR_draco_mesh_compression;
      if (dracoExt) {
        const bv = gltf.bufferViews[dracoExt.bufferView];
        const start = bv.byteOffset ?? 0;
        const dracoBytes = bin.subarray(start, start + bv.byteLength);
        decoded = decodeDracoPrimitive(draco, dracoBytes, prim);
        delete prim.extensions.KHR_draco_mesh_compression;
        if (Object.keys(prim.extensions).length === 0) delete prim.extensions;
      } else {
        const attrs = {};
        let numPoints = 0;
        for (const [attrName, accIdx] of Object.entries(prim.attributes ?? {})) {
          const read = readAccessorFloat32(gltf, bin, accIdx);
          attrs[attrName] = { data: read.data, numComponents: read.numComponents };
          if (attrName === 'POSITION') numPoints = read.count;
        }
        const { indices, useU16 } = readIndices(gltf, bin, prim.indices, numPoints);
        decoded = { indices, useU16, numPoints, numFaces: Math.floor(indices.length / 3), attrs };
      }

      totalVerts += decoded.numPoints;
      totalTris += decoded.numFaces;

      // Validate finite positions
      if (decoded.attrs.POSITION) {
        const p = decoded.attrs.POSITION.data;
        for (let i = 0; i < p.length; i++) {
          if (!Number.isFinite(p[i])) nanCount++;
        }
        if (!decodedMeshPositions.has(mi)) decodedMeshPositions.set(mi, []);
        decodedMeshPositions.get(mi).push(p);
      }

      // Ensure NORMAL exists & unit length
      if (!decoded.attrs.NORMAL && decoded.attrs.POSITION) {
        decoded.attrs.NORMAL = {
          data: computeSmoothNormals(decoded.attrs.POSITION.data, decoded.indices),
          numComponents: 3,
        };
      } else if (decoded.attrs.NORMAL) {
        repairedNormals += repairNormals(
          decoded.attrs.NORMAL.data,
          decoded.attrs.POSITION?.data,
          decoded.indices,
        );
      }

      const newAttrs = {};
      for (const [attrName, { data, numComponents }] of Object.entries(decoded.attrs)) {
        const type = numComponents === 2 ? 'VEC2' : numComponents === 3 ? 'VEC3' : numComponents === 4 ? 'VEC4' : 'SCALAR';
        newAttrs[attrName] = addAccessor(data, 5126, type, decoded.numPoints, 34962, attrName === 'POSITION');
      }
      const idxCompType = decoded.useU16 ? 5123 : 5125;
      prim.indices = addAccessor(decoded.indices, idxCompType, 'SCALAR', decoded.indices.length, 34963, false);
      prim.attributes = newAttrs;
    }
  }

  // Strip Draco extension declarations
  if (gltf.extensionsUsed) {
    gltf.extensionsUsed = gltf.extensionsUsed.filter((e) => e !== 'KHR_draco_mesh_compression');
    if (gltf.extensionsUsed.length === 0) delete gltf.extensionsUsed;
  }
  if (gltf.extensionsRequired) {
    gltf.extensionsRequired = gltf.extensionsRequired.filter((e) => e !== 'KHR_draco_mesh_compression');
    if (gltf.extensionsRequired.length === 0) delete gltf.extensionsRequired;
  }

  // Sanitize materials + tag semantic slots
  const { transmissionStripped } = sanitizeMaterials(gltf, meshToMaterialHint, opts.stripTextures);

  // Locate wheel, caliper & steering nodes
  const wheelNodeIdx = {};
  const caliperNodeIdx = {};
  let steeringNodeIdx = null;
  for (let ni = 0; ni < (gltf.nodes ?? []).length; ni++) {
    const name = gltf.nodes[ni].name ?? '';
    const wc = matchWheelCorner(name);
    if (wc && wheelNodeIdx[wc] === undefined) wheelNodeIdx[wc] = ni;
    const cc = matchCaliperCorner(name);
    if (cc && caliperNodeIdx[cc] === undefined) caliperNodeIdx[cc] = ni;
    if (/^(steering_wheel|steer)$/i.test(name)) steeringNodeIdx = ni;
  }

  // Determine axis rotation needed to enforce -Z forward
  let rotYRad = 0;
  if (opts.forwardAxis === '+z') rotYRad = Math.PI;
  else if (opts.forwardAxis === '+x') rotYRad = Math.PI / 2;
  else if (opts.forwardAxis === '-x') rotYRad = -Math.PI / 2;
  else if (opts.forwardAxis === 'auto' && wheelNodeIdx.fl !== undefined && wheelNodeIdx.rl !== undefined) {
    const mats0 = buildNodeWorldMatrices(gltf);
    const flPos = new THREE.Vector3().setFromMatrixPosition(mats0[wheelNodeIdx.fl]);
    const rlPos = new THREE.Vector3().setFromMatrixPosition(mats0[wheelNodeIdx.rl]);
    const dx = flPos.x - rlPos.x;
    const dz = flPos.z - rlPos.z;
    if (Math.abs(dz) >= Math.abs(dx)) {
      if (dz > 0) rotYRad = Math.PI; // front was +Z -> rotate 180° to -Z
    } else {
      rotYRad = dx > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
  }

  // Optional uniform scale to hit requested --wheelbase
  let uniformScale = 1.0;
  if (opts.wheelbase && Number.isFinite(opts.wheelbase) && wheelNodeIdx.fl !== undefined && wheelNodeIdx.rl !== undefined) {
    const mats0 = buildNodeWorldMatrices(gltf);
    const flB = getNodeBounds(collectSubtreeIndices(gltf.nodes, wheelNodeIdx.fl), gltf, mats0, decodedMeshPositions);
    const rlB = getNodeBounds(collectSubtreeIndices(gltf.nodes, wheelNodeIdx.rl), gltf, mats0, decodedMeshPositions);
    const flC = new THREE.Vector3();
    const rlC = new THREE.Vector3();
    flB.getCenter(flC);
    rlB.getCenter(rlC);
    const measuredWb = Math.hypot(flC.x - rlC.x, flC.z - rlC.z);
    if (measuredWb > 0.5) {
      uniformScale = opts.wheelbase / measuredWb;
    }
  }

  // Apply initial axis rotation / uniform scale before measuring wheel grounding
  if (Math.abs(rotYRad) > 1e-6 || Math.abs(uniformScale - 1) > 1e-6) {
    wrapSceneInCanonicalRoot(gltf, rotYRad, uniformScale, 0, 0, 0);
  }

  // Ground each wheel individually so all 4 tires rest at exact minY === 0.000 m
  const matsPreGround = buildNodeWorldMatrices(gltf);
  for (const corner of ['fl', 'fr', 'rl', 'rr']) {
    const wi = wheelNodeIdx[corner];
    if (wi === undefined) continue;
    const sub = collectSubtreeIndices(gltf.nodes, wi);
    const box = getNodeBounds(sub, gltf, matsPreGround, decodedMeshPositions);
    if (Number.isFinite(box.min.y) && Math.abs(box.min.y) > 1e-4) {
      const node = gltf.nodes[wi];
      if (!node.matrix) {
        const t = node.translation ?? [0, 0, 0];
        node.translation = [t[0], t[1] - box.min.y, t[2]];
      }
    }
  }

  // Measure full bounding box & center X across the 4 wheels + ground overall minY = 0
  let worldMats = buildNodeWorldMatrices(gltf);
  const allIndices = (gltf.nodes ?? []).map((_, idx) => idx);
  let fullBox = getNodeBounds(allIndices, gltf, worldMats, decodedMeshPositions);

  let shiftX = 0;
  if (wheelNodeIdx.fl !== undefined && wheelNodeIdx.fr !== undefined && wheelNodeIdx.rl !== undefined && wheelNodeIdx.rr !== undefined) {
    let sumX = 0;
    for (const c of ['fl', 'fr', 'rl', 'rr']) {
      const b = getNodeBounds(collectSubtreeIndices(gltf.nodes, wheelNodeIdx[c]), gltf, worldMats, decodedMeshPositions);
      sumX += (b.min.x + b.max.x) * 0.5;
    }
    const meanX = sumX * 0.25;
    if (Math.abs(meanX) > 1e-4) shiftX = -meanX;
  }
  const shiftY = Math.abs(fullBox.min.y) > 1e-5 ? -fullBox.min.y : 0;

  const rootNodeIdx = wrapSceneInCanonicalRoot(gltf, 0, 1, shiftX, shiftY, 0);

  // Re-measure final world bounds & exact per-wheel telemetry
  worldMats = buildNodeWorldMatrices(gltf);
  fullBox = getNodeBounds(allIndices, gltf, worldMats, decodedMeshPositions);
  const size = new THREE.Vector3();
  fullBox.getSize(size);

  const wheelMetrics = {};
  for (const corner of ['fl', 'fr', 'rl', 'rr']) {
    const wi = wheelNodeIdx[corner];
    if (wi === undefined) continue;
    const b = getNodeBounds(collectSubtreeIndices(gltf.nodes, wi), gltf, worldMats, decodedMeshPositions);
    const c = new THREE.Vector3();
    const s = new THREE.Vector3();
    b.getCenter(c);
    b.getSize(s);
    const radius = Number(((s.y + s.z) * 0.25).toFixed(4));
    const halfWidth = Number((s.x * 0.5).toFixed(4));
    wheelMetrics[corner] = {
      node: gltf.nodes[wi].name,
      hubCenter: [Number(c.x.toFixed(4)), Number(c.y.toFixed(4)), Number(c.z.toFixed(4))],
      radius,
      halfWidth,
      minY: Number(b.min.y.toFixed(5)),
    };
  }

  const wheelbaseM = wheelMetrics.fl && wheelMetrics.rl
    ? Number(Math.abs(wheelMetrics.rl.hubCenter[2] - wheelMetrics.fl.hubCenter[2]).toFixed(4))
    : 0;
  const trackFrontM = wheelMetrics.fl && wheelMetrics.fr
    ? Number(Math.abs(wheelMetrics.fr.hubCenter[0] - wheelMetrics.fl.hubCenter[0]).toFixed(4))
    : 0;
  const trackRearM = wheelMetrics.rl && wheelMetrics.rr
    ? Number(Math.abs(wheelMetrics.rr.hubCenter[0] - wheelMetrics.rl.hubCenter[0]).toFixed(4))
    : 0;

  // Compute 2D convex hull bodyPlan from non-wheel chassis vertices in y ∈ [0.08, 0.85] m
  const wheelNodeSet = new Set();
  for (const wi of Object.values(wheelNodeIdx)) {
    for (const idx of collectSubtreeIndices(gltf.nodes, wi)) wheelNodeSet.add(idx);
  }
  const planPoints = [];
  const v = new THREE.Vector3();
  for (let ni = 0; ni < (gltf.nodes ?? []).length; ni++) {
    if (wheelNodeSet.has(ni)) continue;
    const node = gltf.nodes[ni];
    if (node.mesh === undefined) continue;
    const posArrays = decodedMeshPositions.get(node.mesh) ?? [];
    const mat = worldMats[ni];
    for (const pos of posArrays) {
      for (let i = 0; i < pos.length; i += 3) {
        v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(mat);
        if (v.y >= 0.08 && v.y <= 0.85) {
          planPoints.push([v.x, v.z]);
        }
      }
    }
  }
  const bodyPlan = computeBodyPlan(planPoints);

  // Collect populated slots (checking explicit material extras.moyuSlot first, then mesh-level hint)
  const slotCounts = {};
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const mat = gltf.materials?.[prim.material];
      const matName = mat?.name ?? '';
      const hasExplicit = /^(?:slot:|mat_)/i.test(matName) || Boolean(mat?.extras?.moyuSlotExplicit);
      const slot = hasExplicit
        ? mat.extras.moyuSlot
        : classifyMaterialSlot(matName, mesh.name ?? '');
      slotCounts[slot] = (slotCounts[slot] ?? 0) + 1;
    }
  }

  const rigMeta = {
    schema: 'moyu-car-rig/v1',
    forwardAxis: '-Z',
    upAxis: '+Y',
    realDims: [Number(size.x.toFixed(3)), Number(size.y.toFixed(3)), Number(size.z.toFixed(3))],
    bounds: {
      min: fullBox.min.toArray().map((x) => Number(x.toFixed(4))),
      max: fullBox.max.toArray().map((x) => Number(x.toFixed(4))),
    },
    wheelbaseM,
    trackFrontM,
    trackRearM,
    wheels: wheelMetrics,
    calipers: Object.fromEntries(Object.entries(caliperNodeIdx).map(([k, idx]) => [k, gltf.nodes[idx].name])),
    steeringNode: steeringNodeIdx !== null ? gltf.nodes[steeringNodeIdx].name : null,
    vertices: totalVerts,
    triangles: totalTris,
    slots: slotCounts,
    bodyPlan,
    cameras: {
      hero: { pos: [3.85, 1.32, -4.15], target: [0.0, 0.52, -0.05], fov: 38 },
      rear: { pos: [-3.95, 1.38, 4.25], target: [0.0, 0.56, 0.15], fov: 38 },
      chase: { pos: [0.0, 1.88, 5.55], target: [0.0, 0.72, -1.2], fov: 50 },
      wheel: {
        pos: [
          (wheelMetrics.fr?.hubCenter[0] ?? 0.84) + 1.05,
          (wheelMetrics.fr?.hubCenter[1] ?? 0.35) + 0.06,
          (wheelMetrics.fr?.hubCenter[2] ?? -1.26) - 0.36,
        ],
        target: wheelMetrics.fr?.hubCenter ?? [0.84, 0.35, -1.26],
        fov: 32,
      },
      hood: { pos: [1.35, 1.16, -2.55], target: [-0.08, 0.64, -0.35], fov: 36 },
    },
  };

  // Automated StandardCarRig Validation Gate
  const errors = [];
  if (gltf.extensionsUsed?.includes('KHR_draco_mesh_compression') || gltf.extensionsRequired?.includes('KHR_draco_mesh_compression')) {
    errors.push('Residual KHR_draco_mesh_compression extension present');
  }
  if (Math.abs(fullBox.min.y) > 0.002) {
    errors.push(`Ground clearance violation: |minY| = ${Math.abs(fullBox.min.y).toFixed(5)} m > 0.002 m`);
  }
  for (const c of ['fl', 'fr', 'rl', 'rr']) {
    if (!wheelMetrics[c]) errors.push(`Missing required wheel node for corner "${c}"`);
  }
  if (wheelMetrics.fl && wheelMetrics.fr) {
    const symF = Math.abs(Math.abs(wheelMetrics.fl.hubCenter[0]) - Math.abs(wheelMetrics.fr.hubCenter[0]));
    if (symF > 0.01) errors.push(`Front wheel X asymmetry ${symF.toFixed(4)} m > 0.01 m`);
  }
  if (wheelMetrics.rl && wheelMetrics.rr) {
    const symR = Math.abs(Math.abs(wheelMetrics.rl.hubCenter[0]) - Math.abs(wheelMetrics.rr.hubCenter[0]));
    if (symR > 0.01) errors.push(`Rear wheel X asymmetry ${symR.toFixed(4)} m > 0.01 m`);
  }
  if (wheelbaseM < 1.8 || wheelbaseM > 3.8) {
    errors.push(`Wheelbase ${wheelbaseM.toFixed(3)} m outside [1.8, 3.8] m`);
  }
  if (totalTris > opts.maxTris) {
    errors.push(`Triangle count ${totalTris} exceeds --max-tris ${opts.maxTris}`);
  }
  for (const reqSlot of ['bodyPaint', 'tire', 'rim', 'glass']) {
    if (!slotCounts[reqSlot]) errors.push(`Missing required material slot "${reqSlot}"`);
  }
  if (nanCount > 0) {
    errors.push(`Detected ${nanCount} non-finite vertex position components`);
  }

  console.log('=== Generalized Car GLB Ingest Report ===');
  console.log(`Input:          ${inAbs} (${(rawBuf.byteLength / 1024).toFixed(1)} KB, draco=${hasDraco})`);
  console.log(`Geometry:       ${totalVerts.toLocaleString()} verts | ${totalTris.toLocaleString()} tris (max=${opts.maxTris.toLocaleString()})`);
  console.log(`Real Dims:      W=${size.x.toFixed(3)} m × H=${size.y.toFixed(3)} m × L=${size.z.toFixed(3)} m | minY=${fullBox.min.y.toFixed(5)} m`);
  console.log(`Stance:         wheelbase=${wheelbaseM.toFixed(3)} m | trackF=${trackFrontM.toFixed(3)} m | trackR=${trackRearM.toFixed(3)} m`);
  console.log(`Wheels:         ${Object.entries(wheelMetrics).map(([k, w]) => `${k}(r=${w.radius}m, c=[${w.hubCenter.join(',')}])`).join(' ')}`);
  console.log(`Slots:          ${Object.entries(slotCounts).map(([k, n]) => `${k}:${n}`).join(', ')}`);
  console.log(`Sanitization:   transmissionStripped=${transmissionStripped} | repairedNormals=${repairedNormals} | bodyPlanPts=${bodyPlan.length}`);

  if (errors.length > 0) {
    console.error(`GATE FAIL (${errors.length} error(s)):`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  if (opts.verifyOnly) {
    console.log('GATE PASS (verify-only mode).');
    return;
  }

  // Stamp extras.moyuCarRig on root node & finalize binary GLB
  gltf.nodes[rootNodeIdx].extras = {
    ...(gltf.nodes[rootNodeIdx].extras ?? {}),
    moyuCarRig: rigMeta,
  };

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
    generator: 'moyu-threejs/scripts/ingest-car-glb.mjs (clean-room MIT, -Z fwd, +Y up, minY=0)',
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.byteLength % 4)) % 4;
  if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const totalLength = 12 + 8 + jsonBuf.byteLength + 8 + finalBin.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.byteLength, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(finalBin.byteLength, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);

  const outGlb = Buffer.concat([header, jsonHeader, jsonBuf, binHeader, finalBin]);
  const outAbs = path.resolve(ROOT, opts.outPath);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  fs.writeFileSync(outAbs, outGlb);

  const manifestAbs = opts.manifestPath
    ? path.resolve(ROOT, opts.manifestPath)
    : outAbs.replace(/\.glb$/i, '.rig.json');
  fs.writeFileSync(manifestAbs, `${JSON.stringify(rigMeta, null, 2)}\n`, 'utf8');

  console.log(`Output GLB:     ${outAbs} (${(outGlb.byteLength / 1024).toFixed(1)} KB)`);
  console.log(`Output Rig:     ${manifestAbs}`);
  console.log('GATE PASS.');
}

main().catch((err) => {
  console.error('ingest-car-glb failed:', err);
  process.exit(1);
});
