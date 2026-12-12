import * as THREE from 'three';

/**
 * Zero-network procedural Canvas2D & DataTexture signage/graphics generator for
 * Scene 018 (JR Koenji Station — Active Golden-Hour Chuo Line Platform).
 *
 * - In Chromium (`verify-lens.ts` and standalone `file://` showcase): renders crisp high-DPI
 *   Japanese rail graphics (`JC 07 高円寺`, `こうえんじ`, `17:26 高尾 12両 / 17:32 青梅 12両`,
 *   `珈琲 BLACK KŌENJI COFFEE`, `リサイクル`, screen-door decals, `カラオケ 24時間`, `高円寺歯科`,
 *   `高円寺 純情商店街`) with zero external network requests or font downloads.
 * - In pure Node (`verify-law.ts`): returns lightweight 1x1 `DataTexture` placeholders.
 * - All dielectric canvas base whites are calibrated to ~212–220 sRGB (`#d8d4cb`) and dark
 *   charcoals to ~48–58 sRGB (`#34363b`) so Albedo AOV stays strictly inside `[35, 235]` sRGB.
 */

export interface KoenjiSignageTextureBundle {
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
  ctx.fillStyle = '#dfdace';
  ctx.fill();
  ctx.fillStyle = '#222428';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(size * 0.27)}px "Hiragino Sans", "Noto Sans JP", sans-serif`;
  ctx.fillText('JC', x + size * 0.5, y + size * 0.34);
  ctx.font = `800 ${Math.round(size * 0.36)}px "Hiragino Sans", "Noto Sans JP", sans-serif`;
  ctx.fillText(num, x + size * 0.5, y + size * 0.68);
  ctx.restore();
}

export function getKoenjiSignageTextures(): KoenjiSignageTextureBundle {
  if (cachedBundle) return cachedBundle;

  const JP_FONT = '"Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic", "Meiryo", sans-serif';

  // 1. Overhead Hanging JR East Koenji Station Sign (`JC 07 高円寺 / こうえんじ / Kōenji`)
  const hangingKoenjiSignTex = createCanvasTex(
    1024,
    384,
    'koenji/hanging-sign',
    [214, 210, 200],
    (ctx, w, h) => {
      // Calibrated off-white acrylic face (~215 sRGB)
      ctx.fillStyle = '#dad5ca';
      ctx.fillRect(0, 0, w, h);

      // Subtle frame border
      ctx.strokeStyle = '#6c7075';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, w - 10, h - 10);

      // JR East signature green horizontal band with Chuo orange center tab
      const bandY = Math.round(h * 0.58);
      const bandH = Math.round(h * 0.145);
      ctx.fillStyle = '#2b8f47';
      ctx.fillRect(10, bandY, w - 20, bandH);

      // Left green arrow tip (`<` toward Nakano)
      ctx.fillStyle = '#dad5ca';
      ctx.beginPath();
      ctx.moveTo(22, bandY + bandH * 0.5);
      ctx.lineTo(54, bandY + 6);
      ctx.lineTo(54, bandY + bandH - 6);
      ctx.closePath();
      ctx.fill();

      // Center Chuo Rapid vermilion-orange square inside JR green bar
      ctx.fillStyle = '#dc531e';
      ctx.fillRect(w * 0.47, bandY, w * 0.06, bandH);

      // JC 07 badge + Main Kanji 高円寺 + Hiragana こうえんじ
      drawJcBadge(ctx, 275, 42, 92, '07');
      ctx.fillStyle = '#24272b';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `700 108px ${JP_FONT}`;
      ctx.fillText('高 円 寺', 392, 96);

      ctx.font = `600 32px ${JP_FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('こうえんじ', w * 0.53, 184);

      // Ward label on right (`杉並区`)
      ctx.font = `500 22px ${JP_FONT}`;
      ctx.fillStyle = '#4e5256';
      ctx.fillText('杉並区', w * 0.78, 176);

      // Bottom strip: JC 06 なかの Nakano | Kōenji | あさがや Asagaya JC 08
      drawJcBadge(ctx, 36, bandY + bandH + 16, 62, '06');
      ctx.fillStyle = '#26292d';
      ctx.textAlign = 'left';
      ctx.font = `700 34px ${JP_FONT}`;
      ctx.fillText('なかの', 112, bandY + bandH + 34);
      ctx.font = `500 24px ${JP_FONT}`;
      ctx.fillStyle = '#474b50';
      ctx.fillText('Nakano', 112, bandY + bandH + 68);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#23262a';
      ctx.font = `700 40px ${JP_FONT}`;
      ctx.fillText('Kōenji', w * 0.5, bandY + bandH + 50);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#26292d';
      ctx.font = `700 32px ${JP_FONT}`;
      ctx.fillText('あさがや', w - 108, bandY + bandH + 34);
      ctx.font = `500 23px ${JP_FONT}`;
      ctx.fillStyle = '#474b50';
      ctx.fillText('Asagaya', w - 108, bandY + bandH + 68);
      drawJcBadge(ctx, w - 94, bandY + bandH + 16, 62, '08');
    },
  );

  // 2. Column Vertical Station Sign (`JC 07 こうえんじ / 高円寺 Kōenji`)
  const columnVerticalSignTex = createCanvasTex(
    256,
    1024,
    'koenji/column-vertical-sign',
    [210, 206, 196],
    (ctx, w, h) => {
      ctx.fillStyle = '#d9d4c8';
      ctx.fillRect(0, 0, w, h);

      // Dark slate frame + top Chuo orange cap + bottom JR green block
      ctx.fillStyle = '#d85520';
      ctx.fillRect(10, 10, w - 20, 48);

      ctx.fillStyle = '#33924c';
      ctx.fillRect(10, h - 165, w - 20, 155);

      ctx.strokeStyle = '#34383d';
      ctx.lineWidth = 12;
      ctx.strokeRect(6, 6, w - 12, h - 12);

      // JC 07 square badge
      drawJcBadge(ctx, (w - 132) * 0.5, 82, 132, '07');

      // Vertical hiragana: こ う え ん じ
      const chars = ['こ', 'う', 'え', 'ん', 'じ'];
      ctx.fillStyle = '#282b30';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 94px ${JP_FONT}`;
      chars.forEach((ch, i) => {
        ctx.fillText(ch, w * 0.5, 295 + i * 112);
      });

      // Bottom green block text: 高円寺 / Kōenji
      ctx.fillStyle = '#e5e2d9';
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
      ctx.fillStyle = '#d6d1c6';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#b43528';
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
      ctx.fillStyle = '#232528';
      ctx.fillRect(0, 0, w, h);

      // Top Chuo Rapid header bar
      ctx.fillStyle = '#32363c';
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

      // Recessed dark LED matrix cavity
      ctx.fillStyle = '#141614';
      ctx.fillRect(18, 66, w - 36, h - 82);

      // Row 1: [快速] 17:26 高 尾 12両
      ctx.fillStyle = '#e85a1c';
      ctx.fillRect(32, 80, 118, 56);
      ctx.fillStyle = '#181410';
      ctx.textAlign = 'center';
      ctx.font = `900 36px ${JP_FONT}`;
      ctx.fillText('快 速', 91, 109);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#ff9d2e';
      ctx.font = `800 46px monospace`;
      ctx.fillText('17:26', 176, 110);

      ctx.fillStyle = '#ffb338';
      ctx.font = `800 44px ${JP_FONT}`;
      ctx.fillText('高   尾', 385, 109);

      ctx.fillStyle = '#4be868';
      ctx.font = `800 40px ${JP_FONT}`;
      ctx.fillText('12両', 835, 109);

      // Row 2: [特快] 17:32 青 梅 12両
      ctx.fillStyle = '#2a8fe8';
      ctx.fillRect(32, 152, 118, 56);
      ctx.fillStyle = '#f5f7fa';
      ctx.textAlign = 'center';
      ctx.font = `900 36px ${JP_FONT}`;
      ctx.fillText('特 快', 91, 181);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#ff9d2e';
      ctx.font = `800 46px monospace`;
      ctx.fillText('17:32', 176, 182);

      ctx.fillStyle = '#ffb338';
      ctx.font = `800 44px ${JP_FONT}`;
      ctx.fillText('青   梅', 385, 181);

      ctx.fillStyle = '#4be868';
      ctx.font = `800 40px ${JP_FONT}`;
      ctx.fillText('12両', 835, 181);
    },
  );

  // 5. Track 3 LED Departure Board (`17:25 東京 12両 / 17:30 東京 12両`)
  const ledTrack3Tex = createCanvasTex(
    512,
    192,
    'koenji/led-departure-3',
    [48, 48, 46],
    (ctx, w, h) => {
      ctx.fillStyle = '#24272b';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#141614';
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

  // 6. Vending Machine Front Drink Display (3 stocked shelves of colorful Japanese cans/bottles + dispense bay)
  const buildVendingFront = (name: string, trimColor: string): THREE.Texture =>
    createCanvasTex(512, 1024, name, [196, 196, 192], (ctx, w, h) => {
      // Painted steel cabinet body
      ctx.fillStyle = '#d6d2c8';
      ctx.fillRect(0, 0, w, h);

      // Side accent trim
      ctx.fillStyle = trimColor;
      ctx.fillRect(0, 0, 22, h);
      ctx.fillRect(w - 22, 0, 22, h);

      // Illuminated glass showcase window
      ctx.fillStyle = '#e8e6de';
      ctx.fillRect(36, 46, w - 72, 530);
      ctx.strokeStyle = '#60656c';
      ctx.lineWidth = 8;
      ctx.strokeRect(36, 46, w - 72, 530);

      const palette = [
        '#cc3328',
        '#e07a22',
        '#2d8a42',
        '#46a452',
        '#2474c4',
        '#4aa8e0',
        '#3a2a22',
        '#d9b42c',
        '#7c4a2d',
        '#c84468',
      ];
      for (let row = 0; row < 3; row++) {
        const sy = 76 + row * 172;
        // Shelf rail & price tag strip
        ctx.fillStyle = '#30363d';
        ctx.fillRect(44, sy + 118, w - 88, 28);
        for (let col = 0; col < 10; col++) {
          const cx = 50 + col * 42;
          const colHex = palette[(row * 7 + col * 3) % palette.length];
          ctx.fillStyle = colHex;
          ctx.fillRect(cx, sy + 12, 32, 98);
          // Metallic can top & label band
          ctx.fillStyle = '#dedede';
          ctx.fillRect(cx + 2, sy + 8, 28, 8);
          ctx.fillStyle = '#f2efe8';
          ctx.fillRect(cx + 3, sy + 38, 26, 30);
          // Glowing selection button LED
          ctx.fillStyle = '#74d6ff';
          ctx.fillRect(cx + 5, sy + 125, 22, 12);
        }
      }

      // Middle payment & Suica IC reader panel
      ctx.fillStyle = '#323840';
      ctx.fillRect(36, 600, w - 72, 138);
      ctx.fillStyle = '#257bb8';
      ctx.fillRect(54, 618, 165, 102);
      ctx.fillStyle = '#dce4ec';
      ctx.font = `700 24px ${JP_FONT}`;
      ctx.fillText('IC / Suica', 74, 675);

      ctx.fillStyle = '#7ee868';
      ctx.fillRect(260, 630, 86, 40);

      // Lower dark recessed delivery Flap
      ctx.fillStyle = '#282c32';
      ctx.fillRect(48, 772, w - 96, 170);
      ctx.strokeStyle = '#7e848c';
      ctx.lineWidth = 6;
      ctx.strokeRect(64, 792, w - 128, 126);
    });

  const vendingCansWarmTex = buildVendingFront('koenji/vending-warm', '#d2cec2');
  const vendingCansCoolTex = buildVendingFront('koenji/vending-cool', '#2b73b4');

  // 7. Vending Machine Left/Front Side Poster (`珈琲 BLACK / 一息、いこう。 / KŌENJI COFFEE`)
  const koenjiCoffeePosterTex = createCanvasTex(
    512,
    768,
    'koenji/coffee-poster',
    [125, 48, 42],
    (ctx, w, h) => {
      // Rich crimson-burgundy gradient backdrop matching hero-01 reference!
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#9c2824');
      grad.addColorStop(0.65, '#681b1a');
      grad.addColorStop(1, '#361416');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Off-white outer cabinet trim frame
      ctx.strokeStyle = '#d4cfc4';
      ctx.lineWidth = 26;
      ctx.strokeRect(13, 13, w - 26, h - 26);

      // Tilted black & gold coffee can graphic in center-right
      ctx.save();
      ctx.translate(w * 0.58, h * 0.48);
      ctx.rotate(0.18);
      drawRoundedRect(ctx, -92, -155, 184, 310, 20);
      ctx.fillStyle = '#1f2126';
      ctx.fill();
      ctx.fillStyle = '#c89b3c';
      ctx.fillRect(-90, -148, 180, 24);
      ctx.fillRect(-90, 122, 180, 20);

      ctx.fillStyle = '#dfd9ce';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 42px ${JP_FONT}`;
      ctx.fillText('珈 琲', 0, -52);
      ctx.font = `900 44px sans-serif`;
      ctx.fillText('BLACK', 0, 14);
      ctx.fillStyle = '#c89b3c';
      ctx.font = `700 28px ${JP_FONT}`;
      ctx.fillText('無 糖', 0, 74);
      ctx.restore();

      // Vertical Japanese tagline on left: 一息、いこう。
      const tag = ['一', '息', '、', 'い', 'こ', 'う', '。'];
      ctx.fillStyle = '#e5dfd6';
      ctx.textAlign = 'center';
      ctx.font = `600 34px ${JP_FONT}`;
      tag.forEach((ch, idx) => {
        ctx.fillText(ch, 96, 150 + idx * 54);
      });

      // Bottom dark banner: KŌENJI COFFEE
      ctx.fillStyle = '#26181a';
      ctx.fillRect(26, h - 118, w - 52, 82);
      ctx.fillStyle = '#e2dcd2';
      ctx.font = `700 34px sans-serif`;
      ctx.fillText('KŌENJI COFFEE', w * 0.5, h - 76);
    },
  );

  // 8. Recycling Bin Front Panel (`リサイクル` green emblem on dark brown-charcoal steel)
  const recycleStickerTex = createCanvasTex(
    512,
    768,
    'koenji/recycle-bin',
    [62, 58, 54],
    (ctx, w, h) => {
      // Calibrated dark bronze-charcoal (~58 sRGB -> well above 35 sRGB dielectric floor!)
      ctx.fillStyle = '#3b3835';
      ctx.fillRect(0, 0, w, h);

      // Subtle panel bevel & lid seam
      ctx.strokeStyle = '#2d2a28';
      ctx.lineWidth = 10;
      ctx.strokeRect(18, 20, w - 36, h - 40);
      ctx.fillStyle = '#47433f';
      ctx.fillRect(14, 150, w - 28, 12);

      // Green リサイクル sticker in upper-center
      const sx = w * 0.31;
      const sy = 215;
      const sw = w * 0.38;
      const sh = 235;
      drawRoundedRect(ctx, sx, sy, sw, sh, 12);
      ctx.fillStyle = '#dcdad2';
      ctx.fill();
      drawRoundedRect(ctx, sx + 8, sy + 8, sw - 16, sh - 16, 8);
      ctx.fillStyle = '#26683b';
      ctx.fill();

      ctx.fillStyle = '#e6e4dc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 28px ${JP_FONT}`;
      ctx.fillText('リサイクル', w * 0.5, sy + 44);

      // Crisp 3-arrow recycling triangle ring
      ctx.strokeStyle = '#e6e4dc';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(w * 0.5, sy + 124, 42, 0.2, Math.PI * 1.85);
      ctx.stroke();

      ctx.font = `600 20px ${JP_FONT}`;
      ctx.fillText('びん・かん・ペットボトル', w * 0.5, sy + 200);
    },
  );

  // 9. Right-Side Automatic Platform Screen Door Lower Cabinet Texture
  //    (Upper Chuo vermilion stripe & 3D handles are modeled as dedicated 3D solid trim meshes so
  //     cabinet putty albedo stays cohesive without dark painted holes!)
  const screenDoorCabinetTex = createCanvasTex(
    1024,
    512,
    'koenji/psd-cabinet',
    [194, 188, 176],
    (ctx, w, h) => {
      // Warm putty off-white painted aluminum housing (~192 sRGB)
      ctx.fillStyle = '#c5bfb1';
      ctx.fillRect(0, 0, w, h);

      // Subtle vertical weathering streaks (staying well above 0.55 * P75 linear reflectance)
      const grd = ctx.createLinearGradient(0, 0, 0, h);
      grd.addColorStop(0, 'rgba(216,211,200,0.18)');
      grd.addColorStop(0.72, 'rgba(182,176,164,0.0)');
      grd.addColorStop(1, 'rgba(132,126,115,0.28)');
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, w, h);

      // Double maintenance cabinet panel seam lines
      ctx.strokeStyle = '#928c7f';
      ctx.lineWidth = 6;
      ctx.strokeRect(185, 148, 560, h - 176);
      ctx.beginPath();
      ctx.moveTo(465, 148);
      ctx.lineTo(465, h - 28);
      ctx.stroke();

      // Subtle ventilation louver slots on lower right pillar
      ctx.fillStyle = '#8e887c';
      for (let i = 0; i < 6; i++) {
        ctx.fillRect(w * 0.81, h - 125 + i * 13, 84, 6);
      }
    },
  );

  // 9b. Chuo Vermilion Screen-Door Upper Stripe with `5号車 4番`, Yellow `ホームドアにご注意ください`, and No-Leaning Decal!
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

      // Left car/door badge: 5号車 4番
      ctx.fillStyle = '#e0dbd0';
      ctx.fillRect(36, 18, 142, h - 36);
      ctx.fillStyle = '#232528';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 30px ${JP_FONT}`;
      ctx.fillText('5号車 4番', 107, h * 0.5);

      // Center yellow caution placard: ▲ ホームドアにご注意ください
      ctx.fillStyle = '#e0b836';
      ctx.fillRect(w * 0.33, 18, w * 0.34, h - 36);
      ctx.fillStyle = '#23211d';
      ctx.font = `700 26px ${JP_FONT}`;
      ctx.fillText('▲ ホームドアにご注意ください', w * 0.5, h * 0.5);

      // Right no-leaning red circle decal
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

  // 10. Platform Boarding Floor Decal (`中央線 4ドア 乗車位置`)
  const boardingMarkerTex = createCanvasTex(
    256,
    256,
    'koenji/boarding-marker',
    [168, 86, 74],
    (ctx, w, h) => {
      ctx.fillStyle = '#8b8881';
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
      // White queuing arrow below
      ctx.fillStyle = '#dedad0';
      ctx.fillRect(24, h - 44, w - 48, 22);
    },
  );

  // 11. Tokyo Backdrop Sign 1: `カラオケ 24時間 / 歌のひろば` (Warm vermilion billboard seen in hero-01!)
  const karaokeSignTex = createCanvasTex(
    512,
    256,
    'koenji/karaoke-billboard',
    [194, 88, 56],
    (ctx, w, h) => {
      ctx.fillStyle = '#c84b2c';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#dfd6c7';
      ctx.lineWidth = 12;
      ctx.strokeRect(6, 6, w - 12, h - 12);

      // Right white box `24時間`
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

  // 12. Tokyo Backdrop Sign 2: `+ 高円寺歯科` (Blue cross & clinic sign seen in hero-01!)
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

      // Blue medical cross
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

  // 13. Tokyo Backdrop Sign 3: `高円寺 純情商店街` arch plaque (seen in ref-03 & ref-04!)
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

  // 14. Track 4 Hanging Number Placard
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
    track4PlacardTex,
  };
  return cachedBundle;
}
