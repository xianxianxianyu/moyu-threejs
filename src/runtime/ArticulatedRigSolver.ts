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
  | 'doorL'
  | 'doorR'
  | 'doorLeft'
  | 'doorRight'
  | 'hood'
  | 'trunk'
  | 'engineDeck'
  | 'wingActive'
  | 'activeWing'
  | (string & {});

/** Structural Level 2 joint descriptor (matches Q2 `IndustrialAssemblyManifest['joints'][number]` without Q1->Q2 coupling). */
export interface IndustrialJointSpecLike {
  readonly id: string;
  readonly nodeName: string;
  readonly label: string;
  readonly kind: 'hinge' | 'slide' | 'aero_flap' | 'steer' | 'spin';
  readonly pivotLocal: readonly [number, number, number];
  readonly axisLocal: readonly [number, number, number];
  readonly minAngleRad: number;
  readonly maxAngleRad: number;
  readonly explodeOffsetM: readonly [number, number, number];
  readonly hotspotLocal: readonly [number, number, number];
  readonly stiffness: number;
  readonly damping: number;
  readonly closeOnDrive?: boolean;
}

/** Structural Level 2 explodable rigid-cluster descriptor (V8 engine block, 4-corner suspension, etc.). */
export interface IndustrialExplodableClusterLike {
  readonly nodeName: string;
  readonly label: string;
  readonly explodeOffsetM: readonly [number, number, number];
}

/** Structural Level 2 industrial assembly manifest contract satisfied by `*.joints.json`. */
export interface IndustrialAssemblyManifestLike {
  readonly vehicleId: string;
  readonly rigLevel: 2;
  readonly license: string;
  readonly rigidClusters: readonly string[];
  readonly joints: readonly IndustrialJointSpecLike[];
  readonly explodableClusters?: readonly IndustrialExplodableClusterLike[];
}

export interface ArticulatedJointSpec {
  readonly id: ArticulatedJointId;
  /** Pivot `Object3D` rotated around `axis` and/or translated along `explodeOffset`. */
  readonly pivot: THREE.Object3D;
  /** Optional human-readable label. */
  readonly label?: string;
  /** Optional mechanical joint kind (`hinge` | `slide` | `aero_flap` | `steer` | `spin`). */
  readonly kind?: 'hinge' | 'slide' | 'aero_flap' | 'steer' | 'spin';
  /** Local rotation axis when articulated (normalized automatically). */
  readonly axis?: THREE.Vector3;
  /** Minimum angle (radians) at `value = 0` (default `0`). */
  readonly minAngleRad?: number;
  /** Maximum angle (radians) at `value = 1` (e.g. `1.08` rad for 62° door). */
  readonly maxAngleRad?: number;
  /** Optional local translation offset at `explodeFactor = 1` for Level 2 Exploded View. */
  readonly explodeOffset?: THREE.Vector3;
  /** Optional car-local 3D hotspot pin coordinate. */
  readonly hotspotLocal?: THREE.Vector3;
  /** Critically-damped spring stiffness (default `32`). */
  readonly stiffness?: number;
  /** Critically-damped spring damping (default `11.3`). */
  readonly damping?: number;
  /** Auto-close smoothly above `5 km/h` in Drive Mode (default `true` for non-aero joints). */
  readonly closeOnDrive?: boolean;
}

export interface ArticulatedJointStateSnapshot {
  readonly id: ArticulatedJointId;
  readonly nodeName: string;
  readonly label: string;
  readonly kind: 'hinge' | 'slide' | 'aero_flap' | 'steer' | 'spin';
  readonly target: number;
  readonly value: number;
  readonly angleDeg: number;
  readonly hotspotLocal: readonly [number, number, number];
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
  /** Lateral wheel hub slide distance in metres at `explodeFactor = 1` (default `0.54`). */
  wheelExplodeOutM?: number;
}

interface InternalJointRecord {
  readonly id: ArticulatedJointId;
  readonly nodeName: string;
  readonly label: string;
  readonly kind: 'hinge' | 'slide' | 'aero_flap' | 'steer' | 'spin';
  readonly pivot: THREE.Object3D;
  readonly axis: THREE.Vector3;
  readonly minAngleRad: number;
  readonly maxAngleRad: number;
  readonly basePos: THREE.Vector3;
  readonly baseQuat: THREE.Quaternion;
  readonly explodeOffset: THREE.Vector3;
  readonly hotspotLocal: THREE.Vector3;
  readonly stiffness: number;
  readonly damping: number;
  readonly closeOnDrive: boolean;
  target: number;
  value: number;
  velocity: number;
}

interface InternalClusterRecord {
  readonly nodeName: string;
  readonly label: string;
  readonly node: THREE.Object3D;
  readonly basePos: THREE.Vector3;
  readonly explodeOffset: THREE.Vector3;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function isWingJointId(id: ArticulatedJointId): boolean {
  return id === 'wingActive' || id === 'activeWing';
}

/**
 * Q1 Universal Zero-GC Articulated Rig Kinematics Solver (`src/runtime/ArticulatedRigSolver.ts`):
 *
 * Level 1 & Level 2 unified rig driver reading strictly from `VehicleTelemetry`:
 * - Level 1: Sprung chassis pitch / roll / heave, 4-wheel independent suspension travel with caliper tracking,
 *   exact Ackermann steering, dynamic camber, 4-wheel spin, and synchronized interior steering wheel (`×3.2`).
 * - Level 2: `bindIndustrialAssembly(manifest)` binds any `*.joints.json` rigid-cluster hierarchy with:
 *   - Critically-damped spring interpolation for every articulated joint (`doorL`, `doorR`, `hood`, `engineDeck`, `wingActive`)
 *   - Smooth 3D Industrial Exploded View (`explodeFactor: 0..1`) translating all panels, V8 engine, suspension & wheels
 *   - Automatic Drive-Mode safety auto-close (`> 5 km/h`) & live speed/airbrake Active Aero (`18°` >120 km/h, `42°` hard braking)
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
  private readonly wheelExplodeOutM: number;
  private readonly joints = new Map<ArticulatedJointId, InternalJointRecord>();
  private readonly explodableClusters: InternalClusterRecord[] = [];

  // Smooth spring state for 3D Industrial Exploded View
  private explodeTarget = 0;
  private explodeValue = 0;
  private explodeVelocity = 0;
  private manualWingTarget: number | null = null;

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
    this.wheelExplodeOutM = opts.wheelExplodeOutM ?? 0.54;
  }

  /** Register an extensible Level 2 articulated joint (door, hood, engine deck, active aero wing, etc.). */
  registerJoint(spec: ArticulatedJointSpec): void {
    const kind = spec.kind ?? (isWingJointId(spec.id) ? 'aero_flap' : 'hinge');
    const stiffness = spec.stiffness ?? (kind === 'aero_flap' ? 60 : 32);
    const damping = spec.damping ?? 2 * Math.sqrt(stiffness);
    this.joints.set(spec.id, {
      id: spec.id,
      nodeName: spec.pivot.name || spec.id,
      label: spec.label ?? spec.id,
      kind,
      pivot: spec.pivot,
      axis: (spec.axis ?? new THREE.Vector3(1, 0, 0)).clone().normalize(),
      minAngleRad: spec.minAngleRad ?? 0,
      maxAngleRad: spec.maxAngleRad ?? 0,
      basePos: spec.pivot.position.clone(),
      baseQuat: spec.pivot.quaternion.clone(),
      explodeOffset: (spec.explodeOffset ?? new THREE.Vector3(0, 0, 0)).clone(),
      hotspotLocal: (spec.hotspotLocal ?? spec.pivot.position).clone(),
      stiffness,
      damping,
      closeOnDrive: spec.closeOnDrive ?? kind !== 'aero_flap',
      target: 0,
      value: 0,
      velocity: 0,
    });
  }

  /**
   * Bind a Q2 `IndustrialAssemblyManifest` (`*.joints.json`) to matching rigid-cluster nodes
   * inside `this.rig.root`. Returns the number of articulated joints successfully bound.
   */
  bindIndustrialAssembly(manifest: IndustrialAssemblyManifestLike): number {
    let boundJoints = 0;
    for (const j of manifest.joints) {
      const node = this.rig.root.getObjectByName(j.nodeName);
      if (!node) continue;
      this.registerJoint({
        id: j.id,
        pivot: node,
        label: j.label,
        kind: j.kind,
        axis: new THREE.Vector3(j.axisLocal[0], j.axisLocal[1], j.axisLocal[2]),
        minAngleRad: j.minAngleRad,
        maxAngleRad: j.maxAngleRad,
        explodeOffset: new THREE.Vector3(j.explodeOffsetM[0], j.explodeOffsetM[1], j.explodeOffsetM[2]),
        hotspotLocal: new THREE.Vector3(j.hotspotLocal[0], j.hotspotLocal[1], j.hotspotLocal[2]),
        stiffness: j.stiffness,
        damping: j.damping,
        closeOnDrive: j.closeOnDrive,
      });
      boundJoints++;
    }

    if (manifest.explodableClusters) {
      for (const c of manifest.explodableClusters) {
        const node = this.rig.root.getObjectByName(c.nodeName);
        if (!node) continue;
        // Avoid duplicating any node already registered as an articulated joint
        let alreadyJoint = false;
        for (const rec of this.joints.values()) {
          if (rec.pivot === node) {
            alreadyJoint = true;
            break;
          }
        }
        if (alreadyJoint) continue;
        this.explodableClusters.push({
          nodeName: c.nodeName,
          label: c.label,
          node,
          basePos: node.position.clone(),
          explodeOffset: new THREE.Vector3(c.explodeOffsetM[0], c.explodeOffsetM[1], c.explodeOffsetM[2]),
        });
      }
    }

    return boundJoints;
  }

  /** Set a registered joint's immediate normalized value AND target in `[0, 1]` (backward-compatible). */
  setJointValue(id: ArticulatedJointId, normalized01: number): void {
    const rec = this.joints.get(id);
    if (!rec) return;
    const clamped = clamp01(normalized01);
    rec.target = clamped;
    rec.value = clamped;
    rec.velocity = 0;
    if (isWingJointId(id)) {
      this.manualWingTarget = clamped > 1e-4 ? clamped : null;
    }
  }

  /** Smoothly spring a registered joint toward `normalized01` in `[0, 1]`. */
  setJointTarget(id: ArticulatedJointId, normalized01: number): void {
    const rec = this.joints.get(id);
    if (!rec) return;
    const clamped = clamp01(normalized01);
    rec.target = clamped;
    if (isWingJointId(id)) {
      this.manualWingTarget = clamped > 1e-4 ? clamped : null;
    }
  }

  /** Toggle a registered joint cleanly between closed (`0`) and open (`1`). */
  toggleJoint(id: ArticulatedJointId): number {
    const rec = this.joints.get(id);
    if (!rec) return 0;
    const next = rec.target > 0.5 ? 0 : 1;
    this.setJointTarget(id, next);
    return next;
  }

  /** Open all panel/aero joints smoothly. */
  openAllJoints(includeWing = true): void {
    for (const rec of this.joints.values()) {
      if (!includeWing && isWingJointId(rec.id)) continue;
      rec.target = 1;
      if (isWingJointId(rec.id)) this.manualWingTarget = 1;
    }
  }

  /** Close all articulated joints smoothly. */
  closeAllJoints(): void {
    this.manualWingTarget = null;
    for (const rec of this.joints.values()) {
      rec.target = 0;
    }
  }

  /** Set the target 3D Industrial Exploded View separation factor in `[0, 1]`. */
  setExplodeTarget(factor01: number): void {
    this.explodeTarget = clamp01(factor01);
  }

  /** Immediately snap the 3D Industrial Exploded View factor (for deterministic captures/tests). */
  snapExplode(factor01: number, telemetry?: VehicleTelemetry): void {
    const clamped = clamp01(factor01);
    this.explodeTarget = clamped;
    this.explodeValue = clamped;
    this.explodeVelocity = 0;
    if (telemetry) {
      telemetry.explodeFactor = clamped;
    }
  }

  getExplodeTarget(): number {
    return this.explodeTarget;
  }

  getExplodeValue(): number {
    return this.explodeValue;
  }

  /** Immediately snap every joint and the explode factor to their current targets (zero residual velocity). */
  snapAllSprings(telemetry?: VehicleTelemetry): void {
    for (const rec of this.joints.values()) {
      rec.value = rec.target;
      rec.velocity = 0;
      if (telemetry && isWingJointId(rec.id)) {
        telemetry.aeroWingAngleRad = rec.minAngleRad + (rec.maxAngleRad - rec.minAngleRad) * rec.value;
      }
    }
    this.explodeValue = this.explodeTarget;
    this.explodeVelocity = 0;
    if (telemetry) {
      telemetry.explodeFactor = this.explodeValue;
    }
  }

  /** Read a registered joint's current normalized value in `[0, 1]`. */
  getJointValue(id: ArticulatedJointId): number {
    return this.joints.get(id)?.value ?? 0;
  }

  /** Read a registered joint's target normalized value in `[0, 1]`. */
  getJointTarget(id: ArticulatedJointId): number {
    return this.joints.get(id)?.target ?? 0;
  }

  /** List all registered extensible joint IDs. */
  getJointIds(): ArticulatedJointId[] {
    return Array.from(this.joints.keys());
  }

  /** Return structured snapshots of all registered joints (for HUD & interactive hotspot sync). */
  getJointSnapshots(): ArticulatedJointStateSnapshot[] {
    const out: ArticulatedJointStateSnapshot[] = [];
    for (const rec of this.joints.values()) {
      const angleRad = rec.minAngleRad + (rec.maxAngleRad - rec.minAngleRad) * rec.value;
      out.push({
        id: rec.id,
        nodeName: rec.nodeName,
        label: rec.label,
        kind: rec.kind,
        target: rec.target,
        value: rec.value,
        angleDeg: (angleRad * 180) / Math.PI,
        hotspotLocal: [rec.hotspotLocal.x, rec.hotspotLocal.y, rec.hotspotLocal.z],
      });
    }
    return out;
  }

  /**
   * Advance all Level 2 critically-damped joint springs, exploded-view spring, Drive-Mode safety auto-close,
   * and speed/braking Active Aero logic (`18°` > 120 km/h, `42°` Airbrake under hard braking).
   * Returns `true` if any joint or explode position changed this frame.
   */
  stepSprings(
    dtSec: number,
    telemetry: VehicleTelemetry,
    opts: { driveMode?: boolean; forceAirbrake?: boolean } = {},
  ): boolean {
    const driveActive = Boolean(opts.driveMode) || telemetry.speedKmh > 5.0;
    const isHardBraking =
      Boolean(opts.forceAirbrake) ||
      ((telemetry.brake > 0.30 || telemetry.handbrake > 0.30) && telemetry.speedKmh > 35.0);

    // 1. Drive-Mode Safety: auto-close doors/hood/engine-deck above 5 km/h & retract Exploded View
    if (driveActive) {
      if (this.explodeTarget > 0) this.explodeTarget = 0;
      for (const rec of this.joints.values()) {
        if (rec.closeOnDrive && rec.target > 0) {
          rec.target = 0;
        }
      }
    }

    // 2. Active Rear Aero Wing target (auto-deploy > 120 km/h -> 18°, hard-braking Airbrake -> 42°!)
    const wingRec = this.joints.get('wingActive') ?? this.joints.get('activeWing');
    if (wingRec) {
      if (isHardBraking) {
        wingRec.target = 1.0; // Full 42° Airbrake!
      } else if (driveActive) {
        if (telemetry.speedKmh >= 120.0) {
          // 18° high-speed aero relative to maxAngleRad (42°)
          const span = Math.max(1e-4, wingRec.maxAngleRad - wingRec.minAngleRad);
          const aeroRad = (18.0 * Math.PI) / 180.0;
          wingRec.target = clamp01((aeroRad - wingRec.minAngleRad) / span);
        } else if (telemetry.speedKmh <= 105.0) {
          wingRec.target = 0.0;
        }
      } else if (this.manualWingTarget !== null) {
        wingRec.target = this.manualWingTarget;
      }
    }

    // 3. Integrate critically-damped springs (sub-stepped at max 1/120s for rock-solid stability)
    const dt = Math.min(0.05, Math.max(0, dtSec));
    if (dt <= 0) return false;
    const subSteps = dt > 1 / 90 ? 2 : 1;
    const h = dt / subSteps;
    let moved = false;

    for (const rec of this.joints.values()) {
      const diff = rec.target - rec.value;
      if (Math.abs(diff) < 1e-4 && Math.abs(rec.velocity) < 1e-4) {
        if (rec.value !== rec.target) {
          rec.value = rec.target;
          moved = true;
        }
        rec.velocity = 0;
        continue;
      }
      for (let s = 0; s < subSteps; s++) {
        const acc = rec.stiffness * (rec.target - rec.value) - rec.damping * rec.velocity;
        rec.velocity += acc * h;
        rec.value += rec.velocity * h;
        if (rec.value < 0) {
          rec.value = 0;
          if (rec.velocity < 0) rec.velocity = 0;
        } else if (rec.value > 1) {
          rec.value = 1;
          if (rec.velocity > 0) rec.velocity = 0;
        }
      }
      moved = true;
    }

    if (wingRec) {
      telemetry.aeroWingAngleRad = wingRec.minAngleRad + (wingRec.maxAngleRad - wingRec.minAngleRad) * wingRec.value;
    }

    // 4. Integrate 3D Industrial Exploded View spring (stiffness=26, critically damped=10.2)
    const exDiff = this.explodeTarget - this.explodeValue;
    if (Math.abs(exDiff) < 1e-4 && Math.abs(this.explodeVelocity) < 1e-4) {
      if (this.explodeValue !== this.explodeTarget) {
        this.explodeValue = this.explodeTarget;
        moved = true;
      }
      this.explodeVelocity = 0;
    } else {
      for (let s = 0; s < subSteps; s++) {
        const acc = 26.0 * (this.explodeTarget - this.explodeValue) - 10.2 * this.explodeVelocity;
        this.explodeVelocity += acc * h;
        this.explodeValue = clamp01(this.explodeValue + this.explodeVelocity * h);
      }
      moved = true;
    }
    telemetry.explodeFactor = this.explodeValue;

    return moved;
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
   * Apply full Level 1 + Level 2 kinematics directly from `VehicleTelemetry` with ZERO allocations.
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
    const explode = clamp01(telemetry.explodeFactor);

    // 1. 4-Wheel Independent Vertical Suspension Travel, Ackermann Steering, Dynamic Camber & Wheel Spin
    for (let i = 0; i < 4; i++) {
      const wr = this.wheelList[i];
      const rawComp = telemetry.wheelCompression[i];
      const clampedComp =
        rawComp < this.minWheelOffsetM
          ? this.minWheelOffsetM
          : rawComp > this.maxWheelOffsetM
            ? this.maxWheelOffsetM
            : rawComp;

      // Lateral glide along axle during 3D Industrial Exploded View revealing drilled rotors, calipers & coilovers!
      const explodeOutX = explode > 0 ? (wr.isLeft ? -this.wheelExplodeOutM : this.wheelExplodeOutM) * explode : 0;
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

    // 2. Sprung Chassis Pitch / Roll / Heave (+ controlled vertical lift during Exploded View)
    this.rig.chassisSpringGroup.rotation.x = telemetry.pitchRad;
    this.rig.chassisSpringGroup.rotation.z = telemetry.rollRad;
    this.rig.chassisSpringGroup.position.y = telemetry.heaveM + explode * 0.28;

    // 3. Synchronized Interior Steering Wheel (`steerAngleRad * 3.2`)
    if (this.rig.steeringWheel && this.baseSteerQuat) {
      this.tmpQuat.setFromAxisAngle(this.steerSpinAxis, telemetry.steerAngleRad * this.steeringWheelGain);
      this.rig.steeringWheel.quaternion.copy(this.baseSteerQuat).multiply(this.tmpQuat);
    }

    // 4. Level 2 Articulated Joints (doors, hood, engine deck, active rear wing + exploded offsets)
    if (this.joints.size > 0) {
      for (const rec of this.joints.values()) {
        const angle =
          isWingJointId(rec.id) && Math.abs(telemetry.aeroWingAngleRad) > 1e-5 && rec.value < 1e-4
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

    // 5. Level 2 Auxiliary Explodable Rigid Clusters (Ferrari F136 V8 Engine, 4-Corner Double-Wishbone Suspension)
    for (let i = 0; i < this.explodableClusters.length; i++) {
      const c = this.explodableClusters[i];
      c.node.position.set(
        c.basePos.x + c.explodeOffset.x * explode,
        c.basePos.y + c.explodeOffset.y * explode,
        c.basePos.z + c.explodeOffset.z * explode,
      );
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
