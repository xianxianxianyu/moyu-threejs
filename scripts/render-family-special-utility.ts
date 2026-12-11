import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { createServer, type Plugin } from 'vite';

interface VehicleRenderJob {
  readonly id: string;
  readonly name: string;
  readonly family: 'special-utility' | 'hypercar';
  readonly style: 'wetNeon' | 'daylightGp' | 'grittyRally' | 'animeCel';
  readonly paintName: string;
  readonly baseHex: string;
  readonly flopHex: string;
  readonly flakeTintHex: string;
  readonly metalness: number;
  readonly flakeIntensity: number;
  readonly clearcoatRoughness: number;
}

const VEHICLES: readonly VehicleRenderJob[] = [
  {
    id: 'exo-atom-tube',
    name: 'Exo-Atom Spaceframe Racer',
    family: 'special-utility',
    style: 'daylightGp',
    paintName: 'Anodized Crimson Tube Frame',
    baseHex: '#C91B26',
    flopHex: '#5E080E',
    flakeTintHex: '#FF565E',
    metalness: 0.62,
    flakeIntensity: 0.76,
    clearcoatRoughness: 0.04,
  },
  {
    id: 'titan-6x6-expedition',
    name: 'Titan-6x6 Heavy Expedition Rig',
    family: 'special-utility',
    style: 'daylightGp',
    paintName: 'Expedition Matte Ochre-Gold',
    baseHex: '#B68A36',
    flopHex: '#5D4214',
    flakeTintHex: '#E3BE6A',
    metalness: 0.24,
    flakeIntensity: 0.30,
    clearcoatRoughness: 0.12,
  },
  {
    id: 'wasteland-technical',
    name: 'Outpost-7 Armored Tactical Pickup',
    family: 'special-utility',
    style: 'grittyRally',
    paintName: 'Battle-Scarred Olive Drab',
    baseHex: '#545E4C',
    flopHex: '#2A3025',
    flakeTintHex: '#87947C',
    metalness: 0.18,
    flakeIntensity: 0.24,
    clearcoatRoughness: 0.12,
  },
  {
    id: 'moyu-lm-longtail',
    name: 'Moyu LM-99 Longtail',
    family: 'hypercar',
    style: 'wetNeon',
    paintName: 'Liquid Solar Gold',
    baseHex: '#D89C2B',
    flopHex: '#623906',
    flakeTintHex: '#FFE07D',
    metalness: 0.78,
    flakeIntensity: 0.92,
    clearcoatRoughness: 0.028,
  },
];

const VIRTUAL_ENTRY_ID = '/@virtual-fleet-audit-entry.ts';

const VIRTUAL_ENTRY_CODE = `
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
import type { HypercarStyleMode } from '@/materials/hypercar12r/styleSwitcher';
import { buildHypercarSceneWithCar } from '@/scenes/012-hypercar-track-lookdev/sceneCore';
import { setupHypercarLighting } from '@/scenes/012-hypercar-track-lookdev/lighting';
import { createTrackReflector } from '@/scenes/012-hypercar-track-lookdev/reflector';
import { createHypercarPost } from '@/scenes/012-hypercar-track-lookdev/post';
import { buildCircuitProxy } from '@/scenes/012-hypercar-track-lookdev/optimize';

interface AuditState {
  ready: boolean;
  error?: string;
  backend: 'WebGPU' | 'WebGL2';
  carTriangles?: number;
  realDims?: [number, number, number];
  minY?: number;
}

declare global {
  interface Window {
    __FLEET_AUDIT__?: AuditState;
  }
}

async function run(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const modelUrl = q.get('model') ?? '';
  const modelId = q.get('id') ?? 'vehicle';
  const view = q.get('view') ?? 'hero';
  const style = (q.get('style') ?? 'daylightGp') as HypercarStyleMode;
  const baseHex = q.get('baseHex') ?? '#C91B26';
  const flopHex = q.get('flopHex') ?? '#5E080E';
  const flakeTintHex = q.get('flakeTintHex') ?? '#FF565E';
  const metalness = Number(q.get('metalness') ?? '0.52');
  const flakeIntensity = Number(q.get('flakeIntensity') ?? '0.78');
  const clearcoatRoughness = Number(q.get('clearcoatRoughness') ?? '0.04');

  const renderer = new WebGPURenderer({ antialias: true });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('stage')!.appendChild(renderer.domElement);
  await renderer.init();

  const backend: 'WebGPU' | 'WebGL2' =
    'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';

  getVolumeNoiseLUT();
  getAutomotiveFlakeTextures();
  getCarbonFiberWeaveTextures();
  getBrakeRotorTextures();
  getRubberTreadTextures();
  getGrittyMicroTextures();

  const car = await loadStandardCarRigFromUrl({
    modelId,
    glbUrl: modelUrl,
    steerSpinAxis: new THREE.Vector3(0, 0, 1),
  });

  const [w, h, l] = car.realDims;
  const maxSpan = Math.max(l * 0.56, w * 1.15, h * 1.38);

  const camera = new THREE.PerspectiveCamera(36, innerWidth / innerHeight, 0.08, 1200);
  if (view === 'hero') {
    const dist = Math.max(3.6, maxSpan * 2.08);
    camera.position.set(dist * 0.72, Math.max(1.18, h * 0.84 + 0.42), -dist * 0.78);
    camera.lookAt(0, h * 0.44, 0.04);
  } else if (view === 'rear') {
    const dist = Math.max(3.6, maxSpan * 2.12);
    camera.position.set(-dist * 0.74, Math.max(1.24, h * 0.88 + 0.44), dist * 0.78);
    camera.lookAt(0, h * 0.46, 0.08);
  } else {
    const fr = car.wheels.fr;
    const hub = fr.mount.position;
    const r = Math.max(0.30, fr.radius);
    camera.fov = 34;
    camera.position.set(hub.x + r * 3.15, hub.y + r * 0.22, hub.z - r * 1.15);
    camera.lookAt(hub.x, hub.y, hub.z);
  }
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);

  const scene = new THREE.Scene();
  const reflector = createTrackReflector(camera, { dirtyCache: false });

  const built = buildHypercarSceneWithCar({
    car,
    round: 'r7',
    style,
    swatch: 'rossoCorsa',
    reflectionSource: reflector.source,
  });

  // Apply custom per-vehicle paint swatch cleanly on Q3 paint uniforms
  built.materials.paintUniforms.baseColor.value.set(baseHex);
  built.materials.paintUniforms.flopColor.value.set(flopHex);
  built.materials.paintUniforms.flakeTint.value.set(flakeTintHex);
  built.materials.paintUniforms.metalness.value = metalness;
  built.materials.paintUniforms.flakeIntensity.value = flakeIntensity;
  built.materials.paintUniforms.clearcoatRoughness.value = clearcoatRoughness;

  // For Gritty Battle-Scarred mode, also tint the gritty bodyPaint base color cleanly via a fresh custom gritty override!
  if (style === 'grittyRally') {
    const grittyBody = built.car.slotMeshes.bodyPaint[0]?.material;
    if (grittyBody && 'colorNode' in grittyBody) {
      // Rebuild with matching custom olive paint via switcher uniforms? Switcher owns private uSharedBase,
      // so we replace base color in gritty mode cleanly using a dedicated MeshPhysicalNodeMaterial tuned for tactical olive!
      const { lutFbm, bumpNormal, surfaceCurvature } = await import('@/runtime');
      const { getGrittyMicroTextures: getGmt, rubbleDustAccumulation } = await import('@/styles/photoreal-gritty/ops');
      const { MeshPhysicalNodeMaterial } = await import('three/webgpu');
      const { clamp, color, float, mix, normalWorld, positionLocal, positionWorld, smoothstep, texture, vec2, vec3 } = await import('three/tsl');

      const P = positionLocal;
      const { concreteMicroTex, streetGravelTex } = getGmt();
      const lowSplatter = float(1).sub(smoothstep(0.18, 0.72, positionWorld.y));
      const mudNoise = lutFbm(P.mul(4.5), 3).mul(0.5).add(0.5);
      const mudMask = smoothstep(0.48, 0.80, mudNoise.add(lowSplatter.mul(0.40)));
      const scratchSample = texture(concreteMicroTex, vec2(P.x.add(P.z), P.y).mul(2.0));
      const gravSample = texture(streetGravelTex, vec2(P.x, P.z).mul(2.4));

      const cBase = new THREE.Color(baseHex);
      const cFlop = new THREE.Color(flopHex);
      const scuffedBase = mix(vec3(cBase.r, cBase.g, cBase.b), vec3(cFlop.r, cFlop.g, cFlop.b), scratchSample.g.mul(0.32));
      const edgeChip = smoothstep(0.62, 0.92, surfaceCurvature().mul(2.2).add(scratchSample.r.sub(0.5).mul(0.40)));
      const chipped = mix(scuffedBase, vec3(0.46, 0.48, 0.46), edgeChip.mul(0.28));

      const dustyOp = rubbleDustAccumulation({
        P: P.mul(1.6),
        N: normalWorld,
        occ: float(1).sub(mudMask.mul(0.38)),
        curvature: surfaceCurvature(),
        baseAlbedo: chipped,
        baseRoughness: mix(float(0.56), float(0.80), scratchSample.a),
        baseMetalness: mix(float(metalness), float(0.52), edgeChip),
        dustColor: vec3(0.42, 0.40, 0.30),
        grimeColor: vec3(0.14, 0.13, 0.10),
        dustStrength: 0.12,
        streakStrength: 0.28,
        oilGrimeStrength: 0.35,
        upThreshold: 0.52,
        gravelScale: 1.4,
      });

      const mudCol = mix(color('#2d2419'), color('#473928'), gravSample.g);
      const oliveGrittyMat = new MeshPhysicalNodeMaterial();
      oliveGrittyMat.name = 'fleet/gritty-custom-paint';
      oliveGrittyMat.colorNode = mix(dustyOp.albedo, mudCol, mudMask.mul(0.44));
      oliveGrittyMat.roughnessNode = clamp(mix(dustyOp.roughness, float(0.94), mudMask.mul(0.65)), 0.44, 0.98);
      oliveGrittyMat.metalnessNode = dustyOp.metalness;
      oliveGrittyMat.normalNode = bumpNormal(
        dustyOp.heightDelta.mul(0.15).add(scratchSample.r.sub(0.5).mul(0.0015)).add(mudMask.mul(gravSample.r.sub(0.5).mul(0.0024))),
      );
      oliveGrittyMat.clearcoat = 0.06;
      oliveGrittyMat.clearcoatRoughness = 0.72;
      for (const m of built.car.slotMeshes.bodyPaint) {
        m.material = oliveGrittyMat;
      }
    }
  }

  // Scale underbody contact shadow cleanly to each vehicle's actual footprint!
  built.underbodyShadow.scale.set((w * 1.28) / 2.65, 1, (l * 1.12) / 5.05);

  if (view === 'wheel') {
    car.updateKinematics({ steerAngle: -0.20, wheelSpinRad: 0.30, pitchRad: 0, rollRad: 0, heaveMeters: 0 });
  } else if (view === 'hero') {
    car.updateKinematics({ steerAngle: -0.14, wheelSpinRad: 0.12, pitchRad: 0, rollRad: 0, heaveMeters: 0 });
  } else {
    car.updateKinematics({ steerAngle: 0.0, wheelSpinRad: 0.0, pitchRad: 0, rollRad: 0, heaveMeters: 0 });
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

  car.root.updateMatrixWorld(true);
  const carBox = new THREE.Box3().setFromObject(car.root);
  window.__FLEET_AUDIT__ = {
    ready: true,
    backend,
    carTriangles: car.triangleCount,
    realDims: car.realDims,
    minY: Number(carBox.min.y.toFixed(5)),
  };
}

run().catch((err) => {
  console.error(err);
  window.__FLEET_AUDIT__ = {
    ready: false,
    error: String(err),
    backend: 'WebGPU',
  };
});
`;

function createVirtualAuditPlugin(): Plugin {
  return {
    name: 'virtual-fleet-special-utility-audit',
    resolveId(id) {
      if (id === VIRTUAL_ENTRY_ID) return VIRTUAL_ENTRY_ID;
      return null;
    },
    load(id) {
      if (id === VIRTUAL_ENTRY_ID) return VIRTUAL_ENTRY_CODE;
      return null;
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url && req.url.split('?')[0] === '/__fleet_audit.html') {
          const rawHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Fleet Special-Utility & Longtail WebGPU Audit</title>
  <style>
    html, body, #stage { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0a0d14; }
  </style>
</head>
<body>
  <div id="stage"></div>
  <script type="module" src="${VIRTUAL_ENTRY_ID}"></script>
</body>
</html>`;
          const html = await server.transformIndexHtml(req.url, rawHtml);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html');
          res.end(html);
          return;
        }
        next();
      });
    },
  };
}

async function renderGrid(
  browser: Browser,
  cells: Array<{ label: string; sublabel: string; imgPath: string }>,
  cols: number,
  outPath: string,
  cellW = 800,
  cellH = 450,
): Promise<void> {
  const rows = Math.ceil(cells.length / cols);
  const pad = 16;
  const labelH = 46;
  const headerH = 54;
  const totalW = cols * cellW + (cols + 1) * pad;
  const totalH = headerH + rows * (cellH + labelH) + (rows + 1) * pad;

  const imgs = cells.map((c) => {
    const b64 = fs.readFileSync(c.imgPath).toString('base64');
    return `<div class="cell">
      <img src="data:image/png;base64,${b64}">
      <div class="meta">
        <div class="label">${c.label}</div>
        <div class="sub">${c.sublabel}</div>
      </div>
    </div>`;
  });

  const html = `<!doctype html><html><head><style>
    body { margin: 0; background: #0b0f17; color: #eef2f8; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .hdr { height: ${headerH}px; display: flex; align-items: center; justify-content: space-between; padding: 0 ${pad + 4}px; background: #111827; border-bottom: 1px solid #243045; }
    .hdr-title { font-size: 18px; font-weight: 700; letter-spacing: 0.04em; color: #f8fafc; }
    .hdr-tag { font-size: 13px; color: #94a3b8; font-weight: 500; }
    .grid { display: grid; grid-template-columns: repeat(${cols}, ${cellW}px); gap: ${pad}px; padding: ${pad}px; }
    .cell { display: flex; flex-direction: column; background: #151d2b; border-radius: 8px; overflow: hidden; border: 1px solid #243146; }
    img { width: ${cellW}px; height: ${cellH}px; object-fit: cover; display: block; }
    .meta { height: ${labelH}px; display: flex; align-items: center; justify-content: space-between; padding: 0 14px; }
    .label { font-size: 15px; font-weight: 700; color: #f1f5f9; }
    .sub { font-size: 12px; color: #94a3b8; font-weight: 500; }
  </style></head><body>
    <div class="hdr">
      <div class="hdr-title">MOYU FLEET · SPECIAL-UTILITY &amp; HYPERCAR LONGTAIL LINEUP</div>
      <div class="hdr-tag">100% Original MIT Blender 5.3 SubD · Three.js WebGPU + Q3 TSL</div>
    </div>
    <div class="grid">${imgs.join('')}</div>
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
  const filterArg = process.argv.find((a) => a.startsWith('--car='))?.split('=')[1];
  const jobs = filterArg ? VEHICLES.filter((v) => v.id === filterArg) : VEHICLES;

  const server = await createServer({
    root: process.cwd(),
    assetsInclude: ['**/*.glb'],
    plugins: [createVirtualAuditPlugin()],
    server: { port: 5218, strictPort: false },
    logLevel: 'silent',
  });
  await server.listen();
  const actualPort = (server.httpServer?.address() as { port: number } | null)?.port ?? 5218;

  const browser = await chromium.launch({
    args: [
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  });

  const lineupCells: Array<{ label: string; sublabel: string; imgPath: string }> = [];

  try {
    for (const v of jobs) {
      const carDir = path.resolve(process.cwd(), `src/assets/vehicles/catalog/${v.family}/${v.id}`);
      const thumbDir = path.join(carDir, 'thumbs');
      fs.mkdirSync(thumbDir, { recursive: true });
      const modelUrl = `/src/assets/vehicles/catalog/${v.family}/${v.id}/model.glb`;

      let heroPath = '';
      let lastTris = 0;

      for (const view of ['hero', 'rear', 'wheel'] as const) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const errs: string[] = [];
        page.on('console', (m) => {
          if (m.type() === 'error') errs.push(m.text());
        });
        page.on('pageerror', (e) => errs.push(String(e)));

        const params = new URLSearchParams({
          model: modelUrl,
          id: v.id,
          view,
          style: v.style,
          baseHex: v.baseHex,
          flopHex: v.flopHex,
          flakeTintHex: v.flakeTintHex,
          metalness: String(v.metalness),
          flakeIntensity: String(v.flakeIntensity),
          clearcoatRoughness: String(v.clearcoatRoughness),
        });
        const url = `http://localhost:${actualPort}/__fleet_audit.html?${params.toString()}`;
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
          () => {
            const s = (window as unknown as { __FLEET_AUDIT__?: { ready?: boolean; error?: string } }).__FLEET_AUDIT__;
            return Boolean(s?.ready || s?.error);
          },
          { timeout: 60000 },
        );
        await page.waitForTimeout(150);

        const state = await page.evaluate(
          () => (window as unknown as { __FLEET_AUDIT__: Record<string, unknown> }).__FLEET_AUDIT__,
        );
        const outAbs = path.join(thumbDir, `${view}.png`);
        await page.screenshot({ path: outAbs, type: 'png' });
        await ctx.close();

        lastTris = Number(state.carTriangles ?? 0);
        if (view === 'hero') heroPath = outAbs;

        console.log(
          `[Fleet Audit] ${v.id}/${view}.png | backend=${state.backend} tris=${lastTris} dims=${JSON.stringify(state.realDims)} errs=${errs.length}`,
        );
        if (state.error) {
          throw new Error(`Render error on ${v.id}/${view}: ${state.error}`);
        }
        if (errs.length > 0) {
          console.error(`  Console errors:`, errs);
        }
      }

      lineupCells.push({
        label: v.name,
        sublabel: `${v.family} · ${v.paintName} · ${(lastTris / 1000).toFixed(1)}K tris`,
        imgPath: heroPath,
      });
    }

    if (!filterArg) {
      const lineupOut = path.resolve(process.cwd(), 'src/assets/vehicles/renders/special-utility-lineup.png');
      await renderGrid(browser, lineupCells, 2, lineupOut, 800, 450);
      console.log(`[Fleet Audit] Combined 4-panel lineup written -> ${lineupOut}`);
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error('render-family-special-utility failed:', err);
  process.exit(1);
});
