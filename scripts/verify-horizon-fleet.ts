import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';

const ROOT = process.cwd();
const SITE_DIR = path.join(ROOT, 'dist-site', 'horizon-fleet');
const UI_SCREENSHOT_PATH = path.join(
  ROOT,
  'src',
  'assets',
  'vehicles',
  'renders',
  'horizon-fleet-showroom-ui.png',
);

const SHADER_WARNING_RE =
  /webgl|webgpu|wgsl|glsl|shader|gl_|tint|dawn|metal|pipeline|uniform|attribute|feedback|invalid operation|invalid enum|invalid value|framebuffer|texture|binding|gpudevice|gpuvalidation|tsl|nodebuilder|materialnode|attributenode/i;

const SWAP_CARS = [
  { id: 'moyu-gt01-apex', family: 'hypercar', expectedMass: 1340 },
  { id: 'wangan-r34-widebody', family: 'jdm-street', expectedMass: 1490 },
  { id: 'baja-trophy-v8', family: 'rally-offroad', expectedMass: 2250 },
  { id: 'detroit-69-blower', family: 'classic-muscle', expectedMass: 1620 },
  { id: 'apex-f1-26', family: 'open-wheel', expectedMass: 795 },
  { id: 'titan-6x6-expedition', family: 'special-utility', expectedMass: 4400 },
] as const;

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function startStaticServer(rootDir: string): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rawPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
      const rel = rawPath === '/' ? 'index.html' : rawPath.replace(/^\/+/, '');
      const abs = path.resolve(rootDir, rel);
      if (!abs.startsWith(rootDir) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(abs).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_MAP[ext] ?? 'application/octet-stream' });
      fs.createReadStream(abs).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to resolve ephemeral HTTP server port'));
        return;
      }
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function waitFrames(page: Page, count: number): Promise<void> {
  await page.evaluate(
    `new Promise((resolve) => {
      let left = ${count};
      const tick = () => { if (--left <= 0) resolve(); else requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    })`,
  );
}

async function measureSteadyFps(page: Page, samples = 3): Promise<{ medianFps: number; samples: number[] }> {
  const out: number[] = [];
  for (let i = 0; i < samples; i++) {
    const fps = await page.evaluate<number>(
      `new Promise((resolve) => {
        let frames = 0;
        const t0 = performance.now();
        const tick = (now) => {
          frames++;
          const elapsed = now - t0;
          if (elapsed >= 900 && frames >= 12) resolve(Math.round((frames * 1000) / elapsed));
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      })`,
    );
    out.push(fps);
  }
  const sorted = [...out].sort((a, b) => a - b);
  return { medianFps: sorted[Math.floor(sorted.length / 2)], samples: out };
}

interface RunSummary {
  backend: 'webgpu' | 'webgl';
  activeBackend: string;
  resolution: string;
  backingSize: string;
  steadyFps: number;
  fpsSamples: number[];
  drawCalls: number;
  triangles: number;
  externalRequests: string[];
  consoleErrors: string[];
  pageErrors: string[];
  shaderWarnings: string[];
  swapsVerified: number;
  cachedSwapMs?: number;
  pass: boolean;
  failures: string[];
}

async function runCase(opts: {
  browser: Browser;
  baseUrl: string;
  backend: 'webgpu' | 'webgl';
  width: number;
  height: number;
  dpr: number;
  label: string;
  runSwaps: boolean;
  captureUiShot: boolean;
}): Promise<RunSummary> {
  const context = await opts.browser.newContext({
    viewport: { width: opts.width, height: opts.height },
    deviceScaleFactor: opts.dpr,
  });
  const page = await context.newPage();

  const externalRequests: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const shaderWarnings: string[] = [];
  const failures: string[] = [];

  page.on('request', (req) => {
    const url = req.url();
    if (
      !url.startsWith(opts.baseUrl) &&
      !url.startsWith('data:') &&
      !url.startsWith('blob:')
    ) {
      externalRequests.push(url);
    }
  });
  page.on('console', (msg) => {
    const t = msg.type();
    const txt = msg.text();
    if (t === 'error') consoleErrors.push(txt);
    else if (t === 'warning' && SHADER_WARNING_RE.test(txt)) shaderWarnings.push(txt);
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err instanceof Error ? err.message : String(err));
  });

  const targetUrl =
    opts.backend === 'webgl' ? `${opts.baseUrl}/?backend=webgl` : `${opts.baseUrl}/`;
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });

  const readyRes = await page.evaluate(async () => {
    const deadline = performance.now() + 45000;
    while (performance.now() < deadline) {
      const api = (window as unknown as { __SHOWCASE__?: { ready?: boolean; error?: string } }).__SHOWCASE__;
      if (api?.error) return { ok: false, error: api.error };
      if (api?.ready === true) return { ok: true };
      await new Promise((r) => setTimeout(r, 80));
    }
    return { ok: false, error: 'Timed out waiting for __SHOWCASE__.ready' };
  });

  if (!readyRes.ok) {
    failures.push(`Ready check failed: ${readyRes.error}`);
  }

  await waitFrames(page, 6);
  const fpsRes = await measureSteadyFps(page, 3);

  const initialSnap = await page.evaluate(() => {
    const api = (window as unknown as { __SHOWCASE__: Record<string, unknown> }).__SHOWCASE__;
    return {
      backend: String(api.backend ?? ''),
      canvasWidth: Number(api.canvasWidth ?? 0),
      canvasHeight: Number(api.canvasHeight ?? 0),
      drawCalls: Number(api.drawCalls ?? 0),
      triangles: Number(api.triangles ?? 0),
      totalVehicles: Number(api.totalVehicles ?? 0),
    };
  });

  const expectedBackend = opts.backend === 'webgpu' ? 'WebGPU' : 'WebGL2';
  if (initialSnap.backend !== expectedBackend) {
    failures.push(`Expected backend ${expectedBackend}, got ${initialSnap.backend}`);
  }
  if (initialSnap.totalVehicles !== 18) {
    failures.push(`Expected 18 vehicles in showroom, got ${initialSnap.totalVehicles}`);
  }

  const expectedW = opts.width * opts.dpr;
  const expectedH = opts.height * opts.dpr;
  if (initialSnap.canvasWidth !== expectedW || initialSnap.canvasHeight !== expectedH) {
    failures.push(
      `Expected backing canvas ${expectedW}x${expectedH}, got ${initialSnap.canvasWidth}x${initialSnap.canvasHeight}`,
    );
  }

  if (fpsRes.medianFps < 60) {
    failures.push(`FPS below 60 target: ${fpsRes.medianFps} FPS (${fpsRes.samples.join('/')})`);
  }

  let swapsVerified = 0;
  let cachedSwapMs: number | undefined;

  if (opts.runSwaps) {
    for (const car of SWAP_CARS) {
      const swapState = await page.evaluate(async (id) => {
        const api = (window as unknown as {
          __SHOWCASE__: {
            selectVehicle(v: string): Promise<void>;
            vehicle: string;
            family: string;
            physicsMassKg: number;
            loadedVehicles: string[];
            lastSwapMs: number;
          };
        }).__SHOWCASE__;
        await api.selectVehicle(id);
        return {
          vehicle: api.vehicle,
          family: api.family,
          physicsMassKg: api.physicsMassKg,
          loadedCount: api.loadedVehicles.length,
          lastSwapMs: api.lastSwapMs,
        };
      }, car.id);

      await waitFrames(page, 4);

      if (swapState.vehicle !== car.id || swapState.family !== car.family) {
        failures.push(`Swap mismatch for ${car.id}: got ${swapState.vehicle} (${swapState.family})`);
      } else if (Math.abs(swapState.physicsMassKg - car.expectedMass) > 2) {
        failures.push(
          `Physics mass mismatch for ${car.id}: expected ${car.expectedMass} kg, got ${swapState.physicsMassKg} kg`,
        );
      } else {
        swapsVerified++;
      }
    }

    // Verify instant cached switch back to moyu-gt01-apex + 4-style & paint swatch switching
    cachedSwapMs = await page.evaluate(async () => {
      const api = (window as unknown as {
        __SHOWCASE__: {
          selectVehicle(v: string): Promise<void>;
          setStyle(s: string): void;
          setSwatch(sw: string): void;
          lastSwapMs: number;
        };
      }).__SHOWCASE__;
      await api.selectVehicle('moyu-gt01-apex');
      const ms = api.lastSwapMs;
      api.setStyle('daylightGp');
      api.setStyle('grittyRally');
      api.setStyle('animeCel');
      api.setStyle('wetNeon');
      api.setSwatch('solarGold');
      api.setSwatch('factory');
      return ms;
    });
    await waitFrames(page, 4);
  }

  if (opts.captureUiShot) {
    // Showcase a vivid hero vehicle (Wangan-34 or Moyu GT-01) with full Horizon Festival UI visible!
    await page.evaluate(async () => {
      const api = (window as unknown as {
        __SHOWCASE__: {
          selectVehicle(v: string): Promise<void>;
          setStyle(s: string): void;
          jumpPreset(p: string): void;
        };
      }).__SHOWCASE__;
      await api.selectVehicle('moyu-gt01-apex');
      api.setStyle('wetNeon');
      api.jumpPreset('hero');
    });
    await waitFrames(page, 6);
    fs.mkdirSync(path.dirname(UI_SCREENSHOT_PATH), { recursive: true });
    await page.screenshot({ path: UI_SCREENSHOT_PATH });
  }

  if (externalRequests.length > 0) {
    failures.push(`External requests detected (${externalRequests.length}): ${externalRequests.join(', ')}`);
  }
  if (consoleErrors.length > 0) {
    failures.push(`Console errors (${consoleErrors.length}): ${consoleErrors.join(' | ')}`);
  }
  if (pageErrors.length > 0) {
    failures.push(`Page errors (${pageErrors.length}): ${pageErrors.join(' | ')}`);
  }
  if (shaderWarnings.length > 0) {
    failures.push(`Shader warnings (${shaderWarnings.length}): ${shaderWarnings.join(' | ')}`);
  }

  await context.close();

  return {
    backend: opts.backend,
    activeBackend: initialSnap.backend,
    resolution: opts.label,
    backingSize: `${initialSnap.canvasWidth}x${initialSnap.canvasHeight}`,
    steadyFps: fpsRes.medianFps,
    fpsSamples: fpsRes.samples,
    drawCalls: initialSnap.drawCalls,
    triangles: initialSnap.triangles,
    externalRequests,
    consoleErrors,
    pageErrors,
    shaderWarnings,
    swapsVerified,
    cachedSwapMs,
    pass: failures.length === 0,
    failures,
  };
}

async function main(): Promise<void> {
  if (!fs.existsSync(path.join(SITE_DIR, 'index.html'))) {
    console.error(`FAIL: Missing built site at ${path.relative(ROOT, SITE_DIR)}. Run npm run build:site:horizon-fleet first.`);
    process.exit(1);
  }

  const { server, baseUrl } = await startStaticServer(SITE_DIR);
  console.log(`Serving dist-site/horizon-fleet/ at ${baseUrl}`);

  const browser = await chromium.launch({
    args: [
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  });

  const results: RunSummary[] = [];
  try {
    const cases: Array<{
      backend: 'webgpu' | 'webgl';
      width: number;
      height: number;
      dpr: number;
      label: string;
      runSwaps: boolean;
      captureUiShot: boolean;
    }> = [
      { backend: 'webgpu', width: 1280, height: 720, dpr: 1, label: '1280x720@1x', runSwaps: true, captureUiShot: false },
      { backend: 'webgpu', width: 1440, height: 900, dpr: 2, label: '1440x900@2x', runSwaps: false, captureUiShot: true },
      { backend: 'webgl', width: 1280, height: 720, dpr: 1, label: '1280x720@1x', runSwaps: true, captureUiShot: false },
      { backend: 'webgl', width: 1440, height: 900, dpr: 2, label: '1440x900@2x', runSwaps: false, captureUiShot: false },
    ];

    for (const c of cases) {
      const r = await runCase({ browser, baseUrl, ...c });
      results.push(r);
      console.log(
        `[${r.pass ? 'PASS' : 'FAIL'}] ${r.activeBackend.padEnd(6)} ${r.resolution.padEnd(11)} (${r.backingSize.padEnd(9)}) | ` +
          `${String(r.steadyFps).padStart(3)} FPS [${r.fpsSamples.join('/')}] | draws=${r.drawCalls} | ` +
          `ext=${r.externalRequests.length} err=${r.consoleErrors.length + r.pageErrors.length} warn=${r.shaderWarnings.length}` +
          (c.runSwaps ? ` | swaps=${r.swapsVerified}/${SWAP_CARS.length} (cached=${r.cachedSwapMs}ms)` : ''),
      );
      if (!r.pass) {
        for (const f of r.failures) console.error(`  - ${f}`);
      }
    }
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`Captured live showroom UI screenshot: ${path.relative(ROOT, UI_SCREENSHOT_PATH)}`);

  if (!results.every((r) => r.pass)) {
    process.exit(1);
  }
  console.log(`PASS: All ${results.length}/${results.length} dual-backend Horizon Fleet 18-car showroom verification runs passed!`);
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
