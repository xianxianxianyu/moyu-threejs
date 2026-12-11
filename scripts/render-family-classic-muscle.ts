import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { createServer, type Plugin } from 'vite';

interface CarEntry {
  readonly id: string;
  readonly label: string;
  readonly style: 'wetNeon' | 'daylightGp';
  readonly heroCam: { pos: [number, number, number]; target: [number, number, number]; fov: number };
  readonly rearCam: { pos: [number, number, number]; target: [number, number, number]; fov: number };
}

const CARS: readonly CarEntry[] = [
  {
    id: 'detroit-69-blower',
    label: 'Detroit-69 Supercharged Fastback (1969 · Muscle V8 Blower)',
    style: 'wetNeon',
    heroCam: { pos: [4.15, 1.38, -4.35], target: [0.0, 0.62, -0.08], fov: 37 },
    rearCam: { pos: [-4.15, 1.42, 4.45], target: [0.0, 0.60, 0.12], fov: 37 },
  },
  {
    id: 'monza-62-gt',
    label: 'Monza-62 Berlinetta (1962 · Vintage Pontoon GT)',
    style: 'wetNeon',
    heroCam: { pos: [3.72, 1.24, -3.92], target: [0.0, 0.56, -0.05], fov: 36 },
    rearCam: { pos: [-3.78, 1.28, 3.98], target: [0.0, 0.55, 0.12], fov: 36 },
  },
  {
    id: 'synth-84-wedge',
    label: 'Synth-84 Countach Wedge (1984 · Origami Retro Supercar)',
    style: 'wetNeon',
    heroCam: { pos: [3.88, 1.18, -4.05], target: [0.0, 0.50, -0.06], fov: 37 },
    rearCam: { pos: [-3.92, 1.26, 4.12], target: [0.0, 0.54, 0.14], fov: 37 },
  },
];

const VIRTUAL_MODULE_ID = 'virtual:classic-muscle-harness';
const RESOLVED_VIRTUAL_ID = '\0virtual:classic-muscle-harness';

const HARNESS_MODULE_CODE = `
import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { getVolumeNoiseLUT } from '@/runtime';
import {
  getAutomotiveFlakeTextures,
  getBrakeRotorTextures,
  getCarbonFiberWeaveTextures,
  getRubberTreadTextures,
} from '@/styles/photoreal-cinematic/ops';
import { getGrittyMicroTextures } from '@/styles/photoreal-gritty/ops';
import { loadStandardCarRigFromUrl } from '@/assets/hypercar12r/carRigCore';
import { buildHypercarSceneWithCar } from '@/scenes/012-hypercar-track-lookdev/sceneCore';
import { setupHypercarLighting } from '@/scenes/012-hypercar-track-lookdev/lighting';
import { createTrackReflector } from '@/scenes/012-hypercar-track-lookdev/reflector';
import { createHypercarPost } from '@/scenes/012-hypercar-track-lookdev/post';
import { buildCircuitProxy } from '@/scenes/012-hypercar-track-lookdev/optimize';

async function main() {
  const q = new URLSearchParams(location.search);
  const carId = q.get('car') || 'detroit-69-blower';
  const view = q.get('view') || 'hero';
  const style = (q.get('style') || 'wetNeon');

  const renderer = new WebGPURenderer({ antialias: true });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('stage').appendChild(renderer.domElement);
  await renderer.init();

  const backend = ('isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend) ? 'WebGL2' : 'WebGPU';

  getVolumeNoiseLUT();
  getAutomotiveFlakeTextures();
  getCarbonFiberWeaveTextures();
  getBrakeRotorTextures();
  getRubberTreadTextures();
  getGrittyMicroTextures();

  const baseDir = '/src/assets/vehicles/catalog/classic-muscle/' + carId;
  const [specResp, rigResp] = await Promise.all([
    fetch(baseDir + '/spec.json'),
    fetch(baseDir + '/rig.json'),
  ]);
  const spec = await specResp.json();
  const rigMeta = await rigResp.json();

  const car = await loadStandardCarRigFromUrl({
    modelId: carId,
    glbUrl: baseDir + '/model.glb',
    steerSpinAxis: new THREE.Vector3(0, 0, -1),
  });

  const pos = (q.get('pos') || '3.9,1.3,-4.1').split(',').map(Number);
  const tgt = (q.get('target') || '0,0.55,0').split(',').map(Number);
  const fov = Number(q.get('fov') || '37');

  const camera = new THREE.PerspectiveCamera(fov, innerWidth / innerHeight, 0.06, 1200);
  if (view === 'wheel') {
    const fr = rigMeta.wheels?.fr?.hubCenter ?? [0.80, 0.35, -1.25];
    camera.fov = 30;
    camera.updateProjectionMatrix();
    camera.position.set(fr[0] + 1.05, fr[1] + 0.08, fr[2] - 0.34);
    camera.lookAt(fr[0], fr[1], fr[2]);
  } else {
    camera.position.set(pos[0], pos[1], pos[2]);
    camera.lookAt(tgt[0], tgt[1], tgt[2]);
  }
  camera.updateMatrixWorld(true);

  const scene = new THREE.Scene();
  const reflector = createTrackReflector(camera, { dirtyCache: false });

  const built = buildHypercarSceneWithCar({
    car,
    round: 'r7',
    style,
    swatch: 'gunmetalTitanium',
    reflectionSource: reflector.source,
  });

  // Apply each car's authentic era paint finish via Q3 automotiveMetallicFlake uniforms!
  const p = spec.defaultPaint;
  if (p) {
    built.materials.paintUniforms.baseColor.value.set(p.baseHex);
    built.materials.paintUniforms.flopColor.value.set(p.flopHex);
    built.materials.paintUniforms.flakeTint.value.set(p.flakeTintHex);
    built.materials.paintUniforms.metalness.value = p.metalness;
    built.materials.paintUniforms.flakeIntensity.value = p.flakeIntensity;
    built.materials.paintUniforms.clearcoatRoughness.value = p.clearcoatRoughness;
  }

  // Slight charismatic front-wheel steer turn on hero & wheel shots
  if (view === 'wheel') {
    car.updateKinematics({ steerAngle: -0.20, wheelSpinRad: 0.35, pitchRad: 0, rollRad: 0, heaveMeters: 0 });
  } else if (view === 'hero') {
    car.updateKinematics({ steerAngle: -0.14, wheelSpinRad: 0.15, pitchRad: 0, rollRad: 0, heaveMeters: 0 });
  } else {
    car.updateKinematics({ steerAngle: 0.08, wheelSpinRad: 0.15, pitchRad: 0, rollRad: 0, heaveMeters: 0 });
  }

  scene.add(car.root);
  scene.add(built.circuit.root);
  scene.add(built.dressingGroup);

  const lightingRig = await setupHypercarLighting(scene, renderer, style);
  built.switcher.setSunDirection(lightingRig.getSunDirection());

  const proxy = buildCircuitProxy(built.circuit.root);
  built.circuit.root.visible = false;
  scene.add(proxy.root);
  reflector.collectReceivers(proxy.root);

  const post = createHypercarPost(renderer, scene, camera, { enabled: true });

  for (let i = 0; i < 4; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    reflector.update(renderer, scene, camera);
    post.render();
  }

  window.__CLASSIC_MUSCLE_RENDER__ = {
    ready: true,
    backend,
    carId,
    view,
    triangles: car.triangleCount,
    realDims: car.realDims,
  };
}

main().catch((err) => {
  console.error(err);
  window.__CLASSIC_MUSCLE_RENDER__ = { ready: false, error: String(err) };
});
`;

function createHarnessPlugin(): Plugin {
  return {
    name: 'classic-muscle-render-harness',
    resolveId(id) {
      if (id === VIRTUAL_MODULE_ID || id === '/@classic-muscle-harness') {
        return RESOLVED_VIRTUAL_ID;
      }
      return null;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_ID) {
        return HARNESS_MODULE_CODE;
      }
      return null;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/__classic_muscle_harness.html')) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>html, body, #stage { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #080b12; }</style>
  </head>
  <body>
    <div id="stage"></div>
    <script type="module" src="/@classic-muscle-harness"></script>
  </body>
</html>`);
          return;
        }
        next();
      });
    },
  };
}

async function renderLineupGrid(
  browser: Browser,
  cells: Array<{ label: string; imgPath: string }>,
  outPath: string,
  cellW = 640,
  cellH = 360,
): Promise<void> {
  const cols = cells.length;
  const pad = 14;
  const labelH = 36;
  const totalW = cols * cellW + (cols + 1) * pad;
  const totalH = cellH + labelH + 2 * pad;

  const imgs = cells.map((c) => {
    const b64 = fs.readFileSync(c.imgPath).toString('base64');
    return `<div class="cell"><img src="data:image/png;base64,${b64}"><div class="label">${c.label}</div></div>`;
  });

  const html = `<!doctype html><html><head><style>
    body { margin: 0; background: #0a0d14; color: #f0f4fa; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    .grid { display: grid; grid-template-columns: repeat(${cols}, ${cellW}px); gap: ${pad}px; padding: ${pad}px; }
    .cell { display: flex; flex-direction: column; align-items: center; background: #141a26; border-radius: 8px; overflow: hidden; border: 1px solid #263145; }
    img { width: ${cellW}px; height: ${cellH}px; object-fit: cover; display: block; }
    .label { height: ${labelH}px; line-height: ${labelH}px; font-size: 13px; font-weight: 600; letter-spacing: 0.02em; padding: 0 10px; white-space: nowrap; }
  </style></head><body><div class="grid">${imgs.join('')}</div></body></html>`;

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: totalW, height: totalH } });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(120);
  await page.screenshot({ path: outPath });
  await ctx.close();
}

async function run(): Promise<void> {
  const server = await createServer({
    root: process.cwd(),
    resolve: {
      alias: {
        '@': path.resolve(process.cwd(), 'src'),
      },
    },
    plugins: [createHarnessPlugin()],
    assetsInclude: ['**/*.glb'],
    server: { port: 5213, strictPort: false },
    logLevel: 'silent',
  });
  await server.listen();
  const actualPort = (server.httpServer?.address() as { port: number } | null)?.port ?? 5213;
  const baseUrl = `http://localhost:${actualPort}/__classic_muscle_harness.html`;

  const browser = await chromium.launch({
    args: [
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  });

  async function capture(
    car: CarEntry,
    view: 'hero' | 'rear' | 'wheel',
    outAbs: string,
  ): Promise<{ backend: string; triangles: number; errs: string[] }> {
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    const errs: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errs.push(m.text());
    });
    page.on('pageerror', (e) => errs.push(String(e)));

    const cam = view === 'rear' ? car.rearCam : car.heroCam;
    const params = new URLSearchParams({
      car: car.id,
      view,
      style: car.style,
      pos: cam.pos.join(','),
      target: cam.target.join(','),
      fov: String(cam.fov),
    });

    await page.goto(`${baseUrl}?${params.toString()}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => {
        const s = (window as unknown as { __CLASSIC_MUSCLE_RENDER__?: { ready?: boolean; error?: string } })
          .__CLASSIC_MUSCLE_RENDER__;
        return Boolean(s?.ready || s?.error);
      },
      { timeout: 60000 },
    );
    await page.waitForTimeout(150);

    const state = await page.evaluate(
      () =>
        (
          window as unknown as {
            __CLASSIC_MUSCLE_RENDER__: {
              ready?: boolean;
              error?: string;
              backend?: string;
              triangles?: number;
            };
          }
        ).__CLASSIC_MUSCLE_RENDER__,
    );

    if (state.error) {
      await ctx.close();
      throw new Error(`Render error for ${car.id}/${view}: ${state.error}`);
    }

    await page.screenshot({ path: outAbs, type: 'png' });
    await ctx.close();

    console.log(
      `[classic-muscle] ${car.id}/${view}.png | backend=${state.backend} | tris=${state.triangles} | errs=${errs.length}`,
    );
    if (errs.length) console.error('  Console errors:', errs);
    return {
      backend: state.backend ?? 'unknown',
      triangles: Number(state.triangles ?? 0),
      errs,
    };
  }

  try {
    const lineupCells: Array<{ label: string; imgPath: string }> = [];

    for (const car of CARS) {
      const thumbDir = path.resolve(
        process.cwd(),
        `src/assets/vehicles/catalog/classic-muscle/${car.id}/thumbs`,
      );
      const heroPath = path.join(thumbDir, 'hero.png');
      const rearPath = path.join(thumbDir, 'rear.png');
      const wheelPath = path.join(thumbDir, 'wheel.png');

      await capture(car, 'hero', heroPath);
      await capture(car, 'rear', rearPath);
      await capture(car, 'wheel', wheelPath);

      lineupCells.push({ label: car.label, imgPath: heroPath });
    }

    const lineupOut = path.resolve(
      process.cwd(),
      'src/assets/vehicles/renders/classic-muscle-lineup.png',
    );
    await renderLineupGrid(browser, lineupCells, lineupOut, 640, 360);
    console.log(`[classic-muscle] Generated 3-panel lineup: ${lineupOut}`);
  } finally {
    await browser.close();
    await server.close();
  }
}

run().catch((err) => {
  console.error('render-family-classic-muscle failed:', err);
  process.exit(1);
});
