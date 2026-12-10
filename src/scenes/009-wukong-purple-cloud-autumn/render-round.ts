import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer } from 'vite';

const SCENE_REL = 'src/scenes/009-wukong-purple-cloud-autumn';
const SCENE_ROOT = path.resolve(process.cwd(), SCENE_REL);
const PRIMARY_REF =
  '/Users/moyu/Library/Application Support/orca/agy-sessions/74d3adb7a771f644a91ebeb4599ae63a/brain/41b3036c-d33f-470b-8ee6-15989b20172a/scratch/wukong-refs/steam_2.jpg';

const SHADER_WARN_RE = /(shader|webgl|webgpu|wgsl|glsl|feedback loop|framebuffer|invalid operation|compile|validation)/i;

interface FrameLumaStats {
  mean: number;
  nearBlackFrac: number;
  clipFrac: number;
  warmFrac: number;
  coolFrac: number;
}

async function measureLuma(page: Page, pngBuf: Buffer): Promise<FrameLumaStats> {
  const b64 = `data:image/png;base64,${pngBuf.toString('base64')}`;
  return page.evaluate(async (url: string) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = 320;
    const h = 180;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const n = w * h;
    let sumL = 0;
    let nearBlack = 0;
    let clipped = 0;
    let warm = 0;
    let cool = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i] / 255;
      const g = d[i + 1] / 255;
      const b = d[i + 2] / 255;
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumL += l;
      if (l < 0.02) nearBlack++;
      if (l > 0.98) clipped++;
      if (r - b > 0.08 && l > 0.06) warm++;
      if (b - r > 0.04 && l > 0.06) cool++;
    }
    return {
      mean: +(sumL / n).toFixed(4),
      nearBlackFrac: +(nearBlack / n).toFixed(4),
      clipFrac: +(clipped / n).toFixed(4),
      warmFrac: +(warm / n).toFixed(4),
      coolFrac: +(cool / n).toFixed(4),
    };
  }, b64);
}

async function renderComposite(
  browser: Browser,
  cells: Array<{ label: string; imgPath: string }>,
  cols: number,
  outPath: string,
  cellW = 640,
  cellH = 360,
): Promise<void> {
  const rows = Math.ceil(cells.length / cols);
  const pad = 12;
  const labelH = 32;
  const totalW = cols * cellW + (cols + 1) * pad;
  const totalH = rows * (cellH + labelH) + (rows + 1) * pad;

  const items = cells.map((c) => {
    const ext = path.extname(c.imgPath).toLowerCase();
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
    const b64 = fs.readFileSync(c.imgPath).toString('base64');
    return `<div class="cell"><img src="data:${mime};base64,${b64}"><div class="label">${c.label}</div></div>`;
  });

  const html = `<!doctype html><html><head><style>
    body { margin: 0; background: #141210; color: #f4ebd8; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    .grid { display: grid; grid-template-columns: repeat(${cols}, ${cellW}px); gap: ${pad}px; padding: ${pad}px; }
    .cell { display: flex; flex-direction: column; align-items: center; background: #211d18; border-radius: 6px; overflow: hidden; border: 1px solid #3c3226; }
    img { width: ${cellW}px; height: ${cellH}px; object-fit: cover; display: block; }
    .label { height: ${labelH}px; line-height: ${labelH}px; font-size: 14px; font-weight: 600; letter-spacing: 0.02em; color: #f6d58b; }
  </style></head><body><div class="grid">${items.join('')}</div></body></html>`;

  const ctx = await browser.newContext({ viewport: { width: totalW, height: totalH } });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(150);
  await page.screenshot({ path: outPath });
  await ctx.close();
}

async function run() {
  const args = process.argv.slice(2);
  const roundIdx = args.indexOf('--round');
  const roundArg = roundIdx >= 0 ? args[roundIdx + 1] : 'all';
  const rounds = roundArg === 'all' ? ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'] : roundArg.split(',');

  const server = await createServer({
    root: process.cwd(),
    server: { port: 5199, strictPort: false },
    logLevel: 'silent',
  });
  await server.listen();
  const port = (server.httpServer?.address() as { port: number } | null)?.port ?? 5199;
  const baseUrl = `http://localhost:${port}/${SCENE_REL}/index.html`;

  const browser = await chromium.launch({
    args: [
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  });

  async function capture(url: string, outPath: string, width = 1280, height = 720) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const shaderWarnings: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      else if (msg.type() === 'warning' && SHADER_WARN_RE.test(msg.text())) shaderWarnings.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(
      () => {
        const s = (window as unknown as { __RUNNER__?: { ready?: boolean; error?: string } }).__RUNNER__;
        return Boolean(s && (s.ready || s.error));
      },
      { timeout: 60000 },
    );
    await page.waitForTimeout(250);
    const state = await page.evaluate(() => (window as unknown as { __RUNNER__?: Record<string, unknown> }).__RUNNER__ ?? {});
    const pngBuf = await page.screenshot({ type: 'png' });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, pngBuf);
    const luma = await measureLuma(page, pngBuf);
    await ctx.close();
    return { state, luma, consoleErrors, pageErrors, shaderWarnings };
  }

  try {
    for (const r of rounds) {
      const outDir = path.join(SCENE_ROOT, r, 'renders');
      fs.mkdirSync(outDir, { recursive: true });
      const metrics: Record<string, unknown> = { round: r, captures: {} };

      if (r === 'r4') {
        const res = await capture(`${baseUrl}?round=r4`, path.join(outDir, 'lookdev-sheet.png'), 1440, 810);
        const resGl = await capture(`${baseUrl}?round=r4&backend=webgl`, path.join(outDir, 'lookdev-sheet-webgl.png'), 1280, 720);
        (metrics.captures as Record<string, unknown>).webgpu = res;
        (metrics.captures as Record<string, unknown>).webgl2 = resGl;
        console.log(
          `[R4 LookDev] WebGPU err=${res.consoleErrors.length}/${res.pageErrors.length} warn=${res.shaderWarnings.length} | WebGL2 err=${resGl.consoleErrors.length}/${resGl.pageErrors.length} warn=${resGl.shaderWarnings.length}`,
        );
      } else {
        const cams = r === 'r7' || r === 'r6' ? ['hero', 'closeup', 'top45', 'overview'] : ['hero'];
        for (const cam of cams) {
          const res = await capture(`${baseUrl}?round=${r}&cam=${cam}`, path.join(outDir, `${cam}.png`), 1280, 720);
          (metrics.captures as Record<string, unknown>)[cam] = res;
          const gates = res.state.gates as { pass?: boolean; passed?: number; total?: number } | undefined;
          console.log(
            `[${r.toUpperCase()} ${cam}] backend=${res.state.backend} draws=${res.state.drawCalls} tris=${res.state.triangles} luma=${res.luma.mean} warm=${res.luma.warmFrac} gates=${gates?.passed}/${gates?.total} err=${res.consoleErrors.length}/${res.pageErrors.length} warn=${res.shaderWarnings.length}`,
          );
        }
        if (r === 'r7') {
          const dusk = await capture(
            `${baseUrl}?round=r7&cam=hero&mood=crimsonDusk`,
            path.join(outDir, 'hero-crimson-dusk.png'),
            1280,
            720,
          );
          (metrics.captures as Record<string, unknown>).heroCrimsonDusk = dusk;
          const nopost = await capture(
            `${baseUrl}?round=r7&cam=hero&nopost=1`,
            path.join(outDir, 'hero-nopost.png'),
            1280,
            720,
          );
          (metrics.captures as Record<string, unknown>).heroNoPost = nopost;
          console.log(
            `[R7 dusk] luma=${dusk.luma.mean} | [R7 nopost] luma=${nopost.luma.mean}`,
          );
        }
      }

      fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(metrics, null, 2));
    }

    // Build R7 evolution-r1-r7.png and compare-ref-vs-3d.png if r7 renders exist
    const r7Dir = path.join(SCENE_ROOT, 'r7', 'renders');
    const r7Hero = path.join(r7Dir, 'hero.png');
    if (fs.existsSync(r7Hero)) {
      if (fs.existsSync(PRIMARY_REF)) {
        await renderComposite(
          browser,
          [
            { label: 'Official Reference (Black Myth: Wukong · steam_2.jpg)', imgPath: PRIMARY_REF },
            { label: 'Our R7 WebGPU Render (009-wukong-purple-cloud-autumn)', imgPath: r7Hero },
          ],
          2,
          path.join(r7Dir, 'compare-ref-vs-3d.png'),
          960,
          540,
        );
        console.log(`Wrote ${path.join(r7Dir, 'compare-ref-vs-3d.png')}`);
      }

      const evoCandidates: Array<{ label: string; imgPath: string }> = [
        { label: 'R1 · Whitebox & Scale', imgPath: path.join(SCENE_ROOT, 'r1/renders/hero.png') },
        { label: 'R2 · Silhouette Blockout', imgPath: path.join(SCENE_ROOT, 'r2/renders/hero.png') },
        { label: 'R3 · Clay Lighting & Lacy Shadows', imgPath: path.join(SCENE_ROOT, 'r3/renders/hero.png') },
        { label: 'R4 · Material LookDev Lab', imgPath: path.join(SCENE_ROOT, 'r4/renders/lookdev-sheet.png') },
        { label: 'R5 · PBR Integration & Q3 SSS', imgPath: path.join(SCENE_ROOT, 'r5/renders/hero.png') },
        { label: 'R6 · Dressing, Mist & Post', imgPath: path.join(SCENE_ROOT, 'r6/renders/hero.png') },
        { label: 'R7 · Golden Autumn Sun (60fps)', imgPath: path.join(SCENE_ROOT, 'r7/renders/hero.png') },
        { label: 'R7 · Crimson Dusk Mist Mood', imgPath: path.join(SCENE_ROOT, 'r7/renders/hero-crimson-dusk.png') },
      ].filter((c) => fs.existsSync(c.imgPath));

      if (evoCandidates.length >= 4) {
        await renderComposite(
          browser,
          evoCandidates,
          4,
          path.join(r7Dir, 'evolution-r1-r7.png'),
          640,
          360,
        );
        console.log(`Wrote ${path.join(r7Dir, 'evolution-r1-r7.png')}`);
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
