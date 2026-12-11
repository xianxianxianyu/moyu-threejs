import * as THREE from 'three';
import type { VehicleTelemetry } from './VehicleTelemetry';

/** Structural wheel-rig contract satisfied by `StandardCarRig` without coupling Q1 runtime to Q4 assets. */
export interface ArticulatedWheelRigLike {
  readonly id: 'fl' | 'fr' | 'rl' | 'rr';
  readonly isFront: boolean;
  readonly isLeft: boolean;
  readonly restMountY: number;
  readonly mount: THREE.Object3D;
  readonly steerPivot: THREE.Object3D;
  readonly spinHub: THREE.Object3D;
  readonly caliper?: THREE.Object3D;
}

/** Structural vehicle-rig contract satisfied by `StandardCarRig` and future articulated vehicles. */
export interface ArticulatedCarRigLike {
  readonly root: THREE.Object3D;
  readonly chassisSpringGroup: THREE.Object3D;
  readonly wheels: Readonly<{
    fl: ArticulatedWheelRigLike;
    fr: ArticulatedWheelRigLike;
    rl: ArticulatedWheelRigLike;
    rr: ArticulatedWheelRigLike;
  }>;
  readonly steeringWheel: THREE.Object3D | null;
  readonly wheelbase: number;
  readonly trackWidth: number;
}

/** Canonical extensible joint IDs prepared for Level 2 opening panels, active aero & exploded views. */
export type ArticulatedJointId =
  | 'doorLeft'
  | 'doorRight'
  | 'hood'
  | 'trunk'
  | 'engineDeck'
  | 'activeWing'
  | (string & {});

export interface ArticulatedJointSpec {
  readonly id: ArticulatedJointId;
  /** Pivot `Object3D` rotated around `axis` and/or translated along `explodeOffset`. */
  readonly pivot: THREE.Object3D;
  /** Local rotation axis when articulated (normalized automatically). */
  readonly axis?: THREE.Vector3;
  /** Minimum angle (radians) at `value = 0` (default `0`). */
  readonly minAngleRad?: number;
  /** Maximum angle (radians) at `value = 1` (e.g. `1.15` rad for scissor/dihedral door). */
  readonly maxAngleRad?: number;
  /** Optional local translation offset at `explodeFactor = 1` for Level 2 Exploded View. */
  readonly explodeOffset?: THREE.Vector3;
}

export interface ArticulatedRigSolverOptions {
  /** Steering wheel visual gain relative to road-wheel angle (default `3.2` ≈ 1.5 turns lock-to-lock). */
  steeringWheelGain?: number;
  /** Local spin axis of `rig.steeringWheel` (default `(0, 1, 0)` for Ferrari GLB; `(0, 0, 1)` for Blender `STEER`). */
  steerSpinAxis?: THREE.Vector3;
  /** Clamped downward wheel droop limit in metres (default `-0.048`). */
  minWheelOffsetM?: number;
  /** Clamped upward wheel compression limit in metres so tires stay clear of fenders (default `0.036`). */
  maxWheelOffsetM?: number;
  /** Static negative camber in radians applied to wheel hubs (default `-0.025`). */
  staticCamberRad?: number;
  /** Dynamic camber gain per metre of suspension compression (default `0.24`). */
  dynamicCamberGain?: number;
}

interface InternalJointRecord {
  readonly id: ArticulatedJointId;
  readonly pivot: THREE.Object3D;
  readonly axis: THREE.Vector3;
  readonly minAngleRad: number;
  readonly maxAngleRad: number;
  readonly basePos: THREE.Vector3;
  readonly baseQuat: THREE.Quaternion;
  readonly explodeOffset: THREE.Vector3;
  value: number;
}

/**
 * Q1 Universal Zero-GC Articulated Rig Kinematics Solver (`src/runtime/ArticulatedRigSolver.ts`):
 *
 * Level 1 & Level 2 unified rig driver reading strictly from `VehicleTelemetry`:
 * - Sprung chassis pitch / roll / heave (`chassisSpringGroup`)
 * - 4-wheel independent vertical suspension travel (`wheelCompression[0..3]`) with non-spinning caliper tracking
 * - Exact Ackermann inner/outer front wheel steering angles + speed/compression camber
 * - Independent 4-wheel spin (`wheelSpinRad[0..3]`)
 * - Synchronized interior steering wheel (`steerAngleRad * 3.2`)
 * - Extensible Level 2 joint map hooks (`doorLeft`, `doorRight`, `hood`, `engineDeck`, `activeWing`) + `explodeFactor`
 */
export class ArticulatedRigSolver {
  readonly rig: ArticulatedCarRigLike;
  private readonly wheelList: readonly [
    ArticulatedWheelRigLike,
    ArticulatedWheelRigLike,
    ArticulatedWheelRigLike,
    ArticulatedWheelRigLike,
  ];
  private readonly wheelBaseX: Float32Array;
  private readonly wheelBaseZ: Float32Array;
  private readonly steerSpinAxis: THREE.Vector3;
  private readonly baseSteerQuat: THREE.Quaternion | null;
  private readonly steeringWheelGain: number;
  private readonly minWheelOffsetM: number;
  private readonly maxWheelOffsetM: number;
  private readonly staticCamberRad: number;
  private readonly dynamicCamberGain: number;
  private readonly joints = new Map<ArticulatedJointId, InternalJointRecord>();

  // Strictly pre-allocated scratch objects (ZERO per-frame heap allocations)
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly ackermannOut = { fl: 0, fr: 0 };

  constructor(rig: ArticulatedCarRigLike, opts: ArticulatedRigSolverOptions = {}) {
    this.rig = rig;
    this.wheelList = [rig.wheels.fl, rig.wheels.fr, rig.wheels.rl, rig.wheels.rr];
    this.wheelBaseX = new Float32Array(4);
    this.wheelBaseZ = new Float32Array(4);
    for (let i = 0; i < 4; i++) {
      this.wheelBaseX[i] = this.wheelList[i].mount.position.x;
      this.wheelBaseZ[i] = this.wheelList[i].mount.position.z;
    }

    this.steeringWheelGain = opts.steeringWheelGain ?? 3.2;
    this.steerSpinAxis = (opts.steerSpinAxis ?? new THREE.Vector3(0, 1, 0)).clone().normalize();
    this.baseSteerQuat = rig.steeringWheel ? rig.steeringWheel.quaternion.clone() : null;
    this.minWheelOffsetM = opts.minWheelOffsetM ?? -0.048;
    this.maxWheelOffsetM = opts.maxWheelOffsetM ?? 0.036;
    this.staticCamberRad = opts.staticCamberRad ?? -0.025;
    this.dynamicCamberGain = opts.dynamicCamberGain ?? 0.24;
  }

  /** Register an extensible Level 2 articulated joint (door, hood, engine deck, active aero wing, etc.). */
  registerJoint(spec: ArticulatedJointSpec): void {
    this.joints.set(spec.id, {
      id: spec.id,
      pivot: spec.pivot,
      axis: (spec.axis ?? new THREE.Vector3(1, 0, 0)).clone().normalize(),
      minAngleRad: spec.minAngleRad ?? 0,
      maxAngleRad: spec.maxAngleRad ?? 0,
      basePos: spec.pivot.position.clone(),
      baseQuat: spec.pivot.quaternion.clone(),
      explodeOffset: (spec.explodeOffset ?? new THREE.Vector3(0, 0, 0)).clone(),
      value: 0,
    });
  }

  /** Set a registered joint's normalized opening/articulation target in `[0, 1]`. */
  setJointValue(id: ArticulatedJointId, normalized01: number): void {
    const rec = this.joints.get(id);
    if (!rec) return;
    rec.value = normalized01 <= 0 ? 0 : normalized01 >= 1 ? 1 : normalized01;
  }

  /** Read a registered joint's current normalized value in `[0, 1]`. */
  getJointValue(id: ArticulatedJointId): number {
    return this.joints.get(id)?.value ?? 0;
  }

  /** List all registered extensible joint IDs. */
  getJointIds(): ArticulatedJointId[] {
    return Array.from(this.joints.keys());
  }

  /** Compute exact Ackermann front-left and front-right wheel steering angles (zero-GC). */
  computeAckermann(steerAngleRad: number): Readonly<{ fl: number; fr: number }> {
    let leftAngle = steerAngleRad;
    let rightAngle = steerAngleRad;
    if (Math.abs(steerAngleRad) > 1e-4) {
      const wb = Math.max(0.5, this.rig.wheelbase);
      const tw = Math.max(0.5, this.rig.trackWidth);
      const turnRadius = wb / Math.tan(Math.abs(steerAngleRad));
      const inner = Math.atan(wb / Math.max(1.2, turnRadius - tw * 0.5));
      const outer = Math.atan(wb / (turnRadius + tw * 0.5));
      if (steerAngleRad > 0) {
        leftAngle = inner;
        rightAngle = outer;
      } else {
        leftAngle = -outer;
        rightAngle = -inner;
      }
    }
    this.ackermannOut.fl = leftAngle;
    this.ackermannOut.fr = rightAngle;
    return this.ackermannOut;
  }

  /**
   * Apply full Level 1 + registered Level 2 kinematics directly from `VehicleTelemetry` with ZERO allocations.
   * Optionally updates the rig root's world position and yaw heading when supplied.
   */
  apply(
    telemetry: Readonly<VehicleTelemetry>,
    worldPos?: Readonly<THREE.Vector3>,
    worldYawRad?: number,
  ): Readonly<{ fl: number; fr: number }> {
    if (worldPos) {
      this.rig.root.position.set(worldPos.x, worldPos.y, worldPos.z);
    }
    if (worldYawRad !== undefined) {
      this.rig.root.rotation.set(0, worldYawRad, 0);
    }

    const ack = this.computeAckermann(telemetry.steerAngleRad);
    const explode = telemetry.explodeFactor <= 0 ? 0 : telemetry.explodeFactor >= 1 ? 1 : telemetry.explodeFactor;

    // 1. 4-Wheel Independent Vertical Suspension Travel, Ackermann Steering, Dynamic Camber & Wheel Spin
    //    (Non-spinning caliper is child of `steerPivot` inside `mount`, so it automatically tracks vertical heave & steer!)
    for (let i = 0; i < 4; i++) {
      const wr = this.wheelList[i];
      const rawComp = telemetry.wheelCompression[i];
      const clampedComp =
        rawComp < this.minWheelOffsetM
          ? this.minWheelOffsetM
          : rawComp > this.maxWheelOffsetM
            ? this.maxWheelOffsetM
            : rawComp;

      // Subtle lateral expansion when Level 2 explodeFactor > 0
      const explodeOutX = explode > 0 ? (wr.isLeft ? -0.45 : 0.45) * explode : 0;
      wr.mount.position.set(
        this.wheelBaseX[i] + explodeOutX,
        wr.restMountY + clampedComp,
        this.wheelBaseZ[i],
      );

      const steerY = i === 0 ? ack.fl : i === 1 ? ack.fr : 0;
      const camberRad = this.staticCamberRad - clampedComp * this.dynamicCamberGain;
      const camberSign = wr.isLeft ? -1 : 1;
      wr.steerPivot.rotation.set(0, steerY, camberRad * camberSign);
      wr.spinHub.rotation.x = telemetry.wheelSpinRad[i];
    }

    // 2. Sprung Chassis Pitch / Roll / Heave (+ vertical lift during Exploded View)
    this.rig.chassisSpringGroup.rotation.x = telemetry.pitchRad;
    this.rig.chassisSpringGroup.rotation.z = telemetry.rollRad;
    this.rig.chassisSpringGroup.position.y = telemetry.heaveM + explode * 0.32;

    // 3. Synchronized Interior Steering Wheel (`steerAngleRad * 3.2`)
    if (this.rig.steeringWheel && this.baseSteerQuat) {
      this.tmpQuat.setFromAxisAngle(this.steerSpinAxis, telemetry.steerAngleRad * this.steeringWheelGain);
      this.rig.steeringWheel.quaternion.copy(this.baseSteerQuat).multiply(this.tmpQuat);
    }

    // 4. Extensible Level 2 Joints (doors, hood, engine deck, active wing, exploded-view offsets)
    if (this.joints.size > 0) {
      for (const rec of this.joints.values()) {
        const angle =
          rec.id === 'activeWing' && Math.abs(telemetry.aeroWingAngleRad) > 1e-5
            ? telemetry.aeroWingAngleRad
            : rec.minAngleRad + (rec.maxAngleRad - rec.minAngleRad) * rec.value;

        this.tmpQuat.setFromAxisAngle(rec.axis, angle);
        rec.pivot.quaternion.copy(rec.baseQuat).multiply(this.tmpQuat);
        rec.pivot.position.set(
          rec.basePos.x + rec.explodeOffset.x * explode,
          rec.basePos.y + rec.explodeOffset.y * explode,
          rec.basePos.z + rec.explodeOffset.z * explode,
        );
      }
    }

    return ack;
  }
}

export function createArticulatedRigSolver(
  rig: ArticulatedCarRigLike,
  opts?: ArticulatedRigSolverOptions,
): ArticulatedRigSolver {
  return new ArticulatedRigSolver(rig, opts);
}
