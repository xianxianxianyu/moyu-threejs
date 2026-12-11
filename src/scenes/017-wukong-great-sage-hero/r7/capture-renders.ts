import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const HTML_PATH = path.resolve(ROOT, 'dist-showcase/wukong-great-sage-hero-7r.html');
const RENDERS_DIR = path.resolve(ROOT, 'src/scenes/017-wukong-great-sage-hero/r7/renders');

interface ShotSpec {
  readonly file: string;
  readonly query: string;
  readonly width: number;
  readonly height: number;
}

const SHOTS: readonly ShotSpec[] = [
  {
    file: 'hero.png',
    query: '?hud=0&static=1&preset=hero&stance=hero-idle&env=shrine-studio',
    width: 1280,
    height: 960,
  },
  {
    file: 'macro-face-crown.png',
    query: '?hud=0&static=1&preset=macro-face&stance=portrait-gaze&env=shrine-studio',
    width: 1280,
    height: 960,
  },
  {
    file: 'macro-armor-jingubang.png',
    query: '?hud=0&static=1&preset=macro-armor&stance=hero-idle&env=shrine-studio',
    width: 1280,
    height: 960,
  },
  {
    file: 'armor-exploded-view.png',
    query: '?hud=0&static=1&preset=exploded&stance=hero-idle&explode=0.75&env=shrine-studio',
    width: 1280,
    height: 960,
  },
  {
    file: 'stance-shoulder-staff.png',
    query: '?hud=0&static=1&preset=hero&stance=shoulder-staff&env=thunderclap-dawn',
    width: 1280,
    height: 960,
  },
  {
    file: 'rear-cape-plumes.png',
    query: '?hud=0&static=1&preset=rear-plumes&stance=hero-idle&env=thunderclap-dawn',
    width: 1280,
    height: 960,
  },
];

async function main(): Promise<void> {
  fs.mkdirSync(RENDERS_DIR, { recursive: true });
  const baseUrl = pathToFileURL(HTML_PATH).href;

  const browser = await chromium.launch({
    headless: true,
    args: [
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  });

  try {
    for (const shot of SHOTS) {
      const ctx = await browser.newContext({
        viewport: { width: shot.width, height: shot.height },
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(String(e)));

      await page.goto(baseUrl + shot.query, { waitUntil: 'load', timeout: 45000 });
      await page.waitForFunction(
        () => {
          const s = (window as unknown as { __SHOWCASE__?: { ready?: boolean; error?: string } }).__SHOWCASE__;
          return Boolean(s && (s.ready || s.error));
        },
        null,
        { timeout: 45000 },
      );

      // Let 10 animation frames settle cleanly (string eval avoids tsx __name helper injection)
      await page.evaluate(
        'new Promise((res) => { let n = 0; function step() { if (++n >= 10) res(); else requestAnimationFrame(step); } requestAnimationFrame(step); })',
      );

      const snap = await page.evaluate(() => {
        const s = (window as unknown as { __SHOWCASE__?: Record<string, unknown> }).__SHOWCASE__;
        return {
          backend: s?.backend,
          drawCalls: s?.drawCalls,
          triangles: s?.triangles,
          error: s?.error,
        };
      });

      const outPath = path.join(RENDERS_DIR, shot.file);
      await page.screenshot({ path: outPath });
      console.log(
        `Captured ${shot.file} (${snap.backend}, draws=${snap.drawCalls}, tris=${snap.triangles}, errors=${errors.length})`,
      );
      if (snap.error || errors.length > 0) {
        console.error('  Errors:', snap.error, errors);
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
