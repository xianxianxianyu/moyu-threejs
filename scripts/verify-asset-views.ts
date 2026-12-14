import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type Plugin, type ViteDevServer } from 'vite';
import type { AssetCaptureRequest } from '../eval/static/assetBrowserHarness';
import {
  ASSET_SELF_TEST_FIXTURES,
  evaluateAssetViewReport,
  type AssetSeamCapturedBuffers,
  type AssetVerificationTier,
  type AssetViewCapturedBuffers,
  type AssetViewReport,
  type TileAxis,
} from '../eval/static/assetRig';
import { composeContactSheetGrid } from '../eval/static/pngCodec';

const CWD_ROOT = process.cwd();
const EVAL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

interface AssetHarnessSession {
  readonly server: ViteDevServer;
  readonly browser: Browser;
  readonly page: Page;
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
  close: () => Promise<void>;
}

function base64ToUint8(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function findWorktreeRoot(targetPath: string): string {
  let curr = path.resolve(path.dirname(targetPath));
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

function createAliasPlugin(assetWorktreeRoot: string): Plugin {
  const assetSrc = path.join(assetWorktreeRoot, 'src');
  const evalSrc = path.join(EVAL_ROOT, 'src');
  const evalHarnessImporter = path.join(EVAL_ROOT, 'eval', 'static', 'assetBrowserHarness.ts');
  return {
    name: 'moyu-asset-alias-resolver',
    async resolveId(source, importer, options) {
      if (source === 'three' || source.startsWith('three/')) {
        return this.resolve(source, evalHarnessImporter, {
          ...options,
          skipSelf: true,
        });
      }
      if (!source.startsWith('@/')) return null;
      const sub = source.slice(2);
      if (assetSrc !== evalSrc) {
        const fromAsset = await this.resolve(path.join(assetSrc, sub), importer, {
          ...options,
          skipSelf: true,
        });
        if (fromAsset) return fromAsset;
      }
      return this.resolve(path.join(evalSrc, sub), importer, {
        ...options,
        skipSelf: true,
      });
    },
  };
}

function toBrowserUrl(absPath: string): string {
  const relToEval = path.relative(EVAL_ROOT, absPath);
  if (!relToEval.startsWith('..') && !path.isAbsolute(relToEval)) {
    return `/${relToEval.split(path.sep).join('/')}`;
  }
  return `/@fs${absPath.split(path.sep).join('/')}`;
}

async function startAssetHarnessSession(
  backend: 'webgpu' | 'webgl',
  assetWorktreeRoot = EVAL_ROOT,
): Promise<AssetHarnessSession> {
  const allowDirs = Array.from(new Set([EVAL_ROOT, CWD_ROOT, assetWorktreeRoot]));
  const server = await createServer({
    root: EVAL_ROOT,
    configFile: false,
    logLevel: 'error',
    plugins: [createAliasPlugin(assetWorktreeRoot)],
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
    throw new Error('Failed to bind Vite dev server for verify-asset-views');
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
    viewport: { width: 512, height: 384 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err instanceof Error ? err.message : String(err));
  });

  const harnessUrl = `${baseUrl}/eval/static/asset-harness.html?backend=${backend}`;
  await page.goto(harnessUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(
    () =>
      Boolean(
        (window as unknown as { __ASSET_HARNESS__?: { ready?: boolean } }).__ASSET_HARNESS__?.ready,
      ),
    { timeout: 30000 },
  );

  return {
    server,
    browser,
    page,
    consoleErrors,
    pageErrors,
    close: async () => {
      await browser.close();
      await server.close();
    },
  };
}

async function runAssetEvaluation(params: {
  session: AssetHarnessSession;
  req: AssetCaptureRequest;
  assetId: string;
  outDir: string | null;
}): Promise<AssetViewReport> {
  const t0 = performance.now();
  const { session, req, assetId, outDir } = params;
  session.consoleErrors.length = 0;
  session.pageErrors.length = 0;

  const payload = await session.page.evaluate(async (r: AssetCaptureRequest) => {
    const api = window.__ASSET_HARNESS__;
    if (!api) throw new Error('Asset browser harness not initialized');
    return api.captureAssetViews(r);
  }, req);

  const decodedViews: AssetViewCapturedBuffers[] = payload.views.map((v) => ({
    viewId: v.viewId,
    label: v.label,
    width: v.width,
    height: v.height,
    near: v.near,
    far: v.far,
    objectMaskRgba: base64ToUint8(v.objectMaskB64),
    albedoRgba: base64ToUint8(v.albedoB64),
    roughMetalRgba: base64ToUint8(v.roughMetalB64),
    worldNormalRgba: base64ToUint8(v.worldNormalB64),
    linearDepthRgba: base64ToUint8(v.linearDepthB64),
    clayRgba: base64ToUint8(v.clayB64),
    beautyRgba: base64ToUint8(v.beautyB64),
  }));

  const decodedSeam: AssetSeamCapturedBuffers | null = payload.seamBuffers
    ? {
        width: payload.seamBuffers.width,
        height: payload.seamBuffers.height,
        mmPerPx: payload.seamBuffers.mmPerPx,
        near: payload.seamBuffers.near,
        far: payload.seamBuffers.far,
        objectIdRgba: base64ToUint8(payload.seamBuffers.objectIdB64),
        linearDepthRgba: base64ToUint8(payload.seamBuffers.linearDepthB64),
      }
    : null;

  const durationMs = Math.round((performance.now() - t0) * 10) / 10;
  let report = evaluateAssetViewReport({
    assetId,
    tier: req.tier,
    backend: payload.backend,
    boundingDimsM: payload.boundingDimsM,
    pitchM: payload.pitchM,
    tileAxis: payload.tileAxis,
    views: decodedViews,
    seamBuffers: decodedSeam,
    durationMs,
  });

  if (session.consoleErrors.length > 0 || session.pageErrors.length > 0) {
    report = {
      ...report,
      status: 'FAIL',
      faults: [
        ...report.faults,
        {
          stage: 'LENS',
          rule: 'RUNTIME_CONSOLE_ERROR',
          status: 'FAIL',
          mesh: assetId,
          measured: session.consoleErrors.length + session.pageErrors.length,
          expectedBand: [0, 0],
          physicalCause: `Asset runtime console/page error: ${session.consoleErrors[0] ?? session.pageErrors[0]}`,
          owner: 'MATERIAL',
        },
      ],
    };
  }

  const cols = req.tier === 'tier1' ? 4 : 2;
  const rows = 2;
  const clayPng = composeContactSheetGrid({
    panels: decodedViews.map((v) => ({
      image: { width: v.width, height: v.height, rgba: v.clayRgba },
      title: v.label,
    })),
    cols,
    rows,
    headerTitle: `${assetId} - ${req.tier === 'tier1' ? '6+2 CLAY+CREASE' : '4-VIEW + 3-BAY CLAY'}`,
    statusBadge: report.status,
  });
  const materialPng = composeContactSheetGrid({
    panels: decodedViews.map((v) => ({
      image: { width: v.width, height: v.height, rgba: v.beautyRgba },
      title: v.label,
    })),
    cols,
    rows,
    headerTitle: `${assetId} - D65 PHYSICAL LOOKDEV (${payload.backend})`,
    statusBadge: report.status,
  });

  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const clayPath = path.join(outDir, `${assetId}-${req.tier}-clay.png`);
    const matPath = path.join(outDir, `${assetId}-${req.tier}-d65.png`);
    fs.writeFileSync(clayPath, clayPng);
    fs.writeFileSync(matPath, materialPng);
    report = {
      ...report,
      contactSheets: {
        clay: path.relative(CWD_ROOT, clayPath),
        material: path.relative(CWD_ROOT, matPath),
      },
    };
    fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  } else if (clayPng.byteLength < 1024 || materialPng.byteLength < 1024) {
    throw new Error('Contact sheet PNG generation returned unexpectedly small buffer');
  }

  return report;
}

async function runAssetSelfTests(backend: 'webgpu' | 'webgl', outDirArg: string | null): Promise<void> {
  const t0 = performance.now();
  const lines: string[] = [];
  let allOk = true;

  const session = await startAssetHarnessSession(backend, EVAL_ROOT);
  try {
    for (const fx of ASSET_SELF_TEST_FIXTURES) {
      const fxOutDir = outDirArg ? path.join(outDirArg, fx.id) : null;
      const report = await runAssetEvaluation({
        session,
        req: {
          kind: 'fixture',
          fixtureId: fx.id,
          tier: fx.tier,
          pitchM: fx.pitchM,
          tileAxis: fx.tileAxis,
          width: 480,
          height: 360,
        },
        assetId: fx.id,
        outDir: fxOutDir,
      });

      if (fx.expectPass) {
        const ok = report.status === 'PASS' && report.faults.length === 0;
        if (!ok) allOk = false;
        const seamInfo = report.seamAudit
          ? `, seamGapMax=${report.seamAudit.maxVoidGapMm}mm`
          : '';
        lines.push(
          `  [${ok ? 'PASS' : 'FAIL'}] ${fx.id} (${fx.tier} / ${report.backend}): status=${report.status}, albMed=${report.albedoSummary.dielectricLinearMedian}${seamInfo} (${report.durationMs}ms)`,
        );
        if (!ok) {
          for (const f of report.faults) {
            lines.push(`      unexpected fault: [${f.rule}] mesh="${f.mesh}" owner=${f.owner}: ${f.physicalCause}`);
          }
        }
      } else {
        const matched = report.faults.find(
          (f) => f.rule === fx.expectedRule && f.owner === fx.expectedOwner,
        );
        const ok = report.status === 'FAIL' && Boolean(matched);
        if (!ok) allOk = false;
        lines.push(
          `  [${ok ? 'PASS' : 'FAIL'}] ${fx.id} (${fx.tier} / ${report.backend}): caught expected ${fx.expectedRule} -> owner=${matched?.owner ?? 'MISSING'} (${report.durationMs}ms)`,
        );
        if (!ok) {
          lines.push(`      expected: rule=${fx.expectedRule}, owner=${fx.expectedOwner}`);
          lines.push(`      actual faults: ${JSON.stringify(report.faults)}`);
        }
      }
    }
  } finally {
    await session.close();
  }

  const totalMs = Math.round(performance.now() - t0);
  console.log(`Asset 6+2 & 3-Bay Calibration Self-Test (${ASSET_SELF_TEST_FIXTURES.length} fixtures in ${totalMs}ms):`);
  for (const line of lines) console.log(line);
  if (!allOk) process.exit(1);
  console.log('PASS: verify-asset-views self-test 100% true-positive / true-negative separation.');
}

function printHelp(): void {
  console.log(`Usage:
  npx tsx scripts/verify-asset-views.ts --asset <glb-or-ts-path> [--mode tier1|tier2] [--pitch <meters>] [--tile-axis x|z] [--out-dir <dir>] [--backend webgpu|webgl]
  npx tsx scripts/verify-asset-views.ts --self-test [--out-dir <dir>] [--backend webgpu|webgl]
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
    await runAssetSelfTests(backend, outDirArg);
    return;
  }

  const assetIdx = argv.indexOf('--asset');
  if (assetIdx < 0 || !argv[assetIdx + 1]) {
    console.error('ERROR: Missing --asset <path> or --self-test.');
    printHelp();
    process.exit(1);
  }
  const absAssetPath = path.resolve(CWD_ROOT, argv[assetIdx + 1]);
  if (!fs.existsSync(absAssetPath)) {
    throw new Error(`Asset file not found: ${absAssetPath}`);
  }

  const modeIdx = argv.indexOf('--mode');
  const modeRaw = modeIdx >= 0 && argv[modeIdx + 1] ? argv[modeIdx + 1].toLowerCase() : 'tier1';
  const tier: AssetVerificationTier = modeRaw === 'tier2' ? 'tier2' : 'tier1';

  const pitchIdx = argv.indexOf('--pitch');
  const pitchM = pitchIdx >= 0 && argv[pitchIdx + 1] ? Number(argv[pitchIdx + 1]) : undefined;
  if (pitchM !== undefined && (!Number.isFinite(pitchM) || pitchM <= 0)) {
    throw new Error(`Invalid --pitch value: ${argv[pitchIdx + 1]}`);
  }

  const axisIdx = argv.indexOf('--tile-axis');
  const axisRaw = axisIdx >= 0 && argv[axisIdx + 1] ? argv[axisIdx + 1].toLowerCase() : 'x';
  const tileAxis: TileAxis = axisRaw === 'z' ? 'z' : 'x';

  const assetId = path.basename(absAssetPath, path.extname(absAssetPath));
  const outDir = outDirArg ?? path.join(EVAL_ROOT, 'renders', 'static-eval', `asset-${assetId}`);
  const isGlb = /\.(?:glb|gltf)$/i.test(absAssetPath);
  const url = toBrowserUrl(absAssetPath);
  const worktreeRoot = findWorktreeRoot(absAssetPath);

  const session = await startAssetHarnessSession(backend, worktreeRoot);
  try {
    const report = await runAssetEvaluation({
      session,
      req: {
        kind: 'asset',
        glbUrl: isGlb ? url : undefined,
        moduleUrl: isGlb ? undefined : url,
        tier,
        pitchM,
        tileAxis,
        width: 480,
        height: 360,
      },
      assetId,
      outDir,
    });

    const seamNote = report.seamAudit
      ? ` | seamGapMax=${report.seamAudit.maxVoidGapMm}mm`
      : '';
    console.log(
      `[ASSET] ${report.assetId} (${report.tier} / ${report.backend}): ${report.status} | ` +
        `dims=[${report.boundingDimsM.join(', ')}]m | albMed=${report.albedoSummary.dielectricLinearMedian}` +
        `${seamNote} | ${report.durationMs}ms`,
    );
    if (report.contactSheets) {
      console.log(`  sheets: ${report.contactSheets.clay}, ${report.contactSheets.material}`);
    }
    for (const f of report.faults) {
      console.error(`  - [${f.rule}] mesh="${f.mesh}" owner=${f.owner}: ${f.physicalCause}`);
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
