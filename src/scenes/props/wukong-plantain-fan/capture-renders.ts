import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const HTML_PATH = path.resolve(ROOT, 'dist-showcase/prop-wukong-plantain-fan.html');
const RENDERS_DIR = path.resolve(ROOT, 'src/scenes/props/wukong-plantain-fan/renders');
const REF_PATH =
  '/Users/moyu/Library/Application Support/orca/agy-sessions/74d3adb7a771f644a91ebeb4599ae63a/brain/41b3036c-d33f-470b-8ee6-15989b20172a/scratch/wukong-refs/item_plantain_fan.jpg';

async function waitFrames(page: import('playwright').Page, count: number) {
  await page.evaluate(async (n: number) => {
    for (let i = 0; i < n; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, count);
}

async function main() {
  fs.mkdirSync(RENDERS_DIR, { recursive: true });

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
    // 1. Capture widescreen 1280x720@2x crisp gallery renders (hero, macro, throat, backlit, ember)
    const wideCtx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 2,
    });
    const page = await wideCtx.newPage();
    const fileUrl = pathToFileURL(HTML_PATH);
    fileUrl.searchParams.set('hud', '0');
    fileUrl.searchParams.set('static', '1');
    await page.goto(fileUrl.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(
      () => Boolean((window as unknown as { __SHOWCASE__?: { ready?: boolean } }).__SHOWCASE__?.ready),
      { timeout: 45000 },
    );
    await waitFrames(page, 6);

    // hero.png (Cool Moonlit Gallery, Preset 1)
    await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__: { setMood(m: string): void; jumpPreset(id: string): void } }).__SHOWCASE__;
      api.setMood('moonlit');
      api.jumpPreset('hero');
    });
    await waitFrames(page, 6);
    await page.screenshot({ path: path.join(RENDERS_DIR, 'hero.png'), type: 'png' });

    // macro.png (Preset 2: Iridescent Membrane & Silver Filigree Macro)
    await page.evaluate(() => {
      (window as unknown as { __SHOWCASE__: { jumpPreset(id: string): void } }).__SHOWCASE__.jumpPreset('membrane');
    });
    await waitFrames(page, 6);
    await page.screenshot({ path: path.join(RENDERS_DIR, 'macro.png'), type: 'png' });

    // throat.png (Preset 3: Lotus Throat & Jade Charms Macro)
    await page.evaluate(() => {
      (window as unknown as { __SHOWCASE__: { jumpPreset(id: string): void } }).__SHOWCASE__.jumpPreset('throat');
    });
    await waitFrames(page, 6);
    await page.screenshot({ path: path.join(RENDERS_DIR, 'throat.png'), type: 'png' });

    // backlit.png (Preset 4: Backlit Rim View)
    await page.evaluate(() => {
      (window as unknown as { __SHOWCASE__: { jumpPreset(id: string): void } }).__SHOWCASE__.jumpPreset('backlit');
    });
    await waitFrames(page, 6);
    await page.screenshot({ path: path.join(RENDERS_DIR, 'backlit.png'), type: 'png' });

    // ember.png (Warm Ember Backlight, Preset 1)
    await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__: { setMood(m: string): void; jumpPreset(id: string): void } }).__SHOWCASE__;
      api.setMood('ember');
      api.jumpPreset('hero');
    });
    await waitFrames(page, 6);
    await page.screenshot({ path: path.join(RENDERS_DIR, 'ember.png'), type: 'png' });

    await wideCtx.close();

    // 2. Capture exact 960x960 square hero shot for 1:1 side-by-side comparison with 960x960 reference!
    const sqCtx = await browser.newContext({
      viewport: { width: 960, height: 960 },
      deviceScaleFactor: 1,
    });
    const sqPage = await sqCtx.newPage();
    await sqPage.goto(fileUrl.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sqPage.waitForFunction(
      () => Boolean((window as unknown as { __SHOWCASE__?: { ready?: boolean } }).__SHOWCASE__?.ready),
      { timeout: 45000 },
    );
    await sqPage.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__: { setMood(m: string): void; jumpPreset(id: string): void } }).__SHOWCASE__;
      api.setMood('moonlit');
      api.jumpPreset('hero');
    });
    await waitFrames(sqPage, 6);
    const heroSqBuf = await sqPage.screenshot({ type: 'png' });
    await sqCtx.close();

    // 3. Composite 1920x960 side-by-side compare-ref-vs-3d.png (Left = Reference, Right = Our 3D Hero)
    const refBuf = fs.readFileSync(REF_PATH);
    const refB64 = `data:image/webp;base64,${refBuf.toString('base64')}`;
    const heroB64 = `data:image/png;base64,${heroSqBuf.toString('base64')}`;

    const compCtx = await browser.newContext({ viewport: { width: 1920, height: 960 }, deviceScaleFactor: 1 });
    const compPage = await compCtx.newPage();
    await compPage.setContent(`
      <!doctype html>
      <html>
        <body style="margin:0;padding:0;background:#111;overflow:hidden;">
          <canvas id="c" width="1920" height="960"></canvas>
        </body>
      </html>
    `);
    const compDataUrl = await compPage.evaluate(
      async ({ leftSrc, rightSrc }: { leftSrc: string; rightSrc: string }) => {
        const imgL = await new Promise<HTMLImageElement>((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = reject;
          i.src = leftSrc;
        });
        const imgR = await new Promise<HTMLImageElement>((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = reject;
          i.src = rightSrc;
        });
        const c = document.getElementById('c') as HTMLCanvasElement;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(imgL, 0, 0, 960, 960);
        ctx.drawImage(imgR, 960, 0, 960, 960);
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(959, 0, 2, 960);
        ctx.font = '600 20px -apple-system, BlinkMacSystemFont, sans-serif';
        for (const [text, x] of [
          ['Reference · 芭蕉扇 (Official 960×960)', 20],
          ['Our 3D Hero · WebGPU TSL + Q3 iridescentMembrane', 980],
        ] as const) {
          const tw = ctx.measureText(text).width;
          ctx.fillStyle = 'rgba(12,14,18,0.74)';
          ctx.fillRect(x, 20, tw + 24, 34);
          ctx.fillStyle = '#eef4fa';
          ctx.fillText(text, x + 12, 44);
        }
        return c.toDataURL('image/png');
      },
      { leftSrc: refB64, rightSrc: heroB64 },
    );
    const compPng = Buffer.from(compDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
    fs.writeFileSync(path.join(RENDERS_DIR, 'compare-ref-vs-3d.png'), compPng);
    await compCtx.close();

    console.log('Captured renders in', RENDERS_DIR);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
