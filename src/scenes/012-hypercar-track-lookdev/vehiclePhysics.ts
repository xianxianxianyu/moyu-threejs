import * as THREE from 'three';
import type { StandardCarRig } from '@/assets/hypercar12r/carContract';
import type { RaceCircuitAsset } from '@/assets/hypercar12r/raceCircuit';

export interface DriveControlsInput {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
}

export interface VehicleTelemetry {
  speedKmh: number;
  speedMs: number;
  gear: string;
  rpm: number;
  maxRpm: number;
  steerAngle: number;
  slipAngleDeg: number;
  isDrifting: boolean;
  isBraking: boolean;
  lapProgress: number;
  lapCount: number;
  movedSinceLastFrame: boolean;
}

interface SmokePuff {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: number;
}

const FIXED_DT = 1 / 120;
const GEAR_MAX_SPEEDS_MS = [0, 17.5, 29.0, 41.5, 54.0, 66.5, 81.0]; // up to ~292 km/h
const MAX_RPM = 9000;
const IDLE_RPM = 1150;

/**
 * 120 Hz fixed-step Ferrari 458 track vehicle physics engine with:
 * - 6-gear RPM curve & shift transitions
 * - Speed-sensitive Ackermann steering
 * - Lateral grip & handbrake drift slip dynamics
 * - Sprung chassis pitch (accel squat / brake dive) & cornering roll
 * - Smooth circuit SAFER barrier clamping (never escapes into the void)
 * - Subtle instanced tire-drift smoke puffs (zero per-frame allocations)
 */
export class VehiclePhysicsController {
  readonly pos = new THREE.Vector3(0, 0, 0);
  readonly vel = new THREE.Vector3(0, 0, 0);
  heading = 0; // radians around +Y; heading = 0 faces -Z

  readonly smokeMesh: THREE.InstancedMesh;

  private readonly car: StandardCarRig;
  private readonly circuit: RaceCircuitAsset;
  private accumulator = 0;
  private steerAngle = 0;
  private wheelSpinRad = 0;
  private pitchRad = 0;
  private rollRad = 0;
  private heaveMeters = 0;
  private prevForwardSpeed = 0;
  private lastLapFrac = 0;
  private lapCount = 1;
  private smokeTimer = 0;
  private smokeCursor = 0;
  private readonly puffs: SmokePuff[] = [];
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();

  readonly telemetry: VehicleTelemetry = {
    speedKmh: 0,
    speedMs: 0,
    gear: 'N',
    rpm: IDLE_RPM,
    maxRpm: MAX_RPM,
    steerAngle: 0,
    slipAngleDeg: 0,
    isDrifting: false,
    isBraking: false,
    lapProgress: 0,
    lapCount: 1,
    movedSinceLastFrame: false,
  };

  constructor(car: StandardCarRig, circuit: RaceCircuitAsset) {
    this.car = car;
    this.circuit = circuit;

    // Instanced pool of 48 soft drift tire-smoke puffs (1 draw call!)
    const puffGeom = new THREE.IcosahedronGeometry(0.28, 1);
    const puffMat = new THREE.MeshStandardMaterial({
      color: '#cfd6e0',
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    this.smokeMesh = new THREE.InstancedMesh(puffGeom, puffMat, 48);
    this.smokeMesh.name = 'hypercar_drift_smoke';
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.visible = false;

    for (let i = 0; i < 48; i++) {
      this.puffs.push({
        active: false,
        life: 0,
        maxLife: 0.8,
        pos: new THREE.Vector3(0, -10, 0),
        vel: new THREE.Vector3(),
        scale: 0.001,
      });
      this.tmpMat.makeScale(0.0001, 0.0001, 0.0001);
      this.smokeMesh.setMatrixAt(i, this.tmpMat);
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;

    this.resetToGrid();
  }

  resetToGrid(): void {
    this.pos.copy(this.circuit.startPose.position);
    this.vel.set(0, 0, 0);
    this.heading = this.circuit.startPose.heading;
    this.steerAngle = 0;
    this.wheelSpinRad = 0;
    this.pitchRad = 0;
    this.rollRad = 0;
    this.heaveMeters = 0;
    this.prevForwardSpeed = 0;
    this.accumulator = 0;
    this.lastLapFrac = this.circuit.projectOntoTrack(this.pos.x, this.pos.z).lapFraction;
    this.lapCount = 1;
    for (const p of this.puffs) p.active = false;
    this.smokeMesh.visible = false;
    this.syncVisuals();
  }

  /** Forward unit vector in world XZ (heading = 0 -> (0, 0, -1)). */
  getForwardDir(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
  }

  /** Right unit vector in world XZ (heading = 0 -> (+1, 0, 0)). */
  getRightDir(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(Math.cos(this.heading), 0, -Math.sin(this.heading));
  }

  update(frameDtSec: number, input: DriveControlsInput, brakeFlareUniform?: { value: number }): void {
    const dt = Math.min(0.05, Math.max(0, frameDtSec));
    const startX = this.pos.x;
    const startZ = this.pos.z;
    const startH = this.heading;

    this.accumulator += dt;
    while (this.accumulator >= FIXED_DT) {
      this.stepFixed(FIXED_DT, input);
      this.accumulator -= FIXED_DT;
    }

    this.updateSmoke(dt);
    this.syncVisuals();

    // Update dynamic brake-light emissive flare
    if (brakeFlareUniform) {
      const targetFlare = this.telemetry.isBraking || input.handbrake ? 7.8 : 2.3;
      brakeFlareUniform.value += (targetFlare - brakeFlareUniform.value) * Math.min(1, dt * 14);
    }

    const moved =
      Math.hypot(this.pos.x - startX, this.pos.z - startZ) > 1e-4 ||
      Math.abs(this.heading - startH) > 1e-4 ||
      Math.abs(this.steerAngle) > 1e-3 && this.telemetry.speedMs > 0.05;
    this.telemetry.movedSinceLastFrame = moved;
  }

  private stepFixed(dt: number, input: DriveControlsInput): void {
    const fwdX = -Math.sin(this.heading);
    const fwdZ = -Math.cos(this.heading);
    const rightX = Math.cos(this.heading);
    const rightZ = -Math.sin(this.heading);

    let vFwd = this.vel.x * fwdX + this.vel.z * fwdZ;
    let vLat = this.vel.x * rightX + this.vel.z * rightZ;
    const absSpeed = Math.hypot(vFwd, vLat);

    // Speed-sensitive steering limit (crisp low-speed agility, composed 250 km/h sweepers)
    const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    const maxSteer = THREE.MathUtils.lerp(0.46, 0.14, Math.min(1, absSpeed / 65));
    const targetSteer = steerInput * maxSteer;
    const steerRate = steerInput !== 0 ? 7.5 : 9.5;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * steerRate);

    // Longitudinal acceleration, braking & reverse
    const isBraking = input.brake && vFwd > 0.6;
    const isReversing = input.brake && vFwd <= 0.6;
    let accel = 0;

    if (input.throttle) {
      // Realistic Ferrari 458 V8 acceleration curve (0-100 km/h in ~3.3 s, tapering past 250 km/h)
      const speedFrac = Math.min(1, Math.max(0, vFwd) / 81.0);
      accel += THREE.MathUtils.lerp(13.8, 3.2, Math.pow(speedFrac, 0.72));
    }
    if (isBraking) {
      accel -= 24.5;
    } else if (isReversing) {
      accel -= 7.2;
    }
    if (input.handbrake) {
      accel -= Math.sign(vFwd) * Math.min(Math.abs(vFwd) / dt, 11.0);
    }

    // Aerodynamic drag + rolling resistance
    const drag = 0.0022 * vFwd * Math.abs(vFwd) + 0.38 * vFwd;
    vFwd += (accel - drag) * dt;
    vFwd = THREE.MathUtils.clamp(vFwd, -16.0, 81.0);

    // Stop tiny creep when idle
    if (!input.throttle && !input.brake && Math.abs(vFwd) < 0.08) {
      vFwd = 0;
    }

    // Bicycle-model yaw rate + drift traction dynamics
    if (Math.abs(vFwd) > 0.15) {
      const wheelbase = this.car.wheelbase;
      const driftBoost = input.handbrake ? 1.38 : 1.0;
      const yawRate = (vFwd / wheelbase) * Math.tan(this.steerAngle) * driftBoost;
      this.heading += yawRate * dt;

      // Introduce controlled lateral slip when cornering hard or pulling handbrake
      const cornerSlip = -yawRate * vFwd * (input.handbrake ? 0.19 : 0.045);
      vLat += cornerSlip * dt * 8.0;
    }

    // Lateral tire grip damping (tight on normal tarmac, loose during handbrake drift!)
    const gripDecay = input.handbrake ? 2.4 : 9.2;
    vLat *= Math.exp(-gripDecay * dt);
    if (Math.abs(vLat) < 0.01) vLat = 0;

    // Reconstruct world velocity using updated heading
    const nFwdX = -Math.sin(this.heading);
    const nFwdZ = -Math.cos(this.heading);
    const nRightX = Math.cos(this.heading);
    const nRightZ = -Math.sin(this.heading);

    this.vel.x = nFwdX * vFwd + nRightX * vLat;
    this.vel.z = nFwdZ * vFwd + nRightZ * vLat;

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;

    // Smooth circuit SAFER barrier clamping (never escape into the void!)
    const proj = this.circuit.projectOntoTrack(this.pos.x, this.pos.z);
    if (proj.lateralOffset > proj.maxLateralRight) {
      const excess = proj.lateralOffset - proj.maxLateralRight;
      this.pos.x -= proj.right.x * excess;
      this.pos.z -= proj.right.z * excess;
      const vn = this.vel.x * proj.right.x + this.vel.z * proj.right.z;
      if (vn > 0) {
        this.vel.x -= proj.right.x * vn * 1.25;
        this.vel.z -= proj.right.z * vn * 1.25;
        this.vel.multiplyScalar(0.86);
      }
    } else if (proj.lateralOffset < -proj.maxLateralLeft) {
      const excess = -proj.maxLateralLeft - proj.lateralOffset;
      this.pos.x += proj.right.x * excess;
      this.pos.z += proj.right.z * excess;
      const vn = this.vel.x * proj.right.x + this.vel.z * proj.right.z;
      if (vn < 0) {
        this.vel.x -= proj.right.x * vn * 1.25;
        this.vel.z -= proj.right.z * vn * 1.25;
        this.vel.multiplyScalar(0.86);
      }
    }

    // Track lap crossings
    if (this.lastLapFrac > 0.85 && proj.lapFraction < 0.15) {
      this.lapCount++;
    }
    this.lastLapFrac = proj.lapFraction;

    // Wheel rolling spin (-Z forward -> negative X rotation!)
    this.wheelSpinRad -= (vFwd * dt) / 0.358;

    // Chassis spring-damper pitch (accel squat / brake dive) & cornering body roll
    const longAccel = (vFwd - this.prevForwardSpeed) / dt;
    this.prevForwardSpeed = vFwd;
    const targetPitch = THREE.MathUtils.clamp(longAccel * 0.0022, -0.042, 0.036);
    const targetRoll = THREE.MathUtils.clamp(-vLat * 0.009 - this.steerAngle * vFwd * 0.0018, -0.055, 0.055);
    const speedRumble = Math.abs(vFwd) > 2 ? Math.sin(this.wheelSpinRad * 2.0) * 0.0025 * Math.min(1, Math.abs(vFwd) / 35) : 0;

    this.pitchRad += (targetPitch - this.pitchRad) * Math.min(1, dt * 10.0);
    this.rollRad += (targetRoll - this.rollRad) * Math.min(1, dt * 10.0);
    this.heaveMeters = speedRumble;

    // Simulated 6-gear transmission & RPM sweep
    const speedMs = Math.hypot(this.vel.x, this.vel.z);
    let gearStr = 'N';
    let rpm = IDLE_RPM;
    if (vFwd < -0.4) {
      gearStr = 'R';
      rpm = THREE.MathUtils.lerp(1800, 6200, Math.min(1, Math.abs(vFwd) / 16));
    } else if (speedMs > 0.35 || input.throttle) {
      let g = 1;
      for (let i = 1; i <= 6; i++) {
        g = i;
        if (speedMs < GEAR_MAX_SPEEDS_MS[i]) break;
      }
      gearStr = String(g);
      const lo = GEAR_MAX_SPEEDS_MS[g - 1] * 0.72;
      const hi = GEAR_MAX_SPEEDS_MS[g];
      const t = THREE.MathUtils.clamp((speedMs - lo) / Math.max(1, hi - lo), 0, 1);
      rpm = Math.round(THREE.MathUtils.lerp(g === 1 ? IDLE_RPM + 700 : 4100, MAX_RPM - 150, t));
    }

    const slipAngleDeg = speedMs > 2.5 ? Math.abs(Math.atan2(vLat, Math.max(1, Math.abs(vFwd))) * (180 / Math.PI)) : 0;
    const isDrifting = speedMs > 8.0 && (slipAngleDeg > 9.0 || (input.handbrake && Math.abs(this.steerAngle) > 0.08));

    this.telemetry.speedMs = speedMs;
    this.telemetry.speedKmh = Math.round(speedMs * 3.6);
    this.telemetry.gear = gearStr;
    this.telemetry.rpm = rpm;
    this.telemetry.steerAngle = this.steerAngle;
    this.telemetry.slipAngleDeg = Number(slipAngleDeg.toFixed(1));
    this.telemetry.isDrifting = isDrifting;
    this.telemetry.isBraking = isBraking;
    this.telemetry.lapProgress = proj.lapFraction;
    this.telemetry.lapCount = this.lapCount;
  }

  private spawnSmokePuff(worldX: number, worldZ: number): void {
    const p = this.puffs[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % this.puffs.length;
    p.active = true;
    p.life = 0;
    p.maxLife = 0.65 + Math.random() * 0.35;
    p.pos.set(worldX, 0.16, worldZ);
    p.vel.set((Math.random() - 0.5) * 1.4, 0.95 + Math.random() * 0.55, (Math.random() - 0.5) * 1.4);
    p.scale = 0.45;
  }

  private updateSmoke(dt: number): void {
    if (this.telemetry.isDrifting) {
      this.smokeTimer += dt;
      if (this.smokeTimer >= 0.03) {
        this.smokeTimer = 0;
        const fwdX = -Math.sin(this.heading);
        const fwdZ = -Math.cos(this.heading);
        const rightX = Math.cos(this.heading);
        const rightZ = -Math.sin(this.heading);
        // Spawn behind rear left & rear right tires (z = +1.50, x = ±0.82)
        const rearX = this.pos.x - fwdX * 1.5;
        const rearZ = this.pos.z - fwdZ * 1.5;
        this.spawnSmokePuff(rearX - rightX * 0.82, rearZ - rightZ * 0.82);
        this.spawnSmokePuff(rearX + rightX * 0.82, rearZ + rightZ * 0.82);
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
      const t = p.life / p.maxLife;
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.exp(-2.2 * dt));
      const s = (0.55 + t * 2.4) * (1 - t * 0.65);
      this.tmpPos.copy(p.pos);
      this.tmpScale.set(s, s * 0.72, s);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.smokeMesh.setMatrixAt(i, this.tmpMat);
    }

    this.smokeMesh.visible = anyActive;
    if (anyActive) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private syncVisuals(): void {
    this.car.root.position.set(this.pos.x, 0, this.pos.z);
    this.car.root.rotation.set(0, this.heading, 0);
    this.car.updateKinematics({
      steerAngle: this.steerAngle,
      wheelSpinRad: this.wheelSpinRad,
      pitchRad: this.pitchRad,
      rollRad: this.rollRad,
      heaveMeters: this.heaveMeters,
    });
  }
}
