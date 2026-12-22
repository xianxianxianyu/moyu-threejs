import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  buildRoamSelfTestFixtures,
  evaluateSceneRoam,
  type RoamVerificationContract,
} from '../eval/static/roamVerifier';
import { loadSceneForLaw, resolveSceneDirectory } from '../eval/static/sceneLoader';

const ROOT = process.cwd();

function printHelp(): void {
  console.log(`Usage:
  npx tsx scripts/verify-roam.ts --self-test
  npx tsx scripts/verify-roam.ts --scene <scene-id-or-dir> [--out <report.json>]
`);
}

function runRoamSelfTests(): { pass: boolean; summaryLines: string[] } {
  const fixtures = buildRoamSelfTestFixtures();
  const lines: string[] = [];
  let allOk = true;
  const t0 = performance.now();

  for (const fx of fixtures) {
    const group = fx.build();
    const report = evaluateSceneRoam(group, fx.contract);

    if (fx.expectPass) {
      const ok = report.status === 'PASS' && report.faults.length === 0;
      if (!ok) allOk = false;
      lines.push(
        `  [${ok ? 'PASS' : 'FAIL'}] ${fx.id}: status=${report.status}, waypoints=${report.waypointsChecked}, edges=${report.edgesChecked}, probes=${report.parapetProbesChecked}, tris=${report.totalTriangles} (${report.durationMs}ms)`,
      );
      if (!ok) {
        for (const f of report.faults) {
          lines.push(`      unexpected fault: [${f.rule}/${f.subReason}] on ${f.targetId}: ${f.cause}`);
        }
      }
    } else {
      const matched = report.faults.find(
        (f) => f.rule === fx.expectedRule && f.subReason === fx.expectedSubReason,
      );
      const ok = report.status === 'FAIL' && Boolean(matched);
      if (!ok) allOk = false;
      lines.push(
        `  [${ok ? 'PASS' : 'FAIL'}] ${fx.id}: caught expected ${fx.expectedRule}/${fx.expectedSubReason} on "${matched?.targetId ?? 'MISSING'}" (${report.durationMs}ms)`,
      );
      if (!ok) {
        lines.push(`      expected: rule=${fx.expectedRule}, subReason=${fx.expectedSubReason}`);
        lines.push(`      actual faults: ${JSON.stringify(report.faults)}`);
      }
    }
  }

  const totalMs = Math.round((performance.now() - t0) * 10) / 10;
  lines.unshift(`Roam Walkability & Parapet Safety Self-Test (${fixtures.length} fixtures in ${totalMs}ms):`);
  return { pass: allOk, summaryLines: lines };
}

function isRoamContract(v: unknown): v is RoamVerificationContract {
  if (typeof v !== 'object' || v === null) return false;
  const rec = v as Record<string, unknown>;
  return (
    typeof rec.sceneId === 'string' &&
    Array.isArray(rec.waypoints) &&
    Array.isArray(rec.edges) &&
    Array.isArray(rec.parapetProbes)
  );
}

async function loadRoamContractFromDir(sceneDir: string): Promise<RoamVerificationContract> {
  const contractPath = path.join(sceneDir, 'roamContract.ts');
  if (!fs.existsSync(contractPath)) {
    throw new Error(`Missing roamContract.ts in ${sceneDir}`);
  }
  const mod = (await import(pathToFileURL(contractPath).href)) as Record<string, unknown>;
  for (const key of ['ROAM_CONTRACT', 'YUHUANG_ROAM_CONTRACT', 'default']) {
    if (isRoamContract(mod[key])) return mod[key];
  }
  for (const val of Object.values(mod)) {
    if (isRoamContract(val)) return val;
  }
  throw new Error(`${contractPath}: no exported RoamVerificationContract found`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    return;
  }

  if (argv.includes('--self-test')) {
    const res = runRoamSelfTests();
    for (const line of res.summaryLines) console.log(line);
    if (!res.pass) process.exit(1);
    console.log('PASS: verify-roam self-test 100% true-positive / true-negative separation.');
    return;
  }

  const sceneIdx = argv.indexOf('--scene');
  if (sceneIdx < 0 || !argv[sceneIdx + 1]) {
    console.error('ERROR: Missing --scene <scene-id-or-dir> or --self-test.');
    printHelp();
    process.exit(1);
  }
  const sceneArg = argv[sceneIdx + 1];
  const outIdx = argv.indexOf('--out');
  const outPath = outIdx >= 0 && argv[outIdx + 1] ? path.resolve(ROOT, argv[outIdx + 1]) : null;

  const sceneDir = resolveSceneDirectory(ROOT, sceneArg);
  const contract = await loadRoamContractFromDir(sceneDir);
  const loaded = await loadSceneForLaw(ROOT, sceneArg);
  const report = evaluateSceneRoam(loaded.root, contract);

  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  console.log(
    `[ROAM] ${report.sceneId}: ${report.status} | waypoints=${report.waypointsChecked} | ` +
      `edges=${report.edgeAudits.filter((e) => e.pass).length}/${report.edgesChecked} | ` +
      `probes=${report.parapetAudits.filter((p) => p.pass).length}/${report.parapetProbesChecked} | ` +
      `tris=${report.totalTriangles} | ${report.durationMs}ms`,
  );

  for (const f of report.faults) {
    console.error(`  - [${f.rule}/${f.subReason}] target="${f.targetId}": ${f.cause}`);
  }

  if (report.status !== 'PASS') {
    process.exit(1);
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
