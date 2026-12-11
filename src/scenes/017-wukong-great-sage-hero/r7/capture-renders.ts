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

    // Compose side-by-side compare-ref-vs-3d.png (Left = Official Game Science Reference, Right = Our R7 Hero)
    const refPath = path.resolve(ROOT, 'src/scenes/017-wukong-great-sage-hero/refs/ref-01-great-sage-armor-full.webp');
    const heroPath = path.join(RENDERS_DIR, 'hero.png');
    if (fs.existsSync(refPath) && fs.existsSync(heroPath)) {
      const refDataUrl = `data:image/webp;base64,${fs.readFileSync(refPath).toString('base64')}`;
      const heroDataUrl = `data:image/png;base64,${fs.readFileSync(heroPath).toString('base64')}`;
      const ctx = await browser.newContext({ viewport: { width: 2048, height: 960 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      await page.setContent(`<!doctype html><html><body style="margin:0;background:#0a0b0f;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,sans-serif;">
        <canvas id="c" width="2048" height="960"></canvas>
        <script>
          window.__composeCompare = async function(leftUrl, rightUrl) {
            function loadImg(src) {
              return new Promise(function(res, rej) {
                var i = new Image();
                i.onload = function() { res(i); };
                i.onerror = rej;
                i.src = src;
              });
            }
            var imgs = await Promise.all([loadImg(leftUrl), loadImg(rightUrl)]);
            var imgL = imgs[0], imgR = imgs[1];
            var canvas = document.getElementById('c');
            var ctx2d = canvas.getContext('2d');
            ctx2d.fillStyle = '#0e1016';
            ctx2d.fillRect(0, 0, 2048, 960);

            var hdrH = 42;
            function drawFit(img, x, y, w, h, bg) {
              ctx2d.fillStyle = bg;
              ctx2d.fillRect(x, y, w, h);
              var scale = Math.min(w / img.width, h / img.height);
              var dw = img.width * scale;
              var dh = img.height * scale;
              ctx2d.drawImage(img, x + (w - dw) * 0.5, y + (h - dh) * 0.5, dw, dh);
            }

            drawFit(imgL, 0, hdrH, 780, 960 - hdrH, '#12141a');
            drawFit(imgR, 784, hdrH, 1264, 960 - hdrH, '#050608');

            ctx2d.fillStyle = '#c89b3c';
            ctx2d.fillRect(780, 0, 4, 960);

            ctx2d.fillStyle = '#090a0e';
            ctx2d.fillRect(0, 0, 2048, hdrH);
            ctx2d.fillStyle = '#a0a6b4';
            ctx2d.font = '500 13px -apple-system, BlinkMacSystemFont, sans-serif';
            ctx2d.fillText('OFFICIAL REFERENCE: Black Myth: Wukong Gold Suozi Armor (Game Science)', 18, 26);
            ctx2d.fillText('OUR R7 WEBGPU 3D HERO: 017-wukong-great-sage-hero (Real-Time Offline WebGPU)', 804, 26);
          };
        </script>
      </body></html>`);
      await page.evaluate(
        ({ leftUrl, rightUrl }) =>
          (window as unknown as { __composeCompare: (a: string, b: string) => Promise<void> }).__composeCompare(
            leftUrl,
            rightUrl,
          ),
        { leftUrl: refDataUrl, rightUrl: heroDataUrl },
      );
      await page.screenshot({ path: path.join(RENDERS_DIR, 'compare-ref-vs-3d.png') });
      console.log('Captured compare-ref-vs-3d.png (2048x960 side-by-side)');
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
