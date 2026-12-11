import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer } from 'vite';

interface LumaStats {
  mean: number;
  nearBlackFrac: number;
  clipFrac: number;
}

const SHADER_WARN_RE =
  /(shader|webgl|webgpu|wgsl|glsl|feedback loop|framebuffer|invalid operation|compile|validation)/i;

async function measureLuma(page: Page, pngBuf: Buffer): Promise<LumaStats> {
  const dataUrl = `data:image/png;base64,${pngBuf.toString('base64')}`;
  return page.evaluate(async (url: string) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = 320;
    const h = Math.max(1, Math.round((img.height / img.width) * w));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    let nearBlack = 0;
    let clipped = 0;
    const n = w * h;
    for (let i = 0; i < d.length; i += 4) {
      const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
      sum += l;
      if (l < 0.02) nearBlack++;
      if (l > 0.98) clipped++;
    }
    return {
      mean: Number((sum / n).toFixed(4)),
      nearBlackFrac: Number((nearBlack / n).toFixed(4)),
      clipFrac: Number((clipped / n).toFixed(4)),
    };
  }, dataUrl);
}

async function renderGrid(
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

  const imgs = cells.map((c) => {
    const ext = path.extname(c.imgPath).toLowerCase();
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
    const b64 = fs.readFileSync(c.imgPath).toString('base64');
    return `<div class="cell"><img src="data:${mime};base64,${b64}"><div class="label">${c.label}</div></div>`;
  });

  const html = `<!doctype html><html><head><style>
    body { margin: 0; background: #0c1018; color: #eef2f8; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    .grid { display: grid; grid-template-columns: repeat(${cols}, ${cellW}px); gap: ${pad}px; padding: ${pad}px; }
    .cell { display: flex; flex-direction: column; align-items: center; background: #161d29; border-radius: 6px; overflow: hidden; }
    img { width: ${cellW}px; height: ${cellH}px; object-fit: cover; display: block; }
    .label { height: ${labelH}px; line-height: ${labelH}px; font-size: 14px; font-weight: 600; letter-spacing: 0.03em; }
  </style></head><body><div class="grid">${imgs.join('')}</div></body></html>`;

  const ctx = await browser.newContext({ viewport: { width: totalW, height: totalH } });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(150);
  await page.screenshot({ path: outPath });
  await ctx.close();
}

async function run(): Promise<void> {
  const args = process.argv.slice(2);
  const roundsArgIdx = args.indexOf('--rounds');
  const rounds = roundsArgIdx >= 0 ? args[roundsArgIdx + 1].split(',') : ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'];

  const server = await createServer({
    root: process.cwd(),
    assetsInclude: ['**/*.glb'],
    server: { port: 5199, strictPort: false },
    logLevel: 'silent',
  });
  await server.listen();
  const actualPort = (server.httpServer?.address() as { port: number } | null)?.port ?? 5199;
  const baseUrl = `http://localhost:${actualPort}/src/scenes/012-hypercar-track-lookdev/index.html`;
  const sceneRoot = path.resolve(process.cwd(), 'src/scenes/012-hypercar-track-lookdev');

  const browser = await chromium.launch({
    args: [
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  });

  async function capture(
    round: string,
    view: string,
    outPath: string,
    opts: { backend?: 'webgpu' | 'webgl'; style?: string; swatch?: string } = {},
  ) {
    const backend = opts.backend ?? 'webgpu';
    const style = opts.style ?? 'wetNeon';
    const swatch = opts.swatch ?? 'rossoCorsa';
    const isLd = round === 'r4' || view === 'lookdev';
    const viewport = isLd ? { width: 1920, height: 1120 } : { width: 1280, height: 720 };
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const shaderWarnings: string[] = [];

    page.on('console', (m) => {
      const t = m.text();
      if (m.type() === 'error') consoleErrors.push(t);
      else if (m.type() === 'warning' && SHADER_WARN_RE.test(t)) shaderWarnings.push(t);
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const url = `${baseUrl}?round=${round}&view=${view}&style=${style}&swatch=${swatch}${backend === 'webgl' ? '&backend=webgl' : ''}`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => {
        const s = (window as unknown as { __HYPERCAR012__?: { ready?: boolean; error?: string } })
          .__HYPERCAR012__;
        return Boolean(s?.ready || s?.error);
      },
      { timeout: 60000 },
    );
    await page.waitForTimeout(120);
    const state = await page.evaluate(
      () => (window as unknown as { __HYPERCAR012__: Record<string, unknown> }).__HYPERCAR012__,
    );
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const png = await page.screenshot({ path: outPath, type: 'png' });
    const luma = await measureLuma(page, png);
    await ctx.close();

    return { state, luma, consoleErrors, pageErrors, shaderWarnings };
  }

  try {
    for (const r of rounds) {
      const outDir = path.join(sceneRoot, r, 'renders');
      fs.mkdirSync(outDir, { recursive: true });

      if (r === 'r4') {
        console.log(`[${r}] Capturing R4 Material LookDev sheet (WebGPU + WebGL2)...`);
        const gpu = await capture('r4', 'lookdev', path.join(outDir, 'lookdev-sheet.png'), { backend: 'webgpu' });
        const gl = await capture('r4', 'lookdev', path.join(outDir, 'lookdev-sheet-webgl2.png'), { backend: 'webgl' });
        fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify({ webgpu: gpu, webgl2: gl }, null, 2));
        console.log(
          `  R4 WebGPU: errs=${gpu.consoleErrors.length + gpu.pageErrors.length} warns=${gpu.shaderWarnings.length} luma=${gpu.luma.mean}`,
        );
        console.log(
          `  R4 WebGL2: errs=${gl.consoleErrors.length + gl.pageErrors.length} warns=${gl.shaderWarnings.length} luma=${gl.luma.mean}`,
        );
        continue;
      }

      if (r === 'r7') {
        const roundMetrics: Record<string, unknown> = {};
        const shots: Array<{ key: string; file: string; view: string; style?: string; swatch?: string }> = [
          { key: 'hero', file: 'hero.png', view: 'hero', style: 'wetNeon' },
          { key: 'hero-nopost', file: 'hero-nopost.png', view: 'hero-nopost', style: 'wetNeon' },
          { key: 'closeup-wheel', file: 'closeup-wheel.png', view: 'wheel', style: 'wetNeon' },
          { key: 'hood', file: 'closeup-hood.png', view: 'hood', style: 'wetNeon' },
          { key: 'chase', file: 'chase.png', view: 'chase', style: 'wetNeon' },
          { key: 'overview', file: 'overview.png', view: 'overview', style: 'wetNeon' },
          { key: 'style-daylightGp', file: 'style-daylight-gp.png', view: 'hero', style: 'daylightGp' },
          { key: 'style-grittyRally', file: 'style-gritty-rally.png', view: 'hero', style: 'grittyRally' },
          { key: 'style-animeCel', file: 'style-anime-cel.png', view: 'hero', style: 'animeCel' },
        ];
        for (const s of shots) {
          console.log(`[r7] Capturing ${s.file}...`);
          const res = await capture('r7', s.view, path.join(outDir, s.file), {
            style: s.style,
            swatch: s.swatch,
          });
          roundMetrics[s.key] = res;
          console.log(
            `  r7/${s.file}: luma=${res.luma.mean} nearBlack=${res.luma.nearBlackFrac} clip=${res.luma.clipFrac} errs=${res.consoleErrors.length + res.pageErrors.length} warns=${res.shaderWarnings.length}`,
          );
        }
        fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(roundMetrics, null, 2));
        continue;
      }

      const views = r === 'r6' ? ['hero', 'hero-nopost', 'wheel'] : ['hero'];
      const roundMetrics: Record<string, unknown> = {};
      for (const v of views) {
        console.log(`[${r}] Capturing ${v}...`);
        const res = await capture(r, v, path.join(outDir, `${v}.png`));
        roundMetrics[v] = res;
        console.log(
          `  ${r}/${v}: luma=${res.luma.mean} nearBlack=${res.luma.nearBlackFrac} clip=${res.luma.clipFrac} errs=${res.consoleErrors.length + res.pageErrors.length} warns=${res.shaderWarnings.length}`,
        );
      }
      fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(roundMetrics, null, 2));
    }

    // Generate mandatory visual comparison composites in r7/renders/
    const r7Dir = path.join(sceneRoot, 'r7', 'renders');
    const refPrimary = path.join(sceneRoot, 'refs/ref-01-threejs-ferrari-458.jpg');
    const r7Hero = path.join(r7Dir, 'hero.png');

    if (fs.existsSync(refPrimary) && fs.existsSync(r7Hero)) {
      await renderGrid(
        browser,
        [
          { label: 'Gate 0 Ref · Three.js Ferrari 458', imgPath: refPrimary },
          { label: 'R7 WebGPU · Wet Neon Circuit & Q3 Automotive Flake', imgPath: r7Hero },
        ],
        2,
        path.join(r7Dir, 'compare-ref-vs-3d.png'),
        640,
        360,
      );
      console.log(`Generated ${path.join(r7Dir, 'compare-ref-vs-3d.png')}`);
    }

    const styleCells = [
      { label: '1 · Cinematic Wet Neon', imgPath: path.join(r7Dir, 'hero.png') },
      { label: '2 · Daylight Grand Prix', imgPath: path.join(r7Dir, 'style-daylight-gp.png') },
      { label: '3 · Gritty Battle-Scarred (Q3 Gritty)', imgPath: path.join(r7Dir, 'style-gritty-rally.png') },
      { label: '4 · Anime Cel-Shaded (Q3 Anime)', imgPath: path.join(r7Dir, 'style-anime-cel.png') },
    ].filter((c) => fs.existsSync(c.imgPath));

    if (styleCells.length === 4) {
      await renderGrid(browser, styleCells, 4, path.join(r7Dir, 'compare-3-styles.png'), 480, 270);
      console.log(`Generated ${path.join(r7Dir, 'compare-3-styles.png')}`);
    }

    const evoCells = [
      { label: 'R1 · Whitebox & Scale', imgPath: path.join(sceneRoot, 'r1/renders/hero.png') },
      { label: 'R2 · Silhouette Blockout', imgPath: path.join(sceneRoot, 'r2/renders/hero.png') },
      { label: 'R3 · Neutral Clay Value', imgPath: path.join(sceneRoot, 'r3/renders/hero.png') },
      { label: 'R4 · Material LookDev (4 New Q3 Ops)', imgPath: path.join(sceneRoot, 'r4/renders/lookdev-sheet.png') },
      { label: 'R5 · PBR & Wet Mirror Integration', imgPath: path.join(sceneRoot, 'r5/renders/hero.png') },
      { label: 'R6 · Dressing & AdaptivePostStack', imgPath: path.join(sceneRoot, 'r6/renders/hero.png') },
      { label: 'R7 · Wet Neon Hero (60 FPS)', imgPath: path.join(sceneRoot, 'r7/renders/hero.png') },
      { label: 'R7 · Wheel, Rotor & Caliper Macro', imgPath: path.join(sceneRoot, 'r7/renders/closeup-wheel.png') },
    ].filter((c) => fs.existsSync(c.imgPath));

    if (evoCells.length >= 6) {
      await renderGrid(browser, evoCells, 4, path.join(r7Dir, 'evolution-r1-r7.png'), 560, 315);
      console.log(`Generated ${path.join(r7Dir, 'evolution-r1-r7.png')}`);
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

run().catch((err) => {
  console.error('render-round failed:', err);
  process.exit(1);
});
