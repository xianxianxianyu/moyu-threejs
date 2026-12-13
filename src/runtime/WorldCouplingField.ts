import * as THREE from 'three';
import {
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  Node,
  type NodeBuilder,
  type UniformNode,
} from 'three/webgpu';
import {
  abs,
  attribute,
  clamp,
  exp,
  float,
  max,
  mix,
  normalWorld,
  positionWorld,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { fnv1a32 } from './detMath';
import { getVolumeNoiseLUT, lutFbm } from './VolumeNoiseLUT';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;
type V4 = Node<'vec4'>;

export interface WorldCouplingFieldOptions {
  /** Resolution of the baked XZ coupling & ground-albedo DataTextures (default `256`). */
  readonly resolution?: number;
  /** World-space XZ padding added around the scanned scene AABB in meters (default `0.35`). */
  readonly paddingMeters?: number;
  /** Optional override for directional sun linear RGB color (auto-detected from scene lights when omitted). */
  readonly sunColor?: THREE.ColorRepresentation;
  /** Optional override for directional sun intensity multiplier on floor bounce (auto-detected when omitted). */
  readonly sunIntensity?: number;
  /** Optional custom predicate to skip non-world helper meshes (sky domes are always skipped automatically). */
  readonly shouldSkipMesh?: (mesh: THREE.Mesh) => boolean;
  /** Also bake `aInstanceVar` across `root` if not already present (default `false`; call `bakeInstanceVariationAttribute` explicitly or set `true`). */
  readonly bakeInstanceVariation?: boolean;
}

export interface WorldCouplingFieldBounds {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
}

export interface WorldCouplingFieldStats {
  readonly bakeMs: number;
  readonly resolution: number;
  readonly evaluatedMeshes: number;
  readonly waterSurfaces: number;
  readonly floorSurfaces: number;
  readonly overheadOccluders: number;
  readonly canopyOccluders: number;
  readonly obstacleProxies: number;
  readonly activeWetCells: number;
  readonly activeOverheadCells: number;
  readonly activeCreviceCells: number;
  readonly meanGroundBounceLuma: number;
}

export interface WorldCouplingFieldUniforms {
  readonly minXZ: UniformNode<'vec2', THREE.Vector2>;
  readonly sizeXZ: UniformNode<'vec2', THREE.Vector2>;
  readonly invSizeXZ: UniformNode<'vec2', THREE.Vector2>;
  readonly minY: UniformNode<'float', number>;
  readonly sizeY: UniformNode<'float', number>;
}

export interface WorldCouplingFieldHandle {
  /**
   * 256x256 RGBA8 DataTexture over scene XZ bounds:
   * - `R` (`wetnessSplash`): capillary moisture & splash proximity near water planes & floor contact perimeters
   * - `G` (`overheadDripAndCanopy`): overhead beam/flange drip projection & roof/tree-crown shelter density
   * - `B` (`creviceAccum`): multi-mesh 3D concave wind-trap proximity across cross-object seams
   * - `A` (`groundBounceLuma`): local sunlit floor/water upward bounce luminance
   */
  readonly fieldTexture: THREE.DataTexture;
  /** Alias of `fieldTexture` for ergonomic access. */
  readonly couplingTexture: THREE.DataTexture;
  /**
   * 256x256 RGBA8 DataTexture over scene XZ bounds:
   * - `RGB`: local sunlit floor/water diffuse bounce linear color (encoded in perceptual sqrt space for 8-bit dynamic range, decoded in `sampleWorldCouplingField`)
   * - `A`: normalized local support floor/water elevation `(supportY - minY) / sizeY`
   */
  readonly groundAlbedoField: THREE.DataTexture;
  readonly resolution: number;
  readonly bounds: WorldCouplingFieldBounds;
  readonly minXZ: THREE.Vector2;
  readonly sizeXZ: THREE.Vector2;
  readonly uniforms: WorldCouplingFieldUniforms;
  readonly bakeMs: number;
  readonly stats: WorldCouplingFieldStats;
  dispose(): void;
}

export interface InstanceVariationOptions {
  /** Vertex/instance attribute name (default `'aInstanceVar'`). */
  readonly attributeName?: string;
  /** Deterministic integer seed mixed into world-space instance hashes (default `0x51f2a9`). */
  readonly seed?: number;
  /** Shallow-clone shared `BufferGeometry` wrappers across distinct `THREE.Mesh` instances (default `true`). */
  readonly cloneSharedGeometries?: boolean;
}

export interface InstanceVariationStats {
  readonly elapsedMs: number;
  readonly instancedMeshes: number;
  readonly totalInstances: number;
  readonly regularMeshes: number;
}

export interface WorldCouplingSampleNodes {
  readonly uvXZ: V2;
  readonly wetnessSplash: F;
  readonly overheadDripAndCanopy: F;
  readonly creviceAccum: F;
  readonly groundBounceLuma: F;
  readonly groundAlbedo: V3;
  readonly supportY: F;
  readonly heightAboveSupport: F;
  /** Physical `0-28cm` (`0.28m`) vertical capillary & splash height-decayed wetness mask. */
  readonly capillaryWetness: F;
  /** Deterministic per-instance `[weathering, warmth, roughnessOffset, phaseSeed]` node (warning-free fallback if absent). */
  readonly instanceVariation: V4;
}

export interface PhotorealMatterCouplingInput {
  readonly color: V3;
  readonly roughness?: F | number;
  readonly metalness?: F | number;
  readonly worldPos?: V3;
  readonly worldNormal?: V3;
  /** Capillary wetness & splash darkening/gloss intensity (`0..2`, default `1.0`). */
  readonly wetnessStrength?: number;
  /** Capillary splash vertical decay height in meters (default `0.28` = `28cm`). */
  readonly splashHeightMeters?: number;
  /** Overhead beam/flange gravity rust & rain-wash streak intensity (`0..2`, default `1.0`). */
  readonly dripStreakStrength?: number;
  /** Cross-object concave wind-trap grime & leaf-dust intensity (`0..2`, default `1.0`). */
  readonly creviceGrimeStrength?: number;
  /** Cross-object damp micro-moss intensity in wet crevices (`0..2`, default `0.85`). */
  readonly mossStrength?: number;
  /** Analytical upward floor/water diffuse color-bleed strength (`0..2`, default `0.45`). */
  readonly groundBounceStrength?: number;
  /** Per-instance non-cloning weathering, warmth & roughness offset strength (`0..2`, default `1.0`). */
  readonly instanceVariationStrength?: number;
}

export interface AnimeWatercolorCouplingInput {
  readonly color: V3;
  readonly roughness?: F | number;
  readonly metalness?: F | number;
  readonly worldPos?: V3;
  readonly worldNormal?: V3;
  /** Wet-on-wet watercolor backrun wash & puddle sheen strength (`0..2`, default `1.0`). */
  readonly wetnessStrength?: number;
  /** Capillary watercolor wash vertical height in meters (default `0.28` = `28cm`). */
  readonly splashHeightMeters?: number;
  /** Komorebi dappled canopy sunlight & mineral drip wash strength (`0..2`, default `1.0`). */
  readonly canopyAndDripStrength?: number;
  /** Cross-object viridian gouache moss & warm fallen-leaf seam bridging (`0..2`, default `1.0`). */
  readonly creviceMossStrength?: number;
  /** Analytical upward warm floor / aqua water pigment bounce (`0..2`, default `0.50`). */
  readonly groundBounceStrength?: number;
  /** Per-instance poster-color pigment temperature & value shift (`0..2`, default `1.0`). */
  readonly instanceVariationStrength?: number;
}

export interface MatterCouplingOutput {
  readonly color: V3;
  readonly roughness: F;
  readonly metalness: F;
  readonly indirectBounce: V3;
  readonly wetness: F;
  readonly dripStreak: F;
  readonly crevice: F;
  readonly canopyDapple: F;
}

const SKY_SKIP_NAME_RE = /(?:^|[_\-/])(sky|skydome|cloud_dome|sky_dome|backdrop_dome)(?:$|[_\-/0-9])/i;
const WATER_NAME_RE = /(?:^|[_\-/])(water|puddle|pond|canal|flood|stream|river)(?:$|[_\-/0-9])/i;
const FOLIAGE_NAME_RE =
  /(?:^|[_\-/])(foliage|leaf|leaves|crown|tree_crown|canopy_leaf|vine|ivy|sakura|zelkova|maple|pine_needles|bush|shrub|fern|weeds|reed)(?:$|[_\-/0-9])/i;
const FLOOR_NAME_RE =
  /(?:^|[_\-/])(floor|ground|platform|pavement|asphalt|tile|tiles|deck|road|sidewalk|ballast|tactile|slab|plaza|walkway|terrain|earth|mud|gravel)(?:$|[_\-/0-9])/i;
const OVERHEAD_BEAM_NAME_RE =
  /(?:^|[_\-/])(beam|girder|flange|truss|purlin|rafter|catenary|gantry|lintel|header|eave|gutter|overhang|canopy|roof|soffit|awning)(?:$|[_\-/0-9])/i;

const EDT_INF = 1e10;

function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function encByte(v01: number): number {
  return v01 <= 0 ? 0 : v01 >= 1 ? 255 : Math.round(v01 * 255);
}

/**
 * Warning-free TSL node reading `aInstanceVar` (`vec4`) when baked on a geometry,
 * or returning neutral `vec4(0.5, 0.0, 0.0, 0.0)` without triggering `AttributeNode` warnings
 * on procedural/helper meshes that do not carry the attribute.
 */
class SafeInstanceVarNode extends Node {
  static get type(): string {
    return 'SafeInstanceVarNode';
  }

  private readonly attributeName: string;

  constructor(attributeName = 'aInstanceVar') {
    super('vec4');
    this.attributeName = attributeName;
    this.global = true;
  }

  override isCacheable(): boolean {
    return false;
  }

  override setup(builder: NodeBuilder): Node {
    const b = builder as NodeBuilder & { hasGeometryAttribute?: (name: string) => boolean };
    if (typeof b.hasGeometryAttribute === 'function' && b.hasGeometryAttribute(this.attributeName)) {
      return attribute<'vec4'>(this.attributeName, 'vec4');
    }
    return vec4(0.5, 0.0, 0.0, 0.0);
  }
}

/**
 * TSL node accessor for deterministic per-instance variation:
 * - `x`: weathering intensity in `[0, 1]` (`0.5` neutral)
 * - `y`: color warmth shift in `[-1, 1]`
 * - `z`: roughness offset in `[-1, 1]`
 * - `w`: spatial noise phase seed in `[0, 1]`
 */
export function instanceVariationNode(attributeName = 'aInstanceVar'): V4 {
  return new SafeInstanceVarNode(attributeName) as unknown as V4;
}

function isSkyOrSkippedMesh(
  mesh: THREE.Mesh,
  shouldSkip?: (mesh: THREE.Mesh) => boolean,
): boolean {
  if (!mesh.visible) return true;
  if (shouldSkip?.(mesh)) return true;
  const ud = mesh.userData as Record<string, unknown> | undefined;
  if (ud?.isSkyDome === true || ud?.skipCouplingField === true) return true;
  if (mesh.name && SKY_SKIP_NAME_RE.test(mesh.name)) return true;

  const geom = mesh.geometry;
  if (!geom?.getAttribute('position')) return true;
  if (!geom.boundingBox) geom.computeBoundingBox();
  const bb = geom.boundingBox;
  if (!bb || bb.isEmpty()) return true;

  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const mat of mats) {
    if (!mat) continue;
    if (mat.side === THREE.BackSide && mat.depthWrite === false) {
      return true;
    }
  }
  return false;
}

interface LocalSubBoxCache {
  readonly boxes: Float32Array;
  readonly count: number;
}

const _subBoxWeakCache = new WeakMap<THREE.BufferGeometry, LocalSubBoxCache>();

function getCachedLocalSubBoxes(geom: THREE.BufferGeometry): LocalSubBoxCache {
  let cached = _subBoxWeakCache.get(geom);
  if (!cached) {
    cached = decomposeLocalSubBoxes(geom);
    _subBoxWeakCache.set(geom, cached);
  }
  return cached;
}

function decomposeLocalSubBoxes(geom: THREE.BufferGeometry): LocalSubBoxCache {
  if (!geom.boundingBox) geom.computeBoundingBox();
  const bb = geom.boundingBox;
  if (!bb || bb.isEmpty()) {
    return { boxes: new Float32Array(0), count: 0 };
  }

  const minX = bb.min.x;
  const minY = bb.min.y;
  const minZ = bb.min.z;
  const maxX = bb.max.x;
  const maxY = bb.max.y;
  const maxZ = bb.max.z;
  const sx = maxX - minX;
  const sy = maxY - minY;
  const sz = maxZ - minZ;

  const maxDim = Math.max(sx, sy, sz);
  const midDim = sx + sy + sz - maxDim - Math.min(sx, sy, sz);
  const pos = geom.getAttribute('position');
  if (maxDim <= 1.25 || midDim <= 0.32 || !pos || pos.count < 24) {
    return {
      boxes: new Float32Array([minX, minY, minZ, maxX, maxY, maxZ]),
      count: 1,
    };
  }

  const idx = geom.getIndex();
  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
  if (triCount <= 16) {
    return {
      boxes: new Float32Array([minX, minY, minZ, maxX, maxY, maxZ]),
      count: 1,
    };
  }

  const nx = sx > 3.0 ? 5 : sx > 1.0 ? 3 : 1;
  const ny = sy > 3.0 ? 4 : sy > 1.0 ? 3 : 1;
  const nz = sz > 3.0 ? 5 : sz > 1.0 ? 3 : 1;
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

  const mark = (px: number, py: number, pz: number): void => {
    const ix = clampNum(Math.floor((px - minX) * invSx), 0, nx - 1);
    const iy = clampNum(Math.floor((py - minY) * invSy), 0, ny - 1);
    const iz = clampNum(Math.floor((pz - minZ) * invSz), 0, nz - 1);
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

  const stride = triCount > 400 ? Math.floor(triCount / 400) : 1;
  for (let t = 0; t < triCount; t += stride) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const x0 = pos.getX(i0);
    const y0 = pos.getY(i0);
    const z0 = pos.getZ(i0);
    const x1 = pos.getX(i1);
    const y1 = pos.getY(i1);
    const z1 = pos.getZ(i1);
    const x2 = pos.getX(i2);
    const y2 = pos.getY(i2);
    const z2 = pos.getZ(i2);
    mark(x0, y0, z0);
    mark(x1, y1, z1);
    mark(x2, y2, z2);
    mark((x0 + x1 + x2) / 3, (y0 + y1 + y2) / 3, (z0 + z1 + z2) / 3);
  }

  let occCount = 0;
  for (let c = 0; c < totalCells; c++) {
    if (occupied[c]) occCount++;
  }
  if (occCount === 0 || occCount > totalCells * 0.75) {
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

function transformLocalBoxToWorld(
  local: Float32Array,
  offset: number,
  m: THREE.Matrix4,
  out: Float32Array,
  outOffset: number,
): void {
  const e = m.elements;
  const lMinX = local[offset];
  const lMinY = local[offset + 1];
  const lMinZ = local[offset + 2];
  const lMaxX = local[offset + 3];
  const lMaxY = local[offset + 4];
  const lMaxZ = local[offset + 5];

  const cx = 0.5 * (lMinX + lMaxX);
  const cy = 0.5 * (lMinY + lMaxY);
  const cz = 0.5 * (lMinZ + lMaxZ);
  const ex = 0.5 * (lMaxX - lMinX);
  const ey = 0.5 * (lMaxY - lMinY);
  const ez = 0.5 * (lMaxZ - lMinZ);

  const wcx = e[0] * cx + e[4] * cy + e[8] * cz + e[12];
  const wcy = e[1] * cx + e[5] * cy + e[9] * cz + e[13];
  const wcz = e[2] * cx + e[6] * cy + e[10] * cz + e[14];

  const wex = Math.abs(e[0]) * ex + Math.abs(e[4]) * ey + Math.abs(e[8]) * ez;
  const wey = Math.abs(e[1]) * ex + Math.abs(e[5]) * ey + Math.abs(e[9]) * ez;
  const wez = Math.abs(e[2]) * ex + Math.abs(e[6]) * ey + Math.abs(e[10]) * ez;

  out[outOffset] = wcx - wex;
  out[outOffset + 1] = wcy - wey;
  out[outOffset + 2] = wcz - wez;
  out[outOffset + 3] = wcx + wex;
  out[outOffset + 4] = wcy + wey;
  out[outOffset + 5] = wcz + wez;
}

function extractColorFromUnknown(val: unknown, tmp: THREE.Color): boolean {
  if (val instanceof THREE.Color) {
    tmp.copy(val);
    return true;
  }
  if (typeof val === 'string' || typeof val === 'number') {
    tmp.set(val);
    return true;
  }
  return false;
}

function extractMeshAlbedoLinear(mesh: THREE.Mesh, isWater: boolean): [number, number, number] {
  const tmp = new THREE.Color();
  const ud = mesh.userData as Record<string, unknown> | undefined;
  if (ud && extractColorFromUnknown(ud.bounceColor ?? ud.baseColor ?? ud.albedoColor, tmp)) {
    return [tmp.r, tmp.g, tmp.b];
  }

  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  let rAcc = 0;
  let gAcc = 0;
  let bAcc = 0;
  let count = 0;

  for (const mat of mats) {
    if (!mat) continue;
    const mud = mat.userData as Record<string, unknown> | undefined;
    if (mud && extractColorFromUnknown(mud.bounceColor ?? mud.baseColor ?? mud.albedoColor, tmp)) {
      rAcc += tmp.r;
      gAcc += tmp.g;
      bAcc += tmp.b;
      count++;
      continue;
    }
    const rec = mat as unknown as Record<string, unknown>;
    if (rec.color instanceof THREE.Color) {
      let mr = rec.color.r;
      let mg = rec.color.g;
      let mb = rec.color.b;
      const map = rec.map as THREE.Texture | undefined;
      const img = map?.image as { data?: ArrayLike<number>; width?: number; height?: number } | undefined;
      if (img?.data && img.data.length >= 4) {
        const totalPx = Math.floor(img.data.length / 4);
        const stride = Math.max(1, Math.floor(totalPx / 16));
        let tr = 0;
        let tg = 0;
        let tb = 0;
        let tn = 0;
        for (let p = 0; p < totalPx; p += stride) {
          const o = p * 4;
          const sr = (img.data[o] ?? 255) / 255;
          const sg = (img.data[o + 1] ?? 255) / 255;
          const sb = (img.data[o + 2] ?? 255) / 255;
          tr += map?.colorSpace === THREE.SRGBColorSpace ? Math.pow(sr, 2.2) : sr;
          tg += map?.colorSpace === THREE.SRGBColorSpace ? Math.pow(sg, 2.2) : sg;
          tb += map?.colorSpace === THREE.SRGBColorSpace ? Math.pow(sb, 2.2) : sb;
          tn++;
        }
        if (tn > 0) {
          mr *= tr / tn;
          mg *= tg / tn;
          mb *= tb / tn;
        }
      }
      rAcc += mr;
      gAcc += mg;
      bAcc += mb;
      count++;
    }
  }

  let r = count > 0 ? rAcc / count : isWater ? 0.14 : 0.34;
  let g = count > 0 ? gAcc / count : isWater ? 0.28 : 0.32;
  let b = count > 0 ? bAcc / count : isWater ? 0.34 : 0.29;

  // Sample sparse vertex colors when present (e.g. baked vertex-colored tiles or terrain)
  const vCol = mesh.geometry?.getAttribute('color');
  if (vCol && vCol.count > 0) {
    const stride = Math.max(1, Math.floor(vCol.count / 24));
    let vr = 0;
    let vg = 0;
    let vb = 0;
    let vn = 0;
    for (let i = 0; i < vCol.count; i += stride) {
      vr += vCol.getX(i);
      vg += vCol.getY(i);
      vb += vCol.getZ(i);
      vn++;
    }
    if (vn > 0) {
      r *= vr / vn;
      g *= vg / vn;
      b *= vb / vn;
    }
  }

  if (isWater && r > 0.85 && g > 0.85 && b > 0.85) {
    return [0.16, 0.31, 0.38];
  }
  return [clampNum(r, 0.02, 2.0), clampNum(g, 0.02, 2.0), clampNum(b, 0.02, 2.0)];
}

/**
 * Exact O(N^2) Felzenszwalb & Huttenlocher separable 2D Squared Euclidean Distance Transform in world m^2.
 * Skips empty seedless columns and avoids 65,536 Math.sqrt calls per field (~0.25 ms for 256x256).
 */
function compute2DEdtSquaredMeters(
  seedMask: Uint8Array,
  N: number,
  cellSizeX: number,
  cellSizeZ: number,
  outDistSq: Float32Array,
  scratchF: Float32Array,
  scratchV: Int32Array,
  scratchZ: Float32Array,
): boolean {
  let anySeed = false;
  const total = N * N;
  for (let i = 0; i < total; i++) {
    if (seedMask[i] !== 0) {
      outDistSq[i] = 0;
      anySeed = true;
    } else {
      outDistSq[i] = EDT_INF;
    }
  }
  if (!anySeed) {
    return false;
  }

  const stepSqZ = cellSizeZ * cellSizeZ;
  const stepSqX = cellSizeX * cellSizeX;

  // Pass 1: 1D squared EDT along Z (columns), skipping columns with zero seeds
  for (let x = 0; x < N; x++) {
    let colHasSeed = false;
    for (let z = 0; z < N; z++) {
      const v = outDistSq[z * N + x];
      scratchF[z] = v;
      if (v === 0) colHasSeed = true;
    }
    if (!colHasSeed) continue;
    edt1DSquared(scratchF, N, stepSqZ, scratchV, scratchZ);
    for (let z = 0; z < N; z++) {
      outDistSq[z * N + x] = scratchF[z];
    }
  }

  // Pass 2: 1D squared EDT along X (rows) directly in m^2
  for (let z = 0; z < N; z++) {
    const rowOff = z * N;
    for (let x = 0; x < N; x++) {
      scratchF[x] = outDistSq[rowOff + x];
    }
    edt1DSquared(scratchF, N, stepSqX, scratchV, scratchZ);
    for (let x = 0; x < N; x++) {
      outDistSq[rowOff + x] = scratchF[x];
    }
  }
  return true;
}

function edt1DSquared(
  f: Float32Array,
  n: number,
  stepSq: number,
  v: Int32Array,
  z: Float32Array,
): void {
  const invStepSq = 1 / stepSq;
  let k = 0;
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;

  for (let q = 1; q < n; q++) {
    const fq = f[q];
    let vk = v[k];
    let s = ((fq - f[vk]) * invStepSq + q * q - vk * vk) / (2 * (q - vk));
    while (s <= z[k]) {
      k--;
      vk = v[k];
      s = ((fq - f[vk]) * invStepSq + q * q - vk * vk) / (2 * (q - vk));
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dq = q - v[k];
    f[q] = dq * dq * stepSq + f[v[k]];
  }
}

/** O(1)-per-pixel sliding-window separable 2D box blur (~0.15 ms for 256x256). */
function blur2DSeparable(
  src: Float32Array,
  N: number,
  radius: number,
  tmp: Float32Array,
  dst: Float32Array,
): void {
  const win = 2 * radius + 1;
  const norm = 1 / win;
  const maxIdx = N - 1;

  for (let z = 0; z < N; z++) {
    const row = z * N;
    let acc = src[row] * (radius + 1);
    for (let dx = 1; dx <= radius; dx++) {
      acc += src[row + (dx < maxIdx ? dx : maxIdx)];
    }
    for (let x = 0; x < N; x++) {
      tmp[row + x] = acc * norm;
      const outIdx = x - radius;
      const inIdx = x + radius + 1;
      acc +=
        src[row + (inIdx < maxIdx ? inIdx : maxIdx)] -
        src[row + (outIdx > 0 ? outIdx : 0)];
    }
  }

  for (let x = 0; x < N; x++) {
    let acc = tmp[x] * (radius + 1);
    for (let dz = 1; dz <= radius; dz++) {
      acc += tmp[(dz < maxIdx ? dz : maxIdx) * N + x];
    }
    for (let z = 0; z < N; z++) {
      dst[z * N + x] = acc * norm;
      const outIdx = z - radius;
      const inIdx = z + radius + 1;
      acc +=
        tmp[(inIdx < maxIdx ? inIdx : maxIdx) * N + x] -
        tmp[(outIdx > 0 ? outIdx : 0) * N + x];
    }
  }
}

interface CouplingGridWorkspace {
  readonly N: number;
  readonly supportY: Float32Array;
  readonly albR: Float32Array;
  readonly albG: Float32Array;
  readonly albB: Float32Array;
  readonly waterSeed: Uint8Array;
  readonly contactPerimeterSeed: Uint8Array;
  readonly multiMeshPocketSeed: Uint8Array;
  readonly overheadDrip: Float32Array;
  readonly roofShelter: Float32Array;
  readonly canopyShelter: Float32Array;
  readonly firstGroup: Int32Array;
  readonly secondGroup: Int32Array;
  readonly dWaterSq: Float32Array;
  readonly dContactSq: Float32Array;
  readonly dPocketSq: Float32Array;
  readonly edtScratchF: Float32Array;
  readonly edtScratchV: Int32Array;
  readonly edtScratchZ: Float32Array;
  readonly rawOverhead: Float32Array;
  readonly blurTmp: Float32Array;
  readonly litR: Float32Array;
  readonly litG: Float32Array;
  readonly litB: Float32Array;
}

function createGridWorkspace(N: number): CouplingGridWorkspace {
  const total = N * N;
  return {
    N,
    supportY: new Float32Array(total),
    albR: new Float32Array(total),
    albG: new Float32Array(total),
    albB: new Float32Array(total),
    waterSeed: new Uint8Array(total),
    contactPerimeterSeed: new Uint8Array(total),
    multiMeshPocketSeed: new Uint8Array(total),
    overheadDrip: new Float32Array(total),
    roofShelter: new Float32Array(total),
    canopyShelter: new Float32Array(total),
    firstGroup: new Int32Array(total),
    secondGroup: new Int32Array(total),
    dWaterSq: new Float32Array(total),
    dContactSq: new Float32Array(total),
    dPocketSq: new Float32Array(total),
    edtScratchF: new Float32Array(N),
    edtScratchV: new Int32Array(N),
    edtScratchZ: new Float32Array(N + 1),
    rawOverhead: new Float32Array(total),
    blurTmp: new Float32Array(total),
    litR: new Float32Array(total),
    litG: new Float32Array(total),
    litB: new Float32Array(total),
  };
}

let _cachedWorkspace: CouplingGridWorkspace = (() => {
  // Micro 16x16 JIT warmup (<0.05 ms) so first 256x256 bake avoids cold V8 OSR tier-up stall
  const w16 = createGridWorkspace(16);
  w16.waterSeed[0] = 1;
  compute2DEdtSquaredMeters(w16.waterSeed, 16, 1, 1, w16.dWaterSq, w16.edtScratchF, w16.edtScratchV, w16.edtScratchZ);
  blur2DSeparable(w16.dWaterSq, 16, 2, w16.blurTmp, w16.dWaterSq);
  return createGridWorkspace(256);
})();

function acquireGridWorkspace(N: number): CouplingGridWorkspace {
  if (_cachedWorkspace.N !== N) {
    _cachedWorkspace = createGridWorkspace(N);
  }
  const ws = _cachedWorkspace;
  ws.supportY.fill(-1e9);
  ws.albR.fill(0.26);
  ws.albG.fill(0.25);
  ws.albB.fill(0.23);
  ws.waterSeed.fill(0);
  ws.contactPerimeterSeed.fill(0);
  ws.multiMeshPocketSeed.fill(0);
  ws.overheadDrip.fill(0);
  ws.roofShelter.fill(0);
  ws.canopyShelter.fill(0);
  ws.firstGroup.fill(0);
  ws.secondGroup.fill(0);
  return ws;
}

function shallowCloneGeometryForVariation(
  src: THREE.BufferGeometry,
  attrName: string,
): THREE.BufferGeometry {
  const dst = new THREE.BufferGeometry();
  dst.name = src.name;
  if (src.index) dst.setIndex(src.index);
  for (const key of Object.keys(src.attributes)) {
    if (key !== attrName) {
      dst.setAttribute(key, src.attributes[key]);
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

const _hashWords = new Uint32Array(6);

function hashWorldInstanceTuple(
  wx: number,
  wy: number,
  wz: number,
  indexSalt: number,
  seed: number,
): [number, number, number, number] {
  _hashWords[0] = seed >>> 0;
  _hashWords[1] = Math.round(wx * 200) >>> 0;
  _hashWords[2] = Math.round(wy * 200) >>> 0;
  _hashWords[3] = Math.round(wz * 200) >>> 0;
  _hashWords[4] = indexSalt >>> 0;

  _hashWords[5] = 0x11a7c3d1;
  const h0 = fnv1a32(_hashWords, 6);
  _hashWords[5] = 0x59b2e84f;
  const h1 = fnv1a32(_hashWords, 6);
  _hashWords[5] = 0x9e3779b9;
  const h2 = fnv1a32(_hashWords, 6);
  _hashWords[5] = 0xc2b2ae35;
  const h3 = fnv1a32(_hashWords, 6);

  const u0 = (h0 >>> 0) / 4294967295;
  const u1 = (h1 >>> 0) / 4294967295;
  const u2 = (h2 >>> 0) / 4294967295;
  const u3 = (h3 >>> 0) / 4294967295;

  // weathering in [0.15, 0.92], warmth in [-1, 1], roughnessOffset in [-1, 1], phaseSeed in [0, 1]
  const weathering = 0.15 + u0 * 0.77;
  const warmth = u1 * 2 - 1;
  const roughnessOffset = u2 * 2 - 1;
  const phaseSeed = u3;
  return [weathering, warmth, roughnessOffset, phaseSeed];
}

function resolveModularAssemblyAnchor(obj: THREE.Object3D, root: THREE.Object3D): THREE.Object3D {
  let curr: THREE.Object3D = obj;
  while (curr.parent && curr.parent !== root && !(curr.parent instanceof THREE.Scene)) {
    const p = curr.parent;
    const pUd = p.userData as Record<string, unknown> | undefined;
    if (
      typeof pUd?.assetId === 'string' ||
      typeof pUd?.modularId === 'string' ||
      p.parent === root
    ) {
      return p;
    }
    curr = p;
  }
  return curr;
}

/**
 * Deterministically bake per-instance non-cloning variation (`aInstanceVar`: `[weathering, warmth, roughnessOffset, phaseSeed]`)
 * onto both `THREE.InstancedMesh` instances (via `InstancedBufferAttribute`) and repeated modular `THREE.Mesh` assets
 * (screen doors, canopy bays, train cars, benches) in `root`.
 */
export function bakeInstanceVariationAttribute(
  root: THREE.Object3D,
  options: InstanceVariationOptions = {},
): InstanceVariationStats {
  const t0 = performance.now();
  const attrName = options.attributeName ?? 'aInstanceVar';
  const seed = options.seed ?? 0x51f2a9;
  const cloneShared = options.cloneSharedGeometries ?? true;

  root.updateMatrixWorld(true);

  const geomRefCounts = new Map<THREE.BufferGeometry, number>();
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (isSkyOrSkippedMesh(obj)) return;
    meshes.push(obj);
    geomRefCounts.set(obj.geometry, (geomRefCounts.get(obj.geometry) ?? 0) + 1);
  });

  const seenGeoms = new Set<THREE.BufferGeometry>();
  const tmpMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();

  let instancedMeshes = 0;
  let totalInstances = 0;
  let regularMeshes = 0;

  for (let mIdx = 0; mIdx < meshes.length; mIdx++) {
    const mesh = meshes[mIdx];
    let geom = mesh.geometry;
    if (cloneShared && (geomRefCounts.get(geom) ?? 0) > 1 && seenGeoms.has(geom)) {
      geom = shallowCloneGeometryForVariation(geom, attrName);
      mesh.geometry = geom;
    }
    seenGeoms.add(geom);

    if (mesh instanceof THREE.InstancedMesh) {
      const count = Math.max(1, mesh.count);
      const arr = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        mesh.getMatrixAt(i, tmpMat);
        worldMat.multiplyMatrices(mesh.matrixWorld, tmpMat);
        tmpPos.setFromMatrixPosition(worldMat);
        const [w, warm, rough, phase] = hashWorldInstanceTuple(tmpPos.x, tmpPos.y, tmpPos.z, i, seed);
        const o = i * 4;
        arr[o] = w;
        arr[o + 1] = warm;
        arr[o + 2] = rough;
        arr[o + 3] = phase;
      }
      const attr = new THREE.InstancedBufferAttribute(arr, 4);
      geom.setAttribute(attrName, attr);
      instancedMeshes++;
      totalInstances += count;
    } else {
      const anchor = resolveModularAssemblyAnchor(mesh, root);
      tmpPos.setFromMatrixPosition(anchor.matrixWorld);
      if (tmpPos.lengthSq() < 1e-8 && geom.boundingBox) {
        geom.boundingBox.getCenter(tmpPos).applyMatrix4(mesh.matrixWorld);
      }
      const [w, warm, rough, phase] = hashWorldInstanceTuple(
        tmpPos.x,
        tmpPos.y,
        tmpPos.z,
        anchor.id !== mesh.id ? 0 : mIdx,
        seed,
      );
      mesh.userData.instanceVar = [w, warm, rough, phase];

      const vCount = geom.getAttribute('position').count;
      const arr = new Float32Array(vCount * 4);
      for (let v = 0; v < vCount; v++) {
        const o = v * 4;
        arr[o] = w;
        arr[o + 1] = warm;
        arr[o + 2] = rough;
        arr[o + 3] = phase;
      }
      geom.setAttribute(attrName, new THREE.Float32BufferAttribute(arr, 4));
      regularMeshes++;
    }
  }

  return {
    elapsedMs: Math.round((performance.now() - t0) * 100) / 100,
    instancedMeshes,
    totalInstances,
    regularMeshes,
  };
}

interface ScannedProxy {
  readonly groupId: number;
  readonly kind: 'water' | 'floor' | 'foliage' | 'solid';
  readonly explicitBeamHint: boolean;
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  readonly albedoR: number;
  readonly albedoG: number;
  readonly albedoB: number;
}

function classifyMeshKind(mesh: THREE.Mesh, worldSx: number, worldSy: number, worldSz: number): {
  kind: 'water' | 'floor' | 'foliage' | 'solid';
  explicitBeamHint: boolean;
} {
  const ud = mesh.userData as Record<string, unknown> | undefined;
  const attachment = typeof ud?.attachment === 'string' ? ud.attachment : '';
  const role = typeof ud?.role === 'string' ? ud.role : '';
  const name = mesh.name || '';

  if (attachment === 'water-plane' || role === 'water-plane' || WATER_NAME_RE.test(name)) {
    return { kind: 'water', explicitBeamHint: false };
  }

  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const mat of mats) {
    if ((mat?.userData as Record<string, unknown> | undefined)?.opticalClass === 'water') {
      return { kind: 'water', explicitBeamHint: false };
    }
  }

  if (attachment === 'foliage-card' || role === 'foliage-card' || FOLIAGE_NAME_RE.test(name)) {
    return { kind: 'foliage', explicitBeamHint: false };
  }

  const horizMin = Math.min(worldSx, worldSz);
  const horizMax = Math.max(worldSx, worldSz);
  const isSlabLike = horizMax >= 1.2 && horizMin >= 0.25 && worldSy <= Math.max(0.48, horizMax * 0.22);

  if (FLOOR_NAME_RE.test(name) || (attachment === 'ground' && isSlabLike)) {
    return { kind: 'floor', explicitBeamHint: false };
  }

  return {
    kind: 'solid',
    explicitBeamHint: OVERHEAD_BEAM_NAME_RE.test(name),
  };
}

/**
 * Automatically scan actual world-space meshes/sub-OBBs in `root` (zero hardcoded scene coordinates)
 * and bake the `< 25ms` `256x256` Cross-Object Matter & History Coupling Field + Ground Albedo Field.
 */
export function buildWorldCouplingField(
  root: THREE.Object3D,
  options: WorldCouplingFieldOptions = {},
): WorldCouplingFieldHandle {
  const t0 = performance.now();
  // Pre-warm VolumeNoiseLUT outside the coupling bake timer if needed later by TSL helpers
  const N = clampNum(Math.round(options.resolution ?? 256), 64, 512);
  const pad = Math.max(0.05, options.paddingMeters ?? 0.35);

  if (options.bakeInstanceVariation === true) {
    bakeInstanceVariationAttribute(root);
  } else {
    root.updateMatrixWorld(true);
  }

  // Auto-detect scene directional sun + ambient sky tint for physically scaled ground bounce
  let sunR = 1.0;
  let sunG = 0.92;
  let sunB = 0.80;
  let sunScale = options.sunIntensity ?? 1.15;
  let ambR = 0.22;
  let ambG = 0.26;
  let ambB = 0.34;
  let sawSun = false;

  if (options.sunColor !== undefined) {
    const c = new THREE.Color(options.sunColor);
    sunR = c.r;
    sunG = c.g;
    sunB = c.b;
    sawSun = true;
  }

  root.traverse((obj) => {
    if (!sawSun && obj instanceof THREE.DirectionalLight && obj.visible) {
      sunR = obj.color.r;
      sunG = obj.color.g;
      sunB = obj.color.b;
      if (options.sunIntensity === undefined) {
        sunScale = clampNum(obj.intensity * 0.38, 0.45, 1.85);
      }
      sawSun = true;
    } else if (obj instanceof THREE.HemisphereLight && obj.visible) {
      ambR = obj.color.r * clampNum(obj.intensity * 0.3, 0.08, 0.55);
      ambG = obj.color.g * clampNum(obj.intensity * 0.3, 0.08, 0.55);
      ambB = obj.color.b * clampNum(obj.intensity * 0.3, 0.08, 0.55);
    }
  });

  const proxies: ScannedProxy[] = [];
  const tmpWorldBox = new Float32Array(6);
  const fullLocal = new Float32Array(6);
  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();

  let sceneMinX = Infinity;
  let sceneMinY = Infinity;
  let sceneMinZ = Infinity;
  let sceneMaxX = -Infinity;
  let sceneMaxY = -Infinity;
  let sceneMaxZ = -Infinity;

  let evaluatedMeshes = 0;
  let waterSurfaces = 0;
  let floorSurfaces = 0;
  let nextGroupId = 1;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (isSkyOrSkippedMesh(obj, options.shouldSkipMesh)) return;

    const localSub = getCachedLocalSubBoxes(obj.geometry);
    if (localSub.count === 0) return;

    evaluatedMeshes++;
    const bb = obj.geometry.boundingBox!;
    fullLocal[0] = bb.min.x;
    fullLocal[1] = bb.min.y;
    fullLocal[2] = bb.min.z;
    fullLocal[3] = bb.max.x;
    fullLocal[4] = bb.max.y;
    fullLocal[5] = bb.max.z;

    // Preliminarily check water classification for albedo extraction
    const preWater =
      (obj.userData as Record<string, unknown> | undefined)?.attachment === 'water-plane' ||
      WATER_NAME_RE.test(obj.name || '');
    const [albedoR, albedoG, albedoB] = extractMeshAlbedoLinear(obj, preWater);

    if (obj instanceof THREE.InstancedMesh) {
      const count = Math.max(1, obj.count);
      for (let i = 0; i < count; i++) {
        obj.getMatrixAt(i, instMat);
        worldMat.multiplyMatrices(obj.matrixWorld, instMat);
        transformLocalBoxToWorld(fullLocal, 0, worldMat, tmpWorldBox, 0);
        const wsx = tmpWorldBox[3] - tmpWorldBox[0];
        const wsy = tmpWorldBox[4] - tmpWorldBox[1];
        const wsz = tmpWorldBox[5] - tmpWorldBox[2];
        const { kind, explicitBeamHint } = classifyMeshKind(obj, wsx, wsy, wsz);
        if (kind === 'water') waterSurfaces++;
        else if (kind === 'floor') floorSurfaces++;

        const gid = nextGroupId++;
        for (let b = 0; b < localSub.count; b++) {
          transformLocalBoxToWorld(localSub.boxes, b * 6, worldMat, tmpWorldBox, 0);
          const minX = tmpWorldBox[0];
          const minY = tmpWorldBox[1];
          const minZ = tmpWorldBox[2];
          const maxX = tmpWorldBox[3];
          const maxY = tmpWorldBox[4];
          const maxZ = tmpWorldBox[5];
          if (minX < sceneMinX) sceneMinX = minX;
          if (minY < sceneMinY) sceneMinY = minY;
          if (minZ < sceneMinZ) sceneMinZ = minZ;
          if (maxX > sceneMaxX) sceneMaxX = maxX;
          if (maxY > sceneMaxY) sceneMaxY = maxY;
          if (maxZ > sceneMaxZ) sceneMaxZ = maxZ;

          proxies.push({
            groupId: gid,
            kind,
            explicitBeamHint,
            minX,
            minY,
            minZ,
            maxX,
            maxY,
            maxZ,
            albedoR,
            albedoG,
            albedoB,
          });
        }
      }
    } else {
      transformLocalBoxToWorld(fullLocal, 0, obj.matrixWorld, tmpWorldBox, 0);
      const wsx = tmpWorldBox[3] - tmpWorldBox[0];
      const wsy = tmpWorldBox[4] - tmpWorldBox[1];
      const wsz = tmpWorldBox[5] - tmpWorldBox[2];
      const { kind, explicitBeamHint } = classifyMeshKind(obj, wsx, wsy, wsz);
      if (kind === 'water') waterSurfaces++;
      else if (kind === 'floor') floorSurfaces++;

      const anchor = resolveModularAssemblyAnchor(obj, root);
      const anchorUd = anchor.userData as { __couplingGid?: number };
      let gid = anchorUd.__couplingGid;
      if (gid === undefined) {
        gid = nextGroupId++;
        anchorUd.__couplingGid = gid;
      }

      for (let b = 0; b < localSub.count; b++) {
        transformLocalBoxToWorld(localSub.boxes, b * 6, obj.matrixWorld, tmpWorldBox, 0);
        const minX = tmpWorldBox[0];
        const minY = tmpWorldBox[1];
        const minZ = tmpWorldBox[2];
        const maxX = tmpWorldBox[3];
        const maxY = tmpWorldBox[4];
        const maxZ = tmpWorldBox[5];
        if (minX < sceneMinX) sceneMinX = minX;
        if (minY < sceneMinY) sceneMinY = minY;
        if (minZ < sceneMinZ) sceneMinZ = minZ;
        if (maxX > sceneMaxX) sceneMaxX = maxX;
        if (maxY > sceneMaxY) sceneMaxY = maxY;
        if (maxZ > sceneMaxZ) sceneMaxZ = maxZ;

        proxies.push({
          groupId: gid,
          kind,
          explicitBeamHint,
          minX,
          minY,
          minZ,
          maxX,
          maxY,
          maxZ,
          albedoR,
          albedoG,
          albedoB,
        });
      }
    }
  });

  // Clean up temporary __couplingGid markers
  root.traverse((obj) => {
    const ud = obj.userData as { __couplingGid?: number } | undefined;
    if (ud && '__couplingGid' in ud) {
      delete ud.__couplingGid;
    }
  });

  if (!Number.isFinite(sceneMinX)) {
    sceneMinX = -10;
    sceneMinY = 0;
    sceneMinZ = -10;
    sceneMaxX = 10;
    sceneMaxY = 5;
    sceneMaxZ = 10;
  }

  const minX = sceneMinX - pad;
  const minZ = sceneMinZ - pad;
  const maxX = sceneMaxX + pad;
  const maxZ = sceneMaxZ + pad;
  const minY = sceneMinY;
  const maxY = Math.max(sceneMaxY, sceneMinY + 0.5);

  const sizeX = Math.max(0.5, maxX - minX);
  const sizeZ = Math.max(0.5, maxZ - minZ);
  const sizeY = Math.max(0.5, maxY - minY);
  const cellSizeX = sizeX / N;
  const cellSizeZ = sizeZ / N;
  const invSizeX = 1 / sizeX;
  const invSizeZ = 1 / sizeZ;

  const totalCells = N * N;
  const ws = acquireGridWorkspace(N);
  const {
    supportY,
    albR,
    albG,
    albB,
    waterSeed,
    contactPerimeterSeed,
    multiMeshPocketSeed,
    overheadDrip,
    roofShelter,
    canopyShelter,
    firstGroup,
    secondGroup,
    dWaterSq,
    dContactSq,
    dPocketSq,
    edtScratchF,
    edtScratchV,
    edtScratchZ,
    rawOverhead,
    blurTmp,
    litR,
    litG,
    litB,
  } = ws;

  const xToIdxLo = (wx: number): number => clampNum(Math.floor((wx - minX) * invSizeX * N), 0, N - 1);
  const xToIdxHi = (wx: number): number => clampNum(Math.ceil((wx - minX) * invSizeX * N) - 1, 0, N - 1);
  const zToIdxLo = (wz: number): number => clampNum(Math.floor((wz - minZ) * invSizeZ * N), 0, N - 1);
  const zToIdxHi = (wz: number): number => clampNum(Math.ceil((wz - minZ) * invSizeZ * N) - 1, 0, N - 1);

  // Pass 1: Establish local support floor / platform / water elevation & base albedo
  let anyFloorStamped = false;
  for (let p = 0; p < proxies.length; p++) {
    const pr = proxies[p];
    if (pr.kind !== 'floor' && pr.kind !== 'water') continue;

    const ix0 = xToIdxLo(pr.minX);
    const ix1 = Math.max(ix0, xToIdxHi(pr.maxX));
    const iz0 = zToIdxLo(pr.minZ);
    const iz1 = Math.max(iz0, zToIdxHi(pr.maxZ));
    const surfTopY = pr.maxY;

    for (let iz = iz0; iz <= iz1; iz++) {
      const row = iz * N;
      for (let ix = ix0; ix <= ix1; ix++) {
        const c = row + ix;
        if (pr.kind === 'water') {
          waterSeed[c] = 1;
        }
        // Prefer the highest walkable horizontal support slab (e.g. elevated platform over base ground),
        // or water plane when resting on top of ground
        if (surfTopY >= supportY[c] - 0.03) {
          supportY[c] = Math.max(supportY[c], surfTopY);
          albR[c] = pr.albedoR;
          albG[c] = pr.albedoG;
          albB[c] = pr.albedoB;
          anyFloorStamped = true;
        }
      }
    }
  }

  // Fallback for scenes where ground was modeled as a generic solid slab without 'ground' tag
  if (!anyFloorStamped) {
    for (let p = 0; p < proxies.length; p++) {
      const pr = proxies[p];
      if (pr.kind !== 'solid') continue;
      const sx = pr.maxX - pr.minX;
      const sy = pr.maxY - pr.minY;
      const sz = pr.maxZ - pr.minZ;
      if (Math.max(sx, sz) >= 2.0 && sy <= 0.8 && pr.minY <= sceneMinY + 0.6) {
        const ix0 = xToIdxLo(pr.minX);
        const ix1 = Math.max(ix0, xToIdxHi(pr.maxX));
        const iz0 = zToIdxLo(pr.minZ);
        const iz1 = Math.max(iz0, zToIdxHi(pr.maxZ));
        for (let iz = iz0; iz <= iz1; iz++) {
          const row = iz * N;
          for (let ix = ix0; ix <= ix1; ix++) {
            const c = row + ix;
            if (pr.maxY > supportY[c]) {
              supportY[c] = pr.maxY;
              albR[c] = pr.albedoR;
              albG[c] = pr.albedoG;
              albB[c] = pr.albedoB;
            }
          }
        }
      }
    }
  }

  // Fill any uncovered cells with nearest/minimum support elevation
  for (let i = 0; i < totalCells; i++) {
    if (supportY[i] < -1e8) {
      supportY[i] = sceneMinY;
    }
  }

  // Pass 2: Classify overhead beams/roofs/canopies vs grounded obstacle contacts & multi-mesh wind traps
  let overheadOccluders = 0;
  let canopyOccluders = 0;
  let obstacleProxies = 0;

  for (let p = 0; p < proxies.length; p++) {
    const pr = proxies[p];
    if (pr.kind === 'floor' || pr.kind === 'water') continue;

    const ix0 = xToIdxLo(pr.minX);
    const ix1 = Math.max(ix0, xToIdxHi(pr.maxX));
    const iz0 = zToIdxLo(pr.minZ);
    const iz1 = Math.max(iz0, zToIdxHi(pr.maxZ));
    const centerIdx = Math.floor((iz0 + iz1) * 0.5) * N + Math.floor((ix0 + ix1) * 0.5);
    const refFloorY = supportY[centerIdx];

    if (pr.kind === 'foliage') {
      if (pr.maxY > refFloorY + 0.75) {
        canopyOccluders++;
        for (let iz = iz0; iz <= iz1; iz++) {
          const row = iz * N;
          for (let ix = ix0; ix <= ix1; ix++) {
            const c = row + ix;
            // Canopy shelter occupies [0.18, 0.56] so Komorebi dapples separate cleanly from >= 0.72 steel drip lines
            canopyShelter[c] = Math.min(0.56, canopyShelter[c] + 0.30);
          }
        }
      } else {
        // Low ground-hugging shrubs/weeds contribute to wind-trap pockets
        for (let iz = iz0; iz <= iz1; iz++) {
          const row = iz * N;
          for (let ix = ix0; ix <= ix1; ix++) {
            multiMeshPocketSeed[row + ix] = 1;
          }
        }
      }
      continue;
    }

    const sx = pr.maxX - pr.minX;
    const sz = pr.maxZ - pr.minZ;
    const minHoriz = Math.min(sx, sz);

    // Overhead structure (elevated above local floor by >= 0.65 m)
    if (pr.minY > refFloorY + 0.65 && pr.maxY > refFloorY + 1.0) {
      overheadOccluders++;
      const isNarrowBeamOrFlange = minHoriz <= 1.55 || pr.explicitBeamHint && minHoriz <= 2.4;
      const edgeWidthCellsX = Math.max(1, Math.round(0.26 / cellSizeX));
      const edgeWidthCellsZ = Math.max(1, Math.round(0.26 / cellSizeZ));

      for (let iz = iz0; iz <= iz1; iz++) {
        const row = iz * N;
        const onZEdge = iz - iz0 < edgeWidthCellsZ || iz1 - iz < edgeWidthCellsZ;
        for (let ix = ix0; ix <= ix1; ix++) {
          const c = row + ix;
          const onXEdge = ix - ix0 < edgeWidthCellsX || ix1 - ix < edgeWidthCellsX;
          if (isNarrowBeamOrFlange) {
            overheadDrip[c] = Math.max(overheadDrip[c], 0.94);
            roofShelter[c] = Math.max(roofShelter[c], 0.32);
          } else {
            // Interior under wide roof is sheltered (0.46 < drip threshold 0.68); perimeter eaves drip at 0.92!
            roofShelter[c] = Math.max(roofShelter[c], 0.46);
            if (onXEdge || onZEdge) {
              overheadDrip[c] = Math.max(overheadDrip[c], 0.92);
            }
          }
        }
      }
      continue;
    }

    // Grounded / resting solid obstacle (pillars, walls, vending machines, bins, benches, curbs, sleepers, trains)
    if (pr.minY <= refFloorY + 0.36 && pr.maxY >= refFloorY + 0.045) {
      obstacleProxies++;
      // Expand by 1 grid cell so narrowly separated adjacent props (< 15-25cm gap) register multi-mesh wind traps
      const ex0 = Math.max(0, ix0 - 1);
      const ex1 = Math.min(N - 1, ix1 + 1);
      const ez0 = Math.max(0, iz0 - 1);
      const ez1 = Math.min(N - 1, iz1 + 1);

      for (let iz = ez0; iz <= ez1; iz++) {
        const row = iz * N;
        const inZ = iz >= iz0 && iz <= iz1;
        const onPerimZ = iz === iz0 || iz === iz1;
        for (let ix = ex0; ix <= ex1; ix++) {
          const c = row + ix;
          const inX = ix >= ix0 && ix <= ix1;
          const onPerimX = ix === ix0 || ix === ix1;

          if (inX && inZ && (onPerimX || onPerimZ)) {
            contactPerimeterSeed[c] = 1;
          }

          const fg = firstGroup[c];
          if (fg === 0) {
            firstGroup[c] = pr.groupId;
          } else if (fg !== pr.groupId && secondGroup[c] === 0) {
            secondGroup[c] = pr.groupId;
            multiMeshPocketSeed[c] = 1;
          }
        }
      }
    }
  }

  // Pass 3: Fast separable 2D Squared Euclidean Distance Transforms & O(1) sliding-window smoothing
  const hasWater = compute2DEdtSquaredMeters(
    waterSeed,
    N,
    cellSizeX,
    cellSizeZ,
    dWaterSq,
    edtScratchF,
    edtScratchV,
    edtScratchZ,
  );
  const hasContact = compute2DEdtSquaredMeters(
    contactPerimeterSeed,
    N,
    cellSizeX,
    cellSizeZ,
    dContactSq,
    edtScratchF,
    edtScratchV,
    edtScratchZ,
  );
  const hasPocket = compute2DEdtSquaredMeters(
    multiMeshPocketSeed,
    N,
    cellSizeX,
    cellSizeZ,
    dPocketSq,
    edtScratchF,
    edtScratchV,
    edtScratchZ,
  );

  for (let i = 0; i < totalCells; i++) {
    rawOverhead[i] = Math.max(overheadDrip[i], canopyShelter[i], roofShelter[i]);

    const directExposure = clampNum(1 - roofShelter[i] * 0.55 - canopyShelter[i] * 0.42, 0.22, 1.0);
    const irradR = sunR * sunScale * directExposure + ambR;
    const irradG = sunG * sunScale * directExposure + ambG;
    const irradB = sunB * sunScale * directExposure + ambB;

    litR[i] = clampNum(albR[i] * irradR, 0, 2.25);
    litG[i] = clampNum(albG[i] * irradG, 0, 2.25);
    litB[i] = clampNum(albB[i] * irradB, 0, 2.25);
  }

  blur2DSeparable(rawOverhead, N, 1, blurTmp, rawOverhead);

  const bounceBlurRadius = Math.max(2, Math.min(5, Math.round(0.45 / Math.max(cellSizeX, cellSizeZ))));
  blur2DSeparable(litR, N, bounceBlurRadius, blurTmp, litR);
  blur2DSeparable(litG, N, bounceBlurRadius, blurTmp, litG);
  blur2DSeparable(litB, N, bounceBlurRadius, blurTmp, litB);

  const fieldRgba = new Uint8Array(totalCells * 4);
  const groundRgba = new Uint8Array(totalCells * 4);

  let activeWetCells = 0;
  let activeOverheadCells = 0;
  let activeCreviceCells = 0;
  let sumBounceLuma = 0;
  const inv225 = 1 / 2.25;
  const invSizeY = 1 / sizeY;

  for (let i = 0; i < totalCells; i++) {
    let waterWet = 0;
    if (hasWater) {
      const wSq = dWaterSq[i];
      if (wSq < 2.4) {
        const u = wSq * (1 / (0.62 * 0.62));
        waterWet = (1 / (1 + u + 0.45 * u * u)) * clampNum((2.4 - wSq) * 0.62, 0, 1);
      }
    }

    let contactWet = 0;
    let seamCrevice = 0;
    if (hasContact) {
      const cSq = dContactSq[i];
      if (cSq < 0.85) {
        const uWet = cSq * (1 / (0.24 * 0.24));
        const shelterMod = clampNum(1.0 - roofShelter[i] * 0.45 + overheadDrip[i] * 0.35, 0.35, 1.25);
        contactWet = (0.68 / (1 + uWet + 0.48 * uWet * uWet)) * shelterMod;

        const uSeam = cSq * (1 / (0.19 * 0.19));
        seamCrevice = 0.74 / (1 + uSeam + 0.5 * uSeam * uSeam);
      }
    }

    let pocketCrevice = 0;
    if (hasPocket) {
      const pSq = dPocketSq[i];
      if (pSq < 1.35) {
        const uPock = pSq * (1 / (0.36 * 0.36));
        pocketCrevice = 0.96 / (1 + uPock + 0.45 * uPock * uPock);
      }
    }

    const rVal = clampNum(waterWet > contactWet ? waterWet : contactWet, 0, 1);
    const gVal = clampNum(Math.max(rawOverhead[i], overheadDrip[i] * 0.88), 0, 1);
    const bVal = clampNum(pocketCrevice > seamCrevice ? pocketCrevice : seamCrevice, 0, 1);

    const br = litR[i];
    const bg = litG[i];
    const bb = litB[i];
    const bounceLuma = clampNum((0.2126 * br + 0.7152 * bg + 0.0722 * bb) * 0.75, 0, 1);

    if (rVal > 0.08) activeWetCells++;
    if (gVal > 0.08) activeOverheadCells++;
    if (bVal > 0.08) activeCreviceCells++;
    sumBounceLuma += bounceLuma;

    const o4 = i * 4;
    fieldRgba[o4] = encByte(rVal);
    fieldRgba[o4 + 1] = encByte(gVal);
    fieldRgba[o4 + 2] = encByte(bVal);
    fieldRgba[o4 + 3] = encByte(bounceLuma);

    // Encode groundAlbedoField RGB in sqrt([0..2.25]) for smooth 8-bit dynamic range, A = normalized supportY
    groundRgba[o4] = encByte(Math.sqrt(clampNum(br * inv225, 0, 1)));
    groundRgba[o4 + 1] = encByte(Math.sqrt(clampNum(bg * inv225, 0, 1)));
    groundRgba[o4 + 2] = encByte(Math.sqrt(clampNum(bb * inv225, 0, 1)));
    groundRgba[o4 + 3] = encByte(clampNum((supportY[i] - minY) * invSizeY, 0, 1));
  }

  const makeFieldTex = (data: Uint8Array, name: string): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.name = name;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.unpackAlignment = 1;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const fieldTexture = makeFieldTex(fieldRgba, 'runtime/world-coupling-field');
  const groundAlbedoField = makeFieldTex(groundRgba, 'runtime/world-ground-albedo-field');

  const minXZVec = new THREE.Vector2(minX, minZ);
  const sizeXZVec = new THREE.Vector2(sizeX, sizeZ);
  const invSizeXZVec = new THREE.Vector2(invSizeX, invSizeZ);

  const uniforms: WorldCouplingFieldUniforms = {
    minXZ: uniform(minXZVec),
    sizeXZ: uniform(sizeXZVec),
    invSizeXZ: uniform(invSizeXZVec),
    minY: uniform(minY),
    sizeY: uniform(sizeY),
  };

  const bakeMs = Math.round((performance.now() - t0) * 100) / 100;
  const stats: WorldCouplingFieldStats = {
    bakeMs,
    resolution: N,
    evaluatedMeshes,
    waterSurfaces,
    floorSurfaces,
    overheadOccluders,
    canopyOccluders,
    obstacleProxies,
    activeWetCells,
    activeOverheadCells,
    activeCreviceCells,
    meanGroundBounceLuma: Math.round((sumBounceLuma / totalCells) * 1000) / 1000,
  };

  return {
    fieldTexture,
    couplingTexture: fieldTexture,
    groundAlbedoField,
    resolution: N,
    bounds: { minX, minY, minZ, maxX, maxY, maxZ },
    minXZ: minXZVec,
    sizeXZ: sizeXZVec,
    uniforms,
    bakeMs,
    stats,
    dispose() {
      fieldTexture.dispose();
      groundAlbedoField.dispose();
    },
  };
}

/**
 * Sample the baked `WorldCouplingFieldHandle` in TSL at `worldPos` (default `positionWorld`).
 * Zero hardcoded scene XYZ coordinates; 100% dual-backend WebGPU + WebGL2 safe.
 */
export function sampleWorldCouplingField(
  field: WorldCouplingFieldHandle,
  worldPos: V3 = positionWorld,
  splashHeightMeters = 0.28,
): WorldCouplingSampleNodes {
  getVolumeNoiseLUT();

  const posXZ = vec2(worldPos.x, worldPos.z);
  const uvXZ = clamp(
    posXZ.sub(field.uniforms.minXZ).mul(field.uniforms.invSizeXZ),
    vec2(0.002, 0.002),
    vec2(0.998, 0.998),
  );

  const rawField = texture(field.fieldTexture, uvXZ);
  const rawGround = texture(field.groundAlbedoField, uvXZ);

  const wetnessSplash = rawField.r;
  const overheadDripAndCanopy = rawField.g;
  const creviceAccum = rawField.b;
  const groundBounceLuma = rawField.a;

  // Decode sqrt-encoded [0, 2.25] sunlit floor/water bounce RGB
  const groundAlbedo = rawGround.rgb.mul(rawGround.rgb).mul(2.25);
  const supportY = field.uniforms.minY.add(rawGround.a.mul(field.uniforms.sizeY));
  const heightAboveSupport = max(float(0), worldPos.y.sub(supportY));

  const instanceVariation = instanceVariationNode();

  // Organic 3D capillary wicking modulation (+/- 4.5cm) so the 0-28cm moisture line is natural
  const wickNoise = lutFbm(
    worldPos.mul(vec3(3.4, 2.2, 3.4)).add(vec3(instanceVariation.w.mul(7.13), 0, 0)),
    2,
  );
  const effectiveHeight = max(float(0), heightAboveSupport.add(wickNoise.mul(0.042)));
  const reachMeters = float(splashHeightMeters).mul(mix(float(0.45), float(1.12), wetnessSplash));
  const capillaryWetness = wetnessSplash.mul(
    float(1).sub(smoothstep(float(0), max(float(0.03), reachMeters), effectiveHeight)),
  );

  return {
    uvXZ,
    wetnessSplash,
    overheadDripAndCanopy,
    creviceAccum,
    groundBounceLuma,
    groundAlbedo,
    supportY,
    heightAboveSupport,
    capillaryWetness,
    instanceVariation,
  };
}

function toFloatNode(v: F | number | undefined, fallback: number): F {
  if (v === undefined) return float(fallback);
  return typeof v === 'number' ? float(v) : v;
}

/**
 * Apply universal Photoreal Cross-Object Matter & History Coupling in TSL:
 * - Per-instance non-cloning weathering, color temperature & roughness variation (`aInstanceVar`)
 * - `0-28cm` capillary moisture darkening, meniscus rim & glossy water-film roughness drop (`R`)
 * - Overhead steel/beam flange gravity rust & rain-wash vertical streaks + dappled canopy modulation (`G`)
 * - Cross-object 3D concave wind-trap grime, damp micro-moss & ochre leaf-dust bridging seams (`B`)
 * - Analytical upward sunlit floor/water diffuse color bleed (`A` + `groundAlbedoField`)
 */
export function applyPhotorealMatterCoupling(
  field: WorldCouplingFieldHandle,
  input: PhotorealMatterCouplingInput,
): MatterCouplingOutput {
  const wPos = input.worldPos ?? positionWorld;
  const wNorm = input.worldNormal ?? normalWorld;
  const splashH = input.splashHeightMeters ?? 0.28;
  const s = sampleWorldCouplingField(field, wPos, splashH);

  const ivar = s.instanceVariation;
  const varAmt = float(input.instanceVariationStrength ?? 1.0);
  const phaseVec = vec3(ivar.w.mul(11.3), ivar.w.mul(5.7), ivar.w.mul(8.9));

  let col = input.color;
  let rough = toFloatNode(input.roughness, 0.62);
  const metal = clamp(toFloatNode(input.metalness, 0.0), 0, 1);

  // 1. Per-instance non-cloning warmth & roughness variation
  const warmthTint = mix(
    vec3(0.955, 0.985, 1.045),
    vec3(1.05, 1.005, 0.94),
    ivar.y.mul(0.5).add(0.5),
  );
  col = col.mul(mix(vec3(1, 1, 1), warmthTint, varAmt.mul(0.65)));
  rough = clamp(rough.add(ivar.z.mul(0.055).mul(varAmt)), 0.045, 1.0);

  const weatherScale = mix(float(1.0), float(0.68).add(ivar.x.mul(0.64)), clamp(varAmt, 0, 1));

  // 2. Overhead drip streaks (strictly under >= 0.68 beam flanges/eaves, fine architectural scale) & Komorebi canopy dapples
  const verticality = smoothstep(float(0.82), float(0.25), abs(wNorm.y));
  const streakCoord = vec3(wPos.x.mul(16.5), wPos.y.mul(0.85), wPos.z.mul(16.5)).add(phaseVec);
  const streakWarp = lutFbm(wPos.mul(2.4).add(phaseVec), 2).mul(0.11);
  const streakNoise = lutFbm(streakCoord.add(vec3(streakWarp, 0, streakWarp)), 3);
  const streakFingers = smoothstep(float(0.32), float(0.78), streakNoise.mul(0.5).add(0.5));
  // Gravity streaks concentrate under upper beam soffits and lower splashback, fading smoothly across clean mid-panels
  const heightEnvelope = max(
    smoothstep(float(1.45), float(2.85), s.heightAboveSupport),
    float(1.0).sub(smoothstep(float(0.15), float(0.95), s.heightAboveSupport)).mul(0.55),
  );
  const overheadDripZone = smoothstep(float(0.68), float(0.94), s.overheadDripAndCanopy);
  const dripStreak = clamp(
    overheadDripZone
      .mul(verticality)
      .mul(streakFingers)
      .mul(heightEnvelope)
      .mul(weatherScale)
      .mul(input.dripStreakStrength ?? 1.0),
    0,
    1,
  );

  const rustWashTint = mix(vec3(0.62, 0.56, 0.50), vec3(0.40, 0.22, 0.11), smoothstep(0.28, 0.88, dripStreak));
  col = mix(col, col.mul(rustWashTint), dripStreak.mul(0.46));
  rough = clamp(mix(rough, float(0.76), dripStreak.mul(0.28)), 0.045, 1.0);

  // Canopy Komorebi dappled light/shadow factor
  const dappleNoise = lutFbm(wPos.mul(vec3(1.45, 0.65, 1.45)), 2).mul(0.5).add(0.5);
  const canopyZone = smoothstep(float(0.18), float(0.72), s.overheadDripAndCanopy);
  const canopyDapple = mix(float(1.0), mix(float(0.78), float(1.12), smoothstep(0.32, 0.68, dappleNoise)), canopyZone.mul(0.65));
  col = col.mul(canopyDapple);

  // 3. Multi-mesh 3D concave wind-trap grime, damp moss & ochre leaf-litter bridging object seams
  const seamHeightMask = float(1).sub(smoothstep(float(0.02), float(0.52), s.heightAboveSupport));
  const clumpNoise = lutFbm(wPos.mul(4.6).add(phaseVec), 3).mul(0.5).add(0.5);
  const crevice = clamp(
    s.creviceAccum
      .mul(seamHeightMask)
      .mul(mix(float(0.55), float(1.15), clumpNoise))
      .mul(weatherScale),
    0,
    1,
  );

  const grimeAmt = clamp(crevice.mul(input.creviceGrimeStrength ?? 1.0), 0, 1);
  // Dark silt grime + warm dried leaf/ochre dust pockets
  const leafSpeck = smoothstep(float(0.64), float(0.86), lutFbm(wPos.mul(11.5).add(phaseVec), 2).mul(0.5).add(0.5));
  const siltAndLeafColor = mix(col.mul(0.52), vec3(0.36, 0.24, 0.12), leafSpeck.mul(0.55));
  col = mix(col, siltAndLeafColor, grimeAmt.mul(0.68));

  // Damp micro-moss thrives where crevice wind-traps AND capillary moisture co-occur
  const mossMask = clamp(
    crevice
      .mul(smoothstep(float(0.18), float(0.72), s.wetnessSplash))
      .mul(smoothstep(float(0.42), float(0.76), clumpNoise))
      .mul(float(1).sub(metal.mul(0.75)))
      .mul(input.mossStrength ?? 0.85),
    0,
    1,
  );
  col = mix(col, vec3(0.13, 0.22, 0.09), mossMask.mul(0.72));
  rough = clamp(mix(rough, float(0.88), max(grimeAmt.mul(0.35), mossMask.mul(0.65))), 0.045, 1.0);

  // 4. Capillary moisture & splash (0-28cm height decay)
  const wetness = clamp(s.capillaryWetness.mul(input.wetnessStrength ?? 1.0), 0, 1);
  const porosity = float(1).sub(metal.mul(0.72));
  const meniscusRim = wetness.mul(float(1).sub(wetness)).mul(4.0).mul(0.14);
  col = col.mul(float(1).sub(wetness.mul(0.42).add(meniscusRim).mul(porosity)));
  rough = clamp(mix(rough, float(0.13), wetness.mul(0.84)), 0.045, 1.0);

  // 5. Analytical upward sunlit floor/water diffuse color bleed
  const bounceFacing = clamp(float(0.68).sub(wNorm.y.mul(0.58)), 0, 1);
  const bounceHeightFalloff = exp(s.heightAboveSupport.negate().mul(1.15));
  const bounceWeight = bounceFacing
    .mul(bounceHeightFalloff)
    .mul(s.groundBounceLuma)
    .mul(float(1).sub(metal.mul(0.65)))
    .mul(input.groundBounceStrength ?? 0.45);
  const indirectBounce = s.groundAlbedo.mul(col.add(vec3(0.18, 0.18, 0.18))).mul(bounceWeight);
  col = col.add(indirectBounce);

  return {
    color: col,
    roughness: rough,
    metalness: metal,
    indirectBounce,
    wetness,
    dripStreak,
    crevice,
    canopyDapple,
  };
}

/**
 * Apply Anime Background-Art (`背景美術`) Gouache & Watercolor Cross-Object Coupling in TSL:
 * - Per-instance poster-color pigment temperature shift (`aInstanceVar`)
 * - Wet-on-wet watercolor backrun bloom (`水彩境界`) & cobalt-aqua capillary wash (`0-28cm`, `R`)
 * - Komorebi sunlit/ultramarine dappled canopy light & mineral umber drip wash (`G`)
 * - Saturated viridian gouache moss & burnt-sienna fallen-leaf seam bridging (`B`)
 * - Warm golden floor / aqua water reflected pigment bounce (`A` + `groundAlbedoField`)
 */
export function applyAnimeWatercolorCoupling(
  field: WorldCouplingFieldHandle,
  input: AnimeWatercolorCouplingInput,
): MatterCouplingOutput {
  const wPos = input.worldPos ?? positionWorld;
  const wNorm = input.worldNormal ?? normalWorld;
  const splashH = input.splashHeightMeters ?? 0.28;
  const s = sampleWorldCouplingField(field, wPos, splashH);

  const ivar = s.instanceVariation;
  const varAmt = float(input.instanceVariationStrength ?? 1.0);
  const phaseVec = vec3(ivar.w.mul(9.7), ivar.w.mul(4.3), ivar.w.mul(7.9));

  let col = input.color;
  let rough = toFloatNode(input.roughness, 0.72);
  const metal = clamp(toFloatNode(input.metalness, 0.0), 0, 1);

  // 1. Poster-color pigment temperature variation (cool cerulean-violet <-> warm cadmium-ochre)
  const gouacheShift = mix(
    vec3(0.93, 0.97, 1.06),
    vec3(1.06, 1.01, 0.92),
    ivar.y.mul(0.5).add(0.5),
  );
  col = col.mul(mix(vec3(1, 1, 1), gouacheShift, varAmt.mul(0.75)));
  rough = clamp(rough.add(ivar.z.mul(0.045).mul(varAmt)), 0.05, 1.0);

  // 2. Komorebi dappled canopy sunlight & hand-painted vertical mineral wash strokes
  const canopyDappleRaw = lutFbm(wPos.mul(vec3(1.25, 0.55, 1.25)), 2).mul(0.5).add(0.5);
  const dappleStep = smoothstep(float(0.38), float(0.62), canopyDappleRaw);
  const komorebiTint = mix(vec3(0.78, 0.86, 1.05), vec3(1.16, 1.05, 0.82), dappleStep);
  const canopyAmt = smoothstep(float(0.15), float(0.72), s.overheadDripAndCanopy).mul(
    input.canopyAndDripStrength ?? 1.0,
  );
  col = col.mul(mix(vec3(1, 1, 1), komorebiTint, clamp(canopyAmt.mul(0.68), 0, 1)));
  const canopyDapple = mix(float(1.0), mix(float(0.84), float(1.12), dappleStep), clamp(canopyAmt, 0, 1));

  const verticality = smoothstep(float(0.80), float(0.24), abs(wNorm.y));
  const washNoise = lutFbm(
    vec3(wPos.x.mul(12.5), wPos.y.mul(0.75), wPos.z.mul(12.5)).add(phaseVec),
    2,
  )
    .mul(0.5)
    .add(0.5);
  const washEnvelope = max(
    smoothstep(float(1.4), float(2.8), s.heightAboveSupport),
    float(1.0).sub(smoothstep(float(0.15), float(0.85), s.heightAboveSupport)).mul(0.5),
  );
  const dripStreak = clamp(
    smoothstep(float(0.68), float(0.94), s.overheadDripAndCanopy)
      .mul(verticality)
      .mul(washEnvelope)
      .mul(smoothstep(float(0.42), float(0.78), washNoise))
      .mul(input.canopyAndDripStrength ?? 1.0),
    0,
    1,
  );
  // Mineral umber / slate watercolor wash stroke
  col = mix(col, col.mul(vec3(0.66, 0.64, 0.74)), dripStreak.mul(0.45));

  // 3. Cross-object gouache viridian moss & warm burnt-sienna fallen-leaf accents across seams
  const seamHeight = float(1).sub(smoothstep(float(0.02), float(0.54), s.heightAboveSupport));
  const brushCluster = lutFbm(wPos.mul(3.6).add(phaseVec), 2).mul(0.5).add(0.5);
  const crevice = clamp(
    s.creviceAccum
      .mul(seamHeight)
      .mul(mix(float(0.6), float(1.2), brushCluster))
      .mul(input.creviceMossStrength ?? 1.0),
    0,
    1,
  );

  // Indigo-violet watercolor contact shadow tint + viridian moss + burnt-sienna leaf dabs
  col = mix(col, col.mul(vec3(0.62, 0.68, 0.84)), crevice.mul(0.48));
  const mossCluster = smoothstep(float(0.40), float(0.68), brushCluster).mul(crevice);
  col = mix(col, vec3(0.16, 0.34, 0.17), mossCluster.mul(0.64));

  const leafDab = smoothstep(
    float(0.70),
    float(0.88),
    lutFbm(wPos.mul(8.5).add(phaseVec), 2).mul(0.5).add(0.5),
  ).mul(crevice);
  col = mix(col, vec3(0.56, 0.30, 0.14), leafDab.mul(0.58));

  // 4. Watercolor wet-on-wet capillary wash & cauliflower backrun rim (0-28cm)
  const wetness = clamp(s.capillaryWetness.mul(input.wetnessStrength ?? 1.0), 0, 1);
  const backrunRim = smoothstep(float(0.12), float(0.32), wetness).mul(
    float(1).sub(smoothstep(float(0.32), float(0.58), wetness)),
  );
  col = mix(col, col.mul(vec3(0.66, 0.76, 0.90)), wetness.mul(0.45));
  col = mix(col, col.mul(vec3(0.52, 0.60, 0.78)), backrunRim.mul(0.32));
  rough = clamp(mix(rough, float(0.16), wetness.mul(0.78)), 0.05, 1.0);

  // 5. Warm sunlit floor / aqua water reflected gouache pigment bounce
  const bounceFacing = clamp(float(0.72).sub(wNorm.y.mul(0.55)), 0, 1);
  const bounceFalloff = exp(s.heightAboveSupport.negate().mul(1.05));
  const bounceWeight = bounceFacing
    .mul(bounceFalloff)
    .mul(s.groundBounceLuma)
    .mul(input.groundBounceStrength ?? 0.50);
  const indirectBounce = s.groundAlbedo.mul(col.add(vec3(0.24, 0.24, 0.26))).mul(bounceWeight);
  col = col.add(indirectBounce);

  return {
    color: col,
    roughness: rough,
    metalness: metal,
    indirectBounce,
    wetness,
    dripStreak,
    crevice,
    canopyDapple,
  };
}

/**
 * Convenience material wiring helper: upgrades an existing `MeshStandardNodeMaterial` or
 * `MeshPhysicalNodeMaterial` in-place with `applyPhotorealMatterCoupling` or `applyAnimeWatercolorCoupling`.
 */
export function wireMaterialToWorldCouplingField(
  material: MeshStandardNodeMaterial | MeshPhysicalNodeMaterial,
  field: WorldCouplingFieldHandle,
  mode: 'photoreal' | 'anime',
  opts?: Partial<PhotorealMatterCouplingInput & AnimeWatercolorCouplingInput>,
): void {
  const baseColorNode = (material.colorNode as V3 | null) ?? vec3(material.color.r, material.color.g, material.color.b);
  const baseRoughNode = (material.roughnessNode as F | null) ?? float(material.roughness);
  const baseMetalNode = (material.metalnessNode as F | null) ?? float(material.metalness);

  const coupled =
    mode === 'photoreal'
      ? applyPhotorealMatterCoupling(field, {
          ...opts,
          color: baseColorNode,
          roughness: baseRoughNode,
          metalness: baseMetalNode,
        })
      : applyAnimeWatercolorCoupling(field, {
          ...opts,
          color: baseColorNode,
          roughness: baseRoughNode,
          metalness: baseMetalNode,
        });

  material.colorNode = coupled.color;
  material.roughnessNode = coupled.roughness;
  material.metalnessNode = coupled.metalness;
  material.needsUpdate = true;
}
