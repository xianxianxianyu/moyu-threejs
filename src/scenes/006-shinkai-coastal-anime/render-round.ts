import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { getStyleProfile, evaluateLumaContract } from '../../design-system/styles';
import type { FrameLumaStats } from '../../design-system/styles';

interface CaptureResult {
  backend: string;
  consoleErrors: string[];
  pageErrors: string[];
  shaderWarnings: string[];
  state: Record<string, unknown>;
  luma?: FrameLumaStats;
  pngBuffer?: Buffer;
}

const SHADER_WARN_RE = /(shader|webgl|webgpu|wgsl|glsl|feedback loop|framebuffer|invalid operation|compile|validation)/i;

async function measurePngLuma(page: import('playwright').Page, pngBuffer: Buffer): Promise<FrameLumaStats> {
  const b64 = pngBuffer.toString('base64');
  return page.evaluate(async (dataUrl: string) => {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const w = 320;
    const h = Math.max(1, Math.round((img.height / img.width) * w));
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext('2d');
    if (!ctx) return { mean: 0, nearBlackFrac: 1, clipFrac: 0, chromaMean: 0 };
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const n = w * h;
    let sumL = 0;
    let sumC = 0;
    let nearBlack = 0;
    let clipped = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const sat = mx > 1e-4 ? (mx - mn) / mx : 0;
      sumL += l;
      sumC += sat;
      if (l < 0.02) nearBlack++;
      if (l > 0.98) clipped++;
    }
    return {
      mean: +(sumL / n).toFixed(4),
      nearBlackFrac: +(nearBlack / n).toFixed(4),
      clipFrac: +(clipped / n).toFixed(4),
      chromaMean: +(sumC / n).toFixed(4),
    };
  }, `data:image/png;base64,${b64}`);
}

async function computeMeanAbsDiff(page: import('playwright').Page, pngA: Buffer, pngB: Buffer): Promise<number> {
  const a = `data:image/png;base64,${pngA.toString('base64')}`;
  const b = `data:image/png;base64,${pngB.toString('base64')}`;
  return page.evaluate(async ([uA, uB]: [string, string]) => {
    const imgA = new Image();
    imgA.src = uA;
    const imgB = new Image();
    imgB.src = uB;
    await Promise.all([imgA.decode(), imgB.decode()]);
    const w = 320;
    const h = 180;
    const cA = document.createElement('canvas');
    cA.width = w;
    cA.height = h;
    const ctxA = cA.getContext('2d')!;
    ctxA.drawImage(imgA, 0, 0, w, h);
    const dA = ctxA.getImageData(0, 0, w, h).data;
    const cB = document.createElement('canvas');
    cB.width = w;
    cB.height = h;
    const ctxB = cB.getContext('2d')!;
    ctxB.drawImage(imgB, 0, 0, w, h);
    const dB = ctxB.getImageData(0, 0, w, h).data;
    let sum = 0;
    for (let i = 0; i < dA.length; i += 4) {
      sum += (Math.abs(dA[i] - dB[i]) + Math.abs(dA[i + 1] - dB[i + 1]) + Math.abs(dA[i + 2] - dB[i + 2])) / (3 * 255);
    }
    return +(sum / (w * h)).toFixed(4);
  }, [a, b] as [string, string]);
}

async function renderHtmlGrid(
  browser: import('playwright').Browser,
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

  const imgs = cells.map((c) => {
    const b64 = fs.readFileSync(c.imgPath).toString('base64');
    return `<div class="cell"><img src="data:image/png;base64,${b64}"><div class="label">${c.label}</div></div>`;
  });

  const html = `<!doctype html><html><head><style>
    body { margin: 0; background: #141c2c; color: #eef4fc; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    .grid { display: grid; grid-template-columns: repeat(${cols}, ${cellW}px); gap: ${pad}px; padding: ${pad}px; }
    .cell { display: flex; flex-direction: column; align-items: center; background: #1c273d; border-radius: 6px; overflow: hidden; }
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
  const roundIdx = args.indexOf('--round');
  const round = roundIdx >= 0 ? args[roundIdx + 1] : 'r1';
  const dualBackend = args.includes('--dual') || round === 'r4';
  const port = 5196;

  const server = await createServer({
    root: process.cwd(),
    server: { port, strictPort: false },
    logLevel: 'silent',
  });
  await server.listen();
  const actualPort = (server.httpServer?.address() as { port: number } | null)?.port ?? port;
  const baseUrl = `http://localhost:${actualPort}/src/scenes/006-shinkai-coastal-anime/index.html`;

  const sceneRoot = path.resolve(process.cwd(), 'src/scenes/006-shinkai-coastal-anime');
  const outDir = path.join(sceneRoot, round, 'renders');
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

  async function capture(
    url: string,
    outPath: string | null,
    viewport: { width: number; height: number },
    measureLuma: boolean,
  ): Promise<CaptureResult> {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const shaderWarnings: string[] = [];

    page.on('console', (msg) => {
      const txt = msg.text();
      if (msg.type() === 'error') consoleErrors.push(txt);
      else if (msg.type() === 'warning' && SHADER_WARN_RE.test(txt)) shaderWarnings.push(txt);
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Boolean((window as unknown as { __ANIME006__?: { ready?: boolean; error?: string } }).__ANIME006__?.ready || (window as unknown as { __ANIME006__?: { error?: string } }).__ANIME006__?.error),
      { timeout: 45000 },
    );
    await page.waitForTimeout(300);

    const state = await page.evaluate(
      () => (window as unknown as { __ANIME006__?: Record<string, unknown> }).__ANIME006__ ?? {},
    );
    if (state.error) {
      throw new Error(`Runtime error on ${url}: ${String(state.error)}`);
    }

    const pngBuffer = await page.screenshot(outPath ? { path: outPath } : {});
    const luma = measureLuma ? await measurePngLuma(page, pngBuffer) : undefined;
    await context.close();
    return {
      backend: String(state.backend ?? 'unknown'),
      consoleErrors,
      pageErrors,
      shaderWarnings,
      state,
      luma,
      pngBuffer,
    };
  }

  const metrics: Record<string, unknown> = { round, timestamp: new Date().toISOString(), views: {} };
  const viewsOut = metrics.views as Record<string, unknown>;
  let allPass = true;

  try {
    if (round === 'r4') {
      const backends = dualBackend ? ['webgpu', 'webgl'] : ['webgpu'];
      for (const bk of backends) {
        const qs = `round=r4&view=lookdev&gates=1${bk === 'webgl' ? '&backend=webgl' : ''}`;
        const outPath = bk === 'webgpu' ? path.join(outDir, 'lookdev-sheet.png') : null;
        const res = await capture(`${baseUrl}?${qs}`, outPath, { width: 1920, height: 1200 }, true);
        viewsOut[`lookdev_${bk}`] = {
          backend: res.backend,
          consoleErrors: res.consoleErrors,
          pageErrors: res.pageErrors,
          shaderWarnings: res.shaderWarnings,
          luma: res.luma,
          info: res.state.info,
          infoSteady: res.state.infoSteady,
          timingsMs: res.state.timingsMs,
          gates: res.state.gates,
        };
        const gateReport = res.state.gates as { pass?: boolean } | undefined;
        const clean = res.consoleErrors.length === 0 && res.pageErrors.length === 0 && res.shaderWarnings.length === 0;
        if (!clean || !gateReport?.pass) allPass = false;
        console.log(
          `[R4 LookDev ${res.backend}] pass=${gateReport?.pass} errors=${res.consoleErrors.length}/${res.pageErrors.length} warnings=${res.shaderWarnings.length}`,
        );
      }
    } else {
      const views: string[] = ['hero', 'top45', 'closeup'];
      if (round === 'r6') views.push('hero-nopost');
      if (round === 'r7') views.push('hero-sunset');
      const capturedBufs = new Map<string, Buffer>();

      for (const v of views) {
        const qs = `round=${round}&view=${v}${v === 'hero' ? '&gates=1' : ''}`;
        const outPath = path.join(outDir, `${v}.png`);
        const res = await capture(
          `${baseUrl}?${qs}`,
          outPath,
          { width: 1280, height: 720 },
          v === 'hero' || v === 'hero-sunset',
        );
        if (res.pngBuffer) capturedBufs.set(v, res.pngBuffer);
        viewsOut[v] = {
          backend: res.backend,
          consoleErrors: res.consoleErrors,
          pageErrors: res.pageErrors,
          shaderWarnings: res.shaderWarnings,
          luma: res.luma,
          info: res.state.info,
          infoSteady: res.state.infoSteady,
          timingsMs: res.state.timingsMs,
          reflector: res.state.reflector,
          atmosphere: res.state.atmosphere,
          post: res.state.post,
          proxy: res.state.proxy,
          gates: res.state.gates,
        };
        const clean = res.consoleErrors.length === 0 && res.pageErrors.length === 0 && res.shaderWarnings.length === 0;
        if (!clean) {
          console.error(`[${round} ${v}] console/page/shader errors:`, res.consoleErrors, res.pageErrors, res.shaderWarnings);
          allPass = false;
        }

        if (v === 'hero') {
          const gateReport = res.state.gates as { pass: boolean; gates: { id: string; pass: boolean; value: unknown; threshold: string }[] } | undefined;
          if (!gateReport?.pass) allPass = false;
          if ((round === 'r3' || round === 'r5' || round === 'r6' || round === 'r7') && res.luma) {
            const style = getStyleProfile('anime-painterly');
            const evalStats =
              round === 'r3'
                ? { mean: res.luma.mean, nearBlackFrac: res.luma.nearBlackFrac, clipFrac: res.luma.clipFrac }
                : res.luma;
            const lumaEval = evaluateLumaContract(style, evalStats);
            metrics.lumaEval = lumaEval;
            if (!lumaEval.pass) allPass = false;
            console.log(`[${round.toUpperCase()} Luma vs anime-painterly] pass=${lumaEval.pass} stats=${JSON.stringify(res.luma)} failures=${JSON.stringify(lumaEval.failures)}`);
          }
          if (gateReport) {
            console.log(`=== ${round.toUpperCase()} GATE REPORT (pass=${gateReport.pass}) ===`);
            for (const g of gateReport.gates) {
              console.log(`  [${g.pass ? 'PASS' : 'FAIL'}] ${g.id}: ${JSON.stringify(g.value)}  (req: ${g.threshold})`);
            }
          }
        }
      }

      // Compute visual deltas for R6 (post on vs off) & R7 (rainbow vs sunset)
      if (round === 'r6' && capturedBufs.has('hero') && capturedBufs.has('hero-nopost')) {
        const ctx = await browser.newContext({ viewport: { width: 320, height: 180 } });
        const p = await ctx.newPage();
        const postDelta = await computeMeanAbsDiff(p, capturedBufs.get('hero')!, capturedBufs.get('hero-nopost')!);
        await ctx.close();
        metrics.postDelta = postDelta;
        console.log(`[R6 Post Delta hero vs hero-nopost] mean |dRGB| = ${postDelta}`);
        if (postDelta < 0.008) allPass = false;
      }
      if (round === 'r7' && capturedBufs.has('hero') && capturedBufs.has('hero-sunset')) {
        const ctx = await browser.newContext({ viewport: { width: 320, height: 180 } });
        const p = await ctx.newPage();
        const moodDelta = await computeMeanAbsDiff(p, capturedBufs.get('hero')!, capturedBufs.get('hero-sunset')!);
        await ctx.close();
        metrics.moodDelta = moodDelta;
        console.log(`[R7 Mood Delta rainbow vs sunset] mean |dRGB| = ${moodDelta}`);
        if (moodDelta < 0.04) allPass = false;
      }

      // Build overview.png (2x2) for R5/R6/R7
      if (round === 'r5' || round === 'r6' || round === 'r7') {
        const fourth =
          round === 'r6'
            ? { label: 'Hero (No Post)', imgPath: path.join(outDir, 'hero-nopost.png') }
            : round === 'r7'
              ? { label: 'Hero (Golden Hour Sunset)', imgPath: path.join(outDir, 'hero-sunset.png') }
              : { label: 'R4 LookDev Sheet', imgPath: path.join(sceneRoot, 'r4/renders/lookdev-sheet.png') };
        await renderHtmlGrid(
          browser,
          [
            { label: `${round.toUpperCase()} Hero`, imgPath: path.join(outDir, 'hero.png') },
            { label: `${round.toUpperCase()} Top 45°`, imgPath: path.join(outDir, 'top45.png') },
            { label: `${round.toUpperCase()} Closeup`, imgPath: path.join(outDir, 'closeup.png') },
            fourth,
          ],
          2,
          path.join(outDir, 'overview.png'),
        );
      }

      // Build compare-r5-r6.png for R6
      if (round === 'r6') {
        const r5Hero = path.join(sceneRoot, 'r5/renders/hero.png');
        if (fs.existsSync(r5Hero)) {
          await renderHtmlGrid(
            browser,
            [
              { label: 'R5 Material Integration', imgPath: r5Hero },
              { label: 'R6 Shinkai Sky · Clouds · Double Rainbow · Post', imgPath: path.join(outDir, 'hero.png') },
            ],
            2,
            path.join(outDir, 'compare-r5-r6.png'),
          );
        }
      }

      // Build evolution-r1-r7.png (all 7 rounds + Golden Hour) for R7
      if (round === 'r7') {
        const stripCells = [
          { label: 'R1 Whitebox & Scale', imgPath: path.join(sceneRoot, 'r1/renders/hero.png') },
          { label: 'R2 Silhouette & Blockout', imgPath: path.join(sceneRoot, 'r2/renders/hero.png') },
          { label: 'R3 Clay Lighting & Shadows', imgPath: path.join(sceneRoot, 'r3/renders/hero.png') },
          { label: 'R4 Anime Painterly LookDev', imgPath: path.join(sceneRoot, 'r4/renders/lookdev-sheet.png') },
          { label: 'R5 Material Integration & Puddles', imgPath: path.join(sceneRoot, 'r5/renders/hero.png') },
          { label: 'R6 Shinkai Sky · Rainbow · Post', imgPath: path.join(sceneRoot, 'r6/renders/hero.png') },
          { label: 'R7 60 FPS Optimized Hero', imgPath: path.join(outDir, 'hero.png') },
          { label: 'R7 Golden Hour Sunset Mood', imgPath: path.join(outDir, 'hero-sunset.png') },
        ].filter((c) => fs.existsSync(c.imgPath));
        await renderHtmlGrid(browser, stripCells, 4, path.join(outDir, 'evolution-r1-r7.png'), 480, 270);
      }
    }

    metrics.allPass = allPass;
    fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(metrics, null, 2));
    console.log(`Saved ${round} metrics -> ${path.relative(process.cwd(), path.join(outDir, 'metrics.json'))} (allPass=${allPass})`);
    if (!allPass) process.exitCode = 1;
  } finally {
    await browser.close();
    await server.close();
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
