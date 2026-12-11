import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { createServer, type Plugin } from 'vite';

interface CarRenderTarget {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly style: 'wetNeon' | 'daylightGp';
  readonly paint: {
    readonly baseHex: string;
    readonly flopHex: string;
    readonly flakeTintHex: string;
    readonly metalness: number;
    readonly roofHex?: string;
  };
  readonly rimTint?: [string, string];
  readonly fogEmissive?: boolean;
}

const JDM_CARS: readonly CarRenderTarget[] = [
  {
    id: 'touge-86-pophead',
    name: 'Touge-86 Apex Hatch',
    subtitle: '4.22m × 1.70m × 1.32m · RWD 1040kg · Panda Glacier Pearl',
    style: 'wetNeon',
    paint: {
      baseHex: '#EEF2F6',
      flopHex: '#A6B5C6',
      flakeTintHex: '#FFFFFF',
      metalness: 0.34,
    },
    rimTint: ['#5a606a', '#c8cfd8'],
    fogEmissive: true,
  },
  {
    id: 'wangan-r34-widebody',
    name: 'Wangan-34 Midnight GT',
    subtitle: '4.62m × 1.94m × 1.34m · AWD 1490kg · Bayside Midnight Sapphire',
    style: 'wetNeon',
    paint: {
      baseHex: '#1239B8',
      flopHex: '#06144C',
      flakeTintHex: '#5CB4FF',
      metalness: 0.68,
    },
    rimTint: ['#8a6c40', '#d6b67c'],
  },
  {
    id: 'tokyo-kei-box',
    name: 'Tokyo-Kei Micro Custom',
    subtitle: '3.40m × 1.48m × 1.74m · RWD 820kg · Shinkai Mint-Cream',
    style: 'daylightGp',
    paint: {
      baseHex: '#D9EFE4',
      flopHex: '#8EB4A3',
      flakeTintHex: '#FFFFFF',
      metalness: 0.28,
      roofHex: '#F5F8FA',
    },
    rimTint: ['#b4bcc6', '#eef3f9'],
  },
];

const VIRTUAL_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>JDM Street Family WebGPU Renderer</title>
    <style>
      html, body, #stage { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #070b12; }
      canvas { display: block; width: 100%; height: 100%; }
    </style>
  </head>
  <body>
    <div id="stage"></div>
    <script type="module" src="/__jdm_render_entry.ts"></script>
  </body>
</html>`;

const VIRTUAL_ENTRY_TS = `
import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, WebGPURenderer } from 'three/webgpu';
import { clamp, color, dot, float, mix, normalView, positionLocal, positionViewDirection, pow, saturate, vec3 } from 'three/tsl';
import { aaFactor, bumpNormal, getVolumeNoiseLUT, lutNoise } from '@/runtime';
import {
  automotiveMetallicFlake,
  getAutomotiveFlakeTextures,
  getBrakeRotorTextures,
  getCarbonFiberWeaveTextures,
  getRubberTreadTextures,
} from '@/styles/photoreal-cinematic/ops';
import { getGrittyMicroTextures } from '@/styles/photoreal-gritty/ops';
import { loadStandardCarRigFromUrl } from '@/assets/hypercar12r/carRigCore';
import type { HypercarStyleMode } from '@/materials/hypercar12r/styleSwitcher';
import { buildHypercarSceneWithCar } from '@/scenes/012-hypercar-track-lookdev/sceneCore';
import { setupHypercarLighting } from '@/scenes/012-hypercar-track-lookdev/lighting';
import { createTrackReflector } from '@/scenes/012-hypercar-track-lookdev/reflector';
import { createHypercarPost } from '@/scenes/012-hypercar-track-lookdev/post';
import { buildCircuitProxy } from '@/scenes/012-hypercar-track-lookdev/optimize';

declare global {
  interface Window {
    __JDM_RENDER__?: {
      ready: boolean;
      error?: string;
      backend: string;
      triangles?: number;
      realDims?: [number, number, number];
    };
  }
}

async function main(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const carId = q.get('id') ?? 'touge-86-pophead';
  const view = q.get('view') ?? 'hero';
  const style = (q.get('style') ?? 'wetNeon') as HypercarStyleMode;
  const baseHex = q.get('baseHex') ?? '#EEF2F6';
  const flopHex = q.get('flopHex') ?? '#A6B5C6';
  const flakeHex = q.get('flakeHex') ?? '#FFFFFF';
  const metalness = Number(q.get('metalness') ?? '0.35');
  const roofHex = q.get('roofHex') ?? '';
  const rimLo = q.get('rimLo') ?? '';
  const rimHi = q.get('rimHi') ?? '';
  const fogEmissive = q.get('fogEmissive') === '1';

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

  const glbUrl = '/src/assets/vehicles/catalog/jdm-street/' + carId + '/model.glb';
  const car = await loadStandardCarRigFromUrl({
    modelId: carId,
    glbUrl,
    steerSpinAxis: new THREE.Vector3(0, 0, -1),
  });

  const scene = new THREE.Scene();
  const [wM, hM, lM] = car.realDims;
  const scaleD = Math.max(lM / 4.4, hM / 1.4);

  let camPos: [number, number, number];
  let camTarget: [number, number, number];
  let camFov = 36;

  if (view === 'rear') {
    camPos = [-3.45 * scaleD, Math.max(1.22, hM * 0.96), 3.85 * scaleD];
    camTarget = [0.0, hM * 0.45, 0.12];
    camFov = 36;
  } else if (view === 'wheel') {
    const fr = car.wheels.fr.mount.position;
    const r = car.wheels.fr.radius;
    const dist = Math.max(0.84, r * 3.15);
    camPos = [fr.x + dist, fr.y + 0.05, fr.z - dist * 0.34];
    camTarget = [fr.x, fr.y + 0.01, fr.z];
    camFov = 32;
  } else {
    camPos = [3.45 * scaleD, Math.max(1.20, hM * 0.94), -3.85 * scaleD];
    camTarget = [0.0, hM * 0.44, -0.06];
    camFov = 36;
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
    swatch: 'glacierPearl',
    reflectionSource: reflector.source,
  });

  // Live-apply custom JDM paint swatch onto Q3 automotiveMetallicFlake uniforms!
  built.materials.paintUniforms.baseColor.value.set(baseHex);
  built.materials.paintUniforms.flopColor.value.set(flopHex);
  built.materials.paintUniforms.flakeTint.value.set(flakeHex);
  built.materials.paintUniforms.metalness.value = metalness;
  built.materials.paintUniforms.flakeIntensity.value = metalness > 0.5 ? 0.90 : 0.65;

  // Crisp automotive laminated glass reflection for flat/upright JDM windshields & side windows!
  const gNdv = saturate(dot(normalView, positionViewDirection));
  const gFres = pow(float(1).sub(gNdv), 2.5);
  const jdmGlass = new MeshPhysicalNodeMaterial();
  jdmGlass.colorNode = mix(color('#0d1b28'), color('#2c5274'), gFres);
  jdmGlass.roughness = 0.03;
  jdmGlass.metalness = 0.14;
  jdmGlass.clearcoat = 1.0;
  jdmGlass.clearcoatRoughness = 0.02;
  jdmGlass.transparent = true;
  jdmGlass.opacityNode = clamp(float(0.36).add(gFres.mul(0.54)), 0.34, 0.88);
  jdmGlass.depthWrite = false;
  jdmGlass.side = THREE.DoubleSide;
  jdmGlass.envMapIntensity = 2.85;
  for (const m of car.slotMeshes.glass) m.material = jdmGlass;

  // Optional custom forged rim finish (e.g., Volk TE37 satin bronze or gunmetal Watanabe!)
  if (rimLo && rimHi) {
    const rimBrush = lutNoise(vec3(positionLocal.y.mul(80), positionLocal.z.mul(80), positionLocal.x.mul(18)))
      .mul(0.5)
      .add(0.5);
    const customRim = new MeshPhysicalNodeMaterial();
    customRim.colorNode = mix(color(rimLo), color(rimHi), rimBrush.mul(0.55).add(0.45));
    customRim.roughnessNode = mix(float(0.16), float(0.32), rimBrush);
    customRim.metalness = 0.92;
    customRim.clearcoat = 0.50;
    customRim.clearcoatRoughness = 0.08;
    customRim.normalNode = bumpNormal(rimBrush.sub(0.5).mul(0.00022).mul(aaFactor(140)));
    customRim.envMapIntensity = 2.1;
    for (const m of car.slotMeshes.rim) m.material = customRim;
  }

  // Optional crisp warm emissive lift on yellow fog lamps for AE86 night touge drama
  if (fogEmissive) {
    const fogMat = new MeshPhysicalNodeMaterial();
    fogMat.color = new THREE.Color('#ffd020');
    fogMat.roughness = 0.12;
    fogMat.metalness = 0.15;
    fogMat.clearcoat = 1.0;
    fogMat.emissiveNode = color('#ffb818').mul(style === 'wetNeon' ? 2.6 : 0.9);
    for (const m of car.slotMeshes.badgeYellow) {
      if (m.name.includes('crest_badges')) m.material = fogMat;
    }
  }

  // Optional two-tone white roof cap on Tokyo-Kei Micro Custom using Q3 automotiveMetallicFlake!
  if (roofHex) {
    const roofOp = automotiveMetallicFlake({
      swatch: 'glacierPearl',
      wetness: style === 'wetNeon' ? 0.35 : 0.0,
      flakeScale: 6.8,
    });
    roofOp.uniforms.baseColor.value.set(roofHex);
    roofOp.uniforms.flopColor.value.set('#b8c6d4');
    roofOp.uniforms.flakeTint.value.set('#ffffff');
    roofOp.uniforms.metalness.value = 0.22;
    const roofMat = new MeshPhysicalNodeMaterial();
    roofMat.colorNode = roofOp.albedo;
    roofMat.roughnessNode = roofOp.roughness;
    roofMat.metalnessNode = roofOp.metalness;
    roofMat.normalNode = roofOp.baseNormal;
    roofMat.clearcoat = 1.0;
    roofMat.clearcoatRoughnessNode = roofOp.clearcoatRoughness;
    roofMat.clearcoatNormalNode = roofOp.clearcoatNormal;
    roofMat.specularIntensityNode = roofOp.specularIntensity;
    roofMat.specularColorNode = roofOp.specularColor;
    roofMat.envMapIntensity = 1.95;
    car.root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh && m.name.toLowerCase().includes('roof_twotone')) {
        m.material = roofMat;
      }
    });
  }

  // Scale underbody contact shadow cleanly to each JDM vehicle's footprint!
  built.underbodyShadow.scale.set(wM / 1.98, 1.0, lM / 4.56);

  if (view === 'wheel') {
    car.updateKinematics({ steerAngle: -0.20, wheelSpinRad: 0.35, pitchRad: 0, rollRad: 0, heaveMeters: 0 });
  } else if (view === 'hero') {
    car.updateKinematics({ steerAngle: -0.15, wheelSpinRad: 0.15, pitchRad: 0, rollRad: 0, heaveMeters: 0 });
  } else {
    car.updateKinematics({ steerAngle: 0.0, wheelSpinRad: 0.10, pitchRad: 0, rollRad: 0, heaveMeters: 0 });
  }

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

  for (let i = 0; i < 4; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    reflector.update(renderer, scene, camera);
    post.render();
  }

  window.__JDM_RENDER__ = {
    ready: true,
    backend,
    triangles: car.triangleCount,
    realDims: car.realDims,
  };
}

main().catch((err) => {
  console.error(err);
  window.__JDM_RENDER__ = { ready: false, error: String(err), backend: 'WebGPU' };
});
`;

function createJdmVirtualHarnessPlugin(): Plugin {
  const virtualId = '/__jdm_render_entry.ts';
  const resolvedId = path.resolve(process.cwd(), '__jdm_render_entry.ts');
  return {
    name: 'jdm-street-virtual-harness',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.startsWith('/__jdm_render.html')) {
          const transformed = await server.transformIndexHtml(req.url, VIRTUAL_HTML);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html');
          res.end(transformed);
          return;
        }
        next();
      });
    },
    resolveId(id) {
      if (id === virtualId || id === resolvedId) return resolvedId;
      return null;
    },
    load(id) {
      if (id === resolvedId) return VIRTUAL_ENTRY_TS;
      return null;
    },
  };
}

async function renderLineupComposite(
  browser: Browser,
  panels: Array<{ title: string; subtitle: string; badge: string; imgPath: string }>,
  outPath: string,
): Promise<void> {
  const panelW = 640;
  const panelH = 360;
  const pad = 16;
  const headerH = 54;
  const footerH = 56;
  const totalW = panels.length * panelW + (panels.length + 1) * pad;
  const totalH = headerH + panelH + footerH + pad * 2;

  const cards = panels.map((p) => {
    const b64 = fs.readFileSync(p.imgPath).toString('base64');
    return `
      <div class="card">
        <div class="img-wrap">
          <img src="data:image/png;base64,${b64}" />
          <div class="badge">${p.badge}</div>
        </div>
        <div class="meta">
          <div class="name">${p.title}</div>
          <div class="sub">${p.subtitle}</div>
        </div>
      </div>`;
  });

  const html = `<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; background: #090d14; color: #eef2f8; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif; }
    .header { height: ${headerH}px; display: flex; align-items: center; justify-content: space-between; padding: 0 ${pad}px; border-bottom: 1px solid #1d2636; background: linear-gradient(90deg, #0d1422, #111b2e); }
    .header h1 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: 0.04em; color: #f4f8ff; }
    .header span { font-size: 12px; font-weight: 600; color: #5ec8ff; letter-spacing: 0.06em; text-transform: uppercase; }
    .row { display: grid; grid-template-columns: repeat(${panels.length}, ${panelW}px); gap: ${pad}px; padding: ${pad}px; }
    .card { background: #121926; border: 1px solid #222e42; border-radius: 8px; overflow: hidden; }
    .img-wrap { position: relative; width: ${panelW}px; height: ${panelH}px; }
    img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .badge { position: absolute; top: 10px; right: 10px; background: rgba(8, 12, 20, 0.82); border: 1px solid rgba(94, 200, 255, 0.45); color: #d8f2ff; padding: 4px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; letter-spacing: 0.04em; }
    .meta { height: ${footerH}px; padding: 8px 12px; display: flex; flex-direction: column; justify-content: center; }
    .name { font-size: 15px; font-weight: 700; color: #f6f9ff; }
    .sub { font-size: 11.5px; color: #9ab0cc; margin-top: 2px; }
  </style></head><body>
    <div class="header">
      <h1>HORIZON 6 · JDM STREET &amp; TOUGE FAMILY LINEUP</h1>
      <span>100% Original MIT Blender 5.3 SubD · Three.js WebGPU Q3 TSL</span>
    </div>
    <div class="row">${cards.join('')}</div>
  </body></html>`;

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: totalW, height: totalH } });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(120);
  await page.screenshot({ path: outPath, type: 'png' });
  await ctx.close();
}

async function run(): Promise<void> {
  const server = await createServer({
    root: process.cwd(),
    assetsInclude: ['**/*.glb'],
    plugins: [createJdmVirtualHarnessPlugin()],
    server: { port: 5197, strictPort: false },
    logLevel: 'silent',
  });
  await server.listen();
  const port = (server.httpServer?.address() as { port: number } | null)?.port ?? 5197;

  const browser = await chromium.launch({
    args: [
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  });

  const lineupPanels: Array<{ title: string; subtitle: string; badge: string; imgPath: string }> = [];

  try {
    for (const car of JDM_CARS) {
      const thumbsDir = path.resolve(process.cwd(), `src/assets/vehicles/catalog/jdm-street/${car.id}/thumbs`);
      fs.mkdirSync(thumbsDir, { recursive: true });

      let carTris = 0;
      let heroPath = '';

      for (const view of ['hero', 'rear', 'wheel'] as const) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const errs: string[] = [];
        page.on('console', (m) => {
          if (m.type() === 'error') {
            console.error(`  [browser console.error] ${m.text()}`);
            errs.push(m.text());
          }
        });
        page.on('pageerror', (e) => {
          console.error(`  [browser pageerror] ${String(e)}`);
          errs.push(String(e));
        });

        const qs = new URLSearchParams({
          id: car.id,
          view,
          style: car.style,
          baseHex: car.paint.baseHex,
          flopHex: car.paint.flopHex,
          flakeHex: car.paint.flakeTintHex,
          metalness: String(car.paint.metalness),
        });
        if (car.paint.roofHex) qs.set('roofHex', car.paint.roofHex);
        if (car.rimTint) {
          qs.set('rimLo', car.rimTint[0]);
          qs.set('rimHi', car.rimTint[1]);
        }
        if (car.fogEmissive) qs.set('fogEmissive', '1');

        await page.goto(`http://localhost:${port}/__jdm_render.html?${qs.toString()}`, {
          waitUntil: 'domcontentloaded',
        });
        await page.waitForFunction(
          () => {
            const s = (window as unknown as { __JDM_RENDER__?: { ready?: boolean; error?: string } }).__JDM_RENDER__;
            return Boolean(s?.ready || s?.error);
          },
          undefined,
          { timeout: 60000 },
        );
        await page.waitForTimeout(150);

        const state = await page.evaluate(
          () =>
            (window as unknown as {
              __JDM_RENDER__: { ready: boolean; error?: string; backend: string; triangles?: number; realDims?: number[] };
            }).__JDM_RENDER__,
        );
        if (!state.ready || state.error) {
          throw new Error(`Render failed for ${car.id}/${view}: ${state.error}`);
        }
        if (errs.length > 0) {
          throw new Error(`Console/page errors for ${car.id}/${view}: ${errs.join('; ')}`);
        }

        const outAbs = path.join(thumbsDir, `${view}.png`);
        await page.screenshot({ path: outAbs, type: 'png' });
        await ctx.close();

        carTris = state.triangles ?? carTris;
        if (view === 'hero') heroPath = outAbs;
        console.log(
          `[JDM Render] ${car.id}/${view}.png | backend=${state.backend} | tris=${carTris.toLocaleString()} | errs=0`,
        );
      }

      lineupPanels.push({
        title: car.name,
        subtitle: car.subtitle,
        badge: `${(carTris / 1000).toFixed(1)}K tris · ${car.style}`,
        imgPath: heroPath,
      });
    }

    const lineupOut = path.resolve(process.cwd(), 'src/assets/vehicles/renders/jdm-street-lineup.png');
    await renderLineupComposite(browser, lineupPanels, lineupOut);
    console.log(`[JDM Render] Combined lineup saved: ${lineupOut}`);
  } finally {
    await browser.close();
    await server.close();
  }
}

run().catch((err) => {
  console.error('render-family-jdm-street failed:', err);
  process.exit(1);
});
