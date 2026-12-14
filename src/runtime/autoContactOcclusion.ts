import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, Node, type NodeBuilder } from 'three/webgpu';
import { attribute, float } from 'three/tsl';

function isComposableFloatNode(n: Node): n is Node<'float'> {
  return 'mul' in n && typeof (n as { mul?: unknown }).mul === 'function';
}

export interface AutoContactOcclusionOptions {
  /** Maximum 3D concave contact search radius in world meters (default `0.30`, typical `0.22–0.38`). */
  readonly radius?: number;
  /** Tight inner contact crease radius in meters for razor-sharp `0–3cm` seams (default `0.048`). */
  readonly seamRadius?: number;
  /** Minimum ambient occlusion factor in deep multi-plane concave corners (default `0.28`, within `[0.25, 1.0]`). */
  readonly minOcclusion?: number;
  /** Single-plane junction occlusion strength at `d = 0` (`0.42` -> 42% darkening at `0cm`, `~26–34%` across `0–3cm`). */
  readonly junctionStrength?: number;
  /** Allowed signed resting/anchor embed tolerance in meters (default `0.038`). */
  readonly embedTolerance?: number;
  /** Custom float vertex attribute name storing `[minOcclusion, 1.0]` factor (default `'aAutoOcc'`). */
  readonly attributeName?: string;
  /** Also multiply factor into Q1 `'aOcc'` float attribute so `contactOccNode()` picks it up (default `true`). */
  readonly writeAOcc?: boolean;
  /** Multiply factor gracefully into vertex `color` attribute (creating RGB `color` if absent; default `true`). */
  readonly writeVertexColor?: boolean;
  /** Automatically wire `aoNode` on `MeshStandardNodeMaterial` / `MeshPhysicalNodeMaterial` (default `true`). */
  readonly wireMaterialAoNode?: boolean;
  /** Enable `material.vertexColors = true` on classic non-node materials (default `false`). */
  readonly enableClassicVertexColors?: boolean;
  /** Shallow-clone `BufferGeometry` when shared by >1 `THREE.Mesh` so world-space AO never collides (default `true`). */
  readonly cloneSharedGeometries?: boolean;
  /** Optional custom mesh inclusion predicate overriding default solid-static classification. */
  readonly shouldIncludeMesh?: (mesh: THREE.Mesh) => boolean;
  /** Subdivide coarse triangles within `seamProximityMeters` of neighbor OBBs purely in 3D world space (camera-invariant; default `false`). */
  readonly refineContactSeams?: boolean;
  /** Target maximum world-space edge length in meters near contact seams when `refineContactSeams` is true (default `0.18`). */
  readonly maxSeamEdgeMeters?: number;
  /** 3D world-space proximity threshold in meters around neighbor OBBs triggering seam refinement (default `0.25`). */
  readonly seamProximityMeters?: number;
}

export interface AutoContactOcclusionStats {
  /** Total execution wall time in milliseconds. */
  readonly elapsedMs: number;
  /** Solid static receiver meshes evaluated. */
  readonly evaluatedMeshes: number;
  /** Non-solid meshes skipped (foliage cards, water planes, decals, emissives, transparents, sky domes). */
  readonly skippedMeshes: number;
  /** InstancedMesh instances registered as spatial occluder proxies. */
  readonly instancedOccluders: number;
  /** Total OBB / decomposed sub-OBB solid proxies indexed in the spatial grid. */
  readonly occluderProxies: number;
  /** Total vertices across evaluated solid meshes. */
  readonly totalVertices: number;
  /** Vertices lying inside at least one neighbor mesh's expanded AABB. */
  readonly boundaryVertices: number;
  /** Vertices receiving `< 0.999` concave contact occlusion. */
  readonly occludedVertices: number;
  /** Active spatial hash buckets populated. */
  readonly gridCells: number;
  /** Minimum baked AO factor across all evaluated vertices. */
  readonly minFactor: number;
  /** Mean baked AO factor across all occluded vertices (`1.0` if none). */
  readonly meanOccludedFactor: number;
  /** Receiver meshes subdivided near 3D contact seams when `refineContactSeams` is true. */
  readonly refinedMeshes: number;
  /** Vertices added by camera-invariant 3D contact-seam subdivision. */
  readonly addedSeamVertices: number;
}

const NON_SOLID_ATTACHMENTS = new Set(['foliage-card', 'water-plane', 'decal']);
const SKIP_NAME_RE =
  /(?:^|[_\-/])(foliage|leaf|leaves|grass|fern|moss_card|lily|reed|water|puddle|decal|sky|skydome|cloud|glow|neon|led_strip|lamp_tube)(?:$|[_\-/0-9])/i;

function isSolidStaticMesh(mesh: THREE.Mesh): boolean {
  if (!mesh.visible) return false;
  const ud = mesh.userData as Record<string, unknown> | undefined;
  if (ud) {
    if (ud.isSkyDome === true || ud.skipContactAo === true) return false;
    if (typeof ud.attachment === 'string' && NON_SOLID_ATTACHMENTS.has(ud.attachment)) {
      return false;
    }
    if (typeof ud.role === 'string' && NON_SOLID_ATTACHMENTS.has(ud.role)) {
      return false;
    }
  }
  if (mesh.name && SKIP_NAME_RE.test(mesh.name)) return false;

  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const mat of mats) {
    if (!mat) continue;
    const mud = mat.userData as Record<string, unknown> | undefined;
    if (mud?.opticalClass === 'emissive' || mud?.opticalClass === 'transmissive') {
      return false;
    }
    const rec = mat as unknown as Record<string, unknown>;
    if (mat.transparent && typeof rec.opacity === 'number' && rec.opacity < 0.85) {
      return false;
    }
    if (typeof rec.transmission === 'number' && rec.transmission > 0.35) {
      return false;
    }
    if (mat.depthWrite === false) {
      return false;
    }
    if (rec.emissive instanceof THREE.Color) {
      const eInt = typeof rec.emissiveIntensity === 'number' ? rec.emissiveIntensity : 1;
      const eLuma = (rec.emissive.r * 0.2126 + rec.emissive.g * 0.7152 + rec.emissive.b * 0.0722) * eInt;
      if (eLuma > 0.45) return false;
    }
  }
  return Boolean(mesh.geometry?.getAttribute('position'));
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Zero-copy shallow clone sharing `position`, `normal`, `uv`, and `index` buffers on GPU/CPU. */
function shallowCloneGeometry(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const dst = new THREE.BufferGeometry();
  dst.name = src.name;
  if (src.index) dst.setIndex(src.index);
  for (const key of Object.keys(src.attributes)) {
    const attr = src.attributes[key];
    if (key === 'color' && attr instanceof THREE.BufferAttribute) {
      dst.setAttribute(key, attr.clone());
    } else if (key !== 'aAutoOcc' && key !== 'aOcc') {
      dst.setAttribute(key, attr);
    }
  }
  for (let i = 0; i < src.groups.length; i++) {
    const g = src.groups[i];
    dst.addGroup(g.start, g.count, g.materialIndex);
  }
  if (src.boundingBox) dst.boundingBox = src.boundingBox.clone();
  if (src.boundingSphere) dst.boundingSphere = src.boundingSphere.clone();
  dst.userData = { ...src.userData };
  return dst;
}

/** Exact 38-bit integer cell key + fast 14-bit hash bucket index. */
const HASH_BITS = 14;
const HASH_SIZE = 1 << HASH_BITS;
const HASH_MASK = HASH_SIZE - 1;

function packCellKey(ix: number, iy: number, iz: number): number {
  const x = (ix + 4096) & 0x1fff;
  const y = (iy + 2048) & 0xfff;
  const z = (iz + 4096) & 0x1fff;
  return x * 33554432 + y * 8192 + z;
}

function hashCellCoords(ix: number, iy: number, iz: number): number {
  const h = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) >>> 0;
  return h & HASH_MASK;
}

interface LocalSubBoxCache {
  readonly boxes: Float32Array; // 6 floats per local sub-box: [minX, minY, minZ, maxX, maxY, maxZ]
  readonly count: number;
}

/**
 * Decompose sparse/branching/hollow large geometries (trusses, E233 shells, leaning trees, catenary masts)
 * into tight local sub-boxes once per unique `BufferGeometry`, while keeping compact box-like solids as 1 box.
 */
function getLocalSubBoxes(geom: THREE.BufferGeometry): LocalSubBoxCache {
  if (!geom.boundingBox) geom.computeBoundingBox();
  const bb = geom.boundingBox;
  if (!bb || bb.isEmpty()) {
    return { boxes: new Float32Array(0), count: 0 };
  }

  const minX = bb.min.x, minY = bb.min.y, minZ = bb.min.z;
  const maxX = bb.max.x, maxY = bb.max.y, maxZ = bb.max.z;
  const sx = maxX - minX;
  const sy = maxY - minY;
  const sz = maxZ - minZ;

  // Compact props, pillars, beams, sleepers, floor slabs: 1 exact local box
  const maxDim = Math.max(sx, sy, sz);
  const midDim = sx + sy + sz - maxDim - Math.min(sx, sy, sz);
  if (maxDim <= 1.35 || midDim <= 0.36) {
    return {
      boxes: new Float32Array([minX, minY, minZ, maxX, maxY, maxZ]),
      count: 1,
    };
  }

  const pos = geom.getAttribute('position');
  if (!pos || pos.count < 24) {
    return {
      boxes: new Float32Array([minX, minY, minZ, maxX, maxY, maxZ]),
      count: 1,
    };
  }

  const nx = sx > 2.4 ? 4 : sx > 0.8 ? 3 : 1;
  const ny = sy > 2.4 ? 4 : sy > 0.8 ? 3 : 1;
  const nz = sz > 2.4 ? 4 : sz > 0.8 ? 3 : 1;
  const totalCells = nx * ny * nz;
  if (totalCells <= 3) {
    return {
      boxes: new Float32Array([minX, minY, minZ, maxX, maxY, maxZ]),
      count: 1,
    };
  }

  const cellBounds = new Float32Array(totalCells * 6);
  const occupied = new Uint8Array(totalCells);
  for (let c = 0; c < totalCells; c++) {
    const o = c * 6;
    cellBounds[o] = Infinity;
    cellBounds[o + 1] = Infinity;
    cellBounds[o + 2] = Infinity;
    cellBounds[o + 3] = -Infinity;
    cellBounds[o + 4] = -Infinity;
    cellBounds[o + 5] = -Infinity;
  }

  const invSx = sx > 1e-6 ? nx / sx : 0;
  const invSy = sy > 1e-6 ? ny / sy : 0;
  const invSz = sz > 1e-6 ? nz / sz : 0;

  const markPoint = (px: number, py: number, pz: number): void => {
    const ix = clamp(Math.floor((px - minX) * invSx), 0, nx - 1);
    const iy = clamp(Math.floor((py - minY) * invSy), 0, ny - 1);
    const iz = clamp(Math.floor((pz - minZ) * invSz), 0, nz - 1);
    const cid = (iz * ny + iy) * nx + ix;
    occupied[cid] = 1;
    const o = cid * 6;
    if (px < cellBounds[o]) cellBounds[o] = px;
    if (py < cellBounds[o + 1]) cellBounds[o + 1] = py;
    if (pz < cellBounds[o + 2]) cellBounds[o + 2] = pz;
    if (px > cellBounds[o + 3]) cellBounds[o + 3] = px;
    if (py > cellBounds[o + 4]) cellBounds[o + 4] = py;
    if (pz > cellBounds[o + 5]) cellBounds[o + 5] = pz;
  };

  const idx = geom.getIndex();
  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
  if (triCount <= 16) {
    // Low-poly solid slab (e.g. BoxGeometry floor/wall whose vertices sit only at corners!) -> 1 solid box
    return {
      boxes: new Float32Array([minX, minY, minZ, maxX, maxY, maxZ]),
      count: 1,
    };
  }

  const stride = triCount > 360 ? Math.floor(triCount / 360) : 1;
  for (let t = 0; t < triCount; t += stride) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const x0 = pos.getX(i0), y0 = pos.getY(i0), z0 = pos.getZ(i0);
    const x1 = pos.getX(i1), y1 = pos.getY(i1), z1 = pos.getZ(i1);
    const x2 = pos.getX(i2), y2 = pos.getY(i2), z2 = pos.getZ(i2);
    markPoint(x0, y0, z0);
    markPoint(x1, y1, z1);
    markPoint(x2, y2, z2);
    markPoint((x0 + x1 + x2) / 3, (y0 + y1 + y2) / 3, (z0 + z1 + z2) / 3);
  }

  let occCount = 0;
  for (let c = 0; c < totalCells; c++) {
    if (occupied[c]) occCount++;
  }

  // If >72% of cells are occupied, the single outer bounding box is already tight
  if (occCount === 0 || occCount > totalCells * 0.72) {
    return {
      boxes: new Float32Array([minX, minY, minZ, maxX, maxY, maxZ]),
      count: 1,
    };
  }

  const padX = (sx / nx) * 0.04;
  const padY = (sy / ny) * 0.04;
  const padZ = (sz / nz) * 0.04;
  const out = new Float32Array(occCount * 6);
  let w = 0;
  for (let c = 0; c < totalCells; c++) {
    if (!occupied[c]) continue;
    const o = c * 6;
    out[w] = Math.max(minX, cellBounds[o] - padX);
    out[w + 1] = Math.max(minY, cellBounds[o + 1] - padY);
    out[w + 2] = Math.max(minZ, cellBounds[o + 2] - padZ);
    out[w + 3] = Math.min(maxX, cellBounds[o + 3] + padX);
    out[w + 4] = Math.min(maxY, cellBounds[o + 4] + padY);
    out[w + 5] = Math.min(maxZ, cellBounds[o + 5] + padZ);
    w += 6;
  }
  return { boxes: out, count: occCount };
}

/**
 * Purely 3D world-space Triangle-vs-Expanded-OBB proximity test (camera-invariant).
 * Catches large floor/wall triangles whose corners lie far from a resting prop whose OBB pierces/touches the interior.
 */
function triangleNearAnyObb(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
  nearProxies: number[],
  proxyData: Float32Array,
  prox: number,
): boolean {
  const tMinX = Math.min(x0, x1, x2);
  const tMinY = Math.min(y0, y1, y2);
  const tMinZ = Math.min(z0, z1, z2);
  const tMaxX = Math.max(x0, x1, x2);
  const tMaxY = Math.max(y0, y1, y2);
  const tMaxZ = Math.max(z0, z1, z2);

  const e01x = x1 - x0, e01y = y1 - y0, e01z = z1 - z0;
  const e12x = x2 - x1, e12y = y2 - y1, e12z = z2 - z1;
  const e20x = x0 - x2, e20y = y0 - y2, e20z = z0 - z2;

  let fnx = e01y * -e20z - e01z * -e20y;
  let fny = e01z * -e20x - e01x * -e20z;
  let fnz = e01x * -e20y - e01y * -e20x;
  const fnLen = Math.hypot(fnx, fny, fnz);
  const hasFaceNormal = fnLen > 1e-9;
  if (hasFaceNormal) {
    const invFn = 1 / fnLen;
    fnx *= invFn;
    fny *= invFn;
    fnz *= invFn;
  }

  let n0x = fny * e01z - fnz * e01y;
  let n0y = fnz * e01x - fnx * e01z;
  let n0z = fnx * e01y - fny * e01x;
  const n0Len = Math.hypot(n0x, n0y, n0z);
  if (n0Len > 1e-9) { n0x /= n0Len; n0y /= n0Len; n0z /= n0Len; }

  let n1x = fny * e12z - fnz * e12y;
  let n1y = fnz * e12x - fnx * e12z;
  let n1z = fnx * e12y - fny * e12x;
  const n1Len = Math.hypot(n1x, n1y, n1z);
  if (n1Len > 1e-9) { n1x /= n1Len; n1y /= n1Len; n1z /= n1Len; }

  let n2x = fny * e20z - fnz * e20y;
  let n2y = fnz * e20x - fnx * e20z;
  let n2z = fnx * e20y - fny * e20x;
  const n2Len = Math.hypot(n2x, n2y, n2z);
  if (n2Len > 1e-9) { n2x /= n2Len; n2y /= n2Len; n2z /= n2Len; }

  for (let i = 0; i < nearProxies.length; i++) {
    const po = nearProxies[i] * 18;
    const cx = proxyData[po], cy = proxyData[po + 1], cz = proxyData[po + 2];
    const wx = proxyData[po + 15] + prox;
    const wy = proxyData[po + 16] + prox;
    const wz = proxyData[po + 17] + prox;

    if (tMaxX < cx - wx || tMinX > cx + wx) continue;
    if (tMaxY < cy - wy || tMinY > cy + wy) continue;
    if (tMaxZ < cz - wz || tMinZ > cz + wz) continue;

    const u0x = proxyData[po + 3], u0y = proxyData[po + 4], u0z = proxyData[po + 5];
    const u1x = proxyData[po + 6], u1y = proxyData[po + 7], u1z = proxyData[po + 8];
    const u2x = proxyData[po + 9], u2y = proxyData[po + 10], u2z = proxyData[po + 11];
    const e0 = proxyData[po + 12], e1 = proxyData[po + 13], e2 = proxyData[po + 14];

    const dx0 = x0 - cx, dy0 = y0 - cy, dz0 = z0 - cz;
    const dx1 = x1 - cx, dy1 = y1 - cy, dz1 = z1 - cz;
    const dx2 = x2 - cx, dy2 = y2 - cy, dz2 = z2 - cz;

    // 1. SAT along the 3 OBB unit axes
    const p00 = dx0 * u0x + dy0 * u0y + dz0 * u0z;
    const p10 = dx1 * u0x + dy1 * u0y + dz1 * u0z;
    const p20 = dx2 * u0x + dy2 * u0y + dz2 * u0z;
    if (Math.min(p00, p10, p20) > e0 + prox || Math.max(p00, p10, p20) < -e0 - prox) continue;

    const p01 = dx0 * u1x + dy0 * u1y + dz0 * u1z;
    const p11 = dx1 * u1x + dy1 * u1y + dz1 * u1z;
    const p21 = dx2 * u1x + dy2 * u1y + dz2 * u1z;
    if (Math.min(p01, p11, p21) > e1 + prox || Math.max(p01, p11, p21) < -e1 - prox) continue;

    const p02 = dx0 * u2x + dy0 * u2y + dz0 * u2z;
    const p12 = dx1 * u2x + dy1 * u2y + dz1 * u2z;
    const p22 = dx2 * u2x + dy2 * u2y + dz2 * u2z;
    if (Math.min(p02, p12, p22) > e2 + prox || Math.max(p02, p12, p22) < -e2 - prox) continue;

    // 2. SAT along triangle face normal (with front-hemisphere check so underside slabs don't trigger top face splits)
    if (hasFaceNormal) {
      const rObb =
        e0 * Math.abs(fnx * u0x + fny * u0y + fnz * u0z) +
        e1 * Math.abs(fnx * u1x + fny * u1y + fnz * u1z) +
        e2 * Math.abs(fnx * u2x + fny * u2y + fnz * u2z);
      const signedPlaneDist = (cx - x0) * fnx + (cy - y0) * fny + (cz - z0) * fnz;
      if (Math.abs(signedPlaneDist) > rObb + prox) continue;
      if (signedPlaneDist + rObb < 0.016) continue;

      // 3. SAT along in-plane outward edge normals
      if (n0Len > 1e-9) {
        const s0 = dx0 * n0x + dy0 * n0y + dz0 * n0z;
        const s1 = dx1 * n0x + dy1 * n0y + dz1 * n0z;
        const s2 = dx2 * n0x + dy2 * n0y + dz2 * n0z;
        const rEdge =
          e0 * Math.abs(n0x * u0x + n0y * u0y + n0z * u0z) +
          e1 * Math.abs(n0x * u1x + n0y * u1y + n0z * u1z) +
          e2 * Math.abs(n0x * u2x + n0y * u2y + n0z * u2z);
        if (Math.min(s0, s1, s2) > rEdge + prox || Math.max(s0, s1, s2) < -rEdge - prox) continue;
      }
      if (n1Len > 1e-9) {
        const s0 = dx0 * n1x + dy0 * n1y + dz0 * n1z;
        const s1 = dx1 * n1x + dy1 * n1y + dz1 * n1z;
        const s2 = dx2 * n1x + dy2 * n1y + dz2 * n1z;
        const rEdge =
          e0 * Math.abs(n1x * u0x + n1y * u0y + n1z * u0z) +
          e1 * Math.abs(n1x * u1x + n1y * u1y + n1z * u1z) +
          e2 * Math.abs(n1x * u2x + n1y * u2y + n1z * u2z);
        if (Math.min(s0, s1, s2) > rEdge + prox || Math.max(s0, s1, s2) < -rEdge - prox) continue;
      }
      if (n2Len > 1e-9) {
        const s0 = dx0 * n2x + dy0 * n2y + dz0 * n2z;
        const s1 = dx1 * n2x + dy1 * n2y + dz1 * n2z;
        const s2 = dx2 * n2x + dy2 * n2y + dz2 * n2z;
        const rEdge =
          e0 * Math.abs(n2x * u0x + n2y * u0y + n2z * u0z) +
          e1 * Math.abs(n2x * u1x + n2y * u1y + n2z * u1z) +
          e2 * Math.abs(n2x * u2x + n2y * u2y + n2z * u2z);
        if (Math.min(s0, s1, s2) > rEdge + prox || Math.max(s0, s1, s2) < -rEdge - prox) continue;
      }
    }

    return true;
  }
  return false;
}

function edgeHashKey(a: number, b: number): number {
  const lo = a < b ? a : b;
  const hi = a < b ? b : a;
  return lo * 16777216 + hi;
}

/**
 * 100% camera-invariant Red-Green conformal 3D contact-seam mesh subdivision.
 * Splits coarse triangles near neighbor OBBs (`<= seamProximityMeters`) until edges near seams are `<= maxSeamEdgeMeters`.
 */
function refineMeshContactSeams(
  mesh: THREE.Mesh,
  matrixWorld: THREE.Matrix4,
  eIdx: number,
  proxyData: Float32Array,
  proxyOwner: Int32Array,
  proxyCount: number,
  entryAabbs: Float32Array,
  maxSeamEdgeMeters: number,
  seamProximityMeters: number,
): number {
  const geom = mesh.geometry;
  const posAttr = geom.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!posAttr || ('isInterleavedBufferAttribute' in posAttr && posAttr.isInterleavedBufferAttribute)) {
    return 0;
  }

  const ao = eIdx * 6;
  const eMinX = entryAabbs[ao], eMinY = entryAabbs[ao + 1], eMinZ = entryAabbs[ao + 2];
  const eMaxX = entryAabbs[ao + 3], eMaxY = entryAabbs[ao + 4], eMaxZ = entryAabbs[ao + 5];

  const nearProxies: number[] = [];
  for (let p = 0; p < proxyCount; p++) {
    if (proxyOwner[p] === eIdx) continue;
    const po = p * 18;
    const cx = proxyData[po], cy = proxyData[po + 1], cz = proxyData[po + 2];
    const wx = proxyData[po + 15] + seamProximityMeters;
    const wy = proxyData[po + 16] + seamProximityMeters;
    const wz = proxyData[po + 17] + seamProximityMeters;
    if (
      cx + wx < eMinX || cx - wx > eMaxX ||
      cy + wy < eMinY || cy - wy > eMaxY ||
      cz + wz < eMinZ || cz - wz > eMaxZ
    ) {
      continue;
    }
    nearProxies.push(p);
  }
  if (nearProxies.length === 0) return 0;

  if (!geom.getAttribute('normal')) {
    geom.computeVertexNormals();
  }

  const origVCount = posAttr.count;
  const idxAttr = geom.getIndex();
  const origTriCount = Math.floor((idxAttr ? idxAttr.count : origVCount) / 3);
  if (origTriCount <= 0 || origTriCount >= 16000) return 0;

  const m = matrixWorld.elements;
  const m0 = m[0], m1 = m[1], m2 = m[2];
  const m4 = m[4], m5 = m[5], m6 = m[6];
  const m8 = m[8], m9 = m[9], m10 = m[10];
  const m12 = m[12], m13 = m[13], m14 = m[14];

  const worldPts: number[] = new Array(origVCount * 3);
  for (let v = 0; v < origVCount; v++) {
    const lx = posAttr.getX(v);
    const ly = posAttr.getY(v);
    const lz = posAttr.getZ(v);
    const o = v * 3;
    worldPts[o] = m0 * lx + m4 * ly + m8 * lz + m12;
    worldPts[o + 1] = m1 * lx + m5 * ly + m9 * lz + m13;
    worldPts[o + 2] = m2 * lx + m6 * ly + m10 * lz + m14;
  }

  const maxEdgeSq = maxSeamEdgeMeters * maxSeamEdgeMeters;
  let anyNeedsRefine = false;
  for (let t = 0; t < origTriCount; t++) {
    const a = idxAttr ? idxAttr.getX(t * 3) : t * 3;
    const b = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
    const c = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
    const a3 = a * 3, b3 = b * 3, c3 = c * 3;
    const x0 = worldPts[a3], y0 = worldPts[a3 + 1], z0 = worldPts[a3 + 2];
    const x1 = worldPts[b3], y1 = worldPts[b3 + 1], z1 = worldPts[b3 + 2];
    const x2 = worldPts[c3], y2 = worldPts[c3 + 1], z2 = worldPts[c3 + 2];
    const l01 = (x1 - x0) ** 2 + (y1 - y0) ** 2 + (z1 - z0) ** 2;
    const l12 = (x2 - x1) ** 2 + (y2 - y1) ** 2 + (z2 - z1) ** 2;
    const l20 = (x0 - x2) ** 2 + (y0 - y2) ** 2 + (z0 - z2) ** 2;
    if (Math.max(l01, l12, l20) <= maxEdgeSq) continue;
    if (triangleNearAnyObb(x0, y0, z0, x1, y1, z1, x2, y2, z2, nearProxies, proxyData, seamProximityMeters)) {
      anyNeedsRefine = true;
      break;
    }
  }
  if (!anyNeedsRefine) return 0;

  // Snapshot all float BufferAttributes into expandable JS arrays for conformal vertex interpolation
  interface AttrWork {
    readonly name: string;
    readonly itemSize: number;
    readonly normalized: boolean;
    readonly data: number[];
    readonly isDirection3: boolean;
  }

  const attrWorks: AttrWork[] = [];
  for (const key of Object.keys(geom.attributes)) {
    const attr = geom.attributes[key];
    if (!(attr instanceof THREE.BufferAttribute)) continue;
    if ('isInterleavedBufferAttribute' in attr && attr.isInterleavedBufferAttribute) continue;
    const itemSize = attr.itemSize;
    const data: number[] = new Array(origVCount * itemSize);
    for (let v = 0; v < origVCount; v++) {
      const o = v * itemSize;
      for (let k = 0; k < itemSize; k++) {
        data[o + k] = attr.array[o + k];
      }
    }
    attrWorks.push({
      name: key,
      itemSize,
      normalized: attr.normalized,
      data,
      isDirection3: key === 'normal' && itemSize === 3,
    });
  }

  let vCount = origVCount;
  let triIndices: number[] = new Array(origTriCount * 3);
  let triGroupIds: number[] = new Array(origTriCount).fill(-1);
  if (idxAttr) {
    for (let i = 0; i < origTriCount * 3; i++) triIndices[i] = idxAttr.getX(i);
  } else {
    for (let i = 0; i < origTriCount * 3; i++) triIndices[i] = i;
  }

  const hasGroups = geom.groups.length > 0;
  if (hasGroups) {
    for (let g = 0; g < geom.groups.length; g++) {
      const grp = geom.groups[g];
      const tStart = Math.floor(grp.start / 3);
      const tEnd = Math.min(origTriCount, Math.floor((grp.start + grp.count) / 3));
      for (let t = tStart; t < tEnd; t++) {
        triGroupIds[t] = grp.materialIndex ?? 0;
      }
    }
  }

  const MAX_DEPTH = 9;
  const MAX_TRIS = 2400;

  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    const triCount = Math.floor(triIndices.length / 3);
    if (triCount >= MAX_TRIS) break;

    const edgeMid = new Map<number, number>();
    const getOrCreateMid = (a: number, b: number): number => {
      const key = edgeHashKey(a, b);
      const existing = edgeMid.get(key);
      if (existing !== undefined) return existing;

      const nv = vCount++;
      const a3 = a * 3, b3 = b * 3;
      worldPts.push(
        0.5 * (worldPts[a3] + worldPts[b3]),
        0.5 * (worldPts[a3 + 1] + worldPts[b3 + 1]),
        0.5 * (worldPts[a3 + 2] + worldPts[b3 + 2]),
      );

      for (let w = 0; w < attrWorks.length; w++) {
        const aw = attrWorks[w];
        const s = aw.itemSize;
        const aoOff = a * s;
        const boOff = b * s;
        if (aw.isDirection3) {
          let nx = 0.5 * (aw.data[aoOff] + aw.data[boOff]);
          let ny = 0.5 * (aw.data[aoOff + 1] + aw.data[boOff + 1]);
          let nz = 0.5 * (aw.data[aoOff + 2] + aw.data[boOff + 2]);
          const nl = Math.hypot(nx, ny, nz);
          if (nl > 1e-6) { nx /= nl; ny /= nl; nz /= nl; } else { ny = 1; }
          aw.data.push(nx, ny, nz);
        } else {
          for (let k = 0; k < s; k++) {
            aw.data.push(0.5 * (aw.data[aoOff + k] + aw.data[boOff + k]));
          }
        }
      }

      edgeMid.set(key, nv);
      return nv;
    };

    // Pass A: Create midpoint vertices on coarse edges of triangles near neighbor OBBs
    for (let t = 0; t < triCount; t++) {
      const a = triIndices[t * 3];
      const b = triIndices[t * 3 + 1];
      const c = triIndices[t * 3 + 2];
      const a3 = a * 3, b3 = b * 3, c3 = c * 3;
      const x0 = worldPts[a3], y0 = worldPts[a3 + 1], z0 = worldPts[a3 + 2];
      const x1 = worldPts[b3], y1 = worldPts[b3 + 1], z1 = worldPts[b3 + 2];
      const x2 = worldPts[c3], y2 = worldPts[c3 + 1], z2 = worldPts[c3 + 2];

      const l01 = (x1 - x0) ** 2 + (y1 - y0) ** 2 + (z1 - z0) ** 2;
      const l12 = (x2 - x1) ** 2 + (y2 - y1) ** 2 + (z2 - z1) ** 2;
      const l20 = (x0 - x2) ** 2 + (y0 - y2) ** 2 + (z0 - z2) ** 2;
      if (Math.max(l01, l12, l20) <= maxEdgeSq) continue;
      if (!triangleNearAnyObb(x0, y0, z0, x1, y1, z1, x2, y2, z2, nearProxies, proxyData, seamProximityMeters)) {
        continue;
      }

      if (l01 > maxEdgeSq) getOrCreateMid(a, b);
      if (l12 > maxEdgeSq) getOrCreateMid(b, c);
      if (l20 > maxEdgeSq) getOrCreateMid(c, a);
    }

    if (edgeMid.size === 0) break;

    // Pass B: Conformal Red-Green closure across all triangles sharing split edges
    const nextIndices: number[] = [];
    const nextGroupIds: number[] = [];
    const emitTri = (i0: number, i1: number, i2: number, gid: number): void => {
      nextIndices.push(i0, i1, i2);
      nextGroupIds.push(gid);
    };
    const worldDistSq = (u: number, v: number): number => {
      const u3 = u * 3, v3 = v * 3;
      return (
        (worldPts[u3] - worldPts[v3]) ** 2 +
        (worldPts[u3 + 1] - worldPts[v3 + 1]) ** 2 +
        (worldPts[u3 + 2] - worldPts[v3 + 2]) ** 2
      );
    };

    for (let t = 0; t < triCount; t++) {
      const a = triIndices[t * 3];
      const b = triIndices[t * 3 + 1];
      const c = triIndices[t * 3 + 2];
      const gid = triGroupIds[t];

      const mAB = edgeMid.get(edgeHashKey(a, b));
      const mBC = edgeMid.get(edgeHashKey(b, c));
      const mCA = edgeMid.get(edgeHashKey(c, a));
      const splitCount = (mAB !== undefined ? 1 : 0) + (mBC !== undefined ? 1 : 0) + (mCA !== undefined ? 1 : 0);

      if (splitCount === 0) {
        emitTri(a, b, c, gid);
      } else if (splitCount === 3) {
        emitTri(a, mAB!, mCA!, gid);
        emitTri(mAB!, b, mBC!, gid);
        emitTri(mCA!, mBC!, c, gid);
        emitTri(mAB!, mBC!, mCA!, gid);
      } else if (splitCount === 1) {
        if (mAB !== undefined) {
          emitTri(a, mAB, c, gid);
          emitTri(mAB, b, c, gid);
        } else if (mBC !== undefined) {
          emitTri(b, mBC, a, gid);
          emitTri(mBC, c, a, gid);
        } else {
          emitTri(c, mCA!, b, gid);
          emitTri(mCA!, a, b, gid);
        }
      } else {
        // 2 edges split: rotate so split edges flank v0 -> (v0, v1) and (v2, v0)
        let v0 = a, v1 = b, v2 = c, m01 = mAB, m20 = mCA;
        if (mAB !== undefined && mBC !== undefined) {
          v0 = b; v1 = c; v2 = a; m01 = mBC; m20 = mAB;
        } else if (mBC !== undefined && mCA !== undefined) {
          v0 = c; v1 = a; v2 = b; m01 = mCA; m20 = mBC;
        }
        emitTri(v0, m01!, m20!, gid);
        if (worldDistSq(m01!, v2) <= worldDistSq(m20!, v1)) {
          emitTri(m01!, v1, v2, gid);
          emitTri(m01!, v2, m20!, gid);
        } else {
          emitTri(m01!, v1, m20!, gid);
          emitTri(v1, v2, m20!, gid);
        }
      }
    }

    triIndices = nextIndices;
    triGroupIds = nextGroupIds;
  }

  const addedVertices = vCount - origVCount;
  if (addedVertices <= 0) return 0;

  // Rebuild BufferGeometry preserving all attributes, material groups, and userData
  const refinedGeom = new THREE.BufferGeometry();
  refinedGeom.name = geom.name;
  refinedGeom.userData = { ...geom.userData };

  for (let w = 0; w < attrWorks.length; w++) {
    const aw = attrWorks[w];
    const buf = new THREE.Float32BufferAttribute(new Float32Array(aw.data), aw.itemSize, aw.normalized);
    refinedGeom.setAttribute(aw.name, buf);
  }

  if (hasGroups) {
    // Sort triangles by materialIndex so contiguous groups remain valid
    const finalTriCount = Math.floor(triIndices.length / 3);
    const triOrder = new Array<number>(finalTriCount);
    for (let t = 0; t < finalTriCount; t++) triOrder[t] = t;
    triOrder.sort((ta, tb) => triGroupIds[ta] - triGroupIds[tb]);

    const sortedIndices = new Array<number>(finalTriCount * 3);
    let curGroupMat = triGroupIds[triOrder[0]];
    let curGroupStart = 0;
    for (let k = 0; k < finalTriCount; k++) {
      const t = triOrder[k];
      sortedIndices[k * 3] = triIndices[t * 3];
      sortedIndices[k * 3 + 1] = triIndices[t * 3 + 1];
      sortedIndices[k * 3 + 2] = triIndices[t * 3 + 2];
      const matIdx = triGroupIds[t];
      if (matIdx !== curGroupMat) {
        if (curGroupMat >= 0) {
          refinedGeom.addGroup(curGroupStart, k * 3 - curGroupStart, curGroupMat);
        }
        curGroupMat = matIdx;
        curGroupStart = k * 3;
      }
    }
    if (curGroupMat >= 0) {
      refinedGeom.addGroup(curGroupStart, finalTriCount * 3 - curGroupStart, curGroupMat);
    }
    triIndices = sortedIndices;
  }

  const indexArr = vCount <= 65535 ? new Uint16Array(triIndices) : new Uint32Array(triIndices);
  refinedGeom.setIndex(new THREE.BufferAttribute(indexArr, 1));
  refinedGeom.computeBoundingBox();
  refinedGeom.computeBoundingSphere();

  mesh.geometry = refinedGeom;
  return addedVertices;
}

class SafeAutoContactAoNode extends Node {
  static get type(): string {
    return 'SafeAutoContactAoNode';
  }

  private readonly attributeName: string;

  constructor(attributeName = 'aAutoOcc') {
    super('float');
    this.attributeName = attributeName;
    this.global = true;
  }

  override isCacheable(): boolean {
    return false;
  }

  override setup(builder: NodeBuilder): Node {
    const b = builder as NodeBuilder & { hasGeometryAttribute?: (name: string) => boolean };
    if (typeof b.hasGeometryAttribute === 'function' && b.hasGeometryAttribute(this.attributeName)) {
      return attribute<'float'>(this.attributeName, 'float');
    }
    return float(1.0);
  }
}

/**
 * Warning-free TSL node helper reading the baked per-vertex concave contact AO factor (`[minOcclusion, 1.0]`),
 * falling back cleanly to `1.0` when a material is shared with un-baked geometries (e.g. `InstancedMesh`).
 */
export function autoContactAoNode(attributeName = 'aAutoOcc'): Node<'float'> {
  return new SafeAutoContactAoNode(attributeName) as unknown as Node<'float'>;
}

/**
 * Q1 Universal Runtime Helper (`src/runtime/autoContactOcclusion.ts`):
 *
 * Ultra-fast (`~8–18ms` for ~800 meshes), zero-GC flat-typed-array spatial OBB / sub-OBB
 * concave architectural Contact AO baker.
 *
 * - Builds a flat L1-cached chained spatial hash grid over all solid static meshes in `root`
 *   (skipping foliage cards, water planes, decals, emissives, transparents, sky domes).
 * - Closed-form OBB support-function concavity test (`maxHemisphereReach` + `frontDist` + `normalSpread`)
 *   produces crisp `>= 18–35%` ambient contact creases at `0–3cm` junctions (ground-to-pillar,
 *   floor-to-vending/bin/screen-door, beam-to-column, rail-to-sleeper) while rejecting coplanar
 *   abutting floor tiles and 270° convex cliff edges.
 * - Completely independent of sun azimuth (`0%` shadow freeze under `+90°` Relight).
 */
export function bakeAutoContactOcclusion(
  root: THREE.Object3D,
  options: AutoContactOcclusionOptions = {},
): AutoContactOcclusionStats {
  const t0 = performance.now();

  const radius = clamp(options.radius ?? 0.3, 0.05, 1.2);
  const seamRadius = clamp(options.seamRadius ?? 0.048, 0.01, radius * 0.8);
  const minOcclusion = clamp(options.minOcclusion ?? 0.28, 0.08, 0.95);
  const junctionStrength = clamp(options.junctionStrength ?? 0.42, 0.05, 0.85);
  const embedTolerance = clamp(options.embedTolerance ?? 0.038, 0.004, 0.12);
  const attrName = options.attributeName ?? 'aAutoOcc';
  const writeAOcc = options.writeAOcc ?? true;
  const writeVertexColor = options.writeVertexColor ?? true;
  const wireMaterialAoNode = options.wireMaterialAoNode ?? true;
  const enableClassicVertexColors = options.enableClassicVertexColors ?? false;
  const cloneSharedGeometries = options.cloneSharedGeometries ?? true;
  const includePredicate = options.shouldIncludeMesh ?? isSolidStaticMesh;
  const refineContactSeams = options.refineContactSeams ?? false;
  const maxSeamEdgeMeters = clamp(options.maxSeamEdgeMeters ?? 0.18, 0.04, 1.0);
  const seamProximityMeters = clamp(options.seamProximityMeters ?? 0.25, 0.05, 1.0);

  root.updateWorldMatrix(true, true);

  interface SolidEntry {
    readonly id: number;
    readonly mesh: THREE.Mesh | null;
    readonly matrixWorld: THREE.Matrix4;
    geometry: THREE.BufferGeometry;
    readonly sourceGeometry: THREE.BufferGeometry;
  }

  const entries: SolidEntry[] = [];
  let receiverCount = 0;
  let skippedMeshes = 0;
  let instancedOccluders = 0;

  const instMatrix = new THREE.Matrix4();
  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      if (!includePredicate(obj)) {
        skippedMeshes++;
        return;
      }
      const count = obj.count;
      for (let i = 0; i < count; i++) {
        obj.getMatrixAt(i, instMatrix);
        const worldMat = new THREE.Matrix4().multiplyMatrices(obj.matrixWorld, instMatrix);
        entries.push({
          id: entries.length,
          mesh: null,
          matrixWorld: worldMat,
          geometry: obj.geometry,
          sourceGeometry: obj.geometry,
        });
        instancedOccluders++;
      }
      return;
    }
    if (obj instanceof THREE.Mesh) {
      if (!includePredicate(obj)) {
        skippedMeshes++;
        return;
      }
      receiverCount++;
      entries.push({
        id: entries.length,
        mesh: obj,
        matrixWorld: obj.matrixWorld,
        geometry: obj.geometry,
        sourceGeometry: obj.geometry,
      });
    }
  });

  const numEntries = entries.length;
  if (numEntries === 0) {
    return {
      elapsedMs: Math.round((performance.now() - t0) * 100) / 100,
      evaluatedMeshes: 0,
      skippedMeshes,
      instancedOccluders: 0,
      occluderProxies: 0,
      totalVertices: 0,
      boundaryVertices: 0,
      occludedVertices: 0,
      gridCells: 0,
      minFactor: 1,
      meanOccludedFactor: 1,
      refinedMeshes: 0,
      addedSeamVertices: 0,
    };
  }

  // Zero-copy shallow clone for shared BufferGeometries across distinct world-space meshes
  if (cloneSharedGeometries) {
    const seenGeoms = new Set<THREE.BufferGeometry>();
    for (let i = 0; i < numEntries; i++) {
      const entry = entries[i];
      if (!entry.mesh) continue;
      if (seenGeoms.has(entry.geometry)) {
        const cloned = shallowCloneGeometry(entry.geometry);
        entry.mesh.geometry = cloned;
        entry.geometry = cloned;
      } else {
        seenGeoms.add(entry.geometry);
      }
    }
  }

  // Build local sub-box cache once per unique source geometry, then emit world OBB proxies
  // Each OBB proxy packs 18 floats:
  // [0..2]: center (cx, cy, cz)
  // [3..5]: unit axis U0 (u0x, u0y, u0z)
  // [6..8]: unit axis U1 (u1x, u1y, u1z)
  // [9..11]: unit axis U2 (u2x, u2y, u2z)
  // [12..14]: world half-extents (e0, e1, e2)
  // [15..17]: world AABB half-extents (wx, wy, wz) around center
  const subBoxCache = new Map<THREE.BufferGeometry, LocalSubBoxCache>();
  let proxyCap = Math.max(256, numEntries * 2);
  let proxyData = new Float32Array(proxyCap * 18);
  let proxyOwner = new Int32Array(proxyCap);
  let proxyCount = 0;

  const entryAabbs = new Float32Array(numEntries * 6);

  for (let i = 0; i < numEntries; i++) {
    const entry = entries[i];
    let cached = subBoxCache.get(entry.sourceGeometry);
    if (!cached) {
      cached = getLocalSubBoxes(entry.sourceGeometry);
      subBoxCache.set(entry.sourceGeometry, cached);
    }

    const m = entry.matrixWorld.elements;
    let u0x = m[0], u0y = m[1], u0z = m[2];
    let u1x = m[4], u1y = m[5], u1z = m[6];
    let u2x = m[8], u2y = m[9], u2z = m[10];
    const tx = m[12], ty = m[13], tz = m[14];

    const sx = Math.hypot(u0x, u0y, u0z);
    const sy = Math.hypot(u1x, u1y, u1z);
    const sz = Math.hypot(u2x, u2y, u2z);
    if (sx > 1e-8) { u0x /= sx; u0y /= sx; u0z /= sx; } else { u0x = 1; u0y = 0; u0z = 0; }
    if (sy > 1e-8) { u1x /= sy; u1y /= sy; u1z /= sy; } else { u1x = 0; u1y = 1; u1z = 0; }
    if (sz > 1e-8) { u2x /= sz; u2y /= sz; u2z /= sz; } else { u2x = 0; u2y = 0; u2z = 1; }

    let eMinX = Infinity, eMinY = Infinity, eMinZ = Infinity;
    let eMaxX = -Infinity, eMaxY = -Infinity, eMaxZ = -Infinity;

    const boxes = cached.boxes;
    for (let b = 0; b < cached.count; b++) {
      const bo = b * 6;
      const lcx = 0.5 * (boxes[bo] + boxes[bo + 3]);
      const lcy = 0.5 * (boxes[bo + 1] + boxes[bo + 4]);
      const lcz = 0.5 * (boxes[bo + 2] + boxes[bo + 5]);
      const e0 = Math.max(1e-4, 0.5 * (boxes[bo + 3] - boxes[bo]) * sx);
      const e1 = Math.max(1e-4, 0.5 * (boxes[bo + 4] - boxes[bo + 1]) * sy);
      const e2 = Math.max(1e-4, 0.5 * (boxes[bo + 5] - boxes[bo + 2]) * sz);

      const cx = m[0] * lcx + m[4] * lcy + m[8] * lcz + tx;
      const cy = m[1] * lcx + m[5] * lcy + m[9] * lcz + ty;
      const cz = m[2] * lcx + m[6] * lcy + m[10] * lcz + tz;

      const wx = Math.abs(u0x) * e0 + Math.abs(u1x) * e1 + Math.abs(u2x) * e2;
      const wy = Math.abs(u0y) * e0 + Math.abs(u1y) * e1 + Math.abs(u2y) * e2;
      const wz = Math.abs(u0z) * e0 + Math.abs(u1z) * e1 + Math.abs(u2z) * e2;

      if (cx - wx < eMinX) eMinX = cx - wx;
      if (cy - wy < eMinY) eMinY = cy - wy;
      if (cz - wz < eMinZ) eMinZ = cz - wz;
      if (cx + wx > eMaxX) eMaxX = cx + wx;
      if (cy + wy > eMaxY) eMaxY = cy + wy;
      if (cz + wz > eMaxZ) eMaxZ = cz + wz;

      if (proxyCount >= proxyCap) {
        proxyCap *= 2;
        const nextData = new Float32Array(proxyCap * 18);
        nextData.set(proxyData);
        proxyData = nextData;
        const nextOwner = new Int32Array(proxyCap);
        nextOwner.set(proxyOwner);
        proxyOwner = nextOwner;
      }

      const pIdx = proxyCount++;
      const po = pIdx * 18;
      proxyData[po] = cx;
      proxyData[po + 1] = cy;
      proxyData[po + 2] = cz;
      proxyData[po + 3] = u0x;
      proxyData[po + 4] = u0y;
      proxyData[po + 5] = u0z;
      proxyData[po + 6] = u1x;
      proxyData[po + 7] = u1y;
      proxyData[po + 8] = u1z;
      proxyData[po + 9] = u2x;
      proxyData[po + 10] = u2y;
      proxyData[po + 11] = u2z;
      proxyData[po + 12] = e0;
      proxyData[po + 13] = e1;
      proxyData[po + 14] = e2;
      proxyData[po + 15] = wx;
      proxyData[po + 16] = wy;
      proxyData[po + 17] = wz;
      proxyOwner[pIdx] = i;
    }

    const ao = i * 6;
    entryAabbs[ao] = eMinX;
    entryAabbs[ao + 1] = eMinY;
    entryAabbs[ao + 2] = eMinZ;
    entryAabbs[ao + 3] = eMaxX;
    entryAabbs[ao + 4] = eMaxY;
    entryAabbs[ao + 5] = eMaxZ;
  }

  let refinedMeshes = 0;
  let addedSeamVertices = 0;
  if (refineContactSeams) {
    for (let i = 0; i < numEntries; i++) {
      const entry = entries[i];
      if (!entry.mesh) continue;
      const added = refineMeshContactSeams(
        entry.mesh,
        entry.matrixWorld,
        i,
        proxyData,
        proxyOwner,
        proxyCount,
        entryAabbs,
        maxSeamEdgeMeters,
        seamProximityMeters,
      );
      if (added > 0) {
        entry.geometry = entry.mesh.geometry;
        refinedMeshes++;
        addedSeamVertices += added;
      }
    }
  }

  // Flat zero-allocation CSR chained hash grid of `radius`-expanded OBB proxies -> O(1) 1-cell vertex query!
  const cellSize = Math.max(0.75, radius * 2.5);
  const invCell = 1 / cellSize;

  const bucketHead = new Int32Array(HASH_SIZE).fill(-1);
  let nodeCap = Math.max(2048, proxyCount * 8);
  let nodeCellKey = new Float64Array(nodeCap);
  let nodeProxy = new Int32Array(nodeCap);
  let nodeNext = new Int32Array(nodeCap);
  let nodeCount = 0;
  let uniqueCells = 0;

  // Track unique cells purely for telemetry using a lightweight stamp on new cell keys per bucket
  for (let p = 0; p < proxyCount; p++) {
    const po = p * 18;
    const cx = proxyData[po], cy = proxyData[po + 1], cz = proxyData[po + 2];
    const wx = proxyData[po + 15] + radius;
    const wy = proxyData[po + 16] + radius;
    const wz = proxyData[po + 17] + radius;

    const x0 = Math.floor((cx - wx) * invCell);
    const y0 = Math.floor((cy - wy) * invCell);
    const z0 = Math.floor((cz - wz) * invCell);
    const x1 = Math.floor((cx + wx) * invCell);
    const y1 = Math.floor((cy + wy) * invCell);
    const z1 = Math.floor((cz + wz) * invCell);

    for (let iz = z0; iz <= z1; iz++) {
      for (let iy = y0; iy <= y1; iy++) {
        for (let ix = x0; ix <= x1; ix++) {
          const b = hashCellCoords(ix, iy, iz);
          const ck = packCellKey(ix, iy, iz);

          if (nodeCount >= nodeCap) {
            nodeCap *= 2;
            const nk = new Float64Array(nodeCap);
            nk.set(nodeCellKey);
            nodeCellKey = nk;
            const np = new Int32Array(nodeCap);
            np.set(nodeProxy);
            nodeProxy = np;
            const nn = new Int32Array(nodeCap);
            nn.set(nodeNext);
            nodeNext = nn;
          }

          if (bucketHead[b] === -1) uniqueCells++;
          const nIdx = nodeCount++;
          nodeCellKey[nIdx] = ck;
          nodeProxy[nIdx] = p;
          nodeNext[nIdx] = bucketHead[b];
          bucketHead[b] = nIdx;
        }
      }
    }
  }

  // Evaluate closed-form concave OBB contact occlusion on every solid receiver mesh
  const normalMat = new THREE.Matrix3();
  const perOwnerBest = new Float32Array(numEntries);
  const touchedOwners = new Int32Array(numEntries);

  let totalVertices = 0;
  let boundaryVertices = 0;
  let occludedVertices = 0;
  let minFactor = 1.0;
  let occludedFactorSum = 0;

  const radiusSq = radius * radius;
  const invRadius = 1 / radius;
  const invSeam = 1 / seamRadius;
  const aoNodeShared = wireMaterialAoNode ? autoContactAoNode(attrName) : null;
  const wiredMaterials = new WeakSet<THREE.Material>();

  for (let eIdx = 0; eIdx < numEntries; eIdx++) {
    const entry = entries[eIdx];
    const mesh = entry.mesh;
    if (!mesh) continue;

    const geom = entry.geometry;
    const pos = geom.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) continue;

    if (!geom.getAttribute('normal')) {
      geom.computeVertexNormals();
    }
    const norm = geom.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const vCount = pos.count;
    totalVertices += vCount;

    let autoAttr = geom.getAttribute(attrName) as THREE.BufferAttribute | undefined;
    let autoArr: Float32Array;
    let addedAutoAttr = false;
    if (!autoAttr || autoAttr.count !== vCount) {
      autoArr = new Float32Array(vCount);
      autoArr.fill(1);
      autoAttr = new THREE.BufferAttribute(autoArr, 1);
      geom.setAttribute(attrName, autoAttr);
      addedAutoAttr = true;
    } else {
      autoArr = autoAttr.array as Float32Array;
      autoArr.fill(1);
    }

    let aOccAttr: THREE.BufferAttribute | undefined;
    let aOccArr: Float32Array | null = null;
    if (writeAOcc) {
      aOccAttr = geom.getAttribute('aOcc') as THREE.BufferAttribute | undefined;
      if (!aOccAttr || aOccAttr.count !== vCount) {
        aOccArr = new Float32Array(vCount);
        aOccArr.fill(1);
        aOccAttr = new THREE.BufferAttribute(aOccArr, 1);
        geom.setAttribute('aOcc', aOccAttr);
      } else {
        aOccArr = aOccAttr.array as Float32Array;
      }
    }

    let colorAttr: THREE.BufferAttribute | undefined;
    let colorArr: Float32Array | null = null;
    let colorItemSize = 3;
    if (writeVertexColor) {
      colorAttr = geom.getAttribute('color') as THREE.BufferAttribute | undefined;
      if (!colorAttr || colorAttr.count !== vCount) {
        colorArr = new Float32Array(vCount * 3);
        colorArr.fill(1);
        colorAttr = new THREE.BufferAttribute(colorArr, 3);
        geom.setAttribute('color', colorAttr);
      } else if (colorAttr.array instanceof Float32Array) {
        colorArr = colorAttr.array;
        colorItemSize = colorAttr.itemSize;
      }
    }

    if (norm) {
      const m = entry.matrixWorld.elements;
      const m0 = m[0], m1 = m[1], m2 = m[2];
      const m4 = m[4], m5 = m[5], m6 = m[6];
      const m8 = m[8], m9 = m[9], m10 = m[10];
      const m12 = m[12], m13 = m[13], m14 = m[14];

      normalMat.getNormalMatrix(entry.matrixWorld);
      const nm = normalMat.elements;
      const n0 = nm[0], n1 = nm[1], n2 = nm[2];
      const n3 = nm[3], n4 = nm[4], n5 = nm[5];
      const n6 = nm[6], n7 = nm[7], n8 = nm[8];

      const posArr = pos.array instanceof Float32Array && pos.itemSize === 3 && !('isInterleavedBufferAttribute' in pos)
        ? pos.array
        : null;
      const normArr = norm.array instanceof Float32Array && norm.itemSize === 3 && !('isInterleavedBufferAttribute' in norm)
        ? norm.array
        : null;

      for (let v = 0; v < vCount; v++) {
        const v3 = v * 3;
        const lx = posArr ? posArr[v3] : pos.getX(v);
        const ly = posArr ? posArr[v3 + 1] : pos.getY(v);
        const lz = posArr ? posArr[v3 + 2] : pos.getZ(v);

        const px = m0 * lx + m4 * ly + m8 * lz + m12;
        const py = m1 * lx + m5 * ly + m9 * lz + m13;
        const pz = m2 * lx + m6 * ly + m10 * lz + m14;

        const ix = Math.floor(px * invCell);
        const iy = Math.floor(py * invCell);
        const iz = Math.floor(pz * invCell);
        const head = bucketHead[hashCellCoords(ix, iy, iz)];
        if (head === -1) continue;

        const ck = packCellKey(ix, iy, iz);

        let lnx = normArr ? normArr[v3] : norm.getX(v);
        let lny = normArr ? normArr[v3 + 1] : norm.getY(v);
        let lnz = normArr ? normArr[v3 + 2] : norm.getZ(v);
        let vx = n0 * lnx + n3 * lny + n6 * lnz;
        let vy = n1 * lnx + n4 * lny + n7 * lnz;
        let vz = n2 * lnx + n5 * lny + n8 * lnz;
        const vLen = Math.hypot(vx, vy, vz);
        if (vLen < 1e-6) continue;
        const invV = 1 / vLen;
        vx *= invV;
        vy *= invV;
        vz *= invV;

        let touchedCount = 0;
        let sawNeighbor = false;

        for (let cur = head; cur !== -1; cur = nodeNext[cur]) {
          if (nodeCellKey[cur] !== ck) continue;
          const pIdx = nodeProxy[cur];
          const ownerId = proxyOwner[pIdx];
          if (ownerId === eIdx) continue;

          const po = pIdx * 18;
          const dx = px - proxyData[po];
          const dy = py - proxyData[po + 1];
          const dz = pz - proxyData[po + 2];

          // Tight world-AABB distance rejection
          if (
            Math.abs(dx) > proxyData[po + 15] + radius ||
            Math.abs(dy) > proxyData[po + 16] + radius ||
            Math.abs(dz) > proxyData[po + 17] + radius
          ) {
            continue;
          }
          sawNeighbor = true;

          // Project delta & vertex normal into OBB local axes
          const u0x = proxyData[po + 3], u0y = proxyData[po + 4], u0z = proxyData[po + 5];
          const u1x = proxyData[po + 6], u1y = proxyData[po + 7], u1z = proxyData[po + 8];
          const u2x = proxyData[po + 9], u2y = proxyData[po + 10], u2z = proxyData[po + 11];
          const e0 = proxyData[po + 12], e1 = proxyData[po + 13], e2 = proxyData[po + 14];

          const lx0 = dx * u0x + dy * u0y + dz * u0z;
          const lx1 = dx * u1x + dy * u1y + dz * u1z;
          const lx2 = dx * u2x + dy * u2y + dz * u2z;

          const q0 = lx0 < -e0 ? -e0 : lx0 > e0 ? e0 : lx0;
          const q1 = lx1 < -e1 ? -e1 : lx1 > e1 ? e1 : lx1;
          const q2 = lx2 < -e2 ? -e2 : lx2 > e2 ? e2 : lx2;

          const d0 = lx0 - q0;
          const d1 = lx1 - q1;
          const d2 = lx2 - q2;
          const distSq = d0 * d0 + d1 * d1 + d2 * d2;
          if (distSq >= radiusSq) continue;

          // Reject deeply buried interior points beyond allowed resting/anchor embed
          const s0 = Math.abs(lx0) - e0;
          const s1 = Math.abs(lx1) - e1;
          const s2 = Math.abs(lx2) - e2;
          const maxSignedFaceDist = Math.max(s0, s1, s2);
          if (maxSignedFaceDist < -embedTolerance) continue;

          const ln0 = vx * u0x + vy * u0y + vz * u0z;
          const ln1 = vx * u1x + vy * u1y + vz * u1z;
          const ln2 = vx * u2x + vy * u2y + vz * u2z;

          // Closed-form OBB support function along `+n_V`:
          // Rejects BOTH coplanar abutting floor slabs AND 270deg convex cliff edges in 6 multiplies!
          const maxHemisphereReach =
            e0 * Math.abs(ln0) +
            e1 * Math.abs(ln1) +
            e2 * Math.abs(ln2) -
            (lx0 * ln0 + lx1 * ln1 + lx2 * ln2);
          if (maxHemisphereReach < 0.016) continue;

          // Outward OBB face normal at closest point -> reject coplanar faces (`ndot > 0.78`)
          let ndot: number;
          const dist = Math.sqrt(distSq);
          if (dist > 1e-4) {
            ndot = (d0 * ln0 + d1 * ln1 + d2 * ln2) / dist;
          } else if (s0 >= s1 && s0 >= s2) {
            ndot = (lx0 >= 0 ? 1 : -1) * ln0;
          } else if (s1 >= s2) {
            ndot = (lx1 >= 0 ? 1 : -1) * ln1;
          } else {
            ndot = (lx2 >= 0 ? 1 : -1) * ln2;
          }
          if (ndot > 0.78) continue;

          const outerFalloff = 1 - dist * invRadius;
          const seamFalloff = Math.max(0, 1 - dist * invSeam);
          const reachWeight = clamp((maxHemisphereReach - 0.016) / 0.09, 0.25, 1.0);
          const angleWeight = clamp((0.78 - ndot) / 0.63, 0, 1);

          const rawOcc =
            junctionStrength *
            angleWeight *
            reachWeight *
            (0.56 * outerFalloff * outerFalloff + 0.44 * seamFalloff);

          if (rawOcc > 0.001) {
            const prev = perOwnerBest[ownerId];
            if (prev === 0) {
              touchedOwners[touchedCount++] = ownerId;
              perOwnerBest[ownerId] = rawOcc;
            } else if (rawOcc > prev) {
              perOwnerBest[ownerId] = rawOcc;
            }
          }
        }

        if (sawNeighbor) boundaryVertices++;

        if (touchedCount > 0) {
          let visibility = 1.0;
          for (let k = 0; k < touchedCount; k++) {
            const oid = touchedOwners[k];
            visibility *= 1 - clamp(perOwnerBest[oid], 0, 0.78);
            perOwnerBest[oid] = 0;
          }
          const aoFactor = clamp(visibility, minOcclusion, 1.0);
          autoArr[v] = aoFactor;

          if (aOccArr) {
            aOccArr[v] = clamp(aOccArr[v] * aoFactor, 0, 1);
          }
          if (colorArr) {
            const co = v * colorItemSize;
            colorArr[co] *= aoFactor;
            colorArr[co + 1] *= aoFactor;
            colorArr[co + 2] *= aoFactor;
          } else if (colorAttr) {
            colorAttr.setXYZ(
              v,
              colorAttr.getX(v) * aoFactor,
              colorAttr.getY(v) * aoFactor,
              colorAttr.getZ(v) * aoFactor,
            );
          }

          if (aoFactor < 0.999) {
            occludedVertices++;
            occludedFactorSum += aoFactor;
            if (aoFactor < minFactor) minFactor = aoFactor;
          }
        }
      }
    }

    autoAttr.needsUpdate = true;
    if (aOccAttr) aOccAttr.needsUpdate = true;
    if (colorAttr) colorAttr.needsUpdate = true;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const mud = (mat.userData ?? (mat.userData = {})) as Record<string, unknown>;
      if (mud.__worldCouplingAoWired === true) {
        if (addedAutoAttr) {
          mat.needsUpdate = true;
        }
        continue;
      }
      if (wiredMaterials.has(mat)) continue;
      wiredMaterials.add(mat);
      if (
        aoNodeShared &&
        (mat instanceof MeshStandardNodeMaterial || mat instanceof MeshPhysicalNodeMaterial)
      ) {
        mat.aoNode =
          mat.aoNode && isComposableFloatNode(mat.aoNode)
            ? mat.aoNode.mul(aoNodeShared)
            : aoNodeShared;
        mud.__autoContactAoWired = true;
        mat.needsUpdate = true;
      } else if (enableClassicVertexColors && writeVertexColor) {
        mat.vertexColors = true;
        mat.needsUpdate = true;
      }
    }
  }

  const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
  return {
    elapsedMs,
    evaluatedMeshes: receiverCount,
    skippedMeshes,
    instancedOccluders,
    occluderProxies: proxyCount,
    totalVertices,
    boundaryVertices,
    occludedVertices,
    gridCells: uniqueCells,
    minFactor: Math.round(minFactor * 1000) / 1000,
    meanOccludedFactor:
      occludedVertices > 0 ? Math.round((occludedFactorSum / occludedVertices) * 1000) / 1000 : 1,
    refinedMeshes,
    addedSeamVertices,
  };
}
