import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import {
  clamp,
  float,
  max,
  mix,
  positionLocal,
  smoothstep,
  texture,
  uv,
  vec3,
} from 'three/tsl';
import { bumpNormal, lod, lutCellDist, lutFbm } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);

export interface FiligreeBakeConfig {
  /** Equirectangular map width in pixels (default 2048 for razor-sharp macro closeups). */
  width?: number;
  /** Equirectangular map height in pixels (default 1024). */
  height?: number;
  /** Number of repeating rectangular 回纹 (Greek-key) units around the equator (default 28). */
  keyFretRepeats?: number;
  /** Number of upper seal-script medallions (default 4). */
  medallionCount?: number;
  /** Number of lower open lattice portals (default 4). */
  portalCount?: number;
  /** Azimuthal offset (radians) for upper medallions (default PI/2 - 0.36: front-left hero pose). */
  medallionPhase?: number;
  /** Azimuthal offset (radians) for lower portals (default PI/2 + 0.03: front-center hero pose). */
  portalPhase?: number;
}

export const FILIGREE_LAYOUT = {
  equatorHalfLat: 0.178,
  equatorRimInLat: 0.156,
  equatorSeamOutLat: 0.019,
  upperMedallionLat: 0.60,
  upperMedallionRad: 0.365,
  upperMedallionPhase: Math.PI / 2 - 0.36,
  lowerPortalLat: -0.58,
  lowerPortalRad: 0.345,
  lowerPortalPhase: Math.PI / 2 + 0.03,
  poleCapLat: 1.25,
} as const;

export interface FiligreeTexturePack {
  /**
   * Equirectangular RGBA8 linear DataTexture (`2048×1024` default):
   * - `R`: solid silver alpha cutout mask (0 = pierced void, 1 = solid metal)
   * - `G`: relief emboss height field (0 = recessed trench, 1 = proud burnished crest)
   * - `B`: oxidized crevice tarnish mask (0 = clean crest, 1 = blackened silver cavity)
   * - `A`: burnish polish zone mask (1 = mirror-burnished flat seal/fret, 0.5 = vine scroll)
   */
  map: THREE.DataTexture;
  width: number;
  height: number;
  bakeMs: number;
}

export interface FiligreeOpenworkParams {
  /** Baked equirectangular filigree RGBA texture pack. */
  pack: FiligreeTexturePack;
  /** World-space position node `positionWorld`. */
  P: V3;
  /** Mirror-burnished antique silver highlight color (linear vec3). */
  silverColor: V3;
  /** Mid-tone brushed pewter-silver color (linear vec3). */
  midSilverColor: V3;
  /** Deep oxidized tarnished charcoal-black recess color (linear vec3). */
  oxidizedColor: V3;
  /** Burnished roughness range `[min, max]` (e.g. `[0.13, 0.25]`). */
  roughnessRange?: [number, number];
  /** Oxidized crevice roughness (default `0.76`). */
  oxidizedRoughness?: number;
  /** Base metalness on clean silver (default `0.96`). */
  metalness?: number;
  /** Oxidized recess metalness (default `0.34`). */
  oxidizedMetalness?: number;
  /** Relief height amplitude in metres for `bumpNormal` (default `0.0040`). */
  reliefHeight?: number;
  /** Micro-hammered texture frequency in cycles/m (default `52`). */
  microFreq?: number;
  /** Additional tarnish darkening multiplier for inner wall / liner shells (default `0`). */
  innerDarken?: number;
}

export interface FiligreeOpenworkResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  alpha: F;
  height: F;
  /** Single-height Mikkelsen surface-gradient perturbed view-space normal (`normalWrites === 1`). */
  normal: V3;
  oxidizedMask: F;
  burnishMask: F;
}

// ---------- Fast deterministic analytic SDF helpers (zero external deps) ----------

function smoothstepJS(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function distSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const denom = vx * vx + vy * vy;
  let t = denom > 1e-10 ? (wx * vx + wy * vy) / denom : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const dx = wx - vx * t;
  const dy = wy - vy * t;
  return Math.sqrt(dx * dx + dy * dy);
}

function sdBox(px: number, py: number, cx: number, cy: number, hx: number, hy: number): number {
  const dx = Math.abs(px - cx) - hx;
  const dy = Math.abs(py - cy) - hy;
  const mx = dx > 0 ? dx : 0;
  const my = dy > 0 ? dy : 0;
  return Math.sqrt(mx * mx + my * my) + Math.min(dx > dy ? dx : dy, 0);
}

function distArc(px: number, py: number, cx: number, cy: number, rad: number, a0: number, a1: number): number {
  const rx = px - cx;
  const ry = py - cy;
  const ang = Math.atan2(ry, rx);
  const mid = 0.5 * (a0 + a1);
  const half = 0.5 * (a1 - a0);
  let d = ang - mid;
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d < -Math.PI) d += Math.PI * 2;
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d < -Math.PI) d += Math.PI * 2;
  if (Math.abs(d) <= half) {
    return Math.abs(Math.sqrt(rx * rx + ry * ry) - rad);
  }
  const ex0 = cx + Math.cos(a0) * rad;
  const ey0 = cy + Math.sin(a0) * rad;
  const ex1 = cx + Math.cos(a1) * rad;
  const ey1 = cy + Math.sin(a1) * rad;
  const d0 = Math.hypot(px - ex0, py - ey0);
  const d1 = Math.hypot(px - ex1, py - ey1);
  return d0 < d1 ? d0 : d1;
}

/**
 * Analytic distance to a crisp Tang-dynasty square 回纹 (Greek-key meander) unit in [0, 1] x [0, 1].
 */
function distKeyFret(fx: number, fy: number): number {
  let d = distSeg(fx, fy, 0.0, 0.87, 0.90, 0.87);
  let t = distSeg(fx, fy, 0.90, 0.87, 0.90, 0.13);
  if (t < d) d = t;
  t = distSeg(fx, fy, 0.90, 0.13, 0.11, 0.13);
  if (t < d) d = t;
  t = distSeg(fx, fy, 0.11, 0.13, 0.11, 0.67);
  if (t < d) d = t;
  t = distSeg(fx, fy, 0.11, 0.67, 0.69, 0.67);
  if (t < d) d = t;
  t = distSeg(fx, fy, 0.69, 0.67, 0.69, 0.34);
  if (t < d) d = t;
  t = distSeg(fx, fy, 0.69, 0.34, 0.34, 0.34);
  if (t < d) d = t;
  t = distSeg(fx, fy, 0.34, 0.34, 0.34, 0.50);
  if (t < d) d = t;
  t = distSeg(fx, fy, 0.90, 0.87, 1.0, 0.87);
  if (t < d) d = t;
  return d;
}

/**
 * Evaluates a bold, symmetrical Tang archaic seal-script (寿 / 篆文 longevity medallion)
 * matching the mirror-burnished flat silver strokes and broad glowing lower crescent of `item_wind_tamer.jpg`.
 */
function evalSealMedallion(nx: number, ny: number, out: Float32Array): void {
  const r = Math.sqrt(nx * nx + ny * ny);
  const ax = Math.abs(nx);

  const ringSd = Math.abs(r - 0.925) - 0.068;

  // 1. Broad gleaming lower crescent base arc (the iconic mirror-silver crescent at the bottom of the seal!)
  let glyphSd = distArc(nx, ny, 0.0, 0.04, 0.76, -Math.PI * 0.84, -Math.PI * 0.16) - 0.115;

  // 2. Central lower vertical spine ("T" / 寿 stem) + upper crown spine
  glyphSd = Math.min(glyphSd, sdBox(ax, ny, 0.0, -0.44, 0.072, 0.30));
  glyphSd = Math.min(glyphSd, sdBox(ax, ny, 0.0, 0.45, 0.062, 0.29));

  // 3. Bold stacked symmetrical horizontal archaic seal bars
  glyphSd = Math.min(glyphSd, sdBox(ax, ny, 0.0, 0.63, 0.35, 0.056));
  glyphSd = Math.min(glyphSd, sdBox(ax, ny, 0.0, 0.39, 0.56, 0.056));
  glyphSd = Math.min(glyphSd, sdBox(ax, ny, 0.0, 0.15, 0.74, 0.060));
  glyphSd = Math.min(glyphSd, sdBox(ax, ny, 0.36, -0.07, 0.30, 0.055));
  glyphSd = Math.min(glyphSd, sdBox(ax, ny, 0.25, -0.27, 0.23, 0.052));

  // 4. Symmetrical arched outer bracket arms & vertical tie columns
  glyphSd = Math.min(glyphSd, distArc(ax, ny, 0.0, 0.08, 0.69, 0.18, 1.32) - 0.058);
  glyphSd = Math.min(glyphSd, sdBox(ax, ny, 0.33, 0.50, 0.052, 0.14));
  glyphSd = Math.min(glyphSd, sdBox(ax, ny, 0.52, 0.27, 0.052, 0.16));
  glyphSd = Math.min(glyphSd, sdBox(ax, ny, 0.60, -0.20, 0.054, 0.16));

  // Structural bridges to outer circular border ring
  glyphSd = Math.min(
    glyphSd,
    sdBox(ax, ny, 0.80, 0.15, 0.13, 0.050),
    sdBox(ax, ny, 0.0, 0.81, 0.062, 0.12),
    sdBox(ax, ny, 0.0, -0.82, 0.095, 0.11),
    sdBox(ax, ny, 0.64, 0.56, 0.095, 0.048),
  );

  const combinedSd = Math.min(ringSd, Math.max(glyphSd, r - 0.93));
  const raisedMask = smoothstepJS(0.016, -0.016, combinedSd);
  // Keep outer seal mostly solid dark-recessed silver like the reference, piercing only deepest pockets
  const solidAlpha =
    r > 0.85 ? smoothstepJS(0.022, -0.016, ringSd) : smoothstepJS(0.11, 0.065, combinedSd);
  const bevel = smoothstepJS(0.024, -0.026, combinedSd);

  out[0] = clamp01(Math.max(raisedMask, solidAlpha * 0.88));
  out[1] = 0.10 + 0.88 * bevel;
  out[2] = clamp01(1.0 - smoothstepJS(0.026, -0.012, combinedSd) * 0.96);
  out[3] = clamp01(0.08 + 0.92 * raisedMask);
}

// Precomputed deterministic 2D seeds for cracked-ice polygonal lattice (冰裂纹) inside lower portals
const ICE_SEEDS: ReadonlyArray<readonly [number, number]> = [
  [-0.58, 0.44], [-0.26, 0.58], [-0.04, 0.34], [-0.72, 0.08],
  [-0.42, 0.14], [-0.14, 0.04], [-0.64, -0.30], [-0.34, -0.22],
  [-0.08, -0.34], [-0.46, -0.58], [-0.16, -0.66], [0.12, -0.52],
  [-0.86, -0.06], [-0.78, 0.36], [-0.22, 0.84], [-0.52, -0.84],
];

/**
 * Evaluates the iconic lower-hemisphere circular OPEN LATTICE PORTAL:
 * - Left crescent: crisp cracked-ice polygonal openwork lattice (冰裂纹)
 * - Right crescent: pierced chrysanthemum/plum floral rosette scrollwork
 * Wide open pierced windows (`alpha = 0`) reveal the luminous inner Wind Core & gimbals!
 */
function evalLowerPortal(nx: number, ny: number, out: Float32Array): void {
  const r = Math.sqrt(nx * nx + ny * ny);
  const ringSd = Math.abs(r - 0.93) - 0.068;

  const splitX = 0.03 + 0.11 * Math.sin(ny * 3.1 + 0.35);
  const distSplit = Math.abs(nx - splitX);

  let latticeDist = 1e9;
  let wireHalf = 0.042;

  if (nx < splitX + 0.045) {
    let f1 = 1e9;
    let f2 = 1e9;
    for (let i = 0; i < ICE_SEEDS.length; i++) {
      const s = ICE_SEEDS[i];
      const dx = nx - s[0];
      const dy = ny - s[1];
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
    const vorEdge = 0.5 * (f2 - f1);
    if (vorEdge < latticeDist) latticeDist = vorEdge;
    wireHalf = 0.038;
  }

  if (nx >= splitX - 0.045) {
    const fx = nx - 0.34;
    const fy = ny - 0.05;
    const fr = Math.sqrt(fx * fx + fy * fy);
    const fa = Math.atan2(fy, fx);
    const petalR = 0.25 + 0.085 * Math.cos(fa * 7.0);
    const dFlowerOuter = Math.abs(fr - petalR);
    const dFlowerCore = Math.abs(fr - 0.098);
    const dSpokes = fr < petalR + 0.025 && fr > 0.08 ? Math.abs(Math.sin(fa * 3.5)) * fr : 1e9;
    const outerPetalR = 0.48 + 0.072 * Math.cos(fa * 8.0 + 0.5);
    const dOuterVine = Math.abs(fr - outerPetalR);
    const dTie = fr > petalR - 0.02 ? Math.abs(Math.sin(fa * 4.0 + 0.3)) * fr : 1e9;

    const floralD = Math.min(dFlowerOuter, dFlowerCore, dSpokes, dOuterVine, dTie);
    if (floralD < latticeDist) latticeDist = floralD;
    wireHalf = 0.044;
  }

  if (distSplit < latticeDist) latticeDist = distSplit;

  const wireSd = latticeDist - wireHalf;
  const combinedSd = Math.min(ringSd, Math.max(wireSd, r - 0.92));

  const alpha = smoothstepJS(0.013, -0.013, combinedSd);
  const bevel = smoothstepJS(0.018, -0.022, combinedSd);
  const isRing = r > 0.85;

  out[0] = alpha;
  out[1] = 0.14 + 0.78 * bevel;
  out[2] = clamp01(isRing ? 0.30 + 0.66 * (1.0 - bevel) : 0.36 + 0.60 * (1.0 - bevel));
  out[3] = clamp01(isRing ? 0.85 * bevel : 0.66 * bevel);
}

/**
 * Evaluates one seamless Tang-dynasty scrolling vine-and-cloud openwork cell (卷草纹镂空)
 * in cell coordinates `(cx, cy) ∈ [-1, 1]²`.
 */
function evalTangVineCell(cx: number, cy: number, out: Float32Array): void {
  const sWaveY = 0.36 * Math.sin(cx * Math.PI * 0.5);
  const sSlope = 0.36 * Math.PI * 0.5 * Math.cos(cx * Math.PI * 0.5);
  let d = Math.abs(cy - sWaveY) / Math.sqrt(1 + sSlope * sSlope);

  const vWaveX = 0.32 * Math.sin(cy * Math.PI * 0.5);
  const vSlope = 0.32 * Math.PI * 0.5 * Math.cos(cy * Math.PI * 0.5);
  const dVertV = (Math.abs(cx - vWaveX) / Math.sqrt(1 + vSlope * vSlope)) * 1.05;
  if (dVertV < d) d = dVertV;

  // Upper-left C-scroll spiral
  {
    const sx = cx + 0.42;
    const sy = cy - 0.44;
    const sr = Math.sqrt(sx * sx + sy * sy);
    const sa = Math.atan2(sy, sx);
    const leafW = 0.032 * Math.max(0, Math.cos(sa - 1.9));
    const dC1 = distArc(cx, cy, -0.42, 0.44, 0.36, -0.55, Math.PI * 1.28) - leafW;
    const dC2 = distArc(cx, cy, -0.37, 0.43, 0.19, -Math.PI * 0.25, Math.PI * 1.05);
    const dBud = Math.max(0, sr - 0.065) + 0.03;
    d = Math.min(d, dC1, dC2, dBud);
  }

  // Lower-right mirrored C-scroll spiral
  {
    const sx = cx - 0.42;
    const sy = cy + 0.44;
    const sr = Math.sqrt(sx * sx + sy * sy);
    const sa = Math.atan2(sy, sx);
    const leafW = 0.032 * Math.max(0, Math.cos(sa + 1.24));
    const dC1 = distArc(cx, cy, 0.42, -0.44, 0.36, Math.PI - 0.55, Math.PI * 2.28) - leafW;
    const dC2 = distArc(cx, cy, 0.37, -0.43, 0.19, Math.PI - 0.25 * Math.PI, Math.PI * 2.05);
    const dBud = Math.max(0, sr - 0.065) + 0.03;
    d = Math.min(d, dC1, dC2, dBud);
  }

  const dLeaf1 = distArc(cx, cy, 0.56, 0.48, 0.28, Math.PI * 0.65, Math.PI * 1.85);
  const dLeaf2 = distArc(cx, cy, -0.56, -0.48, 0.28, -Math.PI * 0.35, Math.PI * 0.85);
  d = Math.min(d, dLeaf1, dLeaf2);

  // Delicate Tang silver rib width (~46% open pierced cutout voids)
  const ribHalf = 0.132;
  const sd = d - ribHalf;
  const alpha = smoothstepJS(0.022, -0.022, sd);

  const normDist = clamp01(d / ribHalf);
  const spine = Math.sqrt(Math.max(0, 1.0 - normDist * normDist));
  out[0] = alpha;
  out[1] = 0.10 + 0.82 * spine * alpha;
  // Deep dark oxidized silver shoulders contrasting against bright burnished vine spines
  out[2] = clamp01(0.06 + 0.88 * (1.0 - spine * spine));
  out[3] = clamp01(0.18 + 0.78 * spine);
}

const PACK_CACHE = new Map<string, FiligreeTexturePack>();

/**
 * Q3 Style Operator (`photoreal-ornate`): Deterministic Startup-Baked Equirectangular Filigree Atlas.
 * Generates a razor-sharp `2048×1024` (default) RGBA8 `DataTexture` with zero external requests:
 * - Double-row embossed equatorial 回纹 (Greek-key) fretwork belt & clasp rims
 * - Geodesically undistorted circular archaic seal-script (寿/篆文) medallions on the upper dome
 * - Geodesically undistorted circular open cracked-ice + floral lattice portals on the lower dome
 * - Interlocking Tang-dynasty scrolling vine-and-cloud (卷草纹) pierced openwork across the sphere
 */
export function bakeFiligreeOpenworkMap(cfg: FiligreeBakeConfig = {}): FiligreeTexturePack {
  const width = cfg.width ?? 2048;
  const height = cfg.height ?? 1024;
  const keyFretRepeats = cfg.keyFretRepeats ?? 28;
  const medallionCount = cfg.medallionCount ?? 4;
  const portalCount = cfg.portalCount ?? 4;
  const medallionPhase = cfg.medallionPhase ?? FILIGREE_LAYOUT.upperMedallionPhase;
  const portalPhase = cfg.portalPhase ?? FILIGREE_LAYOUT.lowerPortalPhase;

  const key = `${width}x${height}:${keyFretRepeats}:${medallionCount}:${portalCount}:${medallionPhase}:${portalPhase}`;
  const cached = PACK_CACHE.get(key);
  if (cached) return cached;

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const data = new Uint8Array(width * height * 4);
  const tmp = new Float32Array(4);

  interface SphericalDisc {
    cx: number;
    cy: number;
    cz: number;
    rx: number;
    ry: number;
    rz: number;
    ux: number;
    uy: number;
    uz: number;
    invSinRad: number;
    cosRad: number;
  }

  const makeDisc = (lat: number, lon: number, angRad: number): SphericalDisc => {
    const cl = Math.cos(lat);
    const sl = Math.sin(lat);
    const ca = Math.cos(lon);
    const sa = Math.sin(lon);
    return {
      cx: -ca * cl,
      cy: sl,
      cz: sa * cl,
      rx: sa,
      ry: 0,
      rz: ca,
      ux: ca * sl,
      uy: cl,
      uz: -sa * sl,
      invSinRad: 1 / Math.sin(angRad),
      cosRad: Math.cos(angRad),
    };
  };

  const upperDiscs: SphericalDisc[] = [];
  for (let i = 0; i < medallionCount; i++) {
    upperDiscs.push(
      makeDisc(
        FILIGREE_LAYOUT.upperMedallionLat,
        medallionPhase + (i / medallionCount) * Math.PI * 2,
        FILIGREE_LAYOUT.upperMedallionRad,
      ),
    );
  }
  const lowerDiscs: SphericalDisc[] = [];
  for (let i = 0; i < portalCount; i++) {
    lowerDiscs.push(
      makeDisc(
        FILIGREE_LAYOUT.lowerPortalLat,
        portalPhase + (i / portalCount) * Math.PI * 2,
        FILIGREE_LAYOUT.lowerPortalRad,
      ),
    );
  }

  // Precompute cos(lon) and sin(lon) tables across width for fast inner loop
  const cosLon = new Float32Array(width);
  const sinLon = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const lon = ((x + 0.5) / width) * Math.PI * 2;
    cosLon[x] = Math.cos(lon);
    sinLon[x] = Math.sin(lon);
  }

  const EQUATOR_HALF = FILIGREE_LAYOUT.equatorHalfLat;
  const EQUATOR_RIM_IN = FILIGREE_LAYOUT.equatorRimInLat;
  const EQUATOR_SEAM_OUT = FILIGREE_LAYOUT.equatorSeamOutLat;
  const POLE_CAP_LAT = FILIGREE_LAYOUT.poleCapLat;

  const upperLatMin = FILIGREE_LAYOUT.upperMedallionLat - FILIGREE_LAYOUT.upperMedallionRad - 0.02;
  const upperLatMax = FILIGREE_LAYOUT.upperMedallionLat + FILIGREE_LAYOUT.upperMedallionRad + 0.02;
  const lowerLatMin = FILIGREE_LAYOUT.lowerPortalLat - FILIGREE_LAYOUT.lowerPortalRad - 0.02;
  const lowerLatMax = FILIGREE_LAYOUT.lowerPortalLat + FILIGREE_LAYOUT.lowerPortalRad + 0.02;

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const lat = (v - 0.5) * Math.PI;
    const absLat = Math.abs(lat);
    const cl = Math.cos(lat);
    const sl = Math.sin(lat);
    const rowOffset = y * width * 4;

    const mayHitUpper = lat >= upperLatMin && lat <= upperLatMax;
    const mayHitLower = lat >= lowerLatMin && lat <= lowerLatMax;

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;

      let alpha = 1.0;
      let h = 0.5;
      let ox = 0.5;
      let burn = 0.5;

      // 1. Equatorial Double-Row 回纹 (Greek-Key) Fretwork Belt
      if (absLat <= EQUATOR_HALF) {
        if (absLat >= EQUATOR_RIM_IN) {
          const t = (absLat - EQUATOR_RIM_IN) / (EQUATOR_HALF - EQUATOR_RIM_IN);
          const ridge = Math.sin(t * Math.PI);
          alpha = 1.0;
          h = 0.42 + 0.56 * ridge;
          ox = 0.10 + 0.72 * (1.0 - ridge);
          burn = 0.32 + 0.66 * ridge;
        } else if (absLat <= EQUATOR_SEAM_OUT) {
          const t = absLat / EQUATOR_SEAM_OUT;
          const ridge = Math.cos(t * Math.PI * 0.5);
          alpha = 1.0;
          h = 0.38 + 0.60 * ridge;
          ox = 0.08 + 0.78 * (1.0 - ridge);
          burn = 0.28 + 0.70 * ridge;
        } else {
          const isUpper = lat >= 0;
          const rowT = (absLat - EQUATOR_SEAM_OUT) / (EQUATOR_RIM_IN - EQUATOR_SEAM_OUT);
          const fy = isUpper ? rowT : 1.0 - rowT;
          const uShift = isUpper ? u * keyFretRepeats : u * keyFretRepeats + 0.5;
          const fx = uShift - Math.floor(uShift);
          const dFret = distKeyFret(fx, fy);
          const bevel = smoothstepJS(0.095, 0.056, dFret);
          alpha = 1.0;
          h = 0.08 + 0.90 * bevel;
          ox = clamp01(0.98 - 0.94 * bevel);
          burn = clamp01(0.04 + 0.95 * bevel);
        }
      } else if (absLat >= POLE_CAP_LAT) {
        // 2. Top & bottom scalloped lotus pole caps
        const capT = (absLat - POLE_CAP_LAT) / (Math.PI * 0.5 - POLE_CAP_LAT);
        const lon = u * Math.PI * 2;
        const petals = 0.5 + 0.5 * Math.cos(lon * 8.0);
        const petalRidge = smoothstepJS(0.15, 0.85, petals) * (1.0 - capT * 0.45);
        alpha = 1.0;
        h = 0.36 + 0.56 * (0.4 + 0.6 * petalRidge);
        ox = clamp01(0.20 + 0.64 * (1.0 - petalRidge));
        burn = clamp01(0.32 + 0.62 * petalRidge);
      } else {
        // 3. Geodesically true circular medallions (upper) & open portals (lower)
        let handled = false;
        if (mayHitUpper || mayHitLower) {
          const dx = -cosLon[x] * cl;
          const dy = sl;
          const dz = sinLon[x] * cl;
          const discs = mayHitUpper ? upperDiscs : lowerDiscs;
          for (let i = 0; i < discs.length; i++) {
            const disc = discs[i];
            const cosAng = dx * disc.cx + dy * disc.cy + dz * disc.cz;
            if (cosAng > disc.cosRad) {
              const tx = (dx * disc.rx + dy * disc.ry + dz * disc.rz) * disc.invSinRad;
              const ty = (dx * disc.ux + dy * disc.uy + dz * disc.uz) * disc.invSinRad;
              if (tx * tx + ty * ty <= 1.0) {
                if (mayHitUpper) evalSealMedallion(tx, ty, tmp);
                else evalLowerPortal(tx, ty, tmp);
                alpha = tmp[0];
                h = tmp[1];
                ox = tmp[2];
                burn = tmp[3];
                handled = true;
                break;
              }
            }
          }
        }

        // 4. Tang scrolling vine-and-cloud openwork (卷草纹)
        if (!handled) {
          const inCrownBand = absLat > 0.96;
          const cellsAround = inCrownBand ? 12 : 22;
          const latSpan = inCrownBand ? POLE_CAP_LAT - 0.96 : 0.96 - EQUATOR_HALF;
          const latStart = inCrownBand ? 0.96 : EQUATOR_HALF;
          const vCells = inCrownBand ? 1 : 3;

          const rowF = ((absLat - latStart) / latSpan) * vCells;
          const rowIdx = Math.floor(rowF);
          const cy = (rowF - rowIdx) * 2.0 - 1.0;

          const colF = u * cellsAround + (rowIdx % 2 === 1 ? 0.5 : 0.0);
          const colIdx = Math.floor(colF);
          let cx = (colF - colIdx) * 2.0 - 1.0;
          if ((colIdx + rowIdx) % 2 === 1) cx = -cx;

          evalTangVineCell(cx, cy, tmp);
          alpha = tmp[0];
          h = tmp[1];
          ox = tmp[2];
          burn = tmp[3];

          const bandSeamDist = Math.abs(absLat - 0.96);
          if (bandSeamDist < 0.018) {
            const seamM = smoothstepJS(0.018, 0.006, bandSeamDist);
            if (seamM > alpha) alpha = seamM;
            const sh = 0.42 + 0.46 * seamM;
            if (sh > h) h = sh;
            ox = ox * (1 - seamM) + 0.22 * seamM;
            const sb = 0.78 * seamM;
            if (sb > burn) burn = sb;
          }
        }
      }

      const idx = rowOffset + x * 4;
      data[idx] = (clamp01(alpha) * 255 + 0.5) | 0;
      data[idx + 1] = (clamp01(h) * 255 + 0.5) | 0;
      data[idx + 2] = (clamp01(ox) * 255 + 0.5) | 0;
      data[idx + 3] = (clamp01(burn) * 255 + 0.5) | 0;
    }
  }

  const map = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  map.colorSpace = THREE.NoColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;

  const bakeMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
  const pack: FiligreeTexturePack = { map, width, height, bakeMs };
  PACK_CACHE.set(key, pack);
  return pack;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Pierced Antique Silver Filigree & Embossed Relief.
 * Dual-backend (WebGPU + WebGL2) TSL operator combining the startup-baked equirectangular
 * filigree SDF atlas with Q1 `VolumeNoiseLUT` micro-hammering & antique brush wear, emitting
 * crisp pierced alpha cutouts, deep oxidized black-silver crevices, mirror-burnished antique
 * silver highlights, and ONE summed-height Q1 `bumpNormal` perturbation (`normalWrites === 1`).
 */
export function filigreeOpenworkRelief(p: FiligreeOpenworkParams): FiligreeOpenworkResult {
  const sample = texture(p.pack.map, uv());
  const alpha = sample.r;
  const reliefH = sample.g;
  const mapOx = sample.b;
  const burnishMask = sample.a;

  // Object-locked local coordinates so turntable spin never swims
  const Plocal = positionLocal;
  const microFreq = p.microFreq ?? 52;
  const microLod = lod(microFreq);

  // Q1 VolumeNoiseLUT: hand-hammered antique silver micro-dimples + tarnished sulfide patina mottling
  const hammer = lutCellDist(Plocal.mul(microFreq)).mul(microLod);
  const macroTarnish = lutFbm(Plocal.mul(13.0).add(vec3(3.1, 7.4, 2.2)), 3);
  const fineBrush = lutFbm(Plocal.mul(vec3(46.0, 104.0, 46.0)), 2).mul(microLod);

  const innerBias = p.innerDarken ?? 0;
  const oxidizedMask = sat(
    mapOx
      .add(macroTarnish.mul(0.18).mul(float(1).sub(burnishMask.mul(0.65))))
      .add(float(innerBias)),
  );

  // High-contrast antique silver: dazzling mirror-burnished crests vs deep oxidized charcoal-black crevices
  const silverTone = mix(
    p.midSilverColor,
    p.silverColor,
    sat(burnishMask.mul(0.88).add(fineBrush.mul(0.14)).add(hammer.mul(0.15))),
  );
  const albedo = mix(silverTone, p.oxidizedColor, smoothstep(0.08, 0.86, oxidizedMask));

  const [rMin, rMax] = p.roughnessRange ?? [0.13, 0.25];
  const silverRough = mix(
    float(rMax),
    float(rMin),
    sat(burnishMask.mul(0.92).add(fineBrush.mul(0.14))),
  ).add(macroTarnish.mul(0.04));
  const roughness = clamp(
    mix(silverRough, float(p.oxidizedRoughness ?? 0.76), smoothstep(0.14, 0.84, oxidizedMask)),
    0.1,
    0.94,
  );

  const metalness = clamp(
    mix(
      float(p.metalness ?? 0.96),
      float(p.oxidizedMetalness ?? 0.34),
      smoothstep(0.28, 0.92, oxidizedMask),
    ),
    0.18,
    0.98,
  );

  const reliefAmp = p.reliefHeight ?? 0.0040;
  const height = reliefH
    .mul(reliefAmp)
    .add(hammer.mul(0.00030))
    .add(fineBrush.mul(0.00014))
    .add(macroTarnish.mul(0.00020));

  const normal = bumpNormal(height, 1.0);

  return {
    albedo,
    roughness,
    metalness,
    alpha,
    height,
    normal,
    oxidizedMask,
    burnishMask,
  };
}

export function filigreeRimSparkle(P: V3, burnishMask: F): F {
  return max(float(0), lutFbm(P.mul(22.0), 2)).mul(burnishMask);
}
