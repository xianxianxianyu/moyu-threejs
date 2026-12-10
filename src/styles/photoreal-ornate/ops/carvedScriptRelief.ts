import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import { clamp, float, max, mix, smoothstep, texture, uv, vec2, vec3 } from 'three/tsl';
import { lod, lutCellDist, lutFbm } from '@/runtime';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);

export type CarvedScriptKind = 'sutraDrum' | 'cloudFrieze' | 'stupaNiche';

export interface CarvedScriptTextureBundle {
  /**
   * Packed RGBA8 relief DataTexture (1024×512, LinearSRGBColorSpace):
   *   R = normalized sculptural relief height [0..1]
   *   G = multi-radius cavity / incised recess depth [0..1]
   *   B = convex ridge / beveled lip crest curvature [0..1]
   *   A = carved scripture / huiwen / niche ornament mask [0..1]
   */
  readonly reliefTex: THREE.DataTexture;
  /** Startup-baked tangent-space Sobel normal map derived from the relief heightfield. */
  readonly normalTex: THREE.DataTexture;
  readonly width: number;
  readonly height: number;
  readonly bakeMs: number;
}

// ---------------------------------------------------------------------------
// Deterministic PRNG & fast SDF relief splatting primitives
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

function distSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): [number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 1e-8 ? clamp01(((px - ax) * dx + (py - ay) * dy) / len2) : 0;
  const rx = px - (ax + dx * t);
  const ry = py - (ay + dy * t);
  return [Math.hypot(rx, ry), t];
}

interface ReliefBuf {
  readonly w: number;
  readonly h: number;
  readonly height: Float32Array;
  readonly mask: Float32Array;
}

/** Splat a raised beveled bronze relief stroke with optional flanking chisel trough. */
function splatRaisedStroke(
  buf: ReliefBuf,
  pts: ReadonlyArray<readonly [number, number, number]>,
  peak: number,
  opts: { moatWidth?: number; moatDepth?: number; maskBoost?: number; periodicX?: boolean; periodicY?: boolean } = {},
): void {
  if (pts.length < 2) return;
  const { w, h, height, mask } = buf;
  const moatWidth = opts.moatWidth ?? 3.0;
  const moatDepth = opts.moatDepth ?? 0.24;
  const maskBoost = opts.maskBoost ?? 0.8;
  const periodicX = opts.periodicX ?? true;
  const periodicY = opts.periodicY ?? false;

  for (let s = 0; s < pts.length - 1; s++) {
    const [ax, ay, ra] = pts[s];
    const [bx, by, rb] = pts[s + 1];
    const maxR = Math.max(ra, rb) + moatWidth + 1.5;
    const minX = Math.floor(Math.min(ax, bx) - maxR);
    const maxX = Math.ceil(Math.max(ax, bx) + maxR);
    const minY = Math.floor(Math.min(ay, by) - maxR);
    const maxY = Math.ceil(Math.max(ay, by) + maxR);

    for (let y = minY; y <= maxY; y++) {
      let wy = y;
      if (periodicY) wy = ((y % h) + h) % h;
      else if (wy < 0 || wy >= h) continue;
      const rowOff = wy * w;
      for (let x = minX; x <= maxX; x++) {
        let wx = x;
        if (periodicX) wx = ((x % w) + w) % w;
        else if (wx < 0 || wx >= w) continue;

        const [d, t] = distSeg(x, y, ax, ay, bx, by);
        const rad = ra + (rb - ra) * t;
        if (d > rad + moatWidth) continue;

        const idx = rowOff + wx;
        if (d <= rad) {
          const u = d / Math.max(rad, 1e-4);
          const dome = Math.sqrt(Math.max(0, 1 - u * u * 0.82));
          const bevel = sstep(1.0, 0.2, u);
          const val = peak * clamp01((0.35 + 0.65 * dome) * bevel);
          if (val > height[idx]) {
            height[idx] = val;
            mask[idx] = Math.max(mask[idx], clamp01((1 - u * 0.45) * maskBoost));
          }
        } else if (moatDepth > 0) {
          const mt = 1 - (d - rad) / moatWidth;
          height[idx] = Math.max(0.02, height[idx] - mt * mt * moatDepth);
        }
      }
    }
  }
}

/** Carve an incised V-groove calligraphy stroke with crisp light-catching raised edge lip. */
function carveIncisedStroke(
  buf: ReliefBuf,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
  depth = 0.42,
): void {
  const { w, h, height, mask } = buf;
  const lipWidth = radius * 0.95;
  const maxR = radius + lipWidth + 1;
  const minX = Math.max(0, Math.floor(Math.min(ax, bx) - maxR));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + maxR));
  const minY = Math.max(0, Math.floor(Math.min(ay, by) - maxR));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(ay, by) + maxR));

  for (let y = minY; y <= maxY; y++) {
    const rowOff = y * w;
    for (let x = minX; x <= maxX; x++) {
      const [d] = distSeg(x, y, ax, ay, bx, by);
      if (d > radius + lipWidth) continue;
      const idx = rowOff + x;
      if (d <= radius) {
        const u = d / Math.max(radius, 1e-4);
        const cut = (1 - u * u) * depth;
        height[idx] = Math.max(0.04, height[idx] - cut);
        mask[idx] = Math.max(mask[idx], clamp01(1 - u * 0.4));
      } else {
        // Subtle chased burr lip around incised kanji stroke catches cold winter skylight!
        const lt = 1 - (d - radius) / lipWidth;
        height[idx] = Math.min(0.95, height[idx] + lt * lt * 0.08);
      }
    }
  }
}

function splatBoss(buf: ReliefBuf, cx: number, cy: number, radius: number, peak: number): void {
  const { w, h, height, mask } = buf;
  const maxR = Math.ceil(radius + 3);
  for (let dy = -maxR; dy <= maxR; dy++) {
    const wy = Math.round(cy) + dy;
    if (wy < 0 || wy >= h) continue;
    const rowOff = wy * w;
    for (let dx = -maxR; dx <= maxR; dx++) {
      const wx = (((Math.round(cx) + dx) % w) + w) % w;
      const d = Math.hypot(dx, dy);
      if (d > radius + 2.5) continue;
      const idx = rowOff + wx;
      if (d <= radius) {
        const u = d / Math.max(radius, 1e-4);
        const val = peak * Math.sqrt(Math.max(0, 1 - u * u * 0.9));
        if (val > height[idx]) {
          height[idx] = val;
          mask[idx] = Math.max(mask[idx], clamp01(1 - u * 0.5));
        }
      } else {
        const mt = 1 - (d - radius) / 2.5;
        height[idx] = Math.max(0.03, height[idx] - mt * mt * 0.14);
      }
    }
  }
}

/**
 * 16 compact archaic Buddhist-sutra glyph templates in normalized [-1..1] box coordinates.
 * Inspired by carved stele & bronze stupa scripture (般若波罗蜜多心经 / 浮屠铭文).
 */
const SUTRA_GLYPHS: ReadonlyArray<ReadonlyArray<readonly [number, number, number, number]>> = [
  // 佛-like (vertical + bow/loops)
  [[-0.75, -0.8, -0.75, 0.8], [-0.85, -0.3, -0.45, -0.8], [-0.2, -0.75, 0.75, -0.75], [0.75, -0.75, 0.75, -0.15], [-0.2, -0.15, 0.75, -0.15], [-0.2, -0.15, -0.2, 0.45], [-0.2, 0.45, 0.82, 0.45], [0.15, -0.9, 0.15, 0.85], [0.55, -0.85, 0.55, 0.85]],
  // 经 / 法-like (enclosure + cross)
  [[-0.8, -0.75, 0.8, -0.75], [-0.8, 0.0, 0.8, 0.0], [-0.8, 0.75, 0.8, 0.75], [0.0, -0.85, 0.0, 0.85], [-0.65, -0.75, -0.65, 0.75], [0.65, -0.75, 0.65, 0.75]],
  // 空-like (roof + cave + craft)
  [[0.0, -0.92, 0.0, -0.62], [-0.82, -0.58, 0.82, -0.58], [-0.82, -0.58, -0.82, -0.22], [0.82, -0.58, 0.82, -0.22], [-0.35, -0.48, -0.72, 0.0], [0.35, -0.48, 0.72, 0.0], [-0.62, 0.25, 0.62, 0.25], [0.0, 0.25, 0.0, 0.78], [-0.84, 0.78, 0.84, 0.78]],
  // 心-like (curved base + dots)
  [[-0.78, 0.1, -0.88, 0.65], [-0.42, -0.15, -0.25, 0.78], [-0.25, 0.78, 0.55, 0.78], [0.55, 0.78, 0.65, 0.35], [-0.05, -0.65, 0.15, -0.1], [0.62, -0.35, 0.88, 0.25]],
  // 陀-like (pillar + double roof + spoon)
  [[-0.78, -0.82, -0.78, 0.85], [-0.78, -0.82, -0.35, -0.52], [-0.35, -0.52, -0.72, -0.1], [0.22, -0.9, 0.22, -0.58], [-0.2, -0.58, 0.82, -0.58], [-0.2, -0.58, -0.2, -0.22], [0.82, -0.58, 0.82, -0.22], [0.08, -0.32, 0.08, 0.78], [0.08, 0.78, 0.82, 0.78], [0.08, 0.22, 0.74, -0.05]],
  // 无-like (four strokes sweeping)
  [[-0.72, -0.72, 0.72, -0.72], [-0.88, -0.08, 0.88, -0.08], [0.0, -0.72, -0.75, 0.82], [0.08, -0.08, 0.18, 0.78], [0.18, 0.78, 0.85, 0.78]],
  // 明-like (sun + moon)
  [[-0.82, -0.68, -0.22, -0.68], [-0.82, -0.68, -0.82, 0.55], [-0.22, -0.68, -0.22, 0.55], [-0.82, -0.06, -0.22, -0.06], [-0.82, 0.55, -0.22, 0.55], [0.12, -0.8, 0.78, -0.8], [0.12, -0.8, 0.05, 0.85], [0.78, -0.8, 0.78, 0.85], [0.12, -0.25, 0.78, -0.25], [0.12, 0.25, 0.78, 0.25]],
  // 塔-like (earth + grass + pagoda)
  [[-0.86, -0.15, -0.35, -0.15], [-0.6, -0.72, -0.6, 0.55], [-0.88, 0.65, -0.32, 0.42], [-0.22, -0.62, 0.85, -0.62], [0.08, -0.85, 0.08, -0.38], [0.55, -0.85, 0.55, -0.38], [0.32, -0.35, -0.22, 0.15], [0.32, -0.35, 0.86, 0.15], [-0.08, 0.18, 0.72, 0.18], [-0.02, 0.42, 0.66, 0.42], [-0.02, 0.42, -0.02, 0.85], [0.66, 0.42, 0.66, 0.85], [-0.02, 0.85, 0.66, 0.85]],
  // 界-like (field +介)
  [[-0.68, -0.84, 0.68, -0.84], [-0.68, -0.84, -0.68, -0.12], [0.68, -0.84, 0.68, -0.12], [-0.68, -0.48, 0.68, -0.48], [-0.68, -0.12, 0.68, -0.12], [0.0, -0.84, 0.0, -0.12], [0.0, -0.12, -0.82, 0.42], [0.0, -0.12, 0.82, 0.42], [-0.32, 0.22, -0.32, 0.85], [0.35, 0.22, 0.35, 0.85]],
  // 般-like (boat + strike)
  [[-0.78, -0.65, -0.18, -0.65], [-0.78, -0.65, -0.78, 0.82], [-0.18, -0.65, -0.18, 0.82], [-0.9, 0.02, -0.06, 0.02], [-0.48, -0.35, -0.48, 0.38], [0.18, -0.72, 0.72, -0.72], [0.18, -0.72, 0.18, -0.18], [0.72, -0.72, 0.72, -0.18], [0.15, 0.06, 0.82, 0.06], [0.82, 0.06, 0.12, 0.82], [0.22, 0.12, 0.85, 0.82]],
  // 谛-like (speech + emperor)
  [[-0.72, -0.78, -0.52, -0.55], [-0.88, -0.32, -0.42, -0.32], [-0.65, -0.32, -0.65, 0.68], [-0.65, 0.68, -0.36, 0.42], [0.25, -0.9, 0.25, -0.62], [-0.25, -0.62, 0.82, -0.62], [-0.05, -0.55, 0.05, -0.25], [0.55, -0.55, 0.45, -0.25], [-0.28, -0.22, 0.86, -0.22], [-0.12, 0.15, 0.68, 0.15], [-0.12, 0.15, -0.12, 0.68], [0.68, 0.15, 0.68, 0.68], [0.28, -0.22, 0.28, 0.88]],
  // 咒-like (double mouth + several)
  [[-0.75, -0.82, -0.15, -0.82], [-0.75, -0.82, -0.75, -0.28], [-0.15, -0.82, -0.15, -0.28], [-0.75, -0.28, -0.15, -0.28], [0.15, -0.82, 0.75, -0.82], [0.15, -0.82, 0.15, -0.28], [0.75, -0.82, 0.75, -0.28], [0.15, -0.28, 0.75, -0.28], [-0.42, -0.02, -0.78, 0.85], [-0.42, -0.02, 0.35, -0.02], [0.35, -0.02, 0.42, 0.78], [0.42, 0.78, 0.86, 0.78]],
  // 浮-like (water + claw + child)
  [[-0.82, -0.7, -0.62, -0.5], [-0.88, -0.15, -0.64, 0.02], [-0.82, 0.75, -0.6, 0.32], [-0.28, -0.76, 0.78, -0.84], [-0.22, -0.52, -0.14, -0.28], [0.18, -0.56, 0.22, -0.32], [0.68, -0.58, 0.52, -0.28], [-0.22, -0.12, 0.72, -0.12], [0.72, -0.12, 0.22, 0.18], [0.22, 0.18, 0.22, 0.86], [-0.36, 0.36, 0.86, 0.36]],
  // 屠-like (corpse + elder)
  [[-0.75, -0.85, 0.78, -0.85], [-0.75, -0.85, -0.75, 0.85], [0.78, -0.85, 0.78, -0.45], [-0.75, -0.45, 0.78, -0.45], [-0.35, -0.18, 0.65, -0.18], [0.12, -0.4, 0.12, 0.08], [-0.48, 0.08, 0.82, 0.08], [0.68, -0.32, -0.45, 0.45], [-0.15, 0.35, 0.65, 0.35], [-0.15, 0.35, -0.15, 0.85], [0.65, 0.35, 0.65, 0.85], [-0.15, 0.6, 0.65, 0.6], [-0.15, 0.85, 0.65, 0.85]],
  // 狱-like (beast + speech + dog)
  [[-0.86, -0.72, -0.48, -0.2], [-0.76, -0.78, -0.62, 0.82], [-0.88, 0.2, -0.58, -0.05], [-0.22, -0.68, 0.2, -0.68], [-0.28, -0.36, 0.25, -0.36], [-0.22, 0.02, 0.18, 0.02], [-0.2, 0.38, 0.2, 0.38], [-0.2, 0.38, -0.2, 0.78], [0.2, 0.38, 0.2, 0.78], [-0.2, 0.78, 0.2, 0.78], [0.36, -0.12, 0.88, -0.12], [0.62, -0.82, 0.38, 0.82], [0.62, -0.08, 0.88, 0.82]],
  // 禅-like (altar + single)
  [[-0.78, -0.78, -0.58, -0.56], [-0.88, -0.32, -0.42, -0.32], [-0.42, -0.32, -0.88, 0.32], [-0.62, -0.02, -0.62, 0.85], [-0.62, 0.05, -0.4, 0.28], [-0.12, -0.84, 0.04, -0.58], [0.58, -0.84, 0.42, -0.58], [-0.2, -0.52, 0.76, -0.52], [-0.2, -0.52, -0.2, 0.18], [0.76, -0.52, 0.76, 0.18], [-0.2, -0.18, 0.76, -0.18], [-0.2, 0.18, 0.76, 0.18], [-0.32, 0.52, 0.86, 0.52], [0.28, -0.52, 0.28, 0.88]],
];

/** Draw archaic huiwen (回纹) key-fret border band horizontally across the texture. */
function drawHuiwenBand(buf: ReliefBuf, yCenter: number, halfH: number, cells: number): void {
  const { w } = buf;
  const cellW = w / cells;
  splatRaisedStroke(buf, [[0, yCenter - halfH - 4, 2.6], [w, yCenter - halfH - 4, 2.6]], 0.86, { moatWidth: 2.5, moatDepth: 0.22 });
  splatRaisedStroke(buf, [[0, yCenter + halfH + 4, 2.6], [w, yCenter + halfH + 4, 2.6]], 0.86, { moatWidth: 2.5, moatDepth: 0.22 });
  for (let i = 0; i < cells; i++) {
    const x0 = i * cellW + 4;
    const x1 = (i + 1) * cellW - 4;
    const xm = (x0 + x1) * 0.5;
    const y0 = yCenter - halfH;
    const y1 = yCenter + halfH;
    splatRaisedStroke(
      buf,
      [
        [x0, y1, 2.2],
        [x0, y0, 2.2],
        [x1, y0, 2.2],
        [x1, y1, 2.2],
        [x0 + cellW * 0.24, y1, 2.1],
        [x0 + cellW * 0.24, y0 + halfH * 0.48, 2.1],
        [x1 - cellW * 0.24, y0 + halfH * 0.48, 2.1],
        [x1 - cellW * 0.24, yCenter + halfH * 0.24, 2.0],
        [xm, yCenter + halfH * 0.24, 2.0],
      ],
      0.84,
      { moatWidth: 2.4, moatDepth: 0.26, maskBoost: 0.9 },
    );
  }
}

/**
 * 1024×512 Monumental Buddhist Sutra Inscription Drum Map (`sutraDrum`):
 *   - Upper & lower raised archaic huiwen (回纹) key-fret & pearl-bead cornice borders
 *   - 8 bronze inscription tablet panels separated by chased vertical flutes
 *   - 320+ crisp incised archaic sutra characters arranged in dense vertical scripture columns
 */
function generateSutraDrumHeight(w: number, h: number): ReliefBuf {
  const height = new Float32Array(w * h);
  const mask = new Float32Array(w * h);
  const buf: ReliefBuf = { w, h, height, mask };
  const rand = makeRng(0x50724d11);

  // Subtle hammered cast-bronze base ground (mid elevation 0.58)
  for (let y = 0; y < h; y++) {
    const fy = (y / h) * Math.PI * 2;
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * Math.PI * 2;
      const cast =
        Math.sin(fx * 17 + Math.cos(fy * 11) * 1.4) * 0.018 +
        Math.cos(fy * 23 - Math.sin(fx * 13) * 1.1) * 0.014;
      height[y * w + x] = 0.58 + cast;
    }
  }

  // Top & bottom huiwen key-fret moldings + pearl bead studs
  drawHuiwenBand(buf, h * 0.09, h * 0.044, 24);
  drawHuiwenBand(buf, h * 0.91, h * 0.044, 24);
  for (let i = 0; i < 48; i++) {
    const bx = ((i + 0.5) / 48) * w;
    splatBoss(buf, bx, h * 0.165, 3.6, 0.90);
    splatBoss(buf, bx, h * 0.835, 3.6, 0.90);
  }

  // 8 vertical panel dividers (raised chased bronze ribs)
  const panels = 8;
  const panelW = w / panels;
  for (let p = 0; p < panels; p++) {
    const px = p * panelW;
    splatRaisedStroke(buf, [[px, h * 0.175, 4.2], [px, h * 0.825, 4.2]], 0.88, { moatWidth: 3.2, moatDepth: 0.28 });
    splatBoss(buf, px, h * 0.5, 6.2, 0.96);
  }

  // Dense vertical Buddhist sutra columns inside every panel (6 cols × 10 rows per panel = 480 glyphs!)
  const colsPerPanel = 6;
  const rows = 10;
  const yStart = h * 0.215;
  const yEnd = h * 0.785;
  const rowStep = (yEnd - yStart) / rows;
  const marginX = 11;

  for (let p = 0; p < panels; p++) {
    const x0 = p * panelW + marginX;
    const usableW = panelW - marginX * 2;
    const colStep = usableW / colsPerPanel;

    // Fine vertical ruled column hairlines (classic carved stone/bronze stele grid)
    for (let c = 1; c < colsPerPanel; c++) {
      const gx = x0 + c * colStep;
      carveIncisedStroke(buf, gx, yStart - 6, gx, yEnd + 4, 0.85, 0.14);
    }

    for (let c = 0; c < colsPerPanel; c++) {
      const cx = x0 + (c + 0.5) * colStep;
      for (let r = 0; r < rows; r++) {
        const cy = yStart + (r + 0.5) * rowStep;
        const glyph = SUTRA_GLYPHS[(p * 17 + c * 7 + r * 3 + Math.floor(rand() * 4)) % SUTRA_GLYPHS.length];
        const gw = colStep * 0.36;
        const gh = rowStep * 0.37;
        for (const [ax, ay, bx, by] of glyph) {
          carveIncisedStroke(buf, cx + ax * gw, cy + ay * gh, cx + bx * gw, cy + by * gh, 1.35, 0.38);
        }
      }
    }
  }

  return buf;
}

/**
 * 1024×512 Embossed Cloud-Scroll & Guardian Relief Frieze (`cloudFrieze`):
 *   - Bold high-relief Buddhist swirling cloud volutes, lotus medallions & taotie arches
 */
function generateCloudFriezeHeight(w: number, h: number): ReliefBuf {
  const height = new Float32Array(w * h);
  const mask = new Float32Array(w * h);
  const buf: ReliefBuf = { w, h, height, mask };
  const rand = makeRng(0xc100d421);

  for (let y = 0; y < h; y++) {
    const fy = (y / h) * Math.PI * 2;
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * Math.PI * 2;
      height[y * w + x] = 0.12 + Math.sin(fx * 24 + fy * 14) * 0.015;
    }
  }

  drawHuiwenBand(buf, h * 0.08, h * 0.038, 28);
  drawHuiwenBand(buf, h * 0.92, h * 0.038, 28);

  // 8 bold interlocking symmetric cloud-scroll medallions across the frieze
  const bays = 8;
  const bayW = w / bays;
  for (let b = 0; b < bays; b++) {
    const cx = (b + 0.5) * bayW;
    const cy = h * 0.5;
    // Central bold spiral boss + twin flanking sweeping C-volute cloud scrolls
    for (const side of [-1, 1]) {
      const pts: [number, number, number][] = [];
      for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        const theta = -0.3 + t * Math.PI * 2.1;
        const rad = (54 * (1 - t * 0.68));
        const px = cx + side * (16 + Math.cos(theta) * rad * 0.85);
        const py = cy + Math.sin(theta) * rad * 1.15 - side * 12 * Math.sin(t * Math.PI);
        pts.push([px, py, Math.max(4.5, 13 * (1 - t * 0.35))]);
      }
      splatRaisedStroke(buf, pts, 0.92, { moatWidth: 5.5, moatDepth: 0.36, maskBoost: 0.92 });
    }
    // Arching lotus canopy crest above each medallion
    const arch: [number, number, number][] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const a = Math.PI * (0.12 + t * 0.76);
      arch.push([cx - Math.cos(a) * bayW * 0.44, cy - Math.sin(a) * h * 0.28, 7.5 + 3 * Math.sin(t * Math.PI)]);
    }
    splatRaisedStroke(buf, arch, 0.95, { moatWidth: 5.0, moatDepth: 0.32, maskBoost: 0.95 });
    splatBoss(buf, cx, cy, 12.5, 0.98);
    splatBoss(buf, cx, cy - h * 0.24, 7.5, 0.92);
    splatBoss(buf, cx, cy + h * 0.24, 7.5 + rand() * 1.5, 0.90);
  }

  return buf;
}

/**
 * 1024×512 Towering Tapered Stupa Miniature Buddha Niche Tiers (`stupaNiche`):
 *   - 16 columns × 4 tiers of deeply recessed arched niches housing embossed Buddha silhouettes
 *   - Crisp horizontal dentil cornices & vertical fluted stupa ribs
 */
function generateStupaNicheHeight(w: number, h: number): ReliefBuf {
  const height = new Float32Array(w * h);
  const mask = new Float32Array(w * h);
  const buf: ReliefBuf = { w, h, height, mask };

  const cols = 16;
  const tiers = 4;
  const colW = w / cols;
  const tierH = h / tiers;

  // Base carved bronze-stone stupa wall
  height.fill(0.56);

  for (let t = 0; t < tiers; t++) {
    const y0 = t * tierH;
    const y1 = (t + 1) * tierH;
    // Heavy horizontal stepped cornice molding between tiers
    splatRaisedStroke(buf, [[0, y0 + 8, 6.5], [w, y0 + 8, 6.5]], 0.94, { moatWidth: 3.5, moatDepth: 0.30, periodicY: true });
    splatRaisedStroke(buf, [[0, y1 - 7, 5.0], [w, y1 - 7, 5.0]], 0.88, { moatWidth: 3.0, moatDepth: 0.26, periodicY: true });

    for (let c = 0; c < cols; c++) {
      const cx = (c + 0.5) * colW;
      const cy = y0 + tierH * 0.54;
      const nw = colW * 0.33;
      const nh = tierH * 0.34;

      // Vertical fluted pilaster rib between niches
      splatRaisedStroke(buf, [[c * colW, y0 + 12, 4.2], [c * colW, y1 - 12, 4.2]], 0.86, { moatWidth: 2.5, moatDepth: 0.22, periodicY: true });

      // Deeply recessed pointed-ogee Buddha niche alcove
      const minX = Math.max(0, Math.floor(cx - nw - 3));
      const maxX = Math.min(w - 1, Math.ceil(cx + nw + 3));
      const minY = Math.max(0, Math.floor(cy - nh - 4));
      const maxY = Math.min(h - 1, Math.ceil(cy + nh + 2));

      for (let py = minY; py <= maxY; py++) {
        const dy = (py - cy) / nh; // -1 top .. +1 bottom
        const archW = dy < 0 ? Math.sqrt(Math.max(0, 1 - dy * dy)) : 1.0;
        const rowOff = py * w;
        for (let px = minX; px <= maxX; px++) {
          const dx = Math.abs(px - cx) / nw;
          const idx = rowOff + px;
          if (dx < archW) {
            // Deep recessed niche shadow cavity
            const edge = sstep(archW, archW - 0.18, dx);
            height[idx] = Math.min(height[idx], 0.14 + (1 - edge) * 0.28);
            mask[idx] = Math.max(mask[idx], edge * 0.75);

            // Miniature seated Buddha relief silhouette centered inside the alcove!
            const headD = Math.hypot((px - cx) / (nw * 0.32), (py - (cy - nh * 0.32)) / (nh * 0.26));
            const bodyD = Math.hypot((px - cx) / (nw * 0.58), (py - (cy + nh * 0.30)) / (nh * 0.52));
            const haloD = Math.abs(Math.hypot((px - cx) / (nw * 0.54), (py - (cy - nh * 0.24)) / (nh * 0.44)) - 1.0);
            let fig = 0;
            if (headD < 1) fig = Math.max(fig, 0.74 * Math.sqrt(1 - headD * headD * 0.85));
            if (bodyD < 1 && dy > -0.1) fig = Math.max(fig, 0.78 * Math.sqrt(1 - bodyD * bodyD * 0.85));
            if (haloD < 0.18) fig = Math.max(fig, 0.58 * (1 - haloD / 0.18));
            if (fig > height[idx]) {
              height[idx] = fig;
              mask[idx] = Math.max(mask[idx], 0.92);
            }
          }
        }
      }

      // Raised ornate arched canopy rim framing the niche
      const rim: [number, number, number][] = [];
      for (let i = 0; i <= 10; i++) {
        const a = Math.PI * (i / 10);
        rim.push([cx - Math.cos(a) * (nw + 2.5), cy - Math.sin(a) * (nh + 2.5), 3.0]);
      }
      splatRaisedStroke(buf, rim, 0.92, { moatWidth: 2.2, moatDepth: 0.20, periodicY: true });
    }
  }

  return buf;
}

// ---------------------------------------------------------------------------
// Fast Cavity, Ridge Curvature & Sobel Normal Packer
// ---------------------------------------------------------------------------

function packCarvedScriptBundle(buf: ReliefBuf, normalScale: number, periodicY: boolean): CarvedScriptTextureBundle {
  const t0 = performance.now();
  const { w, h, height, mask } = buf;
  const n = w * h;

  // Separable box blur (radius 5 px) for fast multi-scale cavity & ridge curvature extraction
  const blurH = new Float32Array(n);
  const blur = new Float32Array(n);
  const R = 5;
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
      const delta = hv - blur[i];

      const troughAO = sstep(0.46, 0.14, hv);
      const localConcave = clamp01(-delta * 3.0);
      const cavity = clamp01(Math.max(troughAO, troughAO * 0.65 + localConcave * 0.72));
      const ridgeCrest = clamp01(delta * 2.8 + sstep(0.56, 0.92, hv) * 0.68);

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
      reliefRGBA[o + 3] = Math.round(clamp01(mask[i]) * 255);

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

const SCRIPT_CACHE = new Map<CarvedScriptKind, CarvedScriptTextureBundle>();

/**
 * Retrieve (or deterministically bake once at startup) a 1024×512 procedural Buddhist sutra
 * inscription, cloud-scroll frieze, or stupa-niche relief texture pack (`height`, `cavity`,
 * `ridge`, `scriptMask` + Sobel `normalTex`). Zero external URLs; bakes in < 65 ms.
 */
export function getOrBakeCarvedScriptMaps(kind: CarvedScriptKind): CarvedScriptTextureBundle {
  const cached = SCRIPT_CACHE.get(kind);
  if (cached) return cached;

  const t0 = performance.now();
  let buf: ReliefBuf;
  let normalScale = 2.6;
  let periodicY = false;

  if (kind === 'sutraDrum') {
    buf = generateSutraDrumHeight(1024, 512);
    normalScale = 2.9;
    periodicY = false;
  } else if (kind === 'cloudFrieze') {
    buf = generateCloudFriezeHeight(1024, 512);
    normalScale = 2.8;
    periodicY = false;
  } else {
    buf = generateStupaNicheHeight(1024, 512);
    normalScale = 2.7;
    periodicY = true;
  }

  const packed = packCarvedScriptBundle(buf, normalScale, periodicY);
  const bundle: CarvedScriptTextureBundle = {
    ...packed,
    bakeMs: Math.round((performance.now() - t0) * 10) / 10,
  };
  SCRIPT_CACHE.set(kind, bundle);
  return bundle;
}

export function prewarmCarvedScriptMaps(): number {
  let total = 0;
  for (const kind of ['sutraDrum', 'cloudFrieze', 'stupaNiche'] as const) {
    total += getOrBakeCarvedScriptMaps(kind).bakeMs;
  }
  return Math.round(total * 10) / 10;
}

// ---------------------------------------------------------------------------
// Q3 Pure TSL Operator: carvedScriptRelief
// ---------------------------------------------------------------------------

export interface CarvedScriptReliefParams {
  /** World or local position for Q1 VolumeNoiseLUT bronze oxidation & mineral pitting. */
  P: V3;
  /** World normal for upward frost/dust & sheltered patina accumulation. */
  N: V3;
  /** Per-vertex contact occlusion (`aOcc` from Q1 `contactOccNode()`). */
  occ: F;
  /** Screen-space signed surface curvature (Q1 `surfaceCurvature()`). */
  curvature: F;
  /** Relief texture kind (`'sutraDrum' | 'cloudFrieze' | 'stupaNiche'`). */
  kind?: CarvedScriptKind;
  /** Explicit pre-baked texture bundle override. */
  bundle?: CarvedScriptTextureBundle;
  /** UV tiling repeat `[uRepeat, vRepeat]`. */
  uvRepeat?: readonly [number, number];
  /** Optional custom UV node. */
  uvNode?: V2;
  /** Deep shadowed bronze recess color (linear vec3). */
  recessColor?: V3;
  /** Oxidized verdigris-jade patina color settling into incised script strokes & crevices. */
  patinaColor?: V3;
  /** Weathered dark bronze flank color. */
  bronzeColor?: V3;
  /** Cold skylight-catching worn bronze-silver/antique-gilt ridge color. */
  ridgeColor?: V3;
  /** Physical relief bump depth in metres for single-height `bumpNormal` (default `0.024`). */
  reliefDepth?: number;
  /** Casting micro-pit frequency in 1/m (default `24`). */
  pitFreq?: number;
  /** Roughness inside oxidized crevices/inscriptions (default `0.86`). */
  cavityRoughness?: number;
  /** Roughness on worn rim-lit bronze ridges (default `0.26`). */
  ridgeRoughness?: number;
  /** Peak metalness on exposed bronze crests (default `0.86`). */
  metalness?: number;
  /** Optional upward-facing cold frost/ash dusting weight (default `0.18`). */
  frostAmount?: number;
}

export interface CarvedScriptReliefResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  /** Scalar height delta in metres to accumulate into single-height Q1 `bumpNormal()`. */
  height: F;
  cavityMask: F;
  ridgeMask: F;
  scriptMask: F;
  patinaMask: F;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Monumental Carved Buddhist Sutra & Relief Bronze.
 *
 * Composes a deterministic 1024×512 startup-baked sutra/frieze/niche DataTexture with Q1
 * `VolumeNoiseLUT` macro oxidation, foundry Worley pitting, `surfaceCurvature()`, and vertex
 * `aOcc` to produce oxidized verdigris-jade recesses, legible carved scriptures, and crisp
 * cold rim-lit bronze ridges with a single scalar height output for `bumpNormal()`.
 */
export function carvedScriptRelief(params: CarvedScriptReliefParams): CarvedScriptReliefResult {
  const bundle = params.bundle ?? getOrBakeCarvedScriptMaps(params.kind ?? 'sutraDrum');
  const [ru, rv] = params.uvRepeat ?? [1, 1];
  const baseUv = params.uvNode ?? uv();
  const sampleUv = baseUv.mul(vec2(ru, rv));

  const packed = texture(bundle.reliefTex, sampleUv);
  const relH: F = packed.r;
  const relCav: F = packed.g;
  const relRidge: F = packed.b;
  const scriptMask: F = packed.a;

  // World-space Q1 VolumeNoiseLUT patina drift + rain/frost vertical streaking + cast micro-pits
  const macro = lutFbm(params.P.mul(0.28), 3);
  const streak = lutFbm(vec3(params.P.x.mul(1.3), params.P.y.mul(0.22), params.P.z.mul(1.3)), 3);
  const pitFreq = params.pitFreq ?? 24;
  const pitDist = lutCellDist(params.P.mul(pitFreq));
  const pitLod = lod(pitFreq);
  const castPits = pitDist.mul(pitDist).mul(pitLod);

  // Geometric curvature & contact occlusion amplify deep crevices and burnished edges
  const geoCavity = max(float(1).sub(params.occ), sat(params.curvature.negate().mul(0.18)));
  const geoCrest = sat(params.curvature.mul(0.24));

  const cavityMask = sat(max(relCav, geoCavity.mul(0.75)).add(macro.mul(0.10)));
  const ridgeMask = sat(relRidge.mul(0.82).add(geoCrest.mul(0.45)).sub(cavityMask.mul(0.35)));

  // Verdigris-jade patina settles into incised sutra grooves, shadowed troughs & weathered streaks
  const patinaNoise = smoothstep(-0.25, 0.35, streak.add(macro.mul(0.45)));
  const patinaMask = sat(
    cavityMask.mul(0.58)
      .add(scriptMask.mul(smoothstep(0.55, 0.18, relH)).mul(0.72))
      .mul(patinaNoise.mul(0.55).add(0.45)),
  );

  // Cold winter frost/ash settling lightly on upward-facing ledges
  const frostWeight = params.frostAmount ?? 0.18;
  const upward = smoothstep(0.45, 0.88, params.N.y);
  const frostMask = sat(upward.mul(smoothstep(-0.1, 0.45, macro)).mul(frostWeight));

  // Linear color palette (defaults tuned directly to Pagoda Realm reference bronze-jade patina)
  const recessCol = params.recessColor ?? vec3(0.015, 0.024, 0.023);
  const patinaCol = params.patinaColor ?? vec3(0.095, 0.165, 0.148);
  const bronzeCol = params.bronzeColor ?? vec3(0.055, 0.082, 0.076);
  const ridgeCol = params.ridgeColor ?? vec3(0.26, 0.29, 0.25);
  const frostCol = vec3(0.34, 0.39, 0.43);

  // Layered albedo: recessed shadow -> bronze body -> oxidized verdigris -> rim-lit worn ridges -> frost
  let albedo = mix(recessCol, bronzeCol, smoothstep(0.12, 0.65, relH));
  albedo = albedo.mul(float(0.86).add(macro.mul(0.20)).add(streak.mul(0.10)));
  albedo = mix(albedo, patinaCol, patinaMask.mul(0.78));
  albedo = mix(albedo, ridgeCol, smoothstep(0.32, 0.86, ridgeMask).mul(0.78));
  albedo = mix(albedo, frostCol, frostMask);
  // Subtle contact-occlusion darkening at architectural joints
  albedo = albedo.mul(mix(float(0.48), float(1.0), params.occ));

  // Physically varied roughness (guarantees strong σ(roughness) > 0 for metallic/mineral look!)
  const cavR = params.cavityRoughness ?? 0.86;
  const rdgR = params.ridgeRoughness ?? 0.26;
  let roughness = mix(float(rdgR), float(cavR), sat(cavityMask.mul(0.68).add(patinaMask.mul(0.42))));
  roughness = sat(roughness.add(macro.mul(0.08)).add(castPits.mul(0.06)).sub(ridgeMask.mul(0.08)));
  roughness = mix(roughness, float(0.88), frostMask);

  // Metalness drops inside thick verdigris patina crust and frost, shines on worn bronze crests
  const peakMetal = params.metalness ?? 0.84;
  let metalness = mix(float(peakMetal * 0.62), float(peakMetal), smoothstep(0.25, 0.80, ridgeMask));
  metalness = mix(metalness, float(0.12), sat(patinaMask.mul(0.82).add(cavityMask.mul(0.35))));
  metalness = mix(metalness, float(0.04), frostMask);

  // Single scalar height field in metres for Mikkelsen `bumpNormal()`
  const depth = params.reliefDepth ?? 0.024;
  const height = relH.sub(0.5).mul(depth)
    .add(macro.mul(depth * 0.16))
    .sub(castPits.mul(0.0028));

  return {
    albedo,
    roughness,
    metalness,
    height,
    cavityMask,
    ridgeMask,
    scriptMask,
    patinaMask,
  };
}
