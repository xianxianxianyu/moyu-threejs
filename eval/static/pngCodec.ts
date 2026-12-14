import zlib from 'node:zlib';

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

export function encodePngRgba(img: RgbaImage): Buffer {
  const { width, height, rgba } = img;
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const dstRow = y * (stride + 1);
    raw[dstRow] = 0; // Filter 0 (None) -> fast & lossless
    const srcOff = y * stride;
    raw.set(rgba.subarray(srcOff, srcOff + stride), dstRow + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 4 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function decodePngRgba(buf: Buffer): RgbaImage | null {
  if (buf.length < 33) return null;
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) return null;
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idats: Buffer[] = [];

  let offset = 8;
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const ds = offset + 8;
    const de = ds + len;
    if (de + 4 > buf.length) break;
    if (type === 'IHDR' && len >= 13) {
      width = buf.readUInt32BE(ds);
      height = buf.readUInt32BE(ds + 4);
      bitDepth = buf[ds + 8];
      colorType = buf[ds + 9];
      interlace = buf[ds + 12];
    } else if (type === 'IDAT') {
      idats.push(buf.subarray(ds, de));
    } else if (type === 'IEND') {
      break;
    }
    offset = de + 4;
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0) return null;
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : colorType === 4 ? 2 : 0;
  if (channels === 0) return null;

  const inflated = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * channels;
  if (inflated.length < height * (stride + 1)) return null;

  const raw = new Uint8Array(height * stride);
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    return pb <= pc ? b : c;
  };

  for (let y = 0; y < height; y++) {
    const srcRow = y * (stride + 1);
    const filt = inflated[srcRow];
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const byte = inflated[srcRow + 1 + x];
      const left = x >= channels ? raw[dstRow + x - channels] : 0;
      const up = y > 0 ? raw[prevRow + x] : 0;
      const ul = y > 0 && x >= channels ? raw[prevRow + x - channels] : 0;
      if (filt === 0) raw[dstRow + x] = byte;
      else if (filt === 1) raw[dstRow + x] = (byte + left) & 0xff;
      else if (filt === 2) raw[dstRow + x] = (byte + up) & 0xff;
      else if (filt === 3) raw[dstRow + x] = (byte + ((left + up) >> 1)) & 0xff;
      else if (filt === 4) raw[dstRow + x] = (byte + paeth(left, up, ul)) & 0xff;
      else return null;
    }
  }

  if (channels === 4) return { width, height, rgba: raw };
  const rgba = new Uint8Array(width * height * 4);
  const n = width * height;
  for (let i = 0; i < n; i++) {
    if (channels === 3) {
      rgba[i * 4] = raw[i * 3];
      rgba[i * 4 + 1] = raw[i * 3 + 1];
      rgba[i * 4 + 2] = raw[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    } else if (channels === 1) {
      rgba[i * 4] = raw[i];
      rgba[i * 4 + 1] = raw[i];
      rgba[i * 4 + 2] = raw[i];
      rgba[i * 4 + 3] = 255;
    } else {
      rgba[i * 4] = raw[i * 2];
      rgba[i * 4 + 1] = raw[i * 2];
      rgba[i * 4 + 2] = raw[i * 2];
      rgba[i * 4 + 3] = raw[i * 2 + 1];
    }
  }
  return { width, height, rgba };
}

export function resizeBilinear(src: RgbaImage, targetW: number, targetH: number): RgbaImage {
  if (src.width === targetW && src.height === targetH) return src;
  const out = new Uint8Array(targetW * targetH * 4);
  const sxScale = src.width / targetW;
  const syScale = src.height / targetH;

  for (let y = 0; y < targetH; y++) {
    const sy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * syScale - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(src.height - 1, y0 + 1);
    const wy = sy - y0;
    for (let x = 0; x < targetW; x++) {
      const sx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * sxScale - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(src.width - 1, x0 + 1);
      const wx = sx - x0;

      const i00 = (y0 * src.width + x0) * 4;
      const i10 = (y0 * src.width + x1) * 4;
      const i01 = (y1 * src.width + x0) * 4;
      const i11 = (y1 * src.width + x1) * 4;
      const d = (y * targetW + x) * 4;

      for (let c = 0; c < 3; c++) {
        const top = src.rgba[i00 + c] * (1 - wx) + src.rgba[i10 + c] * wx;
        const bot = src.rgba[i01 + c] * (1 - wx) + src.rgba[i11 + c] * wx;
        out[d + c] = Math.round(top * (1 - wy) + bot * wy);
      }
      out[d + 3] = 255;
    }
  }
  return { width: targetW, height: targetH, rgba: out };
}

// Compact 5x7 uppercase/ASCII bitmap glyphs for crisp full-res comparison strip headers
const GLYPHS_5X7: Readonly<Record<string, readonly number[]>> = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  '3': [0x1e, 0x01, 0x01, 0x0e, 0x01, 0x01, 0x1e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '_': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1f],
  ':': [0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x06, 0x06],
  '/': [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '[': [0x0e, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0e],
  ']': [0x0e, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0e],
  '%': [0x19, 0x19, 0x02, 0x04, 0x08, 0x13, 0x13],
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
};

function drawBitmapText(
  img: RgbaImage,
  text: string,
  startX: number,
  startY: number,
  scale: number,
  rgb: readonly [number, number, number],
): void {
  const upper = text.toUpperCase();
  let cursorX = startX;
  for (let i = 0; i < upper.length; i++) {
    const glyph = GLYPHS_5X7[upper[i]] ?? GLYPHS_5X7[' '];
    for (let gy = 0; gy < 7; gy++) {
      const rowMask = glyph[gy];
      for (let gx = 0; gx < 5; gx++) {
        if (((rowMask >> (4 - gx)) & 1) === 0) continue;
        for (let sy = 0; sy < scale; sy++) {
          const py = startY + gy * scale + sy;
          if (py < 0 || py >= img.height) continue;
          for (let sx = 0; sx < scale; sx++) {
            const px = cursorX + gx * scale + sx;
            if (px < 0 || px >= img.width) continue;
            const o = (py * img.width + px) * 4;
            img.rgba[o] = rgb[0];
            img.rgba[o + 1] = rgb[1];
            img.rgba[o + 2] = rgb[2];
            img.rgba[o + 3] = 255;
          }
        }
      }
    }
    cursorX += 6 * scale;
  }
}

/**
 * Assemble a full-resolution 1:1 side-by-side comparison strip (`[Left Panel]` | `[Right Panel]`)
 * with crisp top caption labels and status badge — zero postage-stamp downscaling.
 */
export function composeSideBySideStrip(params: {
  left: RgbaImage;
  right: RgbaImage;
  leftTitle: string;
  rightTitle: string;
  statusBadge?: 'PASS' | 'FAIL';
}): Buffer {
  const panelW = rightWidth(params.right);
  const panelH = params.right.height;
  const alignedLeft = resizeBilinear(params.left, panelW, panelH);
  const pad = 12;
  const headerH = 44;
  const outW = panelW * 2 + pad * 3;
  const outH = panelH + headerH + pad;
  const rgba = new Uint8Array(outW * outH * 4);

  // Fill dark neutral slate studio backdrop (#181b20)
  for (let i = 0; i < outW * outH; i++) {
    rgba[i * 4] = 24;
    rgba[i * 4 + 1] = 27;
    rgba[i * 4 + 2] = 32;
    rgba[i * 4 + 3] = 255;
  }

  const blit = (panel: RgbaImage, ox: number, oy: number): void => {
    for (let y = 0; y < panel.height; y++) {
      const srcOff = y * panel.width * 4;
      const dstOff = ((oy + y) * outW + ox) * 4;
      rgba.set(panel.rgba.subarray(srcOff, srcOff + panel.width * 4), dstOff);
    }
  };

  blit(alignedLeft, pad, headerH);
  blit(params.right, pad * 2 + panelW, headerH);

  const canvas: RgbaImage = { width: outW, height: outH, rgba };
  drawBitmapText(canvas, params.leftTitle, pad + 6, 15, 2, [226, 232, 240]);
  drawBitmapText(canvas, params.rightTitle, pad * 2 + panelW + 6, 15, 2, [226, 232, 240]);

  if (params.statusBadge) {
    const badgeColor: readonly [number, number, number] =
      params.statusBadge === 'PASS' ? [74, 222, 128] : [248, 113, 113];
    drawBitmapText(canvas, `[${params.statusBadge}]`, outW - 110, 15, 2, badgeColor);
  }

  return encodePngRgba(canvas);
}

function rightWidth(img: RgbaImage): number {
  return img.width;
}

/**
 * Compose an arbitrary `cols x rows` labeled diagnostic contact sheet (`4x2` Tier-1 or `2x2` Tier-2)
 * with top banner header, per-tile captions, and PASS/FAIL status badge.
 */
export function composeContactSheetGrid(params: {
  panels: ReadonlyArray<{ readonly image: RgbaImage; readonly title: string }>;
  cols: number;
  rows: number;
  headerTitle: string;
  statusBadge?: 'PASS' | 'FAIL';
}): Buffer {
  if (params.panels.length === 0 || params.cols <= 0 || params.rows <= 0) {
    throw new Error('composeContactSheetGrid requires >= 1 panel and positive cols/rows');
  }
  const tileW = params.panels[0].image.width;
  const tileH = params.panels[0].image.height;
  const pad = 12;
  const topBannerH = 44;
  const tileLabelH = 26;
  const cellW = tileW;
  const cellH = tileH + tileLabelH;

  const outW = params.cols * cellW + (params.cols + 1) * pad;
  const outH = topBannerH + params.rows * cellH + (params.rows + 1) * pad;
  const rgba = new Uint8Array(outW * outH * 4);

  for (let i = 0; i < outW * outH; i++) {
    rgba[i * 4] = 24;
    rgba[i * 4 + 1] = 27;
    rgba[i * 4 + 2] = 32;
    rgba[i * 4 + 3] = 255;
  }

  const canvas: RgbaImage = { width: outW, height: outH, rgba };
  drawBitmapText(canvas, params.headerTitle, pad + 4, 15, 2, [226, 232, 240]);
  if (params.statusBadge) {
    const badgeColor: readonly [number, number, number] =
      params.statusBadge === 'PASS' ? [74, 222, 128] : [248, 113, 113];
    drawBitmapText(canvas, `[${params.statusBadge}]`, outW - 110, 15, 2, badgeColor);
  }

  const maxSlots = Math.min(params.panels.length, params.cols * params.rows);
  for (let idx = 0; idx < maxSlots; idx++) {
    const col = idx % params.cols;
    const row = Math.floor(idx / params.cols);
    const ox = pad + col * (cellW + pad);
    const oy = topBannerH + pad + row * (cellH + pad);
    const panel = params.panels[idx];
    const aligned = resizeBilinear(panel.image, tileW, tileH);

    drawBitmapText(canvas, panel.title, ox + 4, oy + 6, 2, [203, 213, 225]);
    const imgY = oy + tileLabelH;
    for (let y = 0; y < tileH; y++) {
      const srcOff = y * tileW * 4;
      const dstOff = ((imgY + y) * outW + ox) * 4;
      rgba.set(aligned.rgba.subarray(srcOff, srcOff + tileW * 4), dstOff);
    }
  }

  return encodePngRgba(canvas);
}
