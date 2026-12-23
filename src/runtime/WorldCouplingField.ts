import * as THREE from 'three';
import {
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  Node,
  type NodeBuilder,
  type UniformNode,
} from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  attribute,
  cameraViewMatrix,
  clamp,
  dot,
  exp,
  faceDirection,
  float,
  length,
  max,
  min,
  mix,
  normalViewGeometry,
  normalWorld,
  normalWorldGeometry,
  positionWorld,
  smoothstep,
  sqrt,
  texture,
  transformDirection,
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

export type ContactCouplingMode = 'organic-grow' | 'weathered-rest' | 'clean-gasket';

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
  /** Optional custom filter deciding which meshes contribute to `canopyTopHeightField` (skips floors, water, decals, and tiny foliage by default). */
  readonly canopyInclude?: (mesh: THREE.Mesh) => boolean;
  /** Minimum height above local ground (meters) required to register as overhead canopy/roof/archway cover (default `1.2`). */
  readonly canopyMinHeightMeters?: number;
}

/**
 * Options for {@link sampleOverheadSkyOcclusion}, evaluating camera-invariant 3D sky visibility
 * against the baked top-down `canopyTopHeightField`.
 */
export interface OverheadSkyOcclusionOptions {
  /** Minimum sky-visibility multiplier inside deep covered ceilings/vaults (default `0.14`). */
  readonly minSkyVis?: number;
  /** Vertical clearance `Y_top > worldPos.y + heightThresholdM` required to count as overhead cover (default `0.35`). */
  readonly heightThresholdM?: number;
  /** Near 8-direction sampling ring radius in world meters (default `1.2`). */
  readonly radiusNear?: number;
  /** Far 8-direction sampling ring radius in world meters (default `3.2`). */
  readonly radiusFar?: number;
  /** Horizontal surface-normal push in world meters to avoid wall self-occlusion (default `0.18`). */
  readonly normalBiasM?: number;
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
  readonly activeCanopyHeightCells: number;
  readonly meanGroundBounceLuma: number;
}

export interface WorldCouplingFieldUniforms {
  readonly minXZ: UniformNode<'vec2', THREE.Vector2>;
  readonly sizeXZ: UniformNode<'vec2', THREE.Vector2>;
  readonly invSizeXZ: UniformNode<'vec2', THREE.Vector2>;
  readonly minY: UniformNode<'float', number>;
  readonly sizeY: UniformNode<'float', number>;
  /** Top-down `HalfFloatType` RGBA DataTexture storing `R = Y_top`, `G = coverPresence`, `B = Y_bot`, `A = 1`. */
  readonly canopyTopHeightTex: THREE.DataTexture;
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
  /**
   * 256x256 RGBA8 DataTexture over scene XZ bounds:
   * - `RGB`: supporting floor/terrain world surface normal `(Nx, Ny, Nz) * 0.5 + 0.5`
   * - `A`: downward saturated prop-to-ground albedo bleed weight `[0, 1]` over `0-28cm`
   */
  readonly groundNormalAndBleedField: THREE.DataTexture;
  /**
   * 256x256 RGBA8 DataTexture over scene XZ bounds:
   * - `RGB`: raw unlit local ground intrinsic albedo encoded in `sqrt(clamp(alb, 0, 1))`
   * - `A`: `1.0`
   */
  readonly groundIntrinsicAlbedoField: THREE.DataTexture;
  /**
   * 256x256 RGBA8 DataTexture over scene XZ bounds:
   * - `RGB`: downward saturated prop-to-ground albedo bleed color encoded in `sqrt(clamp(rgb, 0, 1.5) / 1.5)`
   * - `A`: downward bleed weight `[0, 1]`
   */
  readonly propDownwardBleedField: THREE.DataTexture;
  /**
   * 256x256 RGBA16F (`HalfFloatType`) DataTexture over scene XZ bounds:
   * - `R`: maximum overhead roof / archway / eave / canopy world `Y_top(x, z)`
   * - `G`: canopy/structure presence mask (`0` = open sky, `1` = covered)
   * - `B`: minimum overhead underside world `Y_bot(x, z)`
   * - `A`: `1.0`
   */
  readonly canopyTopHeightField: THREE.DataTexture;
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
  /** World-space supporting floor/terrain surface normal `(Nx, Ny, Nz)` at `uvXZ`. */
  readonly groundNormal: V3;
  /** Raw unlit local ground intrinsic linear RGB albedo at `uvXZ`. */
  readonly groundIntrinsicAlbedo: V3;
  /** Downward saturated prop-to-ground albedo bleed irradiance over `0-28cm` around grounded props. */
  readonly propDownwardBleed: V3;
}

export interface PhotorealMatterCouplingInput {
  readonly color: V3;
  readonly roughness?: F | number;
  readonly metalness?: F | number;
  readonly worldPos?: V3;
  readonly worldNormal?: V3;
  /** Tri-zone contact coupling mode (default `'weathered-rest'`). */
  readonly contactMode?: ContactCouplingMode;
  /** RVT normal & root albedo fusion transition height in meters for `'organic-grow'` (default `0.14`). */
  readonly normalBlendHeightMeters?: number;
  /** Optional explicit contact AO scalar node/value (defaults to warning-free `aAutoOcc`/`aOcc` lookup). */
  readonly contactAo?: F | number;
  /** Multi-bounce colored contact AO strength (`0..2`, default `1.0`). */
  readonly contactAoStrength?: number;
  /** Optional existing view-space normal node preserved across `'organic-grow'` RVT normal fusion. */
  readonly baseNormalView?: V3;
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
  /** Tri-zone contact coupling mode (default `'weathered-rest'`). */
  readonly contactMode?: ContactCouplingMode;
  /** RVT normal & root albedo fusion transition height in meters for `'organic-grow'` (default `0.14`). */
  readonly normalBlendHeightMeters?: number;
  /** Optional explicit contact AO scalar node/value (defaults to warning-free `aAutoOcc`/`aOcc` lookup). */
  readonly contactAo?: F | number;
  /** Multi-bounce colored contact AO strength (`0..2`, default `1.0`). */
  readonly contactAoStrength?: number;
  /** Optional existing view-space normal node preserved across `'organic-grow'` RVT normal fusion. */
  readonly baseNormalView?: V3;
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
  readonly normalNode: V3;
  readonly coloredContactOcclusion: V3;
  readonly diffuseBounceIrradiance: V3;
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
const DECAL_PARTICLE_NAME_RE =
  /(?:^|[_\-/])(decal|particle|spark|dust|snow|rain|leaf_card|sprite|vfx)(?:$|[_\-/0-9])/i;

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
 * Warning-free TSL node reading `aAutoOcc` (or `aOcc` fallback) when baked on a geometry,
 * or returning `1.0` without triggering `AttributeNode` warnings on un-baked meshes.
 */
class SafeContactAoNode extends Node {
  static get type(): string {
    return 'SafeContactAoNode';
  }

  constructor() {
    super('float');
    this.global = true;
  }

  override isCacheable(): boolean {
    return false;
  }

  override setup(builder: NodeBuilder): Node {
    const b = builder as NodeBuilder & { hasGeometryAttribute?: (name: string) => boolean };
    if (typeof b.hasGeometryAttribute === 'function') {
      if (b.hasGeometryAttribute('aAutoOcc')) {
        return attribute<'float'>('aAutoOcc', 'float');
      }
      if (b.hasGeometryAttribute('aOcc')) {
        return attribute<'float'>('aOcc', 'float');
      }
    }
    return float(1.0);
  }
}

function safeContactAoNode(): F {
  return new SafeContactAoNode() as unknown as F;
}

function safeNormalize3(v: V3): V3 {
  return v.div(max(length(v), float(1e-4)));
}

function isComposableFloatNode(n: Node): n is F {
  return 'mul' in n && typeof (n as { mul?: unknown }).mul === 'function';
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

/**
 * Pure TSL two-body multi-bounce colored contact occlusion (extending Jiménez 2016
 * interreflection to object-to-ground contact seams):
 * `ρ_pair = sqrt(clamp(objAlbedo, 0.04, 0.90) * clamp(groundAlbedo, 0.04, 0.90))`.
 * Darkens `0-3cm` contact creases cleanly in luminance while enriching chroma into `ρ_obj ⊗ ρ_ground`.
 */
export function computeTwoBodyColoredContactAO(
  aoNode: F | number,
  objAlbedoNode: V3,
  groundAlbedoNode: V3,
  strength: F | number = 1.0,
): V3 {
  const aoRaw = clamp(toFloatNode(aoNode, 1.0), 0.0, 1.0);
  const s = max(float(0.0), toFloatNode(strength, 1.0));
  const ao = clamp(float(1.0).sub(float(1.0).sub(aoRaw).mul(s)), 0.0, 1.0);

  const rhoObj = clamp(objAlbedoNode, vec3(0.04, 0.04, 0.04), vec3(0.90, 0.90, 0.90));
  const rhoGnd = clamp(groundAlbedoNode, vec3(0.04, 0.04, 0.04), vec3(0.90, 0.90, 0.90));
  const rhoPair = sqrt(rhoObj.mul(rhoGnd));

  const a = rhoPair.mul(2.0404).sub(0.3324);
  const b = rhoPair.mul(-4.7951).add(0.6417);
  const c = rhoPair.mul(2.7552).add(0.6903);
  const multi = max(vec3(ao), ao.mul(a).add(b).mul(ao).add(c).mul(ao));
  return clamp(multi, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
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

function extractMeshBleedColorLinear(
  mesh: THREE.Mesh,
  baseAlbedo: readonly [number, number, number],
): [number, number, number] {
  let er = baseAlbedo[0];
  let eg = baseAlbedo[1];
  let eb = baseAlbedo[2];

  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  let emitAccR = 0;
  let emitAccG = 0;
  let emitAccB = 0;
  let emitCount = 0;
  for (const mat of mats) {
    if (!mat) continue;
    const rec = mat as unknown as Record<string, unknown>;
    if (rec.emissive instanceof THREE.Color) {
      const eInt = typeof rec.emissiveIntensity === 'number' ? clampNum(rec.emissiveIntensity, 0, 1.5) : 1.0;
      emitAccR += rec.emissive.r * eInt * 0.45;
      emitAccG += rec.emissive.g * eInt * 0.45;
      emitAccB += rec.emissive.b * eInt * 0.45;
      emitCount++;
    }
  }
  if (emitCount > 0) {
    er += emitAccR / emitCount;
    eg += emitAccG / emitCount;
    eb += emitAccB / emitCount;
  }
  return [clampNum(er, 0.0, 1.5), clampNum(eg, 0.0, 1.5), clampNum(eb, 0.0, 1.5)];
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
  readonly gnx: Float32Array;
  readonly gny: Float32Array;
  readonly gnz: Float32Array;
  readonly propBleedR: Float32Array;
  readonly propBleedG: Float32Array;
  readonly propBleedB: Float32Array;
  readonly propBleedW: Float32Array;
  readonly propBleedMax: Float32Array;
  readonly waterSeed: Uint8Array;
  readonly contactPerimeterSeed: Uint8Array;
  readonly multiMeshPocketSeed: Uint8Array;
  readonly overheadDrip: Float32Array;
  readonly roofShelter: Float32Array;
  readonly canopyShelter: Float32Array;
  readonly canopyTopY: Float32Array;
  readonly canopyBotY: Float32Array;
  readonly canopyPresent: Uint8Array;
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
    gnx: new Float32Array(total),
    gny: new Float32Array(total),
    gnz: new Float32Array(total),
    propBleedR: new Float32Array(total),
    propBleedG: new Float32Array(total),
    propBleedB: new Float32Array(total),
    propBleedW: new Float32Array(total),
    propBleedMax: new Float32Array(total),
    waterSeed: new Uint8Array(total),
    contactPerimeterSeed: new Uint8Array(total),
    multiMeshPocketSeed: new Uint8Array(total),
    overheadDrip: new Float32Array(total),
    roofShelter: new Float32Array(total),
    canopyShelter: new Float32Array(total),
    canopyTopY: new Float32Array(total),
    canopyBotY: new Float32Array(total),
    canopyPresent: new Uint8Array(total),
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

function packWorldCouplingFieldBuffers(
  ws: CouplingGridWorkspace,
  hasWater: boolean,
  hasContact: boolean,
  hasPocket: boolean,
  minY: number,
  sizeY: number,
  fieldRgba: Uint8Array,
  groundRgba: Uint8Array,
  groundNormalBleedRgba: Uint8Array,
  groundIntrinsicRgba: Uint8Array,
  propBleedRgba: Uint8Array,
): {
  readonly activeWetCells: number;
  readonly activeOverheadCells: number;
  readonly activeCreviceCells: number;
  readonly sumBounceLuma: number;
} {
  const {
    N,
    supportY,
    albR,
    albG,
    albB,
    gnx,
    gny,
    gnz,
    propBleedR,
    propBleedG,
    propBleedB,
    propBleedW,
    propBleedMax,
    overheadDrip,
    roofShelter,
    dWaterSq,
    dContactSq,
    dPocketSq,
    rawOverhead,
    litR,
    litG,
    litB,
  } = ws;
  const totalCells = N * N;
  let activeWetCells = 0;
  let activeOverheadCells = 0;
  let activeCreviceCells = 0;
  let sumBounceLuma = 0;
  const inv225 = 1 / 2.25;
  const inv150 = 1 / 1.5;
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

    // Encode groundNormalAndBleedField: RGB = world normal * 0.5 + 0.5, A = downward prop bleed weight [0..1]
    let nx = gnx[i];
    let ny = gny[i];
    let nz = gnz[i];
    const nLenSq = nx * nx + ny * ny + nz * nz;
    if (Math.abs(nLenSq - 1) > 1e-4) {
      if (nLenSq > 1e-12) {
        const invN = 1 / Math.sqrt(nLenSq);
        nx *= invN;
        ny *= invN;
        nz *= invN;
      } else {
        nx = 0;
        ny = 1;
        nz = 0;
      }
    }
    const bleedMaxW = clampNum(propBleedMax[i], 0, 1);
    groundNormalBleedRgba[o4] = encByte(nx * 0.5 + 0.5);
    groundNormalBleedRgba[o4 + 1] = encByte(ny * 0.5 + 0.5);
    groundNormalBleedRgba[o4 + 2] = encByte(nz * 0.5 + 0.5);
    groundNormalBleedRgba[o4 + 3] = encByte(bleedMaxW);

    // Encode raw unblurred groundIntrinsicAlbedoField RGB in sqrt([0..1])
    groundIntrinsicRgba[o4] = encByte(Math.sqrt(clampNum(albR[i], 0, 1)));
    groundIntrinsicRgba[o4 + 1] = encByte(Math.sqrt(clampNum(albG[i], 0, 1)));
    groundIntrinsicRgba[o4 + 2] = encByte(Math.sqrt(clampNum(albB[i], 0, 1)));
    groundIntrinsicRgba[o4 + 3] = 255;

    // Encode propDownwardBleedField RGB in sqrt([0..1.5])
    const bw = propBleedW[i];
    if (bw > 1e-5 && bleedMaxW > 0) {
      const invBw = 1 / bw;
      propBleedRgba[o4] = encByte(Math.sqrt(clampNum(propBleedR[i] * invBw * inv150, 0, 1)));
      propBleedRgba[o4 + 1] = encByte(Math.sqrt(clampNum(propBleedG[i] * invBw * inv150, 0, 1)));
      propBleedRgba[o4 + 2] = encByte(Math.sqrt(clampNum(propBleedB[i] * invBw * inv150, 0, 1)));
      propBleedRgba[o4 + 3] = encByte(bleedMaxW);
    }
  }

  return { activeWetCells, activeOverheadCells, activeCreviceCells, sumBounceLuma };
}

let _cachedWorkspace: CouplingGridWorkspace = createGridWorkspace(256);

const _tmpNormalMat = new THREE.Matrix3();
const BLEED_RADIUS = 0.28;
const BLEED_RADIUS_SQ = BLEED_RADIUS * BLEED_RADIUS;

function rasterizeFloorEntry(
  entry: FloorRasterEntry,
  ws: CouplingGridWorkspace,
  minX: number,
  minZ: number,
  invSizeX: number,
  invSizeZ: number,
  cellSizeX: number,
  cellSizeZ: number,
): boolean {
  const N = ws.N;
  const { supportY, gnx, gny, gnz, albR, albG, albB, waterSeed } = ws;

  const geom = entry.mesh.geometry;
  const pos = geom.getAttribute('position');
  if (!pos || pos.count < 3) return false;
  const idx = geom.getIndex();
  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
  if (triCount <= 0) return false;

  const m = entry.matrixWorld.elements;
  const ax = m[4], ay = m[5], az = m[6];
  const aLen = Math.hypot(ax, ay, az);
  const upNy = aLen > 1e-8 ? ay / aLen : 1;

  // Fast path for flat horizontal BoxGeometry slabs
  if (triCount <= 12 && upNy > 0.999) {
    const ix0 = clampNum(Math.floor((entry.minX - minX) * invSizeX * N), 0, N - 1);
    const ix1 = Math.max(ix0, clampNum(Math.ceil((entry.maxX - minX) * invSizeX * N) - 1, 0, N - 1));
    const iz0 = clampNum(Math.floor((entry.minZ - minZ) * invSizeZ * N), 0, N - 1);
    const iz1 = Math.max(iz0, clampNum(Math.ceil((entry.maxZ - minZ) * invSizeZ * N) - 1, 0, N - 1));
    const surfTopY = entry.maxY;
    let stamped = false;

    for (let iz = iz0; iz <= iz1; iz++) {
      const row = iz * N;
      for (let ix = ix0; ix <= ix1; ix++) {
        const c = row + ix;
        if (entry.isWater) waterSeed[c] = 1;
        if (surfTopY >= supportY[c] - 0.03) {
          supportY[c] = Math.max(supportY[c], surfTopY);
          gnx[c] = 0;
          gny[c] = 1;
          gnz[c] = 0;
          albR[c] = entry.albedoR;
          albG[c] = entry.albedoG;
          albB[c] = entry.albedoB;
          stamped = true;
        }
      }
    }
    return stamped;
  }

  // General triangle rasterizer capturing sloped ramps, embankments & curved terrain normals
  let anyWritten = false;
  const normAttr = geom.getAttribute('normal');
  _tmpNormalMat.getNormalMatrix(entry.matrixWorld);
  const nm = _tmpNormalMat.elements;

  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

    const lx0 = pos.getX(i0), ly0 = pos.getY(i0), lz0 = pos.getZ(i0);
    const lx1 = pos.getX(i1), ly1 = pos.getY(i1), lz1 = pos.getZ(i1);
    const lx2 = pos.getX(i2), ly2 = pos.getY(i2), lz2 = pos.getZ(i2);

    const x0 = m[0] * lx0 + m[4] * ly0 + m[8] * lz0 + m[12];
    const y0 = m[1] * lx0 + m[5] * ly0 + m[9] * lz0 + m[13];
    const z0 = m[2] * lx0 + m[6] * ly0 + m[10] * lz0 + m[14];

    const x1 = m[0] * lx1 + m[4] * ly1 + m[8] * lz1 + m[12];
    const y1 = m[1] * lx1 + m[5] * ly1 + m[9] * lz1 + m[13];
    const z1 = m[2] * lx1 + m[6] * ly1 + m[10] * lz1 + m[14];

    const x2 = m[0] * lx2 + m[4] * ly2 + m[8] * lz2 + m[12];
    const y2 = m[1] * lx2 + m[5] * ly2 + m[9] * lz2 + m[13];
    const z2 = m[2] * lx2 + m[6] * ly2 + m[10] * lz2 + m[14];

    const e1x = x1 - x0, e1y = y1 - y0, e1z = z1 - z0;
    const e2x = x2 - x0, e2y = y2 - y0, e2z = z2 - z0;
    let fnx = e1y * e2z - e1z * e2y;
    let fny = e1z * e2x - e1x * e2z;
    let fnz = e1x * e2y - e1y * e2x;
    const fnLen = Math.hypot(fnx, fny, fnz);
    if (fnLen < 1e-9) continue;
    fnx /= fnLen;
    fny /= fnLen;
    fnz /= fnLen;
    if (fny < 0.45) continue;

    const denom = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2);
    if (Math.abs(denom) < 1e-10) continue;
    const invDenom = 1 / denom;

    let n0x = fnx, n0y = fny, n0z = fnz;
    let n1x = fnx, n1y = fny, n1z = fnz;
    let n2x = fnx, n2y = fny, n2z = fnz;
    if (normAttr) {
      const vx0 = normAttr.getX(i0), vy0 = normAttr.getY(i0), vz0 = normAttr.getZ(i0);
      const tnx0 = nm[0] * vx0 + nm[3] * vy0 + nm[6] * vz0;
      const tny0 = nm[1] * vx0 + nm[4] * vy0 + nm[7] * vz0;
      const tnz0 = nm[2] * vx0 + nm[5] * vy0 + nm[8] * vz0;
      const l0 = Math.hypot(tnx0, tny0, tnz0);
      if (l0 > 1e-6 && (tnx0 * fnx + tny0 * fny + tnz0 * fnz) / l0 > 0.25) {
        n0x = tnx0 / l0; n0y = tny0 / l0; n0z = tnz0 / l0;
      }

      const vx1 = normAttr.getX(i1), vy1 = normAttr.getY(i1), vz1 = normAttr.getZ(i1);
      const tnx1 = nm[0] * vx1 + nm[3] * vy1 + nm[6] * vz1;
      const tny1 = nm[1] * vx1 + nm[4] * vy1 + nm[7] * vz1;
      const tnz1 = nm[2] * vx1 + nm[5] * vy1 + nm[8] * vz1;
      const l1 = Math.hypot(tnx1, tny1, tnz1);
      if (l1 > 1e-6 && (tnx1 * fnx + tny1 * fny + tnz1 * fnz) / l1 > 0.25) {
        n1x = tnx1 / l1; n1y = tny1 / l1; n1z = tnz1 / l1;
      }

      const vx2 = normAttr.getX(i2), vy2 = normAttr.getY(i2), vz2 = normAttr.getZ(i2);
      const tnx2 = nm[0] * vx2 + nm[3] * vy2 + nm[6] * vz2;
      const tny2 = nm[1] * vx2 + nm[4] * vy2 + nm[7] * vz2;
      const tnz2 = nm[2] * vx2 + nm[5] * vy2 + nm[8] * vz2;
      const l2 = Math.hypot(tnx2, tny2, tnz2);
      if (l2 > 1e-6 && (tnx2 * fnx + tny2 * fny + tnz2 * fnz) / l2 > 0.25) {
        n2x = tnx2 / l2; n2y = tny2 / l2; n2z = tnz2 / l2;
      }
    }

    const triMinX = Math.min(x0, x1, x2);
    const triMaxX = Math.max(x0, x1, x2);
    const triMinZ = Math.min(z0, z1, z2);
    const triMaxZ = Math.max(z0, z1, z2);
    const ix0 = clampNum(Math.floor((triMinX - minX) * invSizeX * N), 0, N - 1);
    const ix1 = Math.max(ix0, clampNum(Math.ceil((triMaxX - minX) * invSizeX * N) - 1, 0, N - 1));
    const iz0 = clampNum(Math.floor((triMinZ - minZ) * invSizeZ * N), 0, N - 1);
    const iz1 = Math.max(iz0, clampNum(Math.ceil((triMaxZ - minZ) * invSizeZ * N) - 1, 0, N - 1));

    for (let iz = iz0; iz <= iz1; iz++) {
      const wz = minZ + (iz + 0.5) * cellSizeZ;
      const row = iz * N;
      for (let ix = ix0; ix <= ix1; ix++) {
        const wx = minX + (ix + 0.5) * cellSizeX;
        const w0 = ((z1 - z2) * (wx - x2) + (x2 - x1) * (wz - z2)) * invDenom;
        const w1 = ((z2 - z0) * (wx - x2) + (x0 - x2) * (wz - z2)) * invDenom;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;

        const cw0 = w0 > 0 ? w0 : 0;
        const cw1 = w1 > 0 ? w1 : 0;
        const cw2 = w2 > 0 ? w2 : 0;
        const wSum = cw0 + cw1 + cw2;
        if (wSum <= 1e-8) continue;
        const invSum = 1 / wSum;
        const bw0 = cw0 * invSum;
        const bw1 = cw1 * invSum;
        const bw2 = cw2 * invSum;

        const wy = bw0 * y0 + bw1 * y1 + bw2 * y2;
        let nx = bw0 * n0x + bw1 * n1x + bw2 * n2x;
        let ny = bw0 * n0y + bw1 * n1y + bw2 * n2y;
        let nz = bw0 * n0z + bw1 * n1z + bw2 * n2z;
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen > 1e-6) {
          nx /= nLen;
          ny /= nLen;
          nz /= nLen;
        } else {
          nx = fnx;
          ny = fny;
          nz = fnz;
        }

        const c = row + ix;
        if (entry.isWater) waterSeed[c] = 1;
        const isHigherSurface = wy > supportY[c] + 0.015;
        const isBetterCoplanar = wy >= supportY[c] - 0.03 && (entry.isWater || ny >= gny[c] - 0.02);
        if (isHigherSurface || isBetterCoplanar) {
          supportY[c] = Math.max(supportY[c], wy);
          gnx[c] = nx;
          gny[c] = ny;
          gnz[c] = nz;
          albR[c] = entry.albedoR;
          albG[c] = entry.albedoG;
          albB[c] = entry.albedoB;
          anyWritten = true;
        }
      }
    }
  }
  return anyWritten;
}

function stampPropDownwardBleed(
  pr: ScannedProxy,
  ws: CouplingGridWorkspace,
  ix0: number,
  ix1: number,
  iz0: number,
  iz1: number,
  refFloorY: number,
  minX: number,
  minZ: number,
  cellSizeX: number,
  cellSizeZ: number,
  radCellsX: number,
  radCellsZ: number,
): void {
  const N = ws.N;
  const { propBleedR, propBleedG, propBleedB, propBleedW, propBleedMax } = ws;
  const br = pr.bleedR;
  const bg = pr.bleedG;
  const bb = pr.bleedB;
  const maxC = Math.max(br, bg, bb);
  const minC = Math.min(br, bg, bb);
  const sat = (maxC - minC) / Math.max(maxC, 0.08);
  const luma = 0.2126 * br + 0.7152 * bg + 0.0722 * bb;
  const heightProx = clampNum(1 - Math.max(0, pr.minY - refFloorY) / 0.55, 0, 1);
  const emitStrength = clampNum((sat * 0.92 + Math.max(0, luma - 0.35) * 0.32) * heightProx, 0, 1);
  if (emitStrength <= 0.12) return;

  const bx0 = Math.max(0, ix0 - radCellsX);
  const bx1 = Math.min(N - 1, ix1 + radCellsX);
  const bz0 = Math.max(0, iz0 - radCellsZ);
  const bz1 = Math.min(N - 1, iz1 + radCellsZ);
  for (let iz = bz0; iz <= bz1; iz++) {
    const wz = minZ + (iz + 0.5) * cellSizeZ;
    const dz = wz < pr.minZ ? pr.minZ - wz : wz > pr.maxZ ? wz - pr.maxZ : 0;
    const dzSq = dz * dz;
    if (dzSq >= BLEED_RADIUS_SQ) continue;
    const row = iz * N;
    for (let ix = bx0; ix <= bx1; ix++) {
      const wx = minX + (ix + 0.5) * cellSizeX;
      const dx = wx < pr.minX ? pr.minX - wx : wx > pr.maxX ? wx - pr.maxX : 0;
      const dSq = dx * dx + dzSq;
      if (dSq >= BLEED_RADIUS_SQ) continue;
      const t = 1 - Math.sqrt(dSq) / BLEED_RADIUS;
      const w = t * t * (3 - 2 * t) * emitStrength;
      const c = row + ix;
      propBleedR[c] += br * w;
      propBleedG[c] += bg * w;
      propBleedB[c] += bb * w;
      propBleedW[c] += w;
      if (w > propBleedMax[c]) propBleedMax[c] = w;
    }
  }
}

function makeFieldDataTexture(data: Uint8Array, N: number, name: string): THREE.DataTexture {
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
}

function acquireGridWorkspace(N: number): CouplingGridWorkspace {
  if (_cachedWorkspace.N !== N) {
    _cachedWorkspace = createGridWorkspace(N);
  }
  const ws = _cachedWorkspace;
  ws.supportY.fill(-1e9);
  ws.albR.fill(0.26);
  ws.albG.fill(0.25);
  ws.albB.fill(0.23);
  ws.gnx.fill(0);
  ws.gny.fill(1);
  ws.gnz.fill(0);
  ws.propBleedR.fill(0);
  ws.propBleedG.fill(0);
  ws.propBleedB.fill(0);
  ws.propBleedW.fill(0);
  ws.propBleedMax.fill(0);
  ws.waterSeed.fill(0);
  ws.contactPerimeterSeed.fill(0);
  ws.multiMeshPocketSeed.fill(0);
  ws.overheadDrip.fill(0);
  ws.roofShelter.fill(0);
  ws.canopyShelter.fill(0);
  ws.canopyTopY.fill(-1e9);
  ws.canopyBotY.fill(1e9);
  ws.canopyPresent.fill(0);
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
  readonly canopyEligible: boolean;
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  readonly albedoR: number;
  readonly albedoG: number;
  readonly albedoB: number;
  readonly bleedR: number;
  readonly bleedG: number;
  readonly bleedB: number;
}

interface FloorRasterEntry {
  readonly mesh: THREE.Mesh;
  readonly matrixWorld: THREE.Matrix4;
  readonly isWater: boolean;
  readonly isFallbackSolid: boolean;
  readonly albedoR: number;
  readonly albedoG: number;
  readonly albedoB: number;
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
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

function isCanopyEligibleMesh(
  mesh: THREE.Mesh,
  kind: 'water' | 'floor' | 'foliage' | 'solid',
  canopyInclude?: (mesh: THREE.Mesh) => boolean,
): boolean {
  if (kind === 'floor' || kind === 'water') return false;
  const ud = mesh.userData as Record<string, unknown> | undefined;
  if (
    ud?.attachment === 'decal' ||
    ud?.role === 'decal' ||
    ud?.isDecal === true ||
    ud?.isParticle === true
  ) {
    return false;
  }
  if (mesh.name && DECAL_PARTICLE_NAME_RE.test(mesh.name)) return false;
  if (canopyInclude) return canopyInclude(mesh) === true;
  return true;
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
  const floorEntries: FloorRasterEntry[] = [];
  const fallbackFloorEntries: FloorRasterEntry[] = [];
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
    const baseAlb = extractMeshAlbedoLinear(obj, preWater);
    const [albedoR, albedoG, albedoB] = baseAlb;
    const [bleedR, bleedG, bleedB] = extractMeshBleedColorLinear(obj, baseAlb);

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
        const canopyEligible = isCanopyEligibleMesh(obj, kind, options.canopyInclude);
        if (kind === 'water') waterSurfaces++;
        else if (kind === 'floor') floorSurfaces++;

        if (kind === 'floor' || kind === 'water') {
          floorEntries.push({
            mesh: obj,
            matrixWorld: worldMat.clone(),
            isWater: kind === 'water',
            isFallbackSolid: false,
            albedoR,
            albedoG,
            albedoB,
            minX: tmpWorldBox[0],
            minY: tmpWorldBox[1],
            minZ: tmpWorldBox[2],
            maxX: tmpWorldBox[3],
            maxY: tmpWorldBox[4],
            maxZ: tmpWorldBox[5],
          });
        } else if (kind === 'solid' && Math.max(wsx, wsz) >= 2.0 && wsy <= 0.8) {
          fallbackFloorEntries.push({
            mesh: obj,
            matrixWorld: worldMat.clone(),
            isWater: false,
            isFallbackSolid: true,
            albedoR,
            albedoG,
            albedoB,
            minX: tmpWorldBox[0],
            minY: tmpWorldBox[1],
            minZ: tmpWorldBox[2],
            maxX: tmpWorldBox[3],
            maxY: tmpWorldBox[4],
            maxZ: tmpWorldBox[5],
          });
        }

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
            canopyEligible,
            minX,
            minY,
            minZ,
            maxX,
            maxY,
            maxZ,
            albedoR,
            albedoG,
            albedoB,
            bleedR,
            bleedG,
            bleedB,
          });
        }
      }
    } else {
      transformLocalBoxToWorld(fullLocal, 0, obj.matrixWorld, tmpWorldBox, 0);
      const wsx = tmpWorldBox[3] - tmpWorldBox[0];
      const wsy = tmpWorldBox[4] - tmpWorldBox[1];
      const wsz = tmpWorldBox[5] - tmpWorldBox[2];
      const { kind, explicitBeamHint } = classifyMeshKind(obj, wsx, wsy, wsz);
      const canopyEligible = isCanopyEligibleMesh(obj, kind, options.canopyInclude);
      if (kind === 'water') waterSurfaces++;
      else if (kind === 'floor') floorSurfaces++;

      if (kind === 'floor' || kind === 'water') {
        floorEntries.push({
          mesh: obj,
          matrixWorld: obj.matrixWorld,
          isWater: kind === 'water',
          isFallbackSolid: false,
          albedoR,
          albedoG,
          albedoB,
          minX: tmpWorldBox[0],
          minY: tmpWorldBox[1],
          minZ: tmpWorldBox[2],
          maxX: tmpWorldBox[3],
          maxY: tmpWorldBox[4],
          maxZ: tmpWorldBox[5],
        });
      } else if (kind === 'solid' && Math.max(wsx, wsz) >= 2.0 && wsy <= 0.8) {
        fallbackFloorEntries.push({
          mesh: obj,
          matrixWorld: obj.matrixWorld,
          isWater: false,
          isFallbackSolid: true,
          albedoR,
          albedoG,
          albedoB,
          minX: tmpWorldBox[0],
          minY: tmpWorldBox[1],
          minZ: tmpWorldBox[2],
          maxX: tmpWorldBox[3],
          maxY: tmpWorldBox[4],
          maxZ: tmpWorldBox[5],
        });
      }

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
          canopyEligible,
          minX,
          minY,
          minZ,
          maxX,
          maxY,
          maxZ,
          albedoR,
          albedoG,
          albedoB,
          bleedR,
          bleedG,
          bleedB,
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
    canopyTopY,
    canopyBotY,
    canopyPresent,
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

  // Pass 1: Establish local support floor / platform / water elevation, surface normals & intrinsic albedo
  let anyFloorStamped = false;
  for (let f = 0; f < floorEntries.length; f++) {
    if (rasterizeFloorEntry(floorEntries[f], ws, minX, minZ, invSizeX, invSizeZ, cellSizeX, cellSizeZ)) {
      anyFloorStamped = true;
    }
  }

  // Fallback for scenes where ground was modeled as a generic solid slab without 'ground' tag
  if (!anyFloorStamped) {
    for (let f = 0; f < fallbackFloorEntries.length; f++) {
      const fe = fallbackFloorEntries[f];
      if (fe.minY <= sceneMinY + 0.6) {
        rasterizeFloorEntry(fe, ws, minX, minZ, invSizeX, invSizeZ, cellSizeX, cellSizeZ);
      }
    }
  }

  // Fill any uncovered cells with nearest/minimum support elevation
  for (let i = 0; i < totalCells; i++) {
    if (supportY[i] < -1e8) {
      supportY[i] = sceneMinY;
    }
  }

  // Pass 2: Classify overhead beams/roofs/canopies vs grounded obstacle contacts, wind traps & downward prop bleed
  let overheadOccluders = 0;
  let canopyOccluders = 0;
  let obstacleProxies = 0;

  const radCellsX = Math.max(1, Math.ceil(BLEED_RADIUS / cellSizeX));
  const radCellsZ = Math.max(1, Math.ceil(BLEED_RADIUS / cellSizeZ));
  const canopyMinH = Math.max(0.4, options.canopyMinHeightMeters ?? 1.2);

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
      const fsx = pr.maxX - pr.minX;
      const fsz = pr.maxZ - pr.minZ;
      if (pr.maxY > refFloorY + 0.75) {
        canopyOccluders++;
        const stampTop =
          pr.canopyEligible &&
          pr.maxY > refFloorY + canopyMinH &&
          pr.minY > refFloorY + 0.55 &&
          Math.max(fsx, fsz) >= 0.85;
        for (let iz = iz0; iz <= iz1; iz++) {
          const row = iz * N;
          for (let ix = ix0; ix <= ix1; ix++) {
            const c = row + ix;
            // Canopy shelter occupies [0.18, 0.56] so Komorebi dapples separate cleanly from >= 0.72 steel drip lines
            canopyShelter[c] = Math.min(0.56, canopyShelter[c] + 0.30);
            if (stampTop) {
              if (pr.maxY > canopyTopY[c]) canopyTopY[c] = pr.maxY;
              if (pr.minY < canopyBotY[c]) canopyBotY[c] = pr.minY;
              canopyPresent[c] = 1;
            }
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
      if (pr.minY <= refFloorY + 0.55) {
        stampPropDownwardBleed(pr, ws, ix0, ix1, iz0, iz1, refFloorY, minX, minZ, cellSizeX, cellSizeZ, radCellsX, radCellsZ);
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
      const stampTop = pr.canopyEligible && pr.maxY > refFloorY + canopyMinH && pr.minY > refFloorY + 0.55;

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
          if (stampTop) {
            if (pr.maxY > canopyTopY[c]) canopyTopY[c] = pr.maxY;
            if (pr.minY < canopyBotY[c]) canopyBotY[c] = pr.minY;
            canopyPresent[c] = 1;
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
      stampPropDownwardBleed(pr, ws, ix0, ix1, iz0, iz1, refFloorY, minX, minZ, cellSizeX, cellSizeZ, radCellsX, radCellsZ);
    } else if (pr.minY <= refFloorY + 0.55 && pr.maxY >= refFloorY + 0.04) {
      stampPropDownwardBleed(pr, ws, ix0, ix1, iz0, iz1, refFloorY, minX, minZ, cellSizeX, cellSizeZ, radCellsX, radCellsZ);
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
  const groundNormalBleedRgba = new Uint8Array(totalCells * 4);
  const groundIntrinsicRgba = new Uint8Array(totalCells * 4);
  const propBleedRgba = new Uint8Array(totalCells * 4);

  const {
    activeWetCells,
    activeOverheadCells,
    activeCreviceCells,
    sumBounceLuma,
  } = packWorldCouplingFieldBuffers(
    ws,
    hasWater,
    hasContact,
    hasPocket,
    minY,
    sizeY,
    fieldRgba,
    groundRgba,
    groundNormalBleedRgba,
    groundIntrinsicRgba,
    propBleedRgba,
  );

  const fieldTexture = makeFieldDataTexture(fieldRgba, N, 'runtime/world-coupling-field');
  const groundAlbedoField = makeFieldDataTexture(groundRgba, N, 'runtime/world-ground-albedo-field');
  const groundNormalAndBleedField = makeFieldDataTexture(
    groundNormalBleedRgba,
    N,
    'runtime/world-ground-normal-bleed-field',
  );
  const groundIntrinsicAlbedoField = makeFieldDataTexture(
    groundIntrinsicRgba,
    N,
    'runtime/world-ground-intrinsic-albedo-field',
  );
  const propDownwardBleedField = makeFieldDataTexture(
    propBleedRgba,
    N,
    'runtime/world-prop-downward-bleed-field',
  );

  const canopyRgba16 = new Uint16Array(totalCells * 4);
  const hfUncovered = THREE.DataUtils.toHalfFloat(clampNum(minY - 1.0, -60000, 60000));
  const hfZero = THREE.DataUtils.toHalfFloat(0);
  const hfOne = THREE.DataUtils.toHalfFloat(1);
  let activeCanopyHeightCells = 0;
  for (let i = 0; i < totalCells; i++) {
    const o4 = i * 4;
    if (canopyPresent[i] === 0) {
      canopyRgba16[o4] = hfUncovered;
      canopyRgba16[o4 + 1] = hfZero;
      canopyRgba16[o4 + 2] = hfUncovered;
      canopyRgba16[o4 + 3] = hfOne;
    } else {
      activeCanopyHeightCells++;
      canopyRgba16[o4] = THREE.DataUtils.toHalfFloat(clampNum(canopyTopY[i], -60000, 60000));
      canopyRgba16[o4 + 1] = hfOne;
      canopyRgba16[o4 + 2] = THREE.DataUtils.toHalfFloat(clampNum(canopyBotY[i], -60000, 60000));
      canopyRgba16[o4 + 3] = hfOne;
    }
  }
  const canopyTopHeightField = new THREE.DataTexture(
    canopyRgba16,
    N,
    N,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  canopyTopHeightField.name = 'runtime/world-canopy-top-height-field';
  canopyTopHeightField.wrapS = THREE.ClampToEdgeWrapping;
  canopyTopHeightField.wrapT = THREE.ClampToEdgeWrapping;
  canopyTopHeightField.minFilter = THREE.LinearFilter;
  canopyTopHeightField.magFilter = THREE.LinearFilter;
  canopyTopHeightField.generateMipmaps = false;
  canopyTopHeightField.unpackAlignment = 1;
  canopyTopHeightField.colorSpace = THREE.NoColorSpace;
  canopyTopHeightField.needsUpdate = true;

  const minXZVec = new THREE.Vector2(minX, minZ);
  const sizeXZVec = new THREE.Vector2(sizeX, sizeZ);
  const invSizeXZVec = new THREE.Vector2(invSizeX, invSizeZ);

  const uniforms: WorldCouplingFieldUniforms = {
    minXZ: uniform(minXZVec),
    sizeXZ: uniform(sizeXZVec),
    invSizeXZ: uniform(invSizeXZVec),
    minY: uniform(minY),
    sizeY: uniform(sizeY),
    canopyTopHeightTex: canopyTopHeightField,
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
    activeCanopyHeightCells,
    meanGroundBounceLuma: Math.round((sumBounceLuma / totalCells) * 1000) / 1000,
  };

  return {
    fieldTexture,
    couplingTexture: fieldTexture,
    groundAlbedoField,
    groundNormalAndBleedField,
    groundIntrinsicAlbedoField,
    propDownwardBleedField,
    canopyTopHeightField,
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
      groundNormalAndBleedField.dispose();
      groundIntrinsicAlbedoField.dispose();
      propDownwardBleedField.dispose();
      canopyTopHeightField.dispose();
    },
  };
}

// Self-contained module-load JIT warmup so first 256x256 bake avoids cold V8 OSR tier-up stall
try {
  const warmGroup = new THREE.Group();
  const gFloor = new THREE.BoxGeometry(2, 0.1, 2);
  const mFloor = new THREE.MeshStandardMaterial({ color: 0x888888 });
  const warmFloor = new THREE.Mesh(gFloor, mFloor);
  warmFloor.name = 'warm_floor';
  warmFloor.userData.attachment = 'ground';

  const gProp = new THREE.BoxGeometry(0.4, 0.5, 0.4);
  const mProp = new THREE.MeshStandardMaterial({ color: 0xe05020 });
  const warmProp = new THREE.Mesh(gProp, mProp);
  warmProp.name = 'warm_prop';
  warmProp.position.set(0, 0.3, 0);

  const gSlope = new THREE.PlaneGeometry(1, 1);
  const mSlope = new THREE.MeshStandardMaterial({ color: 0xa05030 });
  const warmSlope = new THREE.Mesh(gSlope, mSlope);
  warmSlope.name = 'warm_slope';
  warmSlope.userData.attachment = 'ground';
  warmSlope.rotation.x = -1.2;

  const gRoof = new THREE.BoxGeometry(1.4, 0.2, 1.4);
  const warmRoof = new THREE.Mesh(gRoof, mProp);
  warmRoof.name = 'warm_roof';
  warmRoof.position.set(0, 2.2, 0);

  warmGroup.add(warmFloor, warmProp, warmSlope, warmRoof);
  const warmField = buildWorldCouplingField(warmGroup, { resolution: 64 });
  warmField.dispose();
  gFloor.dispose();
  mFloor.dispose();
  gProp.dispose();
  mProp.dispose();
  gSlope.dispose();
  mSlope.dispose();
  gRoof.dispose();
  _cachedWorkspace = createGridWorkspace(256);
} catch {
  /* ignore */
}

const CANOPY_RING_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.70710678, 0.70710678],
  [-0.70710678, 0.70710678],
  [0.70710678, -0.70710678],
  [-0.70710678, -0.70710678],
];

/**
 * Pure camera-invariant 3D TSL overhead sky-visibility factor in `[minSkyVis, 1.0]`.
 *
 * Queries the top-down `canopyTopHeightField` at the fragment center plus 8 cardinal/diagonal
 * offsets across near (`radiusNear`, default `1.2m`) and far (`radiusFar`, default `3.2m`) rings
 * to distinguish deep stone archway vaults and under-eave overhangs from shallow exterior ledges.
 * Downward-facing ceilings (`N.y <= -0.35`) attenuate strongest toward `minSkyVis` (`0.14`),
 * vertical interior tunnel walls attenuate to `~0.25–0.42`, and open-sky surfaces return `1.0`.
 */
export function sampleOverheadSkyOcclusion(
  worldPos: V3,
  worldNormal: V3,
  fieldUniforms: WorldCouplingFieldUniforms | WorldCouplingFieldHandle,
  opts: OverheadSkyOcclusionOptions = {},
): F {
  const u = 'uniforms' in fieldUniforms ? fieldUniforms.uniforms : fieldUniforms;
  const minSkyVis = clampNum(opts.minSkyVis ?? 0.14, 0.02, 1.0);
  const threshold = Math.max(0.05, opts.heightThresholdM ?? 0.35);
  const radiusNear = Math.max(0.2, opts.radiusNear ?? 1.2);
  const radiusFar = Math.max(radiusNear + 0.2, opts.radiusFar ?? 3.2);
  const normalBiasM = clampNum(opts.normalBiasM ?? 0.18, 0.0, 0.5);

  const canopyTex = texture(u.canopyTopHeightTex);

  const occludeFn = Fn(() => {
    const N = safeNormalize3(worldNormal);
    const queryXZ = vec2(worldPos.x, worldPos.z).add(vec2(N.x, N.z).mul(normalBiasM));

    const sampleCoverAt = (xz: V2): F => {
      const uvRaw = xz.sub(u.minXZ).mul(u.invSizeXZ);
      const inBounds = uvRaw.x
        .greaterThanEqual(0.0)
        .and(uvRaw.x.lessThanEqual(1.0))
        .and(uvRaw.y.greaterThanEqual(0.0))
        .and(uvRaw.y.lessThanEqual(1.0))
        .select(float(1.0), float(0.0));
      const uvClamped = clamp(uvRaw, vec2(0.002, 0.002), vec2(0.998, 0.998));
      // Explicit mip level 0 keeps sampling WGSL-uniformity-safe inside If() on WebGPU & WebGL2.
      const tap = canopyTex.sample(uvClamped).level(float(0));
      const heightAbove = smoothstep(
        float(threshold * 0.45),
        float(threshold * 1.05),
        tap.r.sub(worldPos.y),
      );
      const presentMask = smoothstep(float(0.15), float(0.65), tap.g);
      return heightAbove.mul(presentMask).mul(inBounds);
    };

    const c0 = sampleCoverAt(queryXZ);
    const skyVisVar = float(1.0).toVar();

    If(c0.greaterThan(0.005), () => {
      let nearSum: F = float(0.0);
      let farSum: F = float(0.0);
      for (let i = 0; i < 4; i++) {
        const [dxN, dzN] = CANOPY_RING_DIRS[i];
        nearSum = nearSum.add(sampleCoverAt(queryXZ.add(vec2(dxN * radiusNear, dzN * radiusNear))));
        const [dxF, dzF] = CANOPY_RING_DIRS[i + 4];
        farSum = farSum.add(sampleCoverAt(queryXZ.add(vec2(dxF * radiusFar, dzF * radiusFar))));
      }
      const nearFrac = nearSum.mul(0.25);
      const farFrac = farSum.mul(0.25);
      const enclosure = clamp(
        c0.mul(0.25).add(nearFrac.mul(0.50)).add(farFrac.mul(0.25)),
        0.0,
        1.0,
      );

      const minVis = float(minSkyVis);
      const ceilEnc = smoothstep(float(0.20), float(0.78), enclosure);
      const visCeil = mix(float(1.0), minVis, ceilEnc);

      const wallMinVis = mix(minVis, float(1.0), 0.18);
      const wallEnc = smoothstep(float(0.22), float(0.75), enclosure);
      const visWall = mix(float(1.0), wallMinVis, wallEnc);

      const floorMinVis = mix(minVis, float(1.0), 0.34);
      const floorEnc = smoothstep(float(0.25), float(0.85), enclosure);
      const visFloor = mix(float(1.0), floorMinVis, floorEnc);

      const visNonCeil = mix(visWall, visFloor, smoothstep(float(0.15), float(0.85), N.y));
      const rawVis = mix(visNonCeil, visCeil, smoothstep(float(0.05), float(-0.35), N.y));
      skyVisVar.assign(clamp(mix(float(1.0), rawVis, c0), minVis, float(1.0)));
    });

    return skyVisVar;
  });

  return occludeFn();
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
  const rawNormalBleed = texture(field.groundNormalAndBleedField, uvXZ);
  const rawIntrinsic = texture(field.groundIntrinsicAlbedoField, uvXZ);
  const rawPropBleed = texture(field.propDownwardBleedField, uvXZ);

  const wetnessSplash = rawField.r;
  const overheadDripAndCanopy = rawField.g;
  const creviceAccum = rawField.b;
  const groundBounceLuma = rawField.a;

  // Decode sqrt-encoded [0, 2.25] sunlit floor/water bounce RGB
  const groundAlbedo = rawGround.rgb.mul(rawGround.rgb).mul(2.25);
  const supportY = field.uniforms.minY.add(rawGround.a.mul(field.uniforms.sizeY));
  const heightAboveSupport = max(float(0), worldPos.y.sub(supportY));

  const groundNormal = safeNormalize3(rawNormalBleed.rgb.mul(2.0).sub(1.0));
  const bleedWeight = rawNormalBleed.a;
  const groundIntrinsicAlbedo = rawIntrinsic.rgb.mul(rawIntrinsic.rgb);
  const propDownwardBleed = rawPropBleed.rgb.mul(rawPropBleed.rgb).mul(1.5).mul(bleedWeight);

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
    groundNormal,
    groundIntrinsicAlbedo,
    propDownwardBleed,
  };
}

function toFloatNode(v: F | number | undefined, fallback: number): F {
  if (v === undefined) return float(fallback);
  return typeof v === 'number' ? float(v) : v;
}

interface TriZoneBaseInput {
  readonly worldNormal?: V3;
  readonly contactMode?: ContactCouplingMode;
  readonly normalBlendHeightMeters?: number;
  readonly contactAo?: F | number;
  readonly contactAoStrength?: number;
  readonly baseNormalView?: V3;
  readonly groundBounceStrength?: number;
}

function resolveZone1Fusion(
  s: WorldCouplingSampleNodes,
  wPos: V3,
  phaseVec: V3,
  col: V3,
  input: TriZoneBaseInput,
): {
  readonly contactMode: ContactCouplingMode;
  readonly color: V3;
  readonly normalNode: V3;
  readonly activeWorldNormal: V3;
} {
  const contactMode: ContactCouplingMode = input.contactMode ?? 'weathered-rest';
  const normalBlendH = Math.max(0.02, input.normalBlendHeightMeters ?? 0.14);

  if (contactMode === 'organic-grow') {
    const geomWorldNormal = safeNormalize3(
      input.worldNormal && input.worldNormal !== normalWorld
        ? input.worldNormal
        : normalWorldGeometry.mul(faceDirection),
    );
    const organicWarp = lutFbm(wPos.mul(vec3(6.2, 4.0, 6.2)).add(phaseVec), 2);
    const effNormalH = float(normalBlendH).mul(float(1.0).add(organicWarp.mul(0.24)));
    const normalFuseWeight = float(1.0).sub(
      smoothstep(float(0.0), max(float(0.02), effNormalH), s.heightAboveSupport),
    );
    const blendedWorldNormal = safeNormalize3(mix(geomWorldNormal, s.groundNormal, normalFuseWeight));
    const groundViewNormal = safeNormalize3(transformDirection(s.groundNormal, cameraViewMatrix));
    const normalNode = input.baseNormalView
      ? safeNormalize3(mix(input.baseNormalView, groundViewNormal, normalFuseWeight))
      : safeNormalize3(transformDirection(blendedWorldNormal, cameraViewMatrix));

    const effRootH = float(Math.max(0.15, normalBlendH)).mul(float(1.0).add(organicWarp.mul(0.22)));
    const rootLin = float(1.0).sub(
      smoothstep(float(0.0), max(float(0.02), effRootH), s.heightAboveSupport),
    );
    const rootAlbedoWeight = rootLin.mul(sqrt(max(float(0.0), rootLin)));
    const fusedCol = mix(col, s.groundIntrinsicAlbedo, rootAlbedoWeight.mul(0.95));

    return {
      contactMode,
      color: fusedCol,
      normalNode,
      activeWorldNormal: blendedWorldNormal,
    };
  }

  return {
    contactMode,
    color: col,
    normalNode: input.baseNormalView ?? safeNormalize3(normalViewGeometry.mul(faceDirection)),
    activeWorldNormal: input.worldNormal ?? normalWorld,
  };
}

function applyZone2GroundDeposit(
  s: WorldCouplingSampleNodes,
  wPos: V3,
  phaseVec: V3,
  col: V3,
  wetness: F,
  metalProtect: F,
  weatherScale: F,
  strength: number,
): V3 {
  const depositH = float(0.25).mul(float(1.0).add(lutFbm(wPos.mul(5.2).add(phaseVec), 2).mul(0.20)));
  const depositHeightMask = float(1.0).sub(
    smoothstep(float(0.0), max(float(0.03), depositH), s.heightAboveSupport),
  );
  const depositDrive = max(s.creviceAccum, s.wetnessSplash.mul(0.75))
    .mul(depositHeightMask)
    .mul(weatherScale);
  const depositMask = clamp(depositDrive.mul(metalProtect).mul(strength), 0, 1);
  const groundDepositCol = mix(s.groundIntrinsicAlbedo.mul(0.78), s.groundIntrinsicAlbedo.mul(0.48), wetness);
  return mix(col, groundDepositCol, depositMask.mul(0.44));
}

function applyZone3ColoredAoAndBounce(
  s: WorldCouplingSampleNodes,
  colInput: V3,
  activeWorldNormal: V3,
  metal: F,
  metalProtect: F,
  contactMode: ContactCouplingMode,
  input: TriZoneBaseInput,
  defaultBounceStrength: number,
  isAnime: boolean,
): {
  readonly color: V3;
  readonly coloredContactOcclusion: V3;
  readonly diffuseBounceIrradiance: V3;
  readonly indirectBounce: V3;
} {
  let col = colInput;

  if (isAnime && contactMode !== 'clean-gasket') {
    // Subtle wet-in-wet pigment bridging across 0-8cm contact seams
    const wetBridge = float(1.0)
      .sub(smoothstep(float(0.0), float(0.08), s.heightAboveSupport))
      .mul(s.creviceAccum)
      .mul(0.24)
      .mul(metalProtect);
    col = mix(col, mix(s.groundIntrinsicAlbedo, col, 0.48), wetBridge);
  }

  const vertexAo = input.contactAo !== undefined ? toFloatNode(input.contactAo, 1.0) : safeContactAoNode();
  const fieldSeamAo = float(1.0).sub(
    s.creviceAccum
      .mul(float(1.0).sub(smoothstep(float(0.0), float(0.055), s.heightAboveSupport)))
      .mul(0.28),
  );
  const effectiveAo = clamp(min(vertexAo, fieldSeamAo), 0.18, 1.0);
  const baseColoredAo = computeTwoBodyColoredContactAO(
    effectiveAo,
    col,
    s.groundIntrinsicAlbedo,
    input.contactAoStrength ?? 1.0,
  );

  let coloredContactOcclusion = baseColoredAo;
  if (isAnime) {
    // Preserve cobalt/indigo watercolor boundary hue separation blended with ground pigment (zero black cutout lines)
    const occAmt = clamp(float(1.0).sub(effectiveAo), 0.0, 1.0);
    const groundTint = clamp(
      s.groundIntrinsicAlbedo.mul(0.75).add(vec3(0.18, 0.24, 0.42)),
      vec3(0.22, 0.28, 0.46),
      vec3(0.86, 0.88, 0.96),
    );
    const seamHue = mix(vec3(0.48, 0.58, 0.86), groundTint, 0.45);
    coloredContactOcclusion = clamp(
      mix(baseColoredAo, baseColoredAo.mul(mix(vec3(1, 1, 1), seamHue.mul(1.16), occAmt.mul(0.55))), 0.65),
      vec3(0.16, 0.20, 0.28),
      vec3(1.0, 1.0, 1.0),
    );
  }

  // Apply luminance-preserving chromatic contact enrichment onto albedo; scalar aoLuma feeds material.aoNode
  const aoLuma = clamp(dot(coloredContactOcclusion, vec3(0.2126, 0.7152, 0.0722)), 0.08, 1.0);
  const aoChroma = clamp(
    coloredContactOcclusion.div(max(aoLuma, float(0.08))),
    vec3(0.68, 0.68, 0.68),
    vec3(1.42, 1.42, 1.42),
  );
  col = col.mul(aoChroma);

  // Continuous 0cm-start bidirectional diffuse bounce irradiance (independent of Zone 2 seam grime darkening)
  const bounceStrength = input.groundBounceStrength ?? defaultBounceStrength;
  const bounceFacing = clamp(float(0.72).sub(activeWorldNormal.y.mul(0.58)), 0, 1);
  const bounceHeightFalloff = exp(s.heightAboveSupport.negate().mul(1.55));
  const upwardIrradiance = s.groundAlbedo
    .mul(bounceFacing)
    .mul(bounceHeightFalloff)
    .mul(s.groundBounceLuma)
    .mul(float(1).sub(metal.mul(0.65)))
    .mul(bounceStrength);

  const floorMask = smoothstep(float(0.45), float(0.85), activeWorldNormal.y).mul(
    float(1.0).sub(smoothstep(float(0.04), float(0.24), s.heightAboveSupport)),
  );
  const downwardIrradiance = s.propDownwardBleed
    .mul(floorMask)
    .mul(float(1).sub(metal.mul(0.55)))
    .mul(bounceStrength * 0.85);

  const diffuseBounceIrradiance = upwardIrradiance.add(downwardIrradiance);
  const reflectedBounce = diffuseBounceIrradiance.mul(col.add(vec3(0.22, 0.22, 0.22)));
  col = col.add(reflectedBounce);

  return {
    color: col,
    coloredContactOcclusion,
    diffuseBounceIrradiance,
    indirectBounce: reflectedBounce,
  };
}

/**
 * Apply universal Photoreal Cross-Object Matter & History Coupling in TSL:
 * - Per-instance non-cloning weathering, color temperature & roughness variation (`aInstanceVar`)
 * - Zone 1 (`0-15cm` for `'organic-grow'`): RVT ground normal & root intrinsic albedo fusion
 * - Zone 2 (`0-25cm` for `'weathered-rest'`/`'organic-grow'`): ground-matched micro-deposit, capillary wetness & metal protection (`'clean-gasket'` keeps rigid normal and spotless trim)
 * - Zone 3 (`0-60cm`): 2-body multi-bounce colored contact AO + continuous `0cm`-start bidirectional diffuse bounce
 */
export function applyPhotorealMatterCoupling(
  field: WorldCouplingFieldHandle,
  input: PhotorealMatterCouplingInput,
): MatterCouplingOutput {
  const wPos = input.worldPos ?? positionWorld;
  const splashH = input.splashHeightMeters ?? 0.28;
  const s = sampleWorldCouplingField(field, wPos, splashH);

  const ivar = s.instanceVariation;
  const varAmt = float(input.instanceVariationStrength ?? 1.0);
  const phaseVec = vec3(ivar.w.mul(11.3), ivar.w.mul(5.7), ivar.w.mul(8.9));

  let col = input.color;
  let rough = toFloatNode(input.roughness, 0.62);
  const metal = clamp(toFloatNode(input.metalness, 0.0), 0, 1);
  const metalProtect = float(1.0).sub(metal.mul(0.88));

  // Per-instance non-cloning warmth & roughness variation
  const warmthTint = mix(
    vec3(0.955, 0.985, 1.045),
    vec3(1.05, 1.005, 0.94),
    ivar.y.mul(0.5).add(0.5),
  );
  col = col.mul(mix(vec3(1, 1, 1), warmthTint, varAmt.mul(0.65)));
  rough = clamp(rough.add(ivar.z.mul(0.055).mul(varAmt)), 0.045, 1.0);

  const weatherScale = mix(float(1.0), float(0.68).add(ivar.x.mul(0.64)), clamp(varAmt, 0, 1));

  // Zone 1: RVT ground normal & root albedo fusion (strictly 'organic-grow')
  const z1 = resolveZone1Fusion(s, wPos, phaseVec, col, input);
  col = z1.color;
  const activeNormal = z1.activeWorldNormal;

  // Canopy Komorebi dappled light/shadow factor
  const dappleNoise = lutFbm(wPos.mul(vec3(1.45, 0.65, 1.45)), 2).mul(0.5).add(0.5);
  const canopyZone = smoothstep(float(0.18), float(0.72), s.overheadDripAndCanopy);
  const canopyDapple = mix(
    float(1.0),
    mix(float(0.78), float(1.12), smoothstep(0.32, 0.68, dappleNoise)),
    canopyZone.mul(0.65),
  );
  col = col.mul(canopyDapple);

  const wetness = clamp(s.capillaryWetness.mul(input.wetnessStrength ?? 1.0), 0, 1);
  let dripStreak: F = float(0.0);
  let crevice: F = float(0.0);

  if (z1.contactMode === 'clean-gasket') {
    // Clean gasket: zero dirt smear, zero rust drip, preserve crisp metallic sheen near water
    rough = clamp(mix(rough, min(rough, float(0.14)), wetness.mul(0.35)), 0.045, 1.0);
  } else {
    // Overhead drip streaks under beams/eaves (protected on high metalness)
    const verticality = smoothstep(float(0.82), float(0.25), abs(activeNormal.y));
    const streakCoord = vec3(wPos.x.mul(16.5), wPos.y.mul(0.85), wPos.z.mul(16.5)).add(phaseVec);
    const streakWarp = lutFbm(wPos.mul(2.4).add(phaseVec), 2).mul(0.11);
    const streakNoise = lutFbm(streakCoord.add(vec3(streakWarp, 0, streakWarp)), 3);
    const streakFingers = smoothstep(float(0.32), float(0.78), streakNoise.mul(0.5).add(0.5));
    const heightEnvelope = max(
      smoothstep(float(1.45), float(2.85), s.heightAboveSupport),
      float(1.0).sub(smoothstep(float(0.15), float(0.95), s.heightAboveSupport)).mul(0.55),
    );
    const overheadDripZone = smoothstep(float(0.68), float(0.94), s.overheadDripAndCanopy);
    dripStreak = clamp(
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
    col = mix(col, col.mul(rustWashTint), dripStreak.mul(0.46).mul(metalProtect));
    rough = clamp(mix(rough, float(0.76), dripStreak.mul(0.28).mul(metalProtect)), 0.045, 1.0);

    // Zone 2: Multi-mesh 3D concave grime + ground-matched 0-25cm micro-deposit + damp micro-moss
    const seamHeightMask = float(1).sub(smoothstep(float(0.02), float(0.52), s.heightAboveSupport));
    const clumpNoise = lutFbm(wPos.mul(4.6).add(phaseVec), 3).mul(0.5).add(0.5);
    crevice = clamp(
      s.creviceAccum
        .mul(seamHeightMask)
        .mul(mix(float(0.55), float(1.15), clumpNoise))
        .mul(weatherScale),
      0,
      1,
    );

    const grimeStrength = input.creviceGrimeStrength ?? 1.0;
    const grimeAmt = clamp(crevice.mul(grimeStrength), 0, 1);
    const leafSpeck = smoothstep(float(0.64), float(0.86), lutFbm(wPos.mul(11.5).add(phaseVec), 2).mul(0.5).add(0.5));
    const groundMatchedSilt = mix(col.mul(0.60), s.groundIntrinsicAlbedo.mul(0.58), 0.72);
    const siltAndLeafColor = mix(groundMatchedSilt, vec3(0.36, 0.24, 0.12), leafSpeck.mul(0.45));
    col = mix(col, siltAndLeafColor, grimeAmt.mul(0.68).mul(metalProtect));

    const mossMask = clamp(
      crevice
        .mul(smoothstep(float(0.18), float(0.72), s.wetnessSplash))
        .mul(smoothstep(float(0.42), float(0.76), clumpNoise))
        .mul(metalProtect)
        .mul(input.mossStrength ?? 0.85),
      0,
      1,
    );
    col = mix(col, vec3(0.13, 0.22, 0.09), mossMask.mul(0.72));
    rough = clamp(
      mix(rough, float(0.88), max(grimeAmt.mul(0.35), mossMask.mul(0.65)).mul(metalProtect)),
      0.045,
      1.0,
    );

    const depositStrength = z1.contactMode === 'organic-grow' ? grimeStrength * 0.28 : grimeStrength;
    col = applyZone2GroundDeposit(s, wPos, phaseVec, col, wetness, metalProtect, weatherScale, depositStrength);

    // Capillary moisture darkening & wet film gloss (metal protected from turning to mud)
    const meniscusRim = wetness.mul(float(1).sub(wetness)).mul(4.0).mul(0.14);
    col = col.mul(float(1).sub(wetness.mul(0.42).add(meniscusRim).mul(metalProtect)));
    rough = clamp(mix(rough, min(rough, float(0.13)), wetness.mul(0.84)), 0.045, 1.0);
  }

  // Zone 3: 2-body colored contact AO + 0cm-start continuous bidirectional diffuse bounce
  const z3 = applyZone3ColoredAoAndBounce(
    s,
    col,
    activeNormal,
    metal,
    metalProtect,
    z1.contactMode,
    input,
    0.45,
    false,
  );

  return {
    color: z3.color,
    roughness: rough,
    metalness: metal,
    normalNode: z1.normalNode,
    coloredContactOcclusion: z3.coloredContactOcclusion,
    diffuseBounceIrradiance: z3.diffuseBounceIrradiance,
    indirectBounce: z3.indirectBounce,
    wetness,
    dripStreak,
    crevice,
    canopyDapple,
  };
}

/**
 * Apply Anime Background-Art (`背景美術`) Gouache & Watercolor Cross-Object Coupling in TSL:
 * - Per-instance poster-color pigment temperature shift (`aInstanceVar`)
 * - Zone 1 (`0-15cm` for `'organic-grow'`): RVT ground normal & root intrinsic pigment fusion
 * - Zone 2 (`0-25cm` for `'weathered-rest'`/`'organic-grow'`): ground-matched pigment deposit, capillary wash & metal protection
 * - Zone 3 (`0-60cm`): wet-in-wet seam bridging, cobalt/indigo `水彩境界` colored contact AO & `0cm`-start bidirectional bounce
 */
export function applyAnimeWatercolorCoupling(
  field: WorldCouplingFieldHandle,
  input: AnimeWatercolorCouplingInput,
): MatterCouplingOutput {
  const wPos = input.worldPos ?? positionWorld;
  const splashH = input.splashHeightMeters ?? 0.28;
  const s = sampleWorldCouplingField(field, wPos, splashH);

  const ivar = s.instanceVariation;
  const varAmt = float(input.instanceVariationStrength ?? 1.0);
  const phaseVec = vec3(ivar.w.mul(9.7), ivar.w.mul(4.3), ivar.w.mul(7.9));

  let col = input.color;
  let rough = toFloatNode(input.roughness, 0.72);
  const metal = clamp(toFloatNode(input.metalness, 0.0), 0, 1);
  const metalProtect = float(1.0).sub(metal.mul(0.88));
  const weatherScale = mix(float(1.0), float(0.72).add(ivar.x.mul(0.56)), clamp(varAmt, 0, 1));

  // Poster-color pigment temperature variation (cool cerulean-violet <-> warm cadmium-ochre)
  const gouacheShift = mix(
    vec3(0.93, 0.97, 1.06),
    vec3(1.06, 1.01, 0.92),
    ivar.y.mul(0.5).add(0.5),
  );
  col = col.mul(mix(vec3(1, 1, 1), gouacheShift, varAmt.mul(0.75)));
  rough = clamp(rough.add(ivar.z.mul(0.045).mul(varAmt)), 0.05, 1.0);

  // Zone 1: RVT ground normal & root pigment fusion (strictly 'organic-grow')
  const z1 = resolveZone1Fusion(s, wPos, phaseVec, col, input);
  col = z1.color;
  const activeNormal = z1.activeWorldNormal;

  // Komorebi dappled canopy sunlight
  const canopyDappleRaw = lutFbm(wPos.mul(vec3(1.25, 0.55, 1.25)), 2).mul(0.5).add(0.5);
  const dappleStep = smoothstep(float(0.38), float(0.62), canopyDappleRaw);
  const komorebiTint = mix(vec3(0.78, 0.86, 1.05), vec3(1.16, 1.05, 0.82), dappleStep);
  const canopyAmt = smoothstep(float(0.15), float(0.72), s.overheadDripAndCanopy).mul(
    input.canopyAndDripStrength ?? 1.0,
  );
  col = col.mul(mix(vec3(1, 1, 1), komorebiTint, clamp(canopyAmt.mul(0.68), 0, 1)));
  const canopyDapple = mix(float(1.0), mix(float(0.84), float(1.12), dappleStep), clamp(canopyAmt, 0, 1));

  const wetness = clamp(s.capillaryWetness.mul(input.wetnessStrength ?? 1.0), 0, 1);
  let dripStreak: F = float(0.0);
  let crevice: F = float(0.0);

  if (z1.contactMode === 'clean-gasket') {
    rough = clamp(mix(rough, min(rough, float(0.16)), wetness.mul(0.32)), 0.05, 1.0);
  } else {
    const verticality = smoothstep(float(0.80), float(0.24), abs(activeNormal.y));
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
    dripStreak = clamp(
      smoothstep(float(0.68), float(0.94), s.overheadDripAndCanopy)
        .mul(verticality)
        .mul(washEnvelope)
        .mul(smoothstep(float(0.42), float(0.78), washNoise))
        .mul(input.canopyAndDripStrength ?? 1.0),
      0,
      1,
    );
    col = mix(col, col.mul(vec3(0.66, 0.64, 0.74)), dripStreak.mul(0.45).mul(metalProtect));

    // Zone 2: Gouache viridian moss, burnt-sienna leaves & ground-matched 0-25cm pigment deposit
    const seamHeight = float(1).sub(smoothstep(float(0.02), float(0.54), s.heightAboveSupport));
    const brushCluster = lutFbm(wPos.mul(3.6).add(phaseVec), 2).mul(0.5).add(0.5);
    const seamStrength = input.creviceMossStrength ?? 1.0;
    crevice = clamp(
      s.creviceAccum
        .mul(seamHeight)
        .mul(mix(float(0.6), float(1.2), brushCluster))
        .mul(seamStrength),
      0,
      1,
    );

    col = mix(col, col.mul(vec3(0.62, 0.68, 0.84)), crevice.mul(0.44).mul(metalProtect));
    const mossCluster = smoothstep(float(0.40), float(0.68), brushCluster).mul(crevice).mul(metalProtect);
    col = mix(col, vec3(0.16, 0.34, 0.17), mossCluster.mul(0.64));

    const leafDab = smoothstep(
      float(0.70),
      float(0.88),
      lutFbm(wPos.mul(8.5).add(phaseVec), 2).mul(0.5).add(0.5),
    )
      .mul(crevice)
      .mul(metalProtect);
    col = mix(col, vec3(0.56, 0.30, 0.14), leafDab.mul(0.58));

    const depositStrength = z1.contactMode === 'organic-grow' ? seamStrength * 0.28 : seamStrength;
    col = applyZone2GroundDeposit(s, wPos, phaseVec, col, wetness, metalProtect, weatherScale, depositStrength);

    // Watercolor wet-on-wet capillary wash & cauliflower backrun rim (0-28cm)
    const backrunRim = smoothstep(float(0.12), float(0.32), wetness).mul(
      float(1).sub(smoothstep(float(0.32), float(0.58), wetness)),
    );
    col = mix(col, col.mul(vec3(0.66, 0.76, 0.90)), wetness.mul(0.45).mul(metalProtect));
    col = mix(col, col.mul(vec3(0.52, 0.60, 0.78)), backrunRim.mul(0.32).mul(metalProtect));
    rough = clamp(mix(rough, min(rough, float(0.16)), wetness.mul(0.78)), 0.05, 1.0);
  }

  // Zone 3: Wet-in-wet seam bridge + cobalt/indigo colored contact AO + 0cm-start bidirectional bounce
  const z3 = applyZone3ColoredAoAndBounce(
    s,
    col,
    activeNormal,
    metal,
    metalProtect,
    z1.contactMode,
    input,
    0.50,
    true,
  );

  return {
    color: z3.color,
    roughness: rough,
    metalness: metal,
    normalNode: z1.normalNode,
    coloredContactOcclusion: z3.coloredContactOcclusion,
    diffuseBounceIrradiance: z3.diffuseBounceIrradiance,
    indirectBounce: z3.indirectBounce,
    wetness,
    dripStreak,
    crevice,
    canopyDapple,
  };
}

/**
 * Convenience material wiring helper: upgrades an existing `MeshStandardNodeMaterial` or
 * `MeshPhysicalNodeMaterial` in-place with `applyPhotorealMatterCoupling` or `applyAnimeWatercolorCoupling`.
 * Automatically wires `normalNode` when `contactMode === 'organic-grow'` and routes
 * multi-bounce colored contact AO luminance cleanly into `material.aoNode`.
 */
export function wireMaterialToWorldCouplingField(
  material: MeshStandardNodeMaterial | MeshPhysicalNodeMaterial,
  field: WorldCouplingFieldHandle,
  mode: 'photoreal' | 'anime',
  opts?: Partial<PhotorealMatterCouplingInput & AnimeWatercolorCouplingInput>,
): void {
  const ud = (material.userData ?? (material.userData = {})) as Record<string, unknown>;
  const existingNormal = (material.normalNode as V3 | null) ?? undefined;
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
          baseNormalView: opts?.baseNormalView ?? existingNormal,
        })
      : applyAnimeWatercolorCoupling(field, {
          ...opts,
          color: baseColorNode,
          roughness: baseRoughNode,
          metalness: baseMetalNode,
          baseNormalView: opts?.baseNormalView ?? existingNormal,
        });

  material.colorNode = coupled.color;
  material.roughnessNode = coupled.roughness;
  material.metalnessNode = coupled.metalness;
  if (opts?.contactMode === 'organic-grow') {
    material.normalNode = coupled.normalNode;
  }

  const aoLuma = clamp(dot(coupled.coloredContactOcclusion, vec3(0.2126, 0.7152, 0.0722)), 0.08, 1.0);
  if (ud.__autoContactAoWired === true) {
    material.aoNode = aoLuma;
  } else if (material.aoNode && isComposableFloatNode(material.aoNode)) {
    material.aoNode = material.aoNode.mul(aoLuma);
  } else {
    material.aoNode = aoLuma;
  }
  ud.__worldCouplingAoWired = true;
  material.needsUpdate = true;
}
