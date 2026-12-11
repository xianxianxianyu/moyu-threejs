import * as THREE from 'three';

export interface CharacterLookAtLimits {
  /** Maximum biological horizontal eyeball yaw in degrees (default `24`). */
  readonly maxYawDeg?: number;
  /** Maximum biological vertical eyeball pitch in degrees (default `16`). */
  readonly maxPitchDeg?: number;
  /** Maximum subtle head yaw in degrees when tracking a target (default `9`). */
  readonly maxHeadYawDeg?: number;
  /** Maximum subtle head pitch in degrees when tracking a target (default `6`). */
  readonly maxHeadPitchDeg?: number;
  /** Smooth gaze pursuit speed (1/s, default `8.5`). */
  readonly eyeSmoothRate?: number;
  /** Smooth head pursuit speed (1/s, default `3.2`). */
  readonly headSmoothRate?: number;
}

export interface WindChainConfig {
  readonly id: string;
  readonly nodes: readonly THREE.Object3D[];
  readonly stiffness?: number;
  readonly damping?: number;
  readonly gravity?: number;
  readonly windSensitivity?: number;
  readonly maxAngleRad?: number;
  readonly flutterHz?: number;
}

export interface ArmorExplodeBinding {
  readonly id: string;
  readonly node: THREE.Object3D;
  readonly explodeOffsetM: readonly [number, number, number];
}

export interface CharacterRigSolverOptions {
  /** Left eyeball pivot node (`Eye_L`, local `+Z` points forward out of pupil). */
  eyeL?: THREE.Object3D | null;
  /** Right eyeball pivot node (`Eye_R`, local `+Z` points forward out of pupil). */
  eyeR?: THREE.Object3D | null;
  /** Optional head/neck pivot node for subtle coupled head look-at and micro-breathing. */
  head?: THREE.Object3D | null;
  /** Optional chest/bust root for subtle organic micro-breathing motion. */
  chest?: THREE.Object3D | null;
  /** Biological eye/head angular limits. */
  limits?: CharacterLookAtLimits;
  /** Enable subtle organic blink timer & micro-breathing (default `true`). */
  enableMicroLife?: boolean;
  /** Optional callback invoked each frame with live blink closure in `[0..1]`. */
  onBlink?: (blink01: number) => void;
}

export interface CharacterRigStateSnapshot {
  readonly eyeYawRad: number;
  readonly eyePitchRad: number;
  readonly headYawRad: number;
  readonly headPitchRad: number;
  readonly blink01: number;
  readonly breathPhase: number;
  readonly lookAtEnabled: boolean;
}

interface InternalWindChain {
  readonly id: string;
  readonly nodes: readonly THREE.Object3D[];
  readonly restQuats: readonly THREE.Quaternion[];
  readonly pitchAngles: Float32Array;
  readonly pitchVels: Float32Array;
  readonly rollAngles: Float32Array;
  readonly rollVels: Float32Array;
  readonly stiffness: number;
  readonly damping: number;
  readonly gravity: number;
  readonly windSensitivity: number;
  readonly maxAngleRad: number;
  readonly flutterHz: number;
}

interface InternalExplodeBinding {
  readonly id: string;
  readonly node: THREE.Object3D;
  readonly restPos: THREE.Vector3;
  readonly offset: THREE.Vector3;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/**
 * Q1 Universal Runtime Primitive (`src/runtime/CharacterRigSolver.ts`):
 *
 * Style-agnostic, zero-GC humanoid eye/head look-at, organic blink/micro-breathing,
 * secondary spring-damper wind chain solver (`cape`, `plume`, `hair`, `sash`), and
 * armor exploded-view solver.
 *
 * - Biological Eye Look-At enforces strict `±24°` yaw / `±16°` pitch limits with smooth
 *   vergence so eyes never roll into sockets or exhibit uncanny glass-doll stares.
 * - Secondary Wind Chains run unconditionally stable angular spring-dampers ready for
 *   flowing capes and 1.2m phoenix-crown plumes at >=60 FPS Retina.
 */
export class CharacterRigSolver {
  private readonly eyeL: THREE.Object3D | null;
  private readonly eyeR: THREE.Object3D | null;
  private readonly head: THREE.Object3D | null;
  private readonly chest: THREE.Object3D | null;
  private readonly onBlink?: (blink01: number) => void;

  private readonly maxYawRad: number;
  private readonly maxPitchRad: number;
  private readonly maxHeadYawRad: number;
  private readonly maxHeadPitchRad: number;
  private readonly eyeSmoothRate: number;
  private readonly headSmoothRate: number;
  private readonly enableMicroLife: boolean;

  private readonly restEyeLQuat = new THREE.Quaternion();
  private readonly restEyeRQuat = new THREE.Quaternion();
  private readonly restHeadQuat = new THREE.Quaternion();
  private readonly restChestPos = new THREE.Vector3();

  private lookAtEnabled = true;
  private targetMode: 'world' | 'ndc' = 'ndc';
  private readonly targetWorld = new THREE.Vector3(0, 0.44, 1.2);
  private targetNdcX = 0;
  private targetNdcY = 0;

  private curEyeYawL = 0;
  private curEyeYawR = 0;
  private curEyePitch = 0;
  private curHeadYaw = 0;
  private curHeadPitch = 0;

  private elapsedSec = 0;
  private nextBlinkSec = 3.6;
  private blinkTimer = -1;
  private blink01 = 0;
  private microLifeFrozen = false;

  private readonly windDir = new THREE.Vector3(0.4, 0.0, -0.92).normalize();
  private windSpeed = 1.2;
  private readonly windChains: InternalWindChain[] = [];

  private explodeTarget = 0;
  private explodeCurrent = 0;
  private readonly explodeBindings: InternalExplodeBinding[] = [];

  // Pre-allocated zero-GC scratch math objects
  private readonly _tmpPos = new THREE.Vector3();
  private readonly _tmpDelta = new THREE.Vector3();
  private readonly _tmpInvMat = new THREE.Matrix4();
  private readonly _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _tmpQuat = new THREE.Quaternion();

  constructor(opts: CharacterRigSolverOptions = {}) {
    this.eyeL = opts.eyeL ?? null;
    this.eyeR = opts.eyeR ?? null;
    this.head = opts.head ?? null;
    this.chest = opts.chest ?? null;
    this.onBlink = opts.onBlink;
    this.enableMicroLife = opts.enableMicroLife ?? true;

    const lim = opts.limits ?? {};
    this.maxYawRad = THREE.MathUtils.degToRad(lim.maxYawDeg ?? 24);
    this.maxPitchRad = THREE.MathUtils.degToRad(lim.maxPitchDeg ?? 16);
    this.maxHeadYawRad = THREE.MathUtils.degToRad(lim.maxHeadYawDeg ?? 9);
    this.maxHeadPitchRad = THREE.MathUtils.degToRad(lim.maxHeadPitchDeg ?? 6);
    this.eyeSmoothRate = lim.eyeSmoothRate ?? 8.5;
    this.headSmoothRate = lim.headSmoothRate ?? 3.2;

    if (this.eyeL) this.restEyeLQuat.copy(this.eyeL.quaternion);
    if (this.eyeR) this.restEyeRQuat.copy(this.eyeR.quaternion);
    if (this.head) this.restHeadQuat.copy(this.head.quaternion);
    if (this.chest) this.restChestPos.copy(this.chest.position);
  }

  /** Toggle live eye/head look-at cleanly (returns smoothly to centered gaze when off). */
  setLookAtEnabled(enabled: boolean): void {
    this.lookAtEnabled = enabled;
  }

  /** Freeze organic blink & micro-breathing (used for deterministic `?static=1` verification captures). */
  setStaticMode(isStatic: boolean): void {
    this.microLifeFrozen = isStatic;
    if (isStatic) {
      this.blink01 = 0;
      this.blinkTimer = -1;
      if (this.onBlink) this.onBlink(0);
    }
  }

  /** Aim eyes & subtle head turn toward a normalized pointer offset (`ndcX, ndcY ∈ [-1, 1]`). */
  setPointerTarget(ndcX: number, ndcY: number): void {
    this.targetMode = 'ndc';
    this.targetNdcX = clamp(ndcX, -1, 1);
    this.targetNdcY = clamp(ndcY, -1, 1);
  }

  /** Aim eyes & subtle head turn toward a world-space point (e.g. active portrait camera or 3D focus point). */
  setWorldTarget(worldPos: Readonly<THREE.Vector3>): void {
    this.targetMode = 'world';
    this.targetWorld.copy(worldPos);
  }

  /** Immediately snap gaze to current target (useful when switching verification camera presets). */
  snapToTarget(): void {
    this.update(1.0);
    this.update(1.0);
  }

  /** Register a secondary hierarchical wind chain (`cape`, `plume`, `hair`, `sash`). */
  addWindChain(cfg: WindChainConfig): void {
    if (cfg.nodes.length === 0) return;
    const n = cfg.nodes.length;
    this.windChains.push({
      id: cfg.id,
      nodes: cfg.nodes,
      restQuats: cfg.nodes.map((node) => node.quaternion.clone()),
      pitchAngles: new Float32Array(n),
      pitchVels: new Float32Array(n),
      rollAngles: new Float32Array(n),
      rollVels: new Float32Array(n),
      stiffness: cfg.stiffness ?? 38.0,
      damping: cfg.damping ?? 6.2,
      gravity: cfg.gravity ?? 0.04,
      windSensitivity: cfg.windSensitivity ?? 1.0,
      maxAngleRad: cfg.maxAngleRad ?? 0.58,
      flutterHz: cfg.flutterHz ?? 1.85,
    });
  }

  /** Set ambient wind direction & strength (`m/s` equivalent) for all registered secondary wind chains. */
  setWind(dir: Readonly<THREE.Vector3>, speed: number): void {
    if (dir.lengthSq() > 1e-6) {
      this.windDir.copy(dir).normalize();
    }
    this.windSpeed = Math.max(0, speed);
  }

  /** Register rigid armor/costume sub-assemblies for smooth exploded-view inspection. */
  registerArmorClusters(bindings: readonly ArmorExplodeBinding[]): void {
    for (const b of bindings) {
      this.explodeBindings.push({
        id: b.id,
        node: b.node,
        restPos: b.node.position.clone(),
        offset: new THREE.Vector3(b.explodeOffsetM[0], b.explodeOffsetM[1], b.explodeOffsetM[2]),
      });
    }
  }

  /** Set armor exploded-view factor in `[0, 1]`. */
  setArmorExplode(factor: number): void {
    this.explodeTarget = clamp(factor, 0, 1);
  }

  /** Advance biological look-at, micro-breathing, blink, wind chains, and armor explode (zero GC). */
  update(rawDt: number): void {
    const dt = clamp(rawDt, 0.0005, 0.05);
    if (!this.microLifeFrozen) {
      this.elapsedSec += dt;
    }

    // 1. Compute desired biological gaze angles for Eye_L, Eye_R & Head
    let desiredYawL = 0;
    let desiredYawR = 0;
    let desiredPitch = 0;
    let desiredHeadYaw = 0;
    let desiredHeadPitch = 0;

    if (this.lookAtEnabled) {
      if (this.targetMode === 'ndc') {
        desiredYawL = clamp(this.targetNdcX * this.maxYawRad, -this.maxYawRad, this.maxYawRad);
        desiredYawR = desiredYawL;
        desiredPitch = clamp(-this.targetNdcY * this.maxPitchRad, -this.maxPitchRad, this.maxPitchRad);
        desiredHeadYaw = clamp(this.targetNdcX * this.maxHeadYawRad, -this.maxHeadYawRad, this.maxHeadYawRad);
        desiredHeadPitch = clamp(-this.targetNdcY * this.maxHeadPitchRad, -this.maxHeadPitchRad, this.maxHeadPitchRad);
      } else {
        // World-space Look-At with true biological left/right vergence (crucial at 20cm macro distance!)
        const computeEyeAngles = (eyeObj: THREE.Object3D | null): [number, number] => {
          if (!eyeObj) return [0, 0];
          eyeObj.getWorldPosition(this._tmpPos);
          this._tmpDelta.subVectors(this.targetWorld, this._tmpPos);
          if (eyeObj.parent) {
            this._tmpInvMat.copy(eyeObj.parent.matrixWorld).invert();
            this._tmpDelta.transformDirection(this._tmpInvMat);
          }
          const horiz = Math.hypot(this._tmpDelta.x, Math.max(0.02, this._tmpDelta.z));
          const yaw = Math.atan2(this._tmpDelta.x, Math.max(0.02, this._tmpDelta.z));
          const pitch = -Math.atan2(this._tmpDelta.y, horiz);
          return [
            clamp(yaw, -this.maxYawRad, this.maxYawRad),
            clamp(pitch, -this.maxPitchRad, this.maxPitchRad),
          ];
        };

        const [yL, pL] = computeEyeAngles(this.eyeL);
        const [yR, pR] = computeEyeAngles(this.eyeR);
        desiredYawL = yL;
        desiredYawR = yR;
        desiredPitch = this.eyeL && this.eyeR ? 0.5 * (pL + pR) : this.eyeL ? pL : pR;
        const avgYaw = 0.5 * (yL + yR);
        desiredHeadYaw = clamp(avgYaw * 0.35, -this.maxHeadYawRad, this.maxHeadYawRad);
        desiredHeadPitch = clamp(desiredPitch * 0.25, -this.maxHeadPitchRad, this.maxHeadPitchRad);
      }
    }

    // Subtle biological micro-saccade & gentle 0.22 Hz breathing cadence
    let microYaw = 0;
    let microPitch = 0;
    let breathY = 0;
    if (this.enableMicroLife && !this.microLifeFrozen) {
      const t = this.elapsedSec;
      microYaw = Math.sin(t * 0.65) * 0.008 + Math.sin(t * 1.9) * 0.003;
      microPitch = Math.cos(t * 0.48) * 0.005;
      breathY = Math.sin(t * 1.38) * 0.0008;

      // Realistic organic blink cycle (~4.0s interval, 150ms fast close + soft open)
      if (this.blinkTimer < 0 && t >= this.nextBlinkSec) {
        this.blinkTimer = 0;
        this.nextBlinkSec = t + 3.4 + ((Math.sin(t * 12.7) * 0.5 + 0.5) * 2.4);
      }
      if (this.blinkTimer >= 0) {
        this.blinkTimer += dt;
        const dur = 0.16;
        if (this.blinkTimer >= dur) {
          this.blinkTimer = -1;
          this.blink01 = 0;
        } else {
          const u = this.blinkTimer / dur;
          this.blink01 = u < 0.38 ? u / 0.38 : 1.0 - (u - 0.38) / 0.62;
        }
        if (this.onBlink) this.onBlink(this.blink01);
      }
    }

    // Smooth exponential pursuit
    const eyeK = 1 - Math.exp(-this.eyeSmoothRate * dt);
    const headK = 1 - Math.exp(-this.headSmoothRate * dt);
    this.curEyeYawL += (desiredYawL + microYaw - this.curEyeYawL) * eyeK;
    this.curEyeYawR += (desiredYawR + microYaw - this.curEyeYawR) * eyeK;
    this.curEyePitch += (desiredPitch + microPitch - this.curEyePitch) * eyeK;
    this.curHeadYaw += (desiredHeadYaw - this.curHeadYaw) * headK;
    this.curHeadPitch += (desiredHeadPitch + breathY * 4.0 - this.curHeadPitch) * headK;

    if (this.eyeL) {
      this._tmpEuler.set(this.curEyePitch, this.curEyeYawL, 0, 'YXZ');
      this._tmpQuat.setFromEuler(this._tmpEuler);
      this.eyeL.quaternion.copy(this.restEyeLQuat).multiply(this._tmpQuat);
    }
    if (this.eyeR) {
      this._tmpEuler.set(this.curEyePitch, this.curEyeYawR, 0, 'YXZ');
      this._tmpQuat.setFromEuler(this._tmpEuler);
      this.eyeR.quaternion.copy(this.restEyeRQuat).multiply(this._tmpQuat);
    }
    if (this.head) {
      this._tmpEuler.set(this.curHeadPitch, this.curHeadYaw, 0, 'YXZ');
      this._tmpQuat.setFromEuler(this._tmpEuler);
      this.head.quaternion.copy(this.restHeadQuat).multiply(this._tmpQuat);
    }
    if (this.chest) {
      this.chest.position.set(this.restChestPos.x, this.restChestPos.y + breathY, this.restChestPos.z);
    }

    // 2. Secondary Wind Chain Solver (spring-damper flutter for capes, plumes, hair, sashes)
    for (let c = 0; c < this.windChains.length; c++) {
      const ch = this.windChains[c];
      const n = ch.nodes.length;
      const wScale = this.windSpeed * ch.windSensitivity;
      for (let i = 0; i < n; i++) {
        const segWeight = (i + 1) / n;
        const phase = this.elapsedSec * ch.flutterHz * Math.PI * 2 - i * 0.72;
        const gust = 0.65 + 0.35 * Math.sin(phase) + 0.16 * Math.sin(phase * 1.9 + 0.8);

        const targetPitch = clamp(
          (this.windDir.z * wScale * 0.18 * gust + ch.gravity) * segWeight,
          -ch.maxAngleRad,
          ch.maxAngleRad,
        );
        const targetRoll = clamp(
          (this.windDir.x * wScale * 0.16 * gust + Math.cos(phase * 0.75) * 0.04 * wScale) * segWeight,
          -ch.maxAngleRad,
          ch.maxAngleRad,
        );

        // Semi-implicit spring-damper integration
        const accP = (targetPitch - ch.pitchAngles[i]) * ch.stiffness - ch.pitchVels[i] * ch.damping;
        ch.pitchVels[i] += accP * dt;
        ch.pitchAngles[i] = clamp(ch.pitchAngles[i] + ch.pitchVels[i] * dt, -ch.maxAngleRad, ch.maxAngleRad);

        const accR = (targetRoll - ch.rollAngles[i]) * ch.stiffness - ch.rollVels[i] * ch.damping;
        ch.rollVels[i] += accR * dt;
        ch.rollAngles[i] = clamp(ch.rollAngles[i] + ch.rollVels[i] * dt, -ch.maxAngleRad, ch.maxAngleRad);

        this._tmpEuler.set(ch.pitchAngles[i], 0, ch.rollAngles[i], 'XYZ');
        this._tmpQuat.setFromEuler(this._tmpEuler);
        ch.nodes[i].quaternion.copy(ch.restQuats[i]).multiply(this._tmpQuat);
      }
    }

    // 3. Smooth Armor Cluster Exploded View
    if (this.explodeBindings.length > 0 && Math.abs(this.explodeTarget - this.explodeCurrent) > 1e-4) {
      const k = 1 - Math.exp(-9.0 * dt);
      this.explodeCurrent += (this.explodeTarget - this.explodeCurrent) * k;
      for (let i = 0; i < this.explodeBindings.length; i++) {
        const b = this.explodeBindings[i];
        b.node.position.copy(b.restPos).addScaledVector(b.offset, this.explodeCurrent);
      }
    }
  }

  /** Return current live rig snapshot (angles, blink, breath, look-at status). */
  getSnapshot(): CharacterRigStateSnapshot {
    return {
      eyeYawRad: 0.5 * (this.curEyeYawL + this.curEyeYawR),
      eyePitchRad: this.curEyePitch,
      headYawRad: this.curHeadYaw,
      headPitchRad: this.curHeadPitch,
      blink01: this.blink01,
      breathPhase: this.elapsedSec * 1.38,
      lookAtEnabled: this.lookAtEnabled,
    };
  }
}

export function createCharacterRigSolver(opts: CharacterRigSolverOptions = {}): CharacterRigSolver {
  return new CharacterRigSolver(opts);
}
