import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import { clamp, float, max, mix, smoothstep, texture, uv, vec2, vec3 } from 'three/tsl';
import { lod, lutCellDist, lutFbm } from '@/runtime';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);

export type ReliefMapKind = 'dragonCloud' | 'dragonScale' | 'lotusCloud' | 'shaftEngraving';

export interface ReliefTextureBundle {
  /**
   * Packed RGBA8 relief map (LinearSRGBColorSpace):
   *   R = normalized relief height [0..1]
   *   G = multi-radius cavity / trough depth [0..1]
   *   B = convex ridge / crest curvature [0..1]
   *   A = fine chased / inlay accent mask [0..1]
   */
  readonly reliefTex: THREE.DataTexture;
  /** Startup-baked tangent-space normal map (RGBA8) derived from Sobel heightfield gradients. */
  readonly normalTex: THREE.DataTexture;
  readonly width: number;
  readonly height: number;
  readonly bakeMs: number;
}

// ---------------------------------------------------------------------------
// Deterministic PRNG & fast SDF splatting primitives (periodic on [0..W, 0..H])
// ---------------------------------------------------------------------------

function makeRng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function sstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Distance from point (px, py) to line segment (ax, ay)-(bx, by), returning [dist, t]. */
function distSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): [number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 1e-8 ? clamp01(((px - ax) * dx + (py - ay) * dy) / len2) : 0;
  const rx = px - (ax + dx * t);
  const ry = py - (ay + dy * t);
  return [Math.hypot(rx, ry), t];
}

interface SplatBuffer {
  readonly w: number;
  readonly h: number;
  readonly height: Float32Array;
  readonly chisel: Float32Array;
}

/**
 * Splat a tapered, beveled relief stroke with an optional dark moat halo (to crisply separate
 * overlapping scrolls) and a subtle chased inner groove characteristic of Chinese repoussé gold.
 */
function splatPolylineRelief(
  buf: SplatBuffer,
  pts: ReadonlyArray<readonly [number, number, number]>, // [xPx, yPx, radiusPx]
  peakHeight: number,
  opts: {
    moatWidth?: number;
    moatDepth?: number;
    innerGroove?: number;
    chiselBoost?: number;
    periodic?: boolean;
  } = {},
): void {
  if (pts.length < 2) return;
  const { w, h, height, chisel } = buf;
  const moatWidth = opts.moatWidth ?? 4.5;
  const moatDepth = opts.moatDepth ?? 0.22;
  const innerGroove = opts.innerGroove ?? 0.14;
  const chiselBoost = opts.chiselBoost ?? 0.65;
  const periodic = opts.periodic ?? true;

  for (let s = 0; s < pts.length - 1; s++) {
    const [ax, ay, ra] = pts[s];
    const [bx, by, rb] = pts[s + 1];
    const maxR = Math.max(ra, rb) + moatWidth + 2;
    const minX = Math.floor(Math.min(ax, bx) - maxR);
    const maxX = Math.ceil(Math.max(ax, bx) + maxR);
    const minY = Math.floor(Math.min(ay, by) - maxR);
    const maxY = Math.ceil(Math.max(ay, by) + maxR);

    for (let y = minY; y <= maxY; y++) {
      let wy = y;
      if (periodic) {
        wy = ((y % h) + h) % h;
      } else if (wy < 0 || wy >= h) {
        continue;
      }
      const rowOff = wy * w;
      for (let x = minX; x <= maxX; x++) {
        let wx = x;
        if (periodic) {
          wx = ((x % w) + w) % w;
        } else if (wx < 0 || wx >= w) {
          continue;
        }
        const [d, t] = distSeg(x, y, ax, ay, bx, by);
        const rad = ra + (rb - ra) * t;
        if (d > rad + moatWidth) continue;

        const idx = rowOff + wx;
        if (d <= rad) {
          // Crisp steep bevel rising to a bold solid domed antique-gold relief crest
          const u = d / Math.max(rad, 1e-4);
          const bevel = sstep(1.0, 0.22, u);
          const dome = Math.sqrt(Math.max(0, 1 - u * u * 0.86));
          const rimRidge = Math.exp(-Math.pow((u - 0.68) / 0.20, 2)) * 0.14;
          const groove = innerGroove > 0 ? Math.exp(-Math.pow((u - 0.30) / 0.14, 2)) * innerGroove : 0;
          const val = peakHeight * clamp01((0.35 + 0.65 * dome) * bevel + rimRidge - groove);
          if (val > height[idx]) {
            height[idx] = val;
            chisel[idx] = Math.max(chisel[idx], clamp01((1 - u * 0.55) * chiselBoost + rimRidge * 2.2));
          }
        } else if (moatDepth > 0) {
          // Deep chased trough immediately around the scroll so overlapping gold clouds separate cleanly
          const mt = 1 - (d - rad) / moatWidth;
          const drop = mt * mt * moatDepth;
          height[idx] = Math.max(0.01, height[idx] - drop);
        }
      }
    }
  }
}

/** Splat a circular raised gold boss / pearl stud / cloud volute eye. */
function splatBoss(
  buf: SplatBuffer,
  cx: number,
  cy: number,
  radius: number,
  peakHeight: number,
  moatWidth = 3.5,
  periodic = true,
): void {
  const { w, h, height, chisel } = buf;
  const maxR = Math.ceil(radius + moatWidth + 1);
  for (let dy = -maxR; dy <= maxR; dy++) {
    let wy = Math.round(cy) + dy;
    if (periodic) wy = ((wy % h) + h) % h;
    else if (wy < 0 || wy >= h) continue;
    const rowOff = wy * w;
    for (let dx = -maxR; dx <= maxR; dx++) {
      let wx = Math.round(cx) + dx;
      if (periodic) wx = ((wx % w) + w) % w;
      else if (wx < 0 || wx >= w) continue;
      const d = Math.hypot(dx, dy);
      if (d > radius + moatWidth) continue;
      const idx = rowOff + wx;
      if (d <= radius) {
        const u = d / Math.max(radius, 1e-4);
        const val = peakHeight * Math.sqrt(Math.max(0, 1 - u * u * 0.95));
        if (val > height[idx]) {
          height[idx] = val;
          chisel[idx] = Math.max(chisel[idx], clamp01(1 - u * 0.6));
        }
      } else {
        const mt = 1 - (d - radius) / moatWidth;
        height[idx] = Math.max(0.02, height[idx] - mt * mt * 0.16);
      }
    }
  }
}

/** Generate a bold, chunky sculpted Chinese Ruyi auspicious cloud scroll cluster (祥云纹). */
function splatRuyiCloud(
  buf: SplatBuffer,
  cx: number,
  cy: number,
  scale: number,
  angle: number,
  flip: number,
  peak: number,
): void {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const tx = (lx: number, ly: number): [number, number] => {
    const fy = ly * flip;
    return [cx + (lx * ca - fy * sa) * scale, cy + (lx * sa + fy * ca) * scale];
  };

  // 1. Bold sweeping S-curved trailing cloud tail curling into a chunky hook
  const tail: [number, number, number][] = [];
  const tailSteps = 18;
  for (let i = 0; i <= tailSteps; i++) {
    const t = i / tailSteps;
    const lx = -0.04 + t * 1.44;
    const ly = Math.sin(t * Math.PI * 1.4) * 0.32 - t * t * 0.16;
    const r = (0.215 * (1 - 0.45 * t) + 0.055 * Math.sin(t * Math.PI)) * scale;
    const [px, py] = tx(lx, ly);
    tail.push([px, py, Math.max(4.5, r)]);
  }
  const [tipX, tipY] = tx(1.40, -0.20);
  for (let i = 1; i <= 10; i++) {
    const u = i / 10;
    const theta = u * Math.PI * 1.7;
    const rr = (0.21 * (1 - u * 0.62)) * scale;
    const [vx, vy] = tx(1.36 + Math.cos(theta) * (rr / scale), -0.06 + Math.sin(theta) * (rr / scale));
    tail.push([vx, vy, Math.max(3.8, (0.125 * (1 - u * 0.38)) * scale)]);
  }
  splatPolylineRelief(buf, tail, peak * 0.92, { moatWidth: 7.5, moatDepth: 0.42, innerGroove: 0.07 });

  // 2. Classic Chunky Trefoil Ruyi Head: two plump flanking crescent lobes
  for (const side of [-1, 1]) {
    const cheek: [number, number, number][] = [];
    for (let i = 0; i <= 11; i++) {
      const t = i / 11;
      const ang = side * (0.30 + t * 2.05);
      const lx = -0.18 + Math.cos(ang) * 0.40;
      const ly = side * 0.17 + Math.sin(ang) * 0.36;
      const r = (0.195 + 0.065 * Math.sin(t * Math.PI)) * scale;
      const [px, py] = tx(lx, ly);
      cheek.push([px, py, Math.max(4.5, r)]);
    }
    splatPolylineRelief(buf, cheek, peak * 0.96, { moatWidth: 7.0, moatDepth: 0.40, innerGroove: 0.06 });
  }

  // 3. Bold inward C-spiral volute core (focal sculpted golden whorl)
  const spiral: [number, number, number][] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const theta = -0.55 + t * Math.PI * 2.35;
    const rad = (0.36 * (1 - t * 0.72)) * scale;
    const lx = -0.18 + Math.cos(theta) * (rad / scale);
    const ly = 0.02 + Math.sin(theta) * (rad / scale);
    const r = (0.165 * (1 - t * 0.35)) * scale;
    const [px, py] = tx(lx, ly);
    spiral.push([px, py, Math.max(4.0, r)]);
  }
  splatPolylineRelief(buf, spiral, peak, { moatWidth: 7.5, moatDepth: 0.44, innerGroove: 0.05 });

  // Bold raised volute pearl eye & tip curl
  const [ex, ey] = tx(-0.18, 0.02);
  splatBoss(buf, ex, ey, Math.max(5.5, 0.165 * scale), peak * 1.02, 5.0);
  splatBoss(buf, tipX, tipY, Math.max(4.0, 0.105 * scale), peak * 0.94, 4.0);
}

/** Generate a bold interlocking spiral swirl filler to pack the dark bronze ground densely. */
function splatSpiralFiller(
  buf: SplatBuffer,
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  turns: number,
  peak: number,
): void {
  const pts: [number, number, number][] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = startAngle + t * Math.PI * 2 * turns;
    const r = radius * (1 - t * 0.72);
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.max(3.6, radius * (0.31 - 0.10 * t))]);
  }
  splatPolylineRelief(buf, pts, peak, { moatWidth: 5.5, moatDepth: 0.34, innerGroove: 0.04 });
}

// ---------------------------------------------------------------------------
// 4 Dedicated Procedural Relief Heightfield Generators
// ---------------------------------------------------------------------------

/** 1024×1024 Dense Chinese Ruyi Auspicious Cloud & Dragon Filigree Relief (seamless). */
function generateDragonCloudHeight(w: number, h: number): SplatBuffer {
  const height = new Float32Array(w * h);
  const chisel = new Float32Array(w * h);
  const buf: SplatBuffer = { w, h, height, chisel };
  const rand = makeRng(0x88a1c3f1);

  // Deep flat dark antique bronze ground basin (0.02..0.05) so raised gold clouds pop dramatically!
  for (let y = 0; y < h; y++) {
    const fy = (y / h) * Math.PI * 2;
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * Math.PI * 2;
      const fine =
        Math.sin(fx * 19 + Math.cos(fy * 17) * 1.3) * 0.008 +
        Math.cos(fy * 23 - Math.sin(fx * 13) * 1.1) * 0.008;
      height[y * w + x] = 0.03 + fine;
    }
  }

  // Layer 1: Secondary mid-height interlocking spiral fillers (0.64..0.76)
  const bgCols = 6;
  const bgRows = 6;
  for (let gy = 0; gy < bgRows; gy++) {
    for (let gx = 0; gx < bgCols; gx++) {
      const cx = ((gx + 0.5 + (rand() - 0.5) * 0.38) / bgCols) * w;
      const cy = ((gy + 0.5 + (rand() - 0.5) * 0.38) / bgRows) * h;
      splatSpiralFiller(buf, cx, cy, 34 + rand() * 14, rand() * Math.PI * 2, 1.15, 0.68 + rand() * 0.10);
    }
  }

  // Layer 2: Primary Hero Ruyi Auspicious Cloud Scrolls (bold chunky high relief 0.88..0.99)
  // Staggered 5×5 brick lattice gives thick, readable sculptural clouds matching Reference Image #1!
  const cols = 5;
  const rows = 5;
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const stag = (gy & 1) * 0.5;
      const cx = (((gx + stag + 0.25 + (rand() - 0.5) * 0.22) % cols) / cols) * w;
      const cy = ((gy + 0.5 + (rand() - 0.5) * 0.22) / rows) * h;
      const scale = 82 + rand() * 24;
      const baseAngle = ((gx + gy) % 2 === 0 ? 0.18 : -0.30) + (rand() - 0.5) * 0.55;
      const flip = (gx + gy) % 2 === 0 ? 1 : -1;
      splatRuyiCloud(buf, cx, cy, scale, baseAngle, flip, 0.90 + rand() * 0.09);
    }
  }

  // Layer 3: Compact raised scroll curls & bosses filling dark gaps
  for (let i = 0; i < 28; i++) {
    const cx = rand() * w;
    const cy = rand() * h;
    splatSpiralFiller(buf, cx, cy, 22 + rand() * 12, rand() * Math.PI * 2, 0.90, 0.78 + rand() * 0.12);
  }

  return buf;
}

/** 512×512 Overlapping Imbricated Chinese Dragon Scales (seamless, O(1) analytical per pixel). */
function generateDragonScaleHeight(w: number, h: number): SplatBuffer {
  const height = new Float32Array(w * h);
  const chisel = new Float32Array(w * h);
  const cols = 12;
  const rows = 18;

  for (let py = 0; py < h; py++) {
    const v = py / h;
    const rowOff = py * w;
    for (let px = 0; px < w; px++) {
      const u = px / w;

      let bestH = 0.04;
      let bestChisel = 0;
      const gx = u * cols;
      const gy = v * rows;
      const baseRow = Math.floor(gy);

      // Evaluate current and overlapping neighbor scale rows (back-to-front overlap!)
      for (let dr = -1; dr <= 1; dr++) {
        const r = baseRow + dr;
        const stagger = (((r % 2) + 2) % 2) * 0.5;
        const baseCol = Math.floor(gx - stagger);
        for (let dc = -1; dc <= 1; dc++) {
          const c = baseCol + dc;
          const cx = c + stagger + 0.5;
          const cy = r + 0.5;
          const dx = (gx - cx) * 1.05;
          const dy = gy - cy; // +dy points toward lower overlapping tip of the scale

          // Pointed ogee-scalloped dragon scale silhouette
          if (dy < -0.55 || dy > 0.72) continue;
          const widthAtY = 0.56 * Math.sqrt(Math.max(0, 1 - Math.pow((dy + 0.08) / 0.82, 2)));
          const ax = Math.abs(dx);
          if (ax > widthAtY + 0.16) continue;

          // Distance inside scale edge
          const edgeDist = widthAtY - ax;
          const tipDist = 0.70 - dy;
          const distIn = Math.min(edgeDist, tipDist * 0.95);

          if (distIn > 0) {
            // Steep raised golden rim + raised central longitudinal dragon-scale spine keel!
            const bevel = sstep(0.0, 0.14, distIn);
            const slope = sstep(-0.55, 0.58, dy); // rises steeply toward exposed tip
            const rimGlow = Math.exp(-Math.pow((distIn - 0.09) / 0.055, 2)) * 0.16;
            const spineKeel = Math.exp(-Math.pow(ax / 0.095, 2)) * 0.16 * sstep(-0.35, 0.35, dy);
            const fineStriation = Math.sin(ax * 42 + dy * 12) * 0.015;
            // Higher-index rows overlap lower ones cleanly via front-edge occlusion ramp
            const scaleH = clamp01((0.24 + 0.64 * slope) * bevel + rimGlow + spineKeel + fineStriation);
            // Deeper dark pocket tucked immediately below each scale tip
            const overlapPriority = dr * 0.0001;
            if (scaleH + overlapPriority > bestH) {
              bestH = scaleH;
              bestChisel = clamp01(rimGlow * 4.0 + spineKeel * 4.5 + slope * 0.35);
            }
          } else {
            // Crisp dark crevice shadow immediately outside the exposed scale lip
            const outside = -distIn;
            if (outside < 0.11 && dy > -0.1) {
              bestH = Math.min(bestH, 0.03 + outside * 0.45);
            }
          }
        }
      }

      height[rowOff + px] = clamp01(bestH);
      chisel[rowOff + px] = clamp01(bestChisel);
    }
  }
  return { w, h, height, chisel };
}

/** 512×512 Repeating Lotus-Veining & Spiral Cloud Trim Relief for collars, petals & arches. */
function generateLotusCloudHeight(w: number, h: number): SplatBuffer {
  const height = new Float32Array(w * h);
  const chisel = new Float32Array(w * h);
  const buf: SplatBuffer = { w, h, height, chisel };

  // Subtle vertical chased veining + hammered ground
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const flute = Math.pow(Math.abs(Math.sin(u * Math.PI * 16)), 0.7) * 0.18;
      const grain = Math.sin(u * Math.PI * 48 + v * Math.PI * 12) * 0.015;
      height[y * w + x] = 0.16 + flute + grain;
    }
  }

  // Twin ornamental scrolling cloud bands
  for (let row = 0; row < 4; row++) {
    const cy = ((row + 0.5) / 4) * h;
    for (let col = 0; col < 6; col++) {
      const cx = (((col + (row & 1) * 0.5 + 0.5) % 6) / 6) * w;
      splatSpiralFiller(buf, cx, cy, 34, (col + row) * 0.9, 1.35, 0.88);
      splatBoss(buf, cx, cy, 7.5, 0.96, 3.0);
    }
  }

  return buf;
}

/**
 * 1024×512 Central Iron-Bronze Shaft Engraving Map:
 *   - Top & bottom ferrule collars: archaic leiwen (回纹) fretwork + cloud border bands
 *   - Center front band: deeply chiseled inlaid antique-gold seal script "如意金箍棒"
 */
function generateShaftEngravingHeight(w: number, h: number): SplatBuffer {
  const height = new Float32Array(w * h);
  const chisel = new Float32Array(w * h);
  const buf: SplatBuffer = { w, h, height, chisel };

  // Hand-forged dark iron-bronze base surface (mid-elevation 0.54)
  for (let y = 0; y < h; y++) {
    const fy = (y / h) * Math.PI * 2;
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * Math.PI * 2;
      const forge =
        Math.sin(fx * 11 + Math.sin(fy * 9) * 1.4) * 0.025 +
        Math.cos(fy * 19 - Math.cos(fx * 17) * 1.2) * 0.018;
      height[y * w + x] = 0.54 + forge;
    }
  }

  // Helper to carve an inlaid gold stroke: recessed dark moat + bright gold inlay core (`chisel = 1`)
  const carveInlayStroke = (
    pts: ReadonlyArray<readonly [number, number]>,
    radiusPx: number,
  ) => {
    const strokePts: [number, number, number][] = pts.map(([x, y]) => [x, y, radiusPx]);
    // Slightly raised gold inlay nestled inside a deeply chiseled moat
    splatPolylineRelief(buf, strokePts, 0.78, {
      moatWidth: radiusPx * 0.95,
      moatDepth: 0.44,
      innerGroove: 0,
      chiselBoost: 1.0,
      periodic: false,
    });
  };

  // Archaic Leiwen (回纹) bronze fretwork bands at top (v ∈ [0.04, 0.13]) and bottom (v ∈ [0.87, 0.96])
  for (const bandY of [h * 0.085, h * 0.915]) {
    const cells = 16;
    const cellW = w / cells;
    const halfH = h * 0.036;
    // Border framing lines
    carveInlayStroke([[0, bandY - halfH - 5], [w - 1, bandY - halfH - 5]], 2.2);
    carveInlayStroke([[0, bandY + halfH + 5], [w - 1, bandY + halfH + 5]], 2.2);
    for (let i = 0; i < cells; i++) {
      const x0 = i * cellW + 5;
      const x1 = (i + 1) * cellW - 5;
      const xm = (x0 + x1) * 0.5;
      const y0 = bandY - halfH;
      const y1 = bandY + halfH;
      carveInlayStroke(
        [
          [x0, y1], [x0, y0], [x1, y0], [x1, y1],
          [x0 + cellW * 0.22, y1], [x0 + cellW * 0.22, y0 + halfH * 0.45],
          [x1 - cellW * 0.22, y0 + halfH * 0.45], [x1 - cellW * 0.22, bandY + halfH * 0.25],
          [xm, bandY + halfH * 0.25],
        ],
        2.1,
      );
    }
  }

  // Five archaic bronze-inscription seal-script characters: 如 意 金 箍 棒
  // Placed cleanly vertically along the center front face (u ≈ 0.50, v ∈ [0.22..0.78])
  // Note: cylinder V runs vertically along shaft; U wraps horizontally around circumference.
  const drawGlyph = (
    cx: number,
    cy: number,
    gw: number,
    gh: number,
    strokes: ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
  ) => {
    for (const s of strokes) {
      carveInlayStroke(
        s.map(([nx, ny]) => [cx + nx * gw, cy + ny * gh] as const),
        2.6,
      );
    }
  };

  // Place two symmetric inscriptions on front (u=0.25) and back (u=0.75) faces of the shaft
  for (const uFace of [0.25, 0.75]) {
    const cx = w * uFace;
    const gw = 26;
    const gh = 22;

    // 1. 如 (Rú) — 女 + 口
    drawGlyph(cx, h * 0.26, gw, gh, [
      [[-0.75, -0.75], [-0.45, 0.15], [-0.15, 0.78]],
      [[-0.18, -0.55], [-0.42, 0.25], [-0.82, 0.75]],
      [[-0.90, -0.15], [-0.08, -0.15]],
      [[0.12, -0.55], [0.82, -0.55], [0.82, 0.65], [0.12, 0.65], [0.12, -0.55]],
    ]);

    // 2. 意 (Yì) — 立 + 日 + 心
    drawGlyph(cx, h * 0.38, gw, gh, [
      [[0, -0.92], [0, -0.64]],
      [[-0.75, -0.62], [0.75, -0.62]],
      [[-0.45, -0.58], [-0.28, -0.26]],
      [[0.45, -0.58], [0.28, -0.26]],
      [[-0.85, -0.24], [0.85, -0.24]],
      [[-0.55, -0.02], [0.55, -0.02], [0.55, 0.42], [-0.55, 0.42], [-0.55, -0.02]],
      [[-0.50, 0.20], [0.50, 0.20]],
      [[-0.72, 0.64], [-0.82, 0.88]],
      [[-0.35, 0.62], [-0.18, 0.90], [0.42, 0.90], [0.52, 0.74]],
      [[0.02, 0.58], [0.12, 0.72]],
      [[0.68, 0.60], [0.85, 0.84]],
    ]);

    // 3. 金 (Jīn) — 人 roof + 王 + twin dots
    drawGlyph(cx, h * 0.50, gw, gh, [
      [[0, -0.90], [-0.86, -0.18]],
      [[0, -0.90], [0.86, -0.18]],
      [[-0.52, -0.24], [0.52, -0.24]],
      [[-0.65, 0.20], [0.65, 0.20]],
      [[0, -0.24], [0, 0.82]],
      [[-0.82, 0.82], [0.82, 0.82]],
      [[-0.48, 0.42], [-0.32, 0.64]],
      [[0.48, 0.42], [0.32, 0.64]],
    ]);

    // 4. 箍 (Gū) — 竹 top + 扌 + 匝
    drawGlyph(cx, h * 0.62, gw, gh, [
      [[-0.62, -0.90], [-0.82, -0.45]],
      [[-0.68, -0.66], [-0.12, -0.66]],
      [[-0.38, -0.66], [-0.28, -0.42]],
      [[0.22, -0.90], [0.06, -0.45]],
      [[0.18, -0.66], [0.82, -0.66]],
      [[0.52, -0.66], [0.62, -0.42]],
      [[-0.82, -0.15], [-0.26, -0.15]],
      [[-0.54, -0.34], [-0.54, 0.86]],
      [[-0.84, 0.34], [-0.24, 0.12]],
      [[0.02, -0.22], [0.86, -0.22]],
      [[0.04, -0.22], [0.04, 0.82], [0.86, 0.82]],
      [[0.24, 0.08], [0.76, 0.08], [0.76, 0.58]],
      [[0.48, -0.10], [0.48, 0.68]],
    ]);

    // 5. 棒 (Bàng) — 木 + 奉
    drawGlyph(cx, h * 0.74, gw, gh, [
      [[-0.86, -0.32], [-0.24, -0.32]],
      [[-0.55, -0.84], [-0.55, 0.86]],
      [[-0.55, -0.28], [-0.88, 0.48]],
      [[-0.55, -0.22], [-0.24, 0.24]],
      [[-0.04, -0.66], [0.76, -0.66]],
      [[0.02, -0.36], [0.70, -0.36]],
      [[-0.12, -0.06], [0.86, -0.06]],
      [[0.36, -0.88], [0.22, -0.06], [-0.14, 0.34]],
      [[0.36, -0.36], [0.58, 0.02], [0.88, 0.36]],
      [[0.06, 0.28], [0.66, 0.28]],
      [[-0.04, 0.56], [0.76, 0.56]],
      [[0.36, 0.06], [0.36, 0.88]],
    ]);
  }

  return buf;
}

// ---------------------------------------------------------------------------
// Fast Cavity, Ridge Curvature & Sobel Normal Packer
// ---------------------------------------------------------------------------

function buildPackedReliefBundle(buf: SplatBuffer, normalScale: number, periodicY: boolean): ReliefTextureBundle {
  const t0 = performance.now();
  const { w, h, height, chisel } = buf;
  const n = w * h;

  // Separable fast box blur (radius 7 px) to estimate local surrounding elevation for cavity & curvature
  const blurH = new Float32Array(n);
  const blur = new Float32Array(n);
  const R = 7;
  const invSpan = 1 / (2 * R + 1);

  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let sum = 0;
    for (let k = -R; k <= R; k++) sum += height[rowOff + (((k % w) + w) % w)];
    for (let x = 0; x < w; x++) {
      blurH[rowOff + x] = sum * invSpan;
      const xOut = (((x - R) % w) + w) % w;
      const xIn = (((x + R + 1) % w) + w) % w;
      sum += height[rowOff + xIn] - height[rowOff + xOut];
    }
  }

  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -R; k <= R; k++) {
      const yy = periodicY ? (((k % h) + h) % h) : Math.max(0, Math.min(h - 1, k));
      sum += blurH[yy * w + x];
    }
    for (let y = 0; y < h; y++) {
      blur[y * w + x] = sum * invSpan;
      const yOut = periodicY ? (((y - R) % h) + h) % h : Math.max(0, Math.min(h - 1, y - R));
      const yIn = periodicY ? (((y + R + 1) % h) + h) % h : Math.max(0, Math.min(h - 1, y + R + 1));
      sum += blurH[yIn * w + x] - blurH[yOut * w + x];
    }
  }

  const reliefRGBA = new Uint8Array(n * 4);
  const normalRGBA = new Uint8Array(n * 4);

  for (let y = 0; y < h; y++) {
    const ym = periodicY ? (y === 0 ? h - 1 : y - 1) : Math.max(0, y - 1);
    const yp = periodicY ? (y === h - 1 ? 0 : y + 1) : Math.min(h - 1, y + 1);
    const rowM = ym * w;
    const row0 = y * w;
    const rowP = yp * w;

    for (let x = 0; x < w; x++) {
      const xm = x === 0 ? w - 1 : x - 1;
      const xp = x === w - 1 ? 0 : x + 1;
      const i = row0 + x;
      const hv = clamp01(height[i]);
      const localAvg = blur[i];
      const delta = hv - localAvg;

      // Cavity: strongly high across the entire recessed dark bronze ground basin (hv < 0.35) AND concave troughs
      const troughAO = sstep(0.48, 0.12, hv);
      const localConcave = clamp01((-delta) * 2.5);
      const cavity = clamp01(Math.max(troughAO, troughAO * 0.75 + localConcave * 0.60));

      // Convex ridge curvature: solid high across raised gold cloud/scale crests & beveled rims
      const ridgeCrest = clamp01(delta * 2.4 + sstep(0.36, 0.88, hv) * 0.78);

      // Sobel gradient for tangent-space normal
      const gx =
        height[rowM + xp] + 2 * height[row0 + xp] + height[rowP + xp] -
        (height[rowM + xm] + 2 * height[row0 + xm] + height[rowP + xm]);
      const gy =
        height[rowP + xm] + 2 * height[rowP + x] + height[rowP + xp] -
        (height[rowM + xm] + 2 * height[rowM + x] + height[rowM + xp]);
      const nx = -gx * normalScale;
      const ny = -gy * normalScale;
      const nz = 1.0;
      const invL = 1 / Math.hypot(nx, ny, nz);

      const o = i * 4;
      reliefRGBA[o] = Math.round(hv * 255);
      reliefRGBA[o + 1] = Math.round(cavity * 255);
      reliefRGBA[o + 2] = Math.round(ridgeCrest * 255);
      reliefRGBA[o + 3] = Math.round(clamp01(chisel[i]) * 255);

      normalRGBA[o] = Math.round((nx * invL * 0.5 + 0.5) * 255);
      normalRGBA[o + 1] = Math.round((ny * invL * 0.5 + 0.5) * 255);
      normalRGBA[o + 2] = Math.round((nz * invL * 0.5 + 0.5) * 255);
      normalRGBA[o + 3] = 255;
    }
  }

  const makeTex = (data: Uint8Array) => {
    const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = periodicY ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    reliefTex: makeTex(reliefRGBA),
    normalTex: makeTex(normalRGBA),
    width: w,
    height: h,
    bakeMs: Math.round((performance.now() - t0) * 10) / 10,
  };
}

const RELIEF_CACHE = new Map<ReliefMapKind, ReliefTextureBundle>();

/**
 * Retrieve (or deterministically bake once at startup) a seamless procedural high-relief
 * packed texture bundle (`height`, `cavity`, `curvature`, `chisel` + Sobel `normalTex`).
 * Zero external image URLs; bakes in < 80 ms total across all kinds.
 */
export function getOrBakeReliefMaps(kind: ReliefMapKind): ReliefTextureBundle {
  const cached = RELIEF_CACHE.get(kind);
  if (cached) return cached;

  const tStart = performance.now();
  let buf: SplatBuffer;
  let normalScale = 2.4;
  let periodicY = true;
  if (kind === 'dragonCloud') {
    buf = generateDragonCloudHeight(1024, 1024);
    normalScale = 2.8;
  } else if (kind === 'dragonScale') {
    buf = generateDragonScaleHeight(512, 512);
    normalScale = 2.6;
  } else if (kind === 'lotusCloud') {
    buf = generateLotusCloudHeight(512, 512);
    normalScale = 2.1;
  } else {
    buf = generateShaftEngravingHeight(1024, 512);
    normalScale = 2.2;
    periodicY = false;
  }

  const packed = buildPackedReliefBundle(buf, normalScale, periodicY);
  const totalMs = Math.round((performance.now() - tStart) * 10) / 10;
  const bundle: ReliefTextureBundle = {
    reliefTex: packed.reliefTex,
    normalTex: packed.normalTex,
    width: packed.width,
    height: packed.height,
    bakeMs: totalMs,
  };
  RELIEF_CACHE.set(kind, bundle);
  return bundle;
}

// ---------------------------------------------------------------------------
// Q3 Pure TSL Operator: reliefCavityGoldPolish
// ---------------------------------------------------------------------------

export interface ReliefCavityGoldPolishParams {
  /** Local or world position for Q1 VolumeNoiseLUT hammered micro-pitting. */
  P: V3;
  /** Per-vertex contact occlusion (`aOcc` from Q1 `contactOccNode()`). */
  occ: F;
  /** Screen-space signed surface curvature (Q1 `surfaceCurvature()`). */
  curvature: F;
  /** Procedural relief map kind to bind (or supply an explicit `ReliefTextureBundle`). */
  kind?: ReliefMapKind;
  bundle?: ReliefTextureBundle;
  /** UV tiling repeat `[uRepeat, vRepeat]` applied to the relief map. */
  uvRepeat?: readonly [number, number];
  /** Optional custom UV node (defaults to mesh `uv()`). */
  uvNode?: V2;
  /** Deep oxidized antique bronze crevice color (linear vec3, default ~ `#1a1510`). */
  cavityColor?: V3;
  /** Mid-tone antique brass flank color (linear vec3, default ~ `#8a6d32`). */
  midBrassColor?: V3;
  /** Burnished antique gold raised ridge color (linear vec3, default ~ `#e4c368`). */
  ridgeGoldColor?: V3;
  /** Specular glint highlight tint on sharpest crests (linear vec3, default ~ `#f4dc8c`). */
  crestHighlightColor?: V3;
  /** Relief physical height amplitude in metres for single-height `bumpNormal` (default `0.0042`). */
  reliefDepth?: number;
  /** Hand-hammered Worley pit frequency in 1/m (default `48`). */
  hammerFreq?: number;
  /** Hand-hammered pit bump amplitude in metres (default `0.00045`). */
  hammerDepth?: number;
  /** Weight of 3D mesh geometric curvature + `aOcc` in gold ridge polishing (default `0.55`). */
  geoCurvatureWeight?: number;
  /** Roughness inside deep dark crevices (default `0.86`). */
  cavityRoughness?: number;
  /** Roughness on burnished gold raised crests (default `0.24`). */
  ridgeRoughness?: number;
  /** Metalness on raised antique gold (default `0.95`). */
  ridgeMetalness?: number;
  /** Metalness inside oxidized dark bronze crevices (default `0.34`). */
  cavityMetalness?: number;
  /** Optional weight [0..1] controlling how strongly the relief texture modulates vs pure 3D geometry. */
  reliefStrength?: number;
}

export interface ReliefCavityGoldPolishResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  /** Summed single scalar heightfield (metres) ready for Q1 `bumpNormal(res.height)`. */
  height: F;
  /** Combined deep bronze crevice / contact-occlusion cavity mask in [0, 1]. */
  cavity: F;
  /** Burnished antique gold ridge crest polish mask in [0, 1]. */
  goldRidgeMask: F;
  /** Raw baked relief texture sample `(height, cavity, curvature, chisel)`. */
  reliefSample: Node<'vec4'>;
}

function linearColorVec(hex: string): V3 {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Relief Cavity Antique Bronze & Burnished Gold Polish.
 *
 * Combines a startup-baked procedural high-relief atlas (`height`, `cavity`, `ridgeCurvature`,
 * `chisel`) with Q1 `VolumeNoiseLUT` hand-hammered micro-pitting, per-vertex contact occlusion
 * (`aOcc`), and 3D screen-space curvature (`surfaceCurvature()`):
 *   - Deep recessed troughs -> darkened antique sulfide bronze (`#1a1510`, rough `0.78–0.92`, low reflectance)
 *   - Raised dragon scales, cloud scrolls & sculpted 3D bevels -> burnished antique gold
 *     (`#d8b65c` -> `#f0d686`, metalness `0.94+`, rough `0.22–0.38`)
 *   - Outputs ONE summed scalar `height` for Q2 Single-Height `bumpNormal(res.height)` (WebGPU + WebGL2 safe).
 */
export function reliefCavityGoldPolish(p: ReliefCavityGoldPolishParams): ReliefCavityGoldPolishResult {
  const bundle = p.bundle ?? getOrBakeReliefMaps(p.kind ?? 'dragonCloud');
  const [ru, rv] = p.uvRepeat ?? [1, 1];
  const baseUv = p.uvNode ?? uv();
  const sampleUv = ru === 1 && rv === 1 ? baseUv : baseUv.mul(vec2(ru, rv));

  const reliefSample = texture(bundle.reliefTex, sampleUv);
  const relH = reliefSample.r;
  const relCav = reliefSample.g;
  const relCurv = reliefSample.b;
  const relChisel = reliefSample.a;

  const reliefStrength = p.reliefStrength ?? 1.0;
  const hammerFreq = p.hammerFreq ?? 48;
  const hammerDepth = p.hammerDepth ?? 0.00045;
  const reliefDepth = p.reliefDepth ?? 0.0042;
  const geoWeight = p.geoCurvatureWeight ?? 0.55;

  // Hand-hammered micro-pitting & macro patina warmth drift via Q1 VolumeNoiseLUT (2 hardware 3D fetches)
  const hamLod = lod(hammerFreq);
  const cellD = lutCellDist(p.P.mul(hammerFreq));
  const hammerCup = float(1).sub(smoothstep(0.06, 0.48, cellD)).mul(hamLod);
  const macroNoise = lutFbm(p.P.mul(6.5), 3);
  const microGrain = lutFbm(p.P.mul(42.0), 2).mul(lod(42));

  // Combine baked relief cavities with 3D mesh contact occlusion (aOcc) and concave geometry curvature
  const geoConcave = smoothstep(1.2, 10.0, p.curvature.negate());
  const geoConvex = smoothstep(0.6, 8.0, p.curvature);
  const contactDark = float(1).sub(sat(p.occ));

  const cavity = sat(
    max(
      relCav.mul(reliefStrength),
      max(contactDark.mul(0.86), geoConcave.mul(geoWeight * 0.78)),
    ).add(hammerCup.mul(0.06)),
  );

  // Burnished antique gold polish cleanly fills the entire plump crest of every raised cloud scroll & dragon scale
  // while leaving recessed valleys and moats deep matte espresso-bronze!
  const reliefGold = smoothstep(0.14, 0.46, relH.mul(0.95).add(relCurv.mul(0.28)).add(relChisel.mul(0.10)));
  const geoGold = sat(geoConvex.mul(geoWeight * 0.55).add(smoothstep(0.45, 0.92, sat(p.occ)).mul(0.86)));
  const goldRidgeMask = sat(
    mix(geoGold, max(reliefGold, geoConvex.mul(geoWeight * 0.35).mul(smoothstep(0.10, 0.40, relH))), reliefStrength)
      .mul(float(1).sub(contactDark.mul(0.62)))
      .add(macroNoise.mul(0.035)),
  );

  const crestSparkle = smoothstep(0.52, 0.92, relCurv.mul(reliefStrength).add(geoConvex.mul(0.48)))
    .mul(sat(p.occ));

  // Color ramp: deep espresso-bronze cavity -> antique olive-brass flank -> pale champagne burnished gold crest
  const cavityCol = p.cavityColor ?? linearColorVec('#1a1510');
  const midBrassCol = p.midBrassColor ?? linearColorVec('#7e6c3d');
  const ridgeGoldCol = p.ridgeGoldColor ?? linearColorVec('#d4be74');
  const crestHiCol = p.crestHighlightColor ?? linearColorVec('#efe09c');

  // Subtle macro metallurgical tarnish & warmth variation across the bronze/gold alloy
  const alloyWarmth = mix(vec3(0.95, 0.93, 0.89), vec3(1.05, 1.02, 0.95), macroNoise.mul(0.5).add(0.5));
  let albedo = mix(cavityCol, midBrassCol, smoothstep(0.12, 0.48, goldRidgeMask));
  albedo = mix(albedo, ridgeGoldCol, smoothstep(0.36, 0.76, goldRidgeMask));
  albedo = mix(albedo, crestHiCol, crestSparkle.mul(0.58));
  // Enforce deep dark bronze ONLY inside recessed basins & contact occlusion (never muddy raised gold crests!)
  const basinDarkMask = smoothstep(0.52, 0.90, cavity)
    .mul(mix(float(1), smoothstep(0.46, 0.14, relH), reliefStrength));
  albedo = mix(albedo, cavityCol.mul(0.78), max(basinDarkMask, contactDark.mul(0.82)).mul(0.92));
  albedo = albedo.mul(alloyWarmth).mul(float(1).sub(hammerCup.mul(0.06)).add(microGrain.mul(0.03)));

  // Roughness: matte oxidized sulfide inside troughs (0.82–0.92) vs burnished satin-gold ridges (0.22–0.36)
  const cavRough = p.cavityRoughness ?? 0.88;
  const rdgRough = p.ridgeRoughness ?? 0.25;
  const roughness = clamp(
    mix(float(cavRough), float(rdgRough), smoothstep(0.24, 0.78, goldRidgeMask))
      .add(cavity.mul(0.08))
      .add(hammerCup.mul(0.05))
      .add(microGrain.mul(0.04))
      .sub(crestSparkle.mul(0.04)),
    0.18,
    0.95,
  );

  // Metalness: low-reflectance oxidized patina in troughs vs true metallic antique gold on raised ridges
  const cavMetal = p.cavityMetalness ?? 0.24;
  const rdgMetal = p.ridgeMetalness ?? 0.94;
  const metalness = clamp(
    mix(float(cavMetal), float(rdgMetal), smoothstep(0.22, 0.68, goldRidgeMask))
      .mul(float(1).sub(smoothstep(0.58, 0.92, cavity).mul(0.62))),
    0.12,
    0.97,
  );

  // Single summed heightfield (metres) for Q1 bumpNormal (relief + hand-hammered cups + fine alloy grain)
  const height = relH
    .mul(reliefDepth * reliefStrength)
    .sub(hammerCup.mul(hammerDepth))
    .add(microGrain.mul(0.00018));

  return {
    albedo,
    roughness,
    metalness,
    height,
    cavity,
    goldRidgeMask,
    reliefSample,
  };
}
