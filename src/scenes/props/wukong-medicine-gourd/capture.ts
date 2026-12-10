import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright';

const ROOT = process.cwd();
const HTML_PATH = path.resolve(ROOT, 'dist-showcase/prop-wukong-medicine-gourd.html');
const OUT_DIR = path.resolve(ROOT, 'src/scenes/props/wukong-medicine-gourd/renders');
const REF_IMG_PATH =
  '/Users/moyu/Library/Application Support/orca/agy-sessions/74d3adb7a771f644a91ebeb4599ae63a/brain/41b3036c-d33f-470b-8ee6-15989b20172a/scratch/wukong-refs/item_medicine_gourd.jpg';

async function waitFrames(page: Page, count = 6): Promise<void> {
  await page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, count);
}

async function waitReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const api = (window as unknown as { __SHOWCASE__?: { ready?: boolean; error?: string } }).__SHOWCASE__;
      if (api?.error) throw new Error(api.error);
      return api?.ready === true;
    },
    { timeout: 45000 },
  );
  await waitFrames(page, 10);
}

async function composeCanvasImage(
  page: Page,
  width: number,
  height: number,
  panels: { dataUrl: string; x: number; y: number; w: number; h: number; label: string }[],
  outPath: string,
): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.setContent(
    `<!doctype html><html><body style="margin:0;background:#0e1017;overflow:hidden;"><canvas id="c" width="${width}" height="${height}"></canvas></body></html>`,
  );
  await page.evaluate(async (items) => {
    const canvas = document.getElementById('c') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0e1017';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (const p of items) {
      const img = await new Promise<HTMLImageElement>((res, rej) => {
        const el = new Image();
        el.onload = () => res(el);
        el.onerror = (e) => rej(e);
        el.src = p.dataUrl;
      });
      // Center-crop cover fit into target rect
      const srcAspect = img.width / img.height;
      const dstAspect = p.w / p.h;
      let sx = 0,
        sy = 0,
        sw = img.width,
        sh = img.height;
      if (srcAspect > dstAspect) {
        sw = img.height * dstAspect;
        sx = (img.width - sw) * 0.5;
      } else {
        sh = img.width / dstAspect;
        sy = (img.height - sh) * 0.5;
      }
      ctx.drawImage(img, sx, sy, sw, sh, p.x, p.y, p.w, p.h);

      // Subtle frame & top label pill
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 2;
      ctx.strokeRect(p.x + 1, p.y + 1, p.w - 2, p.h - 2);

      ctx.font = '600 18px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      const tw = ctx.measureText(p.label).width;
      ctx.fillStyle = 'rgba(12, 14, 20, 0.72)';
      ctx.fillRect(p.x + 14, p.y + 14, tw + 24, 34);
      ctx.strokeStyle = 'rgba(232, 195, 107, 0.55)';
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x + 14, p.y + 14, tw + 24, 34);
      ctx.fillStyle = '#f0e9db';
      ctx.fillText(p.label, p.x + 26, p.y + 37);
    }
  }, panels);

  await page.screenshot({ path: outPath, type: 'png' });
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
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();

    const url = pathToFileURL(HTML_PATH);
    url.searchParams.set('hud', '0');
    url.searchParams.set('static', '1');
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitReady(page);

    // 1. Hero Studio render
    await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__?: { jumpPreset(id: string): void; setMood(m: string): void; setTurntableAngle(r: number): void } }).__SHOWCASE__!;
      api.setMood('studio');
      api.setTurntableAngle(0);
      api.jumpPreset('hero');
    });
    await waitFrames(page, 8);
    const heroBuf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(path.join(OUT_DIR, 'hero.png'), heroBuf);
    console.log('Saved renders/hero.png');

    // 2. Macro views (porcelain, ebony, waist, rear 180°) -> composite high-res 2x2 macro.png
    const macroShots: { label: string; buf: Buffer }[] = [];
    const macroPlan: { preset: string; angle: number; label: string }[] = [
      { preset: 'porcelain', angle: 0.0, label: 'Cobalt Porcelain Glaze & Raised Gold-Leaf Scrollwork' },
      { preset: 'ebony', angle: 0.0, label: 'Carved Ebony, Ivory Clouds, Silver Huiwen & Fluted Jade' },
      { preset: 'waist', angle: 0.0, label: 'Hammered Brass Waist Rim, Crimson Braid & Tassel' },
      { preset: 'hero', angle: Math.PI, label: '180° Reverse Silhouette & Seamless Wrap Continuity' },
    ];
    for (const step of macroPlan) {
      await page.evaluate(({ preset, angle }) => {
        const api = (window as unknown as { __SHOWCASE__?: { jumpPreset(id: string): void; setTurntableAngle(r: number): void } }).__SHOWCASE__!;
        api.setTurntableAngle(angle);
        api.jumpPreset(preset);
      }, step);
      await waitFrames(page, 8);
      macroShots.push({ label: step.label, buf: await page.screenshot({ type: 'png' }) });
    }

    // 3. Candlelit Apothecary mood render
    await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__?: { jumpPreset(id: string): void; setMood(m: string): void; setTurntableAngle(r: number): void } }).__SHOWCASE__!;
      api.setTurntableAngle(0);
      api.setMood('candlelit');
      api.jumpPreset('hero');
    });
    await waitFrames(page, 10);
    const candleBuf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(path.join(OUT_DIR, 'candlelit.png'), candleBuf);
    console.log('Saved renders/candlelit.png');

    // 4. Square 800x800 hero capture on the SAME WebGPU page (no second GPU context!)
    await page.setViewportSize({ width: 800, height: 800 });
    await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__?: { jumpPreset(id: string): void; setMood(m: string): void; setTurntableAngle(r: number): void } }).__SHOWCASE__!;
      api.setMood('studio');
      api.setTurntableAngle(0);
      api.jumpPreset('hero');
    });
    await waitFrames(page, 8);
    const sqHeroBuf = await page.screenshot({ type: 'png' });
    await context.close();

    // Compose 2x2 macro.png & side-by-side compare-ref-vs-3d.png on a lightweight 2D canvas context
    const compCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
    const compPage = await compCtx.newPage();
    await composeCanvasImage(
      compPage,
      1600,
      1000,
      [
        { dataUrl: `data:image/png;base64,${macroShots[0].buf.toString('base64')}`, x: 0, y: 0, w: 800, h: 500, label: macroShots[0].label },
        { dataUrl: `data:image/png;base64,${macroShots[1].buf.toString('base64')}`, x: 800, y: 0, w: 800, h: 500, label: macroShots[1].label },
        { dataUrl: `data:image/png;base64,${macroShots[2].buf.toString('base64')}`, x: 0, y: 500, w: 800, h: 500, label: macroShots[2].label },
        { dataUrl: `data:image/png;base64,${macroShots[3].buf.toString('base64')}`, x: 800, y: 500, w: 800, h: 500, label: macroShots[3].label },
      ],
      path.join(OUT_DIR, 'macro.png'),
    );
    console.log('Saved renders/macro.png');

    // Compose side-by-side compare-ref-vs-3d.png (1600x800)
    const refBuf = fs.readFileSync(REF_IMG_PATH);
    // Note: item_medicine_gourd.jpg is WebP-encoded with .jpg extension; Chromium Image() decodes both seamlessly via image/webp or image/jpeg
    const refMime = refBuf.subarray(0, 4).toString('ascii') === 'RIFF' ? 'image/webp' : 'image/jpeg';
    await composeCanvasImage(
      compPage,
      1600,
      800,
      [
        {
          dataUrl: `data:${refMime};base64,${refBuf.toString('base64')}`,
          x: 0,
          y: 0,
          w: 800,
          h: 800,
          label: 'OFFICIAL REFERENCE · 药师葫芦 (Black Myth: Wukong)',
        },
        {
          dataUrl: `data:image/png;base64,${sqHeroBuf.toString('base64')}`,
          x: 800,
          y: 0,
          w: 800,
          h: 800,
          label: 'OUR 3D HERO PROP · WebGPU + Q3 porcelainGlazeGilt',
        },
      ],
      path.join(OUT_DIR, 'compare-ref-vs-3d.png'),
    );
    console.log('Saved renders/compare-ref-vs-3d.png');

    await compCtx.close();
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
