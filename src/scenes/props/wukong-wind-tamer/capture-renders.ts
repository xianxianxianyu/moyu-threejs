import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const HTML_ABS = path.resolve(ROOT, 'dist-showcase/prop-wukong-wind-tamer.html');
const OUT_DIR = path.resolve(ROOT, 'src/scenes/props/wukong-wind-tamer/renders');
const REF_ABS =
  '/Users/moyu/Library/Application Support/orca/agy-sessions/74d3adb7a771f644a91ebeb4599ae63a/brain/41b3036c-d33f-470b-8ee6-15989b20172a/scratch/wukong-refs/item_wind_tamer.jpg';

async function waitReady(page: import('playwright').Page): Promise<void> {
  await page.evaluate(async () => {
    const deadline = performance.now() + 45000;
    while (performance.now() < deadline) {
      const api = (window as unknown as { __SHOWCASE__?: { ready?: boolean; error?: string } }).__SHOWCASE__;
      if (api?.error) throw new Error(api.error);
      if (api?.ready === true) return;
      await new Promise((r) => setTimeout(r, 60));
    }
    throw new Error('Timed out waiting for __SHOWCASE__.ready');
  });
  await page.evaluate(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
  });
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    args: ['--enable-unsafe-webgpu', '--use-gl=angle', '--use-angle=metal', '--enable-features=Vulkan'],
  });

  try {
    // 1. Widescreen 1280x720@2x renders: hero.png, macro.png, portal.png, shrine.png
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    const url = pathToFileURL(HTML_ABS);
    url.searchParams.set('hud', '0');
    url.searchParams.set('static', '1');
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitReady(page);

    // Hero (Museum Silver Rim)
    await page.screenshot({ path: path.join(OUT_DIR, 'hero.png'), type: 'png' });

    // Macro (Equatorial 回纹 & Filigree Macro)
    await page.evaluate(() => {
      (window as unknown as { __SHOWCASE__?: { jumpPreset?: (id: string) => void } }).__SHOWCASE__?.jumpPreset?.('equator');
    });
    await page.evaluate(async () => {
      for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    });
    await page.screenshot({ path: path.join(OUT_DIR, 'macro.png'), type: 'png' });

    // Portal Macro (Lower Portal & Inner Core)
    await page.evaluate(() => {
      (window as unknown as { __SHOWCASE__?: { jumpPreset?: (id: string) => void } }).__SHOWCASE__?.jumpPreset?.('portal');
    });
    await page.evaluate(async () => {
      for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    });
    await page.screenshot({ path: path.join(OUT_DIR, 'portal.png'), type: 'png' });

    // Shrine Mood Hero (Amber Shrine Glow)
    await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__?: { jumpPreset?: (id: string) => void; setMood?: (m: string) => void } }).__SHOWCASE__;
      api?.jumpPreset?.('hero');
      api?.setMood?.('shrine');
    });
    await page.evaluate(async () => {
      for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));
    });
    await page.screenshot({ path: path.join(OUT_DIR, 'shrine.png'), type: 'png' });
    await ctx.close();

    // 2. Square 800x800 Hero render for 1:1 side-by-side comparison with item_wind_tamer.jpg
    const sqCtx = await browser.newContext({
      viewport: { width: 800, height: 800 },
      deviceScaleFactor: 1,
    });
    const sqPage = await sqCtx.newPage();
    await sqPage.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitReady(sqPage);
    const heroSqBuf = await sqPage.screenshot({ type: 'png' });
    await sqCtx.close();

    // 3. Composite compare-ref-vs-3d.png (1600x840) via Chromium Canvas
    const refBuf = fs.readFileSync(REF_ABS);
    const refDataUrl = `data:image/webp;base64,${refBuf.toString('base64')}`;
    const renderDataUrl = `data:image/png;base64,${heroSqBuf.toString('base64')}`;

    const compCtx = await browser.newContext({ viewport: { width: 1620, height: 860 } });
    const compPage = await compCtx.newPage();
    const outDataUrl = await compPage.evaluate(
      async ({ leftUrl, rightUrl }: { leftUrl: string; rightUrl: string }) => {
        const [leftImg, rightImg] = await Promise.all(
          [leftUrl, rightUrl].map(
            (src) =>
              new Promise<HTMLImageElement>((resolve, reject) => {
                const img = new Image();
                img.onload = () => resolve(img);
                img.onerror = reject;
                img.src = src;
              }),
          ),
        );
        const canvas = document.createElement('canvas');
        canvas.width = 1620;
        canvas.height = 856;
        const g = canvas.getContext('2d')!;
        g.fillStyle = '#0d0e11';
        g.fillRect(0, 0, canvas.width, canvas.height);

        // Draw left reference & right 3D render cleanly at 800x800 each
        g.drawImage(leftImg, 6, 50, 800, 800);
        g.drawImage(rightImg, 814, 50, 800, 800);

        // Subtle center divider
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.fillRect(809, 50, 2, 800);

        // Clean studio header labels
        g.fillStyle = '#e8edf4';
        g.font = '600 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        g.fillText('REFERENCE · item_wind_tamer.jpg (Official HD)', 20, 32);
        g.fillText('3D RENDER · 定风珠 Wind Tamer (WebGPU · Q3 filigreeOpenworkRelief)', 828, 32);

        return canvas.toDataURL('image/png');
      },
      { leftUrl: refDataUrl, rightUrl: renderDataUrl },
    );
    const pngBase64 = outDataUrl.replace(/^data:image\/png;base64,/, '');
    fs.writeFileSync(path.join(OUT_DIR, 'compare-ref-vs-3d.png'), Buffer.from(pngBase64, 'base64'));
    await compCtx.close();

    console.log('Captured renders in', OUT_DIR);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
