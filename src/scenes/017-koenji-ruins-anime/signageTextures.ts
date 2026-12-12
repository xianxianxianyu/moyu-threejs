/**
 * Offline Procedural Canvas2D Japanese Station Signage & Makoto Shinkai Equirectangular Sky Textures
 * for `017-koenji-ruins-anime` (zero external fonts, images, or network requests).
 */
import * as THREE from 'three';

export interface KoenjiTexturePack {
  readonly hangingSignTex: THREE.CanvasTexture;
  readonly verticalPillarSignTex: THREE.CanvasTexture;
  readonly hazardStripeTex: THREE.CanvasTexture;
  readonly recycleLabelTex: THREE.CanvasTexture;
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
  if (!ctx) throw new Error('Failed to create 2D canvas context for Koenji signage');
  return [canvas, ctx];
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
 * Overhead JR East Chuo Line Hanging Lightbox Sign:
 * `JC 07 高円寺 (こうえんじ / Kōenji)` with `JC 06 なかの Nakano` (left) & `あさがや Asagaya` (right).
 */
function buildHangingKoenjiSignTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 384);

  // Warm enamel cream-white face (kept <= 236 sRGB so dielectric albedo stays inside [28, 250] sRGB)
  ctx.fillStyle = '#e7e4d9';
  ctx.fillRect(0, 0, 1024, 384);

  // Subtle weathered outer frame bezel & upper moss/rain stain wash
  const topStain = ctx.createLinearGradient(0, 0, 0, 88);
  topStain.addColorStop(0, 'rgba(118, 146, 88, 0.34)');
  topStain.addColorStop(1, 'rgba(118, 146, 88, 0.0)');
  ctx.fillStyle = topStain;
  ctx.fillRect(0, 0, 1024, 88);

  ctx.strokeStyle = '#8b9088';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, 1010, 370);

  // Signature JR East Emerald-Green directional band across middle-lower face
  const bandY = 198;
  const bandH = 62;
  ctx.fillStyle = '#338c52';
  ctx.fillRect(20, bandY, 984, bandH);

  // Left directional arrow notch + Chuo Line Vermilion-Orange center square accent
  ctx.fillStyle = '#e7e4d9';
  ctx.beginPath();
  ctx.moveTo(32, bandY + bandH * 0.5);
  ctx.lineTo(58, bandY + 12);
  ctx.lineTo(58, bandY + bandH - 12);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#d85f29';
  ctx.fillRect(482, bandY, 60, bandH);

  // Main `JC 07` Chuo Line orange-bordered station code badge next to `高円寺`
  const drawStationBadge = (bx: number, by: number, bw: number, bh: number, lineCode: string, numCode: string) => {
    ctx.fillStyle = '#f0ede4';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#d85f29';
    ctx.lineWidth = Math.max(4, Math.round(bw * 0.1));
    ctx.strokeRect(bx, by, bw, bh);
    ctx.fillStyle = '#24292e';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.round(bh * 0.3)}px ${FONT_LATIN}`;
    ctx.fillText(lineCode, bx + bw * 0.5, by + bh * 0.31);
    ctx.font = `800 ${Math.round(bh * 0.42)}px ${FONT_LATIN}`;
    ctx.fillText(numCode, bx + bw * 0.5, by + bh * 0.72);
  };

  drawStationBadge(272, 42, 74, 82, 'JC', '07');

  // Bold Kanji `高 円 寺`
  ctx.fillStyle = '#23282c';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 86px ${FONT_JP}`;
  ctx.fillText('高 円 寺', 545, 84);

  // Hiragana `こうえんじ`
  ctx.font = `600 30px ${FONT_JP}`;
  ctx.fillText('こうえんじ', 535, 158);

  // Bottom Latin `Kōenji`
  ctx.font = `600 46px ${FONT_LATIN}`;
  ctx.fillText('Kōenji', 512, 316);

  // Left neighbor station: `JC 06 なかの / Nakano`
  drawStationBadge(82, bandY + 7, 46, 48, 'JC', '06');
  ctx.fillStyle = '#f0eee6';
  ctx.textAlign = 'left';
  ctx.font = `700 26px ${FONT_JP}`;
  ctx.fillText('なかの', 142, bandY + 32);
  ctx.fillStyle = '#2b3136';
  ctx.font = `600 25px ${FONT_LATIN}`;
  ctx.fillText('Nakano', 142, 294);

  // Right neighbor station: `あさがや / Asagaya`
  ctx.fillStyle = '#f0eee6';
  ctx.textAlign = 'right';
  ctx.font = `700 26px ${FONT_JP}`;
  ctx.fillText('あさがや', 936, bandY + 32);
  ctx.fillStyle = '#2b3136';
  ctx.font = `600 25px ${FONT_LATIN}`;
  ctx.fillText('Asagaya', 936, 294);

  return finalizeTexture(canvas);
}

/**
 * Vertical Foreground Pillar Sign: `JC 07` + vertical `こ う え ん じ` + green footer `高円寺 Koenji`.
 */
function buildVerticalPillarSignTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 1024);

  ctx.fillStyle = '#e5e1d5';
  ctx.fillRect(0, 0, 256, 1024);

  // Weathered top orange-brown header cap
  ctx.fillStyle = '#c65c32';
  ctx.fillRect(10, 10, 236, 44);

  // Outer grey steel bezel
  ctx.strokeStyle = '#80857e';
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, 244, 1012);

  // `JC 07` square badge near top
  ctx.fillStyle = '#efece2';
  ctx.fillRect(72, 78, 112, 118);
  ctx.strokeStyle = '#d45d2a';
  ctx.lineWidth = 9;
  ctx.strokeRect(72, 78, 112, 118);

  ctx.fillStyle = '#23282d';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 34px ${FONT_LATIN}`;
  ctx.fillText('JC', 128, 114);
  ctx.font = `800 48px ${FONT_LATIN}`;
  ctx.fillText('07', 128, 162);

  // Vertical Hiragana `こ う え ん じ`
  const chars = ['こ', 'う', 'え', 'ん', 'じ'];
  ctx.fillStyle = '#22272c';
  ctx.font = `700 94px ${FONT_JP}`;
  chars.forEach((ch, idx) => {
    ctx.fillText(ch, 128, 276 + idx * 116);
  });

  // Lower JR green footer band with `高円寺` & `Kōenji`
  ctx.fillStyle = '#368a51';
  ctx.fillRect(12, 836, 232, 176);

  ctx.fillStyle = '#eeece3';
  ctx.font = `700 44px ${FONT_JP}`;
  ctx.fillText('高円寺', 128, 898);
  ctx.font = `600 32px ${FONT_LATIN}`;
  ctx.fillText('Kōenji', 128, 956);

  return finalizeTexture(canvas);
}

/**
 * Diagonal Red & Cream-White Safety Hazard Stripes wrapping the upper concrete column capitals.
 */
function buildHazardStripeTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  ctx.fillStyle = '#dfdace';
  ctx.fillRect(0, 0, 512, 512);

  ctx.fillStyle = '#b44337';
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

  // Concrete top/bottom trim bands so capital seats naturally into pillar & beam
  ctx.fillStyle = '#b7b9b0';
  ctx.fillRect(0, 0, 512, 58);
  ctx.fillRect(0, 444, 512, 68);

  return finalizeTexture(canvas, true);
}

/**
 * Japanese Station Recycling Bin Front Fascia (`リサイクル`).
 */
function buildRecycleLabelTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 384);

  ctx.fillStyle = '#8b9082';
  ctx.fillRect(0, 0, 512, 384);

  // Subtle top moss tint
  const mossGrad = ctx.createLinearGradient(0, 0, 0, 110);
  mossGrad.addColorStop(0, 'rgba(104, 152, 62, 0.55)');
  mossGrad.addColorStop(1, 'rgba(104, 152, 62, 0.0)');
  ctx.fillStyle = mossGrad;
  ctx.fillRect(0, 0, 512, 110);

  // White/green `リサイクル` label plate
  ctx.fillStyle = '#dcdad0';
  ctx.fillRect(116, 86, 280, 136);
  ctx.strokeStyle = '#3b7c4c';
  ctx.lineWidth = 8;
  ctx.strokeRect(116, 86, 280, 136);

  ctx.fillStyle = '#2d6840';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 44px ${FONT_JP}`;
  ctx.fillText('リサイクル', 256, 138);
  ctx.font = `600 22px ${FONT_LATIN}`;
  ctx.fillText('RECYCLE · CANS / PET', 256, 188);

  return finalizeTexture(canvas);
}

/**
 * High-Resolution Painted Makoto Shinkai Cerulean Sky & Billowing Cumulus Equirectangular Texture.
 * Used as `scene.background` and `scene.environment` (`THREE.EquirectangularReflectionMapping`),
 * giving lush 360° anime clouds in Beauty, Relight (+90°), Oblique 45°, and Puddle Mirrors while
 * adding ZERO unregistered sky meshes to the `ObjectID` ledger!
 */
function buildShinkaiEquirectSkyTexture(goldenMood: boolean): THREE.CanvasTexture {
  const w = 1536;
  const h = 768;
  const [canvas, ctx] = makeCanvas(w, h);

  // 1. Sky dome vertical gradient (y=0 zenith -> y=384 horizon -> y=768 ground bounce)
  // Remember hero FOV=45deg spans elevation 0..+22deg => y in [290, 384]!
  // Keep y in [290, 378] DEEP VIVID MAKOTO SHINKAI ROYAL CERULEAN-AZURE matching hero-01!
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

  // 2. Crisp high-altitude diagonal anime cirrus brush streaks in y in [260, 350]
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

  // 3. Soft Gouache-Feathered Sunlit White Cumulus Cloud Clusters (organic multi-puff brushwork, zero hard vector circles!)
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

  // Placed around 360° leaving an open deep-cerulean sky corridor behind the center ladder tray & wispy white clouds upper-right!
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
  const skyDayEquirectTex = buildShinkaiEquirectSkyTexture(false);
  const skyGoldenEquirectTex = buildShinkaiEquirectSkyTexture(true);

  return {
    hangingSignTex,
    verticalPillarSignTex,
    hazardStripeTex,
    recycleLabelTex,
    skyDayEquirectTex,
    skyGoldenEquirectTex,
    dispose() {
      hangingSignTex.dispose();
      verticalPillarSignTex.dispose();
      hazardStripeTex.dispose();
      recycleLabelTex.dispose();
      skyDayEquirectTex.dispose();
      skyGoldenEquirectTex.dispose();
    },
  };
}
