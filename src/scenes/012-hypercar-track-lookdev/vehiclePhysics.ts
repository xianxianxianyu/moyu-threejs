import * as THREE from 'three';
import {
  VehiclePhysics6DOF,
  VEHICLE_PHYSICS_PRESETS,
  type GroundSurfaceHit,
  type GroundSurfaceQuery,
  type HandlingPresetId,
  type VehicleControlInput,
} from '@/runtime';
import type { StandardCarRig } from '@/assets/hypercar12r/carRigCore';
import type { RaceCircuitAsset } from '@/assets/hypercar12r/raceCircuit';
import type { HypercarStyleMode } from '@/materials/hypercar12r/styleSwitcher';
import {
  buildVehiclePhysicsConfig,
  type VehiclePhysicsOverrides,
} from '@/assets/vehicles/contract/vehicleSchema';

export interface DriveControlsInput {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
}

export interface VehicleTelemetry {
  preset: HandlingPresetId;
  presetLabel: string;
  speedKmh: number;
  speedMs: number;
  gear: string;
  rpm: number;
  maxRpm: number;
  steerAngle: number;
  slipAngleDeg: number;
  longG: number;
  latG: number;
  tyreTempC: number;
  tyreTempNorm: number;
  brakeTempC: number;
  brakeTempNorm: number;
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

/** Canonical mapping from 4 visual style modes to 4 Q1 `VehiclePhysics6DOF` handling presets. */
export const STYLE_TO_PHYSICS_PRESET: Readonly<Record<HypercarStyleMode, HandlingPresetId>> = {
  wetNeon: 'gt3Track',
  daylightGp: 'supercarRoad',
  grittyRally: 'rallyGritty',
  animeCel: 'arcadeAnime',
};

/**
 * Circuit adapter around Q1 `VehiclePhysics6DOF` (`240 Hz × 2 = 480 Hz` Pacejka 6-DOF solver):
 * - Zero-allocation `GroundSurfaceQuery` reading circuit tarmac, apex kerbs & SAFER barriers
 * - Live preset switching aligned to the 4 orthogonal visual styles (`gt3Track`, `supercarRoad`, `rallyGritty`, `arcadeAnime`)
 * - Drives per-wheel suspension travel, camber, independent wheel spin, brake-rotor thermal glow & drift smoke!
 */
export class VehiclePhysicsController {
  readonly sim: VehiclePhysics6DOF;
  readonly pos: THREE.Vector3;
  readonly vel: THREE.Vector3;
  readonly smokeMesh: THREE.InstancedMesh;

  private car: StandardCarRig;
  private readonly circuit: RaceCircuitAsset;
  private lastLapFrac = 0;
  private lapCount = 1;
  private smokeTimer = 0;
  private smokeCursor = 0;
  private readonly puffs: SmokePuff[] = [];
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly ctrlBuf: VehicleControlInput = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: 0,
  };

  readonly telemetry: VehicleTelemetry;

  constructor(
    car: StandardCarRig,
    circuit: RaceCircuitAsset,
    initialStyle: HypercarStyleMode = 'wetNeon',
  ) {
    this.car = car;
    this.circuit = circuit;

    const halfTrackW = circuit.trackWidth * 0.5;
    const groundQuery: GroundSurfaceQuery = {
      query: (x: number, z: number, _probeY: number, out: GroundSurfaceHit): boolean => {
        const proj = circuit.projectOntoTrack(x, z);
        const absLat = Math.abs(proj.lateralOffset);
        out.nx = 0;
        out.ny = 1;
        out.nz = 0;
        if (absLat <= halfTrackW) {
          out.height = 0;
          out.gripMultiplier = 1.0;
          out.wetness = 0.0;
          out.rollingResistance = 0.015;
          out.surfaceType = 'asphalt';
        } else if (absLat <= halfTrackW + 1.15) {
          // Serrated red/white apex kerb rumble strip (subtle 3.5 cm height + gentle rumble)
          out.height = 0.035 + 0.008 * Math.sin(proj.s * 3.8);
          out.gripMultiplier = 0.80;
          out.wetness = 0.05;
          out.rollingResistance = 0.025;
          out.surfaceType = 'kerb';
        } else {
          out.height = -0.004;
          out.gripMultiplier = 0.72;
          out.wetness = 0.05;
          out.rollingResistance = 0.04;
          out.surfaceType = 'gravel';
        }
        return true;
      },
      resolveBarrierContact: (
        cgPos: THREE.Vector3,
        vel: THREE.Vector3,
        _halfWidth: number,
        _halfLength: number,
      ): boolean => {
        const proj = circuit.projectOntoTrack(cgPos.x, cgPos.z);
        if (proj.lateralOffset > proj.maxLateralRight) {
          const excess = proj.lateralOffset - proj.maxLateralRight;
          cgPos.x -= proj.right.x * excess;
          cgPos.z -= proj.right.z * excess;
          const vn = vel.x * proj.right.x + vel.z * proj.right.z;
          if (vn > 0) {
            vel.x -= proj.right.x * vn * 1.25;
            vel.z -= proj.right.z * vn * 1.25;
            vel.multiplyScalar(0.86);
          }
          return true;
        }
        if (proj.lateralOffset < -proj.maxLateralLeft) {
          const excess = -proj.maxLateralLeft - proj.lateralOffset;
          cgPos.x += proj.right.x * excess;
          cgPos.z += proj.right.z * excess;
          const vn = vel.x * proj.right.x + vel.z * proj.right.z;
          if (vn < 0) {
            vel.x -= proj.right.x * vn * 1.25;
            vel.z -= proj.right.z * vn * 1.25;
            vel.multiplyScalar(0.86);
          }
          return true;
        }
        return false;
      },
    };

    const preset = STYLE_TO_PHYSICS_PRESET[initialStyle];
    this.sim = new VehiclePhysics6DOF(preset, groundQuery);
    this.sim.setSurfaceWetness(initialStyle === 'wetNeon' ? 0.52 : 0.0);
    this.pos = this.sim.pos;
    this.vel = this.sim.vel;

    const cfg = VEHICLE_PHYSICS_PRESETS[preset];
    this.telemetry = {
      preset,
      presetLabel: cfg.label,
      speedKmh: 0,
      speedMs: 0,
      gear: 'N',
      rpm: cfg.idleRpm,
      maxRpm: cfg.redlineRpm,
      steerAngle: 0,
      slipAngleDeg: 0,
      longG: 0,
      latG: 0,
      tyreTempC: 58,
      tyreTempNorm: 0.35,
      brakeTempC: 60,
      brakeTempNorm: 0.04,
      isDrifting: false,
      isBraking: false,
      lapProgress: 0,
      lapCount: 1,
      movedSinceLastFrame: false,
    };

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

  get heading(): number {
    return this.sim.heading;
  }

  /** Hot-swap the visual car rig (e.g. toggling Ferrari 458 <-> Moyu GT-01 Apex live!). */
  setCarRig(car: StandardCarRig): void {
    this.car = car;
    this.syncVisuals();
  }

  /** Automatically synchronize Q1 `VehiclePhysics6DOF` tuning preset & surface wetness with scene style. */
  setStyleMode(style: HypercarStyleMode): void {
    const preset = STYLE_TO_PHYSICS_PRESET[style];
    this.sim.setPreset(preset);
    this.sim.setSurfaceWetness(style === 'wetNeon' ? 0.52 : 0.0);
    this.telemetry.preset = preset;
    this.telemetry.presetLabel = VEHICLE_PHYSICS_PRESETS[preset].label;
    this.telemetry.maxRpm = VEHICLE_PHYSICS_PRESETS[preset].redlineRpm;
  }

  /** Reconfigure Q1 `VehiclePhysics6DOF` live for a specific fleet vehicle's preset + overrides. */
  setVehiclePhysics(
    preset: HandlingPresetId,
    overrides?: VehiclePhysicsOverrides,
    label?: string,
  ): void {
    const cfg = buildVehiclePhysicsConfig(preset, overrides, label);
    this.sim.setPreset(cfg);
    this.telemetry.preset = cfg.id;
    this.telemetry.presetLabel = cfg.label;
    this.telemetry.maxRpm = cfg.redlineRpm;
    this.syncTelemetryFromSim();
    this.syncVisuals();
  }

  /** Update surface wetness for style changes without overriding the active vehicle's custom physics profile. */
  setSurfaceWetnessForStyle(style: HypercarStyleMode): void {
    this.sim.setSurfaceWetness(style === 'wetNeon' ? 0.52 : 0.0);
  }

  resetToGrid(): void {
    this.sim.reset(
      this.circuit.startPose.position.x,
      this.circuit.startPose.position.z,
      this.circuit.startPose.heading,
    );
    this.lastLapFrac = this.circuit.projectOntoTrack(this.pos.x, this.pos.z).lapFraction;
    this.lapCount = 1;
    for (const p of this.puffs) p.active = false;
    this.smokeMesh.visible = false;
    this.syncTelemetryFromSim();
    this.syncVisuals();
  }

  getForwardDir(out = new THREE.Vector3()): THREE.Vector3 {
    return this.sim.getForwardDir(out);
  }

  getRightDir(out = new THREE.Vector3()): THREE.Vector3 {
    return this.sim.getRightDir(out);
  }

  update(
    frameDtSec: number,
    input: DriveControlsInput,
    brakeFlareUniform?: { value: number },
    brakeRotorTempUniform?: { value: number },
  ): void {
    const dt = Math.min(0.05, Math.max(0, frameDtSec));
    this.ctrlBuf.throttle = input.throttle ? 1 : 0;
    this.ctrlBuf.brake = input.brake ? 1 : 0;
    this.ctrlBuf.steer = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    this.ctrlBuf.handbrake = input.handbrake ? 1 : 0;

    this.sim.step(dt, this.ctrlBuf);
    this.syncTelemetryFromSim();
    this.updateSmoke(dt);
    this.syncVisuals();

    // Update dynamic brake-light emissive flare + Q3 brake-rotor thermal incandescence!
    if (brakeFlareUniform) {
      const targetFlare = this.telemetry.isBraking || input.handbrake ? 7.8 : 2.3;
      brakeFlareUniform.value += (targetFlare - brakeFlareUniform.value) * Math.min(1, dt * 14);
    }
    if (brakeRotorTempUniform) {
      brakeRotorTempUniform.value = this.telemetry.brakeTempNorm;
    }
  }

  private syncTelemetryFromSim(): void {
    const t = this.sim.telemetry;
    const proj = this.circuit.projectOntoTrack(this.pos.x, this.pos.z);
    if (this.lastLapFrac > 0.85 && proj.lapFraction < 0.15) {
      this.lapCount++;
    }
    this.lastLapFrac = proj.lapFraction;

    this.telemetry.preset = t.preset;
    this.telemetry.presetLabel = this.sim.getConfig().label;
    this.telemetry.speedKmh = t.speedKmh;
    this.telemetry.speedMs = t.speedMs;
    this.telemetry.gear = t.gear;
    this.telemetry.rpm = t.rpm;
    this.telemetry.maxRpm = t.maxRpm;
    this.telemetry.steerAngle = t.steerAngleRad;
    this.telemetry.slipAngleDeg = t.slipAngleDeg;
    this.telemetry.longG = Number(t.longG.toFixed(2));
    this.telemetry.latG = Number(t.latG.toFixed(2));
    this.telemetry.tyreTempC = t.tyreTempC;
    this.telemetry.tyreTempNorm = t.tyreTempNorm;
    this.telemetry.brakeTempC = t.brakeTempC;
    this.telemetry.brakeTempNorm = t.brakeTempNorm;
    this.telemetry.isDrifting = t.isDrifting;
    this.telemetry.isBraking = t.isBraking;
    this.telemetry.lapProgress = proj.lapFraction;
    this.telemetry.lapCount = this.lapCount;
    this.telemetry.movedSinceLastFrame = t.movedSinceLastFrame;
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
        const h = this.sim.heading;
        const fwdX = -Math.sin(h);
        const fwdZ = -Math.cos(h);
        const rightX = Math.cos(h);
        const rightZ = -Math.sin(h);
        const rearX = this.pos.x - fwdX * 1.42;
        const rearZ = this.pos.z - fwdZ * 1.42;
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
    const t = this.sim.telemetry;
    this.car.root.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.car.root.rotation.set(0, this.sim.heading, 0);
    this.car.updateSuspension6DOF({
      wheels: t.wheels,
      steerAngle: t.steerAngleRad,
      pitchRad: t.pitchRad,
      rollRad: t.rollRad,
      heaveMeters: t.heaveM,
    });
  }
}
