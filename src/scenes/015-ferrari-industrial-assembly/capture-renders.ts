import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const HTML_PATH = path.resolve(ROOT, 'dist-showcase/ferrari-industrial-assembly-7r.html');
const OUT_DIR = path.resolve(ROOT, 'src/scenes/015-ferrari-industrial-assembly/r7/renders');

async function waitFrames(page: import('playwright').Page, n = 10): Promise<void> {
  await page.evaluate(async (count: number) => {
    for (let i = 0; i < count; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, n);
}

async function main(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const browser = await chromium.launch({
    headless: true,
    args: ['--enable-unsafe-webgpu', '--use-gl=angle', '--use-angle=metal', '--ignore-gpu-blocklist'],
  });

  try {
    // 1. Clean photographic beauty renders (?hud=0)
    const ctxClean = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctxClean.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e));
    page.on('console', (m) => {
      if (m.type() === 'error') console.error('[console.error]', m.text());
    });

    const urlClean = pathToFileURL(HTML_PATH);
    urlClean.searchParams.set('hud', '0');
    await page.goto(urlClean.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => Boolean((window as unknown as { __SHOWCASE__?: { ready?: boolean } }).__SHOWCASE__?.ready), null, { timeout: 45000 });
    await waitFrames(page, 12);

    const meta = await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__: Record<string, unknown> }).__SHOWCASE__;
      return {
        backend: api.backend,
        drawCalls: api.drawCalls,
        triangles: api.triangles,
        rigidClusterCount: api.rigidClusterCount,
      };
    });
    console.log('Loaded clean showcase:', meta);

    // Shot 1: level2-all-open-studio.png (Both doors open, frunk open, engine deck raised showing red-head V8!)
    await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__: any }).__SHOWCASE__;
      api.setEnvironment('studio');
      api.setExplode(0, true);
      api.openAll(true);
      api.jumpPreset('hero');
    });
    await waitFrames(page, 12);
    await page.screenshot({ path: path.join(OUT_DIR, 'level2-all-open-studio.png') });
    console.log('Captured level2-all-open-studio.png');

    // Shot 2: level2-v8-engine-macro.png (Close-up into open rear bay showing crinkle-red Ferrari V8!)
    await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__: any }).__SHOWCASE__;
      api.setEnvironment('studio');
      api.setExplode(0, true);
      api.closeAll(true);
      api.setJoint('engineDeck', 1.0, true);
      api.setJoint('wingActive', 0.0, true);
      api.jumpPreset('engine');
    });
    await waitFrames(page, 12);
    await page.screenshot({ path: path.join(OUT_DIR, 'level2-v8-engine-macro.png') });
    console.log('Captured level2-v8-engine-macro.png');

    // Shot 3: level2-exploded-view.png (75% 3D Industrial Exploded View!)
    await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__: any }).__SHOWCASE__;
      api.setEnvironment('studio');
      api.closeAll(true);
      api.setExplode(0.75, true);
      api.jumpPreset('exploded');
    });
    await waitFrames(page, 12);
    await page.screenshot({ path: path.join(OUT_DIR, 'level2-exploded-view.png') });
    console.log('Captured level2-exploded-view.png');

    // Shot 4: level2-airbrake-driving.png (Sunset Coastal Highway hard braking with 42 deg Airbrake + glowing brakes + hot rotors!)
    await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__: any }).__SHOWCASE__;
      api.setPhysicsFrozen(false);
      api.resetCar();
      api.setEnvironment('sunset');
      api.setLightState({ drl: true, lowBeam: true, brake: true });
      api.setBrakeTemp(0.88);
      // Accelerate hard along the coastal highway to > 165 km/h, then slam brakes so Airbrake pitches to 42 deg!
      api.stepScriptedDrive(3.8, { throttle: 1.0, brake: 0.0, steer: 0.0, handbrake: 0.0 });
      api.stepScriptedDrive(0.55, { throttle: 0.0, brake: 1.0, steer: -0.04, handbrake: 0.0 });
      api.setForceAirbrake(true);
      api.setLightState({ brake: true });
      api.setBrakeTemp(0.98);
      api.setPhysicsFrozen(true);
      api.jumpPreset('rear');
    });
    await waitFrames(page, 12);
    const driveStats = await page.evaluate(() => {
      const api = (window as unknown as { __SHOWCASE__: any }).__SHOWCASE__;
      return {
        speedKmh: Math.round(api.telemetry.speedKmh),
        wingDeg: Math.round((api.telemetry.aeroWingAngleRad * 180) / Math.PI),
        brakeOn: api.telemetry.lights.brake,
      };
    });
    console.log('Airbrake driving telemetry:', driveStats);
    await page.screenshot({ path: path.join(OUT_DIR, 'level2-airbrake-driving.png') });
    console.log('Captured level2-airbrake-driving.png');

    await ctxClean.close();

    // 2. Interactive Standalone UI render (standalone-verify.png with HUD + pulsing 3D metallic hotspot pins!)
    const ctxHud = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const pageHud = await ctxHud.newPage();
    await pageHud.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pageHud.waitForFunction(() => Boolean((window as unknown as { __SHOWCASE__?: { ready?: boolean } }).__SHOWCASE__?.ready), null, { timeout: 45000 });
    await pageHud.waitForTimeout(650);
    await waitFrames(pageHud, 12);
    await pageHud.screenshot({ path: path.join(OUT_DIR, 'standalone-verify.png') });
    console.log('Captured standalone-verify.png');
    await ctxHud.close();
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
