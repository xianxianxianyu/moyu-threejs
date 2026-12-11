import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { createServer, type Plugin } from 'vite';

interface CarSpecMeta {
  id: string;
  name: string;
  archetype: string;
  dimensions: { lengthM: number; widthM: number; heightM: number; wheelbaseM: number };
  drivetrain: { layout: string; massKg: number; powerHp: number };
  defaultPaint: {
    name: string;
    baseHex: string;
    flopHex: string;
    flakeTintHex: string;
    metalness: number;
    caliperHex: string;
    accentHex: string;
    rimHex: string;
  };
}

const CARS = ['apex-f1-26', 'lemans-lmdh-proto', 'mono-track-r'] as const;

const HARNESS_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Moyu Open-Wheel WebGPU Renderer</title>
  <style>
    html, body, #stage { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0c1018; }
  </style>
</head>
<body>
  <div id="stage"></div>
  <script type="module">import 'virtual:open-wheel-harness';</script>
</body>
</html>`;

const HARNESS_TS = `
import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, WebGPURenderer } from 'three/webgpu';
import { color, float, mix, positionLocal } from 'three/tsl';
import { aaFactor, bumpNormal, getVolumeNoiseLUT, lutNoise } from '@/runtime';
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

async function runHarness() {
  const q = new URLSearchParams(location.search);
  const carId = q.get('car') ?? 'apex-f1-26';
  const view = q.get('view') ?? 'hero';
  const style = q.get('style') ?? 'daylightGp';

  const baseDir = '/src/assets/vehicles/catalog/open-wheel/' + carId;
  const [specResp, rigResp] = await Promise.all([
    fetch(baseDir + '/spec.json'),
    fetch(baseDir + '/rig.json'),
  ]);
  const spec = await specResp.json();
  const rigMeta = await rigResp.json();

  const renderer = new WebGPURenderer({
    antialias: true,
    forceWebGL: q.get('backend') === 'webgl',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('stage').appendChild(renderer.domElement);
  await renderer.init();

  const backend =
    'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';

  getVolumeNoiseLUT();
  getAutomotiveFlakeTextures();
  getCarbonFiberWeaveTextures();
  getBrakeRotorTextures();
  getRubberTreadTextures();
  getGrittyMicroTextures();

  const car = await loadStandardCarRigFromUrl({
    modelId: carId,
    glbUrl: baseDir + '/model.glb',
    steerSpinAxis: new THREE.Vector3(0, 0, -1),
  });

  const scene = new THREE.Scene();

  // Compute tailored camera framing from real car length & wheel hub coordinates
  const [w, h, len] = car.realDims;
  const scaleL = len / 4.56;
  const frHub = rigMeta.wheels?.fr?.hubCenter ?? [0.82, 0.35, -1.4];

  let camPos;
  let camTarget;
  let camFov = 36;

  if (view === 'rear') {
    camPos = [-3.65 * scaleL, 1.32 + (h - 1.02) * 0.4, 3.85 * scaleL];
    camTarget = [0.0, h * 0.46, 0.12 * scaleL];
    camFov = 36;
  } else if (view === 'wheel') {
    const isOpenFront = carId === 'apex-f1-26' || carId === 'mono-track-r';
    camPos = isOpenFront
      ? [frHub[0] + 0.92, frHub[1] + 0.36, frHub[2] - 1.12]
      : [frHub[0] + 1.12, frHub[1] + 0.16, frHub[2] - 0.54];
    camTarget = isOpenFront
      ? [frHub[0] * 0.58, frHub[1] + 0.04, frHub[2] + 0.06]
      : [frHub[0] * 0.90, frHub[1] + 0.02, frHub[2] + 0.04];
    camFov = 34;
  } else {
    camPos = [3.55 * scaleL, 1.24 + (h - 1.02) * 0.4, -3.72 * scaleL];
    camTarget = [0.0, h * 0.44, -0.05 * scaleL];
    camFov = 35;
  }

  const camera = new THREE.PerspectiveCamera(camFov, innerWidth / innerHeight, 0.06, 1200);
  camera.position.set(...camPos);
  camera.lookAt(...camTarget);
  camera.updateMatrixWorld(true);

  const reflector = createTrackReflector(camera, { dirtyCache: false });
  const built = buildHypercarSceneWithCar({
    car,
    round: 'r7',
    style,
    swatch: 'rossoCorsa',
    reflectionSource: reflector.source,
  });

  // Fit contact shadow neatly to each vehicle's footprint
  built.underbodyShadow.scale.set(w / 2.25, 1, len / 4.75);

  // Apply exact vehicle paint livery, caliper finish, rim tone & crimson/accent trim on top of Q3 TSL pack!
  const p = spec.defaultPaint;
  built.materials.paintUniforms.baseColor.value.set(p.baseHex);
  built.materials.paintUniforms.flopColor.value.set(p.flopHex);
  built.materials.paintUniforms.flakeTint.value.set(p.flakeTintHex);
  built.materials.paintUniforms.metalness.value = p.metalness;
  built.materials.paintUniforms.flakeIntensity.value = p.baseHex.toUpperCase() === '#EAEFF5' ? 0.52 : 0.85;

  const calMicro = lutNoise(positionLocal.mul(65.0)).mul(0.5).add(0.5);
  const customCaliper = new MeshPhysicalNodeMaterial();
  const calBase = new THREE.Color(p.caliperHex);
  const calHi = calBase.clone().offsetHSL(0, 0.05, 0.10);
  customCaliper.colorNode = mix(color(calBase), color(calHi), calMicro.mul(0.35).add(0.65));
  customCaliper.roughnessNode = mix(float(0.18), float(0.28), calMicro);
  customCaliper.metalness = 0.25;
  customCaliper.clearcoat = 1.0;
  customCaliper.clearcoatRoughness = 0.06;
  customCaliper.normalNode = bumpNormal(calMicro.sub(0.5).mul(0.00022));
  customCaliper.envMapIntensity = 1.6;

  const rimNoise = lutNoise(positionLocal.mul(75.0)).mul(0.5).add(0.5);
  const customRim = new MeshPhysicalNodeMaterial();
  const rimBase = new THREE.Color(p.rimHex);
  const rimHi = rimBase.clone().multiplyScalar(1.24);
  customRim.colorNode = mix(color(rimBase), color(rimHi), rimNoise.mul(0.45).add(0.55));
  customRim.roughnessNode = mix(float(0.16), float(0.28), rimNoise);
  customRim.metalness = 0.94;
  customRim.clearcoat = 0.55;
  customRim.clearcoatRoughness = 0.08;
  customRim.normalNode = bumpNormal(rimNoise.sub(0.5).mul(0.0002).mul(aaFactor(140)));
  customRim.envMapIntensity = 2.15;

  const customAccent = new MeshStandardNodeMaterial();
  customAccent.color = new THREE.Color(p.accentHex);
  customAccent.roughness = 0.24;
  customAccent.metalness = 0.16;
  customAccent.envMapIntensity = 1.4;

  built.car.applyMaterialPack({
    ...built.materials.carSlots,
    brakeCaliper: customCaliper,
    rim: customRim,
    interiorAccent: customAccent,
  });

  const steerAngle = view === 'wheel' ? -0.14 : view === 'hero' ? -0.09 : 0.0;
  built.car.updateKinematics({
    steerAngle,
    wheelSpinRad: 0.22,
    pitchRad: 0,
    rollRad: 0,
    heaveMeters: 0,
  });

  scene.add(built.car.root);
  scene.add(built.circuit.root);
  scene.add(built.dressingGroup);

  const rig = await setupHypercarLighting(scene, renderer, style);
  built.switcher.setSunDirection(rig.getSunDirection());

  const proxy = buildCircuitProxy(built.circuit.root);
  built.circuit.root.visible = false;
  scene.add(proxy.root);
  reflector.collectReceivers(proxy.root);

  const post = createHypercarPost(renderer, scene, camera, { enabled: true });

  for (let i = 0; i < 5; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    reflector.update(renderer, scene, camera);
    post.render();
  }

  window.__OPEN_WHEEL_RENDER__ = {
    ready: true,
    backend,
    triangles: car.triangleCount,
    dims: car.realDims,
  };
}

runHarness().catch((err) => {
  console.error(err);
  window.__OPEN_WHEEL_RENDER__ = {
    ready: false,
    error: String(err),
    backend: 'WebGPU',
    triangles: 0,
    dims: [0, 0, 0],
  };
});
`;

function openWheelHarnessPlugin(): Plugin {
  const virtualId = 'virtual:open-wheel-harness';
  const resolvedId = '\0virtual:open-wheel-harness.ts';
  return {
    name: 'moyu-open-wheel-harness',
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return null;
    },
    load(id) {
      if (id === resolvedId) return HARNESS_TS;
      return null;
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0];
        if (pathname === '/__open_wheel_harness.html') {
          const transformed = await server.transformIndexHtml(req.url ?? pathname, HARNESS_HTML);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html');
          res.end(transformed);
          return;
        }
        next();
      });
    },
  };
}

async function renderLineupGrid(
  browser: Browser,
  panels: Array<{ title: string; subtitle: string; imgPath: string }>,
  outPath: string,
): Promise<void> {
  const cellW = 640;
  const cellH = 380;
  const pad = 16;
  const headerH = 54;
  const labelH = 48;
  const cols = panels.length;
  const totalW = cols * cellW + (cols + 1) * pad;
  const totalH = headerH + cellH + labelH + pad * 2;

  const cards = panels
    .map((p) => {
      const b64 = fs.readFileSync(p.imgPath).toString('base64');
      return `<div class="card">
        <img src="data:image/png;base64,${b64}" />
        <div class="meta">
          <div class="title">${p.title}</div>
          <div class="sub">${p.subtitle}</div>
        </div>
      </div>`;
    })
    .join('');

  const html = `<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; background: #0b0f17; color: #eef3fa; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .header { height: ${headerH}px; display: flex; align-items: center; justify-content: space-between; padding: 0 ${pad}px; border-bottom: 1px solid #1e293b; }
    .header h1 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #f8fafc; }
    .header span { font-size: 13px; color: #94a3b8; font-weight: 500; }
    .grid { display: grid; grid-template-columns: repeat(${cols}, ${cellW}px); gap: ${pad}px; padding: ${pad}px; }
    .card { background: #141b27; border: 1px solid #243044; border-radius: 8px; overflow: hidden; }
    img { width: ${cellW}px; height: ${cellH}px; object-fit: cover; display: block; }
    .meta { height: ${labelH}px; padding: 6px 12px; display: flex; flex-direction: column; justify-content: center; }
    .title { font-size: 14px; font-weight: 700; color: #f1f5f9; }
    .sub { font-size: 12px; color: #94a3b8; margin-top: 2px; }
  </style></head><body>
    <div class="header">
      <h1>Moyu Fleet · Open-Wheel &amp; Endurance Prototype Lineup</h1>
      <span>100% Original MIT Blender 5.3 SubD · Three.js WebGPU · Q3 Automotive TSL</span>
    </div>
    <div class="grid">${cards}</div>
  </body></html>`;

  const ctx = await browser.newContext({ viewport: { width: totalW, height: totalH } });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(120);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await page.screenshot({ path: outPath });
  await ctx.close();
}

async function main(): Promise<void> {
  const styleArg = process.argv.find((a) => a.startsWith('--style='))?.split('=')[1] ?? 'daylightGp';

  const server = await createServer({
    root: process.cwd(),
    assetsInclude: ['**/*.glb'],
    plugins: [openWheelHarnessPlugin()],
    server: { port: 5199, strictPort: false },
    logLevel: 'silent',
  });
  await server.listen();
  const actualPort = (server.httpServer?.address() as { port: number } | null)?.port ?? 5199;
  const baseUrl = `http://localhost:${actualPort}/__open_wheel_harness.html`;

  const browser = await chromium.launch({
    args: [
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  });

  const lineupPanels: Array<{ title: string; subtitle: string; imgPath: string }> = [];

  try {
    for (const carId of CARS) {
      const carDir = path.resolve(process.cwd(), 'src/assets/vehicles/catalog/open-wheel', carId);
      const thumbsDir = path.join(carDir, 'thumbs');
      fs.mkdirSync(thumbsDir, { recursive: true });

      const spec = JSON.parse(fs.readFileSync(path.join(carDir, 'spec.json'), 'utf8')) as CarSpecMeta;

      for (const view of ['hero', 'rear', 'wheel'] as const) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const errs: string[] = [];
        page.on('console', (m) => {
          if (m.type() === 'error') {
            errs.push(m.text());
            console.error(`  [browser console.error] ${m.text()}`);
          }
        });
        page.on('pageerror', (e) => {
          errs.push(String(e));
          console.error(`  [browser pageerror] ${String(e)}`);
        });

        const url = `${baseUrl}?car=${carId}&view=${view}&style=${styleArg}`;
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
          () => {
            const s = (window as unknown as { __OPEN_WHEEL_RENDER__?: { ready?: boolean; error?: string } })
              .__OPEN_WHEEL_RENDER__;
            return Boolean(s?.ready || s?.error);
          },
          undefined,
          { timeout: 60000 },
        );
        await page.waitForTimeout(160);

        const state = await page.evaluate(
          () =>
            (window as unknown as {
              __OPEN_WHEEL_RENDER__: { ready: boolean; error?: string; backend: string; triangles: number; dims: number[] };
            }).__OPEN_WHEEL_RENDER__,
        );

        const outPng = path.join(thumbsDir, `${view}.png`);
        await page.screenshot({ path: outPng, type: 'png' });
        await ctx.close();

        console.log(
          `[Open-Wheel WebGPU] ${carId}/${view}.png | backend=${state.backend} | tris=${state.triangles.toLocaleString()} | dims=${state.dims.join('x')}m | errs=${errs.length}`,
        );
        if (state.error || errs.length > 0) {
          throw new Error(`Render error on ${carId}/${view}: ${state.error ?? errs.join('; ')}`);
        }

        if (view === 'hero') {
          lineupPanels.push({
            title: `${spec.name} (${carId})`,
            subtitle: `${spec.dimensions.lengthM.toFixed(2)}m × ${spec.dimensions.widthM.toFixed(2)}m × ${spec.dimensions.heightM.toFixed(2)}m · ${spec.drivetrain.layout.toUpperCase()} · ${spec.drivetrain.massKg} kg · ${(state.triangles / 1000).toFixed(1)}K tris`,
            imgPath: outPng,
          });
        }
      }
    }

    const lineupOut = path.resolve(process.cwd(), 'src/assets/vehicles/renders/open-wheel-lineup.png');
    await renderLineupGrid(browser, lineupPanels, lineupOut);
    console.log(`[Open-Wheel WebGPU] Saved 3-panel lineup -> ${lineupOut}`);
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error('render-family-open-wheel failed:', err);
  process.exit(1);
});
