import * as THREE from 'three';
import type { Node, UniformNode } from 'three/webgpu';
import { clamp, float, length, max, mix, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import { getVolumeNoiseLUT, lutFbm, lutNoise } from './VolumeNoiseLUT';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/**
 * Configuration for the deterministic cloud-gobo sun irradiance mask.
 * Projects world positions along `sunDir` onto a cloud plane so elevated roofs
 * and towers stay coherently lit or shadowed with the ground beneath them.
 */
export interface CloudGoboConfig {
  /** World-space XZ center `[x, z]` of the sunlit hero clearing. */
  readonly focusCenterXZ: readonly [number, number];
  /** Inner radius (meters) inside which full hero sunlight (`~1.0`) is preserved. */
  readonly focusInnerRadiusM: number;
  /** Outer radius (meters) beyond which the cloud shadow floor dominates. */
  readonly focusOuterRadiusM: number;
  /** Minimum sun irradiance multiplier inside cloud shadow (`[0.02, 1.0]`, default `0.28`). */
  readonly shadowFloor?: number;
  /** Characteristic world-space cloud feature scale in meters (default `42`). */
  readonly cloudScaleM?: number;
  /** Optional cloud pattern drift offset `[x, z]` in world meters (default `[0, 0]`). */
  readonly driftOffsetXZ?: readonly [number, number];
  /** Unit vector pointing toward the sun `[x, y, z]` (default `[0.45, 0.65, 0.61]`). */
  readonly sunDir?: readonly [number, number, number];
  /** Organic cauliflower cloud-edge breakup amplitude (`[0, 1]`, default `0.28`). */
  readonly noiseBreakup?: number;
}

/**
 * Typed uniform nodes driving {@link sampleCloudGobo} in TSL.
 * Mutate at runtime via {@link updateCloudGobo}.
 */
export interface CloudGoboUniforms {
  readonly focusCenterXZ: UniformNode<'vec2', THREE.Vector2>;
  /** Packed `(innerRadiusM, outerRadiusM)` where `outerRadiusM >= innerRadiusM + 0.5`. */
  readonly focusRadii: UniformNode<'vec2', THREE.Vector2>;
  readonly shadowFloor: UniformNode<'float', number>;
  readonly cloudScaleM: UniformNode<'float', number>;
  readonly driftOffsetXZ: UniformNode<'vec2', THREE.Vector2>;
  readonly sunDir: UniformNode<'vec3', THREE.Vector3>;
  readonly noiseBreakup: UniformNode<'float', number>;
}

const DEFAULT_SHADOW_FLOOR = 0.28;
const DEFAULT_CLOUD_SCALE_M = 42;
const DEFAULT_NOISE_BREAKUP = 0.28;
const DEFAULT_SUN_DIR: readonly [number, number, number] = [0.45, 0.65, 0.61];

function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function writeNormalizedSunDir(out: THREE.Vector3, dir: readonly [number, number, number]): void {
  const sx = Number.isFinite(dir[0]) ? dir[0] : DEFAULT_SUN_DIR[0];
  const syRaw = Number.isFinite(dir[1]) ? dir[1] : DEFAULT_SUN_DIR[1];
  const sz = Number.isFinite(dir[2]) ? dir[2] : DEFAULT_SUN_DIR[2];
  const sy = Math.max(0.12, Math.abs(syRaw));
  const len = Math.hypot(sx, sy, sz);
  if (len < 1e-6) {
    out.set(DEFAULT_SUN_DIR[0], DEFAULT_SUN_DIR[1], DEFAULT_SUN_DIR[2]).normalize();
    return;
  }
  out.set(sx / len, sy / len, sz / len);
}

/**
 * Create typed TSL uniform nodes for a deterministic cloud-gobo sun value-grouping mask.
 */
export function createCloudGoboUniforms(config: CloudGoboConfig): CloudGoboUniforms {
  const innerR = Math.max(0.1, config.focusInnerRadiusM);
  const outerR = Math.max(innerR + 0.5, config.focusOuterRadiusM);
  const sunVec = new THREE.Vector3();
  writeNormalizedSunDir(sunVec, config.sunDir ?? DEFAULT_SUN_DIR);

  const drift = config.driftOffsetXZ ?? [0, 0];

  return {
    focusCenterXZ: uniform(new THREE.Vector2(config.focusCenterXZ[0], config.focusCenterXZ[1])),
    focusRadii: uniform(new THREE.Vector2(innerR, outerR)),
    shadowFloor: uniform(clampNum(config.shadowFloor ?? DEFAULT_SHADOW_FLOOR, 0.02, 1.0)),
    cloudScaleM: uniform(Math.max(1.0, config.cloudScaleM ?? DEFAULT_CLOUD_SCALE_M)),
    driftOffsetXZ: uniform(new THREE.Vector2(drift[0], drift[1])),
    sunDir: uniform(sunVec),
    noiseBreakup: uniform(clampNum(config.noiseBreakup ?? DEFAULT_NOISE_BREAKUP, 0.0, 1.0)),
  };
}

/**
 * Update any subset of {@link CloudGoboUniforms} safely without reallocating shader nodes.
 */
export function updateCloudGobo(
  uniforms: CloudGoboUniforms,
  partial: Partial<CloudGoboConfig>,
): void {
  if (partial.focusCenterXZ !== undefined) {
    uniforms.focusCenterXZ.value.set(partial.focusCenterXZ[0], partial.focusCenterXZ[1]);
  }
  if (partial.focusInnerRadiusM !== undefined || partial.focusOuterRadiusM !== undefined) {
    const innerR = Math.max(0.1, partial.focusInnerRadiusM ?? uniforms.focusRadii.value.x);
    const outerR = Math.max(
      innerR + 0.5,
      partial.focusOuterRadiusM ?? uniforms.focusRadii.value.y,
    );
    uniforms.focusRadii.value.set(innerR, outerR);
  }
  if (partial.shadowFloor !== undefined) {
    uniforms.shadowFloor.value = clampNum(partial.shadowFloor, 0.02, 1.0);
  }
  if (partial.cloudScaleM !== undefined) {
    uniforms.cloudScaleM.value = Math.max(1.0, partial.cloudScaleM);
  }
  if (partial.driftOffsetXZ !== undefined) {
    uniforms.driftOffsetXZ.value.set(partial.driftOffsetXZ[0], partial.driftOffsetXZ[1]);
  }
  if (partial.sunDir !== undefined) {
    writeNormalizedSunDir(uniforms.sunDir.value, partial.sunDir);
  }
  if (partial.noiseBreakup !== undefined) {
    uniforms.noiseBreakup.value = clampNum(partial.noiseBreakup, 0.0, 1.0);
  }
}

/**
 * Pure TSL cloud-gobo sun irradiance mask in `[shadowFloor, 1.0]`.
 *
 * Projects `worldPos` along `uniforms.sunDir` onto the ground cloud-projection plane so
 * elevated architecture stays coherently shadowed/lit, and breaks up the penumbra with
 * `VolumeNoiseLUT` (`lutFbm` + `lutNoise`) for organic cauliflower cloud edges.
 * Compatible with both WebGPU and WebGL2.
 */
export function sampleCloudGobo(worldPos: V3, uniforms: CloudGoboUniforms): F {
  getVolumeNoiseLUT();

  const sunProjScale = vec2(uniforms.sunDir.x, uniforms.sunDir.z).div(
    max(uniforms.sunDir.y, float(0.15)),
  );
  const projXZ = vec2(worldPos.x, worldPos.z).sub(sunProjScale.mul(worldPos.y));

  const invScale = float(1.0).div(max(uniforms.cloudScaleM, float(1.0)));
  const cloudP = vec3(
    projXZ.x.add(uniforms.driftOffsetXZ.x).mul(invScale),
    float(0.37),
    projXZ.y.add(uniforms.driftOffsetXZ.y).mul(invScale),
  );

  const nMacro = lutFbm(cloudP.mul(2.4), 3);
  const nPuff = lutFbm(
    cloudP.mul(5.8).add(vec3(nMacro.mul(0.35), float(0.19), nMacro.mul(-0.28))),
    2,
  );
  const nWisp = lutNoise(cloudP.mul(11.5).add(vec3(0.41, 0.73, 0.19)));
  const cloudField = nMacro.mul(0.58).add(nPuff.mul(0.30)).add(nWisp.mul(0.12));

  const dist = length(projXZ.sub(uniforms.focusCenterXZ));
  const innerR = max(uniforms.focusRadii.x, float(0.1));
  const outerR = max(uniforms.focusRadii.y, innerR.add(0.5));
  const span = outerR.sub(innerR);

  const centerProtect = smoothstep(float(0.0), max(innerR.mul(0.65), float(0.5)), dist);
  const warpAmp = span.mul(0.82).add(outerR.mul(0.18));
  const warpedDist = dist.add(
    cloudField.mul(uniforms.noiseBreakup).mul(warpAmp).mul(centerProtect),
  );

  const shadowT = smoothstep(innerR, outerR, warpedDist);
  const distantDapple = smoothstep(float(0.40), float(0.90), cloudField)
    .mul(uniforms.noiseBreakup)
    .mul(0.18)
    .mul(shadowT);

  const floorVal = clamp(uniforms.shadowFloor, 0.02, 1.0);
  return clamp(mix(float(1.0), floorVal, shadowT).add(distantDapple), floorVal, float(1.0));
}
