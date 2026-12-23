import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type Plugin, type ViteDevServer } from 'vite';
import type { BrowserCapturePayload, CaptureRequest } from '../eval/static/lensBrowserHarness';
import { LENS_SELF_TEST_FIXTURES } from '../eval/static/lensFixtures';
import { evaluateClayHierarchyBuffers, evaluateLensBuffers } from '../eval/static/lensMetrics';
import {
  composeSideBySideStrip,
  decodePngRgba,
  encodePngRgba,
  type RgbaImage,
} from '../eval/static/pngCodec';
import { loadDatumFromDir, loadSceneForLaw, resolveSceneDirectory } from '../eval/static/sceneLoader';
import {
  isLensId,
  parseLensProfile,
  type DatumSpec,
  type LensId,
  type LensProfile,
  type LensReport,
} from '../eval/static/types';
import { evaluateSceneLaw } from './verify-law';

const CWD_ROOT = process.cwd();
const EVAL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

interface LensHarnessSession {
  readonly server: ViteDevServer;
  readonly baseUrl: string;
  readonly browser: Browser;
  readonly page: Page;
  readonly externalRequests: string[];
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
  close: () => Promise<void>;
}

function loadLensProfile(lensId: LensId): LensProfile {
  const lensPath = path.join(EVAL_ROOT, 'eval', 'lenses', `${lensId}.json`);
  if (!fs.existsSync(lensPath)) {
    throw new Error(`Missing lens profile: ${lensPath}`);
  }
  return parseLensProfile(JSON.parse(fs.readFileSync(lensPath, 'utf8')), lensPath);
}

function findSceneWorktreeRoot(sceneDir: string): string {
  let curr = path.resolve(sceneDir);
  while (true) {
    if (
      fs.existsSync(path.join(curr, 'package.json')) &&
      fs.existsSync(path.join(curr, 'src'))
    ) {
      return curr;
    }
    const parent = path.dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  return EVAL_ROOT;
}

function createCrossWorktreeAliasPlugin(sceneWorktreeRoot: string): Plugin {
  const sceneSrc = path.join(sceneWorktreeRoot, 'src');
  const evalSrc = path.join(EVAL_ROOT, 'src');
  const evalHarnessImporter = path.join(EVAL_ROOT, 'eval', 'static', 'lensBrowserHarness.ts');
  return {
    name: 'moyu-lens-alias-resolver',
    async resolveId(source, importer, options) {
      // Deduplicate `three` across external worktrees so `instanceof THREE.*` & WebGPU nodes share one runtime
      if (source === 'three' || source.startsWith('three/')) {
        return this.resolve(source, evalHarnessImporter, {
          ...options,
          skipSelf: true,
        });
      }
      if (!source.startsWith('@/')) return null;
      const sub = source.slice(2);
      if (sceneSrc !== evalSrc) {
        const fromScene = await this.resolve(path.join(sceneSrc, sub), importer, {
          ...options,
          skipSelf: true,
        });
        if (fromScene) return fromScene;
      }
      return this.resolve(path.join(evalSrc, sub), importer, {
        ...options,
        skipSelf: true,
      });
    },
  };
}

function base64ToUint8(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

/** Generate a readable pseudo-color visualization of integer ObjectIDs so `aov-object-id.png` is visually inspectable. */
function colorizeObjectIdBuffer(idRgba: Uint8Array, width: number, height: number): RgbaImage {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const id = (idRgba[o] << 16) | (idRgba[o + 1] << 8) | idRgba[o + 2];
    if (id === 0) {
      out[o] = 18;
      out[o + 1] = 22;
      out[o + 2] = 28;
      out[o + 3] = 255;
    } else {
      // Golden-ratio deterministic distinct palette
      out[o] = ((id * 157 + 47) % 210) + 45;
      out[o + 1] = ((id * 97 + 113) % 210) + 45;
      out[o + 2] = ((id * 223 + 179) % 210) + 45;
      out[o + 3] = 255;
    }
  }
  return { width, height, rgba: out };
}

async function startLensHarnessSession(
  backend: 'webgpu' | 'webgl',
  sceneWorktreeRoot = EVAL_ROOT,
): Promise<LensHarnessSession> {
  const allowDirs = Array.from(new Set([EVAL_ROOT, CWD_ROOT, sceneWorktreeRoot]));
  const server = await createServer({
    root: EVAL_ROOT,
    configFile: false,
    logLevel: 'error',
    plugins: [createCrossWorktreeAliasPlugin(sceneWorktreeRoot)],
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
      fs: {
        allow: allowDirs,
      },
    },
  });
  await server.listen();
  const addr = server.httpServer?.address();
  if (!addr || typeof addr === 'string') {
    await server.close();
    throw new Error('Failed to bind local Vite dev server for verify-lens');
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

  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  const externalRequests: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('request', (req) => {
    const url = req.url();
    if (
      !url.startsWith(baseUrl) &&
      !url.startsWith('data:') &&
      !url.startsWith('blob:')
    ) {
      externalRequests.push(url);
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err instanceof Error ? err.message : String(err));
  });

  const harnessUrl = `${baseUrl}/eval/static/lens-harness.html?backend=${backend}`;
  await page.goto(harnessUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(
    () => Boolean((window as unknown as { __LENS_HARNESS__?: { ready?: boolean } }).__LENS_HARNESS__?.ready),
    { timeout: 30000 },
  );

  return {
    server,
    baseUrl,
    browser,
    page,
    externalRequests,
    consoleErrors,
    pageErrors,
    close: async () => {
      await browser.close();
      await server.close();
    },
  };
}

async function runCaptureAndEvaluate(params: {
  session: LensHarnessSession;
  req: CaptureRequest;
  sceneId: string;
  profile: LensProfile;
  outDir: string | null;
  refImageOverride?: RgbaImage | null;
}): Promise<{ report: LensReport; beautyImg: RgbaImage; usedRenderBeautyHook: boolean }> {
  const t0 = performance.now();
  const { session, req, sceneId, profile, outDir } = params;
  session.consoleErrors.length = 0;
  session.pageErrors.length = 0;

  const payload = await session.page.evaluate(async (r: CaptureRequest) => {
    const api = window.__LENS_HARNESS__;
    if (!api) throw new Error('Lens browser harness not initialized');
    return api.captureTarget(r);
  }, req);

  const finalized = finalizePayload({
    payload,
    session,
    sceneId,
    profile,
    outDir,
    refImageOverride: params.refImageOverride ?? null,
    t0,
  });
  return { ...finalized, usedRenderBeautyHook: payload.usedRenderBeautyHook };
}

function finalizePayload(params: {
  payload: BrowserCapturePayload;
  session: LensHarnessSession;
  sceneId: string;
  profile: LensProfile;
  outDir: string | null;
  refImageOverride: RgbaImage | null;
  t0: number;
}): { report: LensReport; beautyImg: RgbaImage } {
  const { payload, session, sceneId, profile, outDir, refImageOverride, t0 } = params;
  const { width, height } = payload;

  const objectIdRgba = base64ToUint8(payload.objectIdB64);
  const worldNormalRgba = base64ToUint8(payload.worldNormalB64);
  const linearDepthRgba = base64ToUint8(payload.linearDepthB64);
  const clayRgba = base64ToUint8(payload.clayB64);
  const clayImg: RgbaImage = { width, height, rgba: clayRgba };

  if (payload.clayHierarchyB64) {
    const clayHierRgba = base64ToUint8(payload.clayHierarchyB64);
    const clayHierImg: RgbaImage = { width, height, rgba: clayHierRgba };
    const evalRes = evaluateClayHierarchyBuffers({
      registered: payload.registered,
      width,
      height,
      near: payload.near,
      far: payload.far,
      heroCamera: payload.heroCamera,
      objectIdRgba,
      worldNormalRgba,
      linearDepthRgba,
      clayHierarchyRgba: clayHierRgba,
      profile,
    });

    const faults = [...evalRes.faults];
    if (session.externalRequests.length > 0) {
      faults.push({
        stage: 'LENS',
        rule: 'EXTERNAL_NETWORK_REQUEST',
        status: 'FAIL',
        mesh: '<runtime>',
        measured: session.externalRequests.length,
        expectedBand: [0, 0],
        physicalCause: `Scene triggered ${session.externalRequests.length} external network request(s): ${session.externalRequests[0]}`,
        owner: 'LIGHT',
      });
    }
    if (session.consoleErrors.length > 0 || session.pageErrors.length > 0) {
      faults.push({
        stage: 'LENS',
        rule: 'RUNTIME_CONSOLE_ERROR',
        status: 'FAIL',
        mesh: '<runtime>',
        measured: session.consoleErrors.length + session.pageErrors.length,
        expectedBand: [0, 0],
        physicalCause: `Runtime console/page error: ${session.consoleErrors[0] ?? session.pageErrors[0]}`,
        owner: 'MATERIAL',
      });
    }

    const status: 'PASS' | 'FAIL' = faults.length === 0 ? 'PASS' : 'FAIL';
    let strips: LensReport['strips'];
    let aovs: LensReport['aovs'];
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      const aovDir = path.join(outDir, 'aovs');
      fs.mkdirSync(aovDir, { recursive: true });
      const clayHierAov = path.join(aovDir, 'clay-hierarchy.png');
      fs.writeFileSync(clayHierAov, encodePngRgba(clayHierImg));
      const stripHierPath = path.join(outDir, 'strip-clay-hierarchy.png');
      fs.writeFileSync(
        stripHierPath,
        composeSideBySideStrip({
          left: refImageOverride ?? clayImg,
          right: clayHierImg,
          leftTitle: refImageOverride
            ? `REFERENCE FRAME (${sceneId})`
            : `HERO CLAY + CREASE EDGES (${width}X${height})`,
          rightTitle: `CLAY HIERARCHY #808080 (${profile.lensId.toUpperCase()} / ${payload.backend})`,
          statusBadge: status,
        }),
      );
      strips = { clayHierarchy: path.relative(CWD_ROOT, stripHierPath) };
      aovs = { clayHierarchy: path.relative(CWD_ROOT, clayHierAov) };
    }

    const report: LensReport = {
      sceneId,
      lens: profile.lensId,
      backend: payload.backend,
      stage: 'LENS',
      mode: 'clay-hierarchy',
      status,
      durationMs: Math.round((performance.now() - t0) * 10) / 10,
      coverage: {
        totalMeshes: payload.registered.length,
        checkedMeshes: evalRes.objects.length,
      },
      unknownObjectIdPixels: evalRes.unknownObjectIdPixels,
      strips,
      aovs,
      depthPlaneHierarchy: evalRes.depthPlaneHierarchy,
      cavityOcclusion: evalRes.cavityOcclusion,
      objects: evalRes.objects,
      faults,
    };
    if (outDir) {
      fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    }
    return { report, beautyImg: clayHierImg };
  }

  const albedoRgba = base64ToUint8(payload.albedoB64);
  const roughMetalRgba = base64ToUint8(payload.roughMetalB64);
  const beautyRgba = base64ToUint8(payload.beautyB64);
  const relight90Rgba = base64ToUint8(payload.relight90B64);
  const oblique45Rgba = base64ToUint8(payload.oblique45B64);
  const orthoTopRgba = base64ToUint8(payload.orthoTopB64);

  const evalRes = evaluateLensBuffers({
    registered: payload.registered,
    buffers: {
      width,
      height,
      near: payload.near,
      far: payload.far,
      sunDir0: payload.sunDir0,
      sunDir90: payload.sunDir90,
      heroCamera: payload.heroCamera,
      objectIdRgba,
      albedoRgba,
      roughMetalRgba,
      worldNormalRgba,
      linearDepthRgba,
      beautyRgba,
      relight90Rgba,
    },
    profile,
  });

  const faults = [...evalRes.faults];
  if (session.externalRequests.length > 0) {
    faults.push({
      stage: 'LENS',
      rule: 'EXTERNAL_NETWORK_REQUEST',
      status: 'FAIL',
      mesh: '<runtime>',
      measured: session.externalRequests.length,
      expectedBand: [0, 0],
      physicalCause: `Scene triggered ${session.externalRequests.length} external network request(s): ${session.externalRequests[0]}`,
      owner: 'LIGHT',
    });
  }
  if (session.consoleErrors.length > 0 || session.pageErrors.length > 0) {
    faults.push({
      stage: 'LENS',
      rule: 'RUNTIME_CONSOLE_ERROR',
      status: 'FAIL',
      mesh: '<runtime>',
      measured: session.consoleErrors.length + session.pageErrors.length,
      expectedBand: [0, 0],
      physicalCause: `Runtime console/page error: ${session.consoleErrors[0] ?? session.pageErrors[0]}`,
      owner: 'MATERIAL',
    });
  }

  const status: 'PASS' | 'FAIL' = faults.length === 0 ? 'PASS' : 'FAIL';
  const beautyImg: RgbaImage = { width, height, rgba: beautyRgba };
  const relightImg: RgbaImage = { width, height, rgba: relight90Rgba };
  const obliqueImg: RgbaImage = { width, height, rgba: oblique45Rgba };
  const orthoImg: RgbaImage = { width, height, rgba: orthoTopRgba };

  let strips: LensReport['strips'];
  let aovs: LensReport['aovs'];

  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const aovDir = path.join(outDir, 'aovs');
    fs.mkdirSync(aovDir, { recursive: true });

    const aovFiles: Record<string, string> = {
      objectId: path.join(aovDir, 'object-id.png'),
      albedo: path.join(aovDir, 'albedo.png'),
      roughnessMetalness: path.join(aovDir, 'roughness-metalness.png'),
      worldNormal: path.join(aovDir, 'world-normal.png'),
      linearDepth: path.join(aovDir, 'linear-depth.png'),
      clay: path.join(aovDir, 'clay.png'),
      beauty: path.join(aovDir, 'beauty.png'),
      relight90: path.join(aovDir, 'relight-90.png'),
      oblique45: path.join(aovDir, 'oblique-45.png'),
      orthoTop: path.join(aovDir, 'ortho-top.png'),
    };

    fs.writeFileSync(aovFiles.objectId, encodePngRgba(colorizeObjectIdBuffer(objectIdRgba, width, height)));
    fs.writeFileSync(aovFiles.albedo, encodePngRgba({ width, height, rgba: albedoRgba }));
    fs.writeFileSync(aovFiles.roughnessMetalness, encodePngRgba({ width, height, rgba: roughMetalRgba }));
    fs.writeFileSync(aovFiles.worldNormal, encodePngRgba({ width, height, rgba: worldNormalRgba }));
    fs.writeFileSync(aovFiles.linearDepth, encodePngRgba({ width, height, rgba: linearDepthRgba }));
    fs.writeFileSync(aovFiles.clay, encodePngRgba(clayImg));
    fs.writeFileSync(aovFiles.beauty, encodePngRgba(beautyImg));
    fs.writeFileSync(aovFiles.relight90, encodePngRgba(relightImg));
    fs.writeFileSync(aovFiles.oblique45, encodePngRgba(obliqueImg));
    fs.writeFileSync(aovFiles.orthoTop, encodePngRgba(orthoImg));

    const refImg = refImageOverride ?? beautyImg;
    const stripClayPath = path.join(outDir, 'strip-clay.png');
    const stripBeautyPath = path.join(outDir, 'strip-beauty.png');
    const stripHonestyPath = path.join(outDir, 'strip-honesty.png');

    fs.writeFileSync(
      stripClayPath,
      composeSideBySideStrip({
        left: refImg,
        right: clayImg,
        leftTitle: `REFERENCE FRAME (${sceneId})`,
        rightTitle: `HERO CLAY + CREASE EDGES (${width}X${height})`,
        statusBadge: status,
      }),
    );
    fs.writeFileSync(
      stripBeautyPath,
      composeSideBySideStrip({
        left: refImg,
        right: beautyImg,
        leftTitle: `REFERENCE FRAME (${sceneId})`,
        rightTitle: `HERO BEAUTY (${profile.lensId.toUpperCase()} / ${payload.backend})`,
        statusBadge: status,
      }),
    );
    fs.writeFileSync(
      stripHonestyPath,
      composeSideBySideStrip({
        left: relightImg,
        right: obliqueImg,
        leftTitle: `HERO RELIGHT (+90 DEG SUN AZIMUTH)`,
        rightTitle: `OBLIQUE_45 FULL OVERVIEW (${width}X${height})`,
        statusBadge: status,
      }),
    );

    strips = {
      clay: path.relative(CWD_ROOT, stripClayPath),
      beauty: path.relative(CWD_ROOT, stripBeautyPath),
      honesty: path.relative(CWD_ROOT, stripHonestyPath),
    };
    const relAovs: Record<string, string> = {};
    for (const [k, abs] of Object.entries(aovFiles)) {
      relAovs[k] = path.relative(CWD_ROOT, abs);
    }
    aovs = relAovs;
  }

  const durationMs = Math.round((performance.now() - t0) * 10) / 10;
  const totalMeshes = payload.registered.length;

  const report: LensReport = {
    sceneId,
    lens: profile.lensId,
    backend: payload.backend,
    stage: 'LENS',
    mode: 'full',
    status,
    durationMs,
    coverage: {
      totalMeshes,
      checkedMeshes: evalRes.objects.length,
    },
    unknownObjectIdPixels: evalRes.unknownObjectIdPixels,
    strips,
    aovs,
    depthPlaneHierarchy: evalRes.depthPlaneHierarchy,
    cavityOcclusion: evalRes.cavityOcclusion,
    instanceFamilies: evalRes.instanceFamilies,
    objects: evalRes.objects,
    faults,
  };

  if (outDir) {
    fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  return { report, beautyImg };
}

async function runLensSelfTest(backend: 'webgpu' | 'webgl', outBaseDir: string): Promise<void> {
  const t0 = performance.now();
  const lines: string[] = [];
  let allOk = true;

  // 0. Verify lexicographical short-circuit (Law FAIL -> Lens BLOCKED_BY_LAW without opening browser!)
  const { buildLawSelfTestFixtures } = await import('../eval/static/lawFixtures');
  const brokenPaperFixture = buildLawSelfTestFixtures().find((f) => f.id === 'neg_paper_thin_wall')!;
  const lawCheck = evaluateSceneLaw(brokenPaperFixture.build(), brokenPaperFixture.datum);
  const shortCircuitOk = lawCheck.status === 'FAIL' && lawCheck.faults.some((f) => f.rule === 'SOLID_MIN_THICKNESS');
  if (!shortCircuitOk) allOk = false;
  lines.push(
    `  [${shortCircuitOk ? 'PASS' : 'FAIL'}] lexicographical_short_circuit: Law FAIL (${lawCheck.faults[0]?.rule}) blocks Lens before browser launch`,
  );

  // 1. Run Law first on the underlying station bay geometry!
  const positiveStation = buildLawSelfTestFixtures()[0];
  const baseLawReport = evaluateSceneLaw(positiveStation.build(), positiveStation.datum);
  if (baseLawReport.status !== 'PASS') {
    throw new Error(`Base station bay failed Law unexpectedly: ${JSON.stringify(baseLawReport.faults)}`);
  }

  const session = await startLensHarnessSession(backend, EVAL_ROOT);
  const baselineRefByLens = new Map<LensId, RgbaImage>();

  try {
    for (const fx of LENS_SELF_TEST_FIXTURES) {
      const profile = loadLensProfile(fx.lens);
      const shouldWriteOut =
        fx.id === 'pos_photoreal_station' ||
        fx.id === 'pos_anime_station' ||
        fx.id === 'neg_anti_cab_plastic_floor' ||
        fx.id === 'pos_v5_clay_hierarchy_depth_planes';
      const fxOutDir = shouldWriteOut ? path.join(outBaseDir, fx.id) : null;

      const { report, beautyImg, usedRenderBeautyHook } = await runCaptureAndEvaluate({
        session,
        req: {
          kind: 'fixture',
          fixtureId: fx.id,
          width: 1280,
          height: 720,
          clayHierarchy: fx.clayHierarchy,
        },
        sceneId: fx.id,
        profile,
        outDir: fxOutDir,
        refImageOverride: fx.clayHierarchy ? null : (baselineRefByLens.get(fx.lens) ?? null),
      });

      if (fx.expectPass && !fx.clayHierarchy && !baselineRefByLens.has(fx.lens)) {
        baselineRefByLens.set(fx.lens, beautyImg);
      }

      const coverageOk =
        report.coverage.totalMeshes > 0 &&
        report.coverage.checkedMeshes === report.coverage.totalMeshes &&
        report.unknownObjectIdPixels === 0;
      const hookOk = !fx.expectRenderBeautyHook || usedRenderBeautyHook;

      if (fx.expectPass) {
        const ok = report.status === 'PASS' && report.faults.length === 0 && coverageOk && hookOk;
        if (!ok) allOk = false;
        const evalCount = report.objects.filter((o) => o.evaluatedOptics).length;
        lines.push(
          `  [${ok ? 'PASS' : 'FAIL'}] ${fx.id} (${fx.lens} / ${report.backend}): status=${report.status}, coverage=${report.coverage.checkedMeshes}/${report.coverage.totalMeshes}, opticsChecked=${evalCount}, postHook=${usedRenderBeautyHook}, bleedPx=${report.unknownObjectIdPixels} (${report.durationMs}ms)`,
        );
        if (!ok) {
          if (!hookOk) {
            lines.push(`      expected renderBeauty AdaptivePostStack hook to run, got usedRenderBeautyHook=${usedRenderBeautyHook}`);
          }
          for (const f of report.faults) {
            lines.push(`      unexpected fault: [${f.rule}] mesh="${f.mesh}" owner=${f.owner}: ${f.physicalCause}`);
          }
        }
      } else {
        const expected = fx.expectedRules ?? [];
        const allExpectedCaught = expected.every((exp) =>
          report.faults.some(
            (f) => f.rule === exp.rule && f.mesh === exp.mesh && f.owner === exp.owner,
          ),
        );
        const ok = report.status === 'FAIL' && coverageOk && allExpectedCaught;
        if (!ok) allOk = false;
        const summaryTags = expected.map((e) => `${e.rule}@${e.mesh}(${e.owner})`).join(', ');
        lines.push(
          `  [${ok ? 'PASS' : 'FAIL'}] ${fx.id} (${fx.lens} / ${report.backend}): caught [${summaryTags}], bleedPx=${report.unknownObjectIdPixels} (${report.durationMs}ms)`,
        );
        if (!ok) {
          lines.push(`      actual faults: ${JSON.stringify(report.faults)}`);
        }
      }
    }
  } finally {
    await session.close();
  }

  const totalMs = Math.round(performance.now() - t0);
  console.log(`Lens Calibration Self-Test (${LENS_SELF_TEST_FIXTURES.length + 1} checks in ${totalMs}ms):`);
  for (const line of lines) console.log(line);
  console.log(`  [strips] ${path.relative(CWD_ROOT, outBaseDir)}/{pos_photoreal_station,pos_anime_station,neg_anti_cab_plastic_floor}/strip-{clay,beauty,honesty}.png`);

  if (!allOk) {
    process.exit(1);
  }
  console.log('PASS: verify-lens self-test 100% per-ObjectID true-positive / true-negative separation.');
}

function toBrowserUrl(absPath: string): string {
  const relToEval = path.relative(EVAL_ROOT, absPath);
  if (!relToEval.startsWith('..') && !path.isAbsolute(relToEval)) {
    return `/${relToEval.split(path.sep).join('/')}`;
  }
  return `/@fs${absPath.split(path.sep).join('/')}`;
}

function resolveSceneBrowserSource(sceneDir: string, datum: DatumSpec): {
  moduleUrl?: string;
  glbUrl?: string;
} {
  const modCandidates = [
    ...(datum.sceneModule ? [datum.sceneModule] : []),
    'lens-scene.ts',
    'scene.ts',
    'whitebox.ts',
    'layout.ts',
  ];
  for (const rel of modCandidates) {
    const abs = path.resolve(sceneDir, rel);
    if (fs.existsSync(abs)) {
      return { moduleUrl: toBrowserUrl(abs) };
    }
  }

  const glbCandidates = [...(datum.sceneGlb ? [datum.sceneGlb] : []), 'scene.glb', 'model.glb'];
  for (const rel of glbCandidates) {
    const abs = path.resolve(sceneDir, rel);
    if (fs.existsSync(abs)) {
      return { glbUrl: toBrowserUrl(abs) };
    }
  }

  throw new Error(
    `${sceneDir}: no 3D scene module (lens-scene.ts / scene.ts) or .glb (scene.glb) found to render.`,
  );
}

function printHelp(): void {
  console.log(`Usage:
  npx tsx scripts/verify-lens.ts --scene <scene-id-or-dir> [--lens <photoreal|anime>] [--clay-hierarchy] [--out-dir <dir>] [--backend <webgpu|webgl>] [--skip-law]
  npx tsx scripts/verify-lens.ts --self-test [--backend <webgpu|webgl>] [--out-dir <dir>]
`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    return;
  }

  const backendIdx = argv.indexOf('--backend');
  const backendRaw = backendIdx >= 0 && argv[backendIdx + 1] ? argv[backendIdx + 1].toLowerCase() : 'webgpu';
  const backend: 'webgpu' | 'webgl' = backendRaw === 'webgl' || backendRaw === 'webgl2' ? 'webgl' : 'webgpu';

  const outIdx = argv.indexOf('--out-dir');
  const outDirArg = outIdx >= 0 && argv[outIdx + 1] ? path.resolve(CWD_ROOT, argv[outIdx + 1]) : null;

  if (argv.includes('--self-test')) {
    const selfOutDir = outDirArg ?? path.join(EVAL_ROOT, 'renders', 'static-eval-selftest');
    await runLensSelfTest(backend, selfOutDir);
    return;
  }

  const sceneIdx = argv.indexOf('--scene');
  if (sceneIdx < 0 || !argv[sceneIdx + 1]) {
    console.error('ERROR: Missing --scene <scene-id-or-dir> or --self-test.');
    printHelp();
    process.exit(1);
  }
  const sceneArg = argv[sceneIdx + 1];
  const sceneDir = resolveSceneDirectory(CWD_ROOT, sceneArg);
  const sceneWorktreeRoot = findSceneWorktreeRoot(sceneDir);
  const datum = loadDatumFromDir(sceneDir);

  const lensIdx = argv.indexOf('--lens');
  const lensRaw = lensIdx >= 0 && argv[lensIdx + 1] ? argv[lensIdx + 1] : datum.lens;
  if (!isLensId(lensRaw)) {
    throw new Error(`Invalid --lens "${String(lensRaw)}". Expected "photoreal" or "anime".`);
  }
  const profile = loadLensProfile(lensRaw);
  const clayHierarchy = argv.includes('--clay-hierarchy');
  const outDir = outDirArg ?? path.join(EVAL_ROOT, 'renders', 'static-eval', datum.sceneId);

  // Lexicographical Short-Circuit: Run Law first unless --skip-law is explicitly set!
  if (!argv.includes('--skip-law')) {
    const lawLoaded = await loadSceneForLaw(CWD_ROOT, sceneArg);
    const lawReport = evaluateSceneLaw(lawLoaded.root, lawLoaded.datum, {
      sceneDir: lawLoaded.sceneDir,
    });
    if (lawReport.status !== 'PASS') {
      const blockedReport: LensReport = {
        sceneId: datum.sceneId,
        lens: profile.lensId,
        backend: backend === 'webgl' ? 'WebGL2' : 'WebGPU',
        stage: 'LENS',
        status: 'BLOCKED_BY_LAW',
        durationMs: lawReport.durationMs,
        coverage: lawReport.coverage,
        unknownObjectIdPixels: 0,
        objects: [],
        faults: lawReport.faults,
      };
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(blockedReport, null, 2)}\n`, 'utf8');
      console.error(
        `[LENS] ${datum.sceneId}: BLOCKED_BY_LAW (${lawReport.faults.length} Law fault(s) — short-circuiting before Lens browser pass):`,
      );
      for (const f of lawReport.faults) {
        console.error(`  - [LAW:${f.rule}] mesh="${f.mesh}" owner=${f.owner}: ${f.physicalCause}`);
      }
      process.exit(1);
    }
  }

  let refImage: RgbaImage | null = null;
  const heroRefAbs = path.resolve(sceneDir, datum.heroReference);
  if (fs.existsSync(heroRefAbs)) {
    refImage = decodePngRgba(fs.readFileSync(heroRefAbs));
  }

  const src = resolveSceneBrowserSource(sceneDir, datum);
  const session = await startLensHarnessSession(backend, sceneWorktreeRoot);
  try {
    const { report, usedRenderBeautyHook } = await runCaptureAndEvaluate({
      session,
      req: {
        kind: 'scene',
        moduleUrl: src.moduleUrl,
        glbUrl: src.glbUrl,
        datum,
        width: 1280,
        height: 720,
        clayHierarchy,
      },
      sceneId: datum.sceneId,
      profile,
      outDir,
      refImageOverride: refImage,
    });

    const modeTag = report.mode === 'clay-hierarchy' ? ' / clay-hierarchy' : '';
    console.log(
      `[LENS] ${report.sceneId} (${report.lens} / ${report.backend}${modeTag}): ${report.status} | ` +
        `coverage=${report.coverage.checkedMeshes}/${report.coverage.totalMeshes} | ` +
        `postHook=${usedRenderBeautyHook} | bleedPx=${report.unknownObjectIdPixels} | ${report.durationMs}ms`,
    );
    if (report.depthPlaneHierarchy) {
      const dp = report.depthPlaneHierarchy;
      console.log(
        `  depthPlane: evaluated=${dp.evaluated} bands=${dp.activeBandCount} spread=${dp.bandLumaSpread} contrastDecay=${dp.contrastDecayRatio} pass=${dp.pass}`,
      );
    }
    if (report.cavityOcclusion) {
      const cav = report.cavityOcclusion;
      console.log(
        `  cavity: evaluated=${cav.evaluated} ratio=${cav.ceilingToFacadeRatio} (ceil=${cav.ceilingMedianLuma}@${cav.ceilingSharePct}%, fac=${cav.facadeMedianLuma}@${cav.facadeSharePct}%, dom=${cav.dominantCeilingMesh ?? 'none'}) pass=${cav.pass}`,
      );
    }
    if (report.mode !== 'clay-hierarchy') {
      const detailObjs = report.objects.filter((o) => o.metrics?.detailHfRms !== undefined);
      if (detailObjs.length > 0) {
        const minHf = Math.min(...detailObjs.map((o) => o.metrics!.detailHfRms!));
        const maxAc = Math.max(...detailObjs.map((o) => o.metrics!.periodicAutocorrPeak!));
        console.log(
          `  detailSpectrum: checked=${detailObjs.length} minHfRms=${minHf} maxPeriodicPeak=${maxAc}`,
        );
      }
    }
    if (report.strips) {
      const list = [
        report.strips.clay,
        report.strips.beauty,
        report.strips.honesty,
        report.strips.clayHierarchy,
      ].filter(Boolean);
      console.log(`  strips: ${list.join(', ')}`);
    }
    for (const f of report.faults) {
      console.error(`  - [${f.rule}] mesh="${f.mesh}" (${f.screenSharePct ?? 0}%) owner=${f.owner}: ${f.physicalCause}`);
    }
    if (report.status !== 'PASS') process.exit(1);
  } finally {
    await session.close();
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((err) => {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
