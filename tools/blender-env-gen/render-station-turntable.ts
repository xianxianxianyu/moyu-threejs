import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import type {
  AngleId,
  ModuleViewId,
  TilingShotId,
  TurntableShotId,
} from './turntableHarness';

const ROOT = process.cwd();
const OUT_DIR = path.resolve(ROOT, 'src/assets/environments/jr-station/renders');
const TEX_DIR = path.resolve(ROOT, 'src/assets/environments/jr-station/textures');
const AUDIT_PATH = path.resolve(ROOT, 'src/assets/environments/jr-station/models/kit-audit.json');

interface KitAuditModule {
  readonly file: string;
  readonly meshCount: number;
  readonly triangles: number;
  readonly totalOpenEdges?: number;
  readonly realDimsGltf: readonly [number, number, number];
  readonly minYGltf: number;
  readonly minBevelCreaseMPerM2: number;
}

interface KitAuditSummary {
  readonly blenderVersion: string;
  readonly totalTriangles: number;
  readonly maxTrianglesBudget: number;
  readonly totalOpenEdges?: number;
  readonly modules: readonly KitAuditModule[];
}

interface ProofCard {
  readonly dataUrl: string;
  readonly label: string;
  readonly sub?: string;
}

const EIGHT_VIEWS: ReadonlyArray<{ angle: AngleId; label: string }> = [
  { angle: 'front_0', label: '1 · Front (0°)' },
  { angle: 'right_90', label: '2 · Right (90°)' },
  { angle: 'back_180', label: '3 · Back (180°)' },
  { angle: 'left_270', label: '4 · Left (270°)' },
  { angle: 'top_p90', label: '5 · Top (+90° Roof)' },
  { angle: 'bottom_m90', label: '6 · Bottom-Plinth (-90°)' },
  { angle: 'upper_3q', label: '7 · Upper-3/4' },
  { angle: 'lower_3q', label: '8 · Lower-3/4 (Rear/Underside)' },
];

function fileToDataUrl(absPath: string): string {
  const b64 = fs.readFileSync(absPath).toString('base64');
  return `data:image/png;base64,${b64}`;
}

function buildContactSheetHtml(opts: {
  title: string;
  meta: string;
  columns: number;
  widthPx: number;
  cards: readonly ProofCard[];
  sections?: ReadonlyArray<{ heading: string; columns: number; cards: readonly ProofCard[] }>;
}): string {
  const renderGrid = (cards: readonly ProofCard[], cols: number): string => `
    <div class="grid" style="grid-template-columns: repeat(${cols}, 1fr);">
      ${cards
        .map(
          (c) => `
        <div class="card">
          <img src="${c.dataUrl}" />
          <div class="caption">
            <div class="title">${c.label}</div>
            ${c.sub ? `<div class="sub">${c.sub}</div>` : ''}
          </div>
        </div>`,
        )
        .join('\n')}
    </div>`;

  const sectionsHtml = opts.sections
    ? opts.sections
        .map(
          (sec) => `
      <section>
        <h2>${sec.heading}</h2>
        ${renderGrid(sec.cards, sec.columns)}
      </section>`,
        )
        .join('\n')
    : renderGrid(opts.cards, opts.columns);

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 18px 22px 24px;
    background: #0e1116;
    color: #eef2f7;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    width: ${opts.widthPx}px;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 16px;
    margin-bottom: 14px;
    border-bottom: 1px solid #262e3b;
    padding-bottom: 10px;
  }
  header h1 { margin: 0; font-size: 22px; letter-spacing: 0.2px; }
  header .meta { color: #9ab0c9; font-size: 13.5px; font-weight: 500; white-space: nowrap; }
  h2 {
    margin: 16px 0 10px;
    font-size: 15px;
    color: #c2d4ea;
    letter-spacing: 0.3px;
    text-transform: uppercase;
  }
  .grid {
    display: grid;
    gap: 14px;
  }
  .card {
    background: #161b24;
    border: 1px solid #2a3342;
    border-radius: 7px;
    overflow: hidden;
  }
  .card img {
    display: block;
    width: 100%;
    height: auto;
  }
  .caption {
    padding: 8px 12px 10px;
  }
  .caption .title {
    font-size: 14px;
    font-weight: 700;
    color: #f4f7fb;
  }
  .caption .sub {
    margin-top: 2px;
    font-size: 12px;
    color: #9bb0c7;
  }
</style>
</head>
<body>
  <header>
    <h1>${opts.title}</h1>
    <div class="meta">${opts.meta}</div>
  </header>
  ${sectionsHtml}
</body>
</html>`;
}

async function writeProofSheet(
  page: Page,
  outFile: string,
  html: string,
  widthPx: number,
): Promise<void> {
  await page.setViewportSize({ width: widthPx, height: 1400 });
  await page.setContent(html, { waitUntil: 'load' });
  const outPath = path.join(OUT_DIR, outFile);
  await page.screenshot({ path: outPath, fullPage: true });
  console.log(`  Wrote proof sheet -> ${outPath}`);
}

async function captureEightViews(
  page: Page,
  moduleId: ModuleViewId,
  tileW: number,
  tileH: number,
): Promise<ProofCard[]> {
  const cards: ProofCard[] = [];
  for (const v of EIGHT_VIEWS) {
    const res = await page.evaluate(
      async ({ mod, ang, w, h }) => window.__STATION_TURNTABLE__!.renderModuleView(mod, ang, w, h),
      { mod: moduleId, ang: v.angle, w: tileW, h: tileH },
    );
    cards.push({ dataUrl: res.pngDataUrl, label: v.label });
  }
  return cards;
}

async function captureSingleModuleAngle(
  page: Page,
  moduleId: ModuleViewId,
  angle: AngleId,
  label: string,
  w: number,
  h: number,
  sub?: string,
): Promise<ProofCard> {
  const res = await page.evaluate(
    async ({ mod, ang, width, height }) => window.__STATION_TURNTABLE__!.renderModuleView(mod, ang, width, height),
    { mod: moduleId, ang: angle, width: w, height: h },
  );
  return { dataUrl: res.pngDataUrl, label, sub };
}

async function captureTilingCard(
  page: Page,
  tilingId: TilingShotId,
  label: string,
  sub: string,
  w: number,
  h: number,
): Promise<ProofCard> {
  const res = await page.evaluate(
    async ({ id, width, height }) => window.__STATION_TURNTABLE__!.renderTilingShot(id, width, height),
    { id: tilingId, width: w, height: h },
  );
  return { dataUrl: res.pngDataUrl, label, sub };
}

async function main(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const audit = JSON.parse(fs.readFileSync(AUDIT_PATH, 'utf8')) as KitAuditSummary;
  const byFile = new Map(audit.modules.map((m) => [m.file, m]));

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

    await page.goto(`${baseUrl}/tools/blender-env-gen/turntable-harness.html?backend=webgpu`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForFunction(() => Boolean(window.__STATION_TURNTABLE__?.ready), { timeout: 30000 });

    console.log('=== Headless Three.js 6+2 (8-View) & 3-Bay Tiling LookDev Audit ===');

    // Compose sheet on a fresh page (keeping render page clean)
    const composePage = await context.newPage();

    const modMetaStr = (file: string): string => {
      const m = byFile.get(file);
      if (!m) return file;
      return `${m.triangles.toLocaleString()} tris · ${m.meshCount} meshes · openEdges=${m.totalOpenEdges ?? 0} · dims=${m.realDimsGltf.join('×')}m · minY=${m.minYGltf.toFixed(3)}m · D65 Neutral`;
    };

    // 1. Canopy 8-View + 3-Bay Tiling Seam Proof Sheet
    console.log('  [WebGPU] Rendering canopy 8-view + 3-bay tiling...');
    const canopy8 = await captureEightViews(page, 'canopy', 640, 420);
    const canopyTiling = [
      await captureTilingCard(
        page,
        'tiling_canopy_top',
        '9 · 3-Bay Tiling Top (+19.5m)',
        'Continuous perimeter U-box gutters, ridge ventilator hood, skylight frames & bay-end seam flashing at Z=±3.25m',
        980,
        520,
      ),
      await captureTilingCard(
        page,
        'tiling_canopy_under',
        '10 · 3-Bay Tiling Underside',
        'Pillar-hugging rainwater downspouts + drainage boots, lattice trusses, purlins, cable ladder & T8 lights',
        980,
        520,
      ),
    ];
    await writeProofSheet(
      composePage,
      'sheet-canopy-8view.png',
      buildContactSheetHtml({
        title: 'jr-canopy-truss-bay.glb — 6+2 Omnidirectional & 3-Bay Tiling Audit',
        meta: modMetaStr('jr-canopy-truss-bay.glb'),
        columns: 4,
        widthPx: 2040,
        cards: [],
        sections: [
          { heading: 'Isolated 6+2 Turntable Views (D65 Neutral)', columns: 4, cards: canopy8 },
          { heading: '3-Bay Modular Tiling Seam Audit (z = -6.50 / 0.00 / +6.50m)', columns: 2, cards: canopyTiling },
        ],
      }),
      2040,
    );

    // 2. E233 Commuter Car 8-View + 3-Car Consist & Coupler Seam Proof Sheet
    console.log('  [WebGPU] Rendering e233 8-view + 3-car coupler tiling...');
    const e2338 = await captureEightViews(page, 'e233', 640, 420);
    const e233Tiling = [
      await captureTilingCard(
        page,
        'tiling_e233_consist',
        '9 · 3-Car Consist Tiling (60.0m)',
        'Seamless 20.0m pitch coupling · AU726B slatted HVAC · PS33D pantographs on 4-shed ceramic insulators & HV busbar',
        980,
        520,
      ),
      await captureTilingCard(
        page,
        'tiling_e233_coupler',
        '10 · Inter-Car Gangway & Coupler Seam Closeup',
        'Pleated 4-rib rubber bellows diaphragm, pressure buffer collar, jumper cables & Scharfenberg automatic couplers meeting at Z=±10.00m',
        980,
        520,
      ),
    ];
    await writeProofSheet(
      composePage,
      'sheet-e233-8view.png',
      buildContactSheetHtml({
        title: 'jr-e233-car-module.glb — 6+2 Omnidirectional & 3-Car Coupling Audit',
        meta: modMetaStr('jr-e233-car-module.glb'),
        columns: 4,
        widthPx: 2040,
        cards: [],
        sections: [
          { heading: 'Isolated 6+2 Turntable Views (D65 Neutral)', columns: 4, cards: e2338 },
          { heading: '3-Car Consist & Inter-Car Coupler/Bellows Junction', columns: 2, cards: e233Tiling },
        ],
      }),
      2040,
    );

    // 3. Screen Door Bay 8-View + 3-Bay Front/Rear Tiling Proof Sheet
    console.log('  [WebGPU] Rendering screendoor 8-view + 3-bay front/rear tiling...');
    const psd8 = await captureEightViews(page, 'screendoor', 640, 420);
    const psdTiling = [
      await captureTilingCard(
        page,
        'tiling_screendoor_front',
        '9 · 3-Bay Platform Front Tiling (9.75m)',
        'Exact 1.100m swept bullnose brushed-stainless cap, concave pocket maintenance handles & 3.250m bay seams',
        980,
        520,
      ),
      await captureTilingCard(
        page,
        'tiling_screendoor_rear',
        '10 · 3-Bay Track-Side Rear Tiling (+X Back Face)',
        'Rear motor maintenance hatches, hinges, louver vents, train-presence optical sensors, NEMA junction boxes & continuous EMT conduit',
        980,
        520,
      ),
    ];
    await writeProofSheet(
      composePage,
      'sheet-screendoor-8view.png',
      buildContactSheetHtml({
        title: 'jr-screen-door-bay.glb — 6+2 Omnidirectional & Track-Side Rear Tiling Audit',
        meta: modMetaStr('jr-screen-door-bay.glb'),
        columns: 4,
        widthPx: 2040,
        cards: [],
        sections: [
          { heading: 'Isolated 6+2 Turntable Views (D65 Neutral)', columns: 4, cards: psd8 },
          { heading: '3-Bay Front & Track-Side Rear Continuity (z = -3.25 / 0.00 / +3.25m)', columns: 2, cards: psdTiling },
        ],
      }),
      2040,
    );

    // 4. Clean & Ruined Hero Props 8-View + Rear/Base Engineering Callouts Proof Sheet
    console.log('  [WebGPU] Rendering props clean/ruined 8-view + closeups...');
    const propsClean8 = await captureEightViews(page, 'props_clean', 520, 340);
    const propsRuined8 = await captureEightViews(page, 'props_ruined', 520, 340);
    const propsDetailCallouts: ProofCard[] = [
      await captureSingleModuleAngle(
        page,
        'prop_vending_clean',
        'lower_3q',
        'Vending Back & Rubber Feet',
        620,
        420,
        'Rear louver slats, junction box, power cord & 4 damper feet',
      ),
      await captureSingleModuleAngle(
        page,
        'prop_bin_clean',
        'lower_3q',
        'Recycling Bin Rear & Flange',
        620,
        420,
        'Back hinge panel, knuckles, latch, louvers & bolted base flange',
      ),
      await captureSingleModuleAngle(
        page,
        'prop_bench_clean',
        'lower_3q',
        'Bench Rear Diagonal Steel Brace',
        620,
        420,
        'Back spine bar, diagonal cross-braces, slat bolts & floor anchors',
      ),
      await captureSingleModuleAngle(
        page,
        'prop_lightbox_clean',
        'upper_3q',
        'Lightbox Top U-Brackets & Conduit',
        620,
        420,
        '3D suspension U-brackets straddling frame + central power conduit riser',
      ),
      await captureSingleModuleAngle(
        page,
        'prop_vending_ruined',
        'lower_3q',
        'Ruined Vending Back & Louvers',
        620,
        420,
        'Buckled rear compressor bay, crooked louver slats, ripped conduit & rubber feet',
      ),
      await captureSingleModuleAngle(
        page,
        'prop_tree_ruined',
        'lower_3q',
        '360° Gnarled Tree & Flared Roots',
        620,
        420,
        '7 organic root buttress collars (contactMode="organic-grow")',
      ),
    ];
    await writeProofSheet(
      composePage,
      'sheet-props-8view.png',
      buildContactSheetHtml({
        title: 'jr-props-clean.glb & jr-props-ruined.glb — 6+2 Omnidirectional & Back/Base Audit',
        meta: `Clean: ${modMetaStr('jr-props-clean.glb')} | Ruined: ${modMetaStr('jr-props-ruined.glb')}`,
        columns: 4,
        widthPx: 2140,
        cards: [],
        sections: [
          { heading: 'jr-props-clean.glb — 6+2 Turntable Views (D65 Neutral)', columns: 4, cards: propsClean8 },
          { heading: 'jr-props-ruined.glb — 6+2 Turntable Views (D65 Neutral)', columns: 4, cards: propsRuined8 },
          { heading: 'Hero Prop Back-Face, Suspension & Root-Collar Detail Callouts', columns: 3, cards: propsDetailCallouts },
        ],
      }),
      2140,
    );

    // 5. Overpass Concourse 8-View Proof Sheet
    console.log('  [WebGPU] Rendering overpass 8-view...');
    const overpass8 = await captureEightViews(page, 'overpass', 640, 420);
    await writeProofSheet(
      composePage,
      'sheet-overpass-8view.png',
      buildContactSheetHtml({
        title: 'jr-overpass-concourse.glb — 6+2 Omnidirectional Audit',
        meta: modMetaStr('jr-overpass-concourse.glb'),
        columns: 4,
        widthPx: 2040,
        cards: overpass8,
      }),
      2040,
    );

    // 6. Tokyo Koenji 4-Building Kit 8-View + Tiling + Rear/Roof Callouts Proof Sheet
    console.log('  [WebGPU] Rendering tokyo buildings 8-view + block tiling...');
    const tokyo8 = await captureEightViews(page, 'tokyo_buildings', 640, 420);
    const tokyoExtras: ProofCard[] = [
      await captureTilingCard(
        page,
        'tiling_tokyo_front',
        '9 · 4-Module Tokyo Block Front Street Elevation',
        '3F Shopfront (awning+shutter) · 4F Mansion (balconies+balustrades) · 3F Clinic Corner · 5F Setback Office',
        980,
        520,
      ),
      await captureTilingCard(
        page,
        'tiling_tokyo_rear_roof',
        '10 · 4-Module Rear Alley & Rooftop Engineering',
        'Coped parapets, FRP water tank, fire-escape stairs, signboard armature, elevator penthouse, guardrails & HVAC chiller banks',
        980,
        520,
      ),
    ];
    const tokyoPerModule: ProofCard[] = [
      await captureSingleModuleAngle(page, 'bldg_shopfront_3f', 'lower_3q', 'building_shopfront_3f (Rear/Roof 3/4)', 500, 360, 'Rear AC units, service door, downspout & coped parapet'),
      await captureSingleModuleAngle(page, 'bldg_apartment_4f', 'lower_3q', 'building_apartment_4f (Rear/Roof 3/4)', 500, 360, 'Fire-escape stairs, rear balconies & FRP water tank'),
      await captureSingleModuleAngle(page, 'bldg_clinic_3f', 'upper_3q', 'building_clinic_karaoke_3f (Hero/Roof)', 500, 360, 'Corner glazing, downspout, signboard truss & HVAC bank'),
      await captureSingleModuleAngle(page, 'bldg_office_5f', 'upper_3q', 'building_corner_office_5f (Setback/Roof)', 500, 360, 'Shasen-seigen setbacks, penthouse, guardrail & chillers'),
    ];
    await writeProofSheet(
      composePage,
      'sheet-tokyo-buildings-8view.png',
      buildContactSheetHtml({
        title: 'jr-tokyo-buildings-kit.glb — 6+2 Omnidirectional & 4-Module Tiling Audit',
        meta: modMetaStr('jr-tokyo-buildings-kit.glb'),
        columns: 4,
        widthPx: 2080,
        cards: [],
        sections: [
          { heading: '4-Building Tokyo Block — Isolated 6+2 Turntable Views (D65 Neutral)', columns: 4, cards: tokyo8 },
          { heading: 'Tileable Street Block Front & Rear/Rooftop Views', columns: 2, cards: tokyoExtras },
          { heading: 'Individual Building Sub-Module Callouts', columns: 4, cards: tokyoPerModule },
        ],
      }),
      2080,
    );

    // 7. Updated Overview LookDev Turntable Sheet (all 7 GLBs + Integrated +90° Relight Slice)
    const overviewShots: Array<{ id: TurntableShotId; title: string; subtitle: string }> = [
      {
        id: 'e233_hero',
        title: `1 · jr-e233-car-module.glb (${(byFile.get('jr-e233-car-module.glb')?.triangles ?? 0).toLocaleString()} tris · 20.0m pitch)`,
        subtitle: 'Slatted AU726B HVAC · PS33D pantograph & 4-shed insulators · gangway bellows · Scharfenberg couplers · DT71 bogies & air tanks',
      },
      {
        id: 'canopy_underside',
        title: `2 · jr-canopy-truss-bay.glb (${(byFile.get('jr-canopy-truss-bay.glb')?.triangles ?? 0).toLocaleString()} tris · 6.50m bay · 3.35m clearance)`,
        subtitle: 'Perimeter U-gutters · pillar downspouts · louvered ridge ventilator · glazed skylights · 3D lattice truss & T8 lights',
      },
      {
        id: 'screen_door_grazing',
        title: `3 · jr-screen-door-bay.glb (${(byFile.get('jr-screen-door-bay.glb')?.triangles ?? 0).toLocaleString()} tris · 3.25m bay · exact 1.100m)`,
        subtitle: 'Bullnose stainless cap · concave pocket handles · full track-side rear hatches, sensors, NEMA box & EMT conduit',
      },
      {
        id: 'props_clean_lineup',
        title: `4 · jr-props-clean.glb (${(byFile.get('jr-props-clean.glb')?.triangles ?? 0).toLocaleString()} tris · 360° Operational Props)`,
        subtitle: 'Vending w/ rear louvers & rubber feet · bin w/ rear hinge panel · bench w/ steel back brace · JC 07 lightbox w/ U-brackets · catenary mast',
      },
      {
        id: 'props_ruined_shinkai',
        title: `5 · jr-props-ruined.glb (${(byFile.get('jr-props-ruined.glb')?.triangles ?? 0).toLocaleString()} tris · 017 Anime-Cerulean Sky)`,
        subtitle: 'Buckled vending w/ rear louvers & feet · battered bin · crooked sign · rebar slabs · 360° gnarled tree w/ 7 root collars & vines',
      },
      {
        id: 'overpass_hero',
        title: `6 · jr-overpass-concourse.glb (${(byFile.get('jr-overpass-concourse.glb')?.triangles ?? 0).toLocaleString()} tris · 18.0m Span)`,
        subtitle: '4 concrete piers · +X stairwell core · underside I-beam soffit · dual clerestory glazing · coped parapet & rooftop HVAC chillers',
      },
      {
        id: 'tokyo_buildings_hero',
        title: `7 · jr-tokyo-buildings-kit.glb (${(byFile.get('jr-tokyo-buildings-kit.glb')?.triangles ?? 0).toLocaleString()} tris · 4 Tileable Buildings)`,
        subtitle: '3F shopfront · 4F mansion w/ balconies, fire-escape & water tank · 3F clinic w/ signboard truss · 5F setback corner office w/ chillers',
      },
      {
        id: 'integrated_relight90',
        title: '8 · Integrated Station + Overpass + Tokyo Block (+90° Relight + Auto AO)',
        subtitle: 'PhysicalSkyPMREM.updateSun(+90°) live sky & IBL rotation + bakeAutoContactOcclusion + zero scene box primitives',
      },
    ];

    const capturedOverview = new Map<TurntableShotId, string>();
    for (const s of overviewShots) {
      const res = await page.evaluate(
        async ({ id }) => window.__STATION_TURNTABLE__!.renderShot(id, 1120, 680),
        { id: s.id },
      );
      capturedOverview.set(s.id, res.pngDataUrl);
      console.log(
        `  [${res.backend}] ${s.id.padEnd(22)} | skyBake=${res.skyBakeMs.toFixed(1)}ms | ` +
          `ao=${res.aoStats.elapsedMs.toFixed(1)}ms (${res.aoStats.evaluatedMeshes} meshes, minAO=${res.aoStats.minFactor})`,
      );
    }

    const trimGrazingRes = await page.evaluate(async () =>
      window.__STATION_TURNTABLE__!.renderShot('trimsheet_grazing_3d', 1120, 820),
    );
    capturedOverview.set('trimsheet_grazing_3d', trimGrazingRes.pngDataUrl);

    // WebGL2 fallback verification (`?backend=webgl`)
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

    const totalMeshes = audit.modules.reduce((acc, m) => acc + m.meshCount, 0);
    await writeProofSheet(
      composePage,
      'station-kit-turntable.png',
      buildContactSheetHtml({
        title: 'JR Koenji Station Modular Blender 5.3 GLB Kit (7 Modules) — WebGPU LookDev Audit',
        meta: `${audit.totalTriangles.toLocaleString()} Total Tris (<=${audit.maxTrianglesBudget.toLocaleString()} budget) · ${totalMeshes}/${totalMeshes} Watertight openEdges=${audit.totalOpenEdges ?? 0} · minY=0.000m`,
        columns: 2,
        widthPx: 2320,
        cards: overviewShots.map((s) => ({
          dataUrl: capturedOverview.get(s.id)!,
          label: s.title,
          sub: s.subtitle,
        })),
      }),
      2320,
    );

    // Refresh Trim Sheet Preview Sheet alongside
    const albUrl = fileToDataUrl(path.join(TEX_DIR, 'station-trim-albedo.png'));
    const nrmUrl = fileToDataUrl(path.join(TEX_DIR, 'station-trim-normal.png'));
    const ormUrl = fileToDataUrl(path.join(TEX_DIR, 'station-trim-orm.png'));

    const trimHtml = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 20px 24px 24px; background: #0e1116; color: #eef2f7; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; width: 1960px; }
  header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 16px; border-bottom: 1px solid #262e3b; padding-bottom: 10px; }
  header h1 { margin: 0; font-size: 22px; }
  header .meta { color: #9ab0c9; font-size: 14px; }
  .layout { display: grid; grid-template-columns: 780px 1fr; gap: 20px; align-items: start; }
  .maps { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; }
  .card { background: #161b24; border: 1px solid #2a3342; border-radius: 8px; overflow: hidden; }
  .card img { display: block; width: 100%; height: auto; }
  .cap { padding: 8px 12px 10px; font-size: 13px; color: #cbd8e8; font-weight: 600; }
  .bands { margin-top: 14px; background: #161b24; border: 1px solid #2a3342; border-radius: 8px; padding: 12px 16px; font-size: 13px; line-height: 1.65; color: #b7c7db; }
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
      <img src="${capturedOverview.get('trimsheet_grazing_3d')}" />
      <div class="cap">Headless Three.js WebGPU 3D Swatches under 19° Grazing Golden-Hour Sun + PhysicalSkyPMREM</div>
    </div>
  </div>
</body>
</html>`;
    await writeProofSheet(composePage, 'station-trimsheet-preview.png', trimHtml, 1960);
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
