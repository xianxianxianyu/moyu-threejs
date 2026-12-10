import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright';

const ROOT = process.cwd();
const HTML_PATH = path.resolve(ROOT, 'dist-showcase/wukong-pagoda-realm-7r.html');
const OUT_DIR = path.resolve(ROOT, 'src/scenes/010-wukong-pagoda-realm/r7/renders');
const PRIMARY_REF =
  '/Users/moyu/Library/Application Support/orca/agy-sessions/74d3adb7a771f644a91ebeb4599ae63a/brain/41b3036c-d33f-470b-8ee6-15989b20172a/scratch/wukong-refs/scene_pagoda_realm.jpg';

async function waitFrames(page: Page, count = 8): Promise<void> {
  await page.evaluate(
    `(n) => new Promise((resolve) => {
      let i = 0;
      function tick() { if (++i >= n) resolve(); else requestAnimationFrame(tick); }
      requestAnimationFrame(tick);
    })(${count})`,
  );
}

async function openRound(
  browser: import('playwright').Browser,
  round: string,
  opts: { width?: number; height?: number; dpr?: number; view?: string; mood?: string } = {},
) {
  const ctx = await browser.newContext({
    viewport: { width: opts.width ?? 1280, height: opts.height ?? 720 },
    deviceScaleFactor: opts.dpr ?? 1,
  });
  const page = await ctx.newPage();
  const url = pathToFileURL(HTML_PATH);
  url.searchParams.set('round', round);
  url.searchParams.set('hud', '0');
  url.searchParams.set('static', '1');
  if (opts.view) url.searchParams.set('view', opts.view);
  if (opts.mood) url.searchParams.set('mood', opts.mood);

  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(
    () => (window as unknown as { __SHOWCASE__?: { ready?: boolean } }).__SHOWCASE__?.ready === true,
    undefined,
    { timeout: 45000 },
  );
  await waitFrames(page, 8);
  return { ctx, page };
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
    // 1. Capture high-res R7 renders: hero, closeup, walkway, top45, overview, crimson mood
    const { ctx, page } = await openRound(browser, 'r7', { width: 1280, height: 720, dpr: 2 });

    const capturePreset = async (preset: string, mood: 'skylight' | 'crimson', fileName: string) => {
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
      await waitFrames(page, 10);
      const outPath = path.join(OUT_DIR, fileName);
      await page.screenshot({ path: outPath, type: 'png' });
      console.log(`Captured ${path.relative(ROOT, outPath)}`);
    };

    await capturePreset('hero', 'skylight', 'hero.png');
    await capturePreset('closeup', 'skylight', 'closeup.png');
    await capturePreset('walkway', 'skylight', 'walkway.png');
    await capturePreset('top45', 'skylight', 'top45.png');
    await capturePreset('overview', 'skylight', 'overview.png');
    await capturePreset('hero', 'crimson', 'crimson.png');

    const telemetry = await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__: Record<string, unknown> }).__SHOWCASE__;
      return {
        backend: api.backend,
        lutBakeMs: api.lutBakeMs,
        scriptReliefBakeMs: api.scriptReliefBakeMs,
        loadMs: api.loadMs,
        drawCalls: api.drawCalls,
        triangles: api.triangles,
        gatesPassed: api.gatesPassed,
        gatesTotal: api.gatesTotal,
      };
    });
    fs.writeFileSync(path.join(OUT_DIR, 'metrics.json'), JSON.stringify(telemetry, null, 2));
    await ctx.close();

    // 2. Capture R1..R6 evolution panels for authentic `evolution-r1-r7.png`
    const rounds: { id: string; title: string; subtitle: string }[] = [
      { id: 'r1', title: 'R1 · Whitebox & Scale', subtitle: '45.2m Pagoda + Chasm Volumes' },
      { id: 'r2', title: 'R2 · Silhouette Blockout', subtitle: 'Cloud Scrolls + 6 Guardians + 264 Teeth' },
      { id: 'r3', title: 'R3 · Clay Value & Sky IBL', subtitle: '#9a9a9a Clay + StaticShadowBaker' },
      { id: 'r4', title: 'R4 · Material LookDev Lab', subtitle: 'Q1 LUT + Q3 carvedScriptRelief' },
      { id: 'r5', title: 'R5 · PBR Integration & AO', subtitle: '12 TSL Recipes + CPU bakeOcc' },
      { id: 'r6', title: 'R6 · Dressing, Mist & Post', subtitle: 'Rubble + Snow/Mist + AdaptivePostStack' },
    ];

    const panelB64: { title: string; subtitle: string; b64: string }[] = [];
    for (const r of rounds) {
      const { ctx: rCtx, page: rPage } = await openRound(browser, r.id, { width: 640, height: 360, dpr: 1 });
      const buf = await rPage.screenshot({ type: 'png' });
      panelB64.push({ title: r.title, subtitle: r.subtitle, b64: buf.toString('base64') });
      await rCtx.close();
      console.log(`Captured evolution panel ${r.id}`);
    }

    // Add R7 hero & R7 crimson as final two panels of the 4×2 evolution sheet!
    const heroBuf = fs.readFileSync(path.join(OUT_DIR, 'hero.png'));
    const crimsonBuf = fs.readFileSync(path.join(OUT_DIR, 'crimson.png'));
    panelB64.push({
      title: 'R7 · 60fps Ship (Skylight)',
      subtitle: 'StaticMergeProxy + Native Retina 2.0×',
      b64: heroBuf.toString('base64'),
    });
    panelB64.push({
      title: 'R7 · Crimson Curse Chant',
      subtitle: 'Live Mood Toggle + Pulsing Sutra Script',
      b64: crimsonBuf.toString('base64'),
    });

    // Compose 4×2 `evolution-r1-r7.png` (1920×600 crisp labeled grid)
    const evoCtx = await browser.newContext({ viewport: { width: 1920, height: 640 }, deviceScaleFactor: 1 });
    const evoPage = await evoCtx.newPage();
    const cardsHtml = panelB64
      .map(
        (p) => `
      <div class="card">
        <img src="data:image/png;base64,${p.b64}" />
        <div class="cap"><b>${p.title}</b><span>${p.subtitle}</span></div>
      </div>`,
      )
      .join('');
    await evoPage.setContent(`<!doctype html><html><head><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        width: 1920px; height: 640px; background: #0a0e13; color: #e9eff2;
        font: 500 13px/1.3 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
        display: grid; grid-template-columns: repeat(4, 1fr); grid-template-rows: repeat(2, 1fr);
        gap: 10px; padding: 10px;
      }
      .card {
        position: relative; overflow: hidden; border-radius: 8px;
        border: 1px solid rgba(157, 212, 199, 0.25); background: #10151c;
      }
      img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .cap {
        position: absolute; left: 8px; right: 8px; bottom: 8px;
        background: rgba(8, 12, 16, 0.78); border: 1px solid rgba(157, 212, 199, 0.30);
        border-radius: 6px; padding: 5px 8px; display: flex; flex-direction: column;
      }
      .cap b { color: #9dd4c7; font-size: 13px; }
      .cap span { color: #aebcc2; font-size: 11px; }
    </style></head><body>${cardsHtml}</body></html>`);
    await evoPage.waitForTimeout(150);
    const evoPath = path.join(OUT_DIR, 'evolution-r1-r7.png');
    await evoPage.screenshot({ path: evoPath, type: 'png' });
    console.log(`Captured ${path.relative(ROOT, evoPath)}`);
    await evoCtx.close();

    // 3. Compose high-res side-by-side `compare-ref-vs-3d.png` (Left = Primary Ref, Right = Our R7 Hero)
    const refB64 = fs.readFileSync(PRIMARY_REF).toString('base64');
    const compCtx = await browser.newContext({ viewport: { width: 1920, height: 600 }, deviceScaleFactor: 1 });
    const compPage = await compCtx.newPage();
    await compPage.setContent(`<!doctype html><html><head><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        width: 1920px; height: 600px; background: #090d12; color: #e9eff2;
        font: 600 16px/1.3 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
        display: grid; grid-template-columns: 1fr 1fr; gap: 10px; padding: 10px;
      }
      .pane {
        position: relative; overflow: hidden; border-radius: 10px;
        border: 1px solid rgba(157, 212, 199, 0.30); background: #0f141a;
      }
      img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .tag {
        position: absolute; top: 12px; left: 12px; padding: 6px 12px; border-radius: 7px;
        background: rgba(8, 12, 16, 0.80); border: 1px solid rgba(157, 212, 199, 0.42);
        color: #b4e4d9; font-size: 13px; letter-spacing: 0.03em;
      }
    </style></head><body>
      <div class="pane">
        <img src="data:image/jpeg;base64,${refB64}" />
        <div class="tag">PRIMARY REFERENCE · Black Myth: Wukong — 浮屠界 Pagoda Realm (1920×1080)</div>
      </div>
      <div class="pane">
        <img src="data:image/png;base64,${heroBuf.toString('base64')}" />
        <div class="tag">OUR R7 WEBGPU 3D HERO · Q3 carvedScriptRelief + 45m Procedural Bronze Stupa</div>
      </div>
    </body></html>`);
    await compPage.waitForTimeout(150);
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
