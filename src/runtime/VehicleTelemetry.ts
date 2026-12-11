import type { VehicleControlInput, VehiclePhysics6DOF } from './VehiclePhysics6DOF';

/** Canonical 4-wheel array index order (`Float32Array(4)`): Front-Left, Front-Right, Rear-Left, Rear-Right. */
export const WHEEL_INDEX = {
  FL: 0,
  FR: 1,
  RL: 2,
  RR: 3,
} as const;

/** Minimum/maximum rotor temperatures (°C) mapped onto normalized `brakeTemp` `[0, 1]`. */
export const BRAKE_TEMP_MIN_C = 60;
export const BRAKE_TEMP_MAX_C = 900;

/** Interactive automotive optics & indicator state carried on `VehicleTelemetry`. */
export interface VehicleLightsTelemetry {
  drl: boolean;
  lowBeam: boolean;
  brake: boolean;
  hazard: boolean;
  leftTurn: boolean;
  rightTurn: boolean;
  /** Periodic blink phase in `[0, 1)` advancing at `1.5 Hz` when hazard or turn indicators are active. */
  blinkPhase: number;
}

/**
 * Q1 Universal Zero-GC Mutable Telemetry Bus (`src/runtime/VehicleTelemetry.ts`):
 *
 * Single pre-allocated state struct bridging 480 Hz `VehiclePhysics6DOF` (or studio inspection tools)
 * to `ArticulatedRigSolver`, dynamic `BakedContactShadow`, Q3 thermal/optics shaders, and HUD strips
 * with strictly ZERO per-frame heap allocations.
 */
export interface VehicleTelemetry {
  // Driving kinematics
  speedKmh: number;
  rpm: number;
  gear: string;
  throttle: number;
  brake: number;
  handbrake: number;
  steerAngleRad: number;
  longG: number;
  latG: number;
  pitchRad: number;
  rollRad: number;
  heaveM: number;

  // Per-wheel zero-GC typed arrays (order: 0=FL, 1=FR, 2=RL, 3=RR)
  /** Suspension vertical hub displacement relative to static ride height in metres (`+` = compressed upward into arch). */
  readonly wheelCompression: Float32Array;
  /** Airborne vertical tire-to-ground clearance in metres (`0` when firmly grounded, `> 0` when lifted). */
  readonly wheelClearance: Float32Array;
  /** Cumulative wheel hub rotation angle around local +X in radians. */
  readonly wheelSpinRad: Float32Array;
  /** Combined normalized tyre slip intensity (`0` = pure rolling, `> 1` = saturated slip / drift). */
  readonly wheelSlip: Float32Array;
  /** Normalized brake rotor heat in `[0, 1]`, mapping `60°C .. 900°C`. */
  readonly brakeTemp: Float32Array;
  /** Normalized tyre tread heat in `[0, 1]`. */
  readonly tyreTemp: Float32Array;

  // Interactive optics & mechanical articulation state
  readonly lights: VehicleLightsTelemetry;
  /** Active rear aerodynamic wing pitch angle in radians (`0` = stowed, `> 0` = high-downforce / airbrake). */
  aeroWingAngleRad: number;
  /** Exploded-view assembly separation factor in `[0, 1]` (`0` = assembled, `1` = exploded). */
  explodeFactor: number;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/** Map normalized `brakeTemp` `[0, 1]` to physical rotor temperature in Celsius (`60°C .. 900°C`). */
export function brakeTempNormToCelsius(norm: number): number {
  return BRAKE_TEMP_MIN_C + clamp01(norm) * (BRAKE_TEMP_MAX_C - BRAKE_TEMP_MIN_C);
}

/** Map physical brake rotor temperature in Celsius (`60°C .. 900°C`) to normalized `[0, 1]`. */
export function celsiusToBrakeTempNorm(tempC: number): number {
  return clamp01((tempC - BRAKE_TEMP_MIN_C) / (BRAKE_TEMP_MAX_C - BRAKE_TEMP_MIN_C));
}

/**
 * Allocate a fresh zero-GC `VehicleTelemetry` instance once at startup.
 * Mutate fields and typed array elements in-place each frame.
 */
export function createVehicleTelemetry(): VehicleTelemetry {
  const wheelCompression = new Float32Array(4);
  const wheelClearance = new Float32Array(4);
  const wheelSpinRad = new Float32Array(4);
  const wheelSlip = new Float32Array(4);
  const brakeTemp = new Float32Array(4);
  const tyreTemp = new Float32Array(4);
  tyreTemp.fill(0.35);

  return {
    speedKmh: 0,
    rpm: 1150,
    gear: 'N',
    throttle: 0,
    brake: 0,
    handbrake: 0,
    steerAngleRad: 0,
    longG: 0,
    latG: 0,
    pitchRad: 0,
    rollRad: 0,
    heaveM: 0,
    wheelCompression,
    wheelClearance,
    wheelSpinRad,
    wheelSlip,
    brakeTemp,
    tyreTemp,
    lights: {
      drl: true,
      lowBeam: true,
      brake: false,
      hazard: false,
      leftTurn: false,
      rightTurn: false,
      blinkPhase: 0,
    },
    aeroWingAngleRad: 0,
    explodeFactor: 0,
  };
}

/**
 * Advance `lights.blinkPhase` in `[0, 1)` at `freqHz` (default `1.5 Hz` automotive indicator cadence).
 * Resets phase cleanly to `0` when all turn/hazard signals are off.
 * Returns `true` when any turn/hazard signal is actively blinking.
 */
export function advanceLightsBlinkPhase(
  lights: VehicleLightsTelemetry,
  dtSec: number,
  freqHz = 1.5,
): boolean {
  const active = lights.hazard || lights.leftTurn || lights.rightTurn;
  if (!active) {
    lights.blinkPhase = 0;
    return false;
  }
  lights.blinkPhase = (lights.blinkPhase + Math.max(0, dtSec) * freqHz) % 1.0;
  return true;
}

/**
 * Zero-GC bridge copying live 480 Hz `VehiclePhysics6DOF` state and driver inputs into `VehicleTelemetry`.
 * Preserves user-controlled `lights` toggles (`drl`, `lowBeam`, `hazard`, `leftTurn`, `rightTurn`),
 * `aeroWingAngleRad`, and `explodeFactor`, while driving `lights.brake` from active braking/handbrake.
 */
export function syncVehicleTelemetryFrom6DOF(
  out: VehicleTelemetry,
  sim: VehiclePhysics6DOF,
  input: Readonly<VehicleControlInput>,
  options: { overrideBrakeLight?: boolean; brakeTempOverride?: number | null } = {},
): void {
  const t = sim.telemetry;
  out.speedKmh = t.speedKmh;
  out.rpm = t.rpm;
  out.gear = t.gear;
  out.throttle = clamp01(input.throttle);
  out.brake = clamp01(input.brake);
  out.handbrake = clamp01(input.handbrake);
  out.steerAngleRad = t.steerAngleRad;
  out.longG = t.longG;
  out.latG = t.latG;
  out.pitchRad = t.pitchRad;
  out.rollRad = t.rollRad;
  out.heaveM = t.heaveM;

  const cfg = sim.getConfig();
  for (let i = 0; i < 4; i++) {
    const w = t.wheels[i];
    out.wheelCompression[i] = w.hubOffsetY;
    if (w.grounded) {
      out.wheelClearance[i] = 0;
    } else {
      const rest = w.isFront ? cfg.frontSuspension.restLengthM : cfg.rearSuspension.restLengthM;
      out.wheelClearance[i] = Math.max(0.02, rest * 0.45 + Math.max(0, t.heaveM));
    }
    out.wheelSpinRad[i] = w.rotationRad;
    out.wheelSlip[i] = w.combinedSlip;
    out.brakeTemp[i] =
      options.brakeTempOverride !== undefined && options.brakeTempOverride !== null
        ? clamp01(options.brakeTempOverride)
        : celsiusToBrakeTempNorm(w.brakeTempC);
    out.tyreTemp[i] = clamp01(w.tyreTempNorm);
  }

  if (options.overrideBrakeLight !== undefined) {
    out.lights.brake = options.overrideBrakeLight;
  } else {
    out.lights.brake = t.isBraking || input.brake > 0.08 || input.handbrake > 0.1;
  }
}

/** Return the peak normalized brake rotor temperature across all 4 wheels in `[0, 1]`. */
export function getPeakBrakeTemp(telemetry: Readonly<VehicleTelemetry>): number {
  const bt = telemetry.brakeTemp;
  let peak = bt[0];
  if (bt[1] > peak) peak = bt[1];
  if (bt[2] > peak) peak = bt[2];
  if (bt[3] > peak) peak = bt[3];
  return peak;
}

/** Return the mean wheel airborne clearance in metres across all 4 wheels. */
export function getMeanWheelClearance(telemetry: Readonly<VehicleTelemetry>): number {
  const c = telemetry.wheelClearance;
  return (c[0] + c[1] + c[2] + c[3]) * 0.25;
}
