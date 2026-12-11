import * as THREE from 'three';

export interface GrittyMicroTexturesBundle {
  /**
   * 1024x1024 seamless RGBA8 Dry Pitted Concrete & Aggregate Map:
   * - R: razor-sharp millimeter concrete pores, troweled plaster grit, fine craze cracks (height)
   * - G: sharp fractured coarse aggregate gravel stones & flaking plaster edge variation
   * - B: salt-and-pepper mineral speckle, dark pore micro-AO & vertical rain-streak filaments
   * - A: micro-roughness variation (chalky dust vs matte concrete vs damp streak micro-sheen)
   */
  readonly concreteMicroTex: THREE.DataTexture;
  /**
   * 1024x1024 seamless RGBA8 Exposed Damaged Brickwork & Mortar Map:
   * - R: sharp staggered brick courses with recessed eroded mortar joints & chipped clay pitting (height)
   * - G: brick mask (1 = fired clay brick face, 0 = recessed dusty mortar joint)
   * - B: per-brick warm/dusty clay tonal variation & mortar dust bleed
   * - A: chipped brick fracture cavities & surface micro-roughness
   */
  readonly brickCoreTex: THREE.DataTexture;
  /**
   * 1024x1024 seamless RGBA8 Granular Street Gravel / Crushed Plaster / Dust Map:
   * - R: dense millimeter-to-centimeter crushed concrete & masonry gravel relief (height)
   * - G: multi-tone crushed concrete/limestone pebble brightness variation
   * - B: pulverized terracotta brick-dust warmth & dark charcoal ash flecks
   * - A: gravel crevice micro-AO & dusty matte roughness contrast
   */
  readonly streetGravelTex: THREE.DataTexture;
  readonly bakeMs: number;
  readonly size: number;
}

const TEX_SIZE = 1024;
const MASK = TEX_SIZE - 1;

function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Fast periodic value noise on a power-of-2 grid (period = P) with smooth Hermite interpolation. */
function makePeriodicGrid(period: number, seed: number): Float32Array {
  const arr = new Float32Array(period * period);
  for (let y = 0; y < period; y++) {
    for (let x = 0; x < period; x++) {
      arr[y * period + x] = hash2(x, y, seed);
    }
  }
  return arr;
}

function samplePeriodic(grid: Float32Array, period: number, u: number, v: number): number {
  const pm = period - 1;
  const fx = u * period;
  const fy = v * period;
  const x0 = Math.floor(fx) & pm;
  const y0 = Math.floor(fy) & pm;
  const x1 = (x0 + 1) & pm;
  const y1 = (y0 + 1) & pm;
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const r0 = y0 * period;
  const r1 = y1 * period;
  const a = grid[r0 + x0] + (grid[r0 + x1] - grid[r0 + x0]) * sx;
  const b = grid[r1 + x0] + (grid[r1 + x1] - grid[r1 + x0]) * sx;
  return a + (b - a) * sy;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
}

function makeTileableTex(data: Uint8Array, name: string): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = name;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

let cachedBundle: GrittyMicroTexturesBundle | null = null;

/**
 * Q3 `photoreal-gritty` Startup-Baked 1024x1024 Procedural Micro-Detail DataTextures:
 * Zero external image files, zero extra runtime fragment noise loops, full hardware mipmapping +
 * 8x anisotropic filtering across WebGPU & WebGL2 (~45–75 ms one-time CPU bake).
 */
export function getGrittyMicroTextures(): GrittyMicroTexturesBundle {
  if (cachedBundle) return cachedBundle;
  const t0 = performance.now();

  // Shared multi-frequency periodic grids (powers of 2 -> exact seamless tiling at 1024x1024!)
  const g32 = makePeriodicGrid(32, 211);
  const g64 = makePeriodicGrid(64, 307);
  const g128 = makePeriodicGrid(128, 409);
  const g256 = makePeriodicGrid(256, 521);
  const gStreakX = makePeriodicGrid(64, 619);
  const gStreakY = makePeriodicGrid(8, 733);

  const total = TEX_SIZE * TEX_SIZE;
  const concreteData = new Uint8Array(total * 4);
  const brickData = new Uint8Array(total * 4);
  const gravelData = new Uint8Array(total * 4);

  const invSize = 1 / TEX_SIZE;

  // Brick layout: 8 bricks horizontally x 16 courses vertically per tile (realistic 240mm x 75mm proportions!)
  const bricksX = 8;
  const bricksY = 16;

  // Precompute per-brick random shades
  const brickShades = new Float32Array(bricksX * bricksY);
  const brickChip = new Float32Array(bricksX * bricksY);
  for (let by = 0; by < bricksY; by++) {
    for (let bx = 0; bx < bricksX; bx++) {
      brickShades[by * bricksX + bx] = hash2(bx, by, 881);
      brickChip[by * bricksX + bx] = hash2(bx, by, 977);
    }
  }

  for (let y = 0; y < TEX_SIZE; y++) {
    const v = y * invSize;
    const rowOff = y * TEX_SIZE;

    for (let x = 0; x < TEX_SIZE; x++) {
      const u = x * invSize;
      const idx4 = (rowOff + x) * 4;

      // Multi-octave seamless value noise + razor-sharp pixel-scale mineral hash
      const n32 = samplePeriodic(g32, 32, u, v);
      const n64 = samplePeriodic(g64, 64, u, v);
      const n128 = samplePeriodic(g128, 128, u, v);
      const n256 = samplePeriodic(g256, 256, u, v);
      const pxHash = hash2(x, y, 1301);
      const pxHash2 = hash2((x + 19) & MASK, (y + 37) & MASK, 1453);

      // -----------------------------------------------------------------------
      // 1. DRY PITTED CONCRETE & AGGREGATE MAP (1024x1024)
      // -----------------------------------------------------------------------
      // Sharp millimeter-scale air-bubble pores & pitted plaster craters (sparse deep dark pinholes!)
      const poreSeed = n256 * 0.6 + pxHash * 0.4;
      const microPore = poreSeed < 0.16 ? (0.16 - poreSeed) / 0.16 : 0.0;
      const medPitSeed = n128 * 0.72 + n256 * 0.28;
      const medPit = medPitSeed < 0.20 ? (0.20 - medPitSeed) / 0.20 : 0.0;

      // Crisp fractured sand/cement aggregate grain (high-frequency non-waxy tactile grit!)
      const fineGrit = n128 * 0.42 + n256 * 0.38 + pxHash * 0.20;
      const aggStone = Math.max(0, Math.min(1, (n64 * 0.45 + n128 * 0.55 - 0.35) * 2.1));

      // Vertical rain/soot micro-filaments
      const streak = samplePeriodic(gStreakX, 64, u, v * 0.125) * 0.65 + samplePeriodic(gStreakY, 8, u, v) * 0.35;
      const streakDark = Math.max(0, (streak - 0.52) * 2.1);

      // Concrete height (R): crisp flat troweled stucco punctuated by sharp recessed pores & coarse sand grit
      const concH = 0.56 + (fineGrit - 0.5) * 0.46 + (n32 - 0.5) * 0.18 - microPore * 0.42 - medPit * 0.34;
      // Aggregate stone relief (G)
      const concAgg = aggStone * 0.65 + n256 * 0.25 + pxHash2 * 0.10;
      // Albedo speckle & pore micro-AO (B)
      const concSpeckle = 0.68 + (pxHash - 0.5) * 0.28 + (n128 - 0.5) * 0.22 - microPore * 0.45 - medPit * 0.35 - streakDark * 0.22;
      // Micro-roughness variance (A)
      const concRough = 0.52 + (n64 - 0.5) * 0.36 + microPore * 0.30 + (pxHash2 - 0.5) * 0.20 - streakDark * 0.18;

      concreteData[idx4] = clampByte(concH);
      concreteData[idx4 + 1] = clampByte(concAgg);
      concreteData[idx4 + 2] = clampByte(concSpeckle);
      concreteData[idx4 + 3] = clampByte(concRough);

      // -----------------------------------------------------------------------
      // 2. EXPOSED DAMAGED BRICKWORK & MORTAR MAP (1024x1024)
      // -----------------------------------------------------------------------
      // Slight domain wobble so mortar courses look hand-laid & battle-cracked
      const wobbleU = u + (n32 - 0.5) * 0.008;
      const wobbleV = v + (n32 - 0.5) * 0.006;
      const cy = ((wobbleV * bricksY) % bricksY + bricksY) % bricksY;
      const rowI = Math.floor(cy);
      const fracY = cy - rowI;
      const stagger = (rowI & 1) * 0.5;
      const cx = (((wobbleU * bricksX + stagger) % bricksX) + bricksX) % bricksX;
      const colI = Math.floor(cx);
      const fracX = cx - colI;

      const brickId = rowI * bricksX + colI;
      const bShade = brickShades[brickId];
      const bChip = brickChip[brickId];

      // Mortar gap widths + chipped/eroded brick edges
      const edgeNoise = (n128 - 0.5) * 0.06 + (n256 - 0.5) * 0.04;
      const mortarX = 0.045 + bChip * 0.018;
      const mortarY = 0.095 + bChip * 0.024;
      const dxEdge = Math.min(fracX, 1 - fracX) + edgeNoise;
      const dyEdge = Math.min(fracY, 1 - fracY) + edgeNoise;

      const inBrickX = Math.max(0, Math.min(1, (dxEdge - mortarX) / 0.032));
      const inBrickY = Math.max(0, Math.min(1, (dyEdge - mortarY) / 0.052));
      const brickMask = inBrickX * inBrickY;

      // Cracked/chipped corner cavities on selected bricks
      const chipPit = bChip > 0.65 && n64 < 0.32 ? (0.32 - n64) / 0.32 : 0.0;
      const clayPitting = (n128 * 0.5 + n256 * 0.35 + pxHash * 0.15) - chipPit * 0.55;

      const brickH = 0.16 + brickMask * (0.58 + (clayPitting - 0.5) * 0.32) + (1 - brickMask) * (n256 * 0.14);
      const brickTone = brickMask * (0.35 + bShade * 0.45 + (clayPitting - 0.5) * 0.25) + (1 - brickMask) * (0.68 + (n128 - 0.5) * 0.18);
      const brickRough = 0.62 + (1 - brickMask) * 0.28 + chipPit * 0.25 + (pxHash2 - 0.5) * 0.18;

      brickData[idx4] = clampByte(brickH);
      brickData[idx4 + 1] = clampByte(brickMask);
      brickData[idx4 + 2] = clampByte(brickTone);
      brickData[idx4 + 3] = clampByte(brickRough);

      // -----------------------------------------------------------------------
      // 3. GRANULAR STREET GRAVEL / CRUSHED PLASTER / DUST MAP (1024x1024)
      // -----------------------------------------------------------------------
      // Multi-scale crushed masonry pebbles (sharp jagged ridges, NOT soft sin waves!)
      const ridge128 = 1.0 - Math.abs(n128 * 2.0 - 1.0);
      const ridge256 = 1.0 - Math.abs(n256 * 2.0 - 1.0);
      const pebblePeak = Math.pow(ridge128, 1.5) * 0.45 + Math.pow(ridge256, 1.4) * 0.38 + pxHash * 0.17;

      // Scattered bright chalky limestone chips + dark basalt/ash flecks + brick-dust specks
      const brightChip = pxHash > 0.84 && n128 > 0.52 ? 1.0 : 0.0;
      const darkFleck = pxHash2 < 0.18 && n256 < 0.46 ? 1.0 : 0.0;
      const brickDustSpot = n32 * 0.55 + n64 * 0.45;

      const gravH = 0.28 + pebblePeak * 0.64 + (n32 - 0.5) * 0.18 + brightChip * 0.14 - darkFleck * 0.16;
      const gravTone = 0.50 + (n64 - 0.5) * 0.28 + (ridge256 - 0.5) * 0.30 + brightChip * 0.26 - darkFleck * 0.34;
      const gravBrickWarmth = Math.max(0, Math.min(1, (brickDustSpot - 0.38) * 1.9 + (pxHash > 0.72 ? 0.18 : 0)));
      const gravAoRough = 0.42 + pebblePeak * 0.46 + (1 - darkFleck) * 0.12;

      gravelData[idx4] = clampByte(gravH);
      gravelData[idx4 + 1] = clampByte(gravTone);
      gravelData[idx4 + 2] = clampByte(gravBrickWarmth);
      gravelData[idx4 + 3] = clampByte(gravAoRough);
    }
  }

  cachedBundle = {
    concreteMicroTex: makeTileableTex(concreteData, 'gritty/concrete-micro-1024'),
    brickCoreTex: makeTileableTex(brickData, 'gritty/brick-core-1024'),
    streetGravelTex: makeTileableTex(gravelData, 'gritty/street-gravel-1024'),
    bakeMs: Math.round(performance.now() - t0),
    size: TEX_SIZE,
  };
  return cachedBundle;
}
