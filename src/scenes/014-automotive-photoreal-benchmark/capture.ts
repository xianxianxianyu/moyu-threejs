import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright';

const ROOT = process.cwd();
const HTML_PATH = path.join(ROOT, 'dist-showcase', 'automotive-photoreal-benchmark-7r.html');
const RENDERS_DIR = path.join(ROOT, 'src', 'scenes', '014-automotive-photoreal-benchmark', 'r7', 'renders');
const BEFORE_012 = path.join(ROOT, 'src', 'scenes', '012-hypercar-track-lookdev', 'r7', 'renders', 'hero.png');

async function waitReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const api = (window as unknown as { __SHOWCASE__?: { ready?: boolean; error?: string } }).__SHOWCASE__;
      if (api?.error) throw new Error(api.error);
      return Boolean(api?.ready);
    },
    undefined,
    { timeout: 45000 },
  );
  await page.evaluate(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));
  });
}

async function waitFrames(page: Page, count = 6): Promise<void> {
  await page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
  }, count);
}

async function composeComparison(
  page: Page,
  leftPath: string,
  midPath: string,
  rightPath: string,
  outPath: string,
): Promise<void> {
  const leftB64 = fs.readFileSync(leftPath).toString('base64');
  const midB64 = fs.readFileSync(midPath).toString('base64');
  const rightB64 = fs.readFileSync(rightPath).toString('base64');

  const pngDataUrl = await page.evaluate(
    async ({ l, m, r }: { l: string; m: string; r: string }) => {
      const [imgL, imgM, imgR] = await Promise.all(
        [l, m, r].map(
          (b64) =>
            new Promise<HTMLImageElement>((resolve, reject) => {
              const img = new Image();
              img.onload = () => resolve(img);
              img.onerror = reject;
              img.src = `data:image/png;base64,${b64}`;
            }),
        ),
      );

      const panelW = 800;
      const panelH = 450;
      const gap = 14;
      const padX = 20;
      const headerH = 66;
      const captionH = 52;
      const padBottom = 18;
      const totalW = padX * 2 + panelW * 3 + gap * 2;
      const totalH = headerH + panelH + captionH + padBottom;

      const canvas = document.createElement('canvas');
      canvas.width = totalW;
      canvas.height = totalH;
      const ctx = canvas.getContext('2d')!;

      // Editorial dark graphite backdrop
      ctx.fillStyle = '#0a0c10';
      ctx.fillRect(0, 0, totalW, totalH);

      // Top title bar
      ctx.fillStyle = '#e5b869';
      ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      ctx.fillText('MOYU-THREEJS · SCENE 014 AUTOMOTIVE PHOTOREALISM BENCHMARK (APPLES-TO-APPLES: SAME 359K-TRI FERRARI 458 SPIDER)', padX, 26);
      ctx.fillStyle = '#f2f5fa';
      ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      ctx.fillText('Zero-Toy Photorealism Breakthrough — Before (012) vs After (014 GT7 Concrete Studio & Sunset Coastal Highway)', padX, 50);

      const panels = [
        {
          img: imgL,
          tag: 'BEFORE · OLD 012 SHOWROOM',
          tagColor: '#d9534f',
          sub: 'Wide-angle FOV · Procedural env boxes · Floating tires · Blocky background',
        },
        {
          img: imgM,
          tag: 'AFTER · 014 GT7 CONCRETE STUDIO',
          tagColor: '#e5b869',
          sub: '85mm (32°) telephoto · CC0 Studio HDRI · Dual-normal flake · 1.5t Contact AO',
        },
        {
          img: imgR,
          tag: 'AFTER · 014 SUNSET COASTAL HIGHWAY',
          tagColor: '#f09c56',
          sub: '85mm (32°) telephoto · CC0 Qwantani Sunset HDRI · Coarse damp-patch asphalt',
        },
      ];

      panels.forEach((p, idx) => {
        const x = padX + idx * (panelW + gap);
        const y = headerH;

        ctx.drawImage(p.img, x, y, panelW, panelH);

        // Crisp 1px editorial border
        ctx.strokeStyle = idx === 0 ? 'rgba(217, 83, 79, 0.45)' : 'rgba(229, 184, 105, 0.50)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, panelW - 2, panelH - 2);

        // Caption block below panel
        const cy = y + panelH + 22;
        ctx.fillStyle = p.tagColor;
        ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
        ctx.fillText(p.tag, x, cy);
        ctx.fillStyle = '#a5b0c0';
        ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
        ctx.fillText(p.sub, x, cy + 19);
      });

      return canvas.toDataURL('image/png');
    },
    { l: leftB64, m: midB64, r: rightB64 },
  );

  const outBuf = Buffer.from(pngDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
  fs.writeFileSync(outPath, outBuf);
}

async function main(): Promise<void> {
  if (!fs.existsSync(HTML_PATH)) {
    throw new Error(`Built standalone HTML not found: ${HTML_PATH}. Run npm run build:showcase:automotive-photoreal first.`);
  }
  fs.mkdirSync(RENDERS_DIR, { recursive: true });

  const browser = await chromium.launch({
    headless: true,
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan,UseSkiaRenderer',
      '--use-gl=angle',
      '--use-angle=metal',
      '--ignore-gpu-blocklist',
    ],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(String(err)));

    // 1. Clean no-HUD captures (Studio + Sunset + Closeups + Rear + Cockpit)
    const cleanUrl = pathToFileURL(HTML_PATH);
    cleanUrl.searchParams.set('hud', '0');
    cleanUrl.searchParams.set('static', '1');
    await page.goto(cleanUrl.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitReady(page);

    const backendInfo = await page.evaluate(() => {
      const a = (window as unknown as { __SHOWCASE__?: Record<string, unknown> }).__SHOWCASE__;
      return { backend: a?.backend, loadMs: a?.loadMs, draws: a?.drawCalls, tris: a?.triangles };
    });
    console.log('Capture session ready:', backendInfo);

    const studioHero = path.join(RENDERS_DIR, 'studio-hero.png');
    await page.screenshot({ path: studioHero });
    console.log('Saved:', path.relative(ROOT, studioHero));

    // Rear quarter (Studio)
    await page.evaluate(() => {
      (window as unknown as { __SHOWCASE__: { jumpPreset(p: string): void } }).__SHOWCASE__.jumpPreset('rear');
    });
    await waitFrames(page, 6);
    const rearPath = path.join(RENDERS_DIR, 'rear-quarter-studio.png');
    await page.screenshot({ path: rearPath });
    console.log('Saved:', path.relative(ROOT, rearPath));

    // Headlight & Paint Flake Macro (Studio)
    await page.evaluate(() => {
      (window as unknown as { __SHOWCASE__: { jumpPreset(p: string): void } }).__SHOWCASE__.jumpPreset('headlight');
    });
    await waitFrames(page, 6);
    const headlightPath = path.join(RENDERS_DIR, 'closeup-headlight-paint.png');
    await page.screenshot({ path: headlightPath });
    console.log('Saved:', path.relative(ROOT, headlightPath));

    // Wheel & Contact AO Macro (Studio)
    await page.evaluate(() => {
      (window as unknown as { __SHOWCASE__: { jumpPreset(p: string): void } }).__SHOWCASE__.jumpPreset('wheel');
    });
    await waitFrames(page, 6);
    const wheelPath = path.join(RENDERS_DIR, 'closeup-wheel-contact.png');
    await page.screenshot({ path: wheelPath });
    console.log('Saved:', path.relative(ROOT, wheelPath));

    // Cockpit & Fresnel Glass (Studio)
    await page.evaluate(() => {
      (window as unknown as { __SHOWCASE__: { jumpPreset(p: string): void } }).__SHOWCASE__.jumpPreset('cockpit');
    });
    await waitFrames(page, 6);
    const cockpitPath = path.join(RENDERS_DIR, 'cockpit-glass-studio.png');
    await page.screenshot({ path: cockpitPath });
    console.log('Saved:', path.relative(ROOT, cockpitPath));

    // Sunset Coastal Highway Hero 3/4
    await page.evaluate(() => {
      const api = (window as unknown as {
        __SHOWCASE__: { setEnvironment(e: string): void; jumpPreset(p: string): void };
      }).__SHOWCASE__;
      api.setEnvironment('sunset');
      api.jumpPreset('hero');
    });
    await waitFrames(page, 8);
    const sunsetHero = path.join(RENDERS_DIR, 'sunset-hero.png');
    await page.screenshot({ path: sunsetHero });
    console.log('Saved:', path.relative(ROOT, sunsetHero));

    // 2. Standalone HUD-visible verification screenshot
    const hudUrl = pathToFileURL(HTML_PATH);
    hudUrl.searchParams.set('static', '1');
    await page.goto(hudUrl.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitReady(page);
    await page.waitForTimeout(700); // Let steady-state HUD FPS window settle
    await waitFrames(page, 6);
    const standalonePath = path.join(RENDERS_DIR, 'standalone-verify.png');
    await page.screenshot({ path: standalonePath });
    console.log('Saved:', path.relative(ROOT, standalonePath));

    // 3. Compose 3-panel Before (012) vs After (014 Studio) vs After (014 Sunset Highway) comparison
    const comparePath = path.join(RENDERS_DIR, 'compare-before-after-gt7.png');
    await composeComparison(page, BEFORE_012, studioHero, sunsetHero, comparePath);
    console.log('Saved:', path.relative(ROOT, comparePath));

    if (errors.length > 0) {
      console.error('Console/page errors during capture:', errors);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
