import * as THREE from 'three';

/**
 * Q1 Universal Pure Runtime Module (`src/runtime/VehiclePhysics6DOF.ts`):
 * Clean-room MIT 6-DOF Rigid-Body & 4-Wheel Pacejka Vehicle Dynamics Solver.
 *
 * Coordinate convention (`moyu-threejs` standard):
 *   - Forward: `-Z` (`heading = 0` faces `(0, 0, -1)`)
 *   - Up:      `+Y` (grounded tires touch `y = 0`)
 *   - Right:   `+X` (left wheels `-X`, right wheels `+X`)
 *   - Steer:   `+1` turns left (positive yaw around `+Y`, nose sweeps toward `-X`)
 *
 * Key invariants:
 *   - Fixed-step accumulator (`240 Hz × 2 substeps = 480 Hz` effective by default)
 *   - Strictly ZERO heap allocations inside `step()` and `substep()`
 *   - Scene-agnostic `GroundSurfaceQuery` callback (zero scene/render imports)
 *   - 4 style-aligned tuning presets (`gt3Track`, `supercarRoad`, `rallyGritty`, `arcadeAnime`)
 */

export type DriveLayout = 'rwd' | 'awd' | 'fwd';
export type HandlingPresetId = 'gt3Track' | 'supercarRoad' | 'rallyGritty' | 'arcadeAnime';
export type SurfaceType = 'asphalt' | 'kerb' | 'gravel' | 'grass' | 'wetAsphalt';
export type WheelCornerId = 'fl' | 'fr' | 'rl' | 'rr';

export interface GroundSurfaceHit {
  height: number;
  nx: number;
  ny: number;
  nz: number;
  /** Surface friction multiplier (e.g. 1.0 dry tarmac, 0.78 wet tarmac, 0.72 kerb, 0.58 gravel). */
  gripMultiplier: number;
  /** Standing water / wetness factor in [0, 1]. */
  wetness: number;
  /** Rolling resistance coefficient (e.g. 0.015 tarmac, 0.075 gravel). */
  rollingResistance: number;
  surfaceType: SurfaceType;
}

export interface GroundSurfaceQuery {
  /** Write ground contact under world (x, z) starting from probeY into `out`. Returns false if airborne. */
  query(x: number, z: number, probeY: number, out: GroundSurfaceHit): boolean;
  /** Optional barrier collision clamp (modifies `pos` and `vel` in-place). Returns true if contact occurred. */
  resolveBarrierContact?(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    halfWidth: number,
    halfLength: number,
  ): boolean;
}

export interface VehicleControlInput {
  throttle: number;  // [0, 1]
  brake: number;     // [0, 1]
  steer: number;     // [-1, +1] (+1 = left turn toward -X)
  handbrake: number; // [0, 1]
}

export interface PacejkaAxleSpec {
  readonly B: number;
  readonly C: number;
  readonly E: number;
  readonly peakMuX: number;
  readonly peakMuY: number;
  readonly fzNominalN: number;
  readonly loadSensitivity: number;
  readonly relaxationX: number;
  readonly relaxationY: number;
  readonly optTempC: readonly [number, number];
  readonly wetGripFactor: number;
}

export interface AxleSuspensionSpec {
  readonly restLengthM: number;
  readonly maxTravelM: number;
  readonly springRateNm: number;
  readonly bumpDamperNsM: number;
  readonly reboundDamperNsM: number;
  readonly bumpStopRateNm: number;
  readonly arbStiffnessNm: number;
  readonly staticCamberRad: number;
  readonly antiPitchRatio: number;
  readonly wheelRadiusM: number;
  readonly wheelInertiaKgM2: number;
}

export interface VehiclePhysicsConfig {
  readonly id: HandlingPresetId;
  readonly label: string;
  readonly fixedHz: number;
  readonly substeps: number;
  readonly massKg: number;
  readonly inertiaBody: readonly [number, number, number]; // [Ixx pitch, Iyy yaw, Izz roll]
  readonly cgHeightM: number;
  readonly wheelbaseM: number;
  readonly frontWeightShare: number;
  readonly trackFrontM: number;
  readonly trackRearM: number;
  readonly halfWidthM: number;
  readonly halfLengthM: number;
  readonly maxSteerRad: number;
  readonly speedSteerFadeMs: number;
  readonly driveLayout: DriveLayout;
  readonly awdFrontSplit: number;
  readonly lsdLockRatio: number;
  readonly peakTorqueNm: number;
  readonly idleRpm: number;
  readonly redlineRpm: number;
  readonly gearRatios: readonly number[];
  readonly finalDrive: number;
  readonly maxBrakeTorqueNm: number;
  readonly brakeBiasFront: number;
  readonly absEnabled: boolean;
  readonly tcEnabled: boolean;
  readonly driftYawAssist: number;
  readonly aeroCdA: number;
  readonly aeroClAFront: number;
  readonly aeroClARear: number;
  readonly frontSuspension: AxleSuspensionSpec;
  readonly rearSuspension: AxleSuspensionSpec;
  readonly frontTyre: PacejkaAxleSpec;
  readonly rearTyre: PacejkaAxleSpec;
}

export interface Wheel6DOFState {
  readonly id: WheelCornerId;
  readonly isFront: boolean;
  readonly isLeft: boolean;
  compressionM: number;
  compressionVelMs: number;
  /** Vertical hub offset relative to static ride height (`+` = compressed upward into wheel arch). */
  hubOffsetY: number;
  steerRad: number;
  camberRad: number;
  omegaRadS: number;
  rotationRad: number;
  normalLoadN: number;
  slipRatio: number;
  tanSlipAngle: number;
  combinedSlip: number;
  /** Tyre tread temperature in °C (ambient ~28°C, optimal 60–95°C, hot >110°C). */
  tyreTempC: number;
  /** Normalized tyre heat [0, 1] (`0` = cold 25°C, `0.6` = optimal ~80°C, `1.0` = overheated 125°C). */
  tyreTempNorm: number;
  /** Brake rotor temperature in °C (ambient 35°C, cherry glow >450°C, peak 880°C). */
  brakeTempC: number;
  /** Normalized brake rotor heat [0, 1] (`0` = cool, `>0.4` = glowing orange-cherry). */
  brakeTempNorm: number;
  grounded: boolean;
}

export interface Vehicle6DOFTelemetry {
  preset: HandlingPresetId;
  speedMs: number;
  speedKmh: number;
  forwardSpeedMs: number;
  lateralSpeedMs: number;
  gear: string;
  gearIndex: number;
  rpm: number;
  maxRpm: number;
  steerAngleRad: number;
  slipAngleDeg: number;
  longG: number;
  latG: number;
  pitchRad: number;
  rollRad: number;
  heaveM: number;
  /** Mean normalised tyre temperature across 4 wheels [0, 1]. */
  tyreTempNorm: number;
  /** Mean tyre temperature in °C. */
  tyreTempC: number;
  /** Peak normalised brake rotor heat across 4 wheels [0, 1] (drives rotor glow shader!). */
  brakeTempNorm: number;
  /** Peak brake rotor temperature in °C. */
  brakeTempC: number;
  isDrifting: boolean;
  isBraking: boolean;
  absActive: boolean;
  tcActive: boolean;
  movedSinceLastFrame: boolean;
  readonly wheels: readonly [Wheel6DOFState, Wheel6DOFState, Wheel6DOFState, Wheel6DOFState];
}

export const VEHICLE_PHYSICS_PRESETS: Readonly<Record<HandlingPresetId, VehiclePhysicsConfig>> = {
  gt3Track: {
    id: 'gt3Track',
    label: 'GT3 Track',
    fixedHz: 240,
    substeps: 2,
    massKg: 1320,
    inertiaBody: [2150, 2550, 560],
    cgHeightM: 0.43,
    wheelbaseM: 2.66,
    frontWeightShare: 0.45,
    trackFrontM: 1.67,
    trackRearM: 1.64,
    halfWidthM: 0.99,
    halfLengthM: 2.28,
    maxSteerRad: 0.44,
    speedSteerFadeMs: 74,
    driveLayout: 'rwd',
    awdFrontSplit: 0.0,
    lsdLockRatio: 0.65,
    peakTorqueNm: 740,
    idleRpm: 1250,
    redlineRpm: 9000,
    gearRatios: [3.15, 2.24, 1.72, 1.36, 1.10, 0.90],
    finalDrive: 3.72,
    maxBrakeTorqueNm: 5400,
    brakeBiasFront: 0.63,
    absEnabled: true,
    tcEnabled: true,
    driftYawAssist: 0.0,
    aeroCdA: 0.86,
    aeroClAFront: 0.62,
    aeroClARear: 0.95,
    frontSuspension: {
      restLengthM: 0.22,
      maxTravelM: 0.12,
      springRateNm: 96000,
      bumpDamperNsM: 7600,
      reboundDamperNsM: 11800,
      bumpStopRateNm: 260000,
      arbStiffnessNm: 36000,
      staticCamberRad: -0.045,
      antiPitchRatio: 0.22,
      wheelRadiusM: 0.345,
      wheelInertiaKgM2: 1.15,
    },
    rearSuspension: {
      restLengthM: 0.23,
      maxTravelM: 0.13,
      springRateNm: 108000,
      bumpDamperNsM: 8200,
      reboundDamperNsM: 12800,
      bumpStopRateNm: 290000,
      arbStiffnessNm: 30000,
      staticCamberRad: -0.038,
      antiPitchRatio: 0.20,
      wheelRadiusM: 0.358,
      wheelInertiaKgM2: 1.38,
    },
    frontTyre: {
      B: 10.6,
      C: 1.56,
      E: 0.12,
      peakMuX: 1.62,
      peakMuY: 1.68,
      fzNominalN: 3400,
      loadSensitivity: 0.085,
      relaxationX: 0.16,
      relaxationY: 0.28,
      optTempC: [72, 94],
      wetGripFactor: 0.64,
    },
    rearTyre: {
      B: 10.8,
      C: 1.58,
      E: 0.10,
      peakMuX: 1.68,
      peakMuY: 1.74,
      fzNominalN: 4100,
      loadSensitivity: 0.082,
      relaxationX: 0.15,
      relaxationY: 0.26,
      optTempC: [74, 96],
      wetGripFactor: 0.64,
    },
  },

  supercarRoad: {
    id: 'supercarRoad',
    label: 'Supercar Road',
    fixedHz: 240,
    substeps: 2,
    massKg: 1465,
    inertiaBody: [2380, 2780, 620],
    cgHeightM: 0.46,
    wheelbaseM: 2.66,
    frontWeightShare: 0.42,
    trackFrontM: 1.67,
    trackRearM: 1.64,
    halfWidthM: 0.99,
    halfLengthM: 2.28,
    maxSteerRad: 0.48,
    speedSteerFadeMs: 70,
    driveLayout: 'rwd',
    awdFrontSplit: 0.0,
    lsdLockRatio: 0.50,
    peakTorqueNm: 700,
    idleRpm: 1150,
    redlineRpm: 9000,
    gearRatios: [3.22, 2.28, 1.70, 1.32, 1.06, 0.86],
    finalDrive: 3.65,
    maxBrakeTorqueNm: 4900,
    brakeBiasFront: 0.62,
    absEnabled: true,
    tcEnabled: true,
    driftYawAssist: 0.04,
    aeroCdA: 0.72,
    aeroClAFront: 0.22,
    aeroClARear: 0.36,
    frontSuspension: {
      restLengthM: 0.25,
      maxTravelM: 0.15,
      springRateNm: 68000,
      bumpDamperNsM: 5800,
      reboundDamperNsM: 9200,
      bumpStopRateNm: 190000,
      arbStiffnessNm: 24000,
      staticCamberRad: -0.028,
      antiPitchRatio: 0.18,
      wheelRadiusM: 0.345,
      wheelInertiaKgM2: 1.18,
    },
    rearSuspension: {
      restLengthM: 0.26,
      maxTravelM: 0.16,
      springRateNm: 78000,
      bumpDamperNsM: 6400,
      reboundDamperNsM: 10200,
      bumpStopRateNm: 215000,
      arbStiffnessNm: 21000,
      staticCamberRad: -0.025,
      antiPitchRatio: 0.16,
      wheelRadiusM: 0.358,
      wheelInertiaKgM2: 1.42,
    },
    frontTyre: {
      B: 8.6,
      C: 1.50,
      E: -0.25,
      peakMuX: 1.34,
      peakMuY: 1.36,
      fzNominalN: 3600,
      loadSensitivity: 0.09,
      relaxationX: 0.19,
      relaxationY: 0.34,
      optTempC: [55, 85],
      wetGripFactor: 0.76,
    },
    rearTyre: {
      B: 8.8,
      C: 1.52,
      E: -0.28,
      peakMuX: 1.38,
      peakMuY: 1.40,
      fzNominalN: 4500,
      loadSensitivity: 0.088,
      relaxationX: 0.18,
      relaxationY: 0.32,
      optTempC: [55, 88],
      wetGripFactor: 0.76,
    },
  },

  rallyGritty: {
    id: 'rallyGritty',
    label: 'Rally AWD Gritty',
    fixedHz: 240,
    substeps: 2,
    massKg: 1290,
    inertiaBody: [2080, 2420, 580],
    cgHeightM: 0.51,
    wheelbaseM: 2.66,
    frontWeightShare: 0.47,
    trackFrontM: 1.67,
    trackRearM: 1.64,
    halfWidthM: 0.99,
    halfLengthM: 2.28,
    maxSteerRad: 0.52,
    speedSteerFadeMs: 66,
    driveLayout: 'awd',
    awdFrontSplit: 0.45,
    lsdLockRatio: 0.78,
    peakTorqueNm: 610,
    idleRpm: 1300,
    redlineRpm: 8200,
    gearRatios: [3.45, 2.45, 1.84, 1.42, 1.14, 0.94],
    finalDrive: 4.10,
    maxBrakeTorqueNm: 4500,
    brakeBiasFront: 0.58,
    absEnabled: false,
    tcEnabled: false,
    driftYawAssist: 0.16,
    aeroCdA: 0.84,
    aeroClAFront: 0.25,
    aeroClARear: 0.42,
    frontSuspension: {
      restLengthM: 0.31,
      maxTravelM: 0.22,
      springRateNm: 44000,
      bumpDamperNsM: 4600,
      reboundDamperNsM: 7600,
      bumpStopRateNm: 150000,
      arbStiffnessNm: 14000,
      staticCamberRad: -0.022,
      antiPitchRatio: 0.12,
      wheelRadiusM: 0.345,
      wheelInertiaKgM2: 1.25,
    },
    rearSuspension: {
      restLengthM: 0.32,
      maxTravelM: 0.23,
      springRateNm: 48000,
      bumpDamperNsM: 5000,
      reboundDamperNsM: 8200,
      bumpStopRateNm: 165000,
      arbStiffnessNm: 13000,
      staticCamberRad: -0.020,
      antiPitchRatio: 0.12,
      wheelRadiusM: 0.358,
      wheelInertiaKgM2: 1.42,
    },
    frontTyre: {
      B: 6.2,
      C: 1.42,
      E: -0.45,
      peakMuX: 1.15,
      peakMuY: 1.08,
      fzNominalN: 3200,
      loadSensitivity: 0.075,
      relaxationX: 0.24,
      relaxationY: 0.40,
      optTempC: [45, 78],
      wetGripFactor: 0.85,
    },
    rearTyre: {
      B: 6.0,
      C: 1.42,
      E: -0.48,
      peakMuX: 1.18,
      peakMuY: 1.06,
      fzNominalN: 3500,
      loadSensitivity: 0.075,
      relaxationX: 0.24,
      relaxationY: 0.40,
      optTempC: [45, 78],
      wetGripFactor: 0.85,
    },
  },

  arcadeAnime: {
    id: 'arcadeAnime',
    label: 'Arcade Drift Anime',
    fixedHz: 240,
    substeps: 2,
    massKg: 1180,
    inertiaBody: [1850, 2120, 490],
    cgHeightM: 0.48,
    wheelbaseM: 2.66,
    frontWeightShare: 0.44,
    trackFrontM: 1.67,
    trackRearM: 1.64,
    halfWidthM: 0.99,
    halfLengthM: 2.28,
    maxSteerRad: 0.56,
    speedSteerFadeMs: 68,
    driveLayout: 'rwd',
    awdFrontSplit: 0.0,
    lsdLockRatio: 0.88,
    peakTorqueNm: 690,
    idleRpm: 1200,
    redlineRpm: 9200,
    gearRatios: [3.20, 2.26, 1.68, 1.30, 1.04, 0.85],
    finalDrive: 3.85,
    maxBrakeTorqueNm: 4800,
    brakeBiasFront: 0.59,
    absEnabled: true,
    tcEnabled: false,
    driftYawAssist: 0.34,
    aeroCdA: 0.68,
    aeroClAFront: 0.26,
    aeroClARear: 0.34,
    frontSuspension: {
      restLengthM: 0.26,
      maxTravelM: 0.16,
      springRateNm: 54000,
      bumpDamperNsM: 4900,
      reboundDamperNsM: 7800,
      bumpStopRateNm: 165000,
      arbStiffnessNm: 18000,
      staticCamberRad: -0.035,
      antiPitchRatio: 0.10,
      wheelRadiusM: 0.345,
      wheelInertiaKgM2: 1.10,
    },
    rearSuspension: {
      restLengthM: 0.27,
      maxTravelM: 0.17,
      springRateNm: 58000,
      bumpDamperNsM: 5200,
      reboundDamperNsM: 8200,
      bumpStopRateNm: 175000,
      arbStiffnessNm: 16000,
      staticCamberRad: -0.028,
      antiPitchRatio: 0.08,
      wheelRadiusM: 0.358,
      wheelInertiaKgM2: 1.28,
    },
    frontTyre: {
      B: 7.8,
      C: 1.44,
      E: -0.58,
      peakMuX: 1.32,
      peakMuY: 1.30,
      fzNominalN: 2900,
      loadSensitivity: 0.07,
      relaxationX: 0.18,
      relaxationY: 0.30,
      optTempC: [50, 88],
      wetGripFactor: 0.82,
    },
    rearTyre: {
      B: 7.2,
      C: 1.38,
      E: -0.68,
      peakMuX: 1.28,
      peakMuY: 1.20,
      fzNominalN: 3400,
      loadSensitivity: 0.07,
      relaxationX: 0.18,
      relaxationY: 0.32,
      optTempC: [50, 88],
      wetGripFactor: 0.82,
    },
  },
};

const GRAVITY = 9.81;
const AIR_DENSITY = 1.225;
const AMBIENT_TEMP_C = 28.0;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Normalized Pacejka Magic Formula (MF-5.2) curve returning signed force factor in ~[-1, +1]. */
function pacejkaEval(s: number, B: number, C: number, E: number): number {
  const bs = B * s;
  return Math.sin(C * Math.atan(bs - E * (bs - Math.atan(bs))));
}

/** Smooth thermal grip multiplier peaking at 1.0 inside [optLo, optHi] °C. */
function thermalGripFactor(tempC: number, optLo: number, optHi: number): number {
  if (tempC < optLo) {
    const t = clamp((tempC - 20) / Math.max(1, optLo - 20), 0, 1);
    return 0.86 + 0.14 * t * t * (3 - 2 * t);
  }
  if (tempC > optHi) {
    const over = clamp((tempC - optHi) / 45, 0, 1);
    return 1.0 - 0.14 * over * over;
  }
  return 1.0;
}

/** Normalized engine torque curve (smooth NA/twin-turbo supercar profile peaking around 65–82% redline). */
function engineTorqueFactor(rpmNorm: number): number {
  const x = clamp(rpmNorm, 0, 1.05);
  const low = 0.62 + 0.38 * Math.sin(clamp(x / 0.72, 0, 1) * Math.PI * 0.5);
  const topFade = x > 0.88 ? 1 - (x - 0.88) * 1.45 : 1.0;
  return clamp(low * topFade, 0.25, 1.0);
}

/** Flat-plane default ground query (`y = 0`) used when no custom terrain/circuit query is provided. */
export const FLAT_GROUND_QUERY: GroundSurfaceQuery = {
  query(_x: number, _z: number, _probeY: number, out: GroundSurfaceHit): boolean {
    out.height = 0;
    out.nx = 0;
    out.ny = 1;
    out.nz = 0;
    out.gripMultiplier = 1.0;
    out.wetness = 0.0;
    out.rollingResistance = 0.015;
    out.surfaceType = 'asphalt';
    return true;
  },
};

export class VehiclePhysics6DOF {
  /** World-space road-contact center position `(x, groundY, z)` for direct visual root placement. */
  readonly pos = new THREE.Vector3(0, 0, 0);
  /** World-space CG position `(x, cgY, z)`. */
  readonly cgPos = new THREE.Vector3(0, 0.45, 0);
  /** World-space linear velocity (m/s). */
  readonly vel = new THREE.Vector3(0, 0, 0);
  /** World-space chassis orientation quaternion (includes heading + live pitch/roll). */
  readonly quat = new THREE.Quaternion();
  /** Body-frame angular velocity `[wx_pitch, wy_yaw, wz_roll]` (rad/s). */
  readonly angVel = new THREE.Vector3(0, 0, 0);

  /** Heading angle around +Y (rad, `0` faces `-Z`). */
  heading = 0;

  private config: VehiclePhysicsConfig;
  private groundQuery: GroundSurfaceQuery;
  private accumulator = 0;
  private steerAngle = 0;
  private gearIndex = 1; // 0 = reverse, 1..6 = forward gears
  private shiftCooldown = 0;
  private prevBodyVz = 0;
  private prevBodyVx = 0;
  private surfaceWetnessOverride = 0;

  // Per-wheel local mount points relative to CG (computed from config)
  private readonly mountX = new Float64Array(4);
  private readonly mountY = new Float64Array(4);
  private readonly mountZ = new Float64Array(4);
  private readonly staticComp = new Float64Array(4);
  private readonly prevComp = new Float64Array(4);

  // Strictly pre-allocated scratch buffers (ZERO heap allocations inside step/substep!)
  private readonly hit: GroundSurfaceHit = {
    height: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    gripMultiplier: 1.0,
    wetness: 0.0,
    rollingResistance: 0.015,
    surfaceType: 'asphalt',
  };
  private readonly tmpForceWorld = new THREE.Vector3();
  private readonly tmpTorqueBody = new THREE.Vector3();
  private readonly tmpBodyVel = new THREE.Vector3();
  private readonly tmpInvQuat = new THREE.Quaternion();
  private readonly tmpMountWorld = new THREE.Vector3();
  private readonly tmpHubRel = new THREE.Vector3();
  private readonly tmpCross = new THREE.Vector3();
  private readonly tmpHubVelBody = new THREE.Vector3();
  private readonly tmpForwardWorld = new THREE.Vector3();
  private readonly tmpRightWorld = new THREE.Vector3();
  private readonly tmpUpWorld = new THREE.Vector3();
  private readonly tmpForceBody = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpQDot = new THREE.Quaternion();

  private readonly wheelStates: [Wheel6DOFState, Wheel6DOFState, Wheel6DOFState, Wheel6DOFState];
  readonly telemetry: Vehicle6DOFTelemetry;

  constructor(
    presetOrConfig: HandlingPresetId | VehiclePhysicsConfig = 'supercarRoad',
    groundQuery: GroundSurfaceQuery = FLAT_GROUND_QUERY,
  ) {
    this.config =
      typeof presetOrConfig === 'string'
        ? VEHICLE_PHYSICS_PRESETS[presetOrConfig]
        : presetOrConfig;
    this.groundQuery = groundQuery;

    const makeWheel = (id: WheelCornerId, isFront: boolean, isLeft: boolean): Wheel6DOFState => ({
      id,
      isFront,
      isLeft,
      compressionM: 0,
      compressionVelMs: 0,
      hubOffsetY: 0,
      steerRad: 0,
      camberRad: isFront
        ? this.config.frontSuspension.staticCamberRad
        : this.config.rearSuspension.staticCamberRad,
      omegaRadS: 0,
      rotationRad: 0,
      normalLoadN: 0,
      slipRatio: 0,
      tanSlipAngle: 0,
      combinedSlip: 0,
      tyreTempC: 58,
      tyreTempNorm: 0.35,
      brakeTempC: 60,
      brakeTempNorm: 0.04,
      grounded: true,
    });

    this.wheelStates = [
      makeWheel('fl', true, true),
      makeWheel('fr', true, false),
      makeWheel('rl', false, true),
      makeWheel('rr', false, false),
    ];

    this.telemetry = {
      preset: this.config.id,
      speedMs: 0,
      speedKmh: 0,
      forwardSpeedMs: 0,
      lateralSpeedMs: 0,
      gear: 'N',
      gearIndex: 1,
      rpm: this.config.idleRpm,
      maxRpm: this.config.redlineRpm,
      steerAngleRad: 0,
      slipAngleDeg: 0,
      longG: 0,
      latG: 0,
      pitchRad: 0,
      rollRad: 0,
      heaveM: 0,
      tyreTempNorm: 0.35,
      tyreTempC: 58,
      brakeTempNorm: 0.04,
      brakeTempC: 60,
      isDrifting: false,
      isBraking: false,
      absActive: false,
      tcActive: false,
      movedSinceLastFrame: false,
      wheels: this.wheelStates,
    };

    this.rebuildGeometryConstants();
    this.reset(0, 0, 0);
  }

  getPresetId(): HandlingPresetId {
    return this.config.id;
  }

  getConfig(): VehiclePhysicsConfig {
    return this.config;
  }

  setGroundQuery(query: GroundSurfaceQuery): void {
    this.groundQuery = query;
  }

  setSurfaceWetness(wetness: number): void {
    this.surfaceWetnessOverride = clamp(wetness, 0, 1);
  }

  /** Switch handling preset live without teleporting or zeroing car velocity. */
  setPreset(presetOrConfig: HandlingPresetId | VehiclePhysicsConfig): void {
    const prevCg = this.config.cgHeightM;
    this.config =
      typeof presetOrConfig === 'string'
        ? VEHICLE_PHYSICS_PRESETS[presetOrConfig]
        : presetOrConfig;
    this.telemetry.preset = this.config.id;
    this.telemetry.maxRpm = this.config.redlineRpm;
    this.rebuildGeometryConstants();
    // Preserve road-contact height cleanly across CG height differences
    this.cgPos.y += this.config.cgHeightM - prevCg;
  }

  private rebuildGeometryConstants(): void {
    const c = this.config;
    // Mid-engine CG longitudinal split: front axle at -zF, rear axle at +zR
    const zF = -(1 - c.frontWeightShare) * c.wheelbaseM;
    const zR = c.frontWeightShare * c.wheelbaseM;
    const halfTrackF = c.trackFrontM * 0.5;
    const halfTrackR = c.trackRearM * 0.5;

    const fzF = 0.5 * c.massKg * GRAVITY * c.frontWeightShare;
    const fzR = 0.5 * c.massKg * GRAVITY * (1 - c.frontWeightShare);
    const scF = clamp(fzF / c.frontSuspension.springRateNm, 0.01, c.frontSuspension.maxTravelM * 0.7);
    const scR = clamp(fzR / c.rearSuspension.springRateNm, 0.01, c.rearSuspension.maxTravelM * 0.7);

    const mountYF = c.frontSuspension.wheelRadiusM + c.frontSuspension.restLengthM - scF - c.cgHeightM;
    const mountYR = c.rearSuspension.wheelRadiusM + c.rearSuspension.restLengthM - scR - c.cgHeightM;

    // 0: FL, 1: FR, 2: RL, 3: RR
    this.mountX[0] = -halfTrackF; this.mountY[0] = mountYF; this.mountZ[0] = zF; this.staticComp[0] = scF;
    this.mountX[1] = +halfTrackF; this.mountY[1] = mountYF; this.mountZ[1] = zF; this.staticComp[1] = scF;
    this.mountX[2] = -halfTrackR; this.mountY[2] = mountYR; this.mountZ[2] = zR; this.staticComp[2] = scR;
    this.mountX[3] = +halfTrackR; this.mountY[3] = mountYR; this.mountZ[3] = zR; this.staticComp[3] = scR;
  }

  reset(x: number, z: number, headingRad = 0): void {
    this.groundQuery.query(x, z, 2.0, this.hit);
    const gy = this.hit.height;
    this.heading = headingRad;
    this.pos.set(x, gy, z);
    this.cgPos.set(x, gy + this.config.cgHeightM, z);
    this.vel.set(0, 0, 0);
    this.angVel.set(0, 0, 0);
    this.tmpEuler.set(0, headingRad, 0, 'YXZ');
    this.quat.setFromEuler(this.tmpEuler);
    this.steerAngle = 0;
    this.gearIndex = 1;
    this.shiftCooldown = 0;
    this.accumulator = 0;
    this.prevBodyVz = 0;
    this.prevBodyVx = 0;

    for (let i = 0; i < 4; i++) {
      const w = this.wheelStates[i];
      w.compressionM = this.staticComp[i];
      this.prevComp[i] = this.staticComp[i];
      w.compressionVelMs = 0;
      w.hubOffsetY = 0;
      w.steerRad = 0;
      w.omegaRadS = 0;
      w.rotationRad = 0;
      w.normalLoadN = this.staticComp[i] * (w.isFront ? this.config.frontSuspension.springRateNm : this.config.rearSuspension.springRateNm);
      w.slipRatio = 0;
      w.tanSlipAngle = 0;
      w.combinedSlip = 0;
      w.tyreTempC = 58;
      w.tyreTempNorm = 0.35;
      w.brakeTempC = 60;
      w.brakeTempNorm = 0.04;
      w.grounded = true;
    }

    this.telemetry.speedMs = 0;
    this.telemetry.speedKmh = 0;
    this.telemetry.forwardSpeedMs = 0;
    this.telemetry.lateralSpeedMs = 0;
    this.telemetry.gear = 'N';
    this.telemetry.gearIndex = 1;
    this.telemetry.rpm = this.config.idleRpm;
    this.telemetry.steerAngleRad = 0;
    this.telemetry.slipAngleDeg = 0;
    this.telemetry.longG = 0;
    this.telemetry.latG = 0;
    this.telemetry.pitchRad = 0;
    this.telemetry.rollRad = 0;
    this.telemetry.heaveM = 0;
    this.telemetry.tyreTempC = 58;
    this.telemetry.tyreTempNorm = 0.35;
    this.telemetry.brakeTempC = 60;
    this.telemetry.brakeTempNorm = 0.04;
    this.telemetry.isDrifting = false;
    this.telemetry.isBraking = false;
    this.telemetry.absActive = false;
    this.telemetry.tcActive = false;
    this.telemetry.movedSinceLastFrame = false;
  }

  /** Forward unit vector in world XZ (`heading = 0 -> (0, 0, -1)`). */
  getForwardDir(out: THREE.Vector3): THREE.Vector3 {
    return out.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
  }

  /** Right unit vector in world XZ (`heading = 0 -> (+1, 0, 0)`). */
  getRightDir(out: THREE.Vector3): THREE.Vector3 {
    return out.set(Math.cos(this.heading), 0, -Math.sin(this.heading));
  }

  /**
   * Advance the 6-DOF vehicle simulation by `frameDtSec` using a fixed-step accumulator
   * (`fixedHz × substeps`, strictly zero allocations).
   */
  step(frameDtSec: number, input: VehicleControlInput): void {
    const dt = clamp(frameDtSec, 0, 0.05);
    const startX = this.pos.x;
    const startZ = this.pos.z;
    const startH = this.heading;

    const fixedDt = 1 / this.config.fixedHz;
    const substeps = Math.max(1, this.config.substeps);
    const h = fixedDt / substeps;

    this.accumulator += dt;
    let stepsExecuted = 0;
    const maxOuterSteps = 16;

    while (this.accumulator >= fixedDt && stepsExecuted < maxOuterSteps) {
      for (let s = 0; s < substeps; s++) {
        this.substep(h, input);
      }
      this.updateThermalAndTelemetry(fixedDt, input);
      this.accumulator -= fixedDt;
      stepsExecuted++;
    }

    if (this.accumulator > fixedDt * 4) {
      this.accumulator = 0;
    }

    const moved =
      Math.hypot(this.pos.x - startX, this.pos.z - startZ) > 1e-4 ||
      Math.abs(this.heading - startH) > 1e-4 ||
      (Math.abs(this.steerAngle) > 1e-3 && this.telemetry.speedMs > 0.05);
    this.telemetry.movedSinceLastFrame = moved;
  }

  private substep(h: number, input: VehicleControlInput): void {
    const c = this.config;
    const throttle = clamp(input.throttle, 0, 1);
    const brakeInput = clamp(input.brake, 0, 1);
    const steerInput = clamp(input.steer, -1, 1);
    const handbrake = clamp(input.handbrake, 0, 1);

    // Body axes in world space (-Z forward, +Y up, +X right)
    this.tmpForwardWorld.set(0, 0, -1).applyQuaternion(this.quat);
    this.tmpRightWorld.set(1, 0, 0).applyQuaternion(this.quat);
    this.tmpUpWorld.set(0, 1, 0).applyQuaternion(this.quat);
    this.tmpInvQuat.copy(this.quat).invert();

    // Linear velocity in body frame
    this.tmpBodyVel.copy(this.vel).applyQuaternion(this.tmpInvQuat);
    const vFwd = -this.tmpBodyVel.z; // + when moving toward -Z
    const vLat = this.tmpBodyVel.x;  // + when sliding toward +X
    const speedHoriz = Math.hypot(vFwd, vLat);

    // Speed-sensitive steering with Ackermann inner/outer split
    const maxSteer = c.maxSteerRad * clamp(1 - (speedHoriz / c.speedSteerFadeMs) * 0.68, 0.28, 1.0);
    const targetSteer = steerInput * maxSteer;
    const steerRate = Math.abs(steerInput) > 0.01 ? 8.5 : 10.5;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, h * steerRate);

    let leftSteer = this.steerAngle;
    let rightSteer = this.steerAngle;
    if (Math.abs(this.steerAngle) > 1e-4) {
      const turnR = c.wheelbaseM / Math.tan(Math.abs(this.steerAngle));
      const inner = Math.atan(c.wheelbaseM / Math.max(1.2, turnR - c.trackFrontM * 0.5));
      const outer = Math.atan(c.wheelbaseM / (turnR + c.trackFrontM * 0.5));
      if (this.steerAngle > 0) {
        leftSteer = inner;
        rightSteer = outer;
      } else {
        leftSteer = -outer;
        rightSteer = -inner;
      }
    }
    this.wheelStates[0].steerRad = leftSteer;
    this.wheelStates[1].steerRad = rightSteer;
    this.wheelStates[2].steerRad = 0;
    this.wheelStates[3].steerRad = 0;

    // Reverse / Braking logic
    const isReversing = brakeInput > 0.05 && vFwd <= 0.65 && throttle < 0.05;
    const brakePedal = isReversing ? 0 : brakeInput;

    // Automatic transmission gear selection
    if (this.shiftCooldown > 0) this.shiftCooldown -= h;
    if (isReversing) {
      this.gearIndex = 0;
    } else if (this.gearIndex === 0 && (throttle > 0.05 || vFwd > 0.2)) {
      this.gearIndex = 1;
    }

    const rearRadius = c.rearSuspension.wheelRadiusM;
    const drivenOmega =
      c.driveLayout === 'fwd'
        ? 0.5 * (this.wheelStates[0].omegaRadS + this.wheelStates[1].omegaRadS)
        : c.driveLayout === 'awd'
          ? 0.25 * (this.wheelStates[0].omegaRadS + this.wheelStates[1].omegaRadS + this.wheelStates[2].omegaRadS + this.wheelStates[3].omegaRadS)
          : 0.5 * (this.wheelStates[2].omegaRadS + this.wheelStates[3].omegaRadS);

    const activeGearRatio = this.gearIndex === 0 ? -3.1 : c.gearRatios[clamp(this.gearIndex - 1, 0, c.gearRatios.length - 1)];
    const totalRatio = Math.abs(activeGearRatio) * c.finalDrive;
    const wheelBasedRpm = Math.abs(drivenOmega) * totalRatio * (60 / (Math.PI * 2));
    const speedBasedRpm = (Math.abs(vFwd) / rearRadius) * totalRatio * (60 / (Math.PI * 2));
    const engineRpm = clamp(
      Math.max(c.idleRpm, Math.max(wheelBasedRpm, speedBasedRpm) + throttle * 650),
      c.idleRpm,
      c.redlineRpm,
    );

    if (this.gearIndex >= 1 && this.shiftCooldown <= 0) {
      if (engineRpm > c.redlineRpm * 0.93 && this.gearIndex < c.gearRatios.length) {
        this.gearIndex++;
        this.shiftCooldown = 0.18;
      } else if (engineRpm < c.redlineRpm * 0.44 && this.gearIndex > 1 && vFwd > 2.0) {
        this.gearIndex--;
        this.shiftCooldown = 0.22;
      }
    }

    // Engine torque + TC traction control
    const rpmNorm = (engineRpm - c.idleRpm) / Math.max(1, c.redlineRpm - c.idleRpm);
    let driveCmd = isReversing ? -brakeInput * 0.55 : throttle;
    let tcActive = false;
    if (c.tcEnabled && driveCmd > 0.05) {
      const maxRearSlip = Math.max(Math.abs(this.wheelStates[2].slipRatio), Math.abs(this.wheelStates[3].slipRatio));
      if (maxRearSlip > 0.16) {
        const cut = clamp((maxRearSlip - 0.16) / 0.22, 0, 0.72);
        driveCmd *= 1 - cut;
        tcActive = true;
      }
    }
    this.telemetry.tcActive = tcActive;

    const engineTorque = driveCmd * c.peakTorqueNm * engineTorqueFactor(rpmNorm);
    const totalDriveTorque = engineTorque * totalRatio * 0.92; // 8% driveline loss

    // Accumulate world forces & body torques (zero allocations)
    this.tmpForceWorld.set(0, -c.massKg * GRAVITY, 0);
    this.tmpTorqueBody.set(0, 0, 0);

    // Step 1: 4-wheel ground query & suspension normal loads (first pass for ARB)
    for (let i = 0; i < 4; i++) {
      const w = this.wheelStates[i];
      const susp = w.isFront ? c.frontSuspension : c.rearSuspension;

      // World position of strut top mount
      this.tmpMountWorld
        .set(this.mountX[i], this.mountY[i], this.mountZ[i])
        .applyQuaternion(this.quat)
        .add(this.cgPos);

      const grounded = this.groundQuery.query(this.tmpMountWorld.x, this.tmpMountWorld.z, this.tmpMountWorld.y + 0.5, this.hit);
      if (!grounded) {
        w.grounded = false;
        w.compressionM = 0;
        w.compressionVelMs = 0;
        w.normalLoadN = 0;
        w.hubOffsetY = -this.staticComp[i];
        this.prevComp[i] = 0;
        continue;
      }

      const distToGround = this.tmpMountWorld.y - this.hit.height;
      const maxReach = susp.restLengthM + susp.wheelRadiusM;
      const rawComp = maxReach - distToGround;

      if (rawComp <= 0) {
        w.grounded = false;
        w.compressionM = 0;
        w.compressionVelMs = 0;
        w.normalLoadN = 0;
        w.hubOffsetY = -this.staticComp[i];
        this.prevComp[i] = 0;
      } else {
        w.grounded = true;
        const comp = clamp(rawComp, 0, susp.maxTravelM + 0.06);
        const compVel = (comp - this.prevComp[i]) / h;
        this.prevComp[i] = comp;
        w.compressionM = comp;
        w.compressionVelMs = clamp(compVel, -6.0, 6.0);
        w.hubOffsetY = clamp(comp - this.staticComp[i], -0.07, 0.075);

        let fSpring = susp.springRateNm * comp;
        if (comp > susp.maxTravelM) {
          fSpring += susp.bumpStopRateNm * (comp - susp.maxTravelM);
        }
        const damperCoeff = w.compressionVelMs >= 0 ? susp.bumpDamperNsM : susp.reboundDamperNsM;
        const fDamper = damperCoeff * w.compressionVelMs;
        w.normalLoadN = Math.max(0, fSpring + fDamper);
      }
    }

    // Apply front & rear Anti-Roll Bars (ARB) coupling left/right compression
    const frontArb = c.frontSuspension.arbStiffnessNm * (this.wheelStates[0].compressionM - this.wheelStates[1].compressionM);
    if (this.wheelStates[0].grounded) this.wheelStates[0].normalLoadN = Math.max(0, this.wheelStates[0].normalLoadN + frontArb);
    if (this.wheelStates[1].grounded) this.wheelStates[1].normalLoadN = Math.max(0, this.wheelStates[1].normalLoadN - frontArb);

    const rearArb = c.rearSuspension.arbStiffnessNm * (this.wheelStates[2].compressionM - this.wheelStates[3].compressionM);
    if (this.wheelStates[2].grounded) this.wheelStates[2].normalLoadN = Math.max(0, this.wheelStates[2].normalLoadN + rearArb);
    if (this.wheelStates[3].grounded) this.wheelStates[3].normalLoadN = Math.max(0, this.wheelStates[3].normalLoadN - rearArb);

    // Step 2: Per-wheel Pacejka combined-slip tyre forces, brakes, drivetrain & rigid-body torque
    let anyAbs = false;
    const driveSplitF = c.driveLayout === 'fwd' ? 1.0 : c.driveLayout === 'awd' ? c.awdFrontSplit : 0.0;
    const driveSplitR = 1.0 - driveSplitF;

    for (let i = 0; i < 4; i++) {
      const w = this.wheelStates[i];
      const susp = w.isFront ? c.frontSuspension : c.rearSuspension;
      const tyre = w.isFront ? c.frontTyre : c.rearTyre;
      const radius = susp.wheelRadiusM;

      // Dynamic camber from suspension compression + static camber
      w.camberRad = susp.staticCamberRad - w.hubOffsetY * 0.25;

      // Drive torque with limited-slip differential (LSD) equalization across axle
      const axleTorque = totalDriveTorque * (w.isFront ? driveSplitF : driveSplitR);
      const sibling = this.wheelStates[i ^ 1];
      const omegaDiff = sibling.omegaRadS - w.omegaRadS;
      const lsdBias = clamp(omegaDiff * c.lsdLockRatio * 18.0, -Math.abs(axleTorque) * 0.35, Math.abs(axleTorque) * 0.35);
      const wheelDriveTorque = axleTorque * 0.5 + lsdBias;

      // Brake torque (hydraulic bias + ABS modulation + rear handbrake)
      let brakeScale = brakePedal * (w.isFront ? c.brakeBiasFront : 1 - c.brakeBiasFront);
      if (c.absEnabled && brakeScale > 0.05 && Math.abs(w.slipRatio) > 0.16 && speedHoriz > 2.5) {
        brakeScale *= 0.42;
        anyAbs = true;
      }
      let wheelBrakeTorque = brakeScale * c.maxBrakeTorqueNm;
      if (!w.isFront && handbrake > 0.05) {
        wheelBrakeTorque += handbrake * c.maxBrakeTorqueNm * 0.72;
      }

      if (!w.grounded || w.normalLoadN <= 1e-3) {
        // Free-spinning airborne wheel
        const netTau = wheelDriveTorque - Math.sign(w.omegaRadS) * Math.min(Math.abs(w.omegaRadS) * susp.wheelInertiaKgM2 / h, wheelBrakeTorque);
        w.omegaRadS = clamp(w.omegaRadS + (netTau / susp.wheelInertiaKgM2) * h, -140, 260);
        w.rotationRad -= w.omegaRadS * h;
        w.slipRatio *= 0.9;
        w.tanSlipAngle *= 0.9;
        w.combinedSlip = 0;
        continue;
      }

      // Query surface properties under this wheel
      this.tmpMountWorld
        .set(this.mountX[i], this.mountY[i], this.mountZ[i])
        .applyQuaternion(this.quat)
        .add(this.cgPos);
      this.groundQuery.query(this.tmpMountWorld.x, this.tmpMountWorld.z, this.tmpMountWorld.y + 0.5, this.hit);

      // Hub contact point relative to CG in body frame
      const contactLocalY = this.mountY[i] - (susp.restLengthM - w.compressionM) - radius;
      this.tmpHubRel.set(this.mountX[i], contactLocalY, this.mountZ[i]);

      // Body velocity at contact patch: v_patch = v_body + omega_body × r_patch
      this.tmpCross.crossVectors(this.angVel, this.tmpHubRel);
      this.tmpHubVelBody.copy(this.tmpBodyVel).add(this.tmpCross);

      // Project contact velocity into steered wheel local frame (fwd = -Z rotated by steerRad around +Y)
      const cosS = Math.cos(w.steerRad);
      const sinS = Math.sin(w.steerRad);
      // Forward vector in body XZ for steer angle δ (+δ turns left toward -X): (-sin δ, 0, -cos δ)
      // Right vector in body XZ: (cos δ, 0, -sin δ)
      const vxPatch = this.tmpHubVelBody.x * (-sinS) + this.tmpHubVelBody.z * (-cosS); // forward speed of wheel hub
      const vyPatch = this.tmpHubVelBody.x * cosS + this.tmpHubVelBody.z * (-sinS);    // lateral speed of wheel hub (+right)

      // Implicit relaxation-length carcass slip filtering (unconditionally stable as |vx| -> 0!)
      const absVx = Math.max(0.65, Math.abs(vxPatch));
      const rxRate = h / tyre.relaxationX;
      const ryRate = h / tyre.relaxationY;
      const slipTargetX = w.omegaRadS * radius - vxPatch;
      w.slipRatio = clamp((w.slipRatio + rxRate * slipTargetX) / (1 + rxRate * absVx), -1.4, 1.4);
      w.tanSlipAngle = clamp((w.tanSlipAngle + ryRate * (-vyPatch)) / (1 + ryRate * absVx), -1.8, 1.8);

      // Load-sensitive, thermally & wetness modulated friction coefficient μ(Fz)
      const fzRatio = clamp(w.normalLoadN / tyre.fzNominalN, 0.15, 2.4);
      const loadSens = Math.pow(fzRatio, -tyre.loadSensitivity);
      const thermMul = thermalGripFactor(w.tyreTempC, tyre.optTempC[0], tyre.optTempC[1]);
      const effWet = Math.max(this.hit.wetness, this.surfaceWetnessOverride);
      const wetMul = 1.0 - (1.0 - tyre.wetGripFactor) * effWet;
      const hbGripMul = !w.isFront && handbrake > 0.05 ? 1.0 - 0.44 * handbrake : 1.0;

      const muScale = this.hit.gripMultiplier * loadSens * thermMul * wetMul * hbGripMul;
      const fxMax = w.normalLoadN * tyre.peakMuX * muScale;
      const fyMax = w.normalLoadN * tyre.peakMuY * muScale;

      // Normalized combined slip inside friction ellipse
      const sxNorm = w.slipRatio / 0.14;
      const syNorm = w.tanSlipAngle / 0.18;
      const sComb = Math.hypot(sxNorm, syNorm);
      w.combinedSlip = sComb;

      let fxWheel = 0;
      let fyWheel = 0;
      if (sComb > 1e-5) {
        const pacejkaMag = pacejkaEval(sComb * 0.16, tyre.B, tyre.C, tyre.E);
        fxWheel = fxMax * pacejkaMag * (sxNorm / sComb);
        fyWheel = fyMax * pacejkaMag * (syNorm / sComb);
      }

      // Low-speed static Coulomb damping so parked car doesn't creep or shimmer
      if (speedHoriz < 0.8 && Math.abs(driveCmd) < 0.02) {
        fyWheel -= vyPatch * w.normalLoadN * 0.35;
        fxWheel -= vxPatch * w.normalLoadN * 0.25;
      }

      // Rolling resistance
      fxWheel -= Math.sign(vxPatch) * w.normalLoadN * this.hit.rollingResistance;

      // Wheel rotational dynamics: I_w * ω̇ = τ_drive - τ_brake - R * F_x
      const brakeSign = Math.abs(w.omegaRadS) > 0.05 ? Math.sign(w.omegaRadS) : Math.sign(vxPatch);
      const reactionTorque = fxWheel * radius;
      let netWheelTorque = wheelDriveTorque - reactionTorque;
      if (wheelBrakeTorque > 0) {
        const stopTorque = (Math.abs(w.omegaRadS) * susp.wheelInertiaKgM2) / h;
        const appliedBrake = Math.min(wheelBrakeTorque, stopTorque + Math.abs(netWheelTorque));
        if (Math.abs(w.omegaRadS) < 0.35 && Math.abs(wheelDriveTorque) < wheelBrakeTorque) {
          w.omegaRadS = 0;
          netWheelTorque = 0;
        } else {
          netWheelTorque -= brakeSign * appliedBrake;
        }
      }
      w.omegaRadS = clamp(w.omegaRadS + (netWheelTorque / susp.wheelInertiaKgM2) * h, -120, 260);
      // Forward motion (`-Z`) rolls wheel with negative X rotation (`spinHub.rotation.x -= ω·h`)
      w.rotationRad -= w.omegaRadS * h;

      // Rotate tyre horizontal forces back to body frame
      const fxBody = fxWheel * (-sinS) + fyWheel * cosS;
      const fzBody = fxWheel * (-cosS) + fyWheel * (-sinS);
      const fyBody = w.normalLoadN;

      // Anti-dive / anti-squat pitch reaction reduction (physical suspension geometry)
      const effectiveCgLeverY = contactLocalY * (1 - susp.antiPitchRatio);
      this.tmpForceBody.set(fxBody, fyBody, fzBody);

      // Add force to world total
      this.tmpVec.copy(this.tmpForceBody).applyQuaternion(this.quat);
      this.tmpForceWorld.add(this.tmpVec);

      // Add torque r × F in body frame (using anti-pitch effective vertical lever for longitudinal force)
      this.tmpCross.set(
        this.tmpHubRel.y * fzBody - this.tmpHubRel.z * fyBody - (this.tmpHubRel.y - effectiveCgLeverY) * fzBody,
        this.tmpHubRel.z * fxBody - this.tmpHubRel.x * fzBody,
        this.tmpHubRel.x * fyBody - this.tmpHubRel.y * fxBody,
      );
      this.tmpTorqueBody.add(this.tmpCross);
    }
    this.telemetry.absActive = anyAbs;

    // Step 3: Aerodynamic drag & front/rear downforce
    const qDyn = 0.5 * AIR_DENSITY * speedHoriz * speedHoriz;
    if (speedHoriz > 0.2) {
      const dragN = qDyn * c.aeroCdA;
      this.tmpForceWorld.x -= (this.vel.x / speedHoriz) * dragN;
      this.tmpForceWorld.z -= (this.vel.z / speedHoriz) * dragN;

      const dfFront = qDyn * c.aeroClAFront;
      const dfRear = qDyn * c.aeroClARear;
      this.tmpForceWorld.y -= dfFront + dfRear;
      // Pitch torque from aero balance
      const zF = this.mountZ[0];
      const zR = this.mountZ[2];
      this.tmpTorqueBody.x += zF * dfFront + zR * dfRear;
    }

    // Optional style-driven drift yaw stability assist (0.0 for GT3, active for Rally/Anime)
    if (c.driftYawAssist > 0 && speedHoriz > 4.0) {
      const targetYawRate = (vFwd / c.wheelbaseM) * Math.tan(this.steerAngle) * (1 + handbrake * 0.45);
      const yawErr = targetYawRate - this.angVel.y;
      this.tmpTorqueBody.y += yawErr * c.inertiaBody[1] * c.driftYawAssist * 5.2;
    }

    // Subtle chassis angular damping for rock-solid pitch/roll composure
    this.tmpTorqueBody.x -= this.angVel.x * c.inertiaBody[0] * 1.15;
    this.tmpTorqueBody.z -= this.angVel.z * c.inertiaBody[2] * 1.35;
    this.tmpTorqueBody.y -= this.angVel.y * c.inertiaBody[1] * 0.35;

    // Step 4: 6-DOF Rigid-Body Semi-Implicit Euler Integration
    const invMass = 1 / c.massKg;
    this.vel.addScaledVector(this.tmpForceWorld, invMass * h);

    // Stop negligible parked creep cleanly
    if (Math.abs(driveCmd) < 0.01 && brakeInput < 0.01 && speedHoriz < 0.06 && Math.abs(this.vel.y) < 0.05) {
      this.vel.x *= 0.88;
      this.vel.z *= 0.88;
      this.angVel.y *= 0.88;
    }

    this.cgPos.addScaledVector(this.vel, h);

    // Euler's rotational equations in body frame: I * ω̇ = τ - ω × (I·ω)
    const [ix, iy, iz] = c.inertiaBody;
    const wx = this.angVel.x;
    const wy = this.angVel.y;
    const wz = this.angVel.z;
    const ax = (this.tmpTorqueBody.x - (wy * (iz * wz) - wz * (iy * wy))) / ix;
    const ay = (this.tmpTorqueBody.y - (wz * (ix * wx) - wx * (iz * wz))) / iy;
    const az = (this.tmpTorqueBody.z - (wx * (iy * wy) - wy * (ix * wx))) / iz;

    this.angVel.x = clamp(wx + ax * h, -2.5, 2.5);
    this.angVel.y = clamp(wy + ay * h, -4.5, 4.5);
    this.angVel.z = clamp(wz + az * h, -2.5, 2.5);

    // Quaternion derivative update: q <- normalize(q + 0.5 * h * q * [ω, 0])
    this.tmpQDot.set(this.angVel.x, this.angVel.y, this.angVel.z, 0).premultiply(this.quat);
    this.quat.x += 0.5 * h * this.tmpQDot.x;
    this.quat.y += 0.5 * h * this.tmpQDot.y;
    this.quat.z += 0.5 * h * this.tmpQDot.z;
    this.quat.w += 0.5 * h * this.tmpQDot.w;
    this.quat.normalize();

    // Clamp extreme pitch/roll angles so car never flips on harsh kerb/barrier impacts
    this.tmpEuler.setFromQuaternion(this.quat, 'YXZ');
    this.heading = this.tmpEuler.y;
    const clampedPitch = clamp(this.tmpEuler.x, -0.11, 0.11);
    const clampedRoll = clamp(this.tmpEuler.z, -0.14, 0.14);
    if (clampedPitch !== this.tmpEuler.x || clampedRoll !== this.tmpEuler.z) {
      this.tmpEuler.x = clampedPitch;
      this.tmpEuler.z = clampedRoll;
      this.quat.setFromEuler(this.tmpEuler);
    }

    // Resolve optional track SAFER barrier contact
    if (this.groundQuery.resolveBarrierContact) {
      const hitWall = this.groundQuery.resolveBarrierContact(
        this.cgPos,
        this.vel,
        c.halfWidthM,
        c.halfLengthM,
      );
      if (hitWall) {
        this.angVel.y *= 0.65;
      }
    }

    // Ground floor safety guard (never tunnel beneath terrain)
    this.groundQuery.query(this.cgPos.x, this.cgPos.z, this.cgPos.y + 1.0, this.hit);
    const minCgY = this.hit.height + c.cgHeightM - 0.14;
    if (this.cgPos.y < minCgY) {
      this.cgPos.y = minCgY;
      if (this.vel.y < 0) this.vel.y = 0;
    }

    this.pos.set(this.cgPos.x, this.hit.height, this.cgPos.z);
  }

  private updateThermalAndTelemetry(dt: number, input: VehicleControlInput): void {
    const c = this.config;
    this.tmpInvQuat.copy(this.quat).invert();
    this.tmpBodyVel.copy(this.vel).applyQuaternion(this.tmpInvQuat);

    const vFwd = -this.tmpBodyVel.z;
    const vLat = this.tmpBodyVel.x;
    const speedMs = Math.hypot(vFwd, vLat);

    // Filtered longitudinal & lateral G-forces
    const rawLongG = (vFwd - this.prevBodyVz) / (dt * GRAVITY);
    const rawLatG = (vLat - this.prevBodyVx) / (dt * GRAVITY) + (this.angVel.y * vFwd) / GRAVITY;
    this.prevBodyVz = vFwd;
    this.prevBodyVx = vLat;
    this.telemetry.longG += (clamp(rawLongG, -4, 4) - this.telemetry.longG) * Math.min(1, dt * 12);
    this.telemetry.latG += (clamp(rawLatG, -4, 4) - this.telemetry.latG) * Math.min(1, dt * 12);

    // Update live tyre & brake rotor thermal models
    const isBraking = input.brake > 0.05 && vFwd > 0.8;
    let sumTyreC = 0;
    let maxBrakeC = AMBIENT_TEMP_C;
    const airflow = 1.0 + speedMs * 0.14;

    for (let i = 0; i < 4; i++) {
      const w = this.wheelStates[i];
      // Friction slip power heats tyre tread; airflow + rolling cools toward ambient
      const slipWork = w.combinedSlip * Math.min(speedMs, 75) * (w.normalLoadN / 3500);
      const tyreHeatRate = slipWork * 0.42;
      const tyreCoolRate = (w.tyreTempC - AMBIENT_TEMP_C) * (0.018 + 0.0018 * airflow);
      w.tyreTempC = clamp(w.tyreTempC + (tyreHeatRate - tyreCoolRate) * dt, AMBIENT_TEMP_C, 130);
      w.tyreTempNorm = clamp((w.tyreTempC - 25) / 100, 0, 1);
      sumTyreC += w.tyreTempC;

      // Brake kinetic energy heats rotors (front biased); duct airflow cools exponentially
      const brakeShare = w.isFront ? c.brakeBiasFront : 1 - c.brakeBiasFront;
      const brakeHeatRate = isBraking ? input.brake * brakeShare * speedMs * 22.0 : 0;
      const hbHeat = !w.isFront && input.handbrake > 0.05 ? input.handbrake * speedMs * 5.2 : 0;
      const brakeCoolRate = (w.brakeTempC - 35) * (0.06 + 0.008 * airflow);
      w.brakeTempC = clamp(w.brakeTempC + (brakeHeatRate + hbHeat - brakeCoolRate) * dt, 35, 900);
      w.brakeTempNorm = clamp((w.brakeTempC - 160) / 640, 0, 1);
      if (w.brakeTempC > maxBrakeC) maxBrakeC = w.brakeTempC;
    }

    // RPM & gear telemetry
    const rearRadius = c.rearSuspension.wheelRadiusM;
    const activeGearRatio = this.gearIndex === 0 ? 3.1 : c.gearRatios[clamp(this.gearIndex - 1, 0, c.gearRatios.length - 1)];
    const rawRpm = (Math.abs(vFwd) / rearRadius) * activeGearRatio * c.finalDrive * (60 / (Math.PI * 2));
    const rpm = Math.round(clamp(Math.max(c.idleRpm, rawRpm + input.throttle * 720), c.idleRpm, c.redlineRpm));

    let gearStr = 'N';
    if (this.gearIndex === 0 && vFwd < -0.25) gearStr = 'R';
    else if (speedMs > 0.35 || input.throttle > 0.05) gearStr = String(Math.max(1, this.gearIndex));

    const slipAngleDeg = speedMs > 2.2 ? Math.abs(Math.atan2(vLat, Math.max(1, Math.abs(vFwd))) * (180 / Math.PI)) : 0;
    const isDrifting =
      speedMs > 7.5 &&
      (slipAngleDeg > 8.5 || (input.handbrake > 0.1 && Math.abs(this.steerAngle) > 0.08));

    this.tmpEuler.setFromQuaternion(this.quat, 'YXZ');

    this.telemetry.speedMs = speedMs;
    this.telemetry.speedKmh = Math.round(speedMs * 3.6);
    this.telemetry.forwardSpeedMs = vFwd;
    this.telemetry.lateralSpeedMs = vLat;
    this.telemetry.gear = gearStr;
    this.telemetry.gearIndex = this.gearIndex;
    this.telemetry.rpm = rpm;
    this.telemetry.steerAngleRad = this.steerAngle;
    this.telemetry.slipAngleDeg = Number(slipAngleDeg.toFixed(1));
    this.telemetry.pitchRad = this.tmpEuler.x;
    this.telemetry.rollRad = this.tmpEuler.z;
    this.telemetry.heaveM = clamp(this.cgPos.y - (this.pos.y + c.cgHeightM), -0.09, 0.09);
    this.telemetry.tyreTempC = Math.round(sumTyreC * 0.25);
    this.telemetry.tyreTempNorm = Number(clamp((sumTyreC * 0.25 - 25) / 100, 0, 1).toFixed(3));
    this.telemetry.brakeTempC = Math.round(maxBrakeC);
    this.telemetry.brakeTempNorm = Number(clamp((maxBrakeC - 160) / 640, 0, 1).toFixed(3));
    this.telemetry.isDrifting = isDrifting;
    this.telemetry.isBraking = isBraking;
  }
}
