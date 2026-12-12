/**
 * 018 · R7 visual audit renders from the deterministic 120 Hz scripted replay (WebGPU, file://).
 *   npx tsx src/scenes/018-wukong-combat-arena/r7/capture-renders.ts
 * Each shot seeks the replay kernel to an exact tick (`?replay=1&t=…&freeze=1`), so renders are reproducible.
 * Also writes `compare-ref-vs-3d.png` (vetted 017 Great Sage reference vs the combat hero frame).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const HTML_PATH = path.resolve(ROOT, 'dist-showcase/wukong-combat-arena-7r.html');
const RENDERS_DIR = path.resolve(ROOT, 'src/scenes/018-wukong-combat-arena/r7/renders');

interface ShotSpec {
  readonly file: string;
  readonly query: string;
}

// Timestamps mirror `RENDER_TIMESTAMPS` in ../brief.ts (kept literal so this Node script stays bundle-free).
const SHOTS: readonly ShotSpec[] = [
  { file: 'combat-hero-clash.png', query: '?replay=1&t=0.95&freeze=1&hud=0&preset=gameplay' },
  { file: 'combat-heavy-smash.png', query: '?replay=1&t=3.29&freeze=1&hud=0&preset=gameplay' },
  { file: 'combat-closeup-grip-foot.png', query: '?replay=1&t=3.85&freeze=1&hud=0&preset=macro-grip' },
  { file: 'combat-camera-pillar-avoid.png', query: '?replay=1&t=8.45&freeze=1&hud=0&preset=gameplay' },
  { file: 'combat-verification-hud.png', query: '?replay=1&t=7.98&freeze=1&hud=1&preset=gameplay' },
];

const WIDTH = Number(process.env.SHOT_W ?? 1920);
const HEIGHT = Number(process.env.SHOT_H ?? 1080);

async function main(): Promise<void> {
  fs.mkdirSync(RENDERS_DIR, { recursive: true });
  const baseUrl = pathToFileURL(HTML_PATH).href;
  const only = process.argv[2];
  const browser = await chromium.launch({
    headless: true,
    args: ['--enable-unsafe-webgpu', '--use-gl=angle', '--use-angle=metal', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
  });
  const report: Record<string, unknown>[] = [];
  try {
    for (const shot of SHOTS) {
      if (only && !shot.file.includes(only)) continue;
      const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`);
      });
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(baseUrl + shot.query, { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction(
        () => {
          const s = (window as unknown as { __SHOWCASE__?: { ready?: boolean; error?: string } }).__SHOWCASE__;
          return Boolean(s && (s.ready || s.error));
        },
        null,
        { timeout: 60000 },
      );
      await page.evaluate(
        'new Promise((res) => { let n = 0; function step() { if (++n >= 12) setTimeout(res, 700); else requestAnimationFrame(step); } requestAnimationFrame(step); })',
      );
      const snap = await page.evaluate(() => {
        const s = (window as unknown as { __SHOWCASE__?: Record<string, unknown> & { rigFidelity?: () => unknown; stateHash?: () => string } }).__SHOWCASE__;
        return {
          backend: s?.backend,
          tick: s?.simTick,
          fsm: s?.fsm,
          stl: s?.stl,
          rigFidelity: s?.rigFidelity?.(),
          stateHash: s?.stateHash?.(),
          error: s?.error,
        };
      });
      await page.screenshot({ path: path.join(RENDERS_DIR, shot.file) });
      report.push({ file: shot.file, query: shot.query, ...snap, consoleIssues: errors.length });
      console.log(`Captured ${shot.file} (${String(snap.backend)}, tick=${String(snap.tick)}, fsm=${JSON.stringify(snap.fsm)}, hash=${String(snap.stateHash)}, issues=${errors.length})`);
      if (snap.error || errors.length > 0) console.error('  Issues:', snap.error, errors);
      await ctx.close();
    }

    const refPath = path.resolve(ROOT, 'src/scenes/017-wukong-great-sage-hero/refs/ref-01-great-sage-armor-full.webp');
    const heroPath = path.join(RENDERS_DIR, 'combat-hero-clash.png');
    if (!only && fs.existsSync(refPath) && fs.existsSync(heroPath)) {
      const ctx = await browser.newContext({ viewport: { width: 2048, height: 960 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      await page.setContent('<!doctype html><html><body style="margin:0;background:#0a0b0f"><canvas id="c" width="2048" height="960"></canvas></body></html>');
      await page.evaluate(
        `(async function(l, r) {
          function load(src) { return new Promise(function(res, rej) { var i = new Image(); i.onload = function() { res(i); }; i.onerror = rej; i.src = src; }); }
          var imgs = await Promise.all([load(l), load(r)]);
          var c = document.getElementById('c').getContext('2d');
          c.fillStyle = '#0e1016'; c.fillRect(0, 0, 2048, 960);
          function fit(img, x, y, w, h) { var s = Math.min(w / img.width, h / img.height); c.drawImage(img, x + (w - img.width * s) / 2, y + (h - img.height * s) / 2, img.width * s, img.height * s); }
          fit(imgs[0], 0, 42, 640, 918); fit(imgs[1], 644, 42, 1404, 918);
          c.fillStyle = '#c89b3c'; c.fillRect(640, 0, 4, 960);
          c.fillStyle = '#090a0e'; c.fillRect(0, 0, 2048, 42);
          c.fillStyle = '#a0a6b4'; c.font = '500 13px -apple-system, sans-serif';
          c.fillText('REFERENCE (Gate 0, vetted 017 pack): Black Myth: Wukong Great Sage armor', 18, 26);
          c.fillText('OURS: 018 combat replay t=0.95 s, Domain 3 IK pose driven by the 120 Hz SimulationKernel (WebGPU)', 664, 26);
        })(${JSON.stringify(`data:image/webp;base64,${fs.readFileSync(refPath).toString('base64')}`)}, ${JSON.stringify(`data:image/png;base64,${fs.readFileSync(heroPath).toString('base64')}`)})`,
      );
      await page.screenshot({ path: path.join(RENDERS_DIR, 'compare-ref-vs-3d.png') });
      console.log('Captured compare-ref-vs-3d.png');
      await ctx.close();
    }
    if (!only) fs.writeFileSync(path.join(RENDERS_DIR, 'capture-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
