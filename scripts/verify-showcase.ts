import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { chromium, type Browser, type Page } from 'playwright';

const ROOT = process.cwd();

const DEFAULT_R7_SHOWCASES = [
  'dist-showcase/wukong-shrine-7r-60fps.html',
  'dist-showcase/vice-ocean-drive-7r.html',
  'dist-showcase/shinkai-coastal-anime-7r.html',
] as const;

const LEGACY_SHOWCASE = 'dist-showcase/showcase.html';

const SHADER_WARNING_RE =
  /webgl|webgpu|wgsl|glsl|shader|gl_|tint|dawn|metal|pipeline|uniform|attribute|feedback|invalid operation|invalid enum|invalid value|framebuffer|texture|binding|gpudevice|gpuvalidation|tsl|nodebuilder|materialnode|attributenode/i;

type BackendId = 'webgpu' | 'webgl';

interface ResolutionSpec {
  width: number;
  height: number;
  dpr: number;
  label: string;
}

interface CliOptions {
  help: boolean;
  htmls: string[];
  all: boolean;
  includeLegacy: boolean;
  backends: BackendId[];
  resolutions: ResolutionSpec[];
  quick: boolean;
  interact: boolean;
  screenshot?: string;
  ref?: string;
  maxDiff: number;
  minFps720?: number;
  minFpsRetina?: number;
  noHud: boolean;
  staticMode: boolean;
  json: boolean;
}

interface DecodedImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ShowcaseSnapshot {
  present: boolean;
  ready?: boolean;
  error?: string;
  backend?: string;
  quality?: string;
  dpr?: number;
  canvasWidth?: number;
  canvasHeight?: number;
  loadMs?: number;
  fps?: number;
  drawCalls?: number;
  triangles?: number;
  reflectPasses?: number;
  mood?: string;
  post?: boolean;
  preset?: string;
  presets?: string[];
  hasSetMood: boolean;
  hasSetPost: boolean;
  hasSetQuality: boolean;
  hasJumpPreset: boolean;
}

interface CheckRecord {
  id: string;
  pass: boolean;
  detail: string;
}

interface RunResult {
  html: string;
  requestedBackend: BackendId;
  activeBackend: string;
  resolution: string;
  backingSize: string;
  loadMs: number;
  steadyFps: number;
  fpsSamples: number[];
  drawCalls: number | null;
  triangles: number | null;
  externalRequests: string[];
  consoleErrors: string[];
  pageErrors: string[];
  shaderWarnings: string[];
  otherWarnings: string[];
  meanLuma: number;
  lumaStd: number;
  interactionsSummary: string;
  refDiff?: {
    refPath: string;
    meanAbsRgb: number;
    p95AbsRgb: number;
    maxDiff: number;
    pass: boolean;
  };
  screenshotPath?: string;
  checks: CheckRecord[];
  pass: boolean;
}

function printHelp(): void {
  console.log(`Usage: npx tsx scripts/verify-showcase.ts [options]
       npm run verify:showcase -- [options]

L4 Standalone Dual-Backend (WebGPU + WebGL2) file:// Verifier & Retina Bench CLI.

Target Selection:
  --html <path>             Standalone HTML file to verify (repeatable)
  --all                     Verify all committed R7 showcases:
                              ${DEFAULT_R7_SHOWCASES.join(', ')}
  --include-legacy          With --all, also include legacy ${LEGACY_SHOWCASE}

Matrix & Runtime:
  --backends <list>         Comma-separated backends: webgpu,webgl (default: webgpu,webgl)
  --resolutions <list>      Comma-separated WxH@DPR specs
                            (default: 1280x720@1,1440x900@2)
  --quick                   Fast single-pass check (1280x720@1, shorter FPS window)
  --interact / --no-interact
                            Enable or disable interactive preset/orbit/post/mood/DPR checks
                            (default: true)
  --no-hud                  Append ?hud=0 to file:// URL
  --static                  Append ?static=1 to file:// URL

Screenshots, Parity & FPS Floors:
  --screenshot <path>       Capture a verification screenshot PNG
  --ref <png>               Compare captured frame against a reference PNG
  --max-diff <float>        Max allowed mean |ΔRGB| for --ref comparison (default: 0.022)
  --min-fps-720 <n>         Fail if 720p@1x steady FPS is below <n>
  --min-fps-retina <n>      Fail if Retina (>=2x DPR) steady FPS is below <n>
  --json                    Print machine-readable JSON summary to stdout
  --help, -h                Show this help text

Examples:
  npx tsx scripts/verify-showcase.ts --all
  npx tsx scripts/verify-showcase.ts --html dist-showcase/wukong-shrine-7r-60fps.html
  npx tsx scripts/verify-showcase.ts --html dist-showcase/vice-ocean-drive-7r.html --quick
  npx tsx scripts/verify-showcase.ts --html dist-showcase/wukong-shrine-7r-60fps.html --no-hud --static --ref src/scenes/004-wukong-shrine-7r/r7/renders/hero.png --max-diff 0.022
`);
}

function parseResolution(spec: string): ResolutionSpec {
  const m = spec.trim().match(/^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?$/i);
  if (!m) {
    throw new Error(`Invalid resolution spec "${spec}". Expected WxH@DPR (e.g. 1280x720@1 or 1440x900@2).`);
  }
  const width = Number(m[1]);
  const height = Number(m[2]);
  const dpr = m[3] !== undefined ? Number(m[3]) : 1;
  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(dpr) || width <= 0 || height <= 0 || dpr <= 0) {
    throw new Error(`Invalid numeric resolution values in "${spec}".`);
  }
  return { width, height, dpr, label: `${width}x${height}@${dpr}x` };
}

function parseBackends(raw: string): BackendId[] {
  const list = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (list.length === 0) throw new Error('--backends requires at least one of: webgpu, webgl');
  const out: BackendId[] = [];
  for (const item of list) {
    if (item === 'webgpu' || item === 'webgl') {
      if (!out.includes(item)) out.push(item);
    } else if (item === 'webgl2') {
      if (!out.includes('webgl')) out.push('webgl');
    } else {
      throw new Error(`Unsupported backend "${item}". Allowed: webgpu, webgl`);
    }
  }
  return out;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    help: false,
    htmls: [],
    all: false,
    includeLegacy: false,
    backends: ['webgpu', 'webgl'],
    resolutions: [parseResolution('1280x720@1'), parseResolution('1440x900@2')],
    quick: false,
    interact: true,
    maxDiff: 0.022,
    noHud: false,
    staticMode: false,
    json: false,
  };

  let explicitResolutions = false;

  const nextValue = (flag: string, i: number, inline?: string): [string, number] => {
    if (inline !== undefined) {
      if (!inline) throw new Error(`Missing value for ${flag}`);
      return [inline, i];
    }
    const val = argv[i + 1];
    if (!val || val.startsWith('-')) {
      throw new Error(`Missing value for ${flag}`);
    }
    return [val, i + 1];
  };

  const parseNumber = (flag: string, raw: string): number => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) {
      throw new Error(`Invalid numeric value for ${flag}: "${raw}"`);
    }
    return n;
  };

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    const eqIdx = raw.indexOf('=');
    const flag = eqIdx >= 0 ? raw.slice(0, eqIdx) : raw;
    const inline = eqIdx >= 0 ? raw.slice(eqIdx + 1) : undefined;

    switch (flag) {
      case '--help':
      case '-h':
        opts.help = true;
        break;
      case '--all':
        opts.all = true;
        break;
      case '--include-legacy':
        opts.includeLegacy = true;
        break;
      case '--quick':
        opts.quick = true;
        break;
      case '--no-hud':
        opts.noHud = true;
        break;
      case '--static':
        opts.staticMode = true;
        break;
      case '--json':
        opts.json = true;
        break;
      case '--interact': {
        if (inline !== undefined) {
          opts.interact = !['false', '0', 'no'].includes(inline.toLowerCase());
        } else {
          opts.interact = true;
        }
        break;
      }
      case '--no-interact':
        opts.interact = false;
        break;
      case '--html': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.htmls.push(val);
        i = nextI;
        break;
      }
      case '--backends': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.backends = parseBackends(val);
        i = nextI;
        break;
      }
      case '--resolutions': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.resolutions = val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map(parseResolution);
        if (opts.resolutions.length === 0) {
          throw new Error('--resolutions must specify at least one resolution');
        }
        explicitResolutions = true;
        i = nextI;
        break;
      }
      case '--screenshot': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.screenshot = val;
        i = nextI;
        break;
      }
      case '--ref': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.ref = val;
        i = nextI;
        break;
      }
      case '--max-diff': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.maxDiff = parseNumber(flag, val);
        i = nextI;
        break;
      }
      case '--min-fps-720': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.minFps720 = parseNumber(flag, val);
        i = nextI;
        break;
      }
      case '--min-fps-retina': {
        const [val, nextI] = nextValue(flag, i, inline);
        opts.minFpsRetina = parseNumber(flag, val);
        i = nextI;
        break;
      }
      default:
        throw new Error(`Unknown argument: ${raw}`);
    }
  }

  if (opts.quick && !explicitResolutions) {
    opts.resolutions = [parseResolution('1280x720@1')];
  }

  if (opts.all) {
    for (const p of DEFAULT_R7_SHOWCASES) {
      if (!opts.htmls.includes(p)) opts.htmls.push(p);
    }
    if (opts.includeLegacy && !opts.htmls.includes(LEGACY_SHOWCASE)) {
      opts.htmls.push(LEGACY_SHOWCASE);
    }
  }

  return opts;
}

/** Pure-Node 8-bit non-interlaced PNG decoder (types 0, 2, 4, 6) using node:zlib. */
function decodePngNode(buf: Buffer): DecodedImage | null {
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
  const idatChunks: Buffer[] = [];

  let offset = 8;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;

    if (type === 'IHDR' && length >= 13) {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0) return null;
  const channels =
    colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0;
  if (channels === 0) return null;

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  const expectedLen = height * (stride + 1);
  if (inflated.length < expectedLen) return null;

  const raw = new Uint8Array(height * stride);
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };

  for (let y = 0; y < height; y++) {
    const srcRow = y * (stride + 1);
    const filter = inflated[srcRow];
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const byte = inflated[srcRow + 1 + x];
      const left = x >= channels ? raw[dstRow + x - channels] : 0;
      const up = y > 0 ? raw[prevRow + x] : 0;
      const upLeft = y > 0 && x >= channels ? raw[prevRow + x - channels] : 0;

      let recon = byte;
      if (filter === 1) recon = (byte + left) & 0xff;
      else if (filter === 2) recon = (byte + up) & 0xff;
      else if (filter === 3) recon = (byte + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) recon = (byte + paeth(left, up, upLeft)) & 0xff;
      else if (filter !== 0) return null;
      raw[dstRow + x] = recon;
    }
  }

  if (channels === 4) {
    return { width, height, rgba: raw };
  }

  const rgba = new Uint8Array(width * height * 4);
  const pixelCount = width * height;
  if (channels === 3) {
    for (let i = 0; i < pixelCount; i++) {
      const s = i * 3;
      const d = i * 4;
      rgba[d] = raw[s];
      rgba[d + 1] = raw[s + 1];
      rgba[d + 2] = raw[s + 2];
      rgba[d + 3] = 255;
    }
  } else if (channels === 1) {
    for (let i = 0; i < pixelCount; i++) {
      const v = raw[i];
      const d = i * 4;
      rgba[d] = v;
      rgba[d + 1] = v;
      rgba[d + 2] = v;
      rgba[d + 3] = 255;
    }
  } else if (channels === 2) {
    for (let i = 0; i < pixelCount; i++) {
      const v = raw[i * 2];
      const a = raw[i * 2 + 1];
      const d = i * 4;
      rgba[d] = v;
      rgba[d + 1] = v;
      rgba[d + 2] = v;
      rgba[d + 3] = a;
    }
  }

  return { width, height, rgba };
}

/** Fallback decoder using Chromium canvas for paletted / 16-bit / interlaced PNGs. */
async function decodePng(buf: Buffer, browser: Browser): Promise<DecodedImage> {
  const fast = decodePngNode(buf);
  if (fast) return fast;

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    const b64 = buf.toString('base64');
    const decoded = await page.evaluate(async (base64: string) => {
      const bin = atob(base64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([arr], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const c2d = canvas.getContext('2d')!;
      c2d.drawImage(bmp, 0, 0);
      const data = c2d.getImageData(0, 0, bmp.width, bmp.height).data;
      return { width: bmp.width, height: bmp.height, rgba: Array.from(data) };
    }, b64);
    return {
      width: decoded.width,
      height: decoded.height,
      rgba: Uint8Array.from(decoded.rgba),
    };
  } finally {
    await ctx.close();
  }
}

function lumaAt(rgba: Uint8Array, idx: number): number {
  return (0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2]) / 255;
}

function computeFrameStats(img: DecodedImage, excludeRect?: Rect | null): { meanLuma: number; lumaStd: number } {
  const { width, height, rgba } = img;
  let sum = 0;
  let sumSq = 0;
  let count = 0;

  const ex0 = excludeRect ? Math.floor(excludeRect.x) : -1;
  const ey0 = excludeRect ? Math.floor(excludeRect.y) : -1;
  const ex1 = excludeRect ? Math.ceil(excludeRect.x + excludeRect.width) : -1;
  const ey1 = excludeRect ? Math.ceil(excludeRect.y + excludeRect.height) : -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (excludeRect && x >= ex0 && x < ex1 && y >= ey0 && y < ey1) continue;
      const l = lumaAt(rgba, (y * width + x) * 4);
      sum += l;
      sumSq += l * l;
      count++;
    }
  }
  if (count === 0) return { meanLuma: 0, lumaStd: 0 };
  const mean = sum / count;
  const variance = Math.max(0, sumSq / count - mean * mean);
  return { meanLuma: mean, lumaStd: Math.sqrt(variance) };
}

function downsampleLuma(img: DecodedImage, tw = 64, th = 36): Float32Array {
  const out = new Float32Array(tw * th);
  const { width, height, rgba } = img;
  for (let ty = 0; ty < th; ty++) {
    const y0 = Math.floor((ty * height) / th);
    const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * height) / th));
    for (let tx = 0; tx < tw; tx++) {
      const x0 = Math.floor((tx * width) / tw);
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * width) / tw));
      let acc = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          acc += lumaAt(rgba, (y * width + x) * 4);
          n++;
        }
      }
      out[ty * tw + tx] = n > 0 ? acc / n : 0;
    }
  }
  return out;
}

function thumbDiff(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
  return sum / n;
}

function resampleRgba(img: DecodedImage, targetW: number, targetH: number): DecodedImage {
  if (img.width === targetW && img.height === targetH) return img;
  const rgba = new Uint8Array(targetW * targetH * 4);
  for (let ty = 0; ty < targetH; ty++) {
    const y0 = Math.floor((ty * img.height) / targetH);
    const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * img.height) / targetH));
    for (let tx = 0; tx < targetW; tx++) {
      const x0 = Math.floor((tx * img.width) / targetW);
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * img.width) / targetW));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * img.width + x) * 4;
          r += img.rgba[i];
          g += img.rgba[i + 1];
          b += img.rgba[i + 2];
          a += img.rgba[i + 3];
          n++;
        }
      }
      const d = (ty * targetW + tx) * 4;
      rgba[d] = Math.round(r / n);
      rgba[d + 1] = Math.round(g / n);
      rgba[d + 2] = Math.round(b / n);
      rgba[d + 3] = Math.round(a / n);
    }
  }
  return { width: targetW, height: targetH, rgba };
}

function computeRgbDiff(actual: DecodedImage, ref: DecodedImage): { meanAbsRgb: number; p95AbsRgb: number } {
  const aligned = resampleRgba(actual, ref.width, ref.height);
  const pixels = ref.width * ref.height;
  // Exact histogram of per-pixel |ΔR| + |ΔG| + |ΔB| (integer range 0..765) for O(N) p95
  const hist = new Uint32Array(766);
  let totalAbs = 0;

  for (let i = 0; i < pixels; i++) {
    const o = i * 4;
    const sum3 =
      Math.abs(aligned.rgba[o] - ref.rgba[o]) +
      Math.abs(aligned.rgba[o + 1] - ref.rgba[o + 1]) +
      Math.abs(aligned.rgba[o + 2] - ref.rgba[o + 2]);
    totalAbs += sum3;
    hist[sum3]++;
  }

  const meanAbsRgb = totalAbs / (pixels * 3 * 255);
  const p95Rank = Math.ceil(pixels * 0.95);
  let cumulative = 0;
  let p95Sum3 = 0;
  for (let b = 0; b <= 765; b++) {
    cumulative += hist[b];
    if (cumulative >= p95Rank) {
      p95Sum3 = b;
      break;
    }
  }
  const p95AbsRgb = p95Sum3 / (3 * 255);
  return { meanAbsRgb, p95AbsRgb };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function waitFrames(page: Page, count: number): Promise<void> {
  await page.evaluate(async (n: number) => {
    for (let i = 0; i < n; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, count);
}

async function readShowcaseSnapshot(page: Page): Promise<ShowcaseSnapshot> {
  return page.evaluate(() => {
    const api = (window as unknown as { __SHOWCASE__?: Record<string, unknown> }).__SHOWCASE__;
    if (!api || typeof api !== 'object') {
      return {
        present: false,
        hasSetMood: false,
        hasSetPost: false,
        hasSetQuality: false,
        hasJumpPreset: false,
      };
    }
    return {
      present: true,
      ready: typeof api.ready === 'boolean' ? api.ready : undefined,
      error: typeof api.error === 'string' ? api.error : undefined,
      backend: typeof api.backend === 'string' ? api.backend : undefined,
      quality: typeof api.quality === 'string' ? api.quality : undefined,
      dpr: typeof api.dpr === 'number' ? api.dpr : undefined,
      canvasWidth: typeof api.canvasWidth === 'number' ? api.canvasWidth : undefined,
      canvasHeight: typeof api.canvasHeight === 'number' ? api.canvasHeight : undefined,
      loadMs: typeof api.loadMs === 'number' ? api.loadMs : undefined,
      fps: typeof api.fps === 'number' ? api.fps : undefined,
      drawCalls: typeof api.drawCalls === 'number' ? api.drawCalls : undefined,
      triangles: typeof api.triangles === 'number' ? api.triangles : undefined,
      reflectPasses: typeof api.reflectPasses === 'number' ? api.reflectPasses : undefined,
      mood: typeof api.mood === 'string' ? api.mood : undefined,
      post: typeof api.post === 'boolean' ? api.post : undefined,
      preset: typeof api.preset === 'string' ? api.preset : undefined,
      presets: Array.isArray(api.presets)
        ? api.presets.filter((x): x is string => typeof x === 'string')
        : undefined,
      hasSetMood: typeof api.setMood === 'function',
      hasSetPost: typeof api.setPost === 'function',
      hasSetQuality: typeof api.setQuality === 'function',
      hasJumpPreset: typeof api.jumpPreset === 'function',
    };
  });
}

async function getHudRectScaled(page: Page, dpr: number): Promise<Rect | null> {
  const rect = await page.evaluate(() => {
    const hud = document.getElementById('hud');
    if (!hud) return null;
    const style = getComputedStyle(hud);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.05) {
      return null;
    }
    const r = hud.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  if (!rect) return null;
  return {
    x: rect.x * dpr,
    y: rect.y * dpr,
    width: rect.width * dpr,
    height: rect.height * dpr,
  };
}

async function measureSteadyFps(page: Page, windows: number, windowMs: number): Promise<number[]> {
  return page.evaluate(
    async ({ count, durationMs }: { count: number; durationMs: number }) => {
      const samples: number[] = [];
      for (let w = 0; w < count; w++) {
        const start = await new Promise<number>((r) => requestAnimationFrame(r));
        let frames = 0;
        let elapsed = 0;
        while (elapsed < durationMs) {
          const now = await new Promise<number>((r) => requestAnimationFrame(r));
          frames++;
          elapsed = now - start;
        }
        samples.push(Math.round((frames * 1000) / elapsed));
      }
      return samples;
    },
    { count: windows, durationMs: windowMs },
  );
}

function buildScreenshotPath(
  basePath: string,
  totalRuns: number,
  htmlRel: string,
  backend: BackendId,
  res: ResolutionSpec,
): string {
  if (totalRuns === 1) return path.resolve(ROOT, basePath);
  const parsed = path.parse(path.resolve(ROOT, basePath));
  const slug = path.basename(htmlRel, path.extname(htmlRel));
  const ext = parsed.ext || '.png';
  return path.join(parsed.dir, `${parsed.name}-${slug}-${backend}-${res.width}x${res.height}@${res.dpr}x${ext}`);
}

async function runSingleVerification(params: {
  browser: Browser;
  htmlRel: string;
  htmlAbs: string;
  backend: BackendId;
  res: ResolutionSpec;
  isFirstResForBackend: boolean;
  totalRuns: number;
  opts: CliOptions;
  refImage: DecodedImage | null;
}): Promise<RunResult> {
  const { browser, htmlRel, htmlAbs, backend, res, isFirstResForBackend, totalRuns, opts, refImage } = params;

  const context = await browser.newContext({
    viewport: { width: res.width, height: res.height },
    deviceScaleFactor: res.dpr,
  });
  const page = await context.newPage();

  const externalRequests: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const shaderWarnings: string[] = [];
  const otherWarnings: string[] = [];
  const checks: CheckRecord[] = [];

  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:')) {
      externalRequests.push(url);
    }
  });
  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (type === 'error') {
      consoleErrors.push(text);
    } else if (type === 'warning') {
      if (SHADER_WARNING_RE.test(text)) shaderWarnings.push(text);
      else otherWarnings.push(text);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err instanceof Error ? err.message : String(err));
  });

  const fileUrl = pathToFileURL(htmlAbs);
  if (backend === 'webgl') fileUrl.searchParams.set('backend', 'webgl');
  if (opts.noHud) fileUrl.searchParams.set('hud', '0');
  if (opts.staticMode) fileUrl.searchParams.set('static', '1');

  const navStart = performance.now();
  await page.goto(fileUrl.href, { waitUntil: 'domcontentloaded', timeout: 60000 });

  // Wait for R7 __SHOWCASE__.ready OR fallback canvas readiness for legacy showcase
  const readyState = await page.evaluate(async () => {
    const deadline = performance.now() + 45000;
    let sawHook = false;
    while (performance.now() < deadline) {
      const api = (window as unknown as { __SHOWCASE__?: { ready?: boolean; error?: string } }).__SHOWCASE__;
      if (api) {
        sawHook = true;
        if (api.error) return { mode: 'r7', ready: false, error: api.error };
        if (api.ready === true) return { mode: 'r7', ready: true };
      } else {
        const canvas = document.querySelector('canvas');
        if (canvas && canvas.width > 0 && canvas.height > 0 && performance.now() > 1500) {
          // Give R7 bootstrap up to 2.5s before treating as legacy without __SHOWCASE__
          if (performance.now() > 2500) {
            return { mode: 'legacy', ready: true };
          }
        }
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    const canvas = document.querySelector('canvas');
    if (!sawHook && canvas && canvas.width > 0 && canvas.height > 0) {
      return { mode: 'legacy', ready: true };
    }
    return { mode: sawHook ? 'r7' : 'legacy', ready: false, error: 'Timed out waiting for showcase ready' };
  });

  const wallLoadMs = Math.round(performance.now() - navStart);

  if (!readyState.ready) {
    checks.push({ id: 'ready', pass: false, detail: readyState.error ?? 'Showcase failed to become ready' });
  }

  // Warm-up frames for steady-state rendering
  await page.waitForTimeout(opts.quick ? 400 : 800);
  await waitFrames(page, 4);

  const snap = await readShowcaseSnapshot(page);
  const loadMs = snap.loadMs && snap.loadMs > 0 ? snap.loadMs : wallLoadMs;

  // Backend honesty check (strict on R7 showcases exposing __SHOWCASE__.backend)
  const expectedBackend = backend === 'webgpu' ? 'WebGPU' : 'WebGL2';
  const activeBackend = snap.backend ?? `${expectedBackend} (legacy)`;
  if (snap.present && snap.backend) {
    const backendMatch = snap.backend.toLowerCase() === expectedBackend.toLowerCase();
    checks.push({
      id: 'backend-honesty',
      pass: backendMatch,
      detail: backendMatch
        ? `${snap.backend}`
        : `Expected ${expectedBackend}, got ${snap.backend}`,
    });
  }

  // Measure steady-state FPS via median of 500ms rAF windows
  const fpsSamples = await measureSteadyFps(page, opts.quick ? 2 : 3, 500);
  const steadyFps = Math.round(median(fpsSamples));

  // Refresh drawCalls / triangles after steady-state window
  const steadySnap = await readShowcaseSnapshot(page);
  const canvasDims = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    return c ? { w: c.width, h: c.height } : { w: 0, h: 0 };
  });
  const backingW = steadySnap.canvasWidth ?? canvasDims.w;
  const backingH = steadySnap.canvasHeight ?? canvasDims.h;
  const backingSize = `${backingW}x${backingH}`;

  // Capture primary screenshot for non-blank check, optional save, and optional --ref diff
  const shotBuf = await page.screenshot({ type: 'png' });
  const shotImg = await decodePng(shotBuf, browser);
  const hudRect = await getHudRectScaled(page, res.dpr);
  const frameStats = computeFrameStats(shotImg, hudRect);
  const nonBlankPass = frameStats.meanLuma > 0.03 && frameStats.lumaStd > 0.02;
  checks.push({
    id: 'non-blank',
    pass: nonBlankPass,
    detail: `mean=${frameStats.meanLuma.toFixed(4)} std=${frameStats.lumaStd.toFixed(4)}`,
  });

  let screenshotPath: string | undefined;
  if (opts.screenshot) {
    screenshotPath = buildScreenshotPath(opts.screenshot, totalRuns, htmlRel, backend, res);
    fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
    fs.writeFileSync(screenshotPath, shotBuf);
  }

  let refDiff: RunResult['refDiff'];
  if (opts.ref && refImage) {
    const { meanAbsRgb, p95AbsRgb } = computeRgbDiff(shotImg, refImage);
    const diffPass = meanAbsRgb <= opts.maxDiff;
    refDiff = {
      refPath: opts.ref,
      meanAbsRgb: Number(meanAbsRgb.toFixed(5)),
      p95AbsRgb: Number(p95AbsRgb.toFixed(5)),
      maxDiff: opts.maxDiff,
      pass: diffPass,
    };
    checks.push({
      id: 'ref-parity',
      pass: diffPass,
      detail: `mean|ΔRGB|=${meanAbsRgb.toFixed(4)} p95=${p95AbsRgb.toFixed(4)} (max ${opts.maxDiff})`,
    });
  }

  // Optional FPS floor assertions
  const isRetinaRes = res.dpr >= 2 || backingW * backingH >= 2560 * 1440;
  const is720Res = res.dpr <= 1 && res.width <= 1280 && res.height <= 720;
  if (opts.minFps720 !== undefined && is720Res) {
    const pass = steadyFps >= opts.minFps720;
    checks.push({
      id: 'min-fps-720',
      pass,
      detail: `${steadyFps} FPS (min ${opts.minFps720})`,
    });
  }
  if (opts.minFpsRetina !== undefined && isRetinaRes) {
    const pass = steadyFps >= opts.minFpsRetina;
    checks.push({
      id: 'min-fps-retina',
      pass,
      detail: `${steadyFps} FPS (min ${opts.minFpsRetina})`,
    });
  }

  // Interactive checks
  const interactionTags: string[] = [];
  if (opts.interact) {
    const runFullInteract = isFirstResForBackend;

    if (runFullInteract) {
      // 1. Camera presets
      const presetIds = await page.evaluate(() => {
        const api = (window as unknown as { __SHOWCASE__?: { presets?: string[]; jumpPreset?: (id: string) => void } })
          .__SHOWCASE__;
        if (api?.presets && Array.isArray(api.presets) && api.presets.length > 0) {
          return { mode: 'api' as const, ids: api.presets };
        }
        const dataButtons = Array.from(document.querySelectorAll<HTMLElement>('[data-preset]'))
          .map((el) => el.dataset.preset ?? '')
          .filter(Boolean);
        if (dataButtons.length > 0) {
          return {
            mode: typeof api?.jumpPreset === 'function' ? ('api' as const) : ('dom' as const),
            ids: dataButtons,
          };
        }
        const legacyButtons = Array.from(document.querySelectorAll<HTMLElement>('.preset-btn'));
        if (legacyButtons.length > 0) {
          return { mode: 'legacy' as const, ids: legacyButtons.map((_, idx) => String(idx)) };
        }
        return { mode: 'none' as const, ids: [] as string[] };
      });

      if (presetIds.ids.length >= 2) {
        const thumbs: { id: string; thumb: Float32Array; mean: number; std: number }[] = [];
        for (const pid of presetIds.ids) {
          if (presetIds.mode === 'api') {
            await page.evaluate((id: string) => {
              const api = (window as unknown as { __SHOWCASE__?: { jumpPreset?: (id: string) => void } }).__SHOWCASE__;
              api?.jumpPreset?.(id);
            }, pid);
          } else if (presetIds.mode === 'dom') {
            await page.click(`[data-preset="${pid}"]`);
          } else {
            await page.locator('.preset-btn').nth(Number(pid)).click();
          }
          await waitFrames(page, 4);
          const pImg = await decodePng(await page.screenshot({ type: 'png' }), browser);
          const pStats = computeFrameStats(pImg, hudRect);
          thumbs.push({
            id: pid,
            thumb: downsampleLuma(pImg),
            mean: pStats.meanLuma,
            std: pStats.lumaStd,
          });
        }

        const allNonBlank = thumbs.every((t) => t.mean > 0.03 && t.std > 0.02);
        let minPairDiff = Infinity;
        let minPair = '';
        for (let a = 0; a < thumbs.length; a++) {
          for (let b = a + 1; b < thumbs.length; b++) {
            const d = thumbDiff(thumbs[a].thumb, thumbs[b].thumb);
            if (d < minPairDiff) {
              minPairDiff = d;
              minPair = `${thumbs[a].id}~${thumbs[b].id}`;
            }
          }
        }
        const distinctThreshold = presetIds.mode === 'legacy' ? 0.01 : 0.02;
        const presetsPass = allNonBlank && minPairDiff >= distinctThreshold;
        checks.push({
          id: 'presets',
          pass: presetsPass,
          detail: `${thumbs.length} presets, minPairDiff=${minPairDiff.toFixed(4)} (${minPair})`,
        });
        interactionTags.push(presetsPass ? `presets(${thumbs.length})` : 'presets:FAIL');

        // Restore first preset
        if (presetIds.mode === 'api') {
          await page.evaluate((id: string) => {
            (window as unknown as { __SHOWCASE__?: { jumpPreset?: (id: string) => void } }).__SHOWCASE__?.jumpPreset?.(id);
          }, presetIds.ids[0]);
        } else if (presetIds.mode === 'dom') {
          await page.click(`[data-preset="${presetIds.ids[0]}"]`);
        } else {
          await page.locator('.preset-btn').first().click();
        }
        await waitFrames(page, 6);
      }

      // 2. Orbit drag (+ reflector cache idle/drag check when exposed)
      await page.waitForTimeout(350);
      await waitFrames(page, 3);
      const rpBeforeIdle = (await readShowcaseSnapshot(page)).reflectPasses;
      await page.waitForTimeout(300);
      await waitFrames(page, 3);
      const rpAfterIdle = (await readShowcaseSnapshot(page)).reflectPasses;

      const preDragImg = await decodePng(await page.screenshot({ type: 'png' }), browser);
      const preDragThumb = downsampleLuma(preDragImg);

      const startX = Math.round(res.width * 0.68);
      const startY = Math.round(res.height * 0.52);
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX + 220, startY - 40, { steps: 12 });
      await page.mouse.up();
      await waitFrames(page, 6);

      const rpAfterDrag = (await readShowcaseSnapshot(page)).reflectPasses;
      const postDragImg = await decodePng(await page.screenshot({ type: 'png' }), browser);
      const orbitDelta = thumbDiff(preDragThumb, downsampleLuma(postDragImg));
      const orbitPass = orbitDelta > 0.02;
      checks.push({
        id: 'orbit-drag',
        pass: orbitPass,
        detail: `Δluma=${orbitDelta.toFixed(4)}`,
      });
      interactionTags.push(orbitPass ? 'orbit' : 'orbit:FAIL');

      if (rpBeforeIdle !== undefined && rpAfterIdle !== undefined && rpAfterDrag !== undefined) {
        const idleDelta = rpAfterIdle - rpBeforeIdle;
        const dragDelta = rpAfterDrag - rpAfterIdle;
        const reflectCachePass = idleDelta === 0 && dragDelta > 0;
        checks.push({
          id: 'reflector-cache',
          pass: reflectCachePass,
          detail: `idleΔ=${idleDelta}, dragΔ=${dragDelta}`,
        });
        interactionTags.push(reflectCachePass ? 'reflect' : 'reflect:FAIL');
      }

      // Restore hero view before post/mood checks
      if (presetIds.ids.length > 0 && presetIds.mode === 'api') {
        await page.evaluate((id: string) => {
          (window as unknown as { __SHOWCASE__?: { jumpPreset?: (id: string) => void } }).__SHOWCASE__?.jumpPreset?.(id);
        }, presetIds.ids[0]);
        await waitFrames(page, 5);
      }

      // 3. Post toggle (when present)
      const hasPostControl = steadySnap.hasSetPost || (await page.locator('#post').count()) > 0;
      if (hasPostControl) {
        const postOnImg = await decodePng(await page.screenshot({ type: 'png' }), browser);
        if (steadySnap.hasSetPost) {
          await page.evaluate(() => {
            (window as unknown as { __SHOWCASE__?: { setPost?: (on: boolean) => void } }).__SHOWCASE__?.setPost?.(false);
          });
        } else {
          await page.click('#post');
        }
        await waitFrames(page, 4);
        const postOffImg = await decodePng(await page.screenshot({ type: 'png' }), browser);
        const postDelta = thumbDiff(downsampleLuma(postOnImg), downsampleLuma(postOffImg));
        const postOffState = (await readShowcaseSnapshot(page)).post;

        if (steadySnap.hasSetPost) {
          await page.evaluate(() => {
            (window as unknown as { __SHOWCASE__?: { setPost?: (on: boolean) => void } }).__SHOWCASE__?.setPost?.(true);
          });
        } else {
          await page.click('#post');
        }
        await waitFrames(page, 4);
        const postRestoredState = (await readShowcaseSnapshot(page)).post;
        const postPass = postDelta >= 0.008 && postOffState === false && postRestoredState === true;
        checks.push({
          id: 'post-toggle',
          pass: postPass,
          detail: `Δluma=${postDelta.toFixed(4)} off=${String(postOffState)} on=${String(postRestoredState)}`,
        });
        interactionTags.push(postPass ? 'post' : 'post:FAIL');
      }

      // 4. Mood toggle (when present)
      const hasMoodControl = steadySnap.hasSetMood || (await page.locator('#mood').count()) > 0;
      if (hasMoodControl) {
        const moodBefore = (await readShowcaseSnapshot(page)).mood;
        const moodOnImg = await decodePng(await page.screenshot({ type: 'png' }), browser);
        await page.click('#mood');
        await waitFrames(page, 5);
        const moodSwitched = (await readShowcaseSnapshot(page)).mood;
        const moodSwitchedImg = await decodePng(await page.screenshot({ type: 'png' }), browser);
        const moodDelta = thumbDiff(downsampleLuma(moodOnImg), downsampleLuma(moodSwitchedImg));

        await page.click('#mood');
        await waitFrames(page, 5);
        const moodRestored = (await readShowcaseSnapshot(page)).mood;
        const moodPass = moodDelta >= 0.015 && moodSwitched !== moodBefore && moodRestored === moodBefore;
        checks.push({
          id: 'mood-toggle',
          pass: moodPass,
          detail: `Δluma=${moodDelta.toFixed(4)} (${String(moodBefore)}->${String(moodSwitched)}->${String(moodRestored)})`,
        });
        interactionTags.push(moodPass ? 'mood' : 'mood:FAIL');
      }

      // 5. HUD hide / show toggle (when present and not started with --no-hud)
      const hasHudToggle = !opts.noHud && (await page.locator('#hud').count()) > 0 && (await page.locator('#hide').count()) > 0;
      if (hasHudToggle) {
        await page.keyboard.press('h');
        await page.waitForTimeout(150);
        const hiddenNow = await page.evaluate(() => {
          const hud = document.getElementById('hud');
          if (!hud) return false;
          const style = getComputedStyle(hud);
          return (
            document.body.classList.contains('hud-hidden') ||
            hud.classList.contains('hidden') ||
            style.display === 'none' ||
            Number(style.opacity) < 0.05
          );
        });
        await page.keyboard.press('h');
        await page.waitForTimeout(150);
        const shownAgain = await page.evaluate(() => {
          const hud = document.getElementById('hud');
          if (!hud) return false;
          const style = getComputedStyle(hud);
          return (
            !document.body.classList.contains('hud-hidden') &&
            !hud.classList.contains('hidden') &&
            style.display !== 'none'
          );
        });
        const hudPass = hiddenNow && shownAgain;
        checks.push({
          id: 'hud-toggle',
          pass: hudPass,
          detail: `hidden=${String(hiddenNow)} restored=${String(shownAgain)}`,
        });
        interactionTags.push(hudPass ? 'hud' : 'hud:FAIL');
      }
    }

    // 6. Quality / DPR toggle (run on first resolution AND always on Retina >=2x to verify real backing-buffer DPR scaling)
    const hasQualityControl = steadySnap.hasSetQuality || (await page.locator('#quality').count()) > 0;
    if (hasQualityControl && (runFullInteract || isRetinaRes)) {
      const states: { quality?: string; dpr?: number; w?: number; h?: number }[] = [];
      for (const mode of ['native', 'balanced', 'perf', 'native'] as const) {
        await page.evaluate((m: string) => {
          const api = (window as unknown as { __SHOWCASE__?: { setQuality?: (q: string) => void } }).__SHOWCASE__;
          api?.setQuality?.(m);
        }, mode);
        await waitFrames(page, 3);
        const s = await readShowcaseSnapshot(page);
        states.push({ quality: s.quality, dpr: s.dpr, w: s.canvasWidth, h: s.canvasHeight });
      }
      const modeCycleOk =
        states[0].quality === 'native' &&
        states[1].quality === 'balanced' &&
        states[2].quality === 'perf' &&
        states[3].quality === 'native';
      const dprScaleOk =
        res.dpr >= 2
          ? (states[0].dpr ?? 0) >= 1.99 &&
            Math.abs((states[1].dpr ?? 0) - 1.5) < 0.05 &&
            Math.abs((states[2].dpr ?? 0) - 1.0) < 0.05 &&
            (states[3].dpr ?? 0) >= 1.99 &&
            (states[0].w ?? 0) > (states[1].w ?? 0) &&
            (states[1].w ?? 0) > (states[2].w ?? 0) &&
            states[0].w === states[3].w
          : true;
      const qualityPass = modeCycleOk && dprScaleOk;
      checks.push({
        id: 'quality-dpr',
        pass: qualityPass,
        detail: states.map((s) => `${s.quality ?? '?'}@${s.dpr ?? '?'}x(${s.w ?? 0}x${s.h ?? 0})`).join(' -> '),
      });
      interactionTags.push(qualityPass ? (res.dpr >= 2 ? 'dpr(2->1.5->1)' : 'quality') : 'quality:FAIL');
    }
  }

  // Hard invariant checks (evaluated after all interactions so late errors/requests are caught)
  checks.push({
    id: 'zero-external-network',
    pass: externalRequests.length === 0,
    detail: externalRequests.length === 0 ? '0 external' : `${externalRequests.length}: ${externalRequests.join(', ')}`,
  });
  checks.push({
    id: 'zero-console-errors',
    pass: consoleErrors.length === 0,
    detail: consoleErrors.length === 0 ? '0 errors' : `${consoleErrors.length} error(s)`,
  });
  checks.push({
    id: 'zero-page-errors',
    pass: pageErrors.length === 0,
    detail: pageErrors.length === 0 ? '0 pageErrors' : `${pageErrors.length} pageError(s)`,
  });
  checks.push({
    id: 'zero-shader-warnings',
    pass: shaderWarnings.length === 0,
    detail: shaderWarnings.length === 0 ? '0 shader warnings' : `${shaderWarnings.length} shader warning(s)`,
  });

  await context.close();

  const pass = checks.every((c) => c.pass);
  return {
    html: htmlRel,
    requestedBackend: backend,
    activeBackend,
    resolution: res.label,
    backingSize,
    loadMs,
    steadyFps,
    fpsSamples,
    drawCalls: steadySnap.drawCalls ?? null,
    triangles: steadySnap.triangles ?? null,
    externalRequests,
    consoleErrors,
    pageErrors,
    shaderWarnings,
    otherWarnings,
    meanLuma: Number(frameStats.meanLuma.toFixed(4)),
    lumaStd: Number(frameStats.lumaStd.toFixed(4)),
    interactionsSummary: opts.interact
      ? interactionTags.length > 0
        ? interactionTags.join(',')
        : 'none'
      : 'skipped',
    refDiff,
    screenshotPath,
    checks,
    pass,
  };
}

function formatDrawsTris(draws: number | null, tris: number | null): string {
  if (draws === null && tris === null) return 'n/a';
  const dStr = draws !== null ? String(draws) : '?';
  const tStr = tris !== null ? `${(tris / 1e6).toFixed(2)}M` : '?';
  return `${dStr}/${tStr}`;
}

function printSummaryTable(results: RunResult[], log: (line: string) => void): void {
  const headers = [
    'Showcase',
    'Backend',
    'Res / DPR',
    'Load',
    'FPS',
    'Draws/Tris',
    'Net',
    'Err/Warn',
    'Interactions',
    'Result',
  ];

  const rows = results.map((r) => [
    path.basename(r.html),
    r.activeBackend,
    `${r.resolution} (${r.backingSize})`,
    `${r.loadMs}ms`,
    `${r.steadyFps}`,
    formatDrawsTris(r.drawCalls, r.triangles),
    String(r.externalRequests.length),
    `${r.consoleErrors.length + r.pageErrors.length}/${r.shaderWarnings.length}`,
    r.interactionsSummary,
    r.pass ? 'PASS' : 'FAIL',
  ]);

  const widths = headers.map((h, col) => Math.max(h.length, ...rows.map((row) => row[col].length)));
  const border = `+${widths.map((w) => '-'.repeat(w + 2)).join('+')}+`;
  const renderRow = (cols: string[]) =>
    `| ${cols.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;

  log(border);
  log(renderRow(headers));
  log(border);
  for (const row of rows) log(renderRow(row));
  log(border);

  for (const r of results) {
    if (r.refDiff) {
      log(
        `  [ref-parity] ${path.basename(r.html)} (${r.activeBackend} ${r.resolution}): ` +
          `mean|ΔRGB|=${r.refDiff.meanAbsRgb.toFixed(4)}, p95|ΔRGB|=${r.refDiff.p95AbsRgb.toFixed(4)} ` +
          `(max ${r.refDiff.maxDiff}) -> ${r.refDiff.pass ? 'PASS' : 'FAIL'}`,
      );
    }
    if (r.screenshotPath) {
      log(`  [screenshot] ${path.relative(ROOT, r.screenshotPath)}`);
    }
    if (r.otherWarnings.length > 0) {
      log(`  [non-shader warnings] ${path.basename(r.html)} (${r.activeBackend}): ${r.otherWarnings.join(' | ')}`);
    }
    if (!r.pass) {
      const failed = r.checks.filter((c) => !c.pass);
      log(`  [FAIL details] ${path.basename(r.html)} (${r.activeBackend} ${r.resolution}):`);
      for (const f of failed) {
        log(`    - ${f.id}: ${f.detail}`);
      }
      for (const e of r.consoleErrors) log(`    - console.error: ${e}`);
      for (const e of r.pageErrors) log(`    - pageerror: ${e}`);
      for (const w of r.shaderWarnings) log(`    - shader warning: ${w}`);
    }
  }
}

async function main(): Promise<void> {
  let opts: CliOptions;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    console.error('Run with --help for usage.');
    process.exit(1);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  if (opts.htmls.length === 0) {
    console.error('ERROR: Specify at least one --html <path> or --all.');
    console.error('Run with --help for usage.');
    process.exit(1);
  }

  // Validate all target HTML paths and optional --ref PNG path up front
  const targets: { rel: string; abs: string }[] = [];
  for (const h of opts.htmls) {
    const abs = path.resolve(ROOT, h);
    if (!fs.existsSync(abs)) {
      console.error(`ERROR: Showcase HTML file does not exist -> ${h}`);
      process.exit(1);
    }
    targets.push({ rel: path.relative(ROOT, abs) || h, abs });
  }

  let refBuf: Buffer | null = null;
  if (opts.ref) {
    const refAbs = path.resolve(ROOT, opts.ref);
    if (!fs.existsSync(refAbs)) {
      console.error(`ERROR: Reference PNG does not exist -> ${opts.ref}`);
      process.exit(1);
    }
    refBuf = fs.readFileSync(refAbs);
  }

  const log = (line: string): void => {
    if (opts.json) console.error(line);
    else console.log(line);
  };

  const totalRuns = targets.length * opts.backends.length * opts.resolutions.length;
  log(
    `Verifying ${targets.length} showcase(s) × ${opts.backends.length} backend(s) × ${opts.resolutions.length} resolution(s) ` +
      `(${totalRuns} file:// runs)...`,
  );

  const browser = await chromium.launch({
    args: [
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  });

  const results: RunResult[] = [];
  try {
    const refImage = refBuf ? await decodePng(refBuf, browser) : null;

    for (const target of targets) {
      for (const backend of opts.backends) {
        for (let ri = 0; ri < opts.resolutions.length; ri++) {
          const res = opts.resolutions[ri];
          const r = await runSingleVerification({
            browser,
            htmlRel: target.rel,
            htmlAbs: target.abs,
            backend,
            res,
            isFirstResForBackend: ri === 0,
            totalRuns,
            opts,
            refImage,
          });
          results.push(r);
        }
      }
    }
  } finally {
    await browser.close();
  }

  printSummaryTable(results, log);

  const allPassed = results.every((r) => r.pass);
  const summary = {
    generatedAt: new Date().toISOString(),
    pass: allPassed,
    totalRuns: results.length,
    passedRuns: results.filter((r) => r.pass).length,
    failedRuns: results.filter((r) => !r.pass).length,
    runs: results,
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(
      allPassed
        ? `\nPASS: All ${results.length}/${results.length} dual-backend file:// showcase verification runs passed.`
        : `\nFAIL: ${summary.failedRuns}/${results.length} showcase verification run(s) failed.`,
    );
  }

  if (!allPassed) {
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error('FATAL:', err);
  process.exit(1);
});
