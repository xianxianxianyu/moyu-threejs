import * as THREE from 'three';

/**
 * Zero-network procedural Canvas2D & DataTexture generator for Scene 018
 * (JR Koenji Station — Active Golden-Hour Chuo Line Platform, Photoreal Track).
 *
 * Includes 512x512 alpha-cutout Japanese Zelkova botanical leaf cards (`zelkovaFoliageSprigTex`),
 * crisp JR East station signage, cylindrical-shaded vending beverage racks, and weathered Tokyo
 * commercial building signage & multi-pane window grids.
 */

export interface KoenjiSignageTextureBundle {
  readonly zelkovaFoliageSprigTex: THREE.Texture;
  readonly hangingKoenjiSignTex: THREE.Texture;
  readonly columnVerticalSignTex: THREE.Texture;
  readonly hazardChevronTex: THREE.Texture;
  readonly ledDepartureTex: THREE.Texture;
  readonly ledTrack3Tex: THREE.Texture;
  readonly vendingCansWarmTex: THREE.Texture;
  readonly vendingCansCoolTex: THREE.Texture;
  readonly koenjiCoffeePosterTex: THREE.Texture;
  readonly recycleStickerTex: THREE.Texture;
  readonly screenDoorCabinetTex: THREE.Texture;
  readonly screenDoorStripeTex: THREE.Texture;
  readonly boardingMarkerTex: THREE.Texture;
  readonly karaokeSignTex: THREE.Texture;
  readonly dentalClinicSignTex: THREE.Texture;
  readonly junjoArchSignTex: THREE.Texture;
  readonly verticalClinicSignTex: THREE.Texture;
  readonly tokyoWindowGridTex: THREE.Texture;
  readonly track4PlacardTex: THREE.Texture;
}

let cachedBundle: KoenjiSignageTextureBundle | null = null;

function makeFallbackDataTex(r: number, g: number, b: number, name: string): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat);
  tex.name = name;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createCanvasTex(
  width: number,
  height: number,
  name: string,
  fallbackRgb: readonly [number, number, number],
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeat = false,
): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeFallbackDataTex(fallbackRgb[0], fallbackRgb[1], fallbackRgb[2], name);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return makeFallbackDataTex(fallbackRgb[0], fallbackRgb[1], fallbackRgb[2], name);
  }
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.name = name;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  } else {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawJcBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  num: string,
): void {
  ctx.save();
  drawRoundedRect(ctx, x, y, size, size, size * 0.16);
  ctx.fillStyle = '#d9541e';
  ctx.fill();
  drawRoundedRect(ctx, x + size * 0.11, y + size * 0.11, size * 0.78, size * 0.78, size * 0.1);
  ctx.fillStyle = '#e3ded2';
  ctx.fill();
  ctx.fillStyle = '#202327';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(size * 0.27)}px "Hiragino Sans", "Noto Sans JP", sans-serif`;
  ctx.fillText('JC', x + size * 0.5, y + size * 0.34);
  ctx.font = `800 ${Math.round(size * 0.36)}px "Hiragino Sans", "Noto Sans JP", sans-serif`;
  ctx.fillText(num, x + size * 0.5, y + size * 0.68);
  ctx.restore();
}

/**
 * 512x512 RGBA8 Alpha-Cutout Photoreal Japanese Zelkova (`欅`) Botanical Leaf Map:
 * - Crisp serrated acuminate leaf silhouette (`alphaTest: 0.45`) aligned to our 6-vertex 3D leaf blade
 * - Deep olive-forest basal shadow (`#263c1a`) transitioning to rich chlorophyll emerald (`#3f6327`)
 *   and sunlit warm golden-green upper margins (`#7c9434`) + central midrib & 8 pairs of lateral veins.
 */
function buildZelkovaFoliageSprigTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeFallbackDataTex(64, 96, 42, 'koenji/zelkova-foliage-512');
  }
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return makeFallbackDataTex(64, 96, 42, 'koenji/zelkova-foliage-512');
  }

  // Clear to transparent alpha = 0 for crisp serrated alphaTest cutout!
  ctx.clearRect(0, 0, size, size);

  // Build serrated Zelkova leaf contour (v = 0 at canvas bottom -> y = size * (1 - v))
  const steps = 64;
  ctx.beginPath();
  for (let side = 0; side < 2; side++) {
    const dir = side === 0 ? 1 : -1;
    for (let i = 0; i <= steps; i++) {
      const idx = side === 0 ? i : steps - i;
      const t = idx / steps; // 0 = base (v=0.02), 1 = apex tip (v=0.98)
      const v = 0.02 + t * 0.96;
      // Ovate-acuminate width envelope + 11 crisp Zelkova marginal serration teeth
      const env = Math.sin(Math.pow(t, 0.76) * Math.PI) * (1.0 - 0.22 * t * t);
      const tooth = t > 0.08 && t < 0.94 ? Math.pow(Math.abs(Math.sin(t * 11 * Math.PI)), 0.65) * 0.048 : 0;
      const halfU = Math.min(0.46, env * 0.43 + tooth);
      const px = (0.5 + dir * halfU) * size;
      const py = (1 - v) * size;
      if (side === 0 && i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
  }
  ctx.closePath();

  ctx.save();
  ctx.clip();

  // Base longitudinal leaf gradient: deep olive petiole base -> lush emerald -> warm golden-green sunlit tip
  const grad = ctx.createLinearGradient(0, size, 0, 0);
  grad.addColorStop(0.0, '#273c1b');
  grad.addColorStop(0.38, '#3b5e25');
  grad.addColorStop(0.74, '#567a2d');
  grad.addColorStop(1.0, '#849a38');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Bilateral golden rim-light & deeper center-rib trough shading
  const sideGrad = ctx.createLinearGradient(0, 0, size, 0);
  sideGrad.addColorStop(0.0, 'rgba(164, 184, 72, 0.26)');
  sideGrad.addColorStop(0.46, 'rgba(26, 42, 18, 0.16)');
  sideGrad.addColorStop(0.54, 'rgba(26, 42, 18, 0.16)');
  sideGrad.addColorStop(1.0, 'rgba(172, 190, 76, 0.28)');
  ctx.fillStyle = sideGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle organic chlorophyll mottling patches
  for (let p = 0; p < 28; p++) {
    const u = ((p * 73 + 19) % 100) / 100;
    const v = ((p * 41 + 11) % 100) / 100;
    const rad = 18 + (p % 5) * 11;
    ctx.fillStyle = p % 2 === 0 ? 'rgba(138, 162, 56, 0.14)' : 'rgba(28, 46, 20, 0.14)';
    ctx.beginPath();
    ctx.arc(u * size, v * size, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Central translucent golden-green midrib vein
  ctx.strokeStyle = 'rgba(154, 176, 74, 0.62)';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.98);
  ctx.lineTo(size * 0.5, size * 0.04);
  ctx.stroke();

  // 8 pairs of pinnate arcuate lateral leaf veins curving into marginal teeth
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = 'rgba(146, 170, 68, 0.48)';
  for (let k = 1; k <= 8; k++) {
    const yStart = size * (0.92 - k * 0.095);
    const yEnd = yStart - size * 0.11;
    const span = size * (0.38 * Math.sin((k / 9.5) * Math.PI));
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(size * 0.5, yStart);
      ctx.quadraticCurveTo(size * 0.5 + sgn * span * 0.55, yStart - size * 0.03, size * 0.5 + sgn * span, yEnd);
      ctx.stroke();
    }
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.name = 'koenji/zelkova-foliage-512';
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function getKoenjiSignageTextures(): KoenjiSignageTextureBundle {
  if (cachedBundle) return cachedBundle;

  const JP_FONT = '"Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic", "Meiryo", sans-serif';
  const zelkovaFoliageSprigTex = buildZelkovaFoliageSprigTexture();

  // 1. Overhead Hanging JR East Koenji Station Sign (`JC 07 高円寺 / こうえんじ / Kōenji`)
  const hangingKoenjiSignTex = createCanvasTex(
    1024,
    384,
    'koenji/hanging-sign',
    [216, 212, 203],
    (ctx, w, h) => {
      // Crisp warm backlit acrylic diffuser face (~218 sRGB, inside [35, 235])
      ctx.fillStyle = '#ddd8cd';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = '#686d73';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, w - 10, h - 10);

      // JR East signature green horizontal band with Chuo Rapid orange center tab
      const bandY = Math.round(h * 0.58);
      const bandH = Math.round(h * 0.148);
      ctx.fillStyle = '#298e46';
      ctx.fillRect(10, bandY, w - 20, bandH);

      // Left directional chevron cutout toward Nakano
      ctx.fillStyle = '#ddd8cd';
      ctx.beginPath();
      ctx.moveTo(22, bandY + bandH * 0.5);
      ctx.lineTo(54, bandY + 6);
      ctx.lineTo(54, bandY + bandH - 6);
      ctx.closePath();
      ctx.fill();

      // Center Chuo Rapid vermilion-orange tab
      ctx.fillStyle = '#de541e';
      ctx.fillRect(w * 0.465, bandY, w * 0.07, bandH);

      drawJcBadge(ctx, 265, 38, 96, '07');
      ctx.fillStyle = '#1f2226';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `700 112px ${JP_FONT}`;
      ctx.fillText('高 円 寺', 385, 95);

      ctx.font = `600 33px ${JP_FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('こうえんじ', w * 0.53, 184);

      ctx.font = `500 22px ${JP_FONT}`;
      ctx.fillStyle = '#4a4e53';
      ctx.fillText('杉並区', w * 0.8, 176);

      // Bottom station sequence: JC 06 なかの Nakano | Kōenji | あさがや Asagaya JC 08
      drawJcBadge(ctx, 34, bandY + bandH + 15, 64, '06');
      ctx.fillStyle = '#22252a';
      ctx.textAlign = 'left';
      ctx.font = `700 35px ${JP_FONT}`;
      ctx.fillText('なかの', 112, bandY + bandH + 34);
      ctx.font = `500 24px ${JP_FONT}`;
      ctx.fillStyle = '#45494e';
      ctx.fillText('Nakano', 112, bandY + bandH + 68);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#202328';
      ctx.font = `700 42px ${JP_FONT}`;
      ctx.fillText('Kōenji', w * 0.5, bandY + bandH + 50);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#22252a';
      ctx.font = `700 33px ${JP_FONT}`;
      ctx.fillText('あさがや', w - 108, bandY + bandH + 34);
      ctx.font = `500 23px ${JP_FONT}`;
      ctx.fillStyle = '#45494e';
      ctx.fillText('Asagaya', w - 108, bandY + bandH + 68);
      drawJcBadge(ctx, w - 96, bandY + bandH + 15, 64, '08');
    },
  );

  // 2. Column Vertical Station Sign (`JC 07 こうえんじ / 高円寺 Kōenji`)
  const columnVerticalSignTex = createCanvasTex(
    256,
    1024,
    'koenji/column-vertical-sign',
    [210, 206, 196],
    (ctx, w, h) => {
      ctx.fillStyle = '#dad5c9';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#da5520';
      ctx.fillRect(10, 10, w - 20, 48);

      ctx.fillStyle = '#31904b';
      ctx.fillRect(10, h - 165, w - 20, 155);

      ctx.strokeStyle = '#4c525b';
      ctx.lineWidth = 12;
      ctx.strokeRect(6, 6, w - 12, h - 12);

      drawJcBadge(ctx, (w - 132) * 0.5, 82, 132, '07');

      const chars = ['こ', 'う', 'え', 'ん', 'じ'];
      ctx.fillStyle = '#3a3f47';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 94px ${JP_FONT}`;
      chars.forEach((ch, i) => {
        ctx.fillText(ch, w * 0.5, 295 + i * 112);
      });

      ctx.fillStyle = '#e8e4db';
      ctx.font = `700 50px ${JP_FONT}`;
      ctx.fillText('高円寺', w * 0.5, h - 110);
      ctx.font = `600 34px ${JP_FONT}`;
      ctx.fillText('Kōenji', w * 0.5, h - 52);
    },
  );

  // 3. Column Top Red/White Diagonal Safety Hazard Stripe
  const hazardChevronTex = createCanvasTex(
    256,
    256,
    'koenji/hazard-chevron',
    [192, 140, 128],
    (ctx, w, h) => {
      ctx.fillStyle = '#d5d0c4';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#b23427';
      const stripeW = 44;
      for (let offset = -h; offset < w + h; offset += stripeW * 2) {
        ctx.beginPath();
        ctx.moveTo(offset, h);
        ctx.lineTo(offset + stripeW, h);
        ctx.lineTo(offset + stripeW + h, 0);
        ctx.lineTo(offset + h, 0);
        ctx.closePath();
        ctx.fill();
      }
    },
    true,
  );

  // 4. Overhead LED Departure Board (`17:26 高尾 12両 / 17:32 青梅 12両`)
  const ledDepartureTex = createCanvasTex(
    1024,
    256,
    'koenji/led-departure-4',
    [48, 48, 46],
    (ctx, w, h) => {
      ctx.fillStyle = '#222428';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#30343a';
      ctx.fillRect(14, 12, w - 28, 46);
      ctx.fillStyle = '#e06024';
      ctx.fillRect(14, 12, 54, 46);
      ctx.fillStyle = '#f2eee6';
      ctx.font = `800 30px ${JP_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('4', 41, 36);

      ctx.textAlign = 'left';
      ctx.font = `700 24px ${JP_FONT}`;
      ctx.fillStyle = '#dedad0';
      ctx.fillText('中央線（快速） 中野・八王子・高尾 方面', 84, 36);

      ctx.fillStyle = '#121412';
      ctx.fillRect(18, 66, w - 36, h - 82);

      ctx.fillStyle = '#ea5b1c';
      ctx.fillRect(32, 80, 118, 56);
      ctx.fillStyle = '#181410';
      ctx.textAlign = 'center';
      ctx.font = `900 36px ${JP_FONT}`;
      ctx.fillText('快 速', 91, 109);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffa02e';
      ctx.font = `800 46px monospace`;
      ctx.fillText('17:26', 176, 110);

      ctx.fillStyle = '#ffb53a';
      ctx.font = `800 44px ${JP_FONT}`;
      ctx.fillText('高   尾', 385, 109);

      ctx.fillStyle = '#4ce86a';
      ctx.font = `800 40px ${JP_FONT}`;
      ctx.fillText('12両', 835, 109);

      ctx.fillStyle = '#2a8fe8';
      ctx.fillRect(32, 152, 118, 56);
      ctx.fillStyle = '#f5f7fa';
      ctx.textAlign = 'center';
      ctx.font = `900 36px ${JP_FONT}`;
      ctx.fillText('特 快', 91, 181);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffa02e';
      ctx.font = `800 46px monospace`;
      ctx.fillText('17:32', 176, 182);

      ctx.fillStyle = '#ffb53a';
      ctx.font = `800 44px ${JP_FONT}`;
      ctx.fillText('青   梅', 385, 181);

      ctx.fillStyle = '#4ce86a';
      ctx.font = `800 40px ${JP_FONT}`;
      ctx.fillText('12両', 835, 181);
    },
  );

  // 5. Track 3 LED Departure Board
  const ledTrack3Tex = createCanvasTex(
    512,
    192,
    'koenji/led-departure-3',
    [48, 48, 46],
    (ctx, w, h) => {
      ctx.fillStyle = '#24272b';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#131513';
      ctx.fillRect(12, 42, w - 24, h - 54);
      ctx.fillStyle = '#e06024';
      ctx.fillRect(12, 8, 36, 28);
      ctx.fillStyle = '#f0ede6';
      ctx.font = `700 20px ${JP_FONT}`;
      ctx.fillText('3', 24, 29);
      ctx.fillText('中央線 新宿・東京方面', 60, 28);
      ctx.fillStyle = '#ff9e2c';
      ctx.font = `800 32px ${JP_FONT}`;
      ctx.fillText('快速 17:25  東 京', 24, 84);
      ctx.fillText('快速 17:30  東 京', 24, 134);
      ctx.fillStyle = '#4be868';
      ctx.fillText('12両', 392, 84);
      ctx.fillText('12両', 392, 134);
    },
  );

  // 6. High-Detail Illuminated Vending Machine Beverage Shelf Rack (768x1536, cylindrical bottle/can shading!)
  const buildVendingFront = (name: string, trimColor: string): THREE.Texture =>
    createCanvasTex(768, 1536, name, [202, 200, 194], (ctx, w, h) => {
      ctx.fillStyle = '#d7d3c8';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = trimColor;
      ctx.fillRect(0, 0, 30, h);
      ctx.fillRect(w - 30, 0, 30, h);

      // Bright LED-backlit interior beverage display bay
      const bayX = 48;
      const bayY = 56;
      const bayW = w - 96;
      const bayH = 830;
      const bayGrad = ctx.createLinearGradient(0, bayY, 0, bayY + bayH);
      bayGrad.addColorStop(0, '#f4f2ea');
      bayGrad.addColorStop(0.5, '#eae7dd');
      bayGrad.addColorStop(1, '#dedad0');
      ctx.fillStyle = bayGrad;
      ctx.fillRect(bayX, bayY, bayW, bayH);

      ctx.strokeStyle = '#5a5f66';
      ctx.lineWidth = 10;
      ctx.strokeRect(bayX, bayY, bayW, bayH);

      const drinkSpecs = [
        { body: '#c82820', cap: '#e6352b', label: '#f5efe6', tag: 'お茶', hot: false },
        { body: '#28863c', cap: '#2ea446', label: '#e9f4dc', tag: '緑茶', hot: false },
        { body: '#47a24e', cap: '#388e3e', label: '#f4f6ea', tag: '抹茶', hot: false },
        { body: '#1f74c8', cap: '#52b2f2', label: '#eef6ff', tag: '水', hot: false },
        { body: '#3ca4e4', cap: '#ffffff', label: '#1d5da8', tag: 'SPORT', hot: false },
        { body: '#df781e', cap: '#e65a18', label: '#fff4e4', tag: '果汁', hot: false },
        { body: '#d8b024', cap: '#c49618', label: '#382a18', tag: '檸檬', hot: false },
        { body: '#231e1c', cap: '#c89a38', label: '#c89a38', tag: 'BLACK', hot: true },
        { body: '#6e4226', cap: '#382216', label: '#f0e4d2', tag: '珈琲', hot: true },
        { body: '#b8324f', cap: '#d94866', label: '#fff0f4', tag: '紅茶', hot: true },
        { body: '#8c6238', cap: '#d4b07a', label: '#fff6e8', tag: 'LATTE', hot: true },
      ];

      for (let row = 0; row < 3; row++) {
        const sy = bayY + 26 + row * 268;
        // Top shelf LED strip glow
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(bayX + 10, sy - 14, bayW - 20, 8);

        // Metallic shelf bar + hot/cold price rail
        ctx.fillStyle = '#2d3238';
        ctx.fillRect(bayX + 8, sy + 186, bayW - 16, 46);

        for (let col = 0; col < 11; col++) {
          const d = drinkSpecs[(row * 4 + col) % drinkSpecs.length];
          const cx = bayX + 18 + col * 58;
          const isBottle = row < 2 && col % 3 !== 2;

          if (isBottle) {
            // Contoured PET bottle with neck, cap & cylindrical specular highlight
            ctx.fillStyle = d.cap;
            ctx.fillRect(cx + 14, sy + 14, 18, 14);
            ctx.fillStyle = d.body;
            ctx.beginPath();
            ctx.moveTo(cx + 14, sy + 28);
            ctx.lineTo(cx + 32, sy + 28);
            ctx.lineTo(cx + 42, sy + 56);
            ctx.lineTo(cx + 42, sy + 180);
            ctx.lineTo(cx + 4, sy + 180);
            ctx.lineTo(cx + 4, sy + 56);
            ctx.closePath();
            ctx.fill();
          } else {
            // Brushed-top Japanese steel coffee/soda can
            ctx.fillStyle = '#d8dce0';
            ctx.fillRect(cx + 5, sy + 42, 36, 9);
            ctx.fillStyle = d.body;
            ctx.fillRect(cx + 4, sy + 50, 38, 130);
          }

          // Label band + Kanji/text
          ctx.fillStyle = d.label;
          ctx.fillRect(cx + 6, sy + 82, 34, 52);
          ctx.fillStyle = d.body === '#231e1c' ? '#1e1c1a' : '#24282e';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `800 13px ${JP_FONT}`;
          ctx.fillText(d.tag, cx + 23, sy + 108);

          // Cylindrical left-side white specular gleam + right-side shadow depth
          ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
          ctx.fillRect(cx + 9, sy + 54, 7, 122);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
          ctx.fillRect(cx + 34, sy + 54, 6, 122);

          // Hot (red/orange) vs Cold (blue) price tag & glowing pill button
          ctx.fillStyle = d.hot ? '#d94b24' : '#1e78c8';
          ctx.fillRect(cx + 5, sy + 190, 36, 16);
          ctx.fillStyle = '#f5f5f0';
          ctx.font = `700 11px monospace`;
          ctx.fillText(row === 2 ? '¥130' : '¥160', cx + 23, sy + 199);

          ctx.fillStyle = d.hot ? '#ffaa48' : '#70dcff';
          drawRoundedRect(ctx, cx + 8, sy + 210, 30, 16, 6);
          ctx.fill();
        }
      }

      // Middle IC Suica payment & coin/bill console
      ctx.fillStyle = '#2d323a';
      ctx.fillRect(bayX, 916, bayW, 210);
      ctx.fillStyle = '#2379b8';
      ctx.fillRect(bayX + 26, 942, 235, 154);
      ctx.fillStyle = '#e6eef6';
      ctx.textAlign = 'left';
      ctx.font = `800 34px ${JP_FONT}`;
      ctx.fillText('IC / Suica', bayX + 52, 1022);

      ctx.fillStyle = '#6ce86a';
      ctx.fillRect(bayX + 310, 958, 130, 56);
      ctx.fillStyle = '#182418';
      ctx.font = `800 28px monospace`;
      ctx.fillText('0000', bayX + 336, 990);

      // Lower recessed dark delivery hopper
      ctx.fillStyle = '#24282e';
      ctx.fillRect(bayX + 16, 1170, bayW - 32, 260);
      ctx.strokeStyle = '#848b94';
      ctx.lineWidth = 8;
      ctx.strokeRect(bayX + 38, 1198, bayW - 76, 198);
    });

  const vendingCansWarmTex = buildVendingFront('koenji/vending-warm', '#d2cec2');
  const vendingCansCoolTex = buildVendingFront('koenji/vending-cool', '#2972b6');

  // 7. Vending Machine Side Poster (`珈琲 BLACK / 一息、いこう。 / KŌENJI COFFEE`)
  const koenjiCoffeePosterTex = createCanvasTex(
    512,
    768,
    'koenji/coffee-poster',
    [125, 48, 42],
    (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#a42a25');
      grad.addColorStop(0.65, '#6c1c1b');
      grad.addColorStop(1, '#361416');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = '#d6d1c6';
      ctx.lineWidth = 26;
      ctx.strokeRect(13, 13, w - 26, h - 26);

      ctx.save();
      ctx.translate(w * 0.58, h * 0.48);
      ctx.rotate(0.18);
      drawRoundedRect(ctx, -92, -155, 184, 310, 20);
      ctx.fillStyle = '#1e2025';
      ctx.fill();
      ctx.fillStyle = '#cc9f3e';
      ctx.fillRect(-90, -148, 180, 24);
      ctx.fillRect(-90, 122, 180, 20);

      ctx.fillStyle = '#e2dcd0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 42px ${JP_FONT}`;
      ctx.fillText('珈 琲', 0, -52);
      ctx.font = `900 44px sans-serif`;
      ctx.fillText('BLACK', 0, 14);
      ctx.fillStyle = '#cc9f3e';
      ctx.font = `700 28px ${JP_FONT}`;
      ctx.fillText('無 糖', 0, 74);
      ctx.restore();

      const tag = ['一', '息', '、', 'い', 'こ', 'う', '。'];
      ctx.fillStyle = '#e8e2d8';
      ctx.textAlign = 'center';
      ctx.font = `600 34px ${JP_FONT}`;
      tag.forEach((ch, idx) => {
        ctx.fillText(ch, 96, 150 + idx * 54);
      });

      ctx.fillStyle = '#26181a';
      ctx.fillRect(26, h - 118, w - 52, 82);
      ctx.fillStyle = '#e4ded4';
      ctx.font = `700 34px sans-serif`;
      ctx.fillText('KŌENJI COFFEE', w * 0.5, h - 76);
    },
  );

  // 8. Recycling Bin Front Panel (`リサイクル` green emblem on dark bronze-charcoal steel)
  const recycleStickerTex = createCanvasTex(
    512,
    768,
    'koenji/recycle-bin',
    [70, 66, 61],
    (ctx, w, h) => {
      ctx.fillStyle = '#47433e';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = '#3c3935';
      ctx.lineWidth = 10;
      ctx.strokeRect(18, 20, w - 36, h - 40);
      ctx.fillStyle = '#56514b';
      ctx.fillRect(14, 150, w - 28, 12);

      const sx = w * 0.3;
      const sy = 205;
      const sw = w * 0.4;
      const sh = 245;
      drawRoundedRect(ctx, sx, sy, sw, sh, 12);
      ctx.fillStyle = '#dedcd4';
      ctx.fill();
      drawRoundedRect(ctx, sx + 8, sy + 8, sw - 16, sh - 16, 8);
      ctx.fillStyle = '#24683a';
      ctx.fill();

      ctx.fillStyle = '#e8e6de';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 29px ${JP_FONT}`;
      ctx.fillText('リサイクル', w * 0.5, sy + 44);

      ctx.strokeStyle = '#e8e6de';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(w * 0.5, sy + 126, 42, 0.2, Math.PI * 1.85);
      ctx.stroke();

      ctx.font = `600 20px ${JP_FONT}`;
      ctx.fillText('びん・かん・PET', w * 0.5, sy + 205);
    },
  );

  // 9. Right-Side Automatic Platform Screen Door Lower Cabinet Texture
  const screenDoorCabinetTex = createCanvasTex(
    1024,
    512,
    'koenji/psd-cabinet',
    [194, 188, 176],
    (ctx, w, h) => {
      ctx.fillStyle = '#c5bfb1';
      ctx.fillRect(0, 0, w, h);

      const grd = ctx.createLinearGradient(0, 0, 0, h);
      grd.addColorStop(0, 'rgba(218,213,202,0.2)');
      grd.addColorStop(0.68, 'rgba(182,176,164,0.0)');
      grd.addColorStop(1, 'rgba(126,120,108,0.32)');
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = '#8d877a';
      ctx.lineWidth = 6;
      ctx.strokeRect(185, 136, 560, h - 164);
      ctx.beginPath();
      ctx.moveTo(465, 136);
      ctx.lineTo(465, h - 28);
      ctx.stroke();

      ctx.fillStyle = '#898377';
      for (let i = 0; i < 6; i++) {
        ctx.fillRect(w * 0.81, h - 125 + i * 13, 84, 6);
      }
    },
  );

  // 9b. Chuo Vermilion Screen-Door Upper Stripe
  const screenDoorStripeTex = createCanvasTex(
    1024,
    128,
    'koenji/psd-chuo-stripe',
    [186, 64, 42],
    (ctx, w, h) => {
      ctx.fillStyle = '#c83b24';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#dcd7cc';
      ctx.fillRect(0, 0, w, 10);
      ctx.fillRect(0, h - 10, w, 10);

      ctx.fillStyle = '#e0dbd0';
      ctx.fillRect(36, 18, 142, h - 36);
      ctx.fillStyle = '#232528';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 30px ${JP_FONT}`;
      ctx.fillText('5号車 4番', 107, h * 0.5);

      ctx.fillStyle = '#e0b836';
      ctx.fillRect(w * 0.33, 18, w * 0.34, h - 36);
      ctx.fillStyle = '#23211d';
      ctx.font = `700 26px ${JP_FONT}`;
      ctx.fillText('▲ ホームドアにご注意ください', w * 0.5, h * 0.5);

      ctx.fillStyle = '#e0dbd0';
      ctx.fillRect(w * 0.83, 16, 84, h - 32);
      ctx.strokeStyle = '#b62820';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(w * 0.83 + 42, h * 0.5, 28, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(w * 0.83 + 22, h * 0.5 - 20);
      ctx.lineTo(w * 0.83 + 62, h * 0.5 + 20);
      ctx.stroke();
    },
  );

  // 10. Platform Boarding Floor Decal
  const boardingMarkerTex = createCanvasTex(
    256,
    256,
    'koenji/boarding-marker',
    [168, 86, 74],
    (ctx, w, h) => {
      ctx.fillStyle = '#88847c';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#c43e28';
      ctx.fillRect(24, 24, w - 48, h - 84);
      ctx.fillStyle = '#e6e1d6';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 32px ${JP_FONT}`;
      ctx.fillText('中央線快速', w * 0.5, 68);
      ctx.font = `900 44px ${JP_FONT}`;
      ctx.fillText('4ドア', w * 0.5, 126);
      ctx.fillStyle = '#dedad0';
      ctx.fillRect(24, h - 44, w - 48, 22);
    },
  );

  // 11. Tokyo Backdrop Sign 1: `カラオケ 24時間 / 歌のひろば` (Weathered vermilion billboard)
  const karaokeSignTex = createCanvasTex(
    512,
    256,
    'koenji/karaoke-billboard',
    [194, 88, 56],
    (ctx, w, h) => {
      ctx.fillStyle = '#c84b2c';
      ctx.fillRect(0, 0, w, h);
      // Subtle weathered rain streak patina
      const wGrd = ctx.createLinearGradient(0, 0, 0, h);
      wGrd.addColorStop(0, 'rgba(40,20,10,0.18)');
      wGrd.addColorStop(0.3, 'rgba(255,235,210,0.08)');
      wGrd.addColorStop(1, 'rgba(35,18,12,0.22)');
      ctx.fillStyle = wGrd;
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = '#dfd6c7';
      ctx.lineWidth = 12;
      ctx.strokeRect(6, 6, w - 12, h - 12);

      ctx.fillStyle = '#dfd9cc';
      ctx.fillRect(w - 150, 26, 124, 92);
      ctx.fillStyle = '#b93b22';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 34px ${JP_FONT}`;
      ctx.fillText('24時間', w - 88, 72);

      ctx.fillStyle = '#efe9dc';
      ctx.textAlign = 'left';
      ctx.font = `900 78px ${JP_FONT}`;
      ctx.fillText('カラオケ', 28, 98);

      ctx.textAlign = 'center';
      ctx.font = `700 36px ${JP_FONT}`;
      ctx.fillText('歌 の ひ ろ ば', w * 0.45, 198);
    },
  );

  // 12. Tokyo Backdrop Sign 2: `+ 高円寺歯科`
  const dentalClinicSignTex = createCanvasTex(
    512,
    256,
    'koenji/dental-sign',
    [206, 204, 198],
    (ctx, w, h) => {
      ctx.fillStyle = '#d7d4cb';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#3b6ca8';
      ctx.lineWidth = 12;
      ctx.strokeRect(6, 6, w - 12, h - 12);

      ctx.fillStyle = '#2d66a8';
      ctx.fillRect(58, 64, 34, 128);
      ctx.fillRect(26, 96, 98, 64);

      ctx.fillStyle = '#283648';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `800 68px ${JP_FONT}`;
      ctx.fillText('高円寺歯科', 146, 118);
      ctx.font = `600 28px ${JP_FONT}`;
      ctx.fillStyle = '#3b6ca8';
      ctx.fillText('KOENJI DENTAL CLINIC', 152, 194);
    },
  );

  // 13. Tokyo Backdrop Sign 3: `高円寺 純情商店街`
  const junjoArchSignTex = createCanvasTex(
    512,
    256,
    'koenji/junjo-shotengai',
    [198, 192, 182],
    (ctx, w, h) => {
      ctx.fillStyle = '#d4cfc4';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#c65a32';
      ctx.lineWidth = 22;
      ctx.strokeRect(11, 11, w - 22, h - 22);
      ctx.fillStyle = '#2c343c';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 38px ${JP_FONT}`;
      ctx.fillText('高 円 寺', w * 0.5, 76);
      ctx.font = `900 66px ${JP_FONT}`;
      ctx.fillText('純情商店街', w * 0.5, 162);
    },
  );

  // 14. Vertical Projecting Street Signboard (`高円寺歯科`, seen on building corner in hero-01 & ref-03!)
  const verticalClinicSignTex = createCanvasTex(
    192,
    768,
    'koenji/vertical-clinic-sign',
    [204, 202, 196],
    (ctx, w, h) => {
      ctx.fillStyle = '#d8d4ca';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#2e64a6';
      ctx.fillRect(8, 8, w - 16, 108);
      ctx.strokeStyle = '#395a84';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, w - 10, h - 10);

      ctx.fillStyle = '#eae6dc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 34px ${JP_FONT}`;
      ctx.fillText('歯 科', w * 0.5, 64);

      const vChars = ['高', '円', '寺', '歯', '科'];
      ctx.fillStyle = '#28384c';
      ctx.font = `800 78px ${JP_FONT}`;
      vChars.forEach((ch, idx) => {
        ctx.fillText(ch, w * 0.5, 195 + idx * 116);
      });
    },
  );

  // 15. Multi-Pane Golden-Hour Reflective Tokyo Commercial Window Grid (for rich `oblique_45` & `hero` buildings!)
  const tokyoWindowGridTex = createCanvasTex(
    512,
    256,
    'koenji/tokyo-window-grid',
    [168, 138, 92],
    (ctx, w, h) => {
      // Dark bronze-anodized curtain-wall / sash frame
      ctx.fillStyle = '#48443e';
      ctx.fillRect(0, 0, w, h);

      const cols = 6;
      const pad = 7;
      const paneW = (w - pad * (cols + 1)) / cols;
      const paneH = h - pad * 3 - 26;

      for (let c = 0; c < cols; c++) {
        const px = pad + c * (paneW + pad);
        const py = pad;
        const g = ctx.createLinearGradient(px, py, px + paneW, py + paneH);
        const warmVar = (c * 37) % 3 === 0 ? 1.06 : (c * 37) % 3 === 1 ? 0.88 : 0.96;
        g.addColorStop(0, `rgb(${Math.round(212 * warmVar)}, ${Math.round(176 * warmVar)}, ${Math.round(118 * warmVar)})`);
        g.addColorStop(0.55, `rgb(${Math.round(174 * warmVar)}, ${Math.round(142 * warmVar)}, ${Math.round(96 * warmVar)})`);
        g.addColorStop(1, '#58524a');
        ctx.fillStyle = g;
        ctx.fillRect(px, py, paneW, paneH);

        // Transom bar
        ctx.fillStyle = '#48443e';
        ctx.fillRect(px, py + paneH - 12, paneW, 8);
      }

      // Lower concrete spandrel sill
      ctx.fillStyle = '#9e9586';
      ctx.fillRect(0, h - 24, w, 24);
    },
    true,
  );

  // 16. Track 4 Hanging Number Placard
  const track4PlacardTex = createCanvasTex(
    256,
    256,
    'koenji/track-4-placard',
    [198, 195, 188],
    (ctx, w, h) => {
      ctx.fillStyle = '#2c3036';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#dcd7cc';
      ctx.fillRect(16, 16, w - 32, h - 32);
      ctx.fillStyle = '#d9541e';
      ctx.fillRect(16, 16, w - 32, 34);
      ctx.fillStyle = '#22252a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 132px sans-serif`;
      ctx.fillText('4', w * 0.5, h * 0.58);
    },
  );

  cachedBundle = {
    zelkovaFoliageSprigTex,
    hangingKoenjiSignTex,
    columnVerticalSignTex,
    hazardChevronTex,
    ledDepartureTex,
    ledTrack3Tex,
    vendingCansWarmTex,
    vendingCansCoolTex,
    koenjiCoffeePosterTex,
    recycleStickerTex,
    screenDoorCabinetTex,
    screenDoorStripeTex,
    boardingMarkerTex,
    karaokeSignTex,
    dentalClinicSignTex,
    junjoArchSignTex,
    verticalClinicSignTex,
    tokyoWindowGridTex,
    track4PlacardTex,
  };
  return cachedBundle;
}
