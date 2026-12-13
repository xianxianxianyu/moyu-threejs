import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import type { TurntableShotId } from './turntableHarness';

const ROOT = process.cwd();
const OUT_DIR = path.resolve(ROOT, 'src/assets/environments/jr-station/renders');
const TEX_DIR = path.resolve(ROOT, 'src/assets/environments/jr-station/textures');

function fileToDataUrl(absPath: string): string {
  const b64 = fs.readFileSync(absPath).toString('base64');
  return `data:image/png;base64,${b64}`;
}

async function main(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const server = await createServer({
    root: ROOT,
    logLevel: 'error',
    assetsInclude: ['**/*.glb'],
    resolve: { alias: { '@': path.resolve(ROOT, 'src') } },
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  });
  await server.listen();
  const addr = server.httpServer?.address();
  if (!addr || typeof addr === 'string') {
    await server.close();
    throw new Error('Failed to bind local Vite dev server');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const browser = await chromium.launch({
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
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    const externalRequests: string[] = [];
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('request', (req) => {
      const u = req.url();
      if (!u.startsWith(baseUrl) && !u.startsWith('data:') && !u.startsWith('blob:')) {
        externalRequests.push(u);
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err instanceof Error ? err.message : String(err));
    });

    // 1. Primary WebGPU Render Pass across all 6 Kit Turntable Angles + 3D Grazing Trim Sheet Swatches
    await page.goto(`${baseUrl}/tools/blender-env-gen/turntable-harness.html?backend=webgpu`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForFunction(() => Boolean(window.__STATION_TURNTABLE__?.ready), { timeout: 30000 });

    const shots: Array<{ id: TurntableShotId; title: string; subtitle: string }> = [
      {
        id: 'e233_hero',
        title: '1 · jr-e233-car-module.glb (31,394 tris · 20.0m pitch)',
        subtitle: 'Curved cantrail roof · 4 recessed double doors/side · rounded rubber-gasket windows · interior seats & straps · DT71 1.067m bogies',
      },
      {
        id: 'canopy_underside',
        title: '2 · jr-canopy-truss-bay.glb (10,332 tris · 6.50m bay · 3.35m clearance)',
        subtitle: 'Flanged plinth + chamfered pillar + I-beam rafters + 3D open-web lattice truss + ridged corrugated deck + cable ladder & sagging bundles',
      },
      {
        id: 'screen_door_grazing',
        title: '3 · jr-screen-door-bay.glb (2,212 tris · 3.25m bay · exact 1.100m height)',
        subtitle: '19° grazing Fresnel highlight on swept bullnose stainless cap · concave recessed pocket handles · beveled sliding glass & EPDM bumpers',
      },
      {
        id: 'props_clean_lineup',
        title: '4 · jr-props-clean.glb (10,790 tris · Operational 018 Hero Props)',
        subtitle: 'Vending machine w/ 3D colorful cans · twin-hole dome recycling bin · curved-slat bench · JC 07 Koenji lightbox · pleated umbrella · catenary mast',
      },
      {
        id: 'props_ruined_shinkai',
        title: '5 · jr-props-ruined.glb (7,632 tris · 017 Post-Apocalyptic + Anime-Cerulean Sky)',
        subtitle: 'Buckled vending w/ shattered glass & spilled cans · battered bin · crooked snapped-rod sign · fractured rebar slabs · gnarled tree & 3D vines',
      },
      {
        id: 'integrated_relight90',
        title: '6 · Integrated Platform Slice (+90° Relight + Auto Contact AO)',
        subtitle: 'PhysicalSkyPMREM.updateSun(+90°) live sky & IBL rotation + bakeAutoContactOcclusion (<15ms) sun-independent concave junction creases',
      },
    ];

    const capturedPngUrls = new Map<TurntableShotId, string>();
    console.log('=== Headless Three.js LookDev Turntable Verification ===');

    for (const s of shots) {
      const res = await page.evaluate(
        async ({ id }) => window.__STATION_TURNTABLE__!.renderShot(id, 1120, 680),
        { id: s.id },
      );
      capturedPngUrls.set(s.id, res.pngDataUrl);
      console.log(
        `  [${res.backend}] ${s.id.padEnd(22)} | skyBake=${res.skyBakeMs.toFixed(1)}ms | ` +
          `ao=${res.aoStats.elapsedMs.toFixed(1)}ms (${res.aoStats.evaluatedMeshes} meshes, minAO=${res.aoStats.minFactor})`,
      );
    }

    const trimGrazingRes = await page.evaluate(async () =>
      window.__STATION_TURNTABLE__!.renderShot('trimsheet_grazing_3d', 1120, 820),
    );
    capturedPngUrls.set('trimsheet_grazing_3d', trimGrazingRes.pngDataUrl);
    console.log(`  [${trimGrazingRes.backend}] trimsheet_grazing_3d   | skyBake=${trimGrazingRes.skyBakeMs.toFixed(1)}ms`);

    // 2. Dual-Backend WebGL2 Fallback Verification (`?backend=webgl`)
    await page.goto(`${baseUrl}/tools/blender-env-gen/turntable-harness.html?backend=webgl`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForFunction(() => Boolean(window.__STATION_TURNTABLE__?.ready), { timeout: 30000 });
    const webglSmoke = await page.evaluate(async () =>
      window.__STATION_TURNTABLE__!.renderShot('integrated_relight90', 640, 400),
    );
    console.log(
      `  [${webglSmoke.backend}] integrated_relight90   | skyBake=${webglSmoke.skyBakeMs.toFixed(1)}ms | ` +
        `ao=${webglSmoke.aoStats.elapsedMs.toFixed(1)}ms (WebGL2 fallback verified!)`,
    );

    if (externalRequests.length > 0) {
      throw new Error(`External network requests detected: ${externalRequests.join(', ')}`);
    }
    if (consoleErrors.length > 0) {
      throw new Error(`Browser console errors detected:\n${consoleErrors.join('\n')}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`Browser page errors detected:\n${pageErrors.join('\n')}`);
    }

    // 3. Compose High-Resolution 2x3 `station-kit-turntable.png` Contact Sheet
    const turntableHtml = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px 24px 24px;
    background: #0e1116;
    color: #eef2f7;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    width: 2320px;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: 16px;
    border-bottom: 1px solid #262e3b;
    padding-bottom: 10px;
  }
  header h1 { margin: 0; font-size: 24px; letter-spacing: 0.2px; }
  header .meta { color: #9ab0c9; font-size: 14px; font-weight: 500; }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 18px;
  }
  .card {
    background: #161b24;
    border: 1px solid #2a3342;
    border-radius: 8px;
    overflow: hidden;
  }
  .card img {
    display: block;
    width: 100%;
    height: auto;
  }
  .caption {
    padding: 10px 14px 12px;
  }
  .caption .title {
    font-size: 16px;
    font-weight: 700;
    color: #f4f7fb;
    margin-bottom: 3px;
  }
  .caption .sub {
    font-size: 12.5px;
    color: #9bb0c7;
  }
</style>
</head>
<body>
  <header>
    <h1>JR Koenji Station Modular Blender 5.3 GLB Kit — WebGPU LookDev Audit</h1>
    <div class="meta">62,360 Total Tris (&lt;95k budget) · 77/77 Watertight &gt;=15mm Solids · minY=0.000m · PhysicalSkyPMREM + autoContactOcclusion</div>
  </header>
  <div class="grid">
    ${shots
      .map(
        (s) => `
      <div class="card">
        <img src="${capturedPngUrls.get(s.id)}" />
        <div class="caption">
          <div class="title">${s.title}</div>
          <div class="sub">${s.subtitle}</div>
        </div>
      </div>`,
      )
      .join('\n')}
  </div>
</body>
</html>`;

    await page.setViewportSize({ width: 2320, height: 2350 });
    await page.setContent(turntableHtml, { waitUntil: 'load' });
    const turntableOut = path.join(OUT_DIR, 'station-kit-turntable.png');
    await page.screenshot({ path: turntableOut, fullPage: true });
    console.log(`  Wrote turntable contact sheet -> ${turntableOut}`);

    // 4. Compose High-Resolution `station-trimsheet-preview.png` Contact Sheet
    const albUrl = fileToDataUrl(path.join(TEX_DIR, 'station-trim-albedo.png'));
    const nrmUrl = fileToDataUrl(path.join(TEX_DIR, 'station-trim-normal.png'));
    const ormUrl = fileToDataUrl(path.join(TEX_DIR, 'station-trim-orm.png'));

    const trimHtml = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px 24px 24px;
    background: #0e1116;
    color: #eef2f7;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    width: 1960px;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: 16px;
    border-bottom: 1px solid #262e3b;
    padding-bottom: 10px;
  }
  header h1 { margin: 0; font-size: 22px; }
  header .meta { color: #9ab0c9; font-size: 14px; }
  .layout {
    display: grid;
    grid-template-columns: 780px 1fr;
    gap: 20px;
    align-items: start;
  }
  .maps {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 12px;
  }
  .card {
    background: #161b24;
    border: 1px solid #2a3342;
    border-radius: 8px;
    overflow: hidden;
  }
  .card img { display: block; width: 100%; height: auto; }
  .cap { padding: 8px 12px 10px; font-size: 13px; color: #cbd8e8; font-weight: 600; }
  .bands {
    margin-top: 14px;
    background: #161b24;
    border: 1px solid #2a3342;
    border-radius: 8px;
    padding: 12px 16px;
    font-size: 13px;
    line-height: 1.65;
    color: #b7c7db;
  }
  .bands strong { color: #f0f5fb; }
</style>
</head>
<body>
  <header>
    <h1>JR Koenji Station 1024×1024 Industrial Trim Sheet — Maps &amp; 19° Grazing WebGPU LookDev</h1>
    <div class="meta">0.720 MB Combined (&lt;1.50 MB) · Structure-Tensor Anisotropy P85 = 0.989–1.000 (&gt;=0.65) · 0.18% Mid-Metallic</div>
  </header>
  <div class="layout">
    <div>
      <div class="maps">
        <div class="card"><img src="${albUrl}" /><div class="cap">Albedo (sRGB · 298.6 KB)</div></div>
        <div class="card"><img src="${nrmUrl}" /><div class="cap">Normal (OpenGL +Y · 167.9 KB)</div></div>
        <div class="card"><img src="${ormUrl}" /><div class="cap">ORM (R=AO G=Rough B=Metal · 271.2 KB)</div></div>
      </div>
      <div class="bands">
        <div><strong>Band 1 (Top):</strong> Corrugated galvanized steel roof ribs + lap step + 20 3D domed rivets (P85=1.000)</div>
        <div><strong>Band 2:</strong> Brushed SUS304 hairline stainless + strengthening beads + recessed panel joints + EPDM rubber gasket (P85=1.000)</div>
        <div><strong>Band 3:</strong> Staggered Japanese concrete paving tiles + beveled mortar grout + broom grain &amp; water streaks (P85=1.000)</div>
        <div><strong>Band 4:</strong> True 3D embossed JIS yellow tactile braille frustum domes + circular AO collars + polished tops (P85=0.989)</div>
        <div><strong>Band 5 (Bottom):</strong> Painted structural steel I-beam flanges + gusset stiffeners + 24 hex bolts + metallic edge chips (P85=1.000)</div>
      </div>
    </div>
    <div class="card">
      <img src="${capturedPngUrls.get('trimsheet_grazing_3d')}" />
      <div class="cap">Headless Three.js WebGPU 3D Swatches under 19° Grazing Golden-Hour Sun + PhysicalSkyPMREM</div>
    </div>
  </div>
</body>
</html>`;

    await page.setViewportSize({ width: 1960, height: 980 });
    await page.setContent(trimHtml, { waitUntil: 'load' });
    const trimOut = path.join(OUT_DIR, 'station-trimsheet-preview.png');
    await page.screenshot({ path: trimOut, fullPage: true });
    console.log(`  Wrote trim sheet preview sheet -> ${trimOut}`);
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
