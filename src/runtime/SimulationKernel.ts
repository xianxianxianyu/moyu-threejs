/**
 * Q1 · `SimulationKernel` — deterministic fixed-timestep 4-Domain Tick DAG (Architecture v2 §3).
 *
 * - Zero `three` dependency: runs identically in headless Node (formal verification, replay) and in the browser.
 * - Fixed `dt` (contract, 120 Hz) with a clamped accumulator; presentation samples α-interpolated snapshots.
 * - Strict unidirectional order every tick: ① Control FSM → ② Physics & Collision → ③ Motion/IK/PBD → ④ Camera.
 *   Each domain writes only its own state block. Backward data (contacts, positions, LOS) reaches ① on the NEXT
 *   tick through `observations`.
 * - Zero allocation per tick: every state block is preallocated (typed arrays / fixed objects).
 * - Deterministic: no wall clock, no `Math.random`, fixed iteration order, polynomial trig (`detMath.ts`).
 *
 * All scene data (colliders, FSMs, clips, limits, camera safety) comes from a Q2 `DynamicSceneContract`.
 */
import {
  HUMANOID_BONE_ORDER,
  HUMANOID_BONE_PARENT,
  type ActionClipSpec,
  type DuelDirectorProfile,
  type DynamicSceneContract,
  type FighterSpec,
  type FsmDefinition,
  type FsmFlagName,
  type HumanoidSkeletonSpec,
  type SecondaryChainSpec,
  type Vec3T,
} from '@/assets/dynamic/dynamicContract';
import {
  PI,
  clampN,
  datan2,
  dcos,
  dsin,
  fnv1a32,
  prngNext,
  qConjMul,
  qCopy,
  qFromBasis,
  qFromTo,
  qFromYawPitchRoll,
  qMul,
  qNormalize,
  qRotate,
  qSet,
  smooth01,
  wrapAngle,
} from './detMath';

// ---------------------------------------------------------------------------
// Public enums
// ---------------------------------------------------------------------------

export const KernelAction = {
  NONE: 0,
  LIGHT: 1,
  HEAVY: 2,
  DODGE: 3,
  PARRY: 4,
  SLAM: 5,
  SWEEP: 6,
} as const;
export type KernelActionCode = (typeof KernelAction)[keyof typeof KernelAction];
const ACTION_EVENT_NAME: readonly string[] = ['', 'light', 'heavy', 'dodge', 'parry', 'slam', 'sweep'];

export const KernelEventType = {
  SLASH: 1,
  HIT: 2,
  PARRY: 3,
  SHOCKWAVE: 4,
  PERFECT_DODGE: 5,
  PROP_IMPACT: 6,
  STAGGER: 7,
  HEAVY_HIT: 8,
} as const;

// ---------------------------------------------------------------------------
// Pose-intent parameter layout (written by ①, read by ② and ③)
// ---------------------------------------------------------------------------

const P_HIPDROP = 0;
const P_HYAW = 1;
const P_HPITCH = 2;
const P_HROLL = 3;
const P_CYAW = 4;
const P_CPITCH = 5;
const P_GX = 6;
const P_WYAW = 9;
const P_WPITCH = 10;
const P_TWOHAND = 11;
const P_FX = 12;
const P_SHW = 15;
const P_SSTAG = 16;
const P_AIR = 17;
const N_POSE = 18;

const B_HIPS = 0;
const B_SPINE = 1;
const B_CHEST = 2;
const B_NECK = 3;
const B_HEAD = 4;
const B_SHOULDER_L = 5;
const B_UPPERARM_L = 6;
const B_FOREARM_L = 7;
const B_HAND_L = 8;
const B_SHOULDER_R = 9;
const B_UPPERARM_R = 10;
const B_FOREARM_R = 11;
const B_HAND_R = 12;
const B_UPPERLEG_L = 13;
const B_LOWERLEG_L = 14;
const B_FOOT_L = 15;
const B_UPPERLEG_R = 16;
const B_LOWERLEG_R = 17;
const B_FOOT_R = 18;
const N_BONES = HUMANOID_BONE_ORDER.length;

// Foot planner phases
const F_PLANTED = 0;
const F_LIFT = 1;
const F_TRAVERSE = 2;
const F_DESCEND = 3;
const F_AIR = 4;
const FOOT_CLEAR_H = 0.035;
const FOOT_LIFT_RATE = FOOT_CLEAR_H / 0.03;

// Foot block layout
const FT_PHASE = 0;
const FT_U = 1;
const FT_DUR = 2;
const FT_SX = 3;
const FT_SZ = 4;
const FT_X = 5;
const FT_Y = 6;
const FT_Z = 7;
const FT_YAW = 8;
const FT_PX = 9;
const FT_PZ = 10;
const FT_SOLE = 11; // 3: FK-measured sole
const FT_PREV_SOLE = 14; // 3
const FT_STRIDE = 17;

// ---------------------------------------------------------------------------
// Compiled contract structures
// ---------------------------------------------------------------------------

interface CompiledTransition {
  readonly to: number;
  readonly guard: number;
  readonly priority: number;
}

interface CompiledFsm {
  readonly def: FsmDefinition;
  readonly stateIds: readonly string[];
  readonly flags: Readonly<Record<FsmFlagName, Uint8Array>>;
  readonly gripMode: Uint8Array; // 0 none, 1 one, 2 two
  readonly duration: Float64Array; // NaN when untimed
  readonly clip: Int32Array;
  readonly isDodge: Uint8Array;
  /** table[state][event] → transitions sorted by descending priority. */
  readonly table: readonly (readonly (readonly CompiledTransition[])[])[];
  readonly eventIndex: ReadonlyMap<string, number>;
  readonly guardNames: readonly string[];
}

interface CompiledClip {
  readonly spec: ActionClipSpec;
  readonly nKeys: number;
  readonly times: Float64Array;
  readonly values: Float64Array; // nKeys * N_POSE
}

interface CompiledFighter {
  readonly spec: FighterSpec;
  readonly fsm: CompiledFsm;
  readonly clips: readonly CompiledClip[];
  readonly offsets: Float64Array; // N_BONES * 3 (child offset in parent frame)
  readonly socketL: Vec3T;
  readonly socketR: Vec3T;
  readonly chains: readonly SecondaryChainSpec[];
  readonly chainOffset: Int32Array; // start point index of each chain in the point pool
  readonly totalChainPoints: number;
  readonly ev: {
    readonly timeout: number;
    readonly move: number;
    readonly stop: number;
    readonly hit: number;
    readonly heavyHit: number;
    readonly parried: number;
    readonly staggerBreak: number;
    readonly actions: Int32Array; // action code → event index
  };
}

function compileFsm(def: FsmDefinition): CompiledFsm {
  const stateIds = def.states.map((s) => s.id);
  const sIdx = new Map<string, number>();
  stateIds.forEach((id, i) => sIdx.set(id, i));
  const eventIndex = new Map<string, number>();
  def.events.forEach((e, i) => eventIndex.set(e, i));
  const guardNames = [...def.guards];
  const n = def.states.length;
  const mkFlag = (name: FsmFlagName) => Uint8Array.from(def.states.map((s) => (s.flags[name] ? 1 : 0)));
  const flags = {
    locksHitbox: mkFlag('locksHitbox'),
    invulnerable: mkFlag('invulnerable'),
    interruptible: mkFlag('interruptible'),
    canMove: mkFlag('canMove'),
    attacking: mkFlag('attacking'),
    hitstun: mkFlag('hitstun'),
    staggered: mkFlag('staggered'),
    parrying: mkFlag('parrying'),
  };
  const table: CompiledTransition[][][] = [];
  for (let s = 0; s < n; s++) {
    const row: CompiledTransition[][] = [];
    for (let e = 0; e < def.events.length; e++) row.push([]);
    table.push(row);
  }
  for (const t of def.transitions) {
    const from = sIdx.get(t.from);
    const to = sIdx.get(t.to);
    const ev = eventIndex.get(t.event);
    if (from === undefined || to === undefined || ev === undefined) {
      throw new Error(`FSM ${def.id}: bad transition ${t.from} -${t.event}-> ${t.to}`);
    }
    const guard = t.guardName ? guardNames.indexOf(t.guardName) : -1;
    if (t.guardName && guard < 0) throw new Error(`FSM ${def.id}: unknown guard ${t.guardName}`);
    table[from][ev].push({ to, guard, priority: t.priority });
  }
  for (const row of table) for (const list of row) list.sort((a, b) => b.priority - a.priority || a.to - b.to);
  return {
    def,
    stateIds,
    flags,
    gripMode: Uint8Array.from(def.states.map((s) => (s.gripMode === 'twoHand' ? 2 : s.gripMode === 'oneHand' ? 1 : 0))),
    duration: Float64Array.from(def.states.map((s) => (s.durationS === undefined ? Number.NaN : s.durationS))),
    clip: Int32Array.from(def.states.map(() => -1)),
    isDodge: Uint8Array.from(def.states.map((s) => (s.interruptKind === 'dodge' ? 1 : 0))),
    table,
    eventIndex,
    guardNames,
  };
}

function poseKeyToArray(k: ActionClipSpec['keys'][number], out: Float64Array, o: number): void {
  out[o + P_HIPDROP] = k.hipDrop;
  out[o + P_HYAW] = k.hipsYaw;
  out[o + P_HPITCH] = k.hipsPitch;
  out[o + P_HROLL] = k.hipsRoll;
  out[o + P_CYAW] = k.chestYaw;
  out[o + P_CPITCH] = k.chestPitch;
  out[o + P_GX] = k.grip[0];
  out[o + P_GX + 1] = k.grip[1];
  out[o + P_GX + 2] = k.grip[2];
  out[o + P_WYAW] = k.weaponYaw;
  out[o + P_WPITCH] = k.weaponPitch;
  out[o + P_TWOHAND] = k.twoHand;
  out[o + P_FX] = k.freeHand[0];
  out[o + P_FX + 1] = k.freeHand[1];
  out[o + P_FX + 2] = k.freeHand[2];
  out[o + P_SHW] = k.stanceHalfWidth;
  out[o + P_SSTAG] = k.stanceStagger;
  out[o + P_AIR] = k.airborne;
}

function compileClip(spec: ActionClipSpec): CompiledClip {
  const nKeys = spec.keys.length;
  const values = new Float64Array(nKeys * N_POSE);
  spec.keys.forEach((k, i) => poseKeyToArray(k, values, i * N_POSE));
  return { spec, nKeys, times: Float64Array.from(spec.keys.map((k) => k.t)), values };
}

/** Catmull-Rom sampling for continuous params, linear for discrete blend params (two-hand, airborne). */
function sampleClip(clip: CompiledClip, u: number, out: Float64Array): void {
  const n = clip.nKeys;
  const t = clip.times;
  const uu = u < 0 ? 0 : u > 1 ? 1 : u;
  let i = 0;
  while (i < n - 2 && uu > t[i + 1]) i++;
  const span = t[i + 1] - t[i];
  const s = span > 0 ? (uu - t[i]) / span : 0;
  const loop = clip.spec.loop;
  const i0 = i > 0 ? i - 1 : loop ? n - 2 : i;
  const i3 = i + 2 < n ? i + 2 : loop ? 1 : i + 1;
  const v = clip.values;
  const o0 = i0 * N_POSE, o1 = i * N_POSE, o2 = (i + 1) * N_POSE, o3 = i3 * N_POSE;
  const s2 = s * s, s3 = s2 * s;
  for (let p = 0; p < N_POSE; p++) {
    const v1 = v[o1 + p], v2 = v[o2 + p];
    if (p === P_TWOHAND || p === P_AIR) {
      out[p] = v1 + (v2 - v1) * s;
      continue;
    }
    const v0 = v[o0 + p], v3 = v[o3 + p];
    out[p] = 0.5 * (2 * v1 + (-v0 + v2) * s + (2 * v0 - 5 * v1 + 4 * v2 - v3) * s2 + (-v0 + 3 * v1 - 3 * v2 + v3) * s3);
  }
}

function boneOffsets(sk: HumanoidSkeletonSpec): Float64Array {
  const o = new Float64Array(N_BONES * 3);
  const set = (b: number, v: Vec3T, mirror = false) => {
    o[b * 3] = mirror ? -v[0] : v[0];
    o[b * 3 + 1] = v[1];
    o[b * 3 + 2] = v[2];
  };
  set(B_HIPS, [0, sk.hipsRestY, 0]);
  set(B_SPINE, sk.spineOffset);
  set(B_CHEST, sk.chestOffset);
  set(B_NECK, sk.neckOffset);
  set(B_HEAD, sk.headOffset);
  set(B_SHOULDER_L, sk.shoulderOffsetL);
  set(B_UPPERARM_L, sk.upperArmOffsetL);
  set(B_FOREARM_L, [0, -sk.upperArmLen, 0]);
  set(B_HAND_L, [0, -sk.forearmLen, 0]);
  set(B_SHOULDER_R, sk.shoulderOffsetL, true);
  set(B_UPPERARM_R, sk.upperArmOffsetL, true);
  set(B_FOREARM_R, [0, -sk.upperArmLen, 0]);
  set(B_HAND_R, [0, -sk.forearmLen, 0]);
  set(B_UPPERLEG_L, sk.hipOffsetL);
  set(B_LOWERLEG_L, [0, -sk.thighLen, 0]);
  set(B_FOOT_L, [0, -sk.shinLen, 0]);
  set(B_UPPERLEG_R, sk.hipOffsetL, true);
  set(B_LOWERLEG_R, [0, -sk.thighLen, 0]);
  set(B_FOOT_R, [0, -sk.shinLen, 0]);
  return o;
}

function compileFighter(spec: FighterSpec): CompiledFighter {
  const fsm = compileFsm(spec.fsm);
  const clips = spec.clips.map(compileClip);
  spec.fsm.states.forEach((s, i) => {
    (fsm.clip as Int32Array)[i] = clips.findIndex((c) => c.spec.id === s.clipId);
  });
  const chainOffset = new Int32Array(spec.secondaryChains.length);
  let total = 0;
  spec.secondaryChains.forEach((c, i) => {
    chainOffset[i] = total;
    total += c.restPoints.length;
  });
  const ev = (name: string) => fsm.eventIndex.get(name) ?? -1;
  const actions = new Int32Array(ACTION_EVENT_NAME.length).fill(-1);
  for (let a = 1; a < ACTION_EVENT_NAME.length; a++) actions[a] = ev(ACTION_EVENT_NAME[a]);
  const s = spec.skeleton.socketOffsetL;
  return {
    spec,
    fsm,
    clips,
    offsets: boneOffsets(spec.skeleton),
    socketL: s,
    socketR: [-s[0], s[1], s[2]],
    chains: spec.secondaryChains,
    chainOffset,
    totalChainPoints: total,
    ev: {
      timeout: ev('timeout'),
      move: ev('move'),
      stop: ev('stop'),
      hit: ev('hit'),
      heavyHit: ev('heavyHit'),
      parried: ev('parried'),
      staggerBreak: ev('staggerBreak'),
      actions,
    },
  };
}

// ---------------------------------------------------------------------------
// State blocks (one writer each)
// ---------------------------------------------------------------------------

/** Domain ① single-writer block. */
class ControlState {
  state = 0;
  stateTime = 0;
  hp = 0;
  stamina = 0;
  stagger = 0;
  swingId = 0;
  buffered = 0;
  bufferTime = 0;
  moveX = 0;
  moveZ = 0;
  blendT = 1;
  blendDur = 0.1;
  readonly poseFrom = new Float64Array(N_POSE);
  readonly clipPose = new Float64Array(N_POSE);
  readonly pose = new Float64Array(N_POSE);
  desiredVX = 0;
  desiredVZ = 0;
  accel = 0;
  desiredYaw = 0;
  turnRate = 0;
  hitActive = 0;
  parryActive = 0;
  invulnerable = 0;
  impactPulse = 0;
  prevU = 0;
  dodgeDirX = 0;
  dodgeDirZ = 0;
  perfectDodgeTimer = 0;
  lastTransitionTick = -1;
  transitionsThisTick = 0;
  aiTimer = 0;
  aiStrafe = 0;
  aiStrafeTime = 0;
  aiCombo = 0;
  aiFinisher = 0;
  aiCooldown = 0;
}

/** Domain ① global block (lock-on + camera intents). */
class GlobalControl {
  lockOn = 1;
  userYaw = 0;
  userPitch = 0;
}

/** Domain ② per-fighter rigid body block. */
class FighterBody {
  px = 0;
  pz = 0;
  vx = 0;
  vz = 0;
  yaw = 0;
  prevPx = 0;
  prevPz = 0;
  /** Weapon kinematic collider: center(0..2) quat(3..6) dir(7..9) segA(10..12) segB(13..15) prevA(16..18) prevB(19..21) anchorL(22..24) anchorR(25..27). */
  readonly weapon = new Float64Array(28);
  lastHitSwing = -1;
  readonly lastPropSwing: Int32Array;
  constructor(nProps: number) {
    this.lastPropSwing = new Int32Array(nProps).fill(-1);
  }
}

/** Domain ② per-prop body block. */
class PropBody {
  px = 0;
  pz = 0;
  vx = 0;
  vz = 0;
  prevPx = 0;
  prevPz = 0;
  tiltX = 0;
  tiltZ = 0;
  tiltVX = 0;
  tiltVZ = 0;
  asleep = 1;
  lastImpactTime = -1e9;
}

/** Observations written by ②③④ at tick n, read by ① at tick n+1. */
class FighterObs {
  hitKind = 0; // 0 none, 1 light, 2 heavy
  damage = 0;
  stagger = 0;
  parried = 0;
  parrySuccess = 0;
  perfectDodge = 0;
  hitConfirmed = 0;
  selfX = 0;
  selfZ = 0;
  selfYaw = 0;
  targetX = 0;
  targetZ = 0;
  targetDist = 0;
}

/** Domain ③ per-fighter motion block. */
class FighterMotion {
  readonly rootQ = new Float64Array(4);
  readonly localQ = new Float64Array(N_BONES * 4);
  readonly worldQ = new Float64Array(N_BONES * 4);
  readonly worldP = new Float64Array(N_BONES * 3);
  readonly feet = new Float64Array(2 * FT_STRIDE);
  /** socketL(0..2) socketR(3..5) */
  readonly socket = new Float64Array(6);
  readonly anchor = new Float64Array(6);
  gripActiveL = 0;
  gripActiveR = 0;
  gripErr = 0;
  readonly chainPos: Float64Array;
  readonly chainPrev: Float64Array;
  constructor(nChainPoints: number) {
    this.chainPos = new Float64Array(nChainPoints * 3);
    this.chainPrev = new Float64Array(nChainPoints * 3);
  }
}

/** Domain ④ camera rig block. */
class CameraRig {
  yaw = 0;
  yawV = 0;
  yawA = 0;
  pitch = -0.2;
  pitchV = 0;
  pitchA = 0;
  pivotX = 0;
  pivotY = 1.4;
  pivotZ = 0;
  pivotVX = 0;
  pivotVY = 0;
  pivotVZ = 0;
  arm = 5;
  yawOffset = 0;
  shakeAmp = 0;
  shakePhase = 0;
  readonly pos = new Float64Array(3);
  readonly quat = new Float64Array(4);
  jerk = 0;
  clearance = 0;
  losClearance = 0;
  occludedTime = 0;
  initialized = 0;
}

/** Kernel self-measured signals (HUD live margins). Axis 3 recomputes its own from the raw trace. */
export class KernelSignals {
  maxPenetrationM = 0;
  totalEnergyJ = 0;
  propMaxSpeed = 0;
  propImpactAgeS = 99;
  worstFootSkateMS = 0;
  minFootY = 0;
  gripErrM = 0;
  gripActive = 0;
  camClearanceM = 0;
  losClearanceM = 0;
  occlusionS = 0;
  camJerk = 0;
}

export interface FighterCommand {
  moveX: number;
  moveZ: number;
  action: number;
}

export interface KernelTickInput {
  readonly cmd: [FighterCommand, FighterCommand];
  camYawDelta: number;
  camPitchDelta: number;
  toggleLockOn: number;
}

export function createTickInput(): KernelTickInput {
  return {
    cmd: [
      { moveX: 0, moveZ: 0, action: 0 },
      { moveX: 0, moveZ: 0, action: 0 },
    ],
    camYawDelta: 0,
    camPitchDelta: 0,
    toggleLockOn: 0,
  };
}

export function clearTickInput(inp: KernelTickInput): void {
  for (const c of inp.cmd) {
    c.moveX = 0;
    c.moveZ = 0;
    c.action = 0;
  }
  inp.camYawDelta = 0;
  inp.camPitchDelta = 0;
  inp.toggleLockOn = 0;
}

export interface SimulationKernelOptions {
  /** Per-fighter: true = deterministic duel director drives commands, false = external commands. */
  readonly directors?: readonly [boolean, boolean];
  readonly seed?: number;
}

/** Snapshot layout for α-interpolated presentation (offsets into the snapshot Float64Array). */
export interface FighterSnapshotLayout {
  readonly rootPos: number;
  readonly rootQuat: number;
  readonly hipsPos: number;
  readonly boneQuats: number;
  readonly weaponCenter: number;
  readonly weaponQuat: number;
  readonly chainPoints: number;
  readonly chainPointCount: number;
}

export interface SnapshotLayout {
  readonly size: number;
  readonly fighters: readonly [FighterSnapshotLayout, FighterSnapshotLayout];
  readonly props: number; // per prop: x, z, tiltX, tiltZ
  readonly cameraPos: number;
  readonly cameraQuat: number;
  readonly quatSlots: Int32Array;
}

// Scratch (module-level, zero allocation in ticks)
const SQ = new Float64Array(64);
const SV = new Float64Array(64);

// ---------------------------------------------------------------------------
// SimulationKernel
// ---------------------------------------------------------------------------

export class SimulationKernel {
  readonly contract: DynamicSceneContract;
  readonly dt: number;
  readonly fighters: readonly [CompiledFighter, CompiledFighter];
  readonly signals = new KernelSignals();
  readonly layout: SnapshotLayout;
  readonly traceChannels: readonly string[];

  tick = 0;
  private accumulator = 0;
  private readonly seed: number;
  private readonly directorOn: [boolean, boolean];

  // ① state
  private readonly ctrl: [ControlState, ControlState] = [new ControlState(), new ControlState()];
  private readonly global = new GlobalControl();
  private readonly rng = new Uint32Array(3); // substreams: ① director, ② physics, ④ camera
  // ② state
  private readonly body: [FighterBody, FighterBody];
  private readonly props: PropBody[];
  // observations
  private readonly obs: [FighterObs, FighterObs] = [new FighterObs(), new FighterObs()];
  private obsCamYaw = 0;
  // ③ state
  private readonly motion: [FighterMotion, FighterMotion];
  // ④ state
  private readonly cam = new CameraRig();

  // Snapshots
  private snapPrev: Float64Array;
  private snapCurr: Float64Array;

  // VFX event ring (written at end of tick; presentation consumes)
  static readonly EVENT_STRIDE = 7; // tick, type, fighter, x, y, z, magnitude
  static readonly EVENT_CAP = 128;
  readonly eventRing = new Float64Array(SimulationKernel.EVENT_CAP * SimulationKernel.EVENT_STRIDE);
  eventCount = 0;

  private readonly packBuf: Float64Array;
  private readonly packWords: Uint32Array;
  private readonly maxSubsteps: number;

  constructor(contract: DynamicSceneContract, options: SimulationKernelOptions = {}) {
    this.contract = contract;
    this.dt = contract.fixedDt;
    this.maxSubsteps = contract.maxSubstepsPerFrame;
    this.seed = (options.seed ?? contract.seed) >>> 0;
    this.directorOn = [options.directors?.[0] ?? false, options.directors?.[1] ?? true];
    this.fighters = [compileFighter(contract.fighters[0]), compileFighter(contract.fighters[1])];
    const nProps = contract.props.length;
    this.body = [new FighterBody(nProps), new FighterBody(nProps)];
    this.props = contract.props.map(() => new PropBody());
    this.motion = [
      new FighterMotion(this.fighters[0].totalChainPoints),
      new FighterMotion(this.fighters[1].totalChainPoints),
    ];
    this.layout = this.buildLayout();
    this.snapPrev = new Float64Array(this.layout.size);
    this.snapCurr = new Float64Array(this.layout.size);
    this.traceChannels = this.buildTraceChannels();
    this.packBuf = new Float64Array(4096);
    this.packWords = new Uint32Array(this.packBuf.buffer);
    this.reset();
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  reset(): void {
    this.tick = 0;
    this.accumulator = 0;
    this.eventCount = 0;
    this.rng[0] = (this.seed ^ 0x9e3779b9) >>> 0;
    this.rng[1] = (this.seed ^ 0x85ebca6b) >>> 0;
    this.rng[2] = (this.seed ^ 0xc2b2ae35) >>> 0;
    this.global.lockOn = 1;
    this.global.userYaw = 0;
    this.global.userPitch = 0;
    for (let f = 0; f < 2; f++) {
      const spec = this.fighters[f].spec;
      const c = this.ctrl[f];
      const st = new ControlState();
      Object.assign(c, {
        ...st,
        poseFrom: c.poseFrom,
        clipPose: c.clipPose,
        pose: c.pose,
      });
      c.state = this.fighters[f].fsm.stateIds.indexOf(spec.fsm.initialState);
      c.hp = spec.maxHp;
      c.stamina = spec.maxStamina;
      c.desiredYaw = spec.spawn.yaw;
      const clip = this.fighters[f].clips[this.fighters[f].fsm.clip[c.state]];
      sampleClip(clip, 0, c.pose);
      c.poseFrom.set(c.pose);
      c.aiTimer = 0.4 + f * 0.2;
      const b = this.body[f];
      b.px = spec.spawn.position[0];
      b.pz = spec.spawn.position[2];
      b.prevPx = b.px;
      b.prevPz = b.pz;
      b.vx = 0;
      b.vz = 0;
      b.yaw = spec.spawn.yaw;
      b.lastHitSwing = -1;
      b.lastPropSwing.fill(-1);
      const o = this.obs[f];
      Object.assign(o, new FighterObs());
    }
    this.contract.props.forEach((pc, i) => {
      const p = this.props[i];
      Object.assign(p, new PropBody());
      p.px = pc.center[0];
      p.pz = pc.center[2];
      p.prevPx = p.px;
      p.prevPz = p.pz;
    });
    this.writeObservations();
    for (let f = 0; f < 2; f++) {
      this.weaponPose(f, true);
      this.initMotion(f);
    }
    Object.assign(this.cam, { ...new CameraRig(), pos: this.cam.pos, quat: this.cam.quat });
    this.cam.pos.fill(0);
    this.cam.quat.fill(0);
    this.domainCamera();
    this.measureSignals();
    this.writeSnapshot(this.snapCurr);
    this.snapPrev.set(this.snapCurr);
  }

  setDirector(fighter: 0 | 1, on: boolean): void {
    this.directorOn[fighter] = on;
  }

  isDirector(fighter: 0 | 1): boolean {
    return this.directorOn[fighter];
  }

  /**
   * Presentation-rate driver. Advances zero or more fixed ticks (clamped), pulling one input record per tick,
   * and returns α ∈ [0, 1) for `sampleInterpolated`.
   */
  advance(frameDt: number, provide: (tick: number, out: KernelTickInput) => void, scratch: KernelTickInput): number {
    const maxFrame = this.dt * this.maxSubsteps;
    this.accumulator += frameDt > maxFrame ? maxFrame : frameDt < 0 ? 0 : frameDt;
    let steps = 0;
    while (this.accumulator >= this.dt && steps < this.maxSubsteps) {
      clearTickInput(scratch);
      provide(this.tick, scratch);
      this.step(scratch);
      this.accumulator -= this.dt;
      steps++;
    }
    if (steps >= this.maxSubsteps && this.accumulator >= this.dt) this.accumulator = 0;
    return this.accumulator / this.dt;
  }

  /** One fixed tick: swap snapshots, then ① → ② → ③ → ④, then publish observations, signals and snapshot. */
  step(input: KernelTickInput): void {
    const t = this.snapPrev;
    this.snapPrev = this.snapCurr;
    this.snapCurr = t;

    this.domainControl(input); // ①
    this.domainPhysics(); // ②
    for (let f = 0; f < 2; f++) this.domainMotion(f); // ③
    this.domainCamera(); // ④

    this.writeObservations();
    this.measureSignals();
    this.tick++;
    this.writeSnapshot(this.snapCurr);
  }

  /** Lerp/nlerp prev→curr snapshot into `out` (length `layout.size`). */
  sampleInterpolated(alpha: number, out: Float64Array): void {
    const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    const p = this.snapPrev;
    const c = this.snapCurr;
    const n = this.layout.size;
    for (let i = 0; i < n; i++) out[i] = p[i] + (c[i] - p[i]) * a;
    const qs = this.layout.quatSlots;
    for (let k = 0; k < qs.length; k++) {
      const o = qs[k];
      const dot = p[o] * c[o] + p[o + 1] * c[o + 1] + p[o + 2] * c[o + 2] + p[o + 3] * c[o + 3];
      if (dot < 0) {
        for (let j = 0; j < 4; j++) out[o + j] = p[o + j] + (-c[o + j] - p[o + j]) * a;
      }
      qNormalize(out, o);
    }
  }

  // -------------------------------------------------------------------------
  // Read-only accessors for presentation / HUD
  // -------------------------------------------------------------------------

  stateId(f: 0 | 1): string {
    return this.fighters[f].fsm.stateIds[this.ctrl[f].state];
  }

  stateTime(f: 0 | 1): number {
    return this.ctrl[f].stateTime;
  }

  hp(f: 0 | 1): number {
    return this.ctrl[f].hp;
  }

  stamina(f: 0 | 1): number {
    return this.ctrl[f].stamina;
  }

  staggerGauge(f: 0 | 1): number {
    return this.ctrl[f].stagger;
  }

  isLockOn(): boolean {
    return this.global.lockOn === 1;
  }

  weaponHitActive(f: 0 | 1): boolean {
    return this.ctrl[f].hitActive === 1;
  }

  /** Normalized clip progress of the current state in [0, 1]. */
  stateProgress(f: 0 | 1): number {
    const c = this.ctrl[f];
    const d = this.fighters[f].fsm.duration[c.state];
    return Number.isNaN(d) ? 0 : clampN(c.stateTime / d, 0, 1);
  }

  /** Live weapon strike segment (A, B) of fighter f in world space. */
  weaponSegment(f: 0 | 1, out: Float64Array): void {
    const w = this.body[f].weapon;
    for (let i = 0; i < 6; i++) out[i] = w[10 + i];
  }

  /** Copy of camera clearance etc. for HUD. */
  get cameraYaw(): number {
    return this.cam.yaw;
  }

  // -------------------------------------------------------------------------
  // Domain ① · Control & Action FSM (writes ControlState + intents only)
  // -------------------------------------------------------------------------

  private guard(f: number, g: number): boolean {
    if (g < 0) return true;
    const name = this.fighters[f].fsm.guardNames[g];
    const c = this.ctrl[f];
    switch (name) {
      case 'hasStamina':
        return c.stamina >= 8;
      case 'comboWindow': {
        const clip = this.fighters[f].clips[this.fighters[f].fsm.clip[c.state]].spec;
        const d = this.fighters[f].fsm.duration[c.state];
        const u = Number.isNaN(d) ? 1 : c.stateTime / d;
        return u >= (clip.comboOpenT ?? 0);
      }
      case 'inRange':
        return this.obs[f].targetDist <= this.contract.directors[f].attackRangeM + 0.6;
      case 'cooldownReady':
        return c.aiCooldown <= 0;
      default:
        return false;
    }
  }

  /** Attempt one FSM transition on event `ev`. Returns true on transition. */
  private fire(f: number, ev: number): boolean {
    if (ev < 0) return false;
    const c = this.ctrl[f];
    const list = this.fighters[f].fsm.table[c.state][ev];
    for (let i = 0; i < list.length; i++) {
      const tr = list[i];
      if (this.guard(f, tr.guard)) {
        this.enterState(f, tr.to);
        return true;
      }
    }
    return false;
  }

  private enterState(f: number, s: number): void {
    const c = this.ctrl[f];
    const cf = this.fighters[f];
    c.poseFrom.set(c.pose);
    c.blendT = 0;
    const prevAttacking = cf.fsm.flags.attacking[c.state];
    c.state = s;
    c.stateTime = 0;
    c.prevU = 0;
    c.lastTransitionTick = this.tick;
    c.transitionsThisTick++;
    const clip = cf.clips[cf.fsm.clip[s]].spec;
    c.blendDur = cf.fsm.flags.hitstun[s] || cf.fsm.isDodge[s] ? 0.05 : prevAttacking ? 0.07 : 0.11;
    if (cf.fsm.flags.attacking[s]) {
      c.swingId++;
      this.pushEvent(KernelEventType.SLASH, f, 0, 0, 0, 1);
    }
    if (clip.staminaCost) c.stamina = Math.max(0, c.stamina - clip.staminaCost);
    if (cf.fsm.isDodge[s]) {
      const o = this.obs[f];
      let dx = c.moveX, dz = c.moveZ;
      let l = Math.sqrt(dx * dx + dz * dz);
      if (l < 0.2) {
        // Default evade: sidestep away from the opponent's weapon side (deterministic).
        const tx = o.targetX - o.selfX, tz = o.targetZ - o.selfZ;
        const tl = Math.sqrt(tx * tx + tz * tz) || 1;
        dx = -tz / tl - (tx / tl) * 0.4;
        dz = tx / tl - (tz / tl) * 0.4;
        l = Math.sqrt(dx * dx + dz * dz);
      }
      c.dodgeDirX = dx / l;
      c.dodgeDirZ = dz / l;
      const other = this.ctrl[1 - f];
      const ocf = this.fighters[1 - f];
      // Perfect dodge: evading while the opponent's strike is winding up or live.
      if (ocf.fsm.flags.attacking[other.state] || ocf.fsm.stateIds[other.state].startsWith('WINDUP')) {
        c.perfectDodgeTimer = 0.45;
        this.pushEvent(KernelEventType.PERFECT_DODGE, f, this.body[f].px, 1.0, this.body[f].pz, 1);
      }
    }
    if (cf.fsm.flags.staggered[s]) this.pushEvent(KernelEventType.STAGGER, f, this.body[f].px, 1.5, this.body[f].pz, 1);
  }

  private domainControl(input: KernelTickInput): void {
    const dt = this.dt;
    const g = this.global;
    if (input.toggleLockOn) g.lockOn = g.lockOn ? 0 : 1;
    if (input.toggleLockOn && !g.lockOn) g.userYaw = this.obsCamYaw;
    if (input.toggleLockOn && g.lockOn) g.userYaw = 0;
    g.userYaw += clampN(input.camYawDelta, -0.5, 0.5);
    g.userPitch = clampN(g.userPitch + clampN(input.camPitchDelta, -0.5, 0.5), -0.35, 0.45);
    if (g.lockOn) g.userYaw = clampN(g.userYaw, -1.4, 1.4);

    // Snapshot opponent states at tick start so both fighters see the same tick-(n-1) world.
    const s0 = this.ctrl[0].state;
    const s1 = this.ctrl[1].state;
    const st0 = this.ctrl[0].stateTime;
    const st1 = this.ctrl[1].stateTime;

    for (let f = 0; f < 2; f++) {
      const c = this.ctrl[f];
      const cf = this.fighters[f];
      const o = this.obs[f];
      const spec = cf.spec;
      c.transitionsThisTick = 0;

      // 1. Command source: director policy or external record (replayable inputQueue[n]).
      const cmd = input.cmd[f];
      if (this.directorOn[f]) this.director(f, cmd, f === 0 ? s1 : s0, f === 0 ? st1 : st0);
      c.moveX = clampN(cmd.moveX, -1, 1);
      c.moveZ = clampN(cmd.moveZ, -1, 1);
      if (cmd.action > 0 && cmd.action < ACTION_EVENT_NAME.length) {
        c.buffered = cmd.action;
        c.bufferTime = 0.32;
      }

      // 2. Apply observation side effects (damage / stagger) from tick n-1.
      if (o.damage > 0) c.hp = Math.max(0, c.hp - o.damage);
      let staggerBreak = false;
      if (o.stagger > 0 && !cf.fsm.flags.staggered[c.state]) {
        c.stagger += o.stagger;
        if (c.stagger >= spec.staggerThreshold) staggerBreak = true;
      }

      // 3. At most one transition per tick (P7): observation events > timeout > buffered input > locomotion.
      let moved = false;
      if (o.parried) moved = this.fire(f, cf.ev.parried);
      if (!moved && staggerBreak) {
        moved = this.fire(f, cf.ev.staggerBreak);
        if (moved) c.stagger = 0;
        else c.stagger = Math.min(c.stagger, spec.staggerThreshold);
      }
      if (!moved && o.hitKind === 2) moved = this.fire(f, cf.ev.heavyHit);
      if (!moved && o.hitKind >= 1) moved = this.fire(f, cf.ev.hit);
      if (!moved) {
        const d = cf.fsm.duration[c.state];
        if (!Number.isNaN(d) && c.stateTime >= d) moved = this.fire(f, cf.ev.timeout);
      }
      if (!moved && c.buffered > 0 && c.bufferTime > 0) {
        if (this.fire(f, cf.ev.actions[c.buffered])) {
          moved = true;
          c.buffered = 0;
          c.bufferTime = 0;
        }
      }
      const moveMag = Math.sqrt(c.moveX * c.moveX + c.moveZ * c.moveZ);
      if (!moved && moveMag > 0.12) moved = this.fire(f, cf.ev.move);
      if (!moved && moveMag <= 0.12) moved = this.fire(f, cf.ev.stop);
      if (c.bufferTime > 0) c.bufferTime -= dt;
      else c.buffered = 0;

      // 4. Sample action clip → pose intent (blended across transitions).
      const s = c.state;
      const clip = cf.clips[cf.fsm.clip[s]];
      const dur = clip.spec.durationS;
      const u = clip.spec.loop ? (c.stateTime / dur) % 1 : clampN(c.stateTime / dur, 0, 1);
      sampleClip(clip, u, c.clipPose);
      if (c.blendT < c.blendDur) {
        const w = smooth01(c.blendT / c.blendDur);
        for (let p = 0; p < N_POSE; p++) c.pose[p] = c.poseFrom[p] + (c.clipPose[p] - c.poseFrom[p]) * w;
        c.blendT += dt;
      } else {
        c.pose.set(c.clipPose);
      }

      // 5. Combat intents.
      const cs = clip.spec;
      c.hitActive = cf.fsm.flags.locksHitbox[s] && cs.hitWindow && u >= cs.hitWindow[0] && u <= cs.hitWindow[1] ? 1 : 0;
      c.parryActive = cf.fsm.flags.parrying[s] && cs.parryWindow && u >= cs.parryWindow[0] && u <= cs.parryWindow[1] ? 1 : 0;
      c.invulnerable = cf.fsm.flags.invulnerable[s];
      c.impactPulse = cs.impactT !== undefined && c.prevU < cs.impactT && u >= cs.impactT ? 1 : 0;
      c.prevU = u;

      // 6. Locomotion intents (desired velocity + facing). Never writes positions.
      const yaw = o.selfYaw;
      const tx = o.targetX - o.selfX;
      const tz = o.targetZ - o.selfZ;
      const faceTargetYaw = datan2(tx, tz);
      let dvx = 0, dvz = 0;
      let accel = spec.accelMS2;
      let wantYaw = c.desiredYaw;
      let turn = spec.turnRateRadS;
      if (cf.fsm.isDodge[s]) {
        const rm = cs.rootMotion;
        const live = rm && u >= rm.window[0] && u <= rm.window[1];
        const sp = live ? rm.velocity[2] : 0;
        dvx = c.dodgeDirX * sp;
        dvz = c.dodgeDirZ * sp;
        accel = 60;
        wantYaw = faceTargetYaw;
        turn = spec.turnRateRadS * 0.5;
      } else if (cf.fsm.flags.hitstun[s] || cf.fsm.flags.staggered[s]) {
        accel = 7.5; // friction-only: knockback velocity decays
        turn = 0.6;
      } else if (cs.rootMotion) {
        const rm = cs.rootMotion;
        const live = u >= rm.window[0] && u <= rm.window[1];
        if (live) {
          const sy = dsin(yaw), cy = dcos(yaw);
          // body (+X left, +Z fwd) → world
          dvx = rm.velocity[0] * cy + rm.velocity[2] * sy;
          dvz = -rm.velocity[0] * sy + rm.velocity[2] * cy;
          const dist = o.targetDist;
          const minGap = cf.spec.collider.radius + this.fighters[1 - f].spec.collider.radius + 0.25;
          if (dist < minGap + 0.3) {
            dvx *= 0.2;
            dvz *= 0.2;
          }
        }
        accel = 30;
        wantYaw = faceTargetYaw;
        turn = cf.fsm.flags.attacking[s] && c.hitActive ? spec.turnRateRadS * 0.35 : spec.turnRateRadS;
      } else if (cf.fsm.flags.canMove[s]) {
        dvx = c.moveX * spec.moveSpeedMS;
        dvz = c.moveZ * spec.moveSpeedMS;
        if (this.global.lockOn || f === 1 || moveMag < 0.12) wantYaw = faceTargetYaw;
        else wantYaw = datan2(c.moveX, c.moveZ);
      } else {
        wantYaw = faceTargetYaw;
        if (cf.fsm.flags.attacking[s]) turn = spec.turnRateRadS * 0.45;
      }
      c.desiredVX = dvx;
      c.desiredVZ = dvz;
      c.accel = accel;
      c.desiredYaw = wantYaw;
      c.turnRate = turn;

      // 7. Gauges & timers.
      if (!cf.fsm.flags.attacking[s] && !cf.fsm.isDodge[s]) c.stamina = Math.min(spec.maxStamina, c.stamina + spec.staminaRegenPerS * dt);
      if (c.perfectDodgeTimer > 0) c.perfectDodgeTimer -= dt;
      if (c.aiCooldown > 0) c.aiCooldown -= dt;
      c.stateTime += dt;
    }
  }

  /** Deterministic duel director (Domain ① policy, PRNG substream 0). Writes only the command record. */
  private director(f: number, cmd: FighterCommand, otherState: number, otherTime: number): void {
    const prof: DuelDirectorProfile = this.contract.directors[f];
    const c = this.ctrl[f];
    const o = this.obs[f];
    const cf = this.fighters[f];
    const ocf = this.fighters[1 - f];
    const dt = this.dt;
    const oid = ocf.fsm.stateIds[otherState];
    const myId = cf.fsm.stateIds[c.state];
    const dx = o.targetX - o.selfX, dz = o.targetZ - o.selfZ;
    const dist = o.targetDist || 1e-6;
    const nx = dx / dist, nz = dz / dist;
    cmd.action = 0;
    cmd.moveX = 0;
    cmd.moveZ = 0;
    c.aiTimer -= dt;

    // Defensive reactions to telegraphed opponent attacks.
    if (f === 0) {
      if (oid === 'WINDUP_SLAM' && otherTime > 0.32 && otherTime < 0.36 && dist < 4.2) {
        if (prngNext(this.rng, 0) < prof.dodgeChance) {
          cmd.action = KernelAction.DODGE;
          cmd.moveX = -nz;
          cmd.moveZ = nx;
          return;
        }
      }
      if (oid === 'SWEEP_STRIKE' && otherTime > 0.12 && otherTime < 0.14 && dist < 3.6) {
        if (prngNext(this.rng, 0) < prof.parryChance) {
          cmd.action = KernelAction.PARRY;
          return;
        }
      }
    }

    // Combo continuation: press exactly on the tick the combo window opens.
    if (c.aiCombo > 0 && cf.fsm.flags.attacking[c.state]) {
      const clip = cf.clips[cf.fsm.clip[c.state]].spec;
      const open = (clip.comboOpenT ?? 1) * clip.durationS;
      if (c.stateTime >= open && c.stateTime - dt < open) {
        cmd.action = c.aiCombo === 1 && c.aiFinisher ? KernelAction.HEAVY : KernelAction.LIGHT;
        c.aiCombo--;
      }
      return;
    }
    if (cf.fsm.flags.attacking[c.state] || myId === 'DODGE' || cf.fsm.flags.hitstun[c.state] || cf.fsm.flags.staggered[c.state]) return;

    // Strafing orbit (pillar orbit in auto-fight).
    if (c.aiStrafeTime > 0) {
      c.aiStrafeTime -= dt;
      const keep = (dist - prof.preferredRangeM) * 0.8;
      cmd.moveX = -nz * c.aiStrafe + nx * keep;
      cmd.moveZ = nx * c.aiStrafe + nz * keep;
      return;
    }

    if (dist > prof.attackRangeM) {
      const sp = dist > prof.attackRangeM + 1.5 ? 1 : 0.7;
      cmd.moveX = nx * sp;
      cmd.moveZ = nz * sp;
      return;
    }
    if (dist < prof.preferredRangeM - 0.6) {
      cmd.moveX = -nx * 0.6;
      cmd.moveZ = -nz * 0.6;
    }
    if (c.aiTimer > 0) return;
    c.aiTimer = prof.decisionIntervalS * (0.75 + 0.5 * prngNext(this.rng, 0));
    if (prngNext(this.rng, 0) < prof.strafeChance) {
      c.aiStrafe = prngNext(this.rng, 0) < 0.5 ? -0.85 : 0.85;
      c.aiStrafeTime = 0.9 + prngNext(this.rng, 0) * 0.8;
      return;
    }
    let total = 0;
    for (const a of prof.actionWeights) total += a.weight;
    let r = prngNext(this.rng, 0) * total;
    let pick = prof.actionWeights[0].event;
    for (const a of prof.actionWeights) {
      r -= a.weight;
      if (r <= 0) {
        pick = a.event;
        break;
      }
    }
    if (pick === 'combo') {
      cmd.action = KernelAction.LIGHT;
      c.aiFinisher = prngNext(this.rng, 0) < 0.4 ? 1 : 0; // L,L,L(,H finisher)
      c.aiCombo = 2 + c.aiFinisher;
      return;
    }
    const code = ACTION_EVENT_NAME.indexOf(pick);
    if (code > 0) {
      cmd.action = code;
      if (f === 1) c.aiCooldown = 0.6;
    }
  }

  // -------------------------------------------------------------------------
  // Domain ② · Physics & Collision (writes bodies, contacts, weapon colliders, observations)
  // -------------------------------------------------------------------------

  private domainPhysics(): void {
    const dt = this.dt;
    const C = this.contract;
    // Clear per-tick observation impulses written by ② this tick.
    for (let f = 0; f < 2; f++) {
      const o = this.obs[f];
      o.hitKind = 0;
      o.damage = 0;
      o.stagger = 0;
      o.parried = 0;
      o.parrySuccess = 0;
      o.perfectDodge = 0;
      o.hitConfirmed = 0;
    }

    // Velocity control from ① intents + yaw integration.
    for (let f = 0; f < 2; f++) {
      const b = this.body[f];
      const c = this.ctrl[f];
      b.prevPx = b.px;
      b.prevPz = b.pz;
      let dvx = c.desiredVX - b.vx;
      let dvz = c.desiredVZ - b.vz;
      const l = Math.sqrt(dvx * dvx + dvz * dvz);
      const maxDv = c.accel * dt;
      if (l > maxDv) {
        dvx *= maxDv / l;
        dvz *= maxDv / l;
      }
      b.vx += dvx;
      b.vz += dvz;
      const dy = wrapAngle(c.desiredYaw - b.yaw);
      const maxTurn = c.turnRate * dt;
      b.yaw = wrapAngle(b.yaw + clampN(dy, -maxTurn, maxTurn));
    }
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      p.prevPx = p.px;
      p.prevPz = p.pz;
    }

    // Substepped integration with swept CCD against statics, then projection.
    const nSub = C.physicsSubsteps;
    const h = dt / nSub;
    for (let s = 0; s < nSub; s++) {
      for (let f = 0; f < 2; f++) {
        const b = this.body[f];
        const r = this.fighters[f].spec.collider.radius;
        this.sweepBody(b, b.px + b.vx * h, b.pz + b.vz * h, r, 0);
      }
      for (let i = 0; i < this.props.length; i++) {
        const p = this.props[i];
        if (p.asleep) continue;
        const pc = C.props[i];
        const sp = Math.sqrt(p.vx * p.vx + p.vz * p.vz);
        const dec = pc.frictionDecel * h;
        if (sp <= dec) {
          p.vx = 0;
          p.vz = 0;
        } else {
          p.vx -= (p.vx / sp) * dec;
          p.vz -= (p.vz / sp) * dec;
        }
        this.sweepBody(p, p.px + p.vx * h, p.pz + p.vz * h, pc.radius, pc.restitution);
      }
      for (let it = 0; it < 4; it++) this.resolveOverlaps(it === 3);
    }

    // Prop tilt springs + sleep.
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      const pc = C.props[i];
      const k = 55, cdamp = 5.5;
      p.tiltVX += (-k * p.tiltX - cdamp * p.tiltVX) * dt;
      p.tiltVZ += (-k * p.tiltZ - cdamp * p.tiltVZ) * dt;
      p.tiltX += p.tiltVX * dt;
      p.tiltZ += p.tiltVZ * dt;
      const sp = Math.sqrt(p.vx * p.vx + p.vz * p.vz);
      const tiltE = p.tiltX * p.tiltX + p.tiltZ * p.tiltZ + 0.02 * (p.tiltVX * p.tiltVX + p.tiltVZ * p.tiltVZ);
      if (sp < pc.sleepSpeed && tiltE < 1e-6) {
        p.vx = 0;
        p.vz = 0;
        p.tiltX = 0;
        p.tiltZ = 0;
        p.tiltVX = 0;
        p.tiltVZ = 0;
        p.asleep = 1;
      }
    }

    // Weapon kinematic colliders (from ① pose intent + authoritative root pose).
    for (let f = 0; f < 2; f++) this.weaponPose(f, false);

    // Swept strikes and shockwaves.
    for (let f = 0; f < 2; f++) {
      const c = this.ctrl[f];
      if (c.hitActive) this.strike(f);
      if (c.impactPulse) this.shockwave(f);
    }
  }

  /** Swept circle motion of a body vs pillars and arena boundary (CCD), sliding along contact tangents. */
  private sweepBody(b: { px: number; pz: number; vx: number; vz: number }, nx: number, nz: number, r: number, rest: number): void {
    const C = this.contract;
    let x0 = b.px, z0 = b.pz;
    let x1 = nx, z1 = nz;
    for (let iter = 0; iter < 3; iter++) {
      let bestT = 2;
      let bnx = 0, bnz = 0;
      const mx = x1 - x0, mz = z1 - z0;
      const mm = mx * mx + mz * mz;
      if (mm < 1e-24) break;
      for (let k = 0; k < C.pillars.length; k++) {
        const pl = C.pillars[k];
        const R = pl.radius + r;
        const fx = x0 - pl.center[0], fz = z0 - pl.center[2];
        const bq = fx * mx + fz * mz;
        const cq = fx * fx + fz * fz - R * R;
        if (cq < 0) continue; // already touching/inside: projection handles it
        if (bq >= 0) continue; // moving away
        const disc = bq * bq - mm * cq;
        if (disc < 0) continue;
        const t = (-bq - Math.sqrt(disc)) / mm;
        if (t >= 0 && t <= 1 && t < bestT) {
          bestT = t;
          const hx = fx + mx * t, hz = fz + mz * t;
          const hl = Math.sqrt(hx * hx + hz * hz) || 1;
          bnx = hx / hl;
          bnz = hz / hl;
        }
      }
      {
        const Rb = C.arena.radius - r;
        const fx = x0 - C.arena.center[0], fz = z0 - C.arena.center[2];
        const ex = fx + mx, ez = fz + mz;
        if (ex * ex + ez * ez > Rb * Rb && fx * fx + fz * fz <= Rb * Rb) {
          const bq = fx * mx + fz * mz;
          const cq = fx * fx + fz * fz - Rb * Rb;
          const disc = bq * bq - mm * cq;
          const t = (-bq + Math.sqrt(disc > 0 ? disc : 0)) / mm;
          if (t >= 0 && t <= 1 && t < bestT) {
            bestT = t;
            const hx = fx + mx * t, hz = fz + mz * t;
            const hl = Math.sqrt(hx * hx + hz * hz) || 1;
            bnx = -hx / hl;
            bnz = -hz / hl;
          }
        }
      }
      if (bestT > 1) {
        x0 = x1;
        z0 = z1;
        break;
      }
      // Advance to contact, cancel the normal component of the remaining motion and of velocity.
      const cx = x0 + mx * bestT, cz = z0 + mz * bestT;
      const remX = mx * (1 - bestT), remZ = mz * (1 - bestT);
      const rn = remX * bnx + remZ * bnz;
      x0 = cx;
      z0 = cz;
      x1 = cx + remX - (rn < 0 ? rn * bnx : 0);
      z1 = cz + remZ - (rn < 0 ? rn * bnz : 0);
      const vn = b.vx * bnx + b.vz * bnz;
      if (vn < 0) {
        b.vx -= (1 + rest) * vn * bnx;
        b.vz -= (1 + rest) * vn * bnz;
      }
    }
    b.px = x0;
    b.pz = z0;
  }

  private resolveOverlaps(finalPass: boolean): void {
    const C = this.contract;
    const f0 = this.body[0], f1 = this.body[1];
    const r0 = this.fighters[0].spec.collider.radius, r1 = this.fighters[1].spec.collider.radius;
    const m0 = this.fighters[0].spec.collider.mass, m1 = this.fighters[1].spec.collider.mass;
    // fighter-fighter
    this.separatePair(f0, r0, m0, f1, r1, m1, 0, false);
    // fighter-prop (fighters push props; momentum transfer)
    for (let f = 0; f < 2; f++) {
      const b = this.body[f];
      const r = this.fighters[f].spec.collider.radius;
      const m = this.fighters[f].spec.collider.mass;
      for (let i = 0; i < this.props.length; i++) {
        const pc = C.props[i];
        this.separatePair(b, r, m, this.props[i], pc.radius, pc.mass, pc.restitution, true, i);
      }
    }
    // prop-prop
    for (let i = 0; i < this.props.length; i++) {
      for (let j = i + 1; j < this.props.length; j++) {
        const a = C.props[i], bb = C.props[j];
        this.separatePair(this.props[i], a.radius, a.mass, this.props[j], bb.radius, bb.mass, a.restitution, true, j);
      }
    }
    // statics last
    for (let f = 0; f < 2; f++) this.projectStatic(this.body[f], this.fighters[f].spec.collider.radius);
    for (let i = 0; i < this.props.length; i++) this.projectStatic(this.props[i], C.props[i].radius);
    if (finalPass) {
      // Pinned fighter against a static: push the other body fully, then re-project statics.
      const dx = f1.px - f0.px, dz = f1.pz - f0.pz;
      const d = Math.sqrt(dx * dx + dz * dz);
      const pen = r0 + r1 - d;
      if (pen > 0 && d > 1e-9) {
        f1.px += (dx / d) * pen;
        f1.pz += (dz / d) * pen;
        this.projectStatic(f1, r1);
      }
    }
  }

  private separatePair(
    a: { px: number; pz: number; vx: number; vz: number },
    ra: number,
    ma: number,
    b: { px: number; pz: number; vx: number; vz: number; asleep?: number; lastImpactTime?: number },
    rb: number,
    mb: number,
    rest: number,
    bIsProp: boolean,
    propIndex = -1,
  ): void {
    const dx = b.px - a.px, dz = b.pz - a.pz;
    const d2 = dx * dx + dz * dz;
    const R = ra + rb;
    if (d2 >= R * R) return;
    const d = Math.sqrt(d2);
    const nx = d > 1e-9 ? dx / d : 1;
    const nz = d > 1e-9 ? dz / d : 0;
    const pen = R - d;
    const wa = mb / (ma + mb);
    const wb = ma / (ma + mb);
    a.px -= nx * pen * wa;
    a.pz -= nz * pen * wa;
    b.px += nx * pen * wb;
    b.pz += nz * pen * wb;
    const vrel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
    if (vrel < 0) {
      const j = (-(1 + rest) * vrel) / (1 / ma + 1 / mb);
      a.vx -= (j / ma) * nx;
      a.vz -= (j / ma) * nz;
      b.vx += (j / mb) * nx;
      b.vz += (j / mb) * nz;
      if (bIsProp && propIndex >= 0) {
        const p = b as PropBody;
        if (j > 8) {
          p.asleep = 0;
          p.tiltVX += (nz * j) / mb * 1.6;
          p.tiltVZ += (-nx * j) / mb * 1.6;
          if (this.tick * this.dt - p.lastImpactTime > 0.25) {
            this.pushEvent(KernelEventType.PROP_IMPACT, -1, p.px, 0.8, p.pz, j);
          }
          p.lastImpactTime = this.tick * this.dt;
        }
      }
    }
    if (bIsProp) (b as PropBody).asleep = 0;
  }

  private projectStatic(b: { px: number; pz: number; vx: number; vz: number }, r: number): void {
    const C = this.contract;
    for (let k = 0; k < C.pillars.length; k++) {
      const pl = C.pillars[k];
      const dx = b.px - pl.center[0], dz = b.pz - pl.center[2];
      const R = pl.radius + r;
      const d2 = dx * dx + dz * dz;
      if (d2 < R * R) {
        const d = Math.sqrt(d2) || 1e-9;
        const nx = dx / d, nz = dz / d;
        b.px = pl.center[0] + nx * R;
        b.pz = pl.center[2] + nz * R;
        const vn = b.vx * nx + b.vz * nz;
        if (vn < 0) {
          b.vx -= vn * nx;
          b.vz -= vn * nz;
        }
      }
    }
    const Rb = C.arena.radius - r;
    const dx = b.px - C.arena.center[0], dz = b.pz - C.arena.center[2];
    const d2 = dx * dx + dz * dz;
    if (d2 > Rb * Rb) {
      const d = Math.sqrt(d2);
      b.px = C.arena.center[0] + (dx / d) * Rb;
      b.pz = C.arena.center[2] + (dz / d) * Rb;
      const vn = (b.vx * dx + b.vz * dz) / d;
      if (vn > 0) {
        b.vx -= (vn * dx) / d;
        b.vz -= (vn * dz) / d;
      }
    }
  }

  /**
   * Torso forward kinematics from (root pose, pose intent): writes root/hips/spine/chest world P (SV) & Q (SQ).
   * Shared verbatim by ② (weapon collider) and ③ (skeleton) so both agree on the chest frame.
   * SQ: root 0, hips 4, spine 8, chest 12. SV: hips 0, spine 3, chest 6.
   */
  private torsoFK(f: number, px: number, pz: number, yaw: number, pose: Float64Array): void {
    const off = this.fighters[f].offsets;
    qFromYawPitchRoll(SQ, 0, yaw, 0, 0);
    qFromYawPitchRoll(SQ, 16, pose[P_HYAW], pose[P_HPITCH], pose[P_HROLL]);
    qMul(SQ, 4, SQ, 0, SQ, 16);
    SV[0] = px;
    SV[1] = off[B_HIPS * 3 + 1] - pose[P_HIPDROP];
    SV[2] = pz;
    qFromYawPitchRoll(SQ, 16, pose[P_CYAW] * 0.4, pose[P_CPITCH] * 0.4, 0);
    qMul(SQ, 8, SQ, 4, SQ, 16);
    qRotate(SV, 9, SQ, 4, off[B_SPINE * 3], off[B_SPINE * 3 + 1], off[B_SPINE * 3 + 2]);
    SV[3] = SV[0] + SV[9];
    SV[4] = SV[1] + SV[10];
    SV[5] = SV[2] + SV[11];
    qFromYawPitchRoll(SQ, 16, pose[P_CYAW] * 0.6, pose[P_CPITCH] * 0.6, 0);
    qMul(SQ, 12, SQ, 8, SQ, 16);
    qRotate(SV, 9, SQ, 8, off[B_CHEST * 3], off[B_CHEST * 3 + 1], off[B_CHEST * 3 + 2]);
    SV[6] = SV[3] + SV[9];
    SV[7] = SV[4] + SV[10];
    SV[8] = SV[5] + SV[11];
  }

  /** Domain ② weapon collider: primary grip anchor in chest frame + weapon direction in body frame. */
  private weaponPose(f: number, init: boolean): void {
    const b = this.body[f];
    const c = this.ctrl[f];
    const w = b.weapon;
    const ws = this.fighters[f].spec.weapon;
    const pose = c.pose;
    if (!init) for (let i = 0; i < 6; i++) w[16 + i] = w[10 + i];
    this.torsoFK(f, b.px, b.pz, b.yaw, pose);
    qRotate(SV, 12, SQ, 12, pose[P_GX], pose[P_GX + 1], pose[P_GX + 2]);
    const ax = SV[6] + SV[12], ay = SV[7] + SV[13], az = SV[8] + SV[14];
    const wy = pose[P_WYAW], wp = pose[P_WPITCH];
    const cwp = dcos(wp);
    qRotate(SV, 15, SQ, 0, dsin(wy) * cwp, dsin(wp), dcos(wy) * cwp);
    const dx = SV[15], dy = SV[16], dz = SV[17];
    w[7] = dx;
    w[8] = dy;
    w[9] = dz;
    w[0] = ax - dx * ws.gripPrimaryY;
    w[1] = ay - dy * ws.gripPrimaryY;
    w[2] = az - dz * ws.gripPrimaryY;
    // Orientation basis: +Y along shaft, +X = normalize(up × y) (or forward × y when near-vertical).
    let hx = 0, hy = 1, hz = 0;
    if (dy > 0.9 || dy < -0.9) {
      hx = dsin(b.yaw);
      hy = 0;
      hz = dcos(b.yaw);
    }
    let xx = hy * dz - hz * dy, xy = hz * dx - hx * dz, xz = hx * dy - hy * dx;
    const xl = Math.sqrt(xx * xx + xy * xy + xz * xz) || 1;
    xx /= xl;
    xy /= xl;
    xz /= xl;
    const zx = xy * dz - xz * dy, zy = xz * dx - xx * dz, zz = xx * dy - xy * dx;
    qFromBasis(w, 3, xx, xy, xz, dx, dy, dz, zx, zy, zz);
    w[10] = w[0] + dx * ws.strikeRangeY[0];
    w[11] = w[1] + dy * ws.strikeRangeY[0];
    w[12] = w[2] + dz * ws.strikeRangeY[0];
    w[13] = w[0] + dx * ws.strikeRangeY[1];
    w[14] = w[1] + dy * ws.strikeRangeY[1];
    w[15] = w[2] + dz * ws.strikeRangeY[1];
    w[22] = w[0] + dx * ws.gripSecondaryY;
    w[23] = w[1] + dy * ws.gripSecondaryY;
    w[24] = w[2] + dz * ws.gripSecondaryY;
    w[25] = ax;
    w[26] = ay;
    w[27] = az;
    if (init) for (let i = 0; i < 6; i++) w[16 + i] = w[10 + i];
  }

  /** Swept weapon segment vs opponent capsule and props. */
  private strike(f: number): void {
    const t = 1 - f;
    const b = this.body[f];
    const tb = this.body[t];
    const c = this.ctrl[f];
    const tc = this.ctrl[t];
    const cf = this.fighters[f];
    const tcf = this.fighters[t];
    const w = b.weapon;
    const clip = cf.clips[cf.fsm.clip[c.state]].spec;
    const wr = cf.spec.weapon.radius;
    if (b.lastHitSwing !== c.swingId) {
      const tr = tcf.spec.collider.radius;
      const th = tcf.spec.collider.height;
      const hit = this.sweptSegVsCapsule(w, tb.px, tb.pz, tr, th, wr);
      if (hit >= 0) {
        b.lastHitSwing = c.swingId;
        const hx = SV[40], hy = SV[41], hz = SV[42];
        const to = this.obs[t];
        const fo = this.obs[f];
        if (tc.invulnerable) {
          to.perfectDodge = 1;
        } else if (tc.parryActive) {
          fo.parried = 1;
          to.parrySuccess = 1;
          this.pushEvent(KernelEventType.PARRY, t, hx, hy, hz, 1);
          this.cam.shakeAmp += 0.012;
        } else {
          const heavy = clip.heavy === true;
          to.hitKind = heavy ? 2 : 1;
          to.damage += clip.damage ?? 0;
          to.stagger += clip.staggerDamage ?? 0;
          fo.hitConfirmed = 1;
          let nx = tb.px - b.px, nz = tb.pz - b.pz;
          const nl = Math.sqrt(nx * nx + nz * nz) || 1;
          nx /= nl;
          nz /= nl;
          const imp = (clip.knockbackImpulse ?? 0) / tcf.spec.collider.mass;
          tb.vx += nx * imp;
          tb.vz += nz * imp;
          this.pushEvent(heavy ? KernelEventType.HEAVY_HIT : KernelEventType.HIT, t, hx, hy, hz, clip.damage ?? 1);
          this.cam.shakeAmp += heavy ? 0.03 : 0.012;
        }
      }
    }
    for (let i = 0; i < this.props.length; i++) {
      if (b.lastPropSwing[i] === c.swingId) continue;
      const pc = this.contract.props[i];
      const p = this.props[i];
      if (this.sweptSegVsCapsule(w, p.px, p.pz, pc.radius, pc.height, wr) >= 0) {
        b.lastPropSwing[i] = c.swingId;
        let nx = p.px - b.px, nz = p.pz - b.pz;
        const nl = Math.sqrt(nx * nx + nz * nz) || 1;
        nx /= nl;
        nz /= nl;
        const j = (clip.knockbackImpulse ?? 200) * 0.5;
        this.kickProp(i, nx, nz, j);
      }
    }
  }

  private kickProp(i: number, nx: number, nz: number, j: number): void {
    const pc = this.contract.props[i];
    const p = this.props[i];
    p.asleep = 0;
    p.vx += (nx * j) / pc.mass;
    p.vz += (nz * j) / pc.mass;
    p.tiltVX += (nz * j) / pc.mass * 2.2;
    p.tiltVZ += (-nx * j) / pc.mass * 2.2;
    p.lastImpactTime = this.tick * this.dt;
    this.pushEvent(KernelEventType.PROP_IMPACT, -1, p.px, 0.8, p.pz, j);
  }

  /** Ground-impact shockwave at the weapon striking tip. */
  private shockwave(f: number): void {
    const cf = this.fighters[f];
    const c = this.ctrl[f];
    const clip = cf.clips[cf.fsm.clip[c.state]].spec;
    const w = this.body[f].weapon;
    const ox = w[13], oz = w[15];
    const R = clip.impactRadius ?? 2;
    const J = clip.impactImpulse ?? 0;
    this.pushEvent(KernelEventType.SHOCKWAVE, f, ox, 0.02, oz, R);
    this.cam.shakeAmp += 0.045;
    const t = 1 - f;
    const tb = this.body[t];
    const tcf = this.fighters[t];
    const tc = this.ctrl[t];
    {
      let dx = tb.px - ox, dz = tb.pz - oz;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < R + tcf.spec.collider.radius && this.body[f].lastHitSwing !== c.swingId) {
        const to = this.obs[t];
        if (tc.invulnerable) {
          to.perfectDodge = 1;
        } else {
          this.body[f].lastHitSwing = c.swingId;
          if (d > 1e-6) {
            dx /= d;
            dz /= d;
          } else {
            dx = 1;
            dz = 0;
          }
          const fall = 1 - 0.5 * clampN(d / R, 0, 1);
          to.hitKind = clip.heavy ? 2 : 1;
          to.damage += (clip.damage ?? 0) * fall;
          to.stagger += (clip.staggerDamage ?? 0) * fall;
          this.obs[f].hitConfirmed = 1;
          const imp = (J * fall) / tcf.spec.collider.mass;
          tb.vx += dx * imp;
          tb.vz += dz * imp;
          this.pushEvent(KernelEventType.HEAVY_HIT, t, tb.px, 1.0, tb.pz, to.damage);
        }
      }
    }
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      let dx = p.px - ox, dz = p.pz - oz;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < R + this.contract.props[i].radius && d > 1e-6) {
        dx /= d;
        dz /= d;
        this.kickProp(i, dx, dz, J * 0.35 * (1 - 0.6 * clampN(d / R, 0, 1)));
      }
    }
  }

  /**
   * Swept segment (prev A,B → curr A,B; 5 samples) vs vertical capsule. Returns sample index of first hit or -1.
   * Hit point written to SV[40..42].
   */
  private sweptSegVsCapsule(w: Float64Array, cx: number, cz: number, cr: number, ch: number, wr: number): number {
    const R = cr + wr;
    for (let k = 0; k <= 4; k++) {
      const s = k / 4;
      const ax = w[16] + (w[10] - w[16]) * s;
      const ay = w[17] + (w[11] - w[17]) * s;
      const az = w[18] + (w[12] - w[18]) * s;
      const bx = w[19] + (w[13] - w[19]) * s;
      const by = w[20] + (w[14] - w[20]) * s;
      const bz = w[21] + (w[15] - w[21]) * s;
      const d = segSegDist(ax, ay, az, bx, by, bz, cx, cr, cz, cx, ch - cr, cz);
      if (d <= R) {
        SV[40] = SEG_P[0];
        SV[41] = SEG_P[1];
        SV[42] = SEG_P[2];
        return k;
      }
    }
    return -1;
  }

  private writeObservations(): void {
    for (let f = 0; f < 2; f++) {
      const o = this.obs[f];
      const b = this.body[f];
      const tb = this.body[1 - f];
      o.selfX = b.px;
      o.selfZ = b.pz;
      o.selfYaw = b.yaw;
      o.targetX = tb.px;
      o.targetZ = tb.pz;
      const dx = tb.px - b.px, dz = tb.pz - b.pz;
      o.targetDist = Math.sqrt(dx * dx + dz * dz);
    }
    this.obsCamYaw = this.cam.yaw;
  }

  // -------------------------------------------------------------------------
  // Domain ③ · Motion, IK & Secondary PBD (writes bone poses, feet, chains)
  // -------------------------------------------------------------------------

  private fkBone(m: FighterMotion, off: Float64Array, i: number): void {
    const p = HUMANOID_BONE_PARENT[i];
    if (p < 0) {
      // Hips: position fixed by torsoFK into worldP already; orientation = root * local
      qMul(m.worldQ, i * 4, m.rootQ, 0, m.localQ, i * 4);
      return;
    }
    qMul(m.worldQ, i * 4, m.worldQ, p * 4, m.localQ, i * 4);
    qRotate(m.worldP, i * 3, m.worldQ, p * 4, off[i * 3], off[i * 3 + 1], off[i * 3 + 2]);
    m.worldP[i * 3] += m.worldP[p * 3];
    m.worldP[i * 3 + 1] += m.worldP[p * 3 + 1];
    m.worldP[i * 3 + 2] += m.worldP[p * 3 + 2];
  }

  /**
   * Analytic two-bone IK (hinge) for bones u (upper) → mid, effector at (0, -effLen, 0) in mid frame.
   * Writes localQ[u], localQ[mid] and FKs both. Pole is a world-space hint for the bend direction.
   */
  private twoBoneIK(
    m: FighterMotion,
    off: Float64Array,
    u: number,
    mid: number,
    effLen: number,
    tx: number, ty: number, tz: number,
    polx: number, poly: number, polz: number,
  ): void {
    const a = -off[mid * 3 + 1];
    const bLen = effLen;
    const P0x = m.worldP[u * 3], P0y = m.worldP[u * 3 + 1], P0z = m.worldP[u * 3 + 2];
    let dx = tx - P0x, dy = ty - P0y, dz = tz - P0z;
    let dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < 1e-9) {
      dx = 0;
      dy = -1;
      dz = 0;
      dist = 1e-9;
    }
    dx /= dist;
    dy /= dist;
    dz /= dist;
    const maxR = (a + bLen) * 0.99999;
    const minR = Math.abs(a - bLen) + 1e-4;
    const L = dist > maxR ? maxR : dist < minR ? minR : dist;
    // pole ⟂ dir
    const pd = polx * dx + poly * dy + polz * dz;
    let ppx = polx - dx * pd, ppy = poly - dy * pd, ppz = polz - dz * pd;
    let pl = Math.sqrt(ppx * ppx + ppy * ppy + ppz * ppz);
    if (pl < 1e-6) {
      ppx = -dz;
      ppy = 0;
      ppz = dx;
      pl = Math.sqrt(ppx * ppx + ppz * ppz) || 1;
    }
    ppx /= pl;
    ppy /= pl;
    ppz /= pl;
    const cosA = clampN((a * a + L * L - bLen * bLen) / (2 * a * L), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    const Kx = P0x + a * (dx * cosA + ppx * sinA);
    const Ky = P0y + a * (dy * cosA + ppy * sinA);
    const Kz = P0z + a * (dz * cosA + ppz * sinA);
    // Upper basis
    const yUx = (P0x - Kx) / a, yUy = (P0y - Ky) / a, yUz = (P0z - Kz) / a;
    const pdu = ppx * yUx + ppy * yUy + ppz * yUz;
    let zUx = ppx - yUx * pdu, zUy = ppy - yUy * pdu, zUz = ppz - yUz * pdu;
    const zl = Math.sqrt(zUx * zUx + zUy * zUy + zUz * zUz) || 1;
    zUx /= zl;
    zUy /= zl;
    zUz /= zl;
    const xUx = yUy * zUz - yUz * zUy, xUy = yUz * zUx - yUx * zUz, xUz = yUx * zUy - yUy * zUx;
    qFromBasis(SQ, 20, xUx, xUy, xUz, yUx, yUy, yUz, zUx, zUy, zUz);
    // Lower basis (shared hinge axis xU)
    const Tcx = P0x + dx * L, Tcy = P0y + dy * L, Tcz = P0z + dz * L;
    const yLx = (Kx - Tcx) / bLen, yLy = (Ky - Tcy) / bLen, yLz = (Kz - Tcz) / bLen;
    const zLx = xUy * yLz - xUz * yLy, zLy = xUz * yLx - xUx * yLz, zLz = xUx * yLy - xUy * yLx;
    qFromBasis(SQ, 24, xUx, xUy, xUz, yLx, yLy, yLz, zLx, zLy, zLz);
    const parent = HUMANOID_BONE_PARENT[u];
    qConjMul(m.localQ, u * 4, m.worldQ, parent * 4, SQ, 20);
    qNormalize(m.localQ, u * 4);
    qConjMul(m.localQ, mid * 4, SQ, 20, SQ, 24);
    qNormalize(m.localQ, mid * 4);
    this.fkBone(m, off, u);
    this.fkBone(m, off, mid);
  }

  /** Arm solve with optional weapon alignment of the fist axis. Returns socket world error to the anchor. */
  private solveArm(f: number, left: boolean, ax: number, ay: number, az: number, align: boolean, ddx: number, ddy: number, ddz: number): number {
    const cf = this.fighters[f];
    const m = this.motion[f];
    const off = cf.offsets;
    const sk = cf.spec.skeleton;
    const up = left ? B_UPPERARM_L : B_UPPERARM_R;
    const fo = left ? B_FOREARM_L : B_FOREARM_R;
    const ha = left ? B_HAND_L : B_HAND_R;
    const sock = left ? cf.socketL : cf.socketR;
    const pole = cf.spec.elbowPoleL;
    // Elbow pole: body-frame hint (mirrored for right) rotated by chest world orientation.
    qRotate(SV, 20, m.worldQ, B_CHEST * 4, left ? pole[0] : -pole[0], pole[1], pole[2]);
    const g = sk.gripAxisLocal;
    const iterations = align ? 2 : 1;
    for (let it = 0; it < iterations; it++) {
      let wx = ax, wy = ay, wz = az;
      if (align) {
        // Hand world orientation H: minimal rotation of the current forearm frame that puts the fist axis on the shaft.
        qRotate(SV, 24, m.worldQ, fo * 4, g[0], g[1], g[2]);
        const sgn = SV[24] * ddx + SV[25] * ddy + SV[26] * ddz >= 0 ? 1 : -1;
        qFromTo(SQ, 28, SV[24], SV[25], SV[26], sgn * ddx, sgn * ddy, sgn * ddz);
        qMul(SQ, 32, SQ, 28, m.worldQ, fo * 4);
        qNormalize(SQ, 32);
        qRotate(SV, 27, SQ, 32, sock[0], sock[1], sock[2]);
        wx = ax - SV[27];
        wy = ay - SV[28];
        wz = az - SV[29];
      }
      this.twoBoneIK(m, off, up, fo, sk.forearmLen, wx, wy, wz, SV[20], SV[21], SV[22]);
    }
    if (align) {
      qConjMul(m.localQ, ha * 4, m.worldQ, fo * 4, SQ, 32);
      qNormalize(m.localQ, ha * 4);
    } else {
      // Free guard hand: slight inward fist curl relative to forearm.
      qFromYawPitchRoll(m.localQ, ha * 4, 0, 0.15, left ? -0.1 : 0.1);
    }
    this.fkBone(m, off, ha);
    qRotate(SV, 30, m.worldQ, ha * 4, sock[0], sock[1], sock[2]);
    const so = left ? 0 : 3;
    m.socket[so] = m.worldP[ha * 3] + SV[30];
    m.socket[so + 1] = m.worldP[ha * 3 + 1] + SV[31];
    m.socket[so + 2] = m.worldP[ha * 3 + 2] + SV[32];
    m.anchor[so] = ax;
    m.anchor[so + 1] = ay;
    m.anchor[so + 2] = az;
    const ex = m.socket[so] - ax, ey = m.socket[so + 1] - ay, ez = m.socket[so + 2] - az;
    return Math.sqrt(ex * ex + ey * ey + ez * ez);
  }

  private initMotion(f: number): void {
    const m = this.motion[f];
    const b = this.body[f];
    for (let i = 0; i < N_BONES; i++) qSet(m.localQ, i * 4, 0, 0, 0, 1);
    m.feet.fill(0);
    m.socket.fill(0);
    m.anchor.fill(0);
    m.chainPos.fill(0);
    m.chainPrev.fill(0);
    this.torsoFK(f, b.px, b.pz, b.yaw, this.ctrl[f].pose);
    for (let i = 0; i < N_BONES; i++) qCopy(m.worldQ, i * 4, SQ, 12);
    const cf = this.fighters[f];
    const pose = this.ctrl[f].pose;
    for (let side = 0; side < 2; side++) {
      const ft = side * FT_STRIDE;
      const s = side === 0 ? 1 : -1;
      const sy = dsin(b.yaw), cy = dcos(b.yaw);
      const lx = s * pose[P_SHW], lz = s * pose[P_SSTAG];
      const x = b.px + lx * cy + lz * sy;
      const z = b.pz - lx * sy + lz * cy;
      m.feet[ft + FT_PHASE] = F_PLANTED;
      m.feet[ft + FT_X] = x;
      m.feet[ft + FT_Y] = 0;
      m.feet[ft + FT_Z] = z;
      m.feet[ft + FT_PX] = x;
      m.feet[ft + FT_PZ] = z;
      m.feet[ft + FT_YAW] = b.yaw;
      m.feet[ft + FT_U] = 0;
      m.feet[ft + FT_DUR] = 0.2;
    }
    this.domainMotion(f);
    // Seed secondary chains at rest pose.
    for (let k = 0; k < cf.chains.length; k++) {
      const ch = cf.chains[k];
      const pb = HUMANOID_BONE_ORDER.indexOf(ch.parentBone);
      const base = cf.chainOffset[k];
      for (let j = 0; j < ch.restPoints.length; j++) {
        const rp = ch.restPoints[j];
        qRotate(SV, 44, m.worldQ, pb * 4, rp[0], rp[1], rp[2]);
        const o = (base + j) * 3;
        m.chainPos[o] = m.worldP[pb * 3] + SV[44];
        m.chainPos[o + 1] = m.worldP[pb * 3 + 1] + SV[45];
        m.chainPos[o + 2] = m.worldP[pb * 3 + 2] + SV[46];
      }
    }
    m.chainPrev.set(m.chainPos);
    for (let side = 0; side < 2; side++) {
      const ft = side * FT_STRIDE;
      m.feet[ft + FT_PREV_SOLE] = m.feet[ft + FT_SOLE];
      m.feet[ft + FT_PREV_SOLE + 1] = m.feet[ft + FT_SOLE + 1];
      m.feet[ft + FT_PREV_SOLE + 2] = m.feet[ft + FT_SOLE + 2];
    }
  }

  private domainMotion(f: number): void {
    const dt = this.dt;
    const cf = this.fighters[f];
    const sk = cf.spec.skeleton;
    const off = cf.offsets;
    const m = this.motion[f];
    const b = this.body[f];
    const c = this.ctrl[f];
    const pose = c.pose;
    const w = b.weapon;

    // Torso from the shared FK.
    this.torsoFK(f, b.px, b.pz, b.yaw, pose);
    qCopy(m.rootQ, 0, SQ, 0);
    qConjMul(m.localQ, B_HIPS * 4, SQ, 0, SQ, 4);
    qConjMul(m.localQ, B_SPINE * 4, SQ, 4, SQ, 8);
    qConjMul(m.localQ, B_CHEST * 4, SQ, 8, SQ, 12);
    qCopy(m.worldQ, B_HIPS * 4, SQ, 4);
    qCopy(m.worldQ, B_SPINE * 4, SQ, 8);
    qCopy(m.worldQ, B_CHEST * 4, SQ, 12);
    for (let i = 0; i < 9; i++) m.worldP[i] = SV[i];

    // Neck/head look-at toward the opponent's chest.
    {
      const tb = this.body[1 - f];
      const ty = this.fighters[1 - f].spec.skeleton.chestTargetY;
      const vx = tb.px - m.worldP[B_CHEST * 3];
      const vy = ty - (m.worldP[B_CHEST * 3 + 1] + 0.3);
      const vz = tb.pz - m.worldP[B_CHEST * 3 + 2];
      // into chest local frame
      SQ[36] = -SQ[12];
      SQ[37] = -SQ[13];
      SQ[38] = -SQ[14];
      SQ[39] = SQ[15];
      qRotate(SV, 33, SQ, 36, vx, vy, vz);
      const yaw = clampN(datan2(SV[33], SV[35]), -0.75, 0.75);
      const hz = Math.sqrt(SV[33] * SV[33] + SV[35] * SV[35]);
      const pitch = clampN(-datan2(SV[34], hz), -0.4, 0.4);
      qFromYawPitchRoll(m.localQ, B_NECK * 4, yaw * 0.5, pitch * 0.5, 0);
      qFromYawPitchRoll(m.localQ, B_HEAD * 4, yaw * 0.5, pitch * 0.5, 0);
      this.fkBone(m, off, B_NECK);
      this.fkBone(m, off, B_HEAD);
    }

    // Arms: shoulders rigid, primary hand on the weapon grip, secondary on the shaft or a guard target.
    qSet(m.localQ, B_SHOULDER_L * 4, 0, 0, 0, 1);
    qSet(m.localQ, B_SHOULDER_R * 4, 0, 0, 0, 1);
    this.fkBone(m, off, B_SHOULDER_L);
    this.fkBone(m, off, B_SHOULDER_R);
    this.fkBone(m, off, B_UPPERARM_L);
    this.fkBone(m, off, B_UPPERARM_R);
    const gm = cf.fsm.gripMode[c.state];
    const errR = this.solveArm(f, false, w[25], w[26], w[27], true, w[7], w[8], w[9]);
    const twoW = pose[P_TWOHAND];
    let errL = 0;
    if (twoW >= 0.98) {
      errL = this.solveArm(f, true, w[22], w[23], w[24], true, w[7], w[8], w[9]);
    } else {
      qRotate(SV, 36, m.worldQ, B_CHEST * 4, pose[P_FX], pose[P_FX + 1], pose[P_FX + 2]);
      const fx = m.worldP[B_CHEST * 3] + SV[36];
      const fy = m.worldP[B_CHEST * 3 + 1] + SV[37];
      const fz = m.worldP[B_CHEST * 3 + 2] + SV[38];
      const tx = fx + (w[22] - fx) * twoW, ty = fy + (w[23] - fy) * twoW, tz = fz + (w[24] - fz) * twoW;
      this.solveArm(f, true, tx, ty, tz, false, 0, 0, 0);
    }
    m.gripActiveR = gm >= 1 ? 1 : 0;
    m.gripActiveL = gm === 2 && twoW >= 0.98 ? 1 : 0;
    m.gripErr = Math.max(m.gripActiveR ? errR : 0, m.gripActiveL ? errL : 0);

    // Legs: foot planner (grounding IK with vertical-only touchdown/lift-off) + hinge IK + flat feet.
    const airborne = pose[P_AIR] >= 0.5;
    const speed = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
    const sy = dsin(b.yaw), cy = dcos(b.yaw);
    const legLen = sk.thighLen + sk.shinLen;
    for (let side = 0; side < 2; side++) {
      const ft = side * FT_STRIDE;
      const s = side === 0 ? 1 : -1;
      const upL = side === 0 ? B_UPPERLEG_L : B_UPPERLEG_R;
      const loL = side === 0 ? B_LOWERLEG_L : B_LOWERLEG_R;
      const foL = side === 0 ? B_FOOT_L : B_FOOT_R;
      this.fkBone(m, off, upL);
      const hipX = m.worldP[upL * 3], hipY = m.worldP[upL * 3 + 1], hipZ = m.worldP[upL * 3 + 2];
      const lead = clampN(0.06 + speed * 0.02, 0.06, 0.12);
      const lx = s * pose[P_SHW], lz = s * pose[P_SSTAG];
      let nomX = b.px + lx * cy + lz * sy + b.vx * lead;
      let nomZ = b.pz - lx * sy + lz * cy + b.vz * lead;
      {
        // Reach clamp: a foot target must stay inside the leg's reachable disc around the hip joint.
        const vert = hipY - sk.ankleHeight;
        const maxR = 0.93 * legLen;
        const maxH = maxR > vert ? Math.sqrt(maxR * maxR - vert * vert) * 0.9 : 0;
        const hx = nomX - hipX, hz = nomZ - hipZ;
        const hl = Math.sqrt(hx * hx + hz * hz);
        if (hl > maxH && hl > 1e-9) {
          nomX = hipX + (hx / hl) * maxH;
          nomZ = hipZ + (hz / hl) * maxH;
        }
      }
      const F = m.feet;
      let phase = F[ft + FT_PHASE];
      const other = (1 - side) * FT_STRIDE;
      const otherPlanted = F[other + FT_PHASE] === F_PLANTED;
      if (phase === F_PLANTED) {
        const ddx = F[ft + FT_PX] - nomX, ddz = F[ft + FT_PZ] - nomZ;
        const drift = Math.sqrt(ddx * ddx + ddz * ddz);
        const ax = F[ft + FT_PX] - hipX, ay = sk.ankleHeight - hipY, az = F[ft + FT_PZ] - hipZ;
        const stretch = Math.sqrt(ax * ax + ay * ay + az * az) / legLen;
        const yawErr = Math.abs(wrapAngle(b.yaw - F[ft + FT_YAW]));
        const want = drift > 0.22 || stretch > 0.9 || yawErr > 0.65 || airborne;
        if (want && (otherPlanted || stretch > 0.95 || airborne)) phase = F_LIFT;
      }
      if (phase === F_LIFT) {
        F[ft + FT_Y] += FOOT_LIFT_RATE * dt;
        if (F[ft + FT_Y] >= FOOT_CLEAR_H) {
          F[ft + FT_Y] = FOOT_CLEAR_H;
          if (airborne) phase = F_AIR;
          else {
            phase = F_TRAVERSE;
            F[ft + FT_U] = 0;
            F[ft + FT_DUR] = clampN(0.26 - 0.03 * speed, 0.13, 0.26);
            F[ft + FT_SX] = F[ft + FT_X];
            F[ft + FT_SZ] = F[ft + FT_Z];
          }
        }
      } else if (phase === F_TRAVERSE) {
        if (airborne) phase = F_AIR;
        else {
          F[ft + FT_U] += dt / F[ft + FT_DUR];
          const uu = F[ft + FT_U] > 1 ? 1 : F[ft + FT_U];
          const ww = smooth01(uu);
          F[ft + FT_X] = F[ft + FT_SX] + (nomX - F[ft + FT_SX]) * ww;
          F[ft + FT_Z] = F[ft + FT_SZ] + (nomZ - F[ft + FT_SZ]) * ww;
          F[ft + FT_Y] = FOOT_CLEAR_H + (0.05 + 0.015 * speed) * dsin(PI * uu);
          if (F[ft + FT_U] >= 1) {
            phase = F_DESCEND;
            F[ft + FT_Y] = FOOT_CLEAR_H;
          }
        }
      } else if (phase === F_DESCEND) {
        if (airborne) phase = F_LIFT;
        else {
          F[ft + FT_Y] -= FOOT_LIFT_RATE * dt;
          if (F[ft + FT_Y] <= 0) {
            F[ft + FT_Y] = 0;
            phase = F_PLANTED;
            F[ft + FT_PX] = F[ft + FT_X];
            F[ft + FT_PZ] = F[ft + FT_Z];
          }
        }
      } else if (phase === F_AIR) {
        if (F[ft + FT_Y] < FOOT_CLEAR_H) {
          F[ft + FT_Y] = Math.min(FOOT_CLEAR_H, F[ft + FT_Y] + FOOT_LIFT_RATE * dt);
        } else {
          const k = clampN(22 * dt, 0, 1);
          F[ft + FT_X] += (nomX - F[ft + FT_X]) * k;
          F[ft + FT_Z] += (nomZ - F[ft + FT_Z]) * k;
          const airH = airborne ? 0.13 : FOOT_CLEAR_H;
          F[ft + FT_Y] += (airH - F[ft + FT_Y]) * clampN(16 * dt, 0, 1);
          if (F[ft + FT_Y] < FOOT_CLEAR_H) F[ft + FT_Y] = FOOT_CLEAR_H;
          if (!airborne && F[ft + FT_Y] <= FOOT_CLEAR_H + 0.004) {
            F[ft + FT_Y] = FOOT_CLEAR_H;
            phase = F_DESCEND;
          }
        }
      }
      if (phase === F_PLANTED) {
        F[ft + FT_X] = F[ft + FT_PX];
        F[ft + FT_Z] = F[ft + FT_PZ];
        F[ft + FT_Y] = 0;
      } else {
        const dyaw = wrapAngle(b.yaw - F[ft + FT_YAW]);
        F[ft + FT_YAW] = wrapAngle(F[ft + FT_YAW] + clampN(dyaw, -10 * dt, 10 * dt));
      }
      F[ft + FT_PHASE] = phase;

      // Hinge IK hip → ankle; knee pole = foot forward + slight outward.
      const fyaw = F[ft + FT_YAW];
      const fsx = dsin(fyaw), fcx = dcos(fyaw);
      const polX = fsx + s * 0.25 * fcx;
      const polZ = fcx - s * 0.25 * fsx;
      this.twoBoneIK(m, off, upL, loL, sk.shinLen, F[ft + FT_X], F[ft + FT_Y] + sk.ankleHeight, F[ft + FT_Z], polX, 0.1, polZ);
      // Flat foot: world orientation = yaw only.
      qFromYawPitchRoll(SQ, 40, fyaw, 0, 0);
      qConjMul(m.localQ, foL * 4, m.worldQ, loL * 4, SQ, 40);
      qNormalize(m.localQ, foL * 4);
      this.fkBone(m, off, foL);
      F[ft + FT_PREV_SOLE] = F[ft + FT_SOLE];
      F[ft + FT_PREV_SOLE + 1] = F[ft + FT_SOLE + 1];
      F[ft + FT_PREV_SOLE + 2] = F[ft + FT_SOLE + 2];
      F[ft + FT_SOLE] = m.worldP[foL * 3];
      F[ft + FT_SOLE + 1] = m.worldP[foL * 3 + 1] - sk.ankleHeight;
      F[ft + FT_SOLE + 2] = m.worldP[foL * 3 + 2];
    }

    // Secondary PBD chains (Verlet + rest-shape attraction + distance + body collider).
    const gdt2 = -this.contract.gravity * dt * dt;
    for (let k = 0; k < cf.chains.length; k++) {
      const ch = cf.chains[k];
      const pb = HUMANOID_BONE_ORDER.indexOf(ch.parentBone);
      const base = cf.chainOffset[k];
      const n = ch.restPoints.length;
      const P = m.chainPos, Q = m.chainPrev;
      for (let j = 0; j < n; j++) {
        const rp = ch.restPoints[j];
        qRotate(SV, 44, m.worldQ, pb * 4, rp[0], rp[1], rp[2]);
        const tx = m.worldP[pb * 3] + SV[44], ty = m.worldP[pb * 3 + 1] + SV[45], tz = m.worldP[pb * 3 + 2] + SV[46];
        const o = (base + j) * 3;
        if (j === 0) {
          Q[o] = P[o];
          Q[o + 1] = P[o + 1];
          Q[o + 2] = P[o + 2];
          P[o] = tx;
          P[o + 1] = ty;
          P[o + 2] = tz;
          continue;
        }
        const vx = (P[o] - Q[o]) * ch.damping, vy = (P[o + 1] - Q[o + 1]) * ch.damping, vz = (P[o + 2] - Q[o + 2]) * ch.damping;
        Q[o] = P[o];
        Q[o + 1] = P[o + 1];
        Q[o + 2] = P[o + 2];
        P[o] += vx;
        P[o + 1] += vy + gdt2 * ch.gravityScale;
        P[o + 2] += vz;
        P[o] += (tx - P[o]) * ch.shapeStiffness;
        P[o + 1] += (ty - P[o + 1]) * ch.shapeStiffness;
        P[o + 2] += (tz - P[o + 2]) * ch.shapeStiffness;
        // distance constraint to previous particle (rest length), parent pinned
        const po = o - 3;
        const prp = ch.restPoints[j - 1];
        const segL = Math.sqrt(sq(rp[0] - prp[0]) + sq(rp[1] - prp[1]) + sq(rp[2] - prp[2]));
        let ex = P[o] - P[po], ey = P[o + 1] - P[po + 1], ez = P[o + 2] - P[po + 2];
        const el = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1e-9;
        ex /= el;
        ey /= el;
        ez /= el;
        P[o] = P[po] + ex * segL;
        P[o + 1] = P[po + 1] + ey * segL;
        P[o + 2] = P[po + 2] + ez * segL;
        if (ch.collider) {
          const cc = ch.collider.center;
          qRotate(SV, 47, m.worldQ, pb * 4, cc[0], cc[1], cc[2]);
          const sx = m.worldP[pb * 3] + SV[47], sy2 = m.worldP[pb * 3 + 1] + SV[48], sz = m.worldP[pb * 3 + 2] + SV[49];
          let qx = P[o] - sx, qy = P[o + 1] - sy2, qz = P[o + 2] - sz;
          const ql = Math.sqrt(qx * qx + qy * qy + qz * qz);
          if (ql < ch.collider.radius && ql > 1e-9) {
            qx /= ql;
            qy /= ql;
            qz /= ql;
            P[o] = sx + qx * ch.collider.radius;
            P[o + 1] = sy2 + qy * ch.collider.radius;
            P[o + 2] = sz + qz * ch.collider.radius;
          }
        }
        if (P[o + 1] < 0.02) P[o + 1] = 0.02;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Domain ④ · Camera & Visibility (reads ①②③, writes only CameraRig)
  // -------------------------------------------------------------------------

  private camCollisionArm(px: number, py: number, pz: number, ux: number, uy: number, uz: number, maxArm: number): number {
    const C = this.contract;
    const rs = C.camera.rCam;
    let arm = maxArm;
    const hh = ux * ux + uz * uz;
    if (hh > 1e-12) {
      for (let k = 0; k < C.pillars.length; k++) {
        const pl = C.pillars[k];
        const R = pl.cameraRadius + rs;
        const fx = px - pl.center[0], fz = pz - pl.center[2];
        const bq = fx * ux + fz * uz;
        const cq = fx * fx + fz * fz - R * R;
        const disc = bq * bq - hh * cq;
        if (disc < 0) continue;
        const sq = Math.sqrt(disc);
        const t0 = (-bq - sq) / hh;
        if (cq >= 0) {
          if (t0 >= 0 && t0 < arm) arm = t0;
        } else {
          // Pivot inside the inflated sweep radius: fall back to the hard clearance core (cameraRadius + minClearance).
          const Rm = pl.cameraRadius + C.camera.minClearanceM + 0.02;
          const cm = fx * fx + fz * fz - Rm * Rm;
          if (cm >= 0 && bq < 0) {
            const dm = bq * bq - hh * cm;
            if (dm >= 0) {
              const tm = (-bq - Math.sqrt(dm)) / hh;
              if (tm >= 0 && tm < arm) arm = tm;
            }
          }
        }
      }
      const Rw = C.camera.wallRadiusM - rs;
      const fx = px - C.arena.center[0], fz = pz - C.arena.center[2];
      const bq = fx * ux + fz * uz;
      const cq = fx * fx + fz * fz - Rw * Rw;
      const disc = bq * bq - hh * cq;
      if (disc >= 0) {
        const t = (-bq + Math.sqrt(disc)) / hh;
        if (t >= 0 && t < arm) arm = t;
      }
    }
    if (uy < 0) {
      const t = (py - rs) / -uy;
      if (t < arm) arm = t;
    }
    return arm < 0 ? 0 : arm;
  }

  /** Min 2D clearance between LOS segments (camera → both fighters' chest targets) and pillar shafts. */
  private losClearance(cx: number, cz: number, margin: number): number {
    const C = this.contract;
    let best = 1e9;
    for (let f = 0; f < 2; f++) {
      const b = this.body[f];
      const ex = b.px - cx, ez = b.pz - cz;
      const ee = ex * ex + ez * ez;
      for (let k = 0; k < C.pillars.length; k++) {
        const pl = C.pillars[k];
        const qx = pl.center[0] - cx, qz = pl.center[2] - cz;
        let t = ee > 1e-12 ? (qx * ex + qz * ez) / ee : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dx = qx - ex * t, dz = qz - ez * t;
        const d = Math.sqrt(dx * dx + dz * dz) - pl.radius - margin;
        if (d < best) best = d;
      }
    }
    return best;
  }

  private camClearance(x: number, y: number, z: number): number {
    const C = this.contract;
    let best = y;
    for (let k = 0; k < C.pillars.length; k++) {
      const pl = C.pillars[k];
      const d = Math.sqrt(sq(x - pl.center[0]) + sq(z - pl.center[2])) - pl.cameraRadius;
      if (d < best) best = d;
    }
    const w = C.camera.wallRadiusM - Math.sqrt(sq(x - C.arena.center[0]) + sq(z - C.arena.center[2]));
    return w < best ? w : best;
  }

  /** Score of a candidate camera yaw offset: >= 0 when LOS (inflated by the anticipation margin) and clearance hold. */
  private camCandidateScore(off: number, baseYaw: number, armDesired: number): number {
    const cam = this.cam;
    const cc = this.contract.camera;
    const cpc = dcos(cam.pitch), spc = dsin(cam.pitch);
    const yy = baseYaw + off;
    const ux = -dsin(yy) * cpc, uy = -spc, uz = -dcos(yy) * cpc;
    const arm = Math.min(armDesired, this.camCollisionArm(cam.pivotX, cam.pivotY, cam.pivotZ, ux, uy, uz, armDesired));
    const x = cam.pivotX + ux * arm, z = cam.pivotZ + uz * arm, y = cam.pivotY + uy * arm;
    const clr = this.camClearance(x, y, z) - cc.minClearanceM;
    const los = this.losClearance(x, z, 0);
    return Math.min(los - cc.losAnticipationM, clr * 4);
  }

  private domainCamera(): void {
    const dt = this.dt;
    const C = this.contract;
    const cc = C.camera;
    const cam = this.cam;
    const g = this.global;
    const b0 = this.body[0], b1 = this.body[1];
    const h0 = this.fighters[0].spec.skeleton.chestTargetY;
    const h1 = this.fighters[1].spec.skeleton.chestTargetY;
    const tor = cc.toric;

    let tpx: number, tpy: number, tpz: number, baseYaw: number, armDesired: number;
    if (g.lockOn) {
      const w = tor.pivotWeight;
      tpx = b0.px * w + b1.px * (1 - w);
      tpy = h0 * w + h1 * (1 - w);
      tpz = b0.pz * w + b1.pz * (1 - w);
      const sx = b1.px - b0.px, sz = b1.pz - b0.pz;
      const sep = Math.sqrt(sx * sx + sz * sz);
      baseYaw = datan2(sx, sz) + tor.shoulderYawRad + g.userYaw;
      armDesired = clampN(tor.baseArmM + tor.armPerSeparation * sep, tor.minArmM, tor.maxArmM);
    } else {
      tpx = b0.px;
      tpy = h0;
      tpz = b0.pz;
      baseYaw = g.userYaw;
      armDesired = cc.freeArmM;
    }
    const pitchTarget = tor.pitchRad + g.userPitch;

    if (!cam.initialized) {
      cam.pivotX = tpx;
      cam.pivotY = tpy;
      cam.pivotZ = tpz;
      cam.pivotVX = cam.pivotVY = cam.pivotVZ = 0;
      cam.yaw = baseYaw;
      cam.pitch = pitchTarget;
      cam.yawV = cam.yawA = cam.pitchV = cam.pitchA = 0;
      cam.arm = armDesired;
      cam.yawOffset = 0;
      cam.initialized = 1;
    }

    // Pivot: critically damped follow.
    const wp = 7.5;
    cam.pivotVX += (wp * wp * (tpx - cam.pivotX) - 2 * wp * cam.pivotVX) * dt;
    cam.pivotVY += (wp * wp * (tpy - cam.pivotY) - 2 * wp * cam.pivotVY) * dt;
    cam.pivotVZ += (wp * wp * (tpz - cam.pivotZ) - 2 * wp * cam.pivotVZ) * dt;
    cam.pivotX += cam.pivotVX * dt;
    cam.pivotY += cam.pivotVY * dt;
    cam.pivotZ += cam.pivotVZ * dt;

    // Occlusion anticipation: pick the yaw offset (closest to current) whose camera has inflated LOS clearance.
    let bestOff = cam.yawOffset;
    {
      const need = cc.losAnticipationM;
      const zeroScore = this.camCandidateScore(0, baseYaw, armDesired);
      if (zeroScore >= 0) bestOff = 0;
      else if (cam.yawOffset !== 0 && this.camCandidateScore(cam.yawOffset, baseYaw, armDesired) >= need * -0.5) bestOff = cam.yawOffset;
      else {
        let bestScore = zeroScore;
        bestOff = 0;
        for (let k = 1; k <= 8; k++) {
          for (let sgn = -1; sgn <= 1; sgn += 2) {
            const off = sgn * k * 0.11;
            const sc = this.camCandidateScore(off, baseYaw, armDesired);
            const better = sc >= 0 ? (bestScore < 0 || Math.abs(off - cam.yawOffset) < Math.abs(bestOff - cam.yawOffset)) : sc > bestScore;
            if (better) {
              bestScore = sc;
              bestOff = off;
            }
          }
          if (bestScore >= 0) break;
        }
      }
    }
    cam.yawOffset = bestOff;

    // Combat impact shake (deterministic, bounded) folded into the jerk-limited targets.
    cam.shakeAmp = Math.min(0.08, cam.shakeAmp) * (1 - 3.2 * dt);
    cam.shakePhase += dt;
    const shYaw = cam.shakeAmp * (0.6 * dsin(cam.shakePhase * 37.0) + 0.4 * dsin(cam.shakePhase * 61.0 + 1.3));
    const shPitch = cam.shakeAmp * (0.6 * dsin(cam.shakePhase * 43.0 + 0.7) + 0.4 * dsin(cam.shakePhase * 71.0 + 2.1));

    // Jerk-limited critically damped orientation tracking.
    const wo = 6.5;
    const J = cc.maxAngularJerkRadS3 * 0.82;
    const yawT = cam.yaw + wrapAngle(baseYaw + cam.yawOffset + shYaw - cam.yaw);
    const pitT = clampN(pitchTarget + shPitch, -1.0, 0.6);
    let aYaw = wo * wo * (yawT - cam.yaw) - 2 * wo * cam.yawV;
    let aPit = wo * wo * (pitT - cam.pitch) - 2 * wo * cam.pitchV;
    aYaw = clampN(aYaw, -30, 30);
    aPit = clampN(aPit, -30, 30);
    let jy = (aYaw - cam.yawA) / dt;
    let jp = (aPit - cam.pitchA) / dt;
    const jl = Math.sqrt(jy * jy + jp * jp);
    if (jl > J) {
      jy *= J / jl;
      jp *= J / jl;
    }
    cam.yawA += jy * dt;
    cam.pitchA += jp * dt;
    cam.yawV += cam.yawA * dt;
    cam.pitchV += cam.pitchA * dt;
    cam.yaw += cam.yawV * dt;
    cam.pitch += cam.pitchV * dt;
    cam.jerk = Math.sqrt(jy * jy + jp * jp);

    // Spring-arm sphere sweep (instant pull-in, eased release).
    const cp = dcos(cam.pitch), sp = dsin(cam.pitch);
    const ux = -dsin(cam.yaw) * cp, uy = -sp, uz = -dcos(cam.yaw) * cp;
    const allowed = this.camCollisionArm(cam.pivotX, cam.pivotY, cam.pivotZ, ux, uy, uz, armDesired);
    if (allowed < cam.arm) cam.arm = allowed;
    else cam.arm += (Math.min(armDesired, allowed) - cam.arm) * clampN(2.4 * dt, 0, 1);
    cam.pos[0] = cam.pivotX + ux * cam.arm;
    cam.pos[1] = cam.pivotY + uy * cam.arm;
    cam.pos[2] = cam.pivotZ + uz * cam.arm;
    // Orientation quaternion: Ry(yaw + π) · Rx(pitch) (camera looks down its local -Z).
    qFromYawPitchRoll(cam.quat, 0, cam.yaw + PI, cam.pitch, 0);

    cam.clearance = this.camClearance(cam.pos[0], cam.pos[1], cam.pos[2]);
    cam.losClearance = this.losClearance(cam.pos[0], cam.pos[2], 0);
    if (cam.losClearance < 0) cam.occludedTime += dt;
    else cam.occludedTime = 0;
  }

  // -------------------------------------------------------------------------
  // Signals, events, snapshots, hashing, trace
  // -------------------------------------------------------------------------

  private pushEvent(type: number, fighter: number, x: number, y: number, z: number, mag: number): void {
    const S = SimulationKernel.EVENT_STRIDE;
    const o = (this.eventCount % SimulationKernel.EVENT_CAP) * S;
    const r = this.eventRing;
    r[o] = this.tick;
    r[o + 1] = type;
    r[o + 2] = fighter;
    r[o + 3] = x;
    r[o + 4] = y;
    r[o + 5] = z;
    r[o + 6] = mag;
    this.eventCount++;
  }

  private measureSignals(): void {
    const C = this.contract;
    const s = this.signals;
    const dt = this.dt;
    let pen = 0;
    const bodies = 2 + this.props.length;
    for (let i = 0; i < bodies; i++) {
      const bx = i < 2 ? this.body[i].px : this.props[i - 2].px;
      const bz = i < 2 ? this.body[i].pz : this.props[i - 2].pz;
      const r = i < 2 ? this.fighters[i].spec.collider.radius : C.props[i - 2].radius;
      for (const pl of C.pillars) {
        const p = pl.radius + r - Math.sqrt(sq(bx - pl.center[0]) + sq(bz - pl.center[2]));
        if (p > pen) pen = p;
      }
      const pb = Math.sqrt(sq(bx - C.arena.center[0]) + sq(bz - C.arena.center[2])) + r - C.arena.radius;
      if (pb > pen) pen = pb;
      for (let j = i + 1; j < bodies; j++) {
        const cx = j < 2 ? this.body[j].px : this.props[j - 2].px;
        const cz = j < 2 ? this.body[j].pz : this.props[j - 2].pz;
        const rr = j < 2 ? this.fighters[j].spec.collider.radius : C.props[j - 2].radius;
        const p = r + rr - Math.sqrt(sq(bx - cx) + sq(bz - cz));
        if (p > pen) pen = p;
      }
    }
    s.maxPenetrationM = pen;
    let e = 0;
    for (let f = 0; f < 2; f++) {
      const b = this.body[f];
      e += 0.5 * this.fighters[f].spec.collider.mass * (b.vx * b.vx + b.vz * b.vz);
    }
    let pmax = 0;
    let lastImpact = -1e9;
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      const v2 = p.vx * p.vx + p.vz * p.vz;
      e += 0.5 * C.props[i].mass * v2;
      if (v2 > pmax * pmax) pmax = Math.sqrt(v2);
      if (p.lastImpactTime > lastImpact) lastImpact = p.lastImpactTime;
    }
    s.totalEnergyJ = e;
    s.propMaxSpeed = pmax;
    s.propImpactAgeS = Math.min(99, this.tick * dt - lastImpact);
    let skate = 0;
    let minY = 1e9;
    let grip = 0;
    let gripActive = 0;
    for (let f = 0; f < 2; f++) {
      const m = this.motion[f];
      for (let side = 0; side < 2; side++) {
        const ft = side * FT_STRIDE;
        const y = m.feet[ft + FT_SOLE + 1];
        if (y < minY) minY = y;
        if (y < C.limits.footContactHeightM) {
          const vx = (m.feet[ft + FT_SOLE] - m.feet[ft + FT_PREV_SOLE]) / dt;
          const vz = (m.feet[ft + FT_SOLE + 2] - m.feet[ft + FT_PREV_SOLE + 2]) / dt;
          const v = Math.sqrt(vx * vx + vz * vz);
          if (v > skate) skate = v;
        }
      }
      if (m.gripActiveR || m.gripActiveL) gripActive = 1;
      if (m.gripErr > grip) grip = m.gripErr;
    }
    s.worstFootSkateMS = skate;
    s.minFootY = minY;
    s.gripErrM = grip;
    s.gripActive = gripActive;
    s.camClearanceM = this.cam.clearance;
    s.losClearanceM = this.cam.losClearance;
    s.occlusionS = this.cam.occludedTime;
    s.camJerk = this.cam.jerk;
  }

  private buildLayout(): SnapshotLayout {
    let o = 0;
    const quats: number[] = [];
    const fl: FighterSnapshotLayout[] = [];
    for (let f = 0; f < 2; f++) {
      const rootPos = o; o += 3;
      const rootQuat = o; quats.push(o); o += 4;
      const hipsPos = o; o += 3;
      const boneQuats = o;
      for (let i = 0; i < N_BONES; i++) {
        quats.push(o);
        o += 4;
      }
      const weaponCenter = o; o += 3;
      const weaponQuat = o; quats.push(o); o += 4;
      const chainPoints = o;
      const n = this.fighters[f].totalChainPoints;
      o += n * 3;
      fl.push({ rootPos, rootQuat, hipsPos, boneQuats, weaponCenter, weaponQuat, chainPoints, chainPointCount: n });
    }
    const props = o;
    o += this.contract.props.length * 4;
    const cameraPos = o; o += 3;
    const cameraQuat = o; quats.push(o); o += 4;
    return {
      size: o,
      fighters: [fl[0], fl[1]],
      props,
      cameraPos,
      cameraQuat,
      quatSlots: Int32Array.from(quats),
    };
  }

  private writeSnapshot(out: Float64Array): void {
    const L = this.layout;
    for (let f = 0; f < 2; f++) {
      const l = L.fighters[f];
      const b = this.body[f];
      const m = this.motion[f];
      out[l.rootPos] = b.px;
      out[l.rootPos + 1] = 0;
      out[l.rootPos + 2] = b.pz;
      qCopy(out, l.rootQuat, m.rootQ, 0);
      out[l.hipsPos] = 0;
      out[l.hipsPos + 1] = this.fighters[f].offsets[1] - this.ctrl[f].pose[P_HIPDROP];
      out[l.hipsPos + 2] = 0;
      for (let i = 0; i < N_BONES * 4; i++) out[l.boneQuats + i] = m.localQ[i];
      const w = b.weapon;
      out[l.weaponCenter] = w[0];
      out[l.weaponCenter + 1] = w[1];
      out[l.weaponCenter + 2] = w[2];
      qCopy(out, l.weaponQuat, w, 3);
      for (let i = 0; i < l.chainPointCount * 3; i++) out[l.chainPoints + i] = m.chainPos[i];
    }
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      const o = L.props + i * 4;
      out[o] = p.px;
      out[o + 1] = p.pz;
      out[o + 2] = p.tiltX;
      out[o + 3] = p.tiltZ;
    }
    out[L.cameraPos] = this.cam.pos[0];
    out[L.cameraPos + 1] = this.cam.pos[1];
    out[L.cameraPos + 2] = this.cam.pos[2];
    qCopy(out, L.cameraQuat, this.cam.quat, 0);
  }

  /** Pack every domain state block (fixed order) into `out`; returns length. Used for bit-exact replay. */
  packState(out: Float64Array): number {
    let o = 0;
    const put = (v: number) => {
      out[o++] = v;
    };
    put(this.tick);
    put(this.global.lockOn);
    put(this.global.userYaw);
    put(this.global.userPitch);
    put(this.rng[0]);
    put(this.rng[1]);
    put(this.rng[2]);
    for (let f = 0; f < 2; f++) {
      const c = this.ctrl[f];
      put(c.state); put(c.stateTime); put(c.hp); put(c.stamina); put(c.stagger); put(c.swingId);
      put(c.buffered); put(c.bufferTime); put(c.blendT); put(c.desiredVX); put(c.desiredVZ); put(c.desiredYaw);
      put(c.hitActive); put(c.parryActive); put(c.invulnerable); put(c.impactPulse); put(c.aiTimer); put(c.aiCombo);
      for (let p = 0; p < N_POSE; p++) put(c.pose[p]);
      const b = this.body[f];
      put(b.px); put(b.pz); put(b.vx); put(b.vz); put(b.yaw); put(b.lastHitSwing);
      for (let i = 0; i < 28; i++) put(b.weapon[i]);
      const m = this.motion[f];
      for (let i = 0; i < N_BONES * 4; i++) put(m.localQ[i]);
      for (let i = 0; i < 2 * FT_STRIDE; i++) put(m.feet[i]);
      for (let i = 0; i < 6; i++) put(m.socket[i]);
      put(m.gripErr);
      for (let i = 0; i < m.chainPos.length; i++) put(m.chainPos[i]);
    }
    for (const p of this.props) {
      put(p.px); put(p.pz); put(p.vx); put(p.vz); put(p.tiltX); put(p.tiltZ); put(p.tiltVX); put(p.tiltVZ); put(p.asleep);
    }
    const cam = this.cam;
    put(cam.yaw); put(cam.yawV); put(cam.yawA); put(cam.pitch); put(cam.pitchV); put(cam.pitchA);
    put(cam.pivotX); put(cam.pivotY); put(cam.pivotZ); put(cam.arm); put(cam.yawOffset); put(cam.shakeAmp);
    put(cam.pos[0]); put(cam.pos[1]); put(cam.pos[2]);
    for (let i = 0; i < 4; i++) put(cam.quat[i]);
    return o;
  }

  /** FNV-1a 32 hash of the packed state (per-tick replay hash). */
  stateHash(): number {
    const n = this.packState(this.packBuf);
    return fnv1a32(this.packWords, n * 2);
  }

  private buildTraceChannels(): string[] {
    const ch: string[] = ['t'];
    for (let f = 0; f < 2; f++) {
      const p = `f${f}`;
      ch.push(`${p}.px`, `${p}.pz`, `${p}.vx`, `${p}.vz`, `${p}.yaw`, `${p}.state`, `${p}.gripR`, `${p}.gripL`);
      for (const side of ['L', 'R']) ch.push(`${p}.foot${side}.x`, `${p}.foot${side}.y`, `${p}.foot${side}.z`);
      for (const side of ['L', 'R']) ch.push(`${p}.sock${side}.x`, `${p}.sock${side}.y`, `${p}.sock${side}.z`);
      for (const side of ['L', 'R']) ch.push(`${p}.anch${side}.x`, `${p}.anch${side}.y`, `${p}.anch${side}.z`);
    }
    this.contract.props.forEach((_, i) => ch.push(`p${i}.px`, `p${i}.pz`, `p${i}.vx`, `p${i}.vz`));
    ch.push('props.impactAge', 'cam.x', 'cam.y', 'cam.z', 'cam.yaw', 'cam.pitch');
    ch.push('k.pen', 'k.skate', 'k.grip', 'k.camClear', 'k.los', 'k.jerk', 'k.energy');
    return ch;
  }

  /** Raw per-tick trace row (positions, velocities, sockets, camera) for Axis 3 monitors. */
  writeTraceRow(row: Float64Array): void {
    let o = 0;
    row[o++] = this.tick * this.dt;
    for (let f = 0; f < 2; f++) {
      const b = this.body[f];
      const m = this.motion[f];
      row[o++] = b.px;
      row[o++] = b.pz;
      row[o++] = b.vx;
      row[o++] = b.vz;
      row[o++] = b.yaw;
      row[o++] = this.ctrl[f].state;
      row[o++] = m.gripActiveR;
      row[o++] = m.gripActiveL;
      for (let side = 0; side < 2; side++) {
        const ft = side * FT_STRIDE;
        row[o++] = m.feet[ft + FT_SOLE];
        row[o++] = m.feet[ft + FT_SOLE + 1];
        row[o++] = m.feet[ft + FT_SOLE + 2];
      }
      for (let i = 0; i < 6; i++) row[o++] = m.socket[i];
      for (let i = 0; i < 6; i++) row[o++] = m.anchor[i];
    }
    for (const p of this.props) {
      row[o++] = p.px;
      row[o++] = p.pz;
      row[o++] = p.vx;
      row[o++] = p.vz;
    }
    const s = this.signals;
    row[o++] = s.propImpactAgeS;
    row[o++] = this.cam.pos[0];
    row[o++] = this.cam.pos[1];
    row[o++] = this.cam.pos[2];
    row[o++] = this.cam.yaw;
    row[o++] = this.cam.pitch;
    row[o++] = s.maxPenetrationM;
    row[o++] = s.worstFootSkateMS;
    row[o++] = s.gripErrM;
    row[o++] = s.camClearanceM;
    row[o++] = s.losClearanceM;
    row[o++] = s.camJerk;
    row[o++] = s.totalEnergyJ;
  }
}

// ---------------------------------------------------------------------------
// Segment-segment closest distance (closest point on the first segment → SEG_P)
// ---------------------------------------------------------------------------

const SEG_P = new Float64Array(3);

function sq(x: number): number {
  return x * x;
}

function segSegDist(
  p1x: number, p1y: number, p1z: number,
  q1x: number, q1y: number, q1z: number,
  p2x: number, p2y: number, p2z: number,
  q2x: number, q2y: number, q2z: number,
): number {
  const d1x = q1x - p1x, d1y = q1y - p1y, d1z = q1z - p1z;
  const d2x = q2x - p2x, d2y = q2y - p2y, d2z = q2z - p2z;
  const rx = p1x - p2x, ry = p1y - p2y, rz = p1z - p2z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;
  let s = 0, t = 0;
  if (a <= 1e-12 && e <= 1e-12) {
    s = 0;
    t = 0;
  } else if (a <= 1e-12) {
    s = 0;
    t = clampN(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-12) {
      t = 0;
      s = clampN(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom > 1e-12 ? clampN((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clampN(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clampN((b - c) / a, 0, 1);
      }
    }
  }
  const cx = p1x + d1x * s, cy = p1y + d1y * s, cz = p1z + d1z * s;
  const kx = p2x + d2x * t, ky = p2y + d2y * t, kz = p2z + d2z * t;
  SEG_P[0] = cx;
  SEG_P[1] = cy;
  SEG_P[2] = cz;
  return Math.sqrt(sq(cx - kx) + sq(cy - ky) + sq(cz - kz));
}

export function createSimulationKernel(contract: DynamicSceneContract, options?: SimulationKernelOptions): SimulationKernel {
  return new SimulationKernel(contract, options);
}

export { HUMANOID_BONE_ORDER as KERNEL_BONE_ORDER };
