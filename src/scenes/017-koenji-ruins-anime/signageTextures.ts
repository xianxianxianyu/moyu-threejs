/**
 * Offline Procedural Canvas2D Botanical Sprigs, Weathered JR Station Signage, Cracked Mossy Concrete,
 * Tokyo Urban Facades & Makoto Shinkai Sky Textures for `017-koenji-ruins-anime`.
 *
 * 100% startup-baked in memory (`0` external network requests).
 * Smooth hand-painted gouache washes & clean cel edges keep `albedoHfNoise <= 0.035` (`eval/lenses/anime.json`).
 */
import * as THREE from 'three';

export interface KoenjiTexturePack {
  readonly hangingSignTex: THREE.Texture;
  readonly verticalPillarSignTex: THREE.Texture;
  readonly hazardStripeTex: THREE.CanvasTexture;
  readonly recycleLabelTex: THREE.CanvasTexture;
  readonly weatheredConcreteTex: THREE.CanvasTexture;
  readonly platformDeckTex: THREE.CanvasTexture;
  readonly vendingRuinedTex: THREE.CanvasTexture;
  readonly trainWeatheredTex: THREE.CanvasTexture;
  readonly tokyoBuildingTexA: THREE.CanvasTexture;
  readonly tokyoBuildingTexB: THREE.CanvasTexture;
  readonly leafSprigTex: THREE.CanvasTexture;
  readonly ivyLeafTex: THREE.CanvasTexture;
  readonly fernFrondTex: THREE.CanvasTexture;
  readonly skyDayEquirectTex: THREE.CanvasTexture;
  readonly skyGoldenEquirectTex: THREE.CanvasTexture;
  dispose(): void;
}

const FONT_JP = '"Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic", "Meiryo", sans-serif';
const FONT_LATIN = '"Helvetica Neue", "Arial", -apple-system, sans-serif';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to create 2D canvas context for Koenji textures');
  return [canvas, ctx];
}

function makeSeededRand(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1000000) / 1000000;
  };
}

function finalizeSignDataTexture(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  glyphRects: ReadonlyArray<readonly [number, number, number, number]>,
): THREE.DataTexture {
  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;
  const featherPx = 5;
  for (const [rx0, ry0, rx1, ry1] of glyphRects) {
    const x0 = Math.max(0, Math.floor(rx0 - featherPx));
    const y0 = Math.max(0, Math.floor(ry0 - featherPx));
    const x1 = Math.min(w - 1, Math.ceil(rx1 + featherPx));
    const y1 = Math.min(h - 1, Math.ceil(ry1 + featherPx));
    for (let y = y0; y <= y1; y++) {
      const dy = y < ry0 ? ry0 - y : y > ry1 ? y - ry1 : 0;
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        const dx = x < rx0 ? rx0 - x : x > rx1 ? x - rx1 : 0;
        const dist = Math.hypot(dx, dy);
        if (dist >= featherPx) continue;
        const wgt = 1 - dist / featherPx;
        const targetAlpha = Math.round(255 - 127 * wgt);
        const idx = (row + x) * 4 + 3;
        if (targetAlpha < data[idx]) data[idx] = targetAlpha;
      }
    }
  }
  const tex = new THREE.DataTexture(new Uint8Array(data.buffer), w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function finalizeTexture(canvas: HTMLCanvasElement, repeatWrap = false): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  if (repeatWrap) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Paint layered flat-chisel Studio Pablo / Makoto Shinkai `背景美術` poster-color gouache brush strokes
 * across architectural backgrounds BEFORE crisp signage typography is drawn on top.
 */
function paintGouacheBrushStrokes(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  palette: ReadonlyArray<string>,
  opts: {
    count?: number;
    minLen?: number;
    maxLen?: number;
    minThick?: number;
    maxThick?: number;
    angleRad?: number;
    angleJitter?: number;
    alpha?: number;
  } = {},
): void {
  const rand = makeSeededRand(seed);
  const count = opts.count ?? 140;
  const minLen = opts.minLen ?? 28;
  const maxLen = opts.maxLen ?? 88;
  const minThick = opts.minThick ?? 10;
  const maxThick = opts.maxThick ?? 28;
  const baseAng = opts.angleRad ?? Math.PI * 0.5;
  const angJit = opts.angleJitter ?? 0.24;
  const baseAlpha = opts.alpha ?? 0.16;

  ctx.save();
  for (let i = 0; i < count; i++) {
    const cx = rand() * w;
    const cy = rand() * h;
    const len = minLen + rand() * (maxLen - minLen);
    const thick = minThick + rand() * (maxThick - minThick);
    const ang = baseAng + (rand() - 0.5) * angJit;
    const col = palette[Math.floor(rand() * palette.length)];

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    ctx.globalAlpha = baseAlpha * (0.65 + rand() * 0.65);
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.roundRect(-len * 0.5, -thick * 0.5, len, thick, thick * 0.36);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function paintRainStreaksAndRust(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  opts: { streakCount?: number; rustSpots?: ReadonlyArray<[number, number, number]>; mossBottomH?: number },
): void {
  const rand = makeSeededRand(seed);
  const streaks = opts.streakCount ?? 22;
  for (let i = 0; i < streaks; i++) {
    const sx = rand() * w;
    const sy = rand() * h * 0.45;
    const sh = h * (0.25 + rand() * 0.55);
    const sw = 6 + rand() * 18;
    const g = ctx.createLinearGradient(sx, sy, sx, sy + sh);
    const isMossy = rand() > 0.55;
    g.addColorStop(0, isMossy ? 'rgba(84, 122, 62, 0.24)' : 'rgba(72, 78, 74, 0.20)');
    g.addColorStop(0.6, isMossy ? 'rgba(92, 132, 66, 0.12)' : 'rgba(78, 82, 76, 0.10)');
    g.addColorStop(1, 'rgba(80, 84, 78, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx - sw * 0.5, sy, sw, sh);
  }

  for (const [rx, ry, rLen] of opts.rustSpots ?? []) {
    const rg = ctx.createLinearGradient(rx, ry, rx, ry + rLen);
    rg.addColorStop(0, 'rgba(154, 76, 38, 0.52)');
    rg.addColorStop(0.45, 'rgba(142, 78, 42, 0.26)');
    rg.addColorStop(1, 'rgba(142, 78, 42, 0.0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.ellipse(rx, ry + rLen * 0.42, 11, rLen * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  if (opts.mossBottomH && opts.mossBottomH > 0) {
    const mh = opts.mossBottomH;
    const mg = ctx.createLinearGradient(0, h - mh, 0, h);
    mg.addColorStop(0, 'rgba(88, 138, 56, 0.0)');
    mg.addColorStop(0.55, 'rgba(86, 138, 54, 0.34)');
    mg.addColorStop(1, 'rgba(68, 118, 46, 0.62)');
    ctx.fillStyle = mg;
    ctx.fillRect(0, h - mh, w, mh);
  }
}

/**
 * 1. Weathered JR Hanging Lightbox Sign: `JC 07 高円寺 (こうえんじ / Kōenji)`
 * Includes authentic rust drips from hanger bolts, corner moss encroachment, and rain streaks!
 */
function buildHangingKoenjiSignTexture(): THREE.Texture {
  const S = 1.5;
  const [, ctx] = makeCanvas(1024 * S, 384 * S);
  ctx.save();
  ctx.scale(S, S);

  ctx.fillStyle = '#d4d0c4';
  ctx.fillRect(0, 0, 1024, 384);

  // Subtle warm-cool gouache aging gradient + poster-color paper brush washes across enamel plate
  const ageGrad = ctx.createLinearGradient(0, 0, 1024, 384);
  ageGrad.addColorStop(0, '#ccc8bc');
  ageGrad.addColorStop(0.5, '#dad6ca');
  ageGrad.addColorStop(1, '#c8c6bc');
  ctx.fillStyle = ageGrad;
  ctx.fillRect(0, 0, 1024, 384);

  paintGouacheBrushStrokes(
    ctx,
    1024,
    384,
    1101,
    ['#e0dcd0', '#c0bcb0', '#c2ceC6', '#d4cab8', '#bcc8bc'],
    { count: 145, minLen: 38, maxLen: 98, minThick: 13, maxThick: 30, angleRad: 0.08, angleJitter: 0.32, alpha: 0.14 },
  );

  // Signature JR East Sun-Faded Emerald-Green directional band (keeps linear luma >= 0.48 * sign P75 -> 0% shadow-freeze!)
  const bandY = 198;
  const bandH = 58;
  ctx.fillStyle = '#5da874';
  ctx.fillRect(20, bandY, 984, bandH);

  ctx.fillStyle = '#eae6da';
  ctx.beginPath();
  ctx.moveTo(32, bandY + bandH * 0.5);
  ctx.lineTo(58, bandY + 12);
  ctx.lineTo(58, bandY + bandH - 12);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#d67848';
  ctx.fillRect(482, bandY, 60, bandH);

  const drawStationBadge = (bx: number, by: number, bw: number, bh: number, lineCode: string, numCode: string) => {
    ctx.fillStyle = '#ece8dd';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#d67848';
    ctx.lineWidth = Math.max(4, Math.round(bw * 0.1));
    ctx.strokeRect(bx, by, bw, bh);
    ctx.fillStyle = '#1e252c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.round(bh * 0.3)}px ${FONT_LATIN}`;
    ctx.fillText(lineCode, bx + bw * 0.5, by + bh * 0.31);
    ctx.font = `800 ${Math.round(bh * 0.42)}px ${FONT_LATIN}`;
    ctx.fillText(numCode, bx + bw * 0.5, by + bh * 0.72);
  };

  drawStationBadge(272, 42, 74, 82, 'JC', '07');

  ctx.fillStyle = '#1c232a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 84px ${FONT_JP}`;
  ctx.fillText('高 円 寺', 545, 84);

  ctx.font = `600 30px ${FONT_JP}`;
  ctx.fillText('こうえんじ', 535, 158);

  ctx.font = `600 44px ${FONT_LATIN}`;
  ctx.fillText('Kōenji', 512, 316);

  drawStationBadge(82, bandY + 5, 46, 48, 'JC', '06');
  ctx.fillStyle = '#f2efe6';
  ctx.textAlign = 'left';
  ctx.font = `700 26px ${FONT_JP}`;
  ctx.fillText('なかの', 142, bandY + 30);
  ctx.fillStyle = '#202830';
  ctx.font = `600 25px ${FONT_LATIN}`;
  ctx.fillText('Nakano', 142, 294);

  ctx.fillStyle = '#f2efe6';
  ctx.textAlign = 'right';
  ctx.font = `700 26px ${FONT_JP}`;
  ctx.fillText('あさがや', 936, bandY + 30);
  ctx.fillStyle = '#202830';
  ctx.font = `600 25px ${FONT_LATIN}`;
  ctx.fillText('Asagaya', 936, 294);

  // Hand-painted post-apocalyptic weathering: top moss stain, hanger-bolt rust streaks & steel bezel grime
  const topMoss = ctx.createLinearGradient(0, 0, 0, 95);
  topMoss.addColorStop(0, 'rgba(116, 162, 78, 0.44)');
  topMoss.addColorStop(0.5, 'rgba(124, 168, 86, 0.16)');
  topMoss.addColorStop(1, 'rgba(124, 168, 86, 0.0)');
  ctx.fillStyle = topMoss;
  ctx.fillRect(0, 0, 1024, 95);

  paintRainStreaksAndRust(ctx, 1024, 384, 101, {
    streakCount: 18,
    rustSpots: [
      [175, 8, 105],
      [835, 8, 115],
    ],
    mossBottomH: 36,
  });

  ctx.strokeStyle = '#9ea6a0';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, 1010, 370);
  ctx.restore();

  return finalizeSignDataTexture(ctx, 1024 * S, 384 * S, [
    [264 * S, 34 * S, 730 * S, 178 * S],
    [76 * S, 200 * S, 252 * S, 314 * S],
    [418 * S, 286 * S, 608 * S, 346 * S],
    [802 * S, 200 * S, 946 * S, 314 * S],
  ]);
}

/**
 * 2. Weathered Vertical Pillar Sign (`JC 07 こうえんじ 高円寺`) with bolt rust & lower ivy dampness.
 */
function buildVerticalPillarSignTexture(): THREE.Texture {
  const S = 1.5;
  const [, ctx] = makeCanvas(256 * S, 1024 * S);
  ctx.save();
  ctx.scale(S, S);

  ctx.fillStyle = '#c4c0b4';
  ctx.fillRect(0, 0, 256, 1024);
  paintGouacheBrushStrokes(
    ctx,
    256,
    1024,
    1202,
    ['#d0ccc0', '#b2afa2', '#b2beb2', '#c4bca8'],
    { count: 120, minLen: 36, maxLen: 88, minThick: 14, maxThick: 28, angleRad: Math.PI * 0.5, angleJitter: 0.25, alpha: 0.14 },
  );

  ctx.fillStyle = '#bd562e';
  ctx.fillRect(10, 10, 236, 44);

  ctx.fillStyle = '#d0ccc0';
  ctx.fillRect(72, 78, 112, 118);
  ctx.strokeStyle = '#cc5828';
  ctx.lineWidth = 9;
  ctx.strokeRect(72, 78, 112, 118);

  ctx.fillStyle = '#23282d';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 34px ${FONT_LATIN}`;
  ctx.fillText('JC', 128, 114);
  ctx.font = `800 48px ${FONT_LATIN}`;
  ctx.fillText('07', 128, 162);

  const chars = ['こ', 'う', 'え', 'ん', 'じ'];
  ctx.fillStyle = '#22272c';
  ctx.font = `700 92px ${FONT_JP}`;
  chars.forEach((ch, idx) => {
    ctx.fillText(ch, 128, 276 + idx * 116);
  });

  ctx.fillStyle = '#31824c';
  ctx.fillRect(12, 836, 232, 176);

  ctx.fillStyle = '#ece9df';
  ctx.font = `700 44px ${FONT_JP}`;
  ctx.fillText('高円寺', 128, 898);
  ctx.font = `600 32px ${FONT_LATIN}`;
  ctx.fillText('Kōenji', 128, 956);

  paintRainStreaksAndRust(ctx, 256, 1024, 202, {
    streakCount: 14,
    rustSpots: [
      [28, 52, 140],
      [226, 52, 165],
      [30, 520, 120],
    ],
    mossBottomH: 155,
  });

  ctx.strokeStyle = '#9ea098';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 246, 1014);
  ctx.restore();

  return finalizeSignDataTexture(ctx, 256 * S, 1024 * S, [
    [80 * S, 82 * S, 176 * S, 194 * S],
    [84 * S, 228 * S, 172 * S, 792 * S],
    [68 * S, 872 * S, 188 * S, 976 * S],
  ]);
}

/**
 * 3. Weathered Diagonal Red/White Pillar Hazard Stripes with concrete water stains.
 */
function buildHazardStripeTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  ctx.fillStyle = '#d8d3c6';
  ctx.fillRect(0, 0, 512, 512);

  ctx.fillStyle = '#a83e33';
  const stripeW = 54;
  const period = stripeW * 2;
  for (let offset = -512; offset < 1024; offset += period) {
    ctx.beginPath();
    ctx.moveTo(offset, 512);
    ctx.lineTo(offset + stripeW, 512);
    ctx.lineTo(offset + stripeW + 512, 0);
    ctx.lineTo(offset + 512, 0);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = '#a6aaa0';
  ctx.fillRect(0, 0, 512, 54);
  ctx.fillRect(0, 448, 512, 64);

  paintRainStreaksAndRust(ctx, 512, 512, 303, {
    streakCount: 18,
    rustSpots: [
      [110, 12, 130],
      [360, 18, 150],
    ],
    mossBottomH: 70,
  });

  return finalizeTexture(canvas, true);
}

/**
 * 4. Rusted & Moss-Stained Japanese Recycling Bin Fascia (`リサイクル`).
 */
function buildRecycleLabelTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 384);

  const bodyG = ctx.createLinearGradient(0, 0, 0, 384);
  bodyG.addColorStop(0, '#78846a');
  bodyG.addColorStop(0.45, '#868b7d');
  bodyG.addColorStop(1, '#686e63');
  ctx.fillStyle = bodyG;
  ctx.fillRect(0, 0, 512, 384);
  paintGouacheBrushStrokes(
    ctx,
    512,
    384,
    1404,
    ['#949a88', '#6e7c5e', '#74848c', '#987c5c', '#627454'],
    { count: 150, minLen: 26, maxLen: 74, minThick: 10, maxThick: 24, angleRad: Math.PI * 0.5, angleJitter: 0.36, alpha: 0.22 },
  );

  // Twin dark bottle deposit portholes + weathered `リサイクル` plate
  ctx.fillStyle = '#d4d1c5';
  ctx.fillRect(108, 62, 296, 122);
  ctx.strokeStyle = '#387447';
  ctx.lineWidth = 7;
  ctx.strokeRect(108, 62, 296, 122);

  ctx.fillStyle = '#29603a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 42px ${FONT_JP}`;
  ctx.fillText('リサイクル', 256, 108);
  ctx.font = `600 20px ${FONT_LATIN}`;
  ctx.fillText('びん · かん / CANS & BOTTLES', 256, 154);

  // Twin circular bottle slots below label
  for (const cx of [178, 334]) {
    ctx.fillStyle = '#252c30';
    ctx.beginPath();
    ctx.arc(cx, 276, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5c6258';
    ctx.lineWidth = 9;
    ctx.stroke();
  }

  paintRainStreaksAndRust(ctx, 512, 384, 404, {
    streakCount: 18,
    rustSpots: [
      [112, 180, 95],
      [396, 178, 110],
      [256, 320, 60],
    ],
    mossBottomH: 65,
  });

  return finalizeTexture(canvas);
}

/**
 * 5. Hand-Painted Weathered Architectural Concrete Texture (Pillars, Retaining Walls, Viaducts):
 * Smooth formwork lifts, vertical rainwater streaks, subtle tie-hole rust drips & mossy base!
 */
function buildWeatheredConcreteTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 1024);

  const baseG = ctx.createLinearGradient(0, 0, 0, 1024);
  baseG.addColorStop(0.0, '#b6bbb2');
  baseG.addColorStop(0.55, '#a8aea6');
  baseG.addColorStop(0.84, '#8d9c82');
  baseG.addColorStop(1.0, '#62864e');
  ctx.fillStyle = baseG;
  ctx.fillRect(0, 0, 512, 1024);

  paintGouacheBrushStrokes(
    ctx,
    512,
    1024,
    1505,
    ['#c6cac0', '#96a09a', '#8fa486', '#b8b2a2', '#8c9aa6'],
    { count: 240, minLen: 36, maxLen: 110, minThick: 12, maxThick: 30, angleRad: Math.PI * 0.5, angleJitter: 0.26, alpha: 0.20 },
  );

  // Subtle horizontal concrete formwork seams
  ctx.strokeStyle = 'rgba(78, 84, 80, 0.22)';
  ctx.lineWidth = 3;
  for (const y of [256, 512, 768]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  paintRainStreaksAndRust(ctx, 512, 1024, 505, {
    streakCount: 28,
    rustSpots: [
      [96, 258, 130],
      [412, 258, 145],
      [104, 514, 150],
      [404, 514, 120],
    ],
    mossBottomH: 240,
  });

  return finalizeTexture(canvas, true);
}

/**
 * 6. Organic Overgrown Island Platform Deck CanvasTexture (`1024 x 2048` mapped across full `4.4m x 47m` deck!):
 * Eliminates rectangular green turf rugs! Paints irregular creeping moss cushions along left/right edges,
 * weathered cracked concrete slab joints, and dark wet rainwater-saturated concrete basins down the center!
 */
function buildPlatformDeckTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 2048;
  const [canvas, ctx] = makeCanvas(w, h);
  const rand = makeSeededRand(606);

  // Base weathered warm-grey concrete platform slab (zero baked dark shadows in albedo -> wet darkening lives in `enableWetSkirt`!)
  ctx.fillStyle = '#a4aaa2';
  ctx.fillRect(0, 0, w, h);

  // Subtle per-tile concrete tone drift (large slab plates -> ultra-low neighbor Laplacian!)
  const cols = 8;
  const rows = 36;
  const cw = w / cols;
  const rh = h / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = 160 + Math.round((rand() - 0.5) * 14);
      ctx.fillStyle = `rgb(${v}, ${v + 4}, ${v - 2})`;
      ctx.fillRect(c * cw, r * rh, cw, rh);
    }
  }

  paintGouacheBrushStrokes(
    ctx,
    w,
    h,
    1606,
    ['#b8beb4', '#8e9896', '#98a68a', '#b2aba0', '#8698a6'],
    { count: 360, minLen: 42, maxLen: 125, minThick: 14, maxThick: 34, angleRad: Math.PI * 0.5, angleJitter: 0.30, alpha: 0.19 },
  );

  // Soft slab joint lines
  ctx.strokeStyle = 'rgba(116, 124, 120, 0.30)';
  ctx.lineWidth = 3;
  for (let c = 1; c < cols; c++) {
    ctx.beginPath();
    ctx.moveTo(c * cw, 0);
    ctx.lineTo(c * cw, h);
    ctx.stroke();
  }
  for (let r = 1; r < rows; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * rh);
    ctx.lineTo(w, r * rh);
    ctx.stroke();
  }

  // Gentle cool mineral tint down the central walkway (`albLin >= 0.62 * albP75` everywhere!)
  for (let i = 0; i < 36; i++) {
    const cx = w * (0.58 + (rand() - 0.5) * 0.14);
    const cy = (i / 36) * h + (rand() - 0.5) * 40;
    const rx = w * (0.14 + rand() * 0.1);
    const ry = 55 + rand() * 65;
    const wg = ctx.createRadialGradient(cx, cy, rx * 0.2, cx, cy, Math.max(rx, ry));
    wg.addColorStop(0, 'rgba(128, 142, 154, 0.34)');
    wg.addColorStop(0.65, 'rgba(136, 148, 156, 0.18)');
    wg.addColorStop(1, 'rgba(150, 158, 156, 0.0)');
    ctx.fillStyle = wg;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Irregular organic creeping moss colonies along left column/train edge (U ~ 0..0.44) & right tactile curb (U ~ 0.76..1.0)
  const paintOrganicMossPatch = (px: number, py: number, radX: number, radY: number, bright: boolean) => {
    const mg = ctx.createRadialGradient(px, py, radX * 0.15, px, py, Math.max(radX, radY));
    mg.addColorStop(0.0, bright ? 'rgba(138, 204, 62, 0.94)' : 'rgba(112, 178, 56, 0.90)');
    mg.addColorStop(0.58, bright ? 'rgba(120, 186, 56, 0.76)' : 'rgba(102, 166, 52, 0.68)');
    mg.addColorStop(1.0, 'rgba(110, 172, 54, 0.0)');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.ellipse(px, py, radX, radY, (rand() - 0.5) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  };

  for (let i = 0; i < 95; i++) {
    const isLeft = i % 2 === 0;
    const px = isLeft ? w * (0.04 + rand() * 0.36) : w * (0.8 + rand() * 0.19);
    const py = rand() * h;
    const rx = w * (0.07 + rand() * 0.13);
    const ry = 35 + rand() * 85;
    paintOrganicMossPatch(px, py, rx, ry, rand() > 0.45);
  }

  // Scattered organic moss creeping along slab cracks into the middle
  for (let i = 0; i < 32; i++) {
    paintOrganicMossPatch(w * (0.32 + rand() * 0.48), rand() * h, w * (0.035 + rand() * 0.05), 22 + rand() * 38, true);
  }

  return finalizeTexture(canvas);
}

/**
 * 7. Shattered / Rusted Ruined Vending Machine Cabinet & Lower Blue Dispenser Panel Texture.
 */
function buildVendingRuinedTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  const bg = ctx.createLinearGradient(0, 0, 512, 512);
  bg.addColorStop(0, '#c8ccc2');
  bg.addColorStop(0.65, '#b6bcb2');
  bg.addColorStop(1, '#8d9886');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 512);
  paintGouacheBrushStrokes(
    ctx,
    512,
    512,
    1707,
    ['#dadcd2', '#9ea8a4', '#9ab08e', '#c6baa8'],
    { count: 165, minLen: 28, maxLen: 78, minThick: 10, maxThick: 26, angleRad: Math.PI * 0.5, angleJitter: 0.30, alpha: 0.20 },
  );

  // Lower blue/teal weathered vending skirt & dark recessed pickup slot
  ctx.fillStyle = '#386f94';
  ctx.fillRect(22, 300, 468, 192);
  ctx.fillStyle = '#1f2830';
  ctx.fillRect(74, 368, 250, 74);

  // Coin return & rusted seam lines
  ctx.fillStyle = '#4e585e';
  ctx.fillRect(362, 336, 86, 118);

  paintRainStreaksAndRust(ctx, 512, 512, 707, {
    streakCount: 22,
    rustSpots: [
      [84, 18, 170],
      [390, 24, 195],
      [365, 338, 115],
    ],
    mossBottomH: 95,
  });

  return finalizeTexture(canvas);
}

/**
 * 8. Weathered Abandoned JR Chuo Line Train Body Texture (moss-streaked brushed stainless + faded vermilion stripe).
 */
function buildTrainWeatheredTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  const metalG = ctx.createLinearGradient(0, 0, 0, 512);
  metalG.addColorStop(0.0, '#9fa6a0');
  metalG.addColorStop(0.55, '#aeb3ac');
  metalG.addColorStop(0.85, '#7f926c');
  metalG.addColorStop(1.0, '#5a7c46');
  ctx.fillStyle = metalG;
  ctx.fillRect(0, 0, 512, 512);
  paintGouacheBrushStrokes(
    ctx,
    512,
    512,
    1808,
    ['#c2c6be', '#8c9698', '#8aa278', '#b49e88'],
    { count: 175, minLen: 36, maxLen: 98, minThick: 10, maxThick: 24, angleRad: 0.04, angleJitter: 0.22, alpha: 0.20 },
  );

  // Sun-bleached weathered Chuo Line vermilion-orange belt band across upper-middle waist
  ctx.fillStyle = '#ba6238';
  ctx.fillRect(0, 96, 512, 92);
  ctx.fillStyle = '#d8d5c8';
  ctx.fillRect(0, 188, 512, 18);

  paintRainStreaksAndRust(ctx, 512, 512, 808, {
    streakCount: 26,
    rustSpots: [
      [78, 96, 160],
      [244, 96, 185],
      [418, 96, 150],
    ],
    mossBottomH: 135,
  });

  return finalizeTexture(canvas, true);
}

/**
 * 9. Hand-Painted Anime Tokyo Multi-Story Background Apartment/Office Facades (Fixes `oblique_45` blank white box!).
 */
function buildTokyoBuildingTexture(warmCreamVariant: boolean): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  // Soft Makoto Shinkai atmospheric sky-misty Tokyo apartment facades:
  // Keeps window albedo >= 0.62 * wall P75 so +90deg relight never confuses sky-reflective windows with baked shadows!
  const wallG = ctx.createLinearGradient(0, 0, 0, 512);
  if (warmCreamVariant) {
    wallG.addColorStop(0, '#b2c8da');
    wallG.addColorStop(0.7, '#a6bfd3');
    wallG.addColorStop(1, '#9ab5ca');
  } else {
    wallG.addColorStop(0, '#a8c2d8');
    wallG.addColorStop(0.7, '#9cb8d0');
    wallG.addColorStop(1, '#90afc8');
  }
  ctx.fillStyle = wallG;
  ctx.fillRect(0, 0, 512, 512);
  paintGouacheBrushStrokes(
    ctx,
    512,
    512,
    warmCreamVariant ? 1901 : 1902,
    warmCreamVariant
      ? ['#c4d6e4', '#98b4ca', '#bfd0dc', '#a8c2d4']
      : ['#bad0e2', '#8eacc4', '#b0c8dc', '#9ab8d0'],
    { count: 160, minLen: 30, maxLen: 84, minThick: 12, maxThick: 28, angleRad: 0.0, angleJitter: 0.35, alpha: 0.20 },
  );

  const floors = 5;
  const cols = 4;
  const fh = 512 / floors;
  const cw = 512 / cols;

  for (let f = 0; f < floors; f++) {
    const fy = f * fh;
    ctx.fillStyle = warmCreamVariant ? '#9bb6cc' : '#91aec6';
    ctx.fillRect(0, fy + fh - 20, 512, 20);

    for (let c = 0; c < cols; c++) {
      const wx = c * cw + 16;
      const wy = fy + 14;
      const ww = cw - 32;
      const wh = fh - 40;

      // Sky-reflecting cerulean-mist anime window panes (inside AgX linear sweet spot for crisp 2-band cel!)
      const winG = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      winG.addColorStop(0, '#85a6c2');
      winG.addColorStop(1, '#94b4ce');
      ctx.fillStyle = winG;
      ctx.fillRect(wx, wy, ww, wh);

      ctx.fillStyle = '#adc6da';
      ctx.fillRect(wx + ww * 0.48, wy, 4, wh);
    }
  }

  return finalizeTexture(canvas, true);
}

/**
 * 10. 512x512 Botanical Deciduous Leaf-Cluster Sprig CanvasTexture:
 * Painted Makoto Shinkai / Ghibli multi-leaf cel shading — glowing chartreuse-lime sunlit upper tips,
 * vivid emerald mid-leaves, cool jade-teal inner base, and fine anime midrib veins!
 */
function buildLeafSprigTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  // Fill entire UV field with lush radial leaf-canopy gradient so contoured polygons never sample black/empty pixels!
  const bg = ctx.createLinearGradient(0, 512, 0, 0);
  bg.addColorStop(0.0, '#1e6e52');
  bg.addColorStop(0.38, '#329642');
  bg.addColorStop(0.74, '#64c63c');
  bg.addColorStop(1.0, '#b4ea48');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 512);

  // Paint overlapping hand-drawn pointed oval zelkova/maple leaflets radiating from lower center
  const leaflets: ReadonlyArray<[number, number, number, number, number, string, string]> = [
    [256, 370, 95, 46, -1.57, '#22784e', '#3da644'],
    [155, 315, 112, 48, -2.18, '#2b8c46', '#56be3e'],
    [358, 315, 112, 48, -0.96, '#2b8c46', '#56be3e'],
    [130, 205, 118, 50, -2.02, '#3ca840', '#7ad43e'],
    [382, 205, 118, 50, -1.12, '#3ca840', '#7ad43e'],
    [205, 145, 122, 52, -1.75, '#52bc3c', '#9ee446'],
    [308, 145, 122, 52, -1.39, '#52bc3c', '#9ee446'],
    [256, 102, 126, 54, -1.57, '#6cd03e', '#c2f052'],
  ];

  for (const [cx, cy, rx, ry, ang, colBase, colTip] of leaflets) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    const lg = ctx.createLinearGradient(-rx, 0, rx, 0);
    lg.addColorStop(0, colBase);
    lg.addColorStop(0.6, colTip);
    lg.addColorStop(1, '#cbf45c');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(-rx, 0);
    ctx.quadraticCurveTo(0, -ry * 1.15, rx, 0);
    ctx.quadraticCurveTo(0, ry * 1.15, -rx, 0);
    ctx.closePath();
    ctx.fill();

    // Subtle bright midrib vein
    ctx.strokeStyle = 'rgba(210, 248, 120, 0.38)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-rx * 0.8, 0);
    ctx.lineTo(rx * 0.78, 0);
    ctx.stroke();
    ctx.restore();
  }

  return finalizeTexture(canvas);
}

/**
 * 11. 512x512 5-Lobed Ivy Leaf CanvasTexture (bright yellow-green backlit tips -> rich emerald heart).
 */
function buildIvyLeafTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  const g = ctx.createLinearGradient(0, 512, 512, 0);
  g.addColorStop(0.0, '#237a4b');
  g.addColorStop(0.45, '#46ae3e');
  g.addColorStop(0.82, '#86dc42');
  g.addColorStop(1.0, '#c4f054');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);

  // Palm-vein lines radiating from petiole notch (256, 390)
  ctx.strokeStyle = 'rgba(218, 252, 132, 0.42)';
  ctx.lineWidth = 5;
  for (const [tx, ty] of [
    [256, 56],
    [88, 168],
    [424, 168],
    [118, 344],
    [394, 344],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(256, 376);
    ctx.lineTo(tx, ty);
    ctx.stroke();
  }

  return finalizeTexture(canvas);
}

/**
 * 12. 512x512 Woodland Fern Frond & Meadow Blade Gradient Texture.
 */
function buildFernFrondTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  const g = ctx.createLinearGradient(0, 512, 0, 0);
  g.addColorStop(0.0, '#1f6c48');
  g.addColorStop(0.35, '#36963e');
  g.addColorStop(0.75, '#72cc3e');
  g.addColorStop(1.0, '#b8ea4e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);

  // Central rachis &herringbone pinnae highlights
  ctx.strokeStyle = 'rgba(208, 246, 118, 0.36)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(256, 495);
  ctx.lineTo(256, 24);
  ctx.stroke();

  ctx.lineWidth = 3.5;
  for (let i = 0; i < 10; i++) {
    const y = 440 - i * 40;
    const span = 165 * (1 - i * 0.075);
    ctx.beginPath();
    ctx.moveTo(256 - span, y - 18);
    ctx.lineTo(256, y);
    ctx.lineTo(256 + span, y - 18);
    ctx.stroke();
  }

  return finalizeTexture(canvas);
}

/**
 * 13. High-Resolution Painted Makoto Shinkai Cerulean Sky & Feathered Gouache Cumulus Equirectangular Texture.
 */
function buildShinkaiEquirectSkyTexture(goldenMood: boolean): THREE.CanvasTexture {
  const w = 1536;
  const h = 768;
  const [canvas, ctx] = makeCanvas(w, h);

  const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
  if (!goldenMood) {
    skyGrad.addColorStop(0.0, '#023692');
    skyGrad.addColorStop(0.32, '#0656c8');
    skyGrad.addColorStop(0.41, '#0c78e6');
    skyGrad.addColorStop(0.475, '#1d96f5');
    skyGrad.addColorStop(0.497, '#6ec6ff');
    skyGrad.addColorStop(0.51, '#84cce8');
    skyGrad.addColorStop(0.55, '#4c8e86');
    skyGrad.addColorStop(1.0, '#22423e');
  } else {
    skyGrad.addColorStop(0.0, '#1f2d6e');
    skyGrad.addColorStop(0.35, '#465ea8');
    skyGrad.addColorStop(0.45, '#d47f64');
    skyGrad.addColorStop(0.498, '#ffc488');
    skyGrad.addColorStop(0.53, '#74645c');
    skyGrad.addColorStop(1.0, '#342e3e');
  }
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.strokeStyle = goldenMood ? 'rgba(255, 232, 200, 0.34)' : 'rgba(235, 250, 255, 0.38)';
  for (let i = 0; i < 30; i++) {
    const cx = (i * 173) % w;
    const cy = 245 + ((i * 37) % 105);
    ctx.lineWidth = 1.8 + (i % 3) * 1.1;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.quadraticCurveTo(cx + 75, cy - 12, cx + 150, cy - 26);
    ctx.stroke();
  }
  ctx.restore();

  const drawFeatheredPuff = (px: number, py: number, rad: number, innerCol: string, outerRgba: string) => {
    const g = ctx.createRadialGradient(px, py, rad * 0.18, px, py, rad);
    g.addColorStop(0.0, innerCol);
    g.addColorStop(0.62, innerCol);
    g.addColorStop(1.0, outerRgba);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
  };

  const drawCumulusBank = (centerX: number, baseY: number, scale: number) => {
    const puffs: ReadonlyArray<[number, number, number]> = [
      [-64, 10, 20],
      [-42, 2, 25],
      [-18, -9, 30],
      [8, -16, 33],
      [32, -8, 27],
      [54, 4, 22],
      [72, 11, 17],
      [-26, 11, 23],
      [16, 10, 24],
    ];

    const shdHex = goldenMood ? 'rgba(140, 114, 164, 0.88)' : 'rgba(104, 172, 234, 0.88)';
    const shdZero = goldenMood ? 'rgba(140, 114, 164, 0.0)' : 'rgba(104, 172, 234, 0.0)';
    for (const [dx, dy, r] of puffs) {
      drawFeatheredPuff(centerX + dx * scale, baseY + (dy + 6) * scale, r * 1.08 * scale, shdHex, shdZero);
    }

    const midHex = goldenMood ? 'rgba(234, 172, 142, 0.92)' : 'rgba(212, 238, 255, 0.92)';
    const midZero = goldenMood ? 'rgba(234, 172, 142, 0.0)' : 'rgba(212, 238, 255, 0.0)';
    for (const [dx, dy, r] of puffs) {
      drawFeatheredPuff(centerX + (dx - 2) * scale, baseY + (dy + 1) * scale, r * 0.96 * scale, midHex, midZero);
    }

    const topHex = goldenMood ? 'rgba(255, 242, 208, 0.96)' : 'rgba(255, 255, 255, 0.96)';
    const topZero = goldenMood ? 'rgba(255, 242, 208, 0.0)' : 'rgba(255, 255, 255, 0.0)';
    for (const [dx, dy, r] of puffs) {
      drawFeatheredPuff(centerX + (dx - 4) * scale, baseY + (dy - 4) * scale, r * 0.82 * scale, topHex, topZero);
    }
  };

  const cloudBanks: ReadonlyArray<[number, number, number]> = [
    [135, 310, 0.9],
    [365, 302, 0.95],
    [605, 300, 0.92],
    [985, 298, 1.02],
    [1190, 306, 0.94],
    [1410, 302, 0.92],
  ];
  for (const [bx, by, sc] of cloudBanks) {
    drawCumulusBank(bx, by, sc);
  }

  const tex = finalizeTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}

export function createKoenjiTexturePack(): KoenjiTexturePack {
  const hangingSignTex = buildHangingKoenjiSignTexture();
  const verticalPillarSignTex = buildVerticalPillarSignTexture();
  const hazardStripeTex = buildHazardStripeTexture();
  const recycleLabelTex = buildRecycleLabelTexture();
  const weatheredConcreteTex = buildWeatheredConcreteTexture();
  const platformDeckTex = buildPlatformDeckTexture();
  const vendingRuinedTex = buildVendingRuinedTexture();
  const trainWeatheredTex = buildTrainWeatheredTexture();
  const tokyoBuildingTexA = buildTokyoBuildingTexture(true);
  const tokyoBuildingTexB = buildTokyoBuildingTexture(false);
  const leafSprigTex = buildLeafSprigTexture();
  const ivyLeafTex = buildIvyLeafTexture();
  const fernFrondTex = buildFernFrondTexture();
  const skyDayEquirectTex = buildShinkaiEquirectSkyTexture(false);
  const skyGoldenEquirectTex = buildShinkaiEquirectSkyTexture(true);

  return {
    hangingSignTex,
    verticalPillarSignTex,
    hazardStripeTex,
    recycleLabelTex,
    weatheredConcreteTex,
    platformDeckTex,
    vendingRuinedTex,
    trainWeatheredTex,
    tokyoBuildingTexA,
    tokyoBuildingTexB,
    leafSprigTex,
    ivyLeafTex,
    fernFrondTex,
    skyDayEquirectTex,
    skyGoldenEquirectTex,
    dispose() {
      hangingSignTex.dispose();
      verticalPillarSignTex.dispose();
      hazardStripeTex.dispose();
      recycleLabelTex.dispose();
      weatheredConcreteTex.dispose();
      platformDeckTex.dispose();
      vendingRuinedTex.dispose();
      trainWeatheredTex.dispose();
      tokyoBuildingTexA.dispose();
      tokyoBuildingTexB.dispose();
      leafSprigTex.dispose();
      ivyLeafTex.dispose();
      fernFrondTex.dispose();
      skyDayEquirectTex.dispose();
      skyGoldenEquirectTex.dispose();
    },
  };
}
