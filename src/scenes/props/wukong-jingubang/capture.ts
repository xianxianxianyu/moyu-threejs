import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const HTML_PATH = path.resolve(ROOT, 'dist-showcase/prop-wukong-jingubang.html');
const OUT_DIR = path.resolve(ROOT, 'src/scenes/props/wukong-jingubang/renders');
const REF_IMG_PATH =
  '/Users/moyu/Library/Application Support/orca/agy-sessions/74d3adb7a771f644a91ebeb4599ae63a/brain/41b3036c-d33f-470b-8ee6-15989b20172a/.user_uploaded/uploaded_media_0_1796891549421.jpg';

async function waitFrames(page: import('playwright').Page, count = 6): Promise<void> {
  await page.evaluate(
    `(n) => new Promise((resolve) => {
      let i = 0;
      function tick() { if (++i >= n) resolve(); else requestAnimationFrame(tick); }
      requestAnimationFrame(tick);
    })(${count})`,
  );
}

async function main(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });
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
    // 1. Capture standard 1280×720 renders (hero, macro, arch, endcap, torchlight)
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const url = pathToFileURL(HTML_PATH);
    url.searchParams.set('hud', '0');
    url.searchParams.set('static', '1');
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(
      () => (window as unknown as { __SHOWCASE__?: { ready?: boolean } }).__SHOWCASE__?.ready === true,
      undefined,
      { timeout: 45000 },
    );
    await waitFrames(page, 8);

    const captureView = async (preset: string, mood: 'gallery' | 'torchlight', outName: string) => {
      await page.evaluate(
        ({ p, m }) => {
          const api = (window as unknown as {
            __SHOWCASE__: { jumpPreset: (id: string) => void; setMood: (m: string) => void };
          }).__SHOWCASE__;
          api.setMood(m);
          api.jumpPreset(p);
        },
        { p: preset, m: mood },
      );
      await waitFrames(page, 8);
      const outPath = path.join(OUT_DIR, outName);
      await page.screenshot({ path: outPath, type: 'png' });
      console.log(`Captured ${path.relative(ROOT, outPath)}`);
    };

    await captureView('hero', 'gallery', 'hero.png');
    await captureView('dragon', 'gallery', 'macro.png');
    await captureView('arch', 'gallery', 'arch.png');
    await captureView('endcap', 'gallery', 'endcap.png');
    await captureView('hero', 'torchlight', 'torchlight.png');
    await ctx.close();

    // 2. Capture portrait macro matching Reference Image #1 aspect ratio for crisp 1:1 side-by-side comparison
    const macroCtx = await browser.newContext({ viewport: { width: 640, height: 1040 }, deviceScaleFactor: 2 });
    const macroPage = await macroCtx.newPage();
    const mUrl = pathToFileURL(HTML_PATH);
    mUrl.searchParams.set('hud', '0');
    mUrl.searchParams.set('static', '1');
    mUrl.searchParams.set('view', 'dragon');
    await macroPage.goto(mUrl.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await macroPage.waitForFunction(
      () => (window as unknown as { __SHOWCASE__?: { ready?: boolean } }).__SHOWCASE__?.ready === true,
      undefined,
      { timeout: 45000 },
    );
    await waitFrames(macroPage, 8);
    const portraitMacroBuf = await macroPage.screenshot({ type: 'png' });
    await macroCtx.close();

    // 3. Compose side-by-side compare-ref-vs-3d.png (Left = Primary Ref #1, Right = Our 3D Macro)
    const refBase64 = fs.readFileSync(REF_IMG_PATH).toString('base64');
    const macroBase64 = portraitMacroBuf.toString('base64');
    const compCtx = await browser.newContext({ viewport: { width: 1280, height: 1080 }, deviceScaleFactor: 1 });
    const compPage = await compCtx.newPage();
    await compPage.setContent(`
      <!doctype html>
      <html>
      <head>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body {
            width: 1280px; height: 1080px; background: #0c0e13; color: #f0d07a;
            font: 600 18px/1.3 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
            display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 8px;
          }
          .pane {
            position: relative; background: #101319; border: 1px solid rgba(240, 208, 122, 0.25);
            border-radius: 10px; overflow: hidden; display: flex; align-items: center; justify-content: center;
          }
          .pane.ref { background: #ffffff; }
          img { width: 100%; height: 100%; object-fit: contain; display: block; }
          .tag {
            position: absolute; top: 14px; left: 14px; padding: 6px 12px; border-radius: 7px;
            background: rgba(10, 12, 18, 0.78); border: 1px solid rgba(240, 208, 122, 0.45);
            color: #f4dc8c; font-size: 14px; letter-spacing: 0.04em;
          }
        </style>
      </head>
      <body>
        <div class="pane ref">
          <img src="data:image/jpeg;base64,${refBase64}" />
          <div class="tag">PRIMARY REFERENCE (#1) · 如意金箍棒 Official Relief</div>
        </div>
        <div class="pane">
          <img src="data:image/png;base64,${macroBase64}" />
          <div class="tag">OUR 3D MACRO · Q3 reliefCavityGoldPolish + 3D Coiled Dragon &amp; Arches</div>
        </div>
      </body>
      </html>
    `);
    await compPage.waitForTimeout(200);
    const compPath = path.join(OUT_DIR, 'compare-ref-vs-3d.png');
    await compPage.screenshot({ path: compPath, type: 'png' });
    console.log(`Captured ${path.relative(ROOT, compPath)}`);
    await compCtx.close();
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
