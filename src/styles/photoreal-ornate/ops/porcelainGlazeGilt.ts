import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import {
  clamp,
  float,
  mix,
  positionLocal,
  smoothstep,
  texture,
  uv,
  vec3,
} from 'three/tsl';
import { lod, lutCellEdge, lutFbm, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);

export interface PorcelainGiltAtlas {
  /**
   * RGBA8 linear DataTexture (1024×512, seamless U-wrap):
   * - R: giltMask (raised overglaze gold-leaf lotus & vine scrollwork)
   * - G: giltHeight (0.5 neutral glaze, >0.5 raised gold relief, <0.5 incised contour halo & petal veins)
   * - B: outlineMask (dark kiln-fired contour halo & internal chased petal veins)
   * - A: cobaltMod (hand-brushed imperial sa-lan cobalt pigment density variation)
   */
  readonly texture: THREE.DataTexture;
  readonly bakeMs: number;
  readonly width: number;
  readonly height: number;
}

export interface EbonyCloudInlayAtlas {
  /**
   * RGBA8 linear DataTexture (1024×512, seamless U-wrap):
   * - R: ivoryInlayMask (raised carved ivory-white auspicious clouds with inner spiral grooves cut out)
   * - G: reliefHeight (0.5 neutral ebony, >0.5 convex ivory/silver relief, <0.5 carved recesses)
   * - B: silverFretMask (engraved antique silver-pewter Huiwen Greek-key shoulder collar & rings)
   * - A: subCarveMask (lower dark smoky-pewter carved cloud scrolls above the brass waist collar)
   */
  readonly texture: THREE.DataTexture;
  readonly bakeMs: number;
  readonly width: number;
  readonly height: number;
}

let cachedPorcelainAtlas: PorcelainGiltAtlas | null = null;
let cachedEbonyAtlas: EbonyCloudInlayAtlas | null = null;

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('porcelainGlazeGilt: failed to acquire 2D canvas context');
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  return [c, ctx];
}

/** Deterministic fast hash in [0, 1] for procedural pattern variation. */
function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/** Smooth 2D tileable value noise (periodic in X with period `px`) for underglaze brush mottling. */
function tileNoise2D(u: number, v: number, px: number, py: number): number {
  const x = u * px;
  const y = v * py;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const ix0 = ((x0 % px) + px) % px;
  const ix1 = (ix0 + 1) % px;
  const a = hash2(ix0, y0);
  const b = hash2(ix1, y0);
  const c = hash2(ix0, y0 + 1);
  const d = hash2(ix1, y0 + 1);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

/** Helper to draw any seamless horizontal wrap motif at x - W, x, x + W. */
function drawWrapped(w: number, drawFn: (ox: number) => void): void {
  drawFn(-w);
  drawFn(0);
  drawFn(w);
}

/** Convert 4 grayscale canvases (top = v=1, bottom = v=0) into a WebGPU/WebGL2-safe flipY=false DataTexture. */
function packCanvasesToDataTexture(
  w: number,
  h: number,
  rData: Uint8ClampedArray,
  gData: Uint8ClampedArray,
  bData: Uint8ClampedArray,
  aData: Uint8ClampedArray,
): THREE.DataTexture {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    // Flip vertically into DataTexture buffer so flipY=false maps v=0 -> bottom, v=1 -> top consistently on WebGPU & WebGL2
    const srcRow = (h - 1 - y) * w;
    const dstRow = y * w;
    for (let x = 0; x < w; x++) {
      const si = (srcRow + x) * 4;
      const di = (dstRow + x) * 4;
      out[di] = rData[si];
      out[di + 1] = gData[si];
      out[di + 2] = bData[si];
      out[di + 3] = aData[si];
    }
  }
  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Draw an ornate Chinese imperial lotus blossom (宝相花) at `(cx, cy)` with radius `r`.
 * Used for both the raised gold mask, dark kiln-etched halo, inner chased petal veins, and relief height.
 */
function strokeLotusBlossom(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  mode: 'halo' | 'gold' | 'vein' | 'height',
  tilt: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt);

  // Outer ring of 8 ornate ruyi-tipped lotus petals
  const outerCount = 8;
  for (let i = 0; i < outerCount; i++) {
    const a = (i / outerCount) * Math.PI * 2;
    ctx.save();
    ctx.rotate(a);

    const petalLen = r * (i % 2 === 0 ? 1.02 : 0.88);
    const petalW = r * (i % 2 === 0 ? 0.34 : 0.28);

    ctx.beginPath();
    ctx.moveTo(0, -r * 0.24);
    ctx.bezierCurveTo(
      petalW * 1.15,
      -r * 0.42,
      petalW * 1.05,
      -petalLen * 0.82,
      0,
      -petalLen,
    );
    ctx.bezierCurveTo(
      -petalW * 1.05,
      -petalLen * 0.82,
      -petalW * 1.15,
      -r * 0.42,
      0,
      -r * 0.24,
    );
    ctx.closePath();

    if (mode === 'halo') {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 7.5;
      ctx.fill();
      ctx.stroke();
    } else if (mode === 'gold') {
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      // Subtle notched gold rim accent
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    } else if (mode === 'height') {
      const grad = ctx.createRadialGradient(0, -petalLen * 0.56, 2, 0, -petalLen * 0.56, petalLen * 0.58);
      grad.addColorStop(0, 'rgb(244,244,244)');
      grad.addColorStop(0.7, 'rgb(214,214,214)');
      grad.addColorStop(1, 'rgb(155,155,155)');
      ctx.fillStyle = grad;
      ctx.fill();
    } else if (mode === 'vein') {
      // Fine chased inner petal arch + central rib (creates authentic imperial cloisonne/gilt detail)
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, -r * 0.34);
      ctx.lineTo(0, -petalLen * 0.78);
      ctx.moveTo(-petalW * 0.36, -r * 0.46);
      ctx.quadraticCurveTo(0, -petalLen * 0.68, petalW * 0.36, -r * 0.46);
      ctx.lineWidth = 1.7;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Inner rosette core (lotus seed pod + ring of stamens)
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.27, 0, Math.PI * 2);
  if (mode === 'halo') {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  } else if (mode === 'gold') {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  } else if (mode === 'height') {
    const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 0.28);
    grad.addColorStop(0, 'rgb(252,252,252)');
    grad.addColorStop(1, 'rgb(175,175,175)');
    ctx.fillStyle = grad;
    ctx.fill();
  } else if (mode === 'vein') {
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.14, 0, Math.PI * 2);
    ctx.lineWidth = 1.8;
    ctx.stroke();
    // Stamen dot ring
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r * 0.205, Math.sin(a) * r * 0.205, 1.4, 0, Math.PI * 2);
      ctx.fillStyle = '#000000';
      ctx.fill();
    }
  }

  ctx.restore();
}

/** Draw a graceful spiral curling vine tendril with leaf spurs. */
function drawSpiralScroll(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radius: number,
  dir: 1 | -1,
  turns: number,
  baseWidth: number,
): void {
  const steps = 32;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = t * turns * Math.PI * 2 * dir;
    const rr = radius * (1 - t * 0.82);
    const px = sx + Math.cos(angle) * rr;
    const py = sy + Math.sin(angle) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.lineWidth = baseWidth;
  ctx.stroke();

  // Foliate curling leaf bud at outer elbow
  const bx = sx + radius * 0.72;
  const by = sy - radius * 0.28 * dir;
  ctx.beginPath();
  ctx.ellipse(bx, by, baseWidth * 1.4, baseWidth * 0.65, -0.5 * dir, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Startup-baked procedural `1024×512` porcelain gilt lotus & vine scrollwork atlas.
 * Cached singleton (<25 ms CPU bake, zero external URLs).
 */
export function getPorcelainGiltAtlas(width = 1024, height = 512): PorcelainGiltAtlas {
  if (cachedPorcelainAtlas && cachedPorcelainAtlas.width === width && cachedPorcelainAtlas.height === height) {
    return cachedPorcelainAtlas;
  }
  const t0 = performance.now();

  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(new Uint8Array(width * height * 4), width, height);
    fallback.needsUpdate = true;
    cachedPorcelainAtlas = { texture: fallback, bakeMs: 0, width, height };
    return cachedPorcelainAtlas;
  }

  const [, goldCtx] = makeCanvas(width, height);
  const [, heightCtx] = makeCanvas(width, height);
  const [, haloCtx] = makeCanvas(width, height);
  const [, cobaltCtx] = makeCanvas(width, height);

  // Initialize neutral backgrounds
  goldCtx.fillStyle = '#000000';
  goldCtx.fillRect(0, 0, width, height);

  haloCtx.fillStyle = '#000000';
  haloCtx.fillRect(0, 0, width, height);

  // Neutral glaze surface height = 128
  heightCtx.fillStyle = 'rgb(128,128,128)';
  heightCtx.fillRect(0, 0, width, height);

  // Define 5 hero imperial lotus blossom positions prominently across the prime equator belly
  const blossoms = [
    { x: 0.09 * width, y: 0.44 * height, r: 66, tilt: 0.14 },
    { x: 0.29 * width, y: 0.52 * height, r: 62, tilt: -0.22 },
    { x: 0.49 * width, y: 0.43 * height, r: 68, tilt: 0.16 },
    { x: 0.69 * width, y: 0.51 * height, r: 63, tilt: -0.15 },
    { x: 0.89 * width, y: 0.44 * height, r: 65, tilt: 0.22 },
  ];

  // Helper to paint the full gilded vine network onto any context with configurable width/color
  const drawVineNetwork = (
    ctx: CanvasRenderingContext2D,
    strokeColor: string,
    fillColor: string,
    widthScale: number,
    widthBonus: number,
  ) => {
    ctx.strokeStyle = strokeColor;
    ctx.fillStyle = fillColor;

    drawWrapped(width, (ox) => {
      // Main undulating primary vine linking all 5 lotus blossoms
      ctx.beginPath();
      const segs = 120;
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const x = ox + u * width;
        const y =
          height * (0.50 + 0.11 * Math.sin(u * Math.PI * 10 - 0.5) + 0.045 * Math.cos(u * Math.PI * 5));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineWidth = 7.2 * widthScale + widthBonus;
      ctx.stroke();

      // Secondary upper & lower interwoven scrolling vines (classic Ming/Qing 缠枝莲)
      for (const band of [
        { yBase: 0.25, amp: 0.065, phase: 0.8, lw: 5.5 },
        { yBase: 0.74, amp: 0.06, phase: 2.3, lw: 5.5 },
      ]) {
        ctx.beginPath();
        for (let i = 0; i <= segs; i++) {
          const u = i / segs;
          const x = ox + u * width;
          const y = height * (band.yBase + band.amp * Math.sin(u * Math.PI * 10 + band.phase));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineWidth = band.lw * widthScale + widthBonus;
        ctx.stroke();
      }

      // Branching curling spiral tendrils & foliate scrolls between blossoms (lush Ming/Qing filigree density)
      for (let i = 0; i < 10; i++) {
        const u = (i + 0.5) / 10;
        const cx = ox + u * width;
        const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
        // Upper curl
        drawSpiralScroll(ctx, cx + 12 * dir, height * (0.28 + 0.03 * dir), 32, dir, 1.4, 5.6 * widthScale + widthBonus);
        // Mid-belly secondary filigree scroll filling equatorial negative space harmoniously
        drawSpiralScroll(ctx, cx - 8 * dir, height * (0.48 - 0.05 * dir), 25, (dir * -1) as 1 | -1, 1.35, 4.8 * widthScale + widthBonus);
        // Lower curl
        drawSpiralScroll(ctx, cx - 14 * dir, height * (0.72 - 0.04 * dir), 30, (dir * -1) as 1 | -1, 1.35, 5.2 * widthScale + widthBonus);
        // Mid-belly foliate spray leaves
        for (const side of [-1, 1]) {
          ctx.save();
          ctx.translate(cx + side * 26, height * (0.48 + side * 0.13));
          ctx.rotate(side * 0.72 + dir * 0.32);
          ctx.beginPath();
          ctx.moveTo(-20, 0);
          ctx.quadraticCurveTo(0, -14 - widthBonus * 0.4, 24, -2);
          ctx.quadraticCurveTo(4, 12 + widthBonus * 0.4, -20, 0);
          ctx.fill();
          ctx.restore();
        }
      }

      // Upper waist border: double golden fillet + scalloped ruyi lappet trim (canvas y near top = v near 1)
      ctx.lineWidth = 4.6 * widthScale + widthBonus;
      ctx.beginPath();
      ctx.moveTo(ox, height * 0.07);
      ctx.lineTo(ox + width, height * 0.07);
      ctx.moveTo(ox, height * 0.115);
      ctx.lineTo(ox + width, height * 0.115);
      ctx.stroke();

      // Delicate scalloped ruyi beads along shoulder
      const beadCount = 32;
      for (let i = 0; i < beadCount; i++) {
        const bx = ox + ((i + 0.5) / beadCount) * width;
        ctx.beginPath();
        ctx.arc(bx, height * 0.145, 5.2 * widthScale + widthBonus * 0.35, 0, Math.PI);
        ctx.lineWidth = 3.2 * widthScale + widthBonus * 0.6;
        ctx.stroke();
      }

      // Bottom foot band: upturned imperial lotus lappet petals (仰莲瓣, canvas y near bottom = v near 0)
      const lappetCount = 16;
      const lw = width / lappetCount;
      for (let i = 0; i < lappetCount; i++) {
        const lx = ox + (i + 0.5) * lw;
        ctx.beginPath();
        ctx.moveTo(lx - lw * 0.46, height * 0.94);
        ctx.quadraticCurveTo(lx - lw * 0.42, height * 0.84, lx, height * 0.815);
        ctx.quadraticCurveTo(lx + lw * 0.42, height * 0.84, lx + lw * 0.46, height * 0.94);
        ctx.lineWidth = 4.4 * widthScale + widthBonus;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(ox, height * 0.945);
      ctx.lineTo(ox + width, height * 0.945);
      ctx.lineWidth = 4.5 * widthScale + widthBonus;
      ctx.stroke();
    });
  };

  // 1) Paint recessed dark kiln-fired contour halo (Channel B) & recessed trough in height (Channel G)
  drawVineNetwork(haloCtx, '#ffffff', '#ffffff', 1.0, 6.2);
  drawWrapped(width, (ox) => {
    for (const b of blossoms) strokeLotusBlossom(haloCtx, ox + b.x, b.y, b.r, 'halo', b.tilt);
  });

  // Carve subtle recessed trough into height map where the dark kiln halo sits
  drawVineNetwork(heightCtx, 'rgb(76,76,76)', 'rgb(76,76,76)', 1.0, 5.6);
  drawWrapped(width, (ox) => {
    for (const b of blossoms) {
      heightCtx.save();
      heightCtx.globalCompositeOperation = 'source-over';
      // Halo dark ring
      heightCtx.fillStyle = 'rgb(80,80,80)';
      heightCtx.strokeStyle = 'rgb(80,80,80)';
      heightCtx.beginPath();
      heightCtx.arc(ox + b.x, b.y, b.r * 1.04, 0, Math.PI * 2);
      heightCtx.lineWidth = 5;
      heightCtx.stroke();
      heightCtx.restore();
    }
  });

  // 2) Paint crisp raised metallic gold-leaf mask (Channel R) & raised beveled relief (Channel G)
  drawVineNetwork(goldCtx, '#ffffff', '#ffffff', 1.0, 0);
  drawWrapped(width, (ox) => {
    for (const b of blossoms) strokeLotusBlossom(goldCtx, ox + b.x, b.y, b.r, 'gold', b.tilt);
  });

  // Layered beveled height for vines (wider soft base + crisp bright spine)
  drawVineNetwork(heightCtx, 'rgb(192,192,192)', 'rgb(192,192,192)', 1.0, 1.0);
  drawVineNetwork(heightCtx, 'rgb(238,238,238)', 'rgb(230,230,230)', 0.52, 0);
  drawWrapped(width, (ox) => {
    for (const b of blossoms) strokeLotusBlossom(heightCtx, ox + b.x, b.y, b.r, 'height', b.tilt);
  });

  // 3) Chase dark internal lotus petal veins & vine spine incisions into gold, height, and halo!
  drawWrapped(width, (ox) => {
    for (const b of blossoms) {
      strokeLotusBlossom(goldCtx, ox + b.x, b.y, b.r, 'vein', b.tilt);
      strokeLotusBlossom(heightCtx, ox + b.x, b.y, b.r, 'vein', b.tilt);
    }
  });

  // Boost halo channel where internal chased veins sit (gold is 0 inside a lotus, halo is 1)
  const goldImg = goldCtx.getImageData(0, 0, width, height);
  const heightImg = heightCtx.getImageData(0, 0, width, height);
  const haloImg = haloCtx.getImageData(0, 0, width, height);

  // 4) Paint hand-brushed underglaze cobalt density variation (Channel A) directly into ImageData
  const cobaltImg = cobaltCtx.createImageData(width, height);
  const cData = cobaltImg.data;
  for (let y = 0; y < height; y++) {
    const v = 1 - y / (height - 1); // 0 = bottom foot, 1 = top waist
    // Deeper cobalt pooling near base & waist + gentle potter-wheel concentric bands
    const wheelBand = Math.sin(v * Math.PI * 22) * 0.045 + Math.sin(v * Math.PI * 9) * 0.035;
    const poleDeep = (1 - Math.sin(v * Math.PI)) * 0.22;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const n1 = tileNoise2D(u, v, 8, 5);
      const n2 = tileNoise2D(u, v, 20, 12);
      const val = THREE.MathUtils.clamp(0.46 + (n1 - 0.5) * 0.34 + (n2 - 0.5) * 0.16 + wheelBand + poleDeep, 0, 1);
      const byte = Math.round(val * 255);
      const idx = (y * width + x) * 4;
      cData[idx] = byte;
      cData[idx + 1] = byte;
      cData[idx + 2] = byte;
      cData[idx + 3] = 255;

      // Refine outline mask so it stays crisp around edges & chased internal petal veins (subtract pure solid gold interior)
      const gVal = goldImg.data[idx];
      const hVal = haloImg.data[idx];
      // If halo is active AND gold is low, strong dark kiln outline / chased vein!
      const outlineByte = Math.round(Math.max(0, hVal - gVal * 0.85));
      haloImg.data[idx] = outlineByte;
    }
  }

  const tex = packCanvasesToDataTexture(width, height, goldImg.data, heightImg.data, haloImg.data, cobaltImg.data);
  const bakeMs = Math.round((performance.now() - t0) * 10) / 10;
  cachedPorcelainAtlas = { texture: tex, bakeMs, width, height };
  return cachedPorcelainAtlas;
}

/**
 * Draw a bold, sculptural Chinese auspicious cloud cluster (祥云 / 如意云浮雕) at `(cx, cy)`.
 * Aspect-compensated (`scaleX = 0.64`, `scaleY = 1.36`) for the upper bulb's ~3.1:1 circumference-to-arc ratio
 * so carved ivory clouds appear plump, tall, and billowing with soft recessed sculptural folds (not flat pancakes!).
 */
function drawAuspiciousCloud(
  ivoryCtx: CanvasRenderingContext2D,
  heightCtx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  flipX: 1 | -1,
  tilt: number,
): void {
  // Compensate lathe UV aspect stretch so every cloud lobe is organically rounded in 3D space
  const sx = flipX * scale * 0.64;
  const sy = scale * 1.36;

  // Multi-tiered billowing Chinese ruyi cloud puffs matching item_medicine_gourd.jpg
  const lobes: [number, number, number, number][] = [
    [-22, -16, 28, 22],
    [4, -30, 32, 26],
    [30, -14, 27, 21],
    [-34, 4, 24, 18],
    [-4, 2, 30, 22],
    [28, 8, 26, 19],
    [6, 20, 24, 16],
    [-20, 18, 19, 14],
    [46, 16, 18, 12],
  ];

  const drawBody = (ctx: CanvasRenderingContext2D, expand: number, fillStyle: string) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt);
    ctx.scale(sx, sy);
    ctx.fillStyle = fillStyle;
    ctx.strokeStyle = fillStyle;

    for (const [lx, ly, rx, ry] of lobes) {
      ctx.beginPath();
      ctx.ellipse(lx, ly, Math.max(2, rx + expand), Math.max(2, ry + expand), 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Graceful billowing side cloud scrolls
    ctx.beginPath();
    ctx.moveTo(40, 12);
    ctx.bezierCurveTo(68, 20, 82, 0, 98, 12);
    ctx.bezierCurveTo(82, 28, 58, 28, 30, 20);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(-36, 12);
    ctx.bezierCurveTo(-60, 22, -74, 4, -88, 16);
    ctx.bezierCurveTo(-70, 28, -48, 26, -24, 20);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  };

  // Carved perimeter shadow groove in height map
  drawBody(heightCtx, 4.2, 'rgb(54,54,54)');

  // Plump multi-step domed convex relief so each cloud lobe catches soft museum specular highlights
  drawBody(heightCtx, 0.8, 'rgb(176,176,176)');
  drawBody(heightCtx, -4.2, 'rgb(218,218,218)');
  drawBody(heightCtx, -9.8, 'rgb(248,248,248)');

  // Soft ivory base + brighter raised lobe crests for authentic carved bone/jade dimensionality
  drawBody(ivoryCtx, 0.4, 'rgb(218,218,218)');
  drawBody(ivoryCtx, -4.0, '#ffffff');

  // Sculpted internal cloud spiral folds (muted stone-grey carved grooves — realistic relief, not black ink!)
  const carveInnerSpirals = (ctx: CanvasRenderingContext2D, stroke: string, widthMul: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt);
    ctx.scale(sx, sy);
    ctx.strokeStyle = stroke;
    ctx.lineCap = 'round';

    const spirals: [number, number, number, number][] = [
      [4, -26, 17, 1],
      [-22, -13, 14, -1],
      [29, -11, 14, 1],
      [-5, 4, 15, -1],
      [26, 9, 12, 1],
    ];
    for (const [spX, spY, sr, sdir] of spirals) {
      ctx.beginPath();
      const steps = 24;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const ang = (t * 1.38 * Math.PI * 2 + 0.5) * sdir;
        const r = sr * (1 - t * 0.78);
        const px = spX + Math.cos(ang) * r;
        const py = spY + Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.lineWidth = 3.1 * widthMul;
      ctx.stroke();
    }

    // Soft overlapping lobe contour arcs
    ctx.beginPath();
    ctx.moveTo(32, 16);
    ctx.bezierCurveTo(58, 22, 74, 8, 88, 14);
    ctx.moveTo(-28, 16);
    ctx.bezierCurveTo(-50, 22, -64, 12, -78, 18);
    ctx.lineWidth = 2.6 * widthMul;
    ctx.stroke();

    ctx.restore();
  };

  // Muted carved ivory-shadow folds (not stark black!) + deep sculpted height crevices
  carveInnerSpirals(ivoryCtx, 'rgb(108,108,108)', 1.0);
  carveInnerSpirals(heightCtx, 'rgb(66,66,66)', 1.35);
}

/**
 * Startup-baked procedural `1024×512` dark carved ebony upper-bulb atlas:
 * - Raised ivory-white auspicious clouds with carved inner spiral volutes
 * - Engraved silver-pewter Greek-key / Huiwen (回纹) shoulder band
 * - Lower smoky-pewter carved low-relief cloud scrolls above the waist collar
 */
export function getEbonyCloudInlayAtlas(width = 1024, height = 512): EbonyCloudInlayAtlas {
  if (cachedEbonyAtlas && cachedEbonyAtlas.width === width && cachedEbonyAtlas.height === height) {
    return cachedEbonyAtlas;
  }
  const t0 = performance.now();

  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(new Uint8Array(width * height * 4), width, height);
    fallback.needsUpdate = true;
    cachedEbonyAtlas = { texture: fallback, bakeMs: 0, width, height };
    return cachedEbonyAtlas;
  }

  const [, ivoryCtx] = makeCanvas(width, height);
  const [, heightCtx] = makeCanvas(width, height);
  const [, silverCtx] = makeCanvas(width, height);
  const [, subCarveCtx] = makeCanvas(width, height);

  ivoryCtx.fillStyle = '#000000';
  ivoryCtx.fillRect(0, 0, width, height);
  heightCtx.fillStyle = 'rgb(128,128,128)';
  heightCtx.fillRect(0, 0, width, height);
  silverCtx.fillStyle = '#000000';
  silverCtx.fillRect(0, 0, width, height);
  subCarveCtx.fillStyle = '#000000';
  subCarveCtx.fillRect(0, 0, width, height);

  // 1) Engraved Silver-Pewter Huiwen (回纹 / Greek-Key Meander) Shoulder Collar (top of canvas = v in [0.75, 0.98])
  const drawHuiwenBand = (ctx: CanvasRenderingContext2D, color: string, bgColor: string | null) => {
    const bandTop = Math.round(height * 0.08);
    const bandBot = Math.round(height * 0.22);
    const bandH = bandBot - bandTop;

    if (bgColor) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, bandTop - 10, width, bandH + 22);
    }

    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';

    // Top turned rim ring & double frame borders
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(0, height * 0.04);
    ctx.lineTo(width, height * 0.04);
    ctx.moveTo(0, bandTop);
    ctx.lineTo(width, bandTop);
    ctx.moveTo(0, bandBot);
    ctx.lineTo(width, bandBot);
    ctx.stroke();

    // Fine beaded collar border just under the Huiwen band
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(0, bandBot + 10);
    ctx.lineTo(width, bandBot + 10);
    ctx.stroke();

    // 24 seamless interlocking Huiwen (回纹) square-spiral meander cells
    const cells = 24;
    const cw = width / cells;
    const padX = cw * 0.14;
    const padY = bandH * 0.16;
    ctx.lineWidth = 4.2;

    for (let i = 0; i < cells; i++) {
      const x0 = i * cw + padX;
      const x1 = (i + 1) * cw - padX;
      const y0 = bandTop + padY;
      const y1 = bandBot - padY;
      const xm0 = x0 + (x1 - x0) * 0.28;
      const xm1 = x1 - (x1 - x0) * 0.28;
      const ym0 = y0 + (y1 - y0) * 0.28;
      const ym1 = y1 - (y1 - y0) * 0.28;

      // Classic nested Chinese Huiwen spiral path
      ctx.beginPath();
      ctx.moveTo(x0, y1);
      ctx.lineTo(x0, y0);
      ctx.lineTo(x1, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(xm0, y1);
      ctx.lineTo(xm0, ym0);
      ctx.lineTo(xm1, ym0);
      ctx.lineTo(xm1, ym1);
      ctx.lineTo((xm0 + xm1) * 0.5, ym1);
      ctx.stroke();
    }

    // Restore round caps for clouds
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  };

  drawHuiwenBand(silverCtx, '#ffffff', null);
  drawHuiwenBand(heightCtx, 'rgb(224,224,224)', 'rgb(78,78,78)');

  // 2) Lower Dark Smoky-Pewter Carved Cloud Scrolls (just above brass waist collar, canvas y in [0.74, 0.96])
  const drawSubCarveSwirls = (ctx: CanvasRenderingContext2D, color: string, lineW: number) => {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lineW;
    drawWrapped(width, (ox) => {
      const count = 8;
      for (let i = 0; i < count; i++) {
        const cx = ox + ((i + 0.5) / count) * width;
        const cy = height * (0.83 + (i % 2 === 0 ? -0.025 : 0.03));
        const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
        // Double concentric carved scroll rings (matching the subtle dark carved clouds above the brass collar in reference!)
        for (const rMul of [1.0, 0.62]) {
          ctx.beginPath();
          const steps = 26;
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const ang = (t * 1.55 * Math.PI * 2 + 0.4) * dir;
            const rr = 34 * rMul * (1 - t * 0.72);
            const px = cx + Math.cos(ang) * rr * 1.35;
            const py = cy + Math.sin(ang) * rr * 0.72;
            if (s === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
        // Flowing connecting lower wave scroll
        ctx.beginPath();
        ctx.moveTo(cx - 56, cy + 16);
        ctx.bezierCurveTo(cx - 18, cy + 28, cx + 18, cy - 8, cx + 62, cy + 12);
        ctx.stroke();
      }
    });
  };

  drawSubCarveSwirls(subCarveCtx, '#ffffff', 5.2);
  drawSubCarveSwirls(heightCtx, 'rgb(176,176,176)', 5.6);

  // 3) Main Upper Bulb Hero Reliefs: Bold Tall Sculptural Ivory-White Auspicious Cloud Formations
  const clouds: { x: number; y: number; s: number; flip: 1 | -1; tilt: number }[] = [
    { x: 0.08 * width, y: 0.50 * height, s: 1.52, flip: 1, tilt: -0.14 },
    { x: 0.24 * width, y: 0.60 * height, s: 1.42, flip: -1, tilt: 0.16 },
    { x: 0.41 * width, y: 0.47 * height, s: 1.56, flip: 1, tilt: 0.08 },
    { x: 0.58 * width, y: 0.58 * height, s: 1.46, flip: -1, tilt: -0.12 },
    { x: 0.74 * width, y: 0.48 * height, s: 1.52, flip: 1, tilt: 0.15 },
    { x: 0.90 * width, y: 0.58 * height, s: 1.38, flip: -1, tilt: -0.16 },
    // Secondary drifting upper-shoulder cloud puffs adding layered vertical rhythm
    { x: 0.18 * width, y: 0.37 * height, s: 0.96, flip: 1, tilt: 0.18 },
    { x: 0.52 * width, y: 0.36 * height, s: 0.92, flip: -1, tilt: -0.14 },
    { x: 0.84 * width, y: 0.37 * height, s: 0.90, flip: 1, tilt: 0.12 },
  ];

  drawWrapped(width, (ox) => {
    for (const c of clouds) {
      drawAuspiciousCloud(ivoryCtx, heightCtx, ox + c.x, c.y, c.s, c.flip, c.tilt);
    }
  });

  const ivoryImg = ivoryCtx.getImageData(0, 0, width, height);
  const heightImg = heightCtx.getImageData(0, 0, width, height);
  const silverImg = silverCtx.getImageData(0, 0, width, height);
  const subCarveImg = subCarveCtx.getImageData(0, 0, width, height);

  const tex = packCanvasesToDataTexture(width, height, ivoryImg.data, heightImg.data, silverImg.data, subCarveImg.data);
  const bakeMs = Math.round((performance.now() - t0) * 10) / 10;
  cachedEbonyAtlas = { texture: tex, bakeMs, width, height };
  return cachedEbonyAtlas;
}

export interface PorcelainGlazeGiltParams {
  /** World-space (or asset-local) 3D position node for kiln-crazing & micro-variation. */
  P: V3;
  /** Optional UV node override (defaults to `uv()`). */
  uvNode?: V2;
  /** Contact occlusion factor in [0, 1]. */
  occ: F;
  /** Deep imperial cobalt glaze base color (linear vec3). */
  cobaltDeep: V3;
  /** Powder-cobalt midtone glaze color (linear vec3). */
  cobaltLight: V3;
  /** Raised metallic gold-leaf color (linear vec3). */
  giltGold: V3;
  /** Burnished antique gold crest tint (linear vec3). */
  giltBright: V3;
  /** Dark kiln-fired incised contour halo color (linear vec3). */
  inciseColor: V3;
  /** Scale of the fine ceramic kiln-crazing crackle network (cycles/m). */
  crackleFreq?: number;
  /** Raised gold-leaf relief height in metres. */
  giltReliefMeters?: number;
}

export interface PorcelainGlazeGiltResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  clearcoat: F;
  clearcoatRoughness: F;
  /** Single scalar height (metres) combining gold relief, etched contour, kiln crazing & glaze wave for Q1 `bumpNormal`. */
  height: F;
  giltMask: F;
  crackleMask: F;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Imperial Cobalt Porcelain Glaze + Raised Metallic Gold-Leaf Scrollwork.
 * Composes the startup-baked `1024×512` lotus-scroll atlas with Q1 `VolumeNoiseLUT` micro kiln-crazing crackle
 * (`lutCellEdge`) and hand-thrown ceramic glaze depth, delivering sharp dielectric-clearcoat vs metallic-gold contrast.
 */
export function porcelainGlazeGilt(p: PorcelainGlazeGiltParams): PorcelainGlazeGiltResult {
  const atlas = getPorcelainGiltAtlas();
  const sampleUv = p.uvNode ?? uv();
  const texSample = texture(atlas.texture, sampleUv);

  const giltRaw = texSample.r;
  const reliefRaw = texSample.g;
  const outlineMask = texSample.b;
  const cobaltMod = texSample.a;

  // Crisp metallic gold mask with subtle organic antique wear along micro-peaks
  const wearNoise = lutFbm(p.P.mul(22.0), 3).mul(0.5).add(0.5);
  const giltMask = smoothstep(0.28, 0.68, giltRaw);

  // Organic domain-warped kiln-crazing micro-crackle network (开片) via Q1 VolumeNoiseLUT Worley edges
  const crackleFreq = p.crackleFreq ?? 52.0;
  const crackleLod = lod(crackleFreq);
  const crackleWarpScalar = lutNoise(p.P.mul(16.0)).mul(0.011);
  const crackleEdge = lutCellEdge(p.P.add(vec3(crackleWarpScalar, crackleWarpScalar.negate(), crackleWarpScalar.mul(0.7))).mul(crackleFreq));
  const crackleMask = float(1).sub(smoothstep(0.0, 0.042, crackleEdge)).mul(crackleLod);

  // Hand-brushed sa-lan cobalt glaze tonal depth + subtle pooling + delicate kiln crackle hairline darkening
  const glazeFbm = lutFbm(p.P.mul(9.5), 3).mul(0.5).add(0.5);
  const glazeTone = sat(cobaltMod.mul(0.68).add(glazeFbm.mul(0.32)));
  let porcelainColor = mix(p.cobaltLight, p.cobaltDeep, glazeTone);
  // Subtle mineral crackle tint inside fine crazing hairlines
  porcelainColor = mix(porcelainColor, p.cobaltDeep.mul(0.72), crackleMask.mul(0.14));
  // Dark kiln-fired incised contour halo framing every gold scroll & inner lotus petal vein
  porcelainColor = mix(porcelainColor, p.inciseColor, sat(outlineMask.mul(0.84)));

  // Metallic imperial gold-leaf color with burnished highlight variation & subtle antique crevice warmth
  const goldBrush = lutNoise(p.P.mul(52.0)).mul(0.5).add(0.5);
  const goldColor = mix(p.giltGold, p.giltBright, sat(wearNoise.mul(0.65).add(goldBrush.mul(0.35))));

  let albedo = mix(porcelainColor, goldColor, giltMask);
  // Gentle contact-occlusion grounding near brass waist rim and pedestal base
  albedo = albedo.mul(mix(float(0.72), float(1.0), sat(p.occ)));

  // Sharp physical contrast: glossy ceramic glaze (0.08–0.15) vs brushed metallic gold (0.17–0.28) vs etched groove (0.42)
  const glazeRough = mix(float(0.08), float(0.15), glazeFbm.mul(0.65).add(crackleMask.mul(0.35)));
  const goldRough = mix(float(0.16), float(0.28), float(1).sub(wearNoise).mul(0.6).add(goldBrush.mul(0.4)));
  const roughness = sat(mix(mix(glazeRough, float(0.40), outlineMask.mul(0.72)), goldRough, giltMask));

  // Physical metalness: 0.0 on dielectric porcelain glaze -> 0.90 on raised metallic gold leaf
  const metalness = giltMask.mul(0.90);

  // Overglaze clearcoat: thick glassy ceramic clearcoat (0.94) dips over raised overglaze gold leaf (0.18)
  const clearcoat = mix(float(0.94), float(0.18), giltMask);
  const clearcoatRoughness = sat(mix(float(0.042), float(0.095), crackleMask.mul(0.5).add(glazeFbm.mul(0.2))));

  // Single-height composition (metres) for one Q1 bumpNormal() call
  const reliefMeters = p.giltReliefMeters ?? 0.00055;
  const atlasHeight = reliefRaw.sub(0.5).mul(2.0).mul(reliefMeters);
  const glazeWave = lutFbm(p.P.mul(16.0), 2).mul(0.000038);
  const crackleGroove = crackleMask.mul(-0.000042);
  const goldMicro = goldBrush.sub(0.5).mul(0.000035).mul(giltMask).mul(lod(52));
  const height = atlasHeight.add(glazeWave).add(crackleGroove).add(goldMicro);

  return {
    albedo,
    roughness,
    metalness,
    clearcoat,
    clearcoatRoughness,
    height,
    giltMask,
    crackleMask,
  };
}

export interface EbonyCloudInlayParams {
  /** World-space (or asset-local) 3D position node for fine ebony wood grain & carved ivory pores. */
  P: V3;
  /** Optional UV node override (defaults to `uv()`). */
  uvNode?: V2;
  /** Contact occlusion factor in [0, 1]. */
  occ: F;
  /** Deep carved ebony/walnut wood base color (linear vec3). */
  ebonyBase: V3;
  /** Warm satin ebony highlight tone (linear vec3). */
  ebonyWarm: V3;
  /** Raised carved ivory/bone auspicious cloud color (linear vec3). */
  ivoryColor: V3;
  /** Recessed aged bone/crevice tint inside cloud carvings (linear vec3). */
  ivoryAged: V3;
  /** Engraved antique silver-pewter Huiwen shoulder collar color (linear vec3). */
  silverColor: V3;
  /** Lower smoky-pewter low-relief carved cloud scroll tint (linear vec3). */
  subCarveColor: V3;
  /** Sculptural cloud & fret relief height in metres. */
  reliefMeters?: number;
}

export interface EbonyCloudInlayResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  clearcoat: F;
  clearcoatRoughness: F;
  /** Single scalar height (metres) combining raised ivory clouds, carved inner spirals, Huiwen fretwork & wood grain. */
  height: F;
  ivoryMask: F;
  silverMask: F;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Dark Carved Ebony / Satin Lacquer with Raised Ivory Auspicious Clouds
 * and Engraved Silver-Pewter Huiwen (回纹) Shoulder Collar.
 */
export function ebonyCloudInlay(p: EbonyCloudInlayParams): EbonyCloudInlayResult {
  const atlas = getEbonyCloudInlayAtlas();
  const sampleUv = p.uvNode ?? uv();
  const texSample = texture(atlas.texture, sampleUv);

  const ivoryRaw = texSample.r;
  const reliefRaw = texSample.g;
  const silverRaw = texSample.b;
  const subCarveRaw = texSample.a;

  const ivoryMask = smoothstep(0.24, 0.68, ivoryRaw);
  const silverMask = smoothstep(0.26, 0.66, silverRaw);
  const subCarveMask = smoothstep(0.22, 0.72, subCarveRaw).mul(float(1).sub(ivoryMask));

  // Fine directional carved ebony wood grain (stretched along vertical/circumferential lathe grain via local pos)
  const grainPos = vec3(positionLocal.x.mul(36.0), positionLocal.y.mul(14.0), positionLocal.z.mul(36.0));
  const woodGrain = lutFbm(grainPos, 3).mul(0.5).add(0.5);
  const finePore = lutNoise(p.P.mul(75.0)).mul(0.5).add(0.5).mul(lod(75));

  // Rich satin-lacquered dark ebony wood (NOT dead flat black)
  let baseCol = mix(p.ebonyBase, p.ebonyWarm, sat(woodGrain.mul(0.75).add(0.1)));
  // Lower smoky-pewter carved cloud scrolls right above the brass waist collar
  baseCol = mix(baseCol, p.subCarveColor, subCarveMask.mul(0.72));

  // Carved warm aged ivory-white auspicious clouds with soft internal carved relief shading (not stark black lines)
  const ivoryTone = sat(ivoryRaw.mul(0.65).add(reliefRaw.mul(0.65)).sub(0.28));
  const ivoryCol = mix(p.ivoryAged, p.ivoryColor, sat(ivoryTone.mul(0.85).add(woodGrain.mul(0.15))));
  let albedo = mix(baseCol, ivoryCol, ivoryMask);

  // Engraved antique silver-pewter Huiwen shoulder collar
  const pewterVar = lutFbm(p.P.mul(28.0), 2).mul(0.5).add(0.5);
  const pewterCol = p.silverColor.mul(mix(float(0.86), float(1.14), pewterVar));
  albedo = mix(albedo, pewterCol, silverMask);

  // Darken carved recesses cleanly (inner cloud folds, Huiwen troughs, cloud perimeters)
  const recessMask = smoothstep(0.45, 0.22, reliefRaw);
  albedo = albedo.mul(mix(float(1.0), float(0.48), recessMask.mul(0.82)));
  albedo = albedo.mul(mix(float(0.70), float(1.0), sat(p.occ)));

  // Material roughness contrast: dark matte-satin ebony wood (0.42–0.56), carved bone-ivory clouds (0.42–0.58), pewter (0.26–0.40)
  const ebonyRough = mix(float(0.41), float(0.56), woodGrain.mul(0.7).add(finePore.mul(0.3)));
  const ivoryRough = mix(float(0.40), float(0.58), float(1).sub(ivoryTone).mul(0.65).add(finePore.mul(0.25)));
  const silverRough = mix(float(0.25), float(0.40), pewterVar);
  const roughness = sat(
    mix(mix(ebonyRough, ivoryRough, ivoryMask), silverRough, silverMask).add(recessMask.mul(0.15)),
  );

  // Engraved silver-pewter Huiwen collar carries true metallic response (0.76); ebony & carved ivory remain dielectric (0.0)
  const metalness = silverMask.mul(0.76);

  // Subtle satin lacquer sheen on carved dark ebony (matches reference matte-satin wood, never plastic gloss)
  const clearcoat = mix(mix(float(0.20), float(0.10), ivoryMask), float(0.08), silverMask).mul(
    float(1).sub(recessMask.mul(0.75)),
  );
  const clearcoatRoughness = sat(mix(float(0.30), float(0.44), woodGrain));

  // Single-height composition (metres) for one Q1 bumpNormal() call
  const reliefMeters = p.reliefMeters ?? 0.00085;
  const atlasHeight = reliefRaw.sub(0.5).mul(2.0).mul(reliefMeters);
  const woodMicro = woodGrain.sub(0.5).mul(0.00009).mul(float(1).sub(ivoryMask)).mul(float(1).sub(silverMask));
  const ivoryPore = finePore.sub(0.5).mul(0.00004).mul(ivoryMask);
  const height = atlasHeight.add(woodMicro).add(ivoryPore);

  return {
    albedo,
    roughness,
    metalness,
    clearcoat,
    clearcoatRoughness,
    height,
    ivoryMask,
    silverMask,
  };
}

/** Pre-warm both startup-baked procedural porcelain & ebony atlases and return combined bake time in ms. */
export function prewarmPorcelainGiltAtlases(): { porcelainBakeMs: number; ebonyBakeMs: number; totalMs: number } {
  const p = getPorcelainGiltAtlas();
  const e = getEbonyCloudInlayAtlas();
  return {
    porcelainBakeMs: p.bakeMs,
    ebonyBakeMs: e.bakeMs,
    totalMs: Math.round((p.bakeMs + e.bakeMs) * 10) / 10,
  };
}
