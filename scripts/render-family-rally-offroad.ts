import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { createServer, type Plugin } from 'vite';

interface VehicleSpec {
  id: string;
  displayName: string;
  category: string;
  defaultStyle: 'wetNeon' | 'daylightGp' | 'grittyRally' | 'animeCel';
  defaultPaint: {
    name: string;
    baseHex: string;
    flopHex: string;
    flakeTintHex: string;
    metalness: number;
    flakeIntensity: number;
    clearcoatRoughness: number;
  };
  materialOverrides: {
    rimBaseHex: string;
    rimHighlightHex: string;
    rimMetalness: number;
    caliperHex: string;
    accentHex: string;
    badgeYellowHex: string;
  };
  specs: {
    lengthM: number;
    widthM: number;
    heightM: number;
    wheelbaseM: number;
    massKg: number;
    powerHp: number;
    driveLayout: string;
  };
}

interface RigMeta {
  realDims: [number, number, number];
  triangles: number;
  wheels: {
    fr?: { hubCenter: [number, number, number]; radius: number; halfWidth: number };
  };
}

const FAMILY = 'rally-offroad';
const CAR_IDS = [
  'groupb-stratos-rally',
  'baja-trophy-v8',
  'dakar-crawler-4x4',
] as const;

const HARNESS_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Moyu Rally-Offroad Fleet WebGPU Renderer</title>
  <style>
    html, body, #stage { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0c1018; }
    canvas { display: block; width: 100%; height: 100%; }
  </style>
</head>
<body>
  <div id="stage"></div>
  <script type="module" src="/__rally_offroad_harness__.ts"></script>
</body>
</html>`;

const HARNESS_TS = `
import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, WebGPURenderer } from 'three/webgpu';
import { color, float, mix, positionLocal, vec3 } from 'three/tsl';
import { aaFactor, bumpNormal, getVolumeNoiseLUT, lutFbm, lutNoise } from '@/runtime';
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
import type { HypercarStyleMode } from '@/materials/hypercar12r/styleSwitcher';

declare global {
  interface Window {
    __RALLY_RENDER__?: {
      ready: boolean;
      error?: string;
      backend: string;
      carTriangles?: number;
      realDims?: [number, number, number];
    };
  }
}

async function run(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const carId = q.get('car') ?? 'groupb-stratos-rally';
  const view = q.get('view') ?? 'hero';
  const style = (q.get('style') ?? 'daylightGp') as HypercarStyleMode;

  const baseDir = '/src/assets/vehicles/catalog/rally-offroad/' + carId;
  const [specResp, rigResp] = await Promise.all([
    fetch(baseDir + '/spec.json'),
    fetch(baseDir + '/rig.json'),
  ]);
  const spec = await specResp.json();
  const rigMeta = await rigResp.json();

  const renderer = new WebGPURenderer({ antialias: true });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('stage')!.appendChild(renderer.domElement);
  await renderer.init();

  const backend = 'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';

  getVolumeNoiseLUT();
  getAutomotiveFlakeTextures();
  getCarbonFiberWeaveTextures();
  getBrakeRotorTextures();
  getRubberTreadTextures();
  getGrittyMicroTextures();

  const scene = new THREE.Scene();

  const car = await loadStandardCarRigFromUrl({
    modelId: carId,
    glbUrl: baseDir + '/model.glb',
    steerSpinAxis: new THREE.Vector3(0, 0, -1),
  });

  // Compute dynamic camera framing from real measured bounds so compact Group B and tall Baja/Dakar fill frame cleanly!
  const [dimW, dimH, dimL] = rigMeta.realDims as [number, number, number];
  const diag = Math.hypot(dimL * 0.5, dimW * 0.5, dimH * 0.45);
  const frWheel = rigMeta.wheels?.fr ?? { hubCenter: [0.85, 0.40, -1.35], radius: 0.40 };

  let camPos: [number, number, number];
  let camTarget: [number, number, number];
  let camFov = 36;

  if (view === 'rear') {
    camPos = [-diag * 1.48, dimH * 0.88 + 0.34, diag * 1.62];
    camTarget = [0.0, dimH * 0.44, 0.10];
    camFov = 36;
  } else if (view === 'wheel') {
    const [wx, wy, wz] = frWheel.hubCenter;
    const wr = frWheel.radius;
    const pull = wr > 0.42 ? 3.55 : 3.20;
    camPos = [wx + wr * pull, wy + wr * 0.55, wz - wr * 1.45];
    camTarget = [wx - wr * 0.12, wy + wr * 0.24, wz + wr * 0.04];
    camFov = 35;
  } else {
    // Hero 3/4 front-right showcase framing (shows hood light pods, snorkel, exposed front A-arms, wheel arch & roof rack!)
    camPos = [diag * 1.46, dimH * 0.80 + 0.30, -diag * 1.60];
    camTarget = [0.0, dimH * 0.44, -0.08];
    camFov = 36;
  }

  const camera = new THREE.PerspectiveCamera(camFov, innerWidth / innerHeight, 0.08, 1200);
  camera.position.set(...camPos);
  camera.lookAt(...camTarget);
  camera.updateMatrixWorld(true);

  const reflector = createTrackReflector(camera, { dirtyCache: false });
  const built = buildHypercarSceneWithCar({
    car,
    round: 'r7',
    style,
    swatch: 'midnightSapphire',
    reflectionSource: reflector.source,
  });

  // Scale underbody contact shadow to match vehicle footprint
  built.underbodyShadow.scale.set(dimW / 1.98, 1, dimL / 4.56);

  // Override Q3 automotive metallic flake paint with this vehicle's exact signature Forza paint!
  const p = spec.defaultPaint;
  built.materials.paintUniforms.baseColor.value.set(p.baseHex);
  built.materials.paintUniforms.flopColor.value.set(p.flopHex);
  built.materials.paintUniforms.flakeTint.value.set(p.flakeTintHex);
  built.materials.paintUniforms.metalness.value = p.metalness;
  built.materials.paintUniforms.flakeIntensity.value = p.flakeIntensity;
  built.materials.paintUniforms.clearcoatRoughness.value = p.clearcoatRoughness;

  // Custom per-vehicle Rim, Caliper, Mudflap/Accent & Yellow Coil/Badge Q3 TSL materials
  const ov = spec.materialOverrides;

  const rimBrush = lutNoise(vec3(positionLocal.y.mul(80), positionLocal.z.mul(80), positionLocal.x.mul(18)))
    .mul(0.5)
    .add(0.5);
  const customRim = new MeshPhysicalNodeMaterial();
  customRim.colorNode = mix(color(ov.rimBaseHex), color(ov.rimHighlightHex), rimBrush.mul(0.55).add(0.45));
  customRim.roughnessNode = mix(float(0.18), float(0.36), rimBrush);
  customRim.metalness = ov.rimMetalness;
  customRim.clearcoat = 0.45;
  customRim.clearcoatRoughness = 0.12;
  customRim.normalNode = bumpNormal(rimBrush.sub(0.5).mul(0.00022).mul(aaFactor(140)));
  customRim.envMapIntensity = 2.0;

  const calMicro = lutNoise(positionLocal.mul(65.0)).mul(0.5).add(0.5);
  const customCaliper = new MeshPhysicalNodeMaterial();
  customCaliper.colorNode = mix(color(ov.caliperHex).mul(0.85), color(ov.caliperHex).mul(1.12), calMicro);
  customCaliper.roughnessNode = mix(float(0.20), float(0.32), calMicro);
  customCaliper.metalness = 0.25;
  customCaliper.clearcoat = 0.9;
  customCaliper.clearcoatRoughness = 0.08;

  const accGrain = lutFbm(positionLocal.mul(28.0), 2).mul(0.5).add(0.5);
  const customAccent = new MeshStandardNodeMaterial();
  customAccent.colorNode = mix(color(ov.accentHex).mul(0.82), color(ov.accentHex).mul(1.08), accGrain);
  customAccent.roughnessNode = mix(float(0.40), float(0.62), accGrain);
  customAccent.metalness = 0.08;

  const customYellow = new MeshPhysicalNodeMaterial();
  customYellow.color = new THREE.Color(ov.badgeYellowHex);
  customYellow.roughness = 0.22;
  customYellow.metalness = 0.28;
  customYellow.clearcoat = 0.9;
  customYellow.clearcoatRoughness = 0.08;

  // Apply customized Q3 material pack across all 15 StandardCarRig slots!
  car.applyMaterialPack({
    ...built.materials.carSlots,
    rim: customRim,
    brakeCaliper: customCaliper,
    interiorAccent: customAccent,
    badgeYellow: customYellow,
  });

  // Slight charismatic front-wheel steer turn so tread lugs, A-arms, calipers & beadlock spokes pop!
  const steer = view === 'wheel' ? -0.22 : view === 'hero' ? -0.14 : 0.0;
  car.updateKinematics({
    steerAngle: steer,
    wheelSpinRad: 0.22,
    pitchRad: 0,
    rollRad: 0,
    heaveMeters: 0,
  });

  scene.add(car.root);
  scene.add(built.circuit.root);
  scene.add(built.dressingGroup);

  const rig = await setupHypercarLighting(scene, renderer, style);
  built.switcher.setSunDirection(rig.getSunDirection());
  // Keep rally auxiliary headlights crisp and gleaming even in bright daylight!
  built.materials.headlightGlow.value = 3.2;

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

  window.__RALLY_RENDER__ = {
    ready: true,
    backend,
    carTriangles: car.triangleCount,
    realDims: car.realDims,
  };
}

run().catch((err) => {
  console.error(err);
  window.__RALLY_RENDER__ = {
    ready: false,
    error: String(err),
    backend: 'error',
  };
});
`;

function createHarnessPlugin(): Plugin {
  return {
    name: 'moyu-rally-offroad-harness',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url ?? '').split('?')[0];
        if (urlPath === '/__rally_offroad_harness__.html') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(HARNESS_HTML);
          return;
        }
        next();
      });
    },
    resolveId(id) {
      if (id === '/__rally_offroad_harness__.ts') return id;
      return null;
    },
    load(id) {
      if (id === '/__rally_offroad_harness__.ts') return HARNESS_TS;
      return null;
    },
  };
}

async function renderLineupComposite(
  browser: Browser,
  panels: Array<{ title: string; subtitle: string; imgPath: string }>,
  outPath: string,
): Promise<void> {
  const cellW = 620;
  const cellH = 380;
  const pad = 18;
  const headerH = 66;
  const captionH = 56;
  const totalW = panels.length * cellW + (panels.length + 1) * pad;
  const totalH = headerH + cellH + captionH + pad * 2;

  const cards = panels
    .map((p) => {
      const b64 = fs.readFileSync(p.imgPath).toString('base64');
      return `<div class="card">
        <img src="data:image/png;base64,${b64}" />
        <div class="cap">
          <div class="title">${p.title}</div>
          <div class="sub">${p.subtitle}</div>
        </div>
      </div>`;
    })
    .join('');

  const html = `<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; background: linear-gradient(180deg, #0d131d 0%, #141c28 100%); color: #f1f5fb; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .hdr { height: ${headerH}px; display: flex; align-items: center; justify-content: space-between; padding: 0 ${pad + 4}px; border-bottom: 1px solid rgba(255,255,255,0.09); }
    .hdr h1 { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; }
    .hdr span { font-size: 13px; color: #9ab0cc; letter-spacing: 0.04em; }
    .row { display: grid; grid-template-columns: repeat(${panels.length}, ${cellW}px); gap: ${pad}px; padding: ${pad}px; }
    .card { background: #182130; border: 1px solid rgba(255,255,255,0.1); border-radius: 10px; overflow: hidden; box-shadow: 0 10px 28px rgba(0,0,0,0.4); }
    img { width: ${cellW}px; height: ${cellH}px; object-fit: cover; display: block; }
    .cap { height: ${captionH}px; padding: 8px 14px; display: flex; flex-direction: column; justify-content: center; }
    .title { font-size: 15px; font-weight: 700; color: #ffffff; }
    .sub { font-size: 12px; color: #9db4d0; margin-top: 3px; }
  </style></head><body>
    <div class="hdr">
      <h1>Moyu Horizon Fleet · Family: Rally &amp; Baja Off-Road</h1>
      <span>100% Original MIT Blender 5.3 SubD · Three.js WebGPU Q3 TSL</span>
    </div>
    <div class="row">${cards}</div>
  </body></html>`;

  const ctx = await browser.newContext({ viewport: { width: totalW, height: totalH } });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(120);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await page.screenshot({ path: outPath, type: 'png' });
  await ctx.close();
}

async function main(): Promise<void> {
  const root = process.cwd();
  const server = await createServer({
    root,
    assetsInclude: ['**/*.glb'],
    plugins: [createHarnessPlugin()],
    server: { port: 5212, strictPort: false },
    logLevel: 'silent',
  });
  await server.listen();
  const port = (server.httpServer?.address() as { port: number } | null)?.port ?? 5212;
  const baseUrl = `http://localhost:${port}/__rally_offroad_harness__.html`;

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
    for (const carId of CAR_IDS) {
      const carDir = path.join(root, 'src/assets/vehicles/catalog', FAMILY, carId);
      const thumbsDir = path.join(carDir, 'thumbs');
      fs.mkdirSync(thumbsDir, { recursive: true });

      const spec = JSON.parse(fs.readFileSync(path.join(carDir, 'spec.json'), 'utf8')) as VehicleSpec;
      const rig = JSON.parse(fs.readFileSync(path.join(carDir, 'rig.json'), 'utf8')) as RigMeta;

      for (const view of ['hero', 'rear', 'wheel'] as const) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const errs: string[] = [];
        page.on('console', (m) => {
          if (m.type() === 'error') errs.push(m.text());
        });
        page.on('pageerror', (e) => errs.push(String(e)));

        const url = `${baseUrl}?car=${encodeURIComponent(carId)}&view=${view}&style=daylightGp`;
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
          () => {
            const s = (window as unknown as { __RALLY_RENDER__?: { ready?: boolean; error?: string } })
              .__RALLY_RENDER__;
            return Boolean(s?.ready || s?.error);
          },
          { timeout: 60000 },
        );
        await page.waitForTimeout(180);
        const state = await page.evaluate(
          () =>
            (window as unknown as { __RALLY_RENDER__: { ready: boolean; error?: string; backend: string; carTriangles?: number } })
              .__RALLY_RENDER__,
        );
        if (!state.ready || state.error) {
          throw new Error(`Render failed for ${carId}/${view}: ${state.error ?? 'not ready'}`);
        }
        const outPath = path.join(thumbsDir, `${view}.png`);
        await page.screenshot({ path: outPath, type: 'png' });
        await ctx.close();
        console.log(
          `[Rally Render] ${carId}/${view}.png · backend=${state.backend} · tris=${state.carTriangles} · errs=${errs.length}`,
        );
        if (errs.length > 0) {
          console.error('  Console/Page Errors:', errs);
        }
      }

      lineupPanels.push({
        title: `${spec.displayName} (${carId})`,
        subtitle: `${spec.category} · ${spec.specs.driveLayout.toUpperCase()} · ${spec.specs.massKg} kg · ${(rig.triangles / 1000).toFixed(1)}K tris`,
        imgPath: path.join(thumbsDir, 'hero.png'),
      });
    }

    const lineupOut = path.join(root, 'src/assets/vehicles/renders/rally-offroad-lineup.png');
    await renderLineupComposite(browser, lineupPanels, lineupOut);
    console.log(`[Rally Render] Composite saved: ${lineupOut}`);
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error('render-family-rally-offroad failed:', err);
  process.exit(1);
});
