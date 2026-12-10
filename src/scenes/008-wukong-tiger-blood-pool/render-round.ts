import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer } from 'vite';
import brief from './brief.json';

const SCENE_DIR = path.resolve(process.cwd(), 'src/scenes/008-wukong-tiger-blood-pool');
const SHADER_WARN_RE =
  /(webgl|webgpu|wgsl|glsl|shader|feedback loop|framebuffer|invalid operation|compile|validation|nodebuilder)/i;

interface FrameLuma {
  mean: number;
  nearBlackFrac: number;
  clipFrac: number;
}

async function measureLuma(page: Page, pngBuf: Buffer): Promise<FrameLuma> {
  const b64 = `data:image/png;base64,${pngBuf.toString('base64')}`;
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
    const data = ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    let nb = 0;
    let cl = 0;
    const n = w * h;
    for (let i = 0; i < data.length; i += 4) {
      const l = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      sum += l;
      if (l < 0.02) nb++;
      if (l > 0.98) cl++;
    }
    return {
      mean: +(sum / n).toFixed(4),
      nearBlackFrac: +(nb / n).toFixed(4),
      clipFrac: +(cl / n).toFixed(4),
    };
  }, b64);
}

async function composeGrid(
  browser: Browser,
  cells: Array<{ label: string; imgPath: string }>,
  cols: number,
  outPath: string,
  cellW = 640,
  cellH = 360,
): Promise<void> {
  const rows = Math.ceil(cells.length / cols);
  const pad = 12;
  const labelH = 30;
  const totalW = cols * cellW + (cols + 1) * pad;
  const totalH = rows * (cellH + labelH) + (rows + 1) * pad;

  const htmlCells = cells.map((c) => {
    const ext = path.extname(c.imgPath).toLowerCase();
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
    const b64 = fs.readFileSync(c.imgPath).toString('base64');
    return `<div class="cell"><img src="data:${mime};base64,${b64}"><div class="label">${c.label}</div></div>`;
  });

  const html = `<!doctype html><html><head><style>
    body { margin: 0; background: #16100d; color: #f3e4d0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    .grid { display: grid; grid-template-columns: repeat(${cols}, ${cellW}px); gap: ${pad}px; padding: ${pad}px; }
    .cell { display: flex; flex-direction: column; align-items: center; background: #261b15; border-radius: 6px; overflow: hidden; border: 1px solid #4a372a; }
    img { width: ${cellW}px; height: ${cellH}px; object-fit: cover; display: block; }
    .label { height: ${labelH}px; line-height: ${labelH}px; font-size: 14px; font-weight: 600; letter-spacing: 0.03em; }
  </style></head><body><div class="grid">${htmlCells.join('')}</div></body></html>`;

  const ctx = await browser.newContext({ viewport: { width: totalW, height: totalH } });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(150);
  await page.screenshot({ path: outPath });
  await ctx.close();
}

async function captureUrl(
  browser: Browser,
  url: string,
  outPath: string,
): Promise<{
  state: Record<string, unknown>;
  luma: FrameLuma;
  errors: string[];
  warnings: string[];
}> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors: string[] = [];
  const warnings: string[] = [];

  page.on('console', (msg) => {
    const t = msg.text();
    if (msg.type() === 'error') errors.push(t);
    else if (msg.type() === 'warning' && SHADER_WARN_RE.test(t)) warnings.push(t);
  });
  page.on('pageerror', (err) => errors.push(String(err)));

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean((window as unknown as { __TIGER_STATE__?: { ready: boolean } }).__TIGER_STATE__?.ready), {
    timeout: 60000,
  });
  await page.waitForTimeout(180);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const pngBuf = await page.screenshot({ path: outPath });
  const luma = await measureLuma(page, pngBuf);
  const state = await page.evaluate(
    () => (window as unknown as { __TIGER_STATE__?: Record<string, unknown> }).__TIGER_STATE__ ?? {},
  );

  await ctx.close();
  return { state, luma, errors, warnings };
}

async function run(): Promise<void> {
  const args = process.argv.slice(2);
  const roundArg = args.includes('--round') ? args[args.indexOf('--round') + 1] : 'all';
  const backend = args.includes('--backend') ? args[args.indexOf('--backend') + 1] : 'webgpu';
  const rounds = roundArg === 'all' ? ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'] : roundArg.split(',');

  const server = await createServer({
    root: process.cwd(),
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
  await server.listen();
  const addr = server.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : 5173;
  const baseUrl = `http://127.0.0.1:${port}/src/scenes/008-wukong-tiger-blood-pool/index.html`;

  const browser = await chromium.launch({
    args: [
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  });

  try {
    for (const r of rounds) {
      const outDir = path.join(SCENE_DIR, r, 'renders');
      fs.mkdirSync(outDir, { recursive: true });

      if (r === 'r4') {
        const res = await captureUrl(browser, `${baseUrl}?round=r4&backend=${backend}`, path.join(outDir, 'lookdev-sheet.png'));
        fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(res, null, 2));
        console.log(`[${r}] lookdev-sheet.png | luma=${res.luma.mean} | errors=${res.errors.length} | warns=${res.warnings.length}`);
        continue;
      }

      const views = r === 'r7' ? ['hero', 'closeup', 'top45', 'reflection', 'bodhisattva'] : ['hero', 'closeup', 'top45'];
      const results: Record<string, unknown> = {};
      for (const v of views) {
        const res = await captureUrl(
          browser,
          `${baseUrl}?round=${r}&view=${v}&backend=${backend}`,
          path.join(outDir, `${v}.png`),
        );
        results[v] = res;
        const gates = (res.state.gates as { passed?: number; total?: number } | undefined);
        console.log(
          `[${r}/${v}] backend=${res.state.backend} luma=${res.luma.mean} nb=${res.luma.nearBlackFrac} clip=${res.luma.clipFrac} gates=${gates?.passed ?? '-'}/${gates?.total ?? '-'} err=${res.errors.length} warn=${res.warnings.length}`,
        );
      }

      if (r === 'r6' || r === 'r7') {
        const duskRes = await captureUrl(
          browser,
          `${baseUrl}?round=${r}&view=hero&mood=dusk&backend=${backend}`,
          path.join(outDir, 'hero-dusk.png'),
        );
        results['hero-dusk'] = duskRes;
        console.log(`[${r}/hero-dusk] luma=${duskRes.luma.mean} err=${duskRes.errors.length}`);
      }

      // Overview 2x2 grid
      const overviewCells = [
        { label: `${r.toUpperCase()} Hero (Scorching Noon)`, imgPath: path.join(outDir, 'hero.png') },
        { label: `${r.toUpperCase()} Closeup (Stairs & Altar)`, imgPath: path.join(outDir, 'closeup.png') },
        { label: `${r.toUpperCase()} Aerial Top-45°`, imgPath: path.join(outDir, 'top45.png') },
        {
          label: r === 'r6' || r === 'r7' ? `${r.toUpperCase()} Blood Dusk Mood` : `${r.toUpperCase()} Hero`,
          imgPath: path.join(outDir, r === 'r6' || r === 'r7' ? 'hero-dusk.png' : 'hero.png'),
        },
      ];
      await composeGrid(browser, overviewCells, 2, path.join(outDir, 'overview.png'), 640, 360);
      fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(results, null, 2));
    }

    // Build R7 evolution-r1-r7.png and compare-ref-vs-3d.png if r7 renders exist
    const r7Dir = path.join(SCENE_DIR, 'r7', 'renders');
    if (fs.existsSync(path.join(r7Dir, 'hero.png'))) {
      const evoCandidates: Array<{ label: string; imgPath: string }> = [
        { label: 'R1 Whitebox & Scale', imgPath: path.join(SCENE_DIR, 'r1/renders/hero.png') },
        { label: 'R2 Silhouette Blockout', imgPath: path.join(SCENE_DIR, 'r2/renders/hero.png') },
        { label: 'R3 Neutral Clay Lighting', imgPath: path.join(SCENE_DIR, 'r3/renders/hero.png') },
        { label: 'R4 Material LookDev Lab', imgPath: path.join(SCENE_DIR, 'r4/renders/lookdev-sheet.png') },
        { label: 'R5 Material Integration & Pool', imgPath: path.join(SCENE_DIR, 'r5/renders/hero.png') },
        { label: 'R6 Dressing, Haze & Post', imgPath: path.join(SCENE_DIR, 'r6/renders/hero.png') },
        { label: 'R7 60 FPS Final Hero (Noon)', imgPath: path.join(SCENE_DIR, 'r7/renders/hero.png') },
        { label: 'R7 Blood Dusk Mood', imgPath: path.join(SCENE_DIR, 'r7/renders/hero-dusk.png') },
      ].filter((c) => fs.existsSync(c.imgPath));

      if (evoCandidates.length >= 2) {
        await composeGrid(browser, evoCandidates, 4, path.join(r7Dir, 'evolution-r1-r7.png'), 480, 270);
        console.log('Wrote r7/renders/evolution-r1-r7.png');
      }

      const refPath = brief.references[0]?.path;
      if (refPath && fs.existsSync(refPath)) {
        await composeGrid(
          browser,
          [
            { label: 'Gate 0 Official Reference (Black Myth: Wukong — steam_1.jpg)', imgPath: refPath },
            { label: 'Our R7 WebGPU Hero Render (008-wukong-tiger-blood-pool)', imgPath: path.join(r7Dir, 'hero.png') },
          ],
          2,
          path.join(r7Dir, 'compare-ref-vs-3d.png'),
          800,
          450,
        );
        console.log('Wrote r7/renders/compare-ref-vs-3d.png');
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
