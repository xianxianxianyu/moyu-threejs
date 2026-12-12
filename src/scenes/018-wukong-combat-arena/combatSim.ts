/**
 * 018 · Combat simulation wiring (three-free; shared by the browser showcase and `npm run verify:dynamic`).
 *
 * - `createCombatKernel('auto')`: both fighters driven by the deterministic duel director (auto-fight demo).
 * - `createCombatKernel('replay')`: external commands from the scripted 10 s scenario policy below.
 *
 * The scripted policy turns a time-line of intents (approach, strafe, act) into per-tick command records. Run 1
 * records them into an input queue; `replayInputQueue` feeds that queue back verbatim (replay protocol, eval §B.4).
 */
import { WUKONG_COMBAT_ARENA_CONTRACT } from '@/assets/dynamic/contracts/wukongCombatArena';
import { assertDynamicSceneContract } from '@/assets/dynamic/dynamicContract';
import {
  KernelAction,
  SimulationKernel,
  createTickInput,
  type KernelTickInput,
} from '@/runtime/SimulationKernel';

export const COMBAT_CONTRACT = WUKONG_COMBAT_ARENA_CONTRACT;
export const SCENARIO_DURATION_S = 10.0;
export const SCENARIO_TICKS = Math.round(SCENARIO_DURATION_S / COMBAT_CONTRACT.fixedDt);

export type CombatMode = 'auto' | 'replay';

export function createCombatKernel(mode: CombatMode): SimulationKernel {
  assertDynamicSceneContract(COMBAT_CONTRACT);
  return new SimulationKernel(COMBAT_CONTRACT, {
    directors: mode === 'auto' ? [true, true] : [false, false],
  });
}

type StepKind = 'approach' | 'strafeL' | 'strafeR' | 'hold' | 'act' | 'brazierFront';

interface ScriptStep {
  readonly t0: number;
  readonly t1: number;
  readonly who: 0 | 1;
  readonly kind: StepKind;
  readonly action?: number;
  readonly speed?: number;
  readonly label: string;
}

/** Scripted 10 s duel covering every verified behavior. Times in seconds. */
export const COMBAT_SCRIPT: readonly ScriptStep[] = [
  { t0: 0.0, t1: 0.5, who: 0, kind: 'approach', speed: 1, label: 'Wukong closes distance' },
  { t0: 0.5, t1: 0.5, who: 0, kind: 'act', action: KernelAction.LIGHT, label: 'Light combo 1' },
  { t0: 0.8, t1: 0.8, who: 0, kind: 'act', action: KernelAction.LIGHT, label: 'Light combo 2' },
  { t0: 1.1, t1: 1.1, who: 0, kind: 'act', action: KernelAction.LIGHT, label: 'Light combo 3' },
  { t0: 1.75, t1: 1.75, who: 1, kind: 'act', action: KernelAction.SWEEP, label: 'Boss sweep strike' },
  { t0: 2.05, t1: 2.05, who: 0, kind: 'act', action: KernelAction.PARRY, label: 'Staff parry → boss staggered' },
  { t0: 2.45, t1: 2.6, who: 0, kind: 'approach', speed: 0.6, label: 'Step in' },
  { t0: 2.6, t1: 2.6, who: 0, kind: 'act', action: KernelAction.HEAVY, label: 'Heavy pillar smash' },
  { t0: 3.9, t1: 5.0, who: 0, kind: 'strafeL', speed: 1, label: 'Pillar orbit' },
  { t0: 4.45, t1: 4.45, who: 1, kind: 'act', action: KernelAction.SLAM, label: 'Boss overhead slam' },
  { t0: 4.45, t1: 6.9, who: 1, kind: 'approach', speed: 0.5, label: 'Boss stalks' },
  { t0: 5.0, t1: 5.0, who: 0, kind: 'act', action: KernelAction.DODGE, label: 'Perfect dodge roll' },
  { t0: 5.55, t1: 5.8, who: 0, kind: 'approach', speed: 1, label: 'Re-engage' },
  { t0: 5.8, t1: 5.8, who: 0, kind: 'act', action: KernelAction.LIGHT, label: 'Punish combo 1' },
  { t0: 6.1, t1: 6.1, who: 0, kind: 'act', action: KernelAction.LIGHT, label: 'Punish combo 2' },
  { t0: 6.75, t1: 7.85, who: 0, kind: 'brazierFront', speed: 1, label: 'Wukong backs toward a brazier' },
  { t0: 7.0, t1: 7.0, who: 1, kind: 'act', action: KernelAction.SLAM, label: 'Boss slam → knockback into brazier' },
  { t0: 8.9, t1: 9.6, who: 0, kind: 'approach', speed: 0.5, label: 'Recover and advance' },
];

const scratchTargets = { brazier: -1 };

/** Correctly rounded 2D length (`Math.hypot` is implementation-approximated, so it would break cross-engine replay). */
function hyp2(x: number, z: number): number {
  return Math.sqrt(x * x + z * z);
}

/** Fill `out` with the scripted command record for `tick` (reads kernel observations of tick-1 only). */
export function scriptPolicy(kernel: SimulationKernel, tick: number, out: KernelTickInput): void {
  const dt = kernel.dt;
  const t = tick * dt;
  if (tick === 0) scratchTargets.brazier = -1;
  const lay = kernel.layout;
  const snap = SNAP;
  kernel.sampleInterpolated(1, snap);
  const w = lay.fighters[0].rootPos;
  const bpos = lay.fighters[1].rootPos;
  const wx = snap[w], wz = snap[w + 2];
  const bx = snap[bpos], bz = snap[bpos + 2];
  for (const s of COMBAT_SCRIPT) {
    const live = s.kind === 'act' ? Math.abs(t - s.t0) < dt * 0.5 : t >= s.t0 && t < s.t1;
    if (!live) continue;
    const cmd = out.cmd[s.who];
    const sx = s.who === 0 ? wx : bx, sz = s.who === 0 ? wz : bz;
    const ox = s.who === 0 ? bx : wx, oz = s.who === 0 ? bz : wz;
    let dx = ox - sx, dz = oz - sz;
    const d = hyp2(dx, dz) || 1;
    dx /= d;
    dz /= d;
    const sp = s.speed ?? 1;
    switch (s.kind) {
      case 'act':
        cmd.action = s.action ?? 0;
        break;
      case 'approach': {
        const keep = s.who === 0 ? 1.85 : 2.3;
        const k = Math.max(-1, Math.min(1, (d - keep) * 1.5));
        cmd.moveX = dx * sp * k;
        cmd.moveZ = dz * sp * k;
        break;
      }
      case 'strafeL':
      case 'strafeR': {
        const sg = s.kind === 'strafeL' ? 1 : -1;
        const keep = (d - 2.2) * 0.9;
        cmd.moveX = (-dz * sg + dx * keep) * sp;
        cmd.moveZ = (dx * sg + dz * keep) * sp;
        break;
      }
      case 'brazierFront': {
        const props = COMBAT_CONTRACT.props;
        if (scratchTargets.brazier < 0) {
          let best = 0, bestD = 1e9;
          props.forEach((p, i) => {
            const dd = hyp2(p.center[0] - sx, p.center[2] - sz);
            if (dd < bestD) {
              bestD = dd;
              best = i;
            }
          });
          scratchTargets.brazier = best;
        }
        const pi = lay.props + scratchTargets.brazier * 4;
        const px = snap[pi], pz = snap[pi + 1];
        let ux = ox - px, uz = oz - pz;
        const ul = hyp2(ux, uz) || 1;
        ux /= ul;
        uz /= ul;
        const tx = px + ux * 1.05, tz = pz + uz * 1.05;
        const ex = tx - sx, ez = tz - sz;
        const el = hyp2(ex, ez);
        const k = Math.min(1, el * 2.2) * sp;
        if (el > 0.04) {
          cmd.moveX = (ex / el) * k;
          cmd.moveZ = (ez / el) * k;
        }
        break;
      }
      case 'hold':
        break;
    }
  }
}

let SNAP = new Float64Array(0);

/** Ensure the shared policy snapshot buffer matches the kernel layout. */
export function bindScriptPolicy(kernel: SimulationKernel): void {
  if (SNAP.length !== kernel.layout.size) SNAP = new Float64Array(kernel.layout.size);
}

/** Per-tick input record layout for recording/replay: [m0x, m0z, a0, m1x, m1z, a1, yawΔ, pitchΔ, lock]. */
export const INPUT_RECORD_STRIDE = 9;

export function recordInput(inp: KernelTickInput, out: Float64Array, tick: number): void {
  const o = tick * INPUT_RECORD_STRIDE;
  out[o] = inp.cmd[0].moveX;
  out[o + 1] = inp.cmd[0].moveZ;
  out[o + 2] = inp.cmd[0].action;
  out[o + 3] = inp.cmd[1].moveX;
  out[o + 4] = inp.cmd[1].moveZ;
  out[o + 5] = inp.cmd[1].action;
  out[o + 6] = inp.camYawDelta;
  out[o + 7] = inp.camPitchDelta;
  out[o + 8] = inp.toggleLockOn;
}

export function replayInputQueue(queue: Float64Array, tick: number, out: KernelTickInput): void {
  const o = tick * INPUT_RECORD_STRIDE;
  out.cmd[0].moveX = queue[o];
  out.cmd[0].moveZ = queue[o + 1];
  out.cmd[0].action = queue[o + 2];
  out.cmd[1].moveX = queue[o + 3];
  out.cmd[1].moveZ = queue[o + 4];
  out.cmd[1].action = queue[o + 5];
  out.camYawDelta = queue[o + 6];
  out.camPitchDelta = queue[o + 7];
  out.toggleLockOn = queue[o + 8];
}

/** Run the scripted scenario headlessly, recording inputs; optional per-tick callback (trace, hashes). */
export function runScriptedScenario(
  kernel: SimulationKernel,
  ticks: number,
  onTick?: (kernel: SimulationKernel, tick: number) => void,
  queue?: Float64Array,
  replayFrom?: Float64Array,
): void {
  kernel.reset();
  bindScriptPolicy(kernel);
  const inp = createTickInput();
  for (let n = 0; n < ticks; n++) {
    for (const c of inp.cmd) {
      c.moveX = 0;
      c.moveZ = 0;
      c.action = 0;
    }
    inp.camYawDelta = 0;
    inp.camPitchDelta = 0;
    inp.toggleLockOn = 0;
    if (replayFrom) replayInputQueue(replayFrom, n, inp);
    else scriptPolicy(kernel, n, inp);
    if (queue) recordInput(inp, queue, n);
    kernel.step(inp);
    onTick?.(kernel, n);
  }
}
