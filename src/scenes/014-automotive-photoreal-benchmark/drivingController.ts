import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { clamp, dot, float, mix, normalView, positionViewDirection, positionWorld, pow, saturate, smoothstep, uniform, uv, vec3 } from 'three/tsl';
import {
  advanceLightsBlinkPhase,
  ArticulatedRigSolver,
  createVehicleTelemetry,
  getPeakBrakeTemp,
  lutFbm,
  syncVehicleTelemetryFrom6DOF,
  VehiclePhysics6DOF,
  type BakedContactShadowHandle,
  type HandlingPresetId,
  type VehicleControlInput,
  type VehicleTelemetry,
} from '@/runtime';
import type { StandardCarRig } from '@/assets/hypercar12r/carContract';
import { createCoastalHighwayGroundQuery } from './coastalLoop';

export interface DriveKeyState {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
}

interface SmokePuff {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotY: number;
}

/**
 * Subtle zero-shadow-cost projected low-beam headlight ground pool attached to the car root.
 * Uses soft twin-cone additive blending (`depthWrite: false`) so it illuminates dusk asphalt
 * and concrete studio floors cleanly without touching pitch-black underbody contact AO.
 */
function createHeadlightGroundPool(): {
  mesh: THREE.Mesh;
  intensityUniform: { value: number };
  dispose(): void;
} {
  const uIntensity = uniform(0.0);
  const geo = new THREE.PlaneGeometry(5.6, 11.5);
  geo.rotateX(-Math.PI / 2);

  const mat = new MeshBasicNodeMaterial();
  mat.name = 'photoreal014/headlight-ground-pool';
  const u = uv();
  // uv.y = 0 at far front (-Z = -13.5m), uv.y = 1 near bumper (-Z = -2.0m)
  const forwardDist = float(1).sub(u.y); // 0 near bumper -> 1 far ahead
  const spread = float(0.16).add(forwardDist.mul(0.42));
  const xNorm = u.x.sub(0.5).mul(2.0); // [-1, +1]
  // Twin overlapping left/right bi-xenon low-beam cones (`x ≈ ±0.24` near nose, widening forward)
  const coneL = smoothstep(spread, float(0.0), xNorm.add(0.22).abs());
  const coneR = smoothstep(spread, float(0.0), xNorm.sub(0.22).abs());
  const twinCones = saturate(coneL.add(coneR).mul(0.82));
  const nearFade = smoothstep(0.02, 0.16, forwardDist);
  const farFade = float(1).sub(smoothstep(0.32, 0.98, forwardDist));
  const beamMask = pow(twinCones, float(1.45)).mul(nearFade).mul(farFade);

  mat.colorNode = mix(vec3(0.95, 0.96, 1.0), vec3(1.0, 0.93, 0.82), forwardDist);
  mat.opacityNode = clamp(beamMask.mul(uIntensity), 0.0, 0.36);
  mat.transparent = true;
  mat.blending = THREE.AdditiveBlending;
  mat.depthWrite = false;
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -1;
  mat.polygonOffsetUnits = -1;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'headlight_lowbeam_ground_pool';
  mesh.position.set(0, 0.008, -7.75);
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.visible = false;

  return {
    mesh,
    intensityUniform: uIntensity,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * Level 1 Unified Driving, Telemetry, Rig Articulation & VFX Controller for Scene `014`:
 * - Owns Q1 `VehicleTelemetry` (zero-GC bus), Q1 `VehiclePhysics6DOF` (480 Hz Pacejka solver),
 *   and Q1 `ArticulatedRigSolver` (chassis spring, 4-wheel travel, Ackermann, steering wheel * 3.2).
 * - Drives dynamic `BakedContactShadow.updateFromTelemetry(...)`, volumetric instanced drift smoke,
 *   low-beam ground headlight pool, Studio Suspension Bounce Test, and smooth Chase / Driver Cockpit cams.
 */
export class PhotorealDrivingController {
  readonly telemetry: VehicleTelemetry;
  readonly sim: VehiclePhysics6DOF;
  readonly solver: ArticulatedRigSolver;
  readonly smokeMesh: THREE.InstancedMesh;
  readonly headlightPool: ReturnType<typeof createHeadlightGroundPool>;

  /** Hero static wheel angle (-13.5 deg) matching commit `b54f1bc` studio/sunset hero framing. */
  static readonly HERO_STANCE_STEER_RAD = -0.235;
  static readonly HERO_STANCE_SPIN_RAD = 0.12;

  private readonly contactShadow: BakedContactShadowHandle;
  private readonly puffs: SmokePuff[] = [];
  private smokeTimer = 0;
  private smokeCursor = 0;

  // Studio inspection overrides
  private manualBrakeTempNorm: number | null = null;
  private manualBrakeLight = false;
  private bouncePhase = -1; // >= 0 while running Studio Suspension Squat/Bounce test
  private hasDriven = false;

  // Smooth telephoto chase camera state
  private readonly chaseCamPos = new THREE.Vector3(0, 1.48, 5.6);
  private readonly chaseLookPos = new THREE.Vector3(0, 0.72, -4.0);
  private chaseInitialized = false;

  // Strictly pre-allocated scratch buffers (ZERO per-frame heap allocations!)
  private readonly ctrlInput: VehicleControlInput = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpDesiredPos = new THREE.Vector3();
  private readonly tmpDesiredLook = new THREE.Vector3();
  private readonly tmpLocalOffset = new THREE.Vector3();
  private readonly tmpRotY = new THREE.Quaternion();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);

  constructor(
    car: StandardCarRig,
    contactShadow: BakedContactShadowHandle,
    initialPreset: HandlingPresetId = 'supercarRoad',
  ) {
    this.contactShadow = contactShadow;
    this.telemetry = createVehicleTelemetry();
    this.sim = new VehiclePhysics6DOF(initialPreset, createCoastalHighwayGroundQuery());
    this.solver = new ArticulatedRigSolver(car, {
      steeringWheelGain: 3.2,
      steerSpinAxis: new THREE.Vector3(0, 1, 0),
    });

    // Attach subtle low-beam ground light pool directly to the car root
    this.headlightPool = createHeadlightGroundPool();
    car.root.add(this.headlightPool.mesh);

    // Wispy volumetric noise-eroded instanced tire smoke pool (64 puffs, 1 draw call, hidden when idle!)
    const puffGeo = new THREE.IcosahedronGeometry(0.22, 2);
    const puffMat = new MeshStandardNodeMaterial();
    puffMat.name = 'photoreal014/drift-tire-smoke';
    const ndv = saturate(dot(normalView, positionViewDirection));
    const softEdge = pow(ndv, float(2.4));
    const wisp = smoothstep(0.18, 0.85, lutFbm(positionWorld.mul(1.35), 2).mul(0.5).add(0.5));
    puffMat.colorNode = mix(vec3(0.66, 0.60, 0.56), vec3(0.92, 0.84, 0.76), ndv);
    puffMat.roughness = 0.98;
    puffMat.metalness = 0.0;
    puffMat.opacityNode = softEdge.mul(wisp).mul(0.16);
    puffMat.transparent = true;
    puffMat.depthWrite = false;

    this.smokeMesh = new THREE.InstancedMesh(puffGeo, puffMat, 64);
    this.smokeMesh.name = 'photoreal014_drift_smoke';
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.visible = false;

    for (let i = 0; i < 64; i++) {
      this.puffs.push({
        active: false,
        life: 0,
        maxLife: 0.9,
        pos: new THREE.Vector3(0, -10, 0),
        vel: new THREE.Vector3(),
        rotY: Math.random() * Math.PI * 2,
      });
      this.tmpMat.makeScale(0.0001, 0.0001, 0.0001);
      this.smokeMesh.setMatrixAt(i, this.tmpMat);
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;

    this.resetToHeroSpawn();
  }

  get carPos(): Readonly<THREE.Vector3> {
    return this.sim.pos;
  }

  get carYaw(): number {
    return this.sim.heading;
  }

  get isBounceActive(): boolean {
    return this.bouncePhase >= 0;
  }

  get isDrivingActive(): boolean {
    return this.hasDriven;
  }

  setHandlingPreset(preset: HandlingPresetId): void {
    this.sim.setPreset(preset);
  }

  getHandlingPreset(): HandlingPresetId {
    return this.sim.getPresetId();
  }

  /** Set Studio Brake Rotor Thermal Test slider override (`null` returns to live 480 Hz physics thermal model). */
  setManualBrakeTemp(norm01: number | null): void {
    this.manualBrakeTempNorm = norm01 === null ? null : Math.max(0, Math.min(1, norm01));
    const val = this.manualBrakeTempNorm ?? 0;
    for (let i = 0; i < 4; i++) {
      this.telemetry.brakeTemp[i] = val;
    }
  }

  getManualBrakeTemp(): number | null {
    return this.manualBrakeTempNorm;
  }

  setManualBrakeLight(on: boolean): void {
    this.manualBrakeLight = on;
    this.telemetry.lights.brake = on;
  }

  /** Trigger a physically damped 2.2s Studio Suspension Squat / Dive / Rebound test cycle! */
  triggerSuspensionBounce(): void {
    this.bouncePhase = 0;
  }

  /** Reset car cleanly to exact Hero 85mm 3/4 spawn pose (`(0, 0, 0)`, heading `0`, `-13.5°` front wheel stance). */
  resetToHeroSpawn(): void {
    this.sim.reset(0, 0, 0);
    this.hasDriven = false;
    this.bouncePhase = -1;
    this.chaseInitialized = false;

    for (const p of this.puffs) p.active = false;
    this.smokeMesh.visible = false;

    const t = this.telemetry;
    t.speedKmh = 0;
    t.rpm = this.sim.getConfig().idleRpm;
    t.gear = 'N';
    t.throttle = 0;
    t.brake = 0;
    t.handbrake = 0;
    t.steerAngleRad = PhotorealDrivingController.HERO_STANCE_STEER_RAD;
    t.longG = 0;
    t.latG = 0;
    t.pitchRad = 0;
    t.rollRad = 0;
    t.heaveM = 0;
    for (let i = 0; i < 4; i++) {
      t.wheelCompression[i] = 0;
      t.wheelClearance[i] = 0;
      t.wheelSpinRad[i] = PhotorealDrivingController.HERO_STANCE_SPIN_RAD;
      t.wheelSlip[i] = 0;
      t.brakeTemp[i] = this.manualBrakeTempNorm ?? 0;
      t.tyreTemp[i] = 0.35;
    }
    t.lights.brake = this.manualBrakeLight;

    const ack = this.solver.apply(t, this.sim.pos, 0);
    this.contactShadow.updateFromTelemetry(t, this.sim.pos, 0);
    this.contactShadow.updateWheelSteer(ack.fl, ack.fr);
  }

  /**
   * Advance one frame of physics/telemetry/rig/AO/smoke.
   * Returns `{ moved, opticsChanged }` so the showcase knows cleanly whether to invalidate reflectors or rebake shadows!
   */
  update(params: {
    dtSec: number;
    env: 'studio' | 'sunset';
    keys: Readonly<DriveKeyState>;
    driveMode: boolean;
    rollingDemo: boolean;
    isStatic: boolean;
  }): { moved: boolean; opticsChanged: boolean; peakBrakeTemp: number } {
    const { dtSec, env, keys, driveMode, rollingDemo, isStatic } = params;
    const t = this.telemetry;
    let moved = false;

    // 1. Advance 1.5 Hz turn/hazard blink phase cleanly
    const blinking = advanceLightsBlinkPhase(t.lights, isStatic ? 0 : dtSec, 1.5);

    // 2. Determine whether live 480 Hz driving physics should step (Sunset Coastal Highway only!)
    const anyDriveInput = keys.throttle || keys.brake || keys.left || keys.right || keys.handbrake;
    if (env === 'sunset' && !isStatic && (driveMode || anyDriveInput || this.hasDriven)) {
      if (anyDriveInput) {
        this.hasDriven = true;
        this.bouncePhase = -1;
      }

      this.ctrlInput.throttle = keys.throttle ? 1 : 0;
      this.ctrlInput.brake = keys.brake ? 1 : 0;
      this.ctrlInput.steer = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
      this.ctrlInput.handbrake = keys.handbrake ? 1 : 0;

      this.sim.step(dtSec, this.ctrlInput);
      syncVehicleTelemetryFrom6DOF(t, this.sim, this.ctrlInput, {
        overrideBrakeLight: this.manualBrakeLight ? true : undefined,
        brakeTempOverride: this.manualBrakeTempNorm,
      });

      const ack = this.solver.apply(t, this.sim.pos, this.sim.heading);
      this.contactShadow.updateFromTelemetry(t, this.sim.pos, this.sim.heading);
      this.contactShadow.updateWheelSteer(ack.fl, ack.fr);
      this.updateSmoke(dtSec, true);
      moved = this.sim.telemetry.movedSinceLastFrame || this.smokeMesh.visible || anyDriveInput;
    } else if (this.bouncePhase >= 0 && !isStatic) {
      // Studio Suspension Squat / Dive / Rebound Test (physically damped 4-corner spring response!)
      this.bouncePhase += dtSec;
      const p = this.bouncePhase;
      const decay = Math.exp(-p * 1.95);
      const osc = Math.sin(p * 10.5);
      const rollOsc = Math.sin(p * 7.8 + 0.5);

      t.heaveM = -0.052 * decay * osc;
      t.pitchRad = -0.028 * decay * Math.sin(p * 9.2 + 0.45);
      t.rollRad = 0.020 * decay * rollOsc;

      // Positive compression when chassis squats down; brief rebound clearance at peak upward bounce
      const compBase = -t.heaveM * 0.65;
      t.wheelCompression[0] = compBase - t.pitchRad * 0.55 - t.rollRad * 0.45;
      t.wheelCompression[1] = compBase - t.pitchRad * 0.55 + t.rollRad * 0.45;
      t.wheelCompression[2] = compBase + t.pitchRad * 0.55 - t.rollRad * 0.45;
      t.wheelCompression[3] = compBase + t.pitchRad * 0.55 + t.rollRad * 0.45;

      const lift = Math.max(0, t.heaveM * 1.4);
      t.wheelClearance[0] = lift;
      t.wheelClearance[1] = lift;
      t.wheelClearance[2] = lift;
      t.wheelClearance[3] = lift;

      if (p > 2.4) {
        this.bouncePhase = -1;
        t.heaveM = 0;
        t.pitchRad = 0;
        t.rollRad = 0;
        t.wheelCompression.fill(0);
        t.wheelClearance.fill(0);
      }

      const ack = this.solver.apply(t, this.sim.pos, this.sim.heading);
      this.contactShadow.updateFromTelemetry(t, this.sim.pos, this.sim.heading);
      this.contactShadow.updateWheelSteer(ack.fl, ack.fr);
      moved = true;
    } else if (rollingDemo && !isStatic) {
      // Gentle studio rolling-wheel showcase mode
      const dSpin = -dtSec * 3.8;
      for (let i = 0; i < 4; i++) {
        t.wheelSpinRad[i] += dSpin;
      }
      t.steerAngleRad = Math.sin(performance.now() * 0.00032) * 0.18;
      const ack = this.solver.apply(t, this.sim.pos, this.sim.heading);
      this.contactShadow.updateFromTelemetry(t, this.sim.pos, this.sim.heading);
      this.contactShadow.updateWheelSteer(ack.fl, ack.fr);
      moved = true;
    } else {
      // Stationary studio / spawn inspection (keep manual brake light & temp live with zero jitter!)
      t.lights.brake = this.manualBrakeLight;
      if (this.manualBrakeTempNorm !== null) {
        for (let i = 0; i < 4; i++) t.brakeTemp[i] = this.manualBrakeTempNorm;
      }
      this.updateSmoke(dtSec, false);
    }

    // 3. Update low-beam ground headlight pool (subtle on dusk asphalt & concrete studio, 0 when OFF!)
    const showPool = t.lights.lowBeam && (env === 'sunset' ? this.hasDriven || driveMode : false);
    // In studio, only show subtle floor beam when user toggles or inspects lights interactively (keeps startup 100% identical to b54f1bc!)
    this.headlightPool.mesh.visible = showPool;
    this.headlightPool.intensityUniform.value = showPool ? (env === 'sunset' ? 0.16 : 0.09) : 0.0;

    return {
      moved,
      opticsChanged: blinking,
      peakBrakeTemp: getPeakBrakeTemp(t),
    };
  }

  /**
   * Deterministic scripted driving helper for automated capture & tests (advances N seconds at 60 Hz steps).
   */
  stepScripted(
    durationSec: number,
    input: Readonly<VehicleControlInput>,
    opts: { forceSmoke?: boolean } = {},
  ): void {
    this.hasDriven = true;
    this.bouncePhase = -1;
    const stepDt = 1 / 60;
    const steps = Math.max(1, Math.round(durationSec / stepDt));
    for (let i = 0; i < steps; i++) {
      this.sim.step(stepDt, input);
      syncVehicleTelemetryFrom6DOF(this.telemetry, this.sim, input, {
        overrideBrakeLight: this.manualBrakeLight ? true : undefined,
        brakeTempOverride: this.manualBrakeTempNorm,
      });
      this.updateSmoke(stepDt, true, opts.forceSmoke);
    }
    const ack = this.solver.apply(this.telemetry, this.sim.pos, this.sim.heading);
    this.contactShadow.updateFromTelemetry(this.telemetry, this.sim.pos, this.sim.heading);
    this.contactShadow.updateWheelSteer(ack.fl, ack.fr);
  }

  /** Transform any car-local camera preset `(pos, target)` into current world space around the Ferrari. */
  resolveLocalCamera(
    localPos: readonly [number, number, number],
    localTarget: readonly [number, number, number],
    outPos: THREE.Vector3,
    outTarget: THREE.Vector3,
    includeChassisSpring = false,
  ): void {
    this.tmpRotY.setFromAxisAngle(this.upAxis, this.sim.heading);
    if (includeChassisSpring) {
      // Subtle damped pitch/roll immersion for first-person Driver Cockpit Cam
      const pitch = this.telemetry.pitchRad * 0.55;
      const roll = this.telemetry.rollRad * 0.45;
      const heave = this.telemetry.heaveM * 0.85;
      this.tmpLocalOffset.set(localPos[0], localPos[1] + heave, localPos[2]);
      outPos.copy(this.tmpLocalOffset).applyQuaternion(this.tmpRotY).add(this.sim.pos);

      this.tmpLocalOffset.set(
        localTarget[0] - roll * 1.4,
        localTarget[1] + heave + pitch * 3.0,
        localTarget[2],
      );
      outTarget.copy(this.tmpLocalOffset).applyQuaternion(this.tmpRotY).add(this.sim.pos);
    } else {
      outPos.set(localPos[0], localPos[1], localPos[2]).applyQuaternion(this.tmpRotY).add(this.sim.pos);
      outTarget.set(localTarget[0], localTarget[1], localTarget[2]).applyQuaternion(this.tmpRotY).add(this.sim.pos);
    }
  }

  /**
   * Smooth telephoto chase camera (Forza Horizon / GT7 42–48° dynamic lens) trailing behind the Ferrari.
   */
  updateChaseCamera(camera: THREE.PerspectiveCamera, dtSec: number, snap = false): void {
    this.sim.getForwardDir(this.tmpFwd);
    this.sim.getRightDir(this.tmpRight);

    const speedRatio = Math.min(1, this.telemetry.speedKmh / 220);
    const trailDist = 5.45 + speedRatio * 1.25;
    const height = 1.44 + speedRatio * 0.14;
    // Slight lateral swing into corners so the car's sweeping flank & glowing taillights read cinematically!
    const lateralSwing = -this.telemetry.steerAngleRad * 1.15;

    this.tmpDesiredPos
      .copy(this.sim.pos)
      .addScaledVector(this.tmpFwd, -trailDist)
      .addScaledVector(this.tmpRight, lateralSwing);
    this.tmpDesiredPos.y = Math.max(this.sim.pos.y + 0.65, this.sim.pos.y + height);

    this.tmpDesiredLook
      .copy(this.sim.pos)
      .addScaledVector(this.tmpFwd, 4.2);
    this.tmpDesiredLook.y = this.sim.pos.y + 0.72;

    const targetFov = 38 + speedRatio * 10;

    if (snap || !this.chaseInitialized) {
      this.chaseCamPos.copy(this.tmpDesiredPos);
      this.chaseLookPos.copy(this.tmpDesiredLook);
      this.chaseInitialized = true;
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    } else {
      const posAlpha = 1 - Math.exp(-dtSec * 6.5);
      const lookAlpha = 1 - Math.exp(-dtSec * 10.0);
      this.chaseCamPos.lerp(this.tmpDesiredPos, posAlpha);
      this.chaseLookPos.lerp(this.tmpDesiredLook, lookAlpha);
      camera.fov += (targetFov - camera.fov) * Math.min(1, dtSec * 4.5);
      camera.updateProjectionMatrix();
    }

    camera.position.copy(this.chaseCamPos);
    camera.lookAt(this.chaseLookPos);
  }

  private spawnSmokePuff(worldX: number, worldY: number, worldZ: number, backX: number, backZ: number): void {
    const p = this.puffs[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % this.puffs.length;
    p.active = true;
    p.life = 0;
    p.maxLife = 0.65 + Math.random() * 0.35;
    p.pos.set(worldX, worldY + 0.14, worldZ);
    // Drift gently rearward & upward out of the wheel arches instead of pooling over the diffuser
    p.vel.set(
      backX * (1.2 + Math.random() * 1.1) + (Math.random() - 0.5) * 1.2,
      0.55 + Math.random() * 0.42,
      backZ * (1.2 + Math.random() * 1.1) + (Math.random() - 0.5) * 1.2,
    );
    p.rotY = Math.random() * Math.PI * 2;
  }

  private updateSmoke(dt: number, allowSpawn: boolean, forceSpawn = false): void {
    const t = this.telemetry;
    const rearSlip = Math.max(t.wheelSlip[2], t.wheelSlip[3]);
    const shouldEmit =
      allowSpawn &&
      (forceSpawn ||
        this.sim.telemetry.isDrifting ||
        (t.speedKmh > 18 && (rearSlip > 0.85 || t.handbrake > 0.25)));

    if (shouldEmit) {
      this.smokeTimer += dt;
      if (this.smokeTimer >= 0.028) {
        this.smokeTimer = 0;
        const h = this.sim.heading;
        const fwdX = -Math.sin(h);
        const fwdZ = -Math.cos(h);
        const rightX = Math.cos(h);
        const rightZ = -Math.sin(h);
        const rearX = this.sim.pos.x - fwdX * 1.72;
        const rearZ = this.sim.pos.z - fwdZ * 1.72;
        const gy = this.sim.pos.y;
        this.spawnSmokePuff(rearX - rightX * 0.90, gy, rearZ - rightZ * 0.90, -fwdX, -fwdZ);
        this.spawnSmokePuff(rearX + rightX * 0.90, gy, rearZ + rightZ * 0.90, -fwdX, -fwdZ);
      }
    }

    let anyActive = false;
    for (let i = 0; i < this.puffs.length; i++) {
      const p = this.puffs[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.tmpMat.makeScale(0.0001, 0.0001, 0.0001);
        this.smokeMesh.setMatrixAt(i, this.tmpMat);
        continue;
      }
      anyActive = true;
      const u = p.life / p.maxLife;
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.exp(-2.4 * dt));
      const s = (0.48 + u * 2.05) * (1 - u * 0.62);
      this.tmpPos.copy(p.pos);
      this.tmpQuat.setFromAxisAngle(this.upAxis, p.rotY + u * 0.8);
      this.tmpScale.set(s, s * 0.62, s);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.smokeMesh.setMatrixAt(i, this.tmpMat);
    }

    this.smokeMesh.visible = anyActive;
    if (anyActive) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    this.headlightPool.dispose();
    this.smokeMesh.geometry.dispose();
    (this.smokeMesh.material as THREE.Material).dispose();
  }
}
