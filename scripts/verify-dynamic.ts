/**
 * `npm run verify:dynamic` — Axis 3 three-layer dynamic formal verification for `018-wukong-combat-arena`.
 *
 *   0. Negative self-tests: the FSM checker must catch an injected deadlock + mutex breach; the STL monitor must
 *      catch an injected 15 mm penetration spike and a 0.5 m/s grounded foot-skate glitch at the exact tick.
 *   1. Offline exhaustive FSM model checking of the Wukong and Stone Vanguard FSMs (P1–P8).
 *   2. Headless 120 Hz × 10 s scripted duel run twice (scripted policy, then verbatim input-queue replay in a fresh
 *      kernel) with a bit-exact comparison of every packed state word on all 1,200 ticks.
 *   3. 9 STL rules evaluated on signals re-derived from the raw trace: all must reach ρ > 0.
 *
 * Writes `src/scenes/018-wukong-combat-arena/r7/stl-verification-report.json`; exits 1 on any failure.
 */
import fs from 'node:fs';
import path from 'node:path';
import { assertDynamicSceneContract } from '../src/assets/dynamic/dynamicContract';
import { KernelEventType, type SimulationKernel } from '../src/runtime/SimulationKernel';
import {
  COMBAT_CONTRACT,
  COMBAT_SCRIPT,
  INPUT_RECORD_STRIDE,
  SCENARIO_TICKS,
  createCombatKernel,
  runScriptedScenario,
} from '../src/scenes/018-wukong-combat-arena/combatSim';
import { checkFsm, fsmNegativeSelfTest } from '../eval/dynamic/fsmModelChecker';
import { evaluateStl, stlNegativeSelfTest } from '../eval/dynamic/stlMonitor';
import { crossCheckKernelSelfReport, deriveDynamicSignals, type RawTrace } from '../eval/dynamic/signals';

const ROOT = process.cwd();
const REPORT = path.join(ROOT, 'src/scenes/018-wukong-combat-arena/r7/stl-verification-report.json');

interface RunCapture {
  readonly states: Float64Array[]; // packed state per tick
  readonly hashes: number[];
  readonly rows: Float64Array[];
  readonly queue: Float64Array;
  readonly events: { t: number; type: number; fighter: number }[];
  readonly stateLog: { t: number; fighter: number; state: string }[];
  readonly camArmPulled: number;
}

function capture(kernel: SimulationKernel, replayFrom?: Float64Array): RunCapture {
  const states: Float64Array[] = [];
  const hashes: number[] = [];
  const rows: Float64Array[] = [];
  const queue = new Float64Array(SCENARIO_TICKS * INPUT_RECORD_STRIDE);
  const events: RunCapture['events'] = [];
  const stateLog: RunCapture['stateLog'] = [];
  const pack = new Float64Array(4096);
  const last = ['', ''];
  let seenEvents = 0;
  let camArmPulled = 0;
  runScriptedScenario(
    kernel,
    SCENARIO_TICKS,
    (k, n) => {
      const len = k.packState(pack);
      states.push(pack.slice(0, len));
      hashes.push(k.stateHash());
      const row = new Float64Array(k.traceChannels.length);
      k.writeTraceRow(row);
      rows.push(row);
      for (; seenEvents < k.eventCount; seenEvents++) {
        const o = (seenEvents % 128) * 7;
        events.push({ t: Number((k.eventRing[o] * k.dt).toFixed(4)), type: k.eventRing[o + 1], fighter: k.eventRing[o + 2] });
      }
      for (const f of [0, 1] as const) {
        const s = k.stateId(f);
        if (s !== last[f]) {
          stateLog.push({ t: Number(((n + 1) * k.dt).toFixed(4)), fighter: f, state: s });
          last[f] = s;
        }
      }
      if (k.signals.camClearanceM < COMBAT_CONTRACT.camera.rCam + 1e-6) camArmPulled++;
    },
    replayFrom ? undefined : queue,
    replayFrom,
  );
  return { states, hashes, rows, queue: replayFrom ?? queue, events, stateLog, camArmPulled };
}

function bitDiff(a: RunCapture, b: RunCapture): { ticks: number; words: number; diffWords: number; firstDiffTick: number } {
  let words = 0, diff = 0, first = -1;
  for (let n = 0; n < a.states.length; n++) {
    const x = new Uint32Array(a.states[n].buffer, a.states[n].byteOffset, a.states[n].length * 2);
    const y = new Uint32Array(b.states[n].buffer, b.states[n].byteOffset, b.states[n].length * 2);
    if (x.length !== y.length) {
      diff += Math.max(x.length, y.length);
      if (first < 0) first = n;
      continue;
    }
    words += x.length;
    for (let i = 0; i < x.length; i++) {
      if (x[i] !== y[i]) {
        diff++;
        if (first < 0) first = n;
      }
    }
  }
  return { ticks: a.states.length, words, diffWords: diff, firstDiffTick: first };
}

function fmt(v: number, digits = 6): number {
  return Number(v.toPrecision(digits));
}

function main(): void {
  const t0 = performance.now();
  const failures: string[] = [];
  const C = COMBAT_CONTRACT;
  assertDynamicSceneContract(C);
  const rule = (id: string) => {
    const r = C.stlRules.find((x) => x.id === id);
    if (!r) throw new Error(`missing STL rule ${id}`);
    return r;
  };

  // 0. Negative self-tests
  const fsmNeg = fsmNegativeSelfTest(C.fighters[0].fsm);
  const stlNeg = stlNegativeSelfTest(rule('max_penetration_2mm').formula, rule('foot_skating_bound').formula, ['f0.footL', 'f0.footR', 'f1.footL', 'f1.footR']);
  if (!fsmNeg.pass) failures.push(`FSM negative self-test did not catch injected faults: ${fsmNeg.detail}`);
  if (!stlNeg.pass) failures.push(`STL negative self-test did not catch injected faults: ${stlNeg.detail}`);
  console.log(`[0] negative self-tests: FSM ${fsmNeg.pass ? 'CAUGHT' : 'MISSED'} (${fsmNeg.detail})`);
  console.log(`                         STL ${stlNeg.pass ? 'CAUGHT' : 'MISSED'} (${stlNeg.detail})`);

  // 1. FSM model checking
  const fsmResults = C.fighters.map((f) => checkFsm(f.fsm));
  for (const r of fsmResults) {
    console.log(`[1] FSM ${r.fsmId}: ${r.pass ? 'PASS' : 'FAIL'} · ${r.reachableStates}/${r.states} reachable · ${r.transitions} transitions · ${r.events} events × ${r.guardValuations} guard valuations · ${r.productStatesExplored} product states · ${r.ms} ms`);
    for (const v of r.violations) console.log(`      ✗ ${v.property} @ ${v.state}: ${v.detail} [${v.counterexample.join(' → ')}]`);
    if (!r.pass) failures.push(`FSM ${r.fsmId} has ${r.violations.length} violation(s)`);
  }

  // 2. Determinism: scripted run, then verbatim replay of its recorded input queue in a fresh kernel.
  const runA = capture(createCombatKernel('replay'));
  const runB = capture(createCombatKernel('replay'), runA.queue);
  const runC = capture(createCombatKernel('replay'));
  // Reset idempotence: a kernel that already ran the full scenario, reset, must replay identically too.
  const reused = createCombatKernel('replay');
  capture(reused);
  const runD = capture(reused);
  const ab = bitDiff(runA, runB);
  const ac = bitDiff(runA, runC);
  const ad = bitDiff(runA, runD);
  const hashMatch = runA.hashes.every((h, i) => h === runB.hashes[i] && h === runC.hashes[i] && h === runD.hashes[i]);
  const finalHash = runA.hashes[runA.hashes.length - 1].toString(16).padStart(8, '0');
  console.log(`[2] determinism: ${ab.ticks} ticks · ${ab.words} words/run · replay diff=${ab.diffWords} · rerun diff=${ac.diffWords} · reset-reuse diff=${ad.diffWords} · hashes ${hashMatch ? 'identical' : 'DIVERGE'} · final FNV-1a=${finalHash}`);
  if (ab.diffWords !== 0 || ac.diffWords !== 0 || ad.diffWords !== 0 || !hashMatch) failures.push(`bit-exact determinism broken (first divergent tick ${ab.firstDiffTick >= 0 ? ab.firstDiffTick : ac.firstDiffTick})`);
  if (ab.ticks !== 1200) failures.push(`scenario ran ${ab.ticks} ticks, expected 1200`);

  // Scenario coverage
  const states = new Set(runA.stateLog.map((s) => `${s.fighter}:${s.state}`));
  const evTypes = new Set(runA.events.map((e) => e.type));
  const coverage: Record<string, boolean> = {
    lightCombo: states.has('0:LIGHT_1') && states.has('0:LIGHT_2') && states.has('0:LIGHT_3'),
    heavySmash: states.has('0:HEAVY_SMASH') && runA.events.some((e) => e.type === KernelEventType.SHOCKWAVE && e.fighter === 0),
    dodgeRoll: states.has('0:DODGE'),
    perfectDodge: evTypes.has(KernelEventType.PERFECT_DODGE),
    parry: states.has('0:PARRY') && evTypes.has(KernelEventType.PARRY),
    bossStaggered: states.has('1:STAGGERED'),
    pillarOrbitCameraSweep: runA.camArmPulled > 0,
    bossSlam: states.has('1:OVERHEAD_SLAM') && runA.events.some((e) => e.type === KernelEventType.SHOCKWAVE && e.fighter === 1),
    knockback: states.has('0:KNOCKBACK'),
    brazierImpact: evTypes.has(KernelEventType.PROP_IMPACT),
  };
  for (const [k, ok] of Object.entries(coverage)) if (!ok) failures.push(`scenario coverage missing: ${k}`);
  console.log(`    coverage: ${Object.entries(coverage).map(([k, ok]) => `${ok ? '✓' : '✗'}${k}`).join(' ')}`);

  // 3. STL on re-derived signals
  const raw: RawTrace = { channels: createCombatKernel('replay').traceChannels, rows: runA.rows, dt: C.fixedDt };
  const trace = deriveDynamicSignals(raw, C);
  const stl = C.stlRules.map((r) => {
    const res = evaluateStl(r.formula, trace);
    if (!res.pass) failures.push(`STL ${r.id} violated: ρ=${res.rho}`);
    return {
      id: r.id,
      domain: r.domain,
      description: r.description,
      rho: fmt(res.rho),
      pass: res.pass,
      tStar: Number(res.witness.t.toFixed(4)),
      signal: res.witness.signal,
      value: fmt(res.witness.value),
      bound: `${res.witness.cmp} ${res.witness.bound}`,
    };
  });
  console.log('[3] STL robustness (ρ > 0 required):');
  for (const s of stl) console.log(`    ${s.pass ? '✓' : '✗'} ${s.id.padEnd(28)} ρ=${String(s.rho).padEnd(12)} t*=${s.tStar.toFixed(3)}s  ${s.signal}=${s.value} (${s.bound})`);
  const cross = crossCheckKernelSelfReport(raw, trace);
  console.log(`    kernel self-report vs eval derivation (max |Δ|): ${Object.entries(cross).map(([k, v]) => `${k}=${v.toExponential(2)}`).join(' ')}`);

  const ms = Number((performance.now() - t0).toFixed(1));
  const pass = failures.length === 0;
  const report = {
    schema: 'moyu-dynamic-verification/v1',
    sceneId: C.sceneId,
    pass,
    durationMs: ms,
    kernel: { fixedDt: C.fixedDt, hz: Math.round(1 / C.fixedDt), ticks: SCENARIO_TICKS, physicsSubsteps: C.physicsSubsteps, seed: C.seed },
    negativeSelfTests: {
      fsm: { pass: fsmNeg.pass, detail: fsmNeg.detail, caught: fsmNeg.caught },
      stl: {
        pass: stlNeg.pass,
        detail: stlNeg.detail,
        penetration: { rho: stlNeg.penetration.rho, tStar: stlNeg.penetration.witness.t, signal: stlNeg.penetration.witness.signal },
        footSkate: { rho: stlNeg.footSkate.rho, tStar: stlNeg.footSkate.witness.t, signal: stlNeg.footSkate.witness.signal },
      },
    },
    fsmModelCheck: fsmResults,
    determinism: {
      replay: ab,
      rerun: ac,
      resetReuse: ad,
      hashesIdentical: hashMatch,
      finalStateHashFnv1a32: finalHash,
      hashSamples: [0, 299, 599, 899, 1199].map((i) => ({ tick: i, hash: runA.hashes[i].toString(16).padStart(8, '0') })),
    },
    scenario: {
      script: COMBAT_SCRIPT.map((s) => ({ t0: s.t0, t1: s.t1, fighter: s.who, kind: s.kind, label: s.label })),
      coverage,
      fsmStateLog: runA.stateLog,
      events: runA.events,
    },
    stl,
    kernelSelfReportCrossCheck: cross,
    failures,
  };
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\n${pass ? 'PASS' : 'FAIL'}: verify:dynamic in ${ms} ms → ${path.relative(ROOT, REPORT)}`);
  if (!pass) {
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
}

main();
