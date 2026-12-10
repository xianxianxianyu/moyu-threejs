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

  const outDir = path.resolve(process.cwd(), `src/scenes/006-shinkai-coastal-anime/${round}/renders`);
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

    const pngBuf = await page.screenshot(outPath ? { path: outPath } : {});
    const luma = measureLuma ? await measurePngLuma(page, pngBuf) : undefined;
    await context.close();
    return {
      backend: String(state.backend ?? 'unknown'),
      consoleErrors,
      pageErrors,
      shaderWarnings,
      state,
      luma,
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
      const views = ['hero', 'top45', 'closeup'] as const;
      for (const v of views) {
        const qs = `round=${round}&view=${v}${v === 'hero' ? '&gates=1' : ''}`;
        const outPath = path.join(outDir, `${v}.png`);
        const res = await capture(`${baseUrl}?${qs}`, outPath, { width: 1280, height: 720 }, v === 'hero');
        viewsOut[v] = {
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
        const clean = res.consoleErrors.length === 0 && res.pageErrors.length === 0 && res.shaderWarnings.length === 0;
        if (!clean) allPass = false;

        if (v === 'hero') {
          const gateReport = res.state.gates as { pass: boolean; gates: { id: string; pass: boolean; value: unknown; threshold: string }[] } | undefined;
          if (!gateReport?.pass) allPass = false;
          if (round === 'r3' && res.luma) {
            const style = getStyleProfile('anime-painterly');
            // In R3 neutral clay pass (grey #9a9a9a clay + vivid azure sky), check luminous luma bounds (chroma is evaluated in R4/R5 once materials land)
            const clayLumaEval = evaluateLumaContract(style, {
              mean: res.luma.mean,
              nearBlackFrac: res.luma.nearBlackFrac,
              clipFrac: res.luma.clipFrac,
            });
            metrics.r3LumaEval = clayLumaEval;
            if (!clayLumaEval.pass) allPass = false;
            console.log(`[R3 Luma vs anime-painterly] pass=${clayLumaEval.pass} stats=${JSON.stringify(res.luma)} failures=${JSON.stringify(clayLumaEval.failures)}`);
          }
          if (gateReport) {
            console.log(`=== ${round.toUpperCase()} GATE REPORT (pass=${gateReport.pass}) ===`);
            for (const g of gateReport.gates) {
              console.log(`  [${g.pass ? 'PASS' : 'FAIL'}] ${g.id}: ${JSON.stringify(g.value)}  (req: ${g.threshold})`);
            }
          }
        }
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
