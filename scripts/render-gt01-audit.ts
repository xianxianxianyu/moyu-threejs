import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { createServer } from 'vite';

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
    const b64 = fs.readFileSync(c.imgPath).toString('base64');
    return `<div class="cell"><img src="data:image/png;base64,${b64}"><div class="label">${c.label}</div></div>`;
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
  await page.waitForTimeout(120);
  await page.screenshot({ path: outPath });
  await ctx.close();
}

async function run(): Promise<void> {
  const server = await createServer({
    root: process.cwd(),
    assetsInclude: ['**/*.glb'],
    server: { port: 5198, strictPort: false },
    logLevel: 'silent',
  });
  await server.listen();
  const actualPort = (server.httpServer?.address() as { port: number } | null)?.port ?? 5198;
  const baseUrl = `http://localhost:${actualPort}/src/scenes/012-hypercar-track-lookdev/index.html`;
  const outDir = path.resolve(process.cwd(), 'src/scenes/012-hypercar-track-lookdev/r7/renders');
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await chromium.launch({
    args: [
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  });

  async function capture(car: 'gt01' | 'ferrari', view: string, style: string, outFile: string) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    const errs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push(String(e)));

    const url = `${baseUrl}?round=r7&car=${car}&view=${view}&style=${style}&swatch=rossoCorsa`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => {
        const s = (window as unknown as { __HYPERCAR012__?: { ready?: boolean; error?: string } }).__HYPERCAR012__;
        return Boolean(s?.ready || s?.error);
      },
      { timeout: 60000 },
    );
    await page.waitForTimeout(150);
    const state = await page.evaluate(
      () => (window as unknown as { __HYPERCAR012__: Record<string, unknown> }).__HYPERCAR012__,
    );
    const outAbs = path.join(outDir, outFile);
    await page.screenshot({ path: outAbs, type: 'png' });
    await ctx.close();
    console.log(`[GT01 Audit] ${outFile}: backend=${state.backend} tris=${state.carTriangles} errs=${errs.length}`);
    if (errs.length) console.error('  Errors:', errs);
    return { outAbs, tris: Number(state.carTriangles ?? 0) };
  }

  try {
    const { outAbs: hero, tris: gt01Tris } = await capture('gt01', 'hero', 'wetNeon', 'blender-gt01-hero.png');
    const { outAbs: rear } = await capture('gt01', 'rear', 'wetNeon', 'blender-gt01-rear.png');
    await capture('gt01', 'wheel', 'wetNeon', 'blender-gt01-wheel.png');

    const { outAbs: sDay } = await capture('gt01', 'hero', 'daylightGp', 'blender-gt01-daylight.png');
    const { outAbs: sGrit } = await capture('gt01', 'hero', 'grittyRally', 'blender-gt01-gritty.png');
    const { outAbs: sAnime } = await capture('gt01', 'hero', 'animeCel', 'blender-gt01-anime.png');

    await renderGrid(
      browser,
      [
        { label: '1 · Cinematic Wet Neon (GT3 Track)', imgPath: hero },
        { label: '2 · Daylight Grand Prix (Supercar Road)', imgPath: sDay },
        { label: '3 · Gritty Battle-Scarred (Rally AWD)', imgPath: sGrit },
        { label: '4 · Anime Cel-Shaded (Arcade Drift)', imgPath: sAnime },
      ],
      2,
      path.join(outDir, 'blender-gt01-4styles.png'),
      640,
      360,
    );
    console.log('Generated blender-gt01-4styles.png');

    const ferrariHero = path.join(outDir, 'hero.png');
    const ferrariShot = fs.existsSync(ferrariHero)
      ? ferrariHero
      : (await capture('ferrari', 'hero', 'wetNeon', 'hero.png')).outAbs;

    await renderGrid(
      browser,
      [
        { label: 'MIT Ferrari 458 Spider (External GLB · 359K tris)', imgPath: ferrariShot },
        { label: `Moyu GT-01 Apex (Original Blender 5.3 SubD · ${(gt01Tris / 1000).toFixed(1)}K tris)`, imgPath: hero },
      ],
      2,
      path.join(outDir, 'compare-ferrari-vs-gt01.png'),
      640,
      360,
    );
    console.log('Generated compare-ferrari-vs-gt01.png');
    void rear;
  } finally {
    await browser.close();
    await server.close();
  }
}

run().catch((err) => {
  console.error('render-gt01-audit failed:', err);
  process.exit(1);
});
